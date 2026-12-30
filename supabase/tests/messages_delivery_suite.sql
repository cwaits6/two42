-- Messages delivery suite: devices, one-time key packages, and the ordered log
-- of ciphertext each conversation keeps. A key package is handed out once, and
-- only to someone who may add its owner; the server gives every row its
-- sequence number and takes a commit only for the conversation's current
-- epoch; a welcome reaches only the device it is for; membership the server
-- changes is queued for the next commit; and no column in the Messages tables
-- can hold message text, a chat's name, a mention or a reaction.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_delivery_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(163);

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.new_person(_org uuid, _email text, _role text default 'member') returns uuid
  language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  update public.profiles set role = _role where id = _id;
  return _id;
end $$;

create function pg_temp.enter(_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', _id, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- As the person: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.attempt(_id uuid, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_id);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- As the person: the query's one value as text, or the SQLSTATE.
create function pg_temp.ask(_id uuid, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_id);
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- Registers a device for the person under <who>_<n> with a key of its own.
create function pg_temp.device(_who text, _n integer default 1) returns text language plpgsql as $$
declare _id uuid := gen_random_uuid(); r text;
begin
  r := pg_temp.ask(pg_temp.fx(_who), format(
    'select public.device_register(%L, decode(%L, %L))', _id, md5(_who || _n) || md5(_who), 'hex'));
  if r = '' then
    insert into fx values (_who || '_' || _n, _id);
  end if;
  return r;
end $$;

-- An application row from the person's device at the given epoch: the
-- sequence number, or the SQLSTATE.
create function pg_temp.send(_who text, _device text, _conversation text, _epoch bigint, _hex text default 'c0ffee')
  returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.mls_message_send(%L, %L, %L, %s, decode(%L, %L))',
    pg_temp.fx(_conversation), pg_temp.fx(_device), 'application', _epoch, _hex, 'hex'));
$$;

-- A commit with no welcome.
create function pg_temp.commit(_who text, _device text, _conversation text, _epoch bigint) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.conversation_commit(%L, %L, %s, decode(%L, %L))',
    pg_temp.fx(_conversation), pg_temp.fx(_device), _epoch, 'c0', 'hex'));
$$;

create function pg_temp.claim(_who text, _conversation text, _target text, _device text default null) returns text
  language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select count(*) from public.key_packages_claim(%L, %L, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(_target), pg_temp.fx(_device)));
$$;

-- ── Fixture: two churches ───────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, tia and pending pen are members) and
-- group H (out leads, nobody else). Church B: bob, in its own group.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _h uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Delivery Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@delivery.test', r)
from (values
  ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('tia', 'org', 'member'), ('pen', 'org', 'pending'),
  ('out', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'tia', 'member'),
  ('org', 'g', 'pen', 'member'), ('org', 'h', 'out', 'leader'), ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

-- ── No column can hold what a person wrote ──────────────────────────────────
-- The exact column list of every Messages table. A new column fails here, so
-- adding one means deciding again whether the server may see what it holds.
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'conversations'),
  'created_at timestamp with time zone, created_by uuid, direct_key text, epoch bigint, event_id uuid, group_id uuid, '
  || 'id uuid, kind text, last_seq bigint, org_id uuid, team_id uuid',
  'conversations holds ids, a kind, an epoch and a sequence number: no name');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'conversation_members'),
  'added_by uuid, conversation_id uuid, joined_at timestamp with time zone, last_read_seq bigint, '
  || 'left_at timestamp with time zone, muted boolean, org_id uuid, profile_id uuid',
  'conversation_members holds ids, times, a read point and mute');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'devices'),
  'created_at timestamp with time zone, credential_key bytea, id uuid, last_seen_at timestamp with time zone, '
  || 'org_id uuid, profile_id uuid, signed_out_at timestamp with time zone',
  'devices holds ids, times and a public key');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'key_packages'),
  'claimed_at timestamp with time zone, claimed_by uuid, claimed_for_conversation uuid, '
  || 'created_at timestamp with time zone, device_id uuid, id uuid, key_package bytea, org_id uuid',
  'key_packages holds ids, times and a public key package');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'mls_messages'),
  'ciphertext bytea, content_type text, conversation_id uuid, created_at timestamp with time zone, epoch bigint, '
  || 'id uuid, notify boolean, org_id uuid, recipient_device_id uuid, sender_device_id uuid, seq bigint',
  'mls_messages holds ids, numbers, a time, a content type, ciphertext and whether it is worth a notification');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'mls_message_senders'),
  'conversation_id uuid, message_id uuid, org_id uuid, profile_id uuid',
  'mls_message_senders holds ids only');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'conversation_pending_changes'),
  'change text, conversation_id uuid, created_at timestamp with time zone, device_id uuid, id uuid, '
  || 'org_id uuid, profile_id uuid',
  'conversation_pending_changes holds ids, a time and add or remove');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'blocked_people'),
  'blocked_id uuid, blocker_id uuid, created_at timestamp with time zone, org_id uuid',
  'blocked_people holds ids and a time');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'removed_device_sends'),
  'id uuid, org_id uuid, profile_id uuid, removed_at timestamp with time zone, sent integer',
  'removed_device_sends holds a person, a count and a time: no device, conversation or message');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'message_removals'),
  'conversation_id uuid, id uuid, message_id uuid, org_id uuid, removed_at timestamp with time zone, removed_by uuid',
  'message_removals holds ids and a time');
-- The two tables that hold text a person wrote, both a reporter's copies:
-- the reported message and note, and the earlier messages sent with it.
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'reported_messages'),
  'conversation_id uuid, created_at timestamp with time zone, id uuid, message_id uuid, note text, org_id uuid, '
  || 'outlives_message boolean, photo_count smallint, reported_text text, reporter_id uuid, resolution text, resolved_at timestamp with time zone, '
  || 'resolved_by uuid, sender_profile_id uuid, tied_message_id uuid',
  'reported_messages holds a reporter''s copy of the message and their note, and nothing else a person wrote');
select is(
  (select string_agg(c.column_name || ' ' || c.data_type, ', ' order by c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'reported_message_context'),
  'body text, conversation_id uuid, has_photo boolean, id uuid, message_id uuid, org_id uuid, outlives_message boolean, position smallint, '
  || 'report_id uuid, sender_profile_id uuid, tied_message_id uuid',
  'reported_message_context holds a reporter''s copy of an earlier message, and nothing else a person wrote');
-- Every text column in the other tables is held to a fixed list of values or
-- built by the server, so none can carry what a person typed.
select is(
  (select string_agg(c.table_name || '.' || c.column_name, ', ' order by c.table_name, c.column_name)
     from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name in ('conversations', 'conversation_members', 'devices', 'key_packages', 'mls_messages',
                           'mls_message_senders', 'conversation_pending_changes', 'blocked_people',
                           'removed_device_sends', 'message_removals')
      and c.data_type not in ('uuid', 'bigint', 'integer', 'boolean', 'timestamp with time zone', 'bytea')),
  'conversation_pending_changes.change, conversations.direct_key, conversations.kind, mls_messages.content_type',
  'the only text columns outside reports are kind, content type, change and the direct message''s pair of ids');
select ok(
  (select count(*) = 3 from pg_constraint k
    where k.contype = 'c'
      and ((k.conrelid = 'public.conversations'::regclass and pg_get_constraintdef(k.oid) like '%kind = ANY%')
        or (k.conrelid = 'public.mls_messages'::regclass and pg_get_constraintdef(k.oid) like '%content_type = ANY%')
        or (k.conrelid = 'public.conversation_pending_changes'::regclass and pg_get_constraintdef(k.oid) like '%change = ANY%'))),
  'kind, content type and change each take only a fixed list of values');
select hasnt_table('public', 'messages', 'there is no table of readable messages');
select hasnt_table('public', 'message_reactions', 'there is no reactions table');
select hasnt_table('public', 'message_mentions', 'there is no mentions table');
select hasnt_table('public', 'message_attachments', 'there is no attachments table');
select hasnt_column('public', 'conversations', 'name', 'a conversation has no name column');
select hasnt_column('public', 'mls_messages', 'body', 'a row has no body column');

-- ── Devices ─────────────────────────────────────────────────────────────────
select is(pg_temp.device('lee'), '', 'a member registers a device');
select is(pg_temp.device('mem'), '', 'another member registers a device');
select is(pg_temp.device('mem', 2), '', 'a member registers a second device');
select is(pg_temp.device('tia'), '', 'a third member registers a device');
select is(pg_temp.device('out'), '', 'a member of another group registers a device');
select is(pg_temp.device('bob'), '', 'another church''s member registers a device');
select is(pg_temp.device('pen'), 'MS003', 'a pending person can''t register a device');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.device_register(%L, decode(%L, %L))', pg_temp.fx('lee_1'), md5('lee1') || md5('lee'), 'hex')),
  '', 'registering the same device with the same key again is accepted');
select is((select count(*) from public.devices where profile_id = pg_temp.fx('lee')), 1::bigint,
  'and makes no second row');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.device_register(%L, decode(%L, %L))', pg_temp.fx('lee_1'), repeat('ee', 32), 'hex')),
  'MS005', 'a device''s key can''t be replaced');
select is(pg_temp.ask(pg_temp.fx('out'), format(
  'select public.device_register(%L, decode(%L, %L))', pg_temp.fx('lee_1'), md5('lee1') || md5('lee'), 'hex')),
  'MS005', 'nobody registers another person''s device id');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.device_register(%L, decode(%L, %L))', gen_random_uuid(), 'ab', 'hex')),
  'MS005', 'a key that is too short is refused');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.devices'), '2',
  'a person sees their own devices and nobody else''s');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select count(*) from public.devices'), '1',
  'another church''s member sees only their own');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.devices (id, profile_id, credential_key) values (%L, %L, decode(%L, %L))',
  gen_random_uuid(), pg_temp.fx('mem'), repeat('ab', 32), 'hex')),
  '42501', 'no client inserts a device row directly');
do $$
begin
  perform pg_temp.device('tia', n) from generate_series(2, 5) n;
end $$;
select is((select count(*) from public.devices where profile_id = pg_temp.fx('tia')), 5::bigint,
  'a person can have five devices');
select is(pg_temp.device('tia', 6), 'MS005', 'and not a sixth');

-- ── Key packages ────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L), decode(%L, %L), decode(%L, %L)])',
  pg_temp.fx('mem_1'), 'a1', 'hex', 'a2', 'hex', 'a3', 'hex')),
  '3', 'a device uploads a batch of key packages and is told how many it has');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L), decode(%L, %L), decode(%L, %L), decode(%L, %L)])',
  pg_temp.fx('mem_1'), 'a1', 'hex', 'a2', 'hex', 'a3', 'hex', 'a3', 'hex')),
  '3', 'the same batch sent again, with one package twice, adds nothing');
select is((select count(*) from public.key_packages where device_id = pg_temp.fx('mem_1')), 3::bigint,
  'the device still has one row for each package');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_2'), 'b1', 'hex')),
  '1', 'each device has its own supply');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_1'), 'ff', 'hex')),
  'MS006', 'nobody uploads key packages for another person''s device');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, %L::bytea[])', pg_temp.fx('mem_1'), '{}')),
  'MS005', 'an empty batch is refused');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, (select array_agg(decode(%L || lpad(to_hex(n), 2, %L), %L)) from generate_series(1, 98) n))',
  pg_temp.fx('mem_1'), 'a4', '0', 'hex')),
  'MS005', 'a device holds at most 100 unclaimed key packages');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.key_packages_remaining(%L)', pg_temp.fx('mem_1'))),
  '3', 'the owner can count a device''s unclaimed key packages');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.key_packages_remaining(%L)', pg_temp.fx('mem_1'))),
  '0', 'nobody else can');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.key_packages'),
  '42501', 'no client reads the key_packages table, its owner included');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.mls_message_senders'),
  '42501', 'no client reads who sent each row');
select is(pg_temp.ask(pg_temp.fx('bob'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('bob_1'), 'd1', 'hex')),
  '1', 'another church''s member has a supply of their own');

-- Who may claim: someone who can post in a conversation the owner can read.
select is(pg_temp.claim('out', 'gc', 'mem'), 'MS003',
  'a person outside the conversation can''t claim a member''s key package');
select is(pg_temp.claim('out', 'hc', 'mem'), 'MS003',
  'nor by naming a conversation of their own that the member isn''t in');
select is(pg_temp.claim('bob', 'gc', 'mem'), 'MS003',
  'another church''s member can''t claim it');
select is(pg_temp.claim('bob', 'bgc', 'mem'), 'MS003',
  'nor by naming a conversation in their own church');
select is(pg_temp.claim('pen', 'gc', 'mem'), 'MS003', 'a pending person can''t claim one');
select is(pg_temp.claim('lee', 'gc', 'pen'), 'MS003', 'nobody claims for a pending person');
select is(pg_temp.claim('lee', 'gc', 'out'), 'MS003', 'nobody claims for someone who isn''t in the conversation');
select is(pg_temp.claim('lee', 'gc', 'bob'), 'MS003', 'nobody claims for another church''s member');

delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('tia');
select is(pg_temp.claim('tia', 'gc', 'mem'), 'MS003', 'someone removed from the group can''t claim for its chat');
select is(pg_temp.claim('lee', 'gc', 'tia'), 'MS003', 'and nobody claims for them');
insert into public.group_members (org_id, group_id, profile_id, role)
values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('tia'), 'member');

-- A claim that queued behind the same person's earlier claim must not act on
-- a check made before it waited: one session can't interleave two, so this
-- reads the order from the function itself.
select ok(
  (select substr(prosrc, position('pg_advisory_xact_lock' in prosrc))
            like '%can_post_conversation(_conversation_id)%'
      and substr(prosrc, position('pg_advisory_xact_lock' in prosrc))
            like '%conversation_reader(_conversation_id, _profile_id)%'
      and position('pg_advisory_xact_lock' in prosrc) < position('for update skip locked' in prosrc)
     from pg_proc where oid = 'public.key_packages_claim(uuid, uuid, uuid)'::regprocedure),
  'a claim asks again, after taking the claimer''s lock, whether the caller can post and the person can read');
select is((select count(*) from public.key_packages where claimed_at is not null and device_id in (select id from fx)),
  0::bigint, 'every refusal left the packages unclaimed');

-- What each claim returned, to compare with what the table says went out.
create temp table claimed (n int primary key, got text) on commit drop;
insert into claimed values (1, pg_temp.ask(pg_temp.fx('lee'), format(
    'select string_agg(encode(key_package, %L), %L order by encode(key_package, %L)) from public.key_packages_claim(%L, %L)',
    'hex', ',', 'hex', pg_temp.fx('gc'), pg_temp.fx('mem'))));
select matches((select got from claimed where n = 1),
  '^a[123],b1$', 'a member of the conversation gets one key package for each of the person''s devices');
select is(
  (select count(*) from public.key_packages
    where claimed_by = pg_temp.fx('lee') and claimed_for_conversation = pg_temp.fx('gc') and claimed_at is not null),
  2::bigint, 'each is stamped with who claimed it and for which conversation');
insert into claimed values (2, pg_temp.ask(pg_temp.fx('tia'), format(
    'select string_agg(encode(key_package, %L), %L) from public.key_packages_claim(%L, %L)',
    'hex', ',', pg_temp.fx('gc'), pg_temp.fx('mem'))));
select matches((select got from claimed where n = 2),
  '^a[123]$', 'the next claim gets a different package: none is handed out twice, and a device with none left is left out');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.key_packages_remaining(%L)', pg_temp.fx('mem_2'))),
  '0', 'the second device has none left');
insert into claimed values (3, pg_temp.ask(pg_temp.fx('lee'), format(
    'select string_agg(encode(key_package, %L), %L) from public.key_packages_claim(%L, %L, %L)',
    'hex', ',', pg_temp.fx('gc'), pg_temp.fx('mem'), pg_temp.fx('mem_1'))));
select matches((select got from claimed where n = 3),
  '^a[123]$', 'a claim can name one device');
select is(pg_temp.claim('lee', 'gc', 'mem', 'mem_1'), '0',
  'a third claim in a day for the same device and conversation gets nothing, so a member can''t drain a supply');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_1'), 'a1', 'hex')),
  '0', 'a package that was already handed out is not stored again');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_1'), 'a5', 'hex')),
  '1', 'the device tops its supply up');
select is(pg_temp.claim('lee', 'gc', 'mem', 'mem_1'), '0', 'and the same claimer still gets nothing for it today');
insert into claimed values (4, pg_temp.ask(pg_temp.fx('mem'), format(
    'select string_agg(encode(key_package, %L), %L) from public.key_packages_claim(%L, %L, %L)',
    'hex', ',', pg_temp.fx('gc'), pg_temp.fx('mem'), pg_temp.fx('mem_1'))));
select is((select got from claimed where n = 4), 'a5',
  'a person can claim for their own other device, to add it');
select is(
  (select string_agg(p, ',' order by p) from claimed, regexp_split_to_table(got, ',') p),
  'a1,a2,a3,a5,b1', 'the claims returned five different packages between them');
select is(
  (select string_agg(encode(key_package, 'hex'), ',' order by encode(key_package, 'hex'))
     from public.key_packages where claimed_at is not null and device_id in (select id from fx)),
  'a1,a2,a3,a5,b1', 'across every claim, each package went out exactly once');

-- The hourly limit, with one claim left: tia has claimed 1, and 998 more are
-- written as hers, from another device, for some other conversation.
insert into public.key_packages (org_id, device_id, key_package, claimed_at, claimed_by, claimed_for_conversation)
select pg_temp.fx('org'), pg_temp.fx('out_1'), int4send(n), now(), pg_temp.fx('tia'), gen_random_uuid()
from generate_series(1, 998) n;
select is(
  pg_temp.ask(pg_temp.fx('mem'), format(
    'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_1'), 'a6', 'hex'))
  || pg_temp.ask(pg_temp.fx('mem'), format(
    'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('mem_2'), 'b2', 'hex')),
  '11', 'each device has a package to give');
select is(pg_temp.claim('tia', 'gc', 'mem'), '1',
  'a claim for two devices with one left in the hour gets one package, not two');
select is(pg_temp.claim('tia', 'gc', 'mem'), 'MS002', 'and the next claim is refused');
delete from public.key_packages where device_id = pg_temp.fx('out_1');

-- The limit across conversations: 20 of lee's device's packages are written as
-- claimed by tia today, for other conversations they share.
insert into public.key_packages (org_id, device_id, key_package, claimed_at, claimed_by, claimed_for_conversation)
select pg_temp.fx('org'), pg_temp.fx('lee_1'), int4send(n), now(), pg_temp.fx('tia'), gen_random_uuid()
from generate_series(1, 20) n;
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.key_packages_upload(%L, array[decode(%L, %L)])', pg_temp.fx('lee_1'), 'c1', 'hex')),
  '1', 'a device has a package to give');
select is(pg_temp.claim('tia', 'gc', 'lee'), '0',
  'a member who took 20 of a device''s packages today gets none for it in another conversation');
select is(pg_temp.claim('mem', 'gc', 'lee'), '1', 'while another member still can');
delete from public.key_packages
 where device_id = pg_temp.fx('lee_1') and claimed_for_conversation <> pg_temp.fx('gc');

-- ── The ordered log ─────────────────────────────────────────────────────────
-- A device's removal locks its row and then waits for the sender lock, so a
-- writer that took the sender lock first and then needed the row would
-- deadlock with it. One session can't race two, so this reads the order.
select ok(
  (select position('for key share' in prosrc) between 1 and position('pg_advisory_xact_lock' in prosrc)
     from pg_proc where oid = 'public.mls_send_lock(uuid, uuid, uuid[])'::regprocedure)
  and (select position('mls_send_lock(' in prosrc) between 1 and position('for update' in prosrc)
         and prosrc like '%mls_send_lock(_org, _me, _device_id || coalesce(_welcome_device_ids%'
     from pg_proc where oid = 'public.conversation_commit(uuid, uuid, bigint, bytea, uuid[], bytea[], uuid[])'::regprocedure)
  and (select position('mls_send_lock(' in prosrc) between 1 and position('for update' in prosrc)
     from pg_proc where oid = 'public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean)'::regprocedure)
  and (select prosrc not like '%pg_advisory_xact_lock%'
     from pg_proc where oid = 'public.mls_send_allowed(uuid, uuid, uuid)'::regprocedure),
  'a send or commit locks its device rows, then the sender lock, then the conversation');
select is((select epoch::text || ':' || last_seq::text from public.conversations where id = pg_temp.fx('gc')),
  '0:0', 'a conversation starts at epoch 0 with no rows');
select is(pg_temp.send('out', 'out_1', 'gc', 0), 'MS003', 'a person outside the conversation can''t post to it');
select is(pg_temp.send('bob', 'bob_1', 'gc', 0), 'MS003', 'another church''s member can''t post to it');
select is(pg_temp.send('lee', 'mem_1', 'gc', 0), 'MS003', 'nobody sends from another person''s device');
select is(pg_temp.commit('out', 'out_1', 'gc', 0), 'MS003', 'a person outside the conversation can''t commit to it');
select is(pg_temp.commit('lee', 'mem_1', 'gc', 0), 'MS003', 'nobody commits from another person''s device');
select is((select last_seq from public.conversations where id = pg_temp.fx('gc')), 0::bigint,
  'a refused row takes no sequence number');

-- lee's device makes the first commit and welcomes mem's two devices.
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 0, decode(%L, %L), array[%L, %L]::uuid[], array[decode(%L, %L), decode(%L, %L)])',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c1', 'hex',
  pg_temp.fx('mem_1'), pg_temp.fx('mem_2'), 'e1', 'hex', 'e2', 'hex')),
  '1', 'the first commit is taken at epoch 0 and gets sequence number 1');
select is((select epoch::text || ':' || last_seq::text from public.conversations where id = pg_temp.fx('gc')),
  '1:3', 'the conversation moves to epoch 1, and the two welcomes took numbers 2 and 3');
select is(
  (select string_agg(seq || ' ' || content_type || ' ' || epoch, ', ' order by seq)
     from public.mls_messages where conversation_id = pg_temp.fx('gc')),
  '1 commit 0, 2 welcome 1, 3 welcome 1', 'the commit is stored in its epoch and each welcome in the one it joins');

-- Two devices that each made a commit in epoch 1: the first wins.
select is(pg_temp.commit('mem', 'mem_1', 'gc', 1), '4', 'a commit for the current epoch is taken');
select is(pg_temp.commit('lee', 'lee_1', 'gc', 1), 'MS008', 'a second commit made in that same epoch is refused as stale');
select is(pg_temp.commit('lee', 'lee_1', 'gc', 0), 'MS008', 'so is one from an earlier epoch');
select is(pg_temp.commit('lee', 'lee_1', 'gc', 5), 'MS008', 'and one that names an epoch the conversation hasn''t reached');
select is((select epoch::text || ':' || last_seq::text from public.conversations where id = pg_temp.fx('gc')),
  '2:4', 'a refused commit stores nothing and moves nothing');
select is(pg_temp.send('lee', 'lee_1', 'gc', 1), 'MS008',
  'a message encrypted in an earlier epoch is refused too, so a phone catches up before it sends');
select is(pg_temp.send('lee', 'lee_1', 'gc', 2), '5', 'a message in the current epoch gets the next number');
select is(pg_temp.send('mem', 'mem_2', 'gc', 2), '6', 'and the next sender the one after');
select is(
  (select array_agg(seq order by seq) from public.mls_messages where conversation_id = pg_temp.fx('gc')),
  array[1, 2, 3, 4, 5, 6]::bigint[], 'sequence numbers have no gaps and no ties');
select is(pg_temp.send('out', 'out_1', 'hc', 0), '1', 'another conversation counts from 1 on its own');

-- The id is the sender's to choose, so a retry after a dropped reply is safe.
insert into fx values ('retry', gen_random_uuid());
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L), %L)',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'application', 'aa', 'hex', pg_temp.fx('retry'))),
  '7', 'a row sent with an id of the sender''s choosing is stored');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L), %L)',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'application', 'aa', 'hex', pg_temp.fx('retry'))),
  '7', 'sending it again returns the same number');
select is((select count(*) from public.mls_messages where conversation_id = pg_temp.fx('gc')), 7::bigint,
  'and stores nothing new');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L), %L)',
  pg_temp.fx('gc'), pg_temp.fx('mem_1'), 'application', 'aa', 'hex', pg_temp.fx('retry'))),
  'MS005', 'another device can''t reuse that id');

select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'commit', 'aa', 'hex')),
  'MS005', 'a commit can''t be slipped in as a plain row');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'welcome', 'aa', 'hex')),
  'MS005', 'nor a welcome');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, %L::bytea)',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'application', '')),
  'MS005', 'an empty row is refused');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(repeat(%L, 65537), %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'application', 'aa', 'hex')),
  'MS005', 'a row over 65536 bytes is refused');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.mls_message_send(%L, %L, %L, 2, decode(%L, %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'proposal', 'aa', 'hex')),
  '8', 'a proposal is stored like a message');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.mls_messages (conversation_id, seq, sender_device_id, content_type, epoch, ciphertext) '
  || 'values (%L, 99, %L, %L, 2, decode(%L, %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'application', 'aa', 'hex')),
  '42501', 'no client inserts a row directly, so none picks its own sequence number');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversations set epoch = 9, last_seq = 9 where id = %L', pg_temp.fx('gc'))),
  '42501', 'no client moves a conversation''s epoch or sequence number');

-- ── Welcomes ────────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select string_agg(seq::text, %L order by seq) from public.mls_messages where conversation_id = %L and content_type = %L',
  ',', pg_temp.fx('gc'), 'welcome')),
  '2,3', 'the person whose devices were welcomed sees both welcome rows');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select count(*) from public.mls_messages where conversation_id = %L and content_type = %L',
  pg_temp.fx('gc'), 'welcome')),
  '0', 'the member who sent them sees no welcome row');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select count(*) from public.mls_messages where conversation_id = %L and content_type = %L',
  pg_temp.fx('gc'), 'welcome')),
  '0', 'another member of the conversation sees none either');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select count(*) from public.mls_messages where conversation_id = %L', pg_temp.fx('gc'))),
  '6', 'but reads every other row');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select string_agg(seq::text, %L order by seq) from public.mls_messages_fetch(%L, %L) where content_type = %L',
  ',', pg_temp.fx('gc'), pg_temp.fx('mem_1'), 'welcome')),
  '2', 'a device''s fetch returns only its own welcome');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select string_agg(seq::text, %L order by seq) from public.mls_messages_fetch(%L, %L) where content_type = %L',
  ',', pg_temp.fx('gc'), pg_temp.fx('mem_2'), 'welcome')),
  '3', 'and the person''s other device only the other one');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select count(*) from public.mls_messages_fetch(%L, %L)', pg_temp.fx('gc'), pg_temp.fx('mem_1'))),
  'MS003', 'nobody fetches as another person''s device');
select is(pg_temp.ask(pg_temp.fx('out'), format(
  'select count(*) from public.mls_messages_fetch(%L, %L)', pg_temp.fx('gc'), pg_temp.fx('out_1'))),
  '0', 'a person outside the conversation fetches nothing');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 2, decode(%L, %L), array[%L]::uuid[], array[decode(%L, %L)])',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c2', 'hex', pg_temp.fx('out_1'), 'e3', 'hex')),
  'MS004', 'a welcome can''t go to a device whose owner isn''t in the conversation');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 2, decode(%L, %L), array[%L]::uuid[], array[decode(%L, %L)])',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c2', 'hex', pg_temp.fx('bob_1'), 'e3', 'hex')),
  'MS004', 'nor to another church''s device');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 2, decode(%L, %L), array[%L]::uuid[], %L::bytea[])',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c2', 'hex', pg_temp.fx('tia_1'), '{}')),
  'MS005', 'a commit must carry one welcome for each device it names');
select is((select epoch::text || ':' || last_seq::text from public.conversations where id = pg_temp.fx('gc')),
  '2:8', 'a commit refused for its welcomes stores nothing');

-- ── Paging ──────────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select string_agg(seq::text, %L) from public.mls_messages_fetch(%L, %L, 4)',
  ',', pg_temp.fx('gc'), pg_temp.fx('lee_1'))),
  '5,6,7,8', 'rows after a sequence number come in order');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select string_agg(seq::text, %L) from public.mls_messages_fetch(%L, %L, null, 6, 2)',
  ',', pg_temp.fx('gc'), pg_temp.fx('lee_1'))),
  '5,4', 'rows before a sequence number come newest first, as many as asked');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select string_agg(seq::text, %L) from public.mls_messages_fetch(%L, %L, 4, 8)',
  ',', pg_temp.fx('gc'), pg_temp.fx('lee_1'))),
  '5,6,7', 'both bounds together give the rows between');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select encode(ciphertext, %L) from public.mls_messages_fetch(%L, %L, 4, 6)',
  'hex', pg_temp.fx('gc'), pg_temp.fx('lee_1'))),
  'c0ffee', 'a row comes back with the bytes it was sent with');
select ok(
  (select indisunique from pg_index i
    where i.indrelid = 'public.mls_messages'::regclass
      and pg_get_indexdef(i.indexrelid) like '%(conversation_id, seq)%'),
  'one unique index on (conversation_id, seq) serves both directions');

-- ── Changes the server queues for the next commit ───────────────────────────
-- The first commit welcomed mem's devices and none of tia's five.
select is(
  (select count(*) filter (where conversation_id = pg_temp.fx('gc') and change = 'add'
                             and profile_id = pg_temp.fx('tia') and device_id is not null)::text
          || ' of ' || count(*)::text
     from public.conversation_pending_changes
    where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  '5 of 5',
  'a first commit queues an add for each device it carried no welcome for, and nothing else is queued so far');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('tia');
select is(
  (select change || ':' || (device_id is null)::text from public.conversation_pending_changes
    where conversation_id = pg_temp.fx('gc') and profile_id = pg_temp.fx('tia') and device_id is null),
  'remove:true', 'leaving a group queues the person''s removal from its chat');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select count(*) from public.mls_messages where conversation_id = %L', pg_temp.fx('gc'))),
  '0', 'and delivery to them stops at once, before any device commits it');
select is(pg_temp.send('tia', 'tia_1', 'gc', 2), 'MS003', 'they can no longer post');
select is(pg_temp.claim('tia', 'gc', 'lee'), 'MS003', 'or claim a member''s key package');
select is(pg_temp.claim('lee', 'gc', 'tia'), 'MS003', 'and nobody can claim theirs for that chat');
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('out'), 'member');
select is(
  (select change || ':' || (device_id is null)::text from public.conversation_pending_changes
    where conversation_id = pg_temp.fx('gc') and profile_id = pg_temp.fx('out')),
  'add:true', 'joining a group queues the person''s add to its chat');
select is((select count(*) from public.conversation_pending_changes where conversation_id = pg_temp.fx('hc')),
  0::bigint, 'nothing is queued for a conversation that has had no commit yet');
select is(pg_temp.device('lee', 2), '', 'a member registers a new phone');
select is(
  (select change from public.conversation_pending_changes
    where conversation_id = pg_temp.fx('gc') and device_id = pg_temp.fx('lee_2')),
  'add', 'which queues that device''s add to each conversation they are in');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.device_remove(%L)', pg_temp.fx('mem_2'))), '',
  'a member removes a lost phone');
select is(
  (select change from public.conversation_pending_changes
    where conversation_id = pg_temp.fx('gc') and device_id = pg_temp.fx('mem_2')),
  'remove', 'which queues that device''s removal');
select is(
  (select count(*) from public.mls_messages where conversation_id = pg_temp.fx('gc') and seq = 6
      and sender_device_id is null),
  1::bigint, 'the row that device sent stays, with no sender');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.conversation_pending_changes where conversation_id = %L', pg_temp.fx('gc'))),
  '9', 'a member of the conversation reads its pending changes');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select count(*) from public.conversation_pending_changes where conversation_id = %L', pg_temp.fx('gc'))),
  '0', 'a person outside it doesn''t');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select count(*) from public.conversation_pending_changes'),
  '0', 'nor another church''s member');
-- A commit names the changes it carries; they go in the same transaction.
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 1, decode(%L, %L), %L::uuid[], %L::bytea[], '
  || '(select array_agg(id) from public.conversation_pending_changes where conversation_id = %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c3', 'hex', '{}', '{}', pg_temp.fx('gc'))),
  'MS008', 'a stale commit settles nothing');
select is((select count(*) from public.conversation_pending_changes where conversation_id = pg_temp.fx('gc')),
  9::bigint, 'its pending changes are all still queued');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select public.conversation_commit(%L, %L, 2, decode(%L, %L), %L::uuid[], %L::bytea[], '
  || '(select array_agg(id) from public.conversation_pending_changes where conversation_id = %L and change = %L))',
  pg_temp.fx('gc'), pg_temp.fx('lee_1'), 'c3', 'hex', '{}', '{}', pg_temp.fx('gc'), 'remove')),
  '9', 'a commit in the current epoch is taken');
select is(
  (select string_agg(change, ',' order by change) from public.conversation_pending_changes
    where conversation_id = pg_temp.fx('gc')),
  'add,add,add,add,add,add,add', 'and deletes exactly the changes it named');

-- ── Sending too fast ────────────────────────────────────────────────────────
-- hc has one member and one device, so its counts are its own. The device has
-- one row there already. pg_temp.now_window() stamps the rows a check should
-- count, from a sequence number on, and any removed device's count, with the
-- present, so a slow runner can't let them age out of the minute first.
create function pg_temp.now_window(_from_seq bigint) returns void language sql as $$
  update public.mls_messages set created_at = clock_timestamp()
   where conversation_id = pg_temp.fx('hc') and seq >= _from_seq;
  update public.removed_device_sends set removed_at = clock_timestamp() where profile_id = pg_temp.fx('out');
$$;
do $$
begin
  perform pg_temp.send('out', 'out_1', 'hc', 0) from generate_series(1, 119);
end $$;
select is((select count(*) from public.mls_messages where conversation_id = pg_temp.fx('hc')), 120::bigint,
  'a device stores 120 rows in a minute');
select pg_temp.now_window(1);
select is(pg_temp.send('out', 'out_1', 'hc', 0), 'MS002', 'and the next is refused');
select is(pg_temp.commit('out', 'out_1', 'hc', 0), 'MS002', 'a commit counts against the same limit');
select is(pg_temp.device('out', 2), '', 'the person registers a second device');
do $$
begin
  perform pg_temp.send('out', 'out_2', 'hc', 0) from generate_series(1, 120);
end $$;
select is((select count(*) from public.mls_messages where conversation_id = pg_temp.fx('hc')), 240::bigint,
  'a second device has its own 120');
select is(pg_temp.device('out', 3), '', 'the person registers a third device');
select pg_temp.now_window(1);
select is(pg_temp.send('out', 'out_3', 'hc', 0), 'MS002',
  'but a person is held to 240 rows a minute across their devices');
update public.mls_messages set created_at = created_at - interval '2 minutes'
  where conversation_id = pg_temp.fx('hc');
select is(pg_temp.send('out', 'out_3', 'hc', 0), '241', 'a minute later they can send again');

-- A removed device's rows lose their sender, so its count is carried over.
do $$
begin
  perform pg_temp.send('out', 'out_3', 'hc', 0) from generate_series(1, 119);
end $$;
select pg_temp.now_window(241);
select is(pg_temp.ask(pg_temp.fx('out'), format('select public.device_remove(%L)', pg_temp.fx('out_3'))), '',
  'the person removes a device that stored 120 rows this minute');
select is((select sum(sent) from public.removed_device_sends where profile_id = pg_temp.fx('out')), 120::bigint,
  'how many it stored is kept for the person');
do $$
begin
  perform pg_temp.send('out', 'out_2', 'hc', 0) from generate_series(1, 120);
end $$;
select pg_temp.now_window(241);
select is(pg_temp.send('out', 'out_1', 'hc', 0), 'MS002',
  'and still counts against them, so removing a device doesn''t start the limit again');
update public.removed_device_sends set removed_at = removed_at - interval '2 minutes'
  where profile_id = pg_temp.fx('out');
select is(pg_temp.send('out', 'out_1', 'hc', 0), '481', 'a minute after the removal it no longer counts');

-- ── A membership row moved in place ─────────────────────────────────────────
select is(pg_temp.commit('out', 'out_1', 'hc', 0), '482', 'the other group''s chat gets its first commit');
update public.group_members set group_id = pg_temp.fx('h')
  where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('mem');
select is(
  (select string_agg(x, ',' order by x) from (
     select case conversation_id when pg_temp.fx('gc') then 'gc' when pg_temp.fx('hc') then 'hc' end || ':' || change as x
     from public.conversation_pending_changes
     where profile_id = pg_temp.fx('mem') and device_id is null) q),
  'gc:remove,hc:add', 'moving a membership row to another group queues a removal from the old chat and an add to the new');
update public.group_members set role = 'leader'
  where group_id = pg_temp.fx('h') and profile_id = pg_temp.fx('mem');
select is(
  (select count(*) from public.conversation_pending_changes
    where profile_id = pg_temp.fx('mem') and device_id is null),
  2::bigint, 'a change of role queues nothing');

select * from finish();
rollback;
