-- Messages access suite: who can read and post in each kind of conversation.
-- The church switch refuses everything while off; a group chat and a team chat
-- follow current membership, so leaving removes access in the same
-- transaction; a direct message or chat starts only between approved members
-- with an account who share a group; a block closes a direct message both
-- ways; read points and reports stay with the people they belong to; and no
-- client role writes the ciphertext log except through mls_message_send().
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_access_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(229);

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

-- As the named role with no person: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.as_role(_role text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('role', _role)::text, true);
  execute format('set local role %I', _role);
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

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- An application message from the person's device in the conversation's
-- current epoch: 'sent' or the SQLSTATE. The row's id is stored under _key.
create function pg_temp.post(_who text, _conversation text, _key text default null, _device text default null)
  returns text language plpgsql as $$
declare
  _id uuid := gen_random_uuid();
  _sql text := format(
    'select public.mls_message_send(%L, %L, %L, %s, %L::bytea, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(coalesce(_device, _who) || '.device'), 'application',
    (select epoch from public.conversations where id = pg_temp.fx(_conversation)), '\x00ff', _id);
  _seq bigint;
  r text := 'sent';
begin
  perform pg_temp.enter(pg_temp.fx(_who));
  begin
    execute _sql into _seq;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  if r = 'sent' and _key is not null then
    insert into fx values (_key, _id);
  end if;
  return r;
end $$;

-- What the person reads of a conversation, as
-- <conversations rows>/<mls_messages rows>/<conversation_pending_changes rows>.
create function pg_temp.sees(_who text, _conversation text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select (select count(*) from public.conversations where id = %1$L) || ''/'' ||
            (select count(*) from public.mls_messages where conversation_id = %1$L) || ''/'' ||
            (select count(*) from public.conversation_pending_changes where conversation_id = %1$L)',
    pg_temp.fx(_conversation)));
$$;

-- The triggers queue a pending change only after a conversation's first
-- commit, which this suite never makes, so each conversation gets one here.
create function pg_temp.queue_change(_conversation text) returns void language sql as $$
  insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
  select c.org_id, c.id, 'add', gen_random_uuid() from public.conversations c where c.id = pg_temp.fx(_conversation);
$$;

create function pg_temp.read_point(_who text, _conversation text) returns bigint language sql as $$
  select last_read_seq from public.conversation_members
  where conversation_id = pg_temp.fx(_conversation) and profile_id = pg_temp.fx(_who);
$$;

-- ── Fixture: two churches ───────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, tom, tia, gil, ray, pending pen and nol,
-- who has no account, are members; ray holds the teams permission) with team T
-- (tom leads; mem and tia are on it), and group H (out leads, nobody else).
-- ann is a church admin in no group; solo is in no group.
-- Church B: bob, in its own group.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _h uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
  _t uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name) values (_org, 'Messages Church'), (_other, 'Other Church');
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into public.teams (id, org_id, group_id, name) values (_t, _org, _g, 'T');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg), ('t', _t);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@messages.test', r)
from (values
  ('ann', 'org', 'admin'), ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('tom', 'org', 'member'),
  ('tia', 'org', 'member'), ('gil', 'org', 'member'), ('ray', 'org', 'member'), ('pen', 'org', 'pending'),
  ('nol', 'org', 'member'), ('out', 'org', 'member'), ('solo', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

update public.profiles set has_login = false where id = pg_temp.fx('nol');

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'tom', 'member'),
  ('org', 'g', 'tia', 'member'), ('org', 'g', 'gil', 'member'), ('org', 'g', 'ray', 'member'),
  ('org', 'g', 'pen', 'member'), ('org', 'g', 'nol', 'member'), ('org', 'h', 'out', 'leader'),
  ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('ray'), 'teams');

insert into public.team_members (org_id, team_id, profile_id, is_leader)
select pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx(k), l
from (values ('tom', true), ('mem', false), ('tia', false)) v (k, l);

-- device_register() refuses while Messages is off, so the phones are put here.
with made as (
  insert into public.devices (id, org_id, profile_id, credential_key)
  select gen_random_uuid(), p.org_id, p.id, decode(repeat('ab', 32), 'hex')
  from fx join public.profiles p on p.id = fx.id
  returning id, profile_id
)
insert into fx select fx.key || '.device', made.id from made join fx on fx.id = made.profile_id;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'tc', id from public.conversations where team_id = pg_temp.fx('t')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

select pg_temp.queue_change(k) from (values ('gc'), ('tc'), ('bgc')) v (k);

-- ── The church switch ───────────────────────────────────────────────────────
select is(
  (select array_agg(messages_enabled) from public.organizations where id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  array[false, false], 'Messages is off for a new church');
select is((select kind from public.conversations where id = pg_temp.fx('gc')), 'group', 'a new group gets its chat');
select is((select kind from public.conversations where id = pg_temp.fx('tc')), 'team', 'a new team gets its chat');
select is(pg_temp.sees('mem', 'gc'), '0/0/0', 'switch off: a member sees no conversation');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.conversation_list()'),
  '0', 'switch off: a member''s list is empty');
select is(pg_temp.post('mem', 'gc'), 'MS001', 'switch off: a member''s message is refused');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('lee'))),
  'MS001', 'switch off: nobody starts a direct message');
select is(pg_temp.as_role('service_role', format(
  'insert into public.mls_messages (org_id, conversation_id, seq, content_type, epoch, ciphertext)
   values (%L, %L, 1, ''application'', 0, ''\x01'')', pg_temp.fx('org'), pg_temp.fx('gc'))),
  'MS001', 'switch off: the service role''s insert is refused too');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.organizations set messages_enabled = true where id = %L', pg_temp.fx('org'))),
  'rows:0', 'a member can''t turn Messages on');
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.organizations set messages_enabled = true where id = %L', pg_temp.fx('org'))),
  'rows:1', 'a church admin turns Messages on');
update public.organizations set messages_enabled = true where id = pg_temp.fx('other_org');
select is(pg_temp.as_role('service_role', format(
  'insert into public.mls_messages (org_id, conversation_id, seq, content_type, epoch, ciphertext)
   values (%L, %L, 1, ''application'', 0, ''\x01'')', pg_temp.fx('other_org'), pg_temp.fx('bgc'))),
  'rows:1', 'switch on: the service role''s insert goes through, so the refusal was the switch');
-- That row took sequence number 1 without moving the conversation's last_seq.
delete from public.mls_messages where conversation_id = pg_temp.fx('bgc');
select is(pg_temp.post('bob', 'bgc'), 'sent', 'another church''s member posts in their own group''s chat');

-- ── Group chat ──────────────────────────────────────────────────────────────
select is(pg_temp.post('mem', 'gc', 'm1'), 'sent', 'a group member posts in the group''s chat');
select is(pg_temp.sees('mem', 'gc'), '1/1/1', 'a group member reads the chat, its rows and its pending changes');
select is(pg_temp.sees('lee', 'gc'), '1/1/1', 'so does another group member');
select is(pg_temp.sees('out', 'gc'), '0/0/0', 'someone in another group reads nothing of it');
select is(pg_temp.post('out', 'gc'), 'MS003', 'someone in another group can''t post');
select is(pg_temp.sees('ann', 'gc'), '0/0/0', 'a church admin in no group reads nothing of it');
select is(pg_temp.post('ann', 'gc'), 'MS003', 'a church admin in no group can''t post');
select is(pg_temp.sees('bob', 'gc'), '0/0/0', 'another church''s member reads nothing of it');
select is(pg_temp.post('bob', 'gc'), 'MS003', 'another church''s member can''t post');
select is(pg_temp.post('mem', 'gc', null, 'lee'), 'MS003', 'nobody posts from someone else''s device');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.mls_messages (conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
   values (%L, 2, %L, ''application'', 0, ''\x01'')', pg_temp.fx('gc'), pg_temp.fx('mem.device'))),
  '42501', 'a client can''t insert a row into the log');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.mls_messages set ciphertext = ''\x02'' where id = %L', pg_temp.fx('m1'))),
  '42501', 'a client can''t update a row');
select is(pg_temp.attempt(pg_temp.fx('mem'), format('delete from public.mls_messages where id = %L', pg_temp.fx('m1'))),
  '42501', 'a client can''t delete a row');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_reader(%L, %L)', pg_temp.fx('gc'), pg_temp.fx('lee'))),
  '42501', 'a client can''t ask whether another person can read a conversation');

select is(pg_temp.sees('gil', 'gc'), '1/1/1', 'before leaving the group, a member reads its chat');
select is(pg_temp.attempt(pg_temp.fx('gil'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('gc'), pg_temp.fx('gil'))),
  'rows:1', 'and keeps a read point for it');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.sees('gil', 'gc'), '0/0/0', 'leaving the group ends reading at once');
select is(pg_temp.post('gil', 'gc'), 'MS003', 'leaving the group ends posting at once');
select is(pg_temp.attempt(pg_temp.fx('gil'), format(
  'update public.conversation_members set last_read_seq = 1, muted = true where conversation_id = %L', pg_temp.fx('gc'))),
  'rows:0', 'having left, they can''t move the read point they kept');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('gil'));
select is(pg_temp.sees('gil', 'gc'), '1/1/1', 'rejoining the group restores reading');
select is(pg_temp.post('gil', 'gc'), 'sent', 'and posting');
select is(pg_temp.attempt(pg_temp.fx('gil'), format(
  'update public.conversation_members set last_read_seq = 1 where conversation_id = %L', pg_temp.fx('gc'))),
  'rows:1', 'and their read point');

insert into public.group_settings (org_id, group_id, chat_enabled) values (pg_temp.fx('org'), pg_temp.fx('g'), false);
select is(pg_temp.sees('mem', 'gc'), '0/0/0', 'group chat switch off: a member reads nothing of it');
select is(pg_temp.post('mem', 'gc'), 'MS003', 'group chat switch off: a member can''t post');
select is(pg_temp.sees('lee', 'gc'), '0/0/0', 'group chat switch off: nor does the group''s leader read it');
select is(pg_temp.post('lee', 'gc'), 'MS003', 'group chat switch off: or post');
select is(pg_temp.sees('mem', 'tc'), '1/0/1', 'group chat switch off: the group''s team chat stays open');
update public.group_settings set chat_enabled = true where group_id = pg_temp.fx('g');
select is(pg_temp.sees('mem', 'gc'), '1/2/1', 'group chat switch back on: the rows are still there');

-- ── Team chat ───────────────────────────────────────────────────────────────
select is(pg_temp.post('tom', 'tc', 't1'), 'sent', 'a team member posts in the team''s chat');
select is(pg_temp.sees('tia', 'tc'), '1/1/1', 'another team member reads the chat, its rows and its pending changes');
select is(pg_temp.sees('lee', 'tc'), '0/0/0', 'the group''s leader, not on the team, reads nothing of it');
select is(pg_temp.post('lee', 'tc'), 'MS003', 'someone not on the team can''t post');
select is(pg_temp.sees('ann', 'tc'), '0/0/0', 'a church admin not on the team reads nothing of it');
select is(pg_temp.post('ann', 'tc'), 'MS003', 'a church admin not on the team can''t post');
select is(pg_temp.sees('bob', 'tc'), '0/0/0', 'another church''s member reads nothing of it');
select is(pg_temp.post('bob', 'tc'), 'MS003', 'another church''s member can''t post');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.mls_messages (conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
   values (%L, 2, %L, ''application'', 0, ''\x01'')', pg_temp.fx('tc'), pg_temp.fx('tom.device'))),
  '42501', 'a team lead can''t insert a row into the log either');

delete from public.team_members where team_id = pg_temp.fx('t') and profile_id = pg_temp.fx('tia');
select is(pg_temp.sees('tia', 'tc'), '0/0/0', 'leaving the team ends reading at once');
select is(pg_temp.post('tia', 'tc'), 'MS003', 'leaving the team ends posting at once');
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx('tia'));
select is(pg_temp.sees('tia', 'tc'), '1/1/1', 'rejoining the team restores reading');
select is(pg_temp.post('tia', 'tc'), 'sent', 'and posting');

select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'MS003', 'a team member who isn''t a lead can''t set the team''s chat');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'MS006', 'another church''s member can''t find the team');
select is((select chat_enabled from public.teams where id = pg_temp.fx('t')), true, 'and the team''s chat is still on');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'rows:1', 'a team lead turns the team''s chat off');
select is(pg_temp.sees('mem', 'tc'), '0/0/0', 'team chat switch off: a team member reads nothing of it');
select is(pg_temp.sees('tom', 'tc'), '0/0/0', 'team chat switch off: nor does the team lead');
select is(pg_temp.post('tom', 'tc'), 'MS003', 'team chat switch off: nobody posts');
select is(pg_temp.sees('mem', 'gc'), '1/2/1', 'team chat switch off: the group''s chat stays open');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.team_chat_set(%L, true)', pg_temp.fx('t'))),
  'rows:1', 'the group''s leader turns it back on');
select is(pg_temp.sees('mem', 'tc'), '1/2/1', 'team chat switch back on: the rows are still there');
select is(pg_temp.attempt(pg_temp.fx('ray'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'rows:1', 'a member with the teams permission turns it off');
select is((select chat_enabled from public.teams where id = pg_temp.fx('t')), false, 'which is stored');
select is(pg_temp.attempt(pg_temp.fx('ann'), format('select public.team_chat_set(%L, true)', pg_temp.fx('t'))),
  'rows:1', 'a church admin turns it on');
select is((select chat_enabled from public.teams where id = pg_temp.fx('t')), true, 'which is stored');

-- ── A pending person ────────────────────────────────────────────────────────
select is(pg_temp.sees('pen', 'gc'), '0/0/0', 'a pending person in the group reads nothing of its chat');
select is(pg_temp.post('pen', 'gc'), 'MS003', 'a pending person in the group can''t post');
select is(pg_temp.ask(pg_temp.fx('pen'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS003', 'a pending person can''t start a direct message');
select is(pg_temp.ask(pg_temp.fx('pen'), format(
  'select public.conversation_start_chat(array[%L]::uuid[])', pg_temp.fx('mem'))),
  'MS003', 'a pending person can''t start a chat');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('pen'))),
  'MS004', 'nobody starts a direct message with a pending person');

-- ── Direct messages ─────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('nol'))),
  'MS004', 'nobody starts one with a member who has no account');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('solo'))),
  'MS004', 'two approved members who share no group can''t start one');
select is(pg_temp.ask(pg_temp.fx('ann'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS004', 'a church admin can''t start one with someone they share no group with');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('bob'))),
  'MS004', 'nobody starts one with another church''s member');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS004', 'nobody starts one with themself');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', gen_random_uuid())),
  'MS004', 'an id that names nobody gets the same answer');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select public.conversation_start_direct(null)'),
  'MS004', 'and so does no id');

insert into fx select 'dm', pg_temp.ask(pg_temp.fx('mem'),
  format('select public.conversation_start_direct(%L)', pg_temp.fx('lee')))::uuid;
select pg_temp.queue_change('dm');
select is((select kind from public.conversations where id = pg_temp.fx('dm')), 'direct',
  'two approved members who share a group start a direct message');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  pg_temp.fx('dm')::text, 'the other person starting it gets the same direct message');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('lee'))),
  pg_temp.fx('dm')::text, 'and so does the first person starting it again');
select is(pg_temp.post('mem', 'dm', 'd1'), 'sent', 'one of the two posts');
select is(pg_temp.sees('lee', 'dm'), '1/1/1', 'the other reads it');
select is(pg_temp.post('lee', 'dm'), 'sent', 'and posts');
select is(pg_temp.sees('tom', 'dm'), '0/0/0', 'a third person reads nothing of the direct message');
select is(pg_temp.post('tom', 'dm'), 'MS003', 'a third person can''t post');
select is(pg_temp.sees('ann', 'dm'), '0/0/0', 'a church admin reads nothing of a direct message they aren''t in');
select is(pg_temp.sees('bob', 'dm'), '0/0/0', 'nor does another church''s member');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('dm'))),
  '2', 'someone in it can list its two people');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('dm'))),
  '0', 'someone outside it can''t');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('dm'), pg_temp.fx('tom'))),
  '42501', 'nobody adds themself to a direct message');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('dm'), pg_temp.fx('tom'))),
  'MS003', 'and nobody in it adds a third person');

-- ── Blocking ────────────────────────────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('tom'))),
  '42501', 'nobody blocks on someone else''s behalf');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('mem'))),
  'rows:1', 'a person blocks another');
select is(pg_temp.ask(pg_temp.fx('lee'), 'select count(*) from public.blocked_people'),
  '1', 'the blocker sees the block they made');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.blocked_people'),
  '0', 'the blocked person can''t see it');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.blocked_people'),
  '0', 'nor can a church admin');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('lee'))),
  '23514', 'nobody blocks themself');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('bob'))),
  '23503', 'nobody blocks another church''s member');
select is(pg_temp.post('mem', 'dm'), 'MS003', 'blocked: the blocked person can''t post in their direct message');
select is(pg_temp.post('lee', 'dm'), 'MS003', 'blocked: neither can the blocker');
select is(pg_temp.sees('mem', 'dm'), '1/2/1', 'blocked: the earlier rows stay readable');
select is(pg_temp.post('mem', 'gc'), 'sent', 'blocked: the group''s chat they share is unaffected');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('lee'))),
  'MS004', 'blocked: the blocked person is told the other can''t be messaged');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS004', 'blocked: and so is the blocker');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L]::uuid[])', pg_temp.fx('lee'))),
  'MS004', 'blocked: no new chat between the two');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'delete from public.blocked_people where blocker_id = %L', pg_temp.fx('lee'))),
  'rows:0', 'the blocked person can''t remove the block');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'delete from public.blocked_people where blocked_id = %L', pg_temp.fx('mem'))),
  'rows:1', 'the blocker unblocks');
select is(pg_temp.post('mem', 'dm'), 'sent', 'unblocked: posting works again');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  pg_temp.fx('dm')::text, 'unblocked: and the direct message can be opened again');

-- ── Chats ───────────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('mem'), 'select public.conversation_start_chat(array[]::uuid[])'),
  'MS005', 'a chat needs someone else in it');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select public.conversation_start_chat(null)'),
  'MS005', 'no list of people is refused the same way');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L]::uuid[])', pg_temp.fx('mem'))),
  'MS005', 'and so is a list of only the starter');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L, null]::uuid[])', pg_temp.fx('lee'))),
  'MS005', 'a list with a missing id is refused');
select is(pg_temp.ask(pg_temp.fx('mem'),
  'select public.conversation_start_chat(array(select gen_random_uuid() from generate_series(1, 100)))'),
  'MS005', 'a chat can''t start with more than 99 other people');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L, %L]::uuid[])', pg_temp.fx('lee'), pg_temp.fx('pen'))),
  'MS004', 'a chat can''t include a pending person');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L, %L]::uuid[])', pg_temp.fx('lee'), pg_temp.fx('out'))),
  'MS004', 'or someone the starter shares no group with');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L, %L]::uuid[])', pg_temp.fx('lee'), pg_temp.fx('bob'))),
  'MS004', 'or another church''s member');

insert into fx select 'chat', pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L, %L]::uuid[])', pg_temp.fx('lee'), pg_temp.fx('tom')))::uuid;
select pg_temp.queue_change('chat');
select is((select kind from public.conversations where id = pg_temp.fx('chat')), 'chat', 'a member starts a chat with people they share a group with');
select is(pg_temp.sees('tom', 'chat'), '1/0/1', 'a person in the chat reads it');
select is(pg_temp.post('tom', 'chat', 'c1'), 'sent', 'and posts in it');
select is(pg_temp.sees('tia', 'chat'), '0/0/0', 'a person not in the chat reads nothing of it');
select is(pg_temp.post('tia', 'chat'), 'MS003', 'and can''t post');
select is(pg_temp.sees('ann', 'chat'), '0/0/0', 'a church admin reads nothing of a chat they aren''t in');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('chat'))),
  '3', 'someone in the chat can list its people');
select is(pg_temp.ask(pg_temp.fx('tia'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('chat'))),
  '0', 'someone outside it gets nobody');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('gc'))),
  '0', 'a group chat lists nobody: its people are the group''s');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('tc'))),
  '0', 'and a team chat lists nobody: its people are the team''s');

select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'MS003', 'nobody adds themself to a chat they aren''t in');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('solo'))),
  'MS004', 'nobody adds someone they share no group with');
insert into public.blocked_people (org_id, blocker_id, blocked_id) values (pg_temp.fx('org'), pg_temp.fx('gil'), pg_temp.fx('mem'));
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('gil'))),
  'MS004', 'blocked: the blocked person can''t add the blocker to a chat');
delete from public.blocked_people where blocker_id = pg_temp.fx('gil');
insert into public.blocked_people (org_id, blocker_id, blocked_id) values (pg_temp.fx('org'), pg_temp.fx('mem'), pg_temp.fx('gil'));
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('gil'))),
  'MS004', 'blocked: nor can the blocker add the blocked person');
delete from public.blocked_people where blocker_id = pg_temp.fx('mem');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[]::uuid[])', pg_temp.fx('chat'))),
  'MS005', 'adding needs at least one person');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('gc'), pg_temp.fx('tia'))),
  'MS003', 'nobody is added to a group chat: its people are the group''s');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'rows:1', 'someone in the chat adds a person they share a group with');
select is(pg_temp.sees('tia', 'chat'), '1/1/1', 'the added person reads the chat');
select is(pg_temp.post('tia', 'chat'), 'sent', 'and posts in it');

select is(pg_temp.ask(pg_temp.fx('out'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))),
  'MS006', 'someone not in a chat has nothing to leave');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_leave(%L)', pg_temp.fx('gc'))),
  'MS006', 'a group chat can''t be left that way');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_leave(%L)', pg_temp.fx('dm'))),
  'MS006', 'nor can a direct message');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))),
  'rows:1', 'a person leaves the chat');
select is(pg_temp.sees('tom', 'chat'), '0/0/0', 'having left, they read nothing of it');
select is(pg_temp.post('tom', 'chat'), 'MS003', 'and can''t post');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'update public.conversation_members set last_read_seq = 1, muted = true where conversation_id = %L', pg_temp.fx('chat'))),
  'rows:0', 'or move the read point they had');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))),
  'MS006', 'or leave a second time');
select is(pg_temp.ask(pg_temp.fx('tom'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tom'))),
  'MS003', 'or add themself back');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('chat'))),
  '3', 'the chat no longer lists them');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tom'))),
  'rows:1', 'someone still in the chat adds them back');
select is(pg_temp.sees('tom', 'chat'), '1/2/1', 'added back, they read the chat again');
select is(pg_temp.post('tom', 'chat'), 'sent', 'and post in it');

-- A chat of 99: mem and lee, and 97 people put there directly.
insert into fx select 'big', pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(array[%L]::uuid[])', pg_temp.fx('lee')))::uuid;
insert into public.conversation_members (conversation_id, org_id, profile_id)
select pg_temp.fx('big'), pg_temp.fx('org'), pg_temp.new_person(pg_temp.fx('org'), 'filler' || n || '@messages.test')
from generate_series(1, 97) n;
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('big'), pg_temp.fx('tom'))),
  'rows:1', 'a chat takes its 100th person');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('big'), pg_temp.fx('tia'))),
  'MS005', 'and refuses a 101st');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('big'))),
  '100', 'so it holds 100 people');

-- ── Read points ─────────────────────────────────────────────────────────────
create temp table newest on commit drop as
select fx.key, c.last_seq from fx join public.conversations c on c.id = fx.id;

select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.conversation_members (conversation_id, profile_id, last_read_seq) values (%L, %L, 999999)',
  pg_temp.fx('gc'), pg_temp.fx('lee'))),
  'rows:1', 'a group member adds their own row for the group''s chat');
select is(pg_temp.read_point('lee', 'gc'), (select last_seq from newest where key = 'gc'),
  'a read point past the newest row is held to it when the row is added');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_seq = 1 where conversation_id = %L', pg_temp.fx('gc'))),
  'rows:1', 'a person moves their own read point');
select is(pg_temp.read_point('lee', 'gc'), 1::bigint, 'to where they said');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_seq = 999999 where conversation_id = %L', pg_temp.fx('gc'))),
  'rows:1', 'a read point can be set past the newest row');
select is(pg_temp.read_point('lee', 'gc'), (select last_seq from newest where key = 'gc'),
  'and is held to the newest row');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_seq = -5 where conversation_id = %L', pg_temp.fx('gc'))),
  'rows:1', 'a read point can be set below zero');
select is(pg_temp.read_point('lee', 'gc'), 0::bigint, 'and is held to zero');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('tc'), pg_temp.fx('tom'))),
  'rows:1', 'a team member adds their own row for the team''s chat');
select is(pg_temp.attempt(pg_temp.fx('out'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('gc'), pg_temp.fx('out'))),
  '42501', 'a row in a group chat can''t be added by someone outside the group');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('tc'), pg_temp.fx('lee'))),
  '42501', 'or in a team chat by someone not on the team');
select is(pg_temp.attempt(pg_temp.fx('bob'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('gc'), pg_temp.fx('bob'))),
  '42501', 'or by another church''s member');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('gc'), pg_temp.fx('tom'))),
  '42501', 'nobody adds a row for someone else');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.conversation_members where conversation_id = %L', pg_temp.fx('gc'))),
  '0', 'group chat: nobody else''s row is readable');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) || ''/'' || count(*) filter (where profile_id = %L) from public.conversation_members where conversation_id = %L',
  pg_temp.fx('mem'), pg_temp.fx('dm'))),
  '1/1', 'direct message: a person reads their own row and not the other person''s');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) || ''/'' || count(*) filter (where profile_id = %L) from public.conversation_members where conversation_id = %L',
  pg_temp.fx('mem'), pg_temp.fx('chat'))),
  '1/1', 'chat: a person reads their own row and nobody else''s');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.conversation_members'),
  '0', 'a church admin reads nobody''s row');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set muted = true, last_read_seq = 1 where conversation_id = %L and profile_id = %L',
  pg_temp.fx('dm'), pg_temp.fx('lee'))),
  'rows:0', 'nobody changes another person''s row');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set muted = true, last_read_seq = 1 where conversation_id = %L', pg_temp.fx('dm'))),
  'rows:1', 'a person mutes a conversation and moves their read point in it');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set left_at = now() where conversation_id = %L', pg_temp.fx('dm'))),
  '42501', 'a client can''t write left_at');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set joined_at = now() where conversation_id = %L', pg_temp.fx('dm'))),
  '42501', 'or joined_at');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set profile_id = %L where conversation_id = %L', pg_temp.fx('tom'), pg_temp.fx('dm'))),
  '42501', 'or whose row it is');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'delete from public.conversation_members where conversation_id = %L', pg_temp.fx('dm'))),
  '42501', 'or delete the row');

-- ── The list ────────────────────────────────────────────────────────────────
-- Only conversation_commit() moves an epoch; set here to show the list carries it.
update public.conversations set epoch = 2 where id = pg_temp.fx('dm');

select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.conversation_list()'),
  '5', 'the list holds the person''s group chat, team chat, direct message and chats');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select concat_ws(''/'', kind, other_profile_id, epoch, last_seq, last_read_seq, muted)
   from public.conversation_list() where conversation_id = %L', pg_temp.fx('dm'))),
  concat_ws('/', 'direct', pg_temp.fx('lee'), 2, (select last_seq from newest where key = 'dm'), 1, true),
  'a direct message is listed with the other person, its epoch and newest row, and the caller''s read point and mute');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select concat_ws(''/'', kind, other_profile_id, epoch, last_seq, last_read_seq, muted)
   from public.conversation_list() where conversation_id = %L', pg_temp.fx('dm'))),
  concat_ws('/', 'direct', pg_temp.fx('mem'), 2, (select last_seq from newest where key = 'dm'), 0, false),
  'the other person''s list names the first, with their own read point and mute');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select concat_ws(''/'', kind, group_id, coalesce(other_profile_id::text, ''nobody''), epoch, last_seq, last_read_seq, muted)
   from public.conversation_list() where conversation_id = %L', pg_temp.fx('gc'))),
  concat_ws('/', 'group', pg_temp.fx('g'), 'nobody', 0, (select last_seq from newest where key = 'gc'), 0, false),
  'a group chat is listed with its group, no other person, and a read point of 0 for someone with no row');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select concat_ws(''/'', kind, team_id, coalesce(other_profile_id::text, ''nobody''))
   from public.conversation_list() where conversation_id = %L', pg_temp.fx('tc'))),
  concat_ws('/', 'team', pg_temp.fx('t'), 'nobody'), 'a team chat is listed with its team');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select concat_ws(''/'', kind, coalesce(other_profile_id::text, ''nobody''))
   from public.conversation_list() where conversation_id = %L', pg_temp.fx('chat'))),
  'chat/nobody', 'a chat is listed with no other person');
select is(pg_temp.ask(pg_temp.fx('out'), 'select array_agg(conversation_id order by conversation_id)::text from public.conversation_list()'),
  array[(select c.id from public.conversations c where c.group_id = pg_temp.fx('h'))]::text,
  'someone in another group lists only that group''s chat');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.conversation_list()'),
  '0', 'a church admin in no group lists nothing');
select is(pg_temp.ask(pg_temp.fx('pen'), 'select count(*) from public.conversation_list()'),
  '0', 'a pending person lists nothing');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select string_agg(conversation_id::text, '','') from public.conversation_list()'),
  pg_temp.fx('bgc')::text, 'another church''s member lists only their own church''s conversation');

-- ── Reports ─────────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, null)', pg_temp.fx('m1'))),
  'MS005', 'a report needs the message''s text');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), '   ')),
  'MS005', 'blank text is no text');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, repeat(''x'', 4001))', pg_temp.fx('m1'))),
  'MS005', 'text over 4000 characters is refused');
select is(pg_temp.ask(pg_temp.fx('tom'), format(
  'select public.message_report(%L, ''said'', repeat(''x'', 1001))', pg_temp.fx('m1'))),
  'MS005', 'a note over 1000 characters is refused');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'said')),
  'MS005', 'nobody reports their own message');
select is(pg_temp.ask(pg_temp.fx('out'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'said')),
  'MS006', 'nobody reports a message they can''t read');
select is(pg_temp.ask(pg_temp.fx('ann'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'said')),
  'MS006', 'not even a church admin');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'said')),
  'MS006', 'another church''s member can''t report it');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, %L)', gen_random_uuid(), 'said')),
  'MS006', 'an id that names no message gets the same answer');
select is((select count(*)::int from public.reported_messages where org_id = pg_temp.fx('org')), 0, 'none of those stored a report');

insert into fx select 'r1', pg_temp.ask(pg_temp.fx('tom'), format(
  'select public.message_report(%L, %L, %L)', pg_temp.fx('m1'), ' what it said ', 'unkind'))::uuid;
insert into fx select 'r2', pg_temp.ask(pg_temp.fx('lee'), format('select public.message_report(%L, %L)', pg_temp.fx('d1'), 'direct text'))::uuid;
insert into fx select 'r3', pg_temp.ask(pg_temp.fx('mem'), format('select public.message_report(%L, %L)', pg_temp.fx('t1'), 'team text'))::uuid;
select is(
  (select concat_ws('/', reporter_id, sender_profile_id, conversation_id, reported_text, note, coalesce(resolution, 'open'))
   from public.reported_messages where id = pg_temp.fx('r1')),
  concat_ws('/', pg_temp.fx('tom'), pg_temp.fx('mem'), pg_temp.fx('gc'), 'what it said', 'unkind', 'open'),
  'a report names its reporter and the owner of the sender''s device, and keeps the trimmed text and the note');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'again')),
  pg_temp.fx('r1')::text, 'reporting the same message twice returns the first report');
select is((select reported_text from public.reported_messages where id = pg_temp.fx('r1')), 'what it said',
  'and leaves it as it was');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.reported_messages (message_id, conversation_id, reporter_id, reported_text) values (%L, %L, %L, %L)',
  pg_temp.fx('c1'), pg_temp.fx('chat'), pg_temp.fx('tom'), 'said')),
  '42501', 'a report is never written straight to the table');

select is(pg_temp.ask(pg_temp.fx('tom'), 'select string_agg(id::text, '','') from public.reported_messages'),
  pg_temp.fx('r1')::text, 'a reporter sees their own report and no other');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.reported_messages where id <> %L', pg_temp.fx('r3'))),
  '0', 'the reported sender, a plain member, doesn''t see the report on their message');
select is(pg_temp.ask(pg_temp.fx('gil'), 'select count(*) from public.reported_messages'),
  '0', 'another member of the group sees no report');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.reported_messages'),
  '3', 'a church admin sees every report, in conversations they can''t read');
select is(pg_temp.ask(pg_temp.fx('ann'), format(
  'select reported_text from public.reported_messages where id = %L', pg_temp.fx('r2'))),
  'direct text', 'a church admin reads the reported copy of a direct message');
select is(pg_temp.sees('ann', 'dm'), '0/0/0', 'but nothing of the direct message itself');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select count(*) from public.reported_messages where id = %L', pg_temp.fx('r1'))),
  '1', 'the group''s leader sees a report on a group chat message');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select count(*) from public.reported_messages where id = %L', pg_temp.fx('r3'))),
  '0', 'but not one on a message in the group''s team chat');
select is(pg_temp.ask(pg_temp.fx('tom'), format(
  'select count(*) from public.reported_messages where id = %L', pg_temp.fx('r3'))),
  '0', 'which the team lead doesn''t see either');
select is(pg_temp.ask(pg_temp.fx('out'), 'select count(*) from public.reported_messages'),
  '0', 'another group''s leader sees no report');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select count(*) from public.reported_messages'),
  '0', 'another church''s member sees no report');

select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.report_dismiss(%L)', pg_temp.fx('r1'))),
  'MS006', 'a reporter can''t dismiss their own report');
select is(pg_temp.ask(pg_temp.fx('out'), format('select public.report_dismiss(%L)', pg_temp.fx('r1'))),
  'MS006', 'nor can another group''s leader');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.report_dismiss(%L)', pg_temp.fx('r1'))),
  'MS006', 'nor another church''s member');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.report_dismiss(%L)', pg_temp.fx('r3'))),
  'MS006', 'the group''s leader can''t dismiss a report on a team chat message');
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.reported_messages set resolution = ''dismissed'', resolved_at = now() where id = %L', pg_temp.fx('r1'))),
  '42501', 'a report is never closed straight in the table');
select is((select count(*)::int from public.reported_messages where org_id = pg_temp.fx('org') and resolved_at is null),
  3, 'none of those closed a report');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.report_dismiss(%L)', pg_temp.fx('r1'))),
  'rows:1', 'the group''s leader dismisses a report on a group chat message');
select is(
  (select concat_ws('/', resolution, resolved_by, resolved_at is not null) from public.reported_messages where id = pg_temp.fx('r1')),
  concat_ws('/', 'dismissed', pg_temp.fx('lee'), true), 'which closes it as dismissed, by them');
select is(pg_temp.attempt(pg_temp.fx('ann'), format('select public.report_dismiss(%L)', pg_temp.fx('r3'))),
  'rows:1', 'a church admin dismisses a report on a team chat message');
select is((select resolution from public.reported_messages where id = pg_temp.fx('r3')), 'dismissed', 'which closes it as dismissed');
select is((select count(*)::int from public.mls_messages where id in (pg_temp.fx('m1'), pg_temp.fx('t1'))),
  2, 'a dismissed report leaves its message in place');

-- ── No signed-out access ────────────────────────────────────────────────────
select is(
  (select count(*) || ' of ' || count(*) filter (where not has_function_privilege('anon', p.oid, 'execute'))
   from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any (array[
       'conversation_reader', 'can_read_conversation', 'can_post_conversation', 'can_review_reports',
       'conversation_start_direct', 'conversation_start_chat', 'conversation_add_members', 'conversation_leave',
       'conversation_people', 'conversation_list', 'team_chat_set', 'device_register', 'device_remove',
       'key_packages_upload', 'key_packages_remaining', 'key_packages_claim', 'mls_message_send',
       'conversation_commit', 'mls_messages_fetch', 'message_report', 'report_dismiss',
       'messages_caller_org', 'messageable_people', 'mls_send_allowed', 'storage_cleanup_pending_settle',
       'message_push_recipients', 'mls_messages_push'])),
  '28 of 28', 'anon can execute none of the Messages functions');
select is(
  (select count(*) || ' of ' || count(*) filter (
     where not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
       and not has_any_column_privilege('anon', c.oid, 'select, insert, update'))
   from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relname = any (array[
       'conversations', 'conversation_members', 'devices', 'key_packages', 'mls_messages',
       'conversation_pending_changes', 'reported_messages', 'blocked_people', 'storage_cleanup_pending',
       'removed_device_sends'])),
  '10 of 10', 'anon can read or write none of the Messages tables');
select is(pg_temp.as_role('anon', 'select count(*) from public.mls_messages'), '42501', 'a signed-out read of the log is refused');
select is(pg_temp.as_role('anon', 'select count(*) from public.conversations'), '42501', 'and of the conversations');
select is(pg_temp.as_role('anon', 'select count(*) from public.conversation_list()'), '42501', 'and of the list');
select is(pg_temp.as_role('anon', format(
  'select public.mls_message_send(%L, %L, ''application'', 0, ''\x01'')', pg_temp.fx('gc'), pg_temp.fx('mem.device'))),
  '42501', 'and a signed-out post');

select * from finish();
rollback;
