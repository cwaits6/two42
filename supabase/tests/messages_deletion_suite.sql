-- Messages deletion suite: what is left of a person's messages when their
-- account, one of their devices, a group, a team or a whole church is deleted.
-- delete_person() removes their devices, key packages, conversation rows and
-- blocks; the rows their devices sent stay, sealed as they were, with no
-- sender; reports stay with the person cleared; the photo files they uploaded
-- come back as keys and wait in storage_cleanup_pending; and each conversation
-- past its first commit is told to remove them. device_remove() does the same
-- for one device. A conversation that goes with its group or team queues its
-- photo files; a church that goes queues nothing. Another church's rows are
-- untouched throughout.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_deletion_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(55);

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
create function pg_temp.name_of(_id uuid) returns text language sql stable as $$
  select key from fx where id = _id;
$$;

-- A fixture step as the person. Nothing is caught: a refusal here stops the
-- suite with the function's own message, so no assertion runs on half a fixture.
create function pg_temp.setup(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(pg_temp.fx(_who));
  execute _sql into r;
  set local role none;
  return r;
end $$;

create function pg_temp.sealed(_label text) returns bytea language sql immutable as $$
  select convert_to('sealed: ' || rpad(_label, 16, '.'), 'utf8');
$$;

-- One of the person's phones, with three key packages; the id is stored under _key.
create function pg_temp.device(_who text, _key text) returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into fx values (_key, _id);
  perform pg_temp.setup(_who, format('select public.device_register(%L, %L::bytea)', _id, pg_temp.sealed(_key)));
  perform pg_temp.setup(_who, format('select public.key_packages_upload(%L, array[%L, %L, %L]::bytea[])',
    _id, pg_temp.sealed(_key || ' 1'), pg_temp.sealed(_key || ' 2'), pg_temp.sealed(_key || ' 3')));
end $$;

-- A commit from the device, with a welcome for each device named.
create function pg_temp.commit(_who text, _device text, _conversation text, _epoch bigint,
                               _welcome_for text[] default '{}') returns void language plpgsql as $$
begin
  perform pg_temp.setup(_who, format(
    'select public.conversation_commit(%L, %L, %s, %L::bytea, %L::uuid[], %L::bytea[])',
    pg_temp.fx(_conversation), pg_temp.fx(_device), _epoch, pg_temp.sealed('commit ' || _conversation),
    (select coalesce(array_agg(pg_temp.fx(d) order by n), '{}') from unnest(_welcome_for) with ordinality w (d, n)),
    (select coalesce(array_agg(pg_temp.sealed('welcome ' || d) order by n), '{}')
       from unnest(_welcome_for) with ordinality w (d, n))));
end $$;

-- An application message from the device; the row's id is stored under _key.
create function pg_temp.send(_who text, _device text, _conversation text, _key text) returns void
  language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into fx values (_key, _id);
  perform pg_temp.setup(_who, format(
    'select public.mls_message_send(%L, %L, %L, %s, %L::bytea, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(_device), 'application',
    (select epoch from public.conversations where id = pg_temp.fx(_conversation)),
    pg_temp.sealed(_key), _id));
end $$;

create function pg_temp.reads(_who text, _table text, _conversation text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select count(*) from public.%I where %I = %L',
    _table, case when _table = 'conversations' then 'id' else 'conversation_id' end, pg_temp.fx(_conversation)));
$$;

create function pg_temp.key(_org text, _conversation text, _file text) returns text language sql stable as $$
  select pg_temp.fx(_org) || '/messages/' || pg_temp.fx(_conversation) || '/' || _file;
$$;

-- The queued changes naming a person, as change:conversation:device, with
-- "person" where the change is for every device they have.
create function pg_temp.queued(_who text) returns text[] language sql stable as $$
  select coalesce(array_agg(x order by x), '{}')
  from (
    select change || ':' || pg_temp.name_of(conversation_id) || ':' || coalesce(pg_temp.name_of(device_id), 'person') as x
    from public.conversation_pending_changes
    where profile_id = pg_temp.fx(_who)
  ) q;
$$;

-- What a conversation holds: its row, its log, its queued changes and its reports.
create function pg_temp.holds(_conversation text) returns text language sql stable as $$
  select concat_ws(',',
    (select count(*) from public.conversations where id = pg_temp.fx(_conversation)),
    (select count(*) > 0 from public.mls_messages where conversation_id = pg_temp.fx(_conversation)),
    (select count(*) > 0 from public.conversation_pending_changes where conversation_id = pg_temp.fx(_conversation)),
    (select count(*) > 0 from public.reported_messages where conversation_id = pg_temp.fx(_conversation)));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; gone, the person deleted, and mem are members),
-- with team T (gone and mem), and group Quiet (gone and lee), whose chat never
-- gets a first commit. gone and mem have a direct message, and are in a chat
-- with lee. Every conversation but Quiet's is past its first commit.
-- Church B: bob and bea in group BG, with a device, a row and a photo file.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _quiet uuid := gen_random_uuid();
  _t uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
  values (_org, 'Messages Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name)
  values (_g, _org, 'G'), (_quiet, _org, 'Quiet'), (_bg, _other, 'BG');
  insert into public.teams (id, org_id, group_id, name) values (_t, _org, _g, 'T');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('quiet', _quiet), ('t', _t), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@msgdeletion.test', r)
from (values
  ('ann', 'org', 'admin'), ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('gone', 'org', 'member'),
  ('bob', 'other_org', 'admin'), ('bea', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'gone', 'member'),
  ('org', 'quiet', 'lee', 'leader'), ('org', 'quiet', 'gone', 'member'),
  ('other_org', 'bg', 'bob', 'leader'), ('other_org', 'bg', 'bea', 'member')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into public.team_members (org_id, team_id, profile_id)
select pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx(k) from (values ('gone'), ('mem')) v (k);

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'qc', id from public.conversations where group_id = pg_temp.fx('quiet')
union all select 'tc', id from public.conversations where team_id = pg_temp.fx('t')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');
insert into fx select 'dm', pg_temp.setup('gone',
  format('select public.conversation_start_direct(%L)', pg_temp.fx('mem')))::uuid;
insert into fx select 'chat', pg_temp.setup('gone', format(
  'select public.conversation_start_chat(array[%L, %L]::uuid[])', pg_temp.fx('mem'), pg_temp.fx('lee')))::uuid;

select pg_temp.device(w, d)
from (values ('gone', 'gone_phone'), ('gone', 'gone_tablet'), ('mem', 'mem_phone'),
             ('lee', 'lee_phone'), ('lee', 'lee_lost'), ('bob', 'bob_phone')) v (w, d);

-- Each takes one of the other's key packages, as a phone does before it adds them.
select pg_temp.setup('gone', format('select count(*) from public.key_packages_claim(%L, %L)', pg_temp.fx('dm'), pg_temp.fx('mem')));
select pg_temp.setup('mem', format('select count(*) from public.key_packages_claim(%L, %L)', pg_temp.fx('dm'), pg_temp.fx('gone')));

-- gone's read point in the group's chat.
select pg_temp.setup('gone', format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L) returning 1',
  pg_temp.fx('gc'), pg_temp.fx('gone')));

-- First commits. The direct message's carries a welcome for gone's other
-- device and one for mem's.
select pg_temp.commit('gone', 'gone_phone', 'dm', 0, array['gone_tablet', 'mem_phone']);
select pg_temp.commit('gone', 'gone_phone', c, 0) from (values ('gc'), ('tc'), ('chat')) v (c);
select pg_temp.commit('bob', 'bob_phone', 'bgc', 0);
-- Those first commits welcomed almost nobody, so each queued the devices it
-- left out. Cleared, so the queue below holds only what a deletion puts there.
delete from public.conversation_pending_changes
  where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'));

select pg_temp.send(w, d, c, k)
from (values
  ('gone', 'gone_phone', 'gc', 'g1'), ('gone', 'gone_tablet', 'dm', 'g2'), ('gone', 'gone_phone', 'chat', 'g3'),
  ('gone', 'gone_phone', 'tc', 'g4'),
  ('mem', 'mem_phone', 'gc', 'm1'), ('mem', 'mem_phone', 'dm', 'm2'),
  ('lee', 'lee_lost', 'gc', 'l1'), ('bob', 'bob_phone', 'bgc', 'b1')
) v (w, d, c, k);

-- A report gone made, and two about rows gone sent.
insert into fx select 'report_by', pg_temp.setup('gone',
  format('select public.message_report(%L, %L, %L)', pg_temp.fx('m1'), 'what it said', 'unkind'))::uuid;
insert into fx select 'report_about', pg_temp.setup('mem',
  format('select public.message_report(%L, %L)', pg_temp.fx('g1'), 'what gone said'))::uuid;
insert into fx select 'report_team', pg_temp.setup('mem',
  format('select public.message_report(%L, %L)', pg_temp.fx('g4'), 'what gone said to the team'))::uuid;

-- The helpers leave the last person's claims set; these rows are written as nobody.
select set_config('request.jwt.claims', '', true);
insert into storage.objects (bucket_id, name, owner_id) values
  ('message-photos', pg_temp.key('org', 'gc', 'gone.bin'), pg_temp.fx('gone')),
  ('message-photos', pg_temp.key('org', 'dm', 'gone.bin'), pg_temp.fx('gone')),
  ('message-photos', pg_temp.key('org', 'gc', 'mem.bin'), pg_temp.fx('mem')),
  ('message-photos', pg_temp.key('org', 'tc', 'mem.bin'), pg_temp.fx('mem')),
  ('message-photos', pg_temp.key('other_org', 'bgc', 'bob.bin'), pg_temp.fx('bob')),
  -- Named as gone's by Storage, but under another church's prefix.
  ('message-photos', pg_temp.key('other_org', 'bgc', 'stray.bin'), pg_temp.fx('gone')),
  ('avatars', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('gone') || '/avatar.jpg', pg_temp.fx('gone'));
insert into public.blocked_people (org_id, blocker_id, blocked_id) values
  (pg_temp.fx('org'), pg_temp.fx('gone'), pg_temp.fx('lee')),
  (pg_temp.fx('org'), pg_temp.fx('lee'), pg_temp.fx('gone')),
  (pg_temp.fx('org'), pg_temp.fx('mem'), pg_temp.fx('lee'));

select is(
  (select array_agg(pg_temp.name_of(id) || ':' || epoch order by pg_temp.name_of(id)) from public.conversations
    where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  array['bgc:1', 'chat:1', 'dm:1', 'gc:1', 'qc:0', 'tc:1'],
  'every conversation is past its first commit but one group''s chat');
select is((select count(*)::int from public.conversation_pending_changes
            where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))), 0,
  'and nothing is queued before anyone leaves');

-- ── storage_cleanup_pending is for the service role ─────────────────────────
insert into public.storage_cleanup_pending (org_id, bucket, object_key)
values (pg_temp.fx('org'), 'message-photos', pg_temp.fx('org') || '/messages/earlier/left.bin');

select is(pg_temp.attempt(pg_temp.fx('ann'), 'select 1 from public.storage_cleanup_pending'), '42501',
  'a church admin can''t read storage_cleanup_pending');
select is(pg_temp.attempt(pg_temp.fx('mem'), 'select 1 from public.storage_cleanup_pending'), '42501',
  'nor can a member');
select ok(
  not exists (
    select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) p
    where has_table_privilege(r, 'public.storage_cleanup_pending', p)),
  'no client role may read or write it');
select ok(
  has_table_privilege('service_role', 'public.storage_cleanup_pending', 'select')
    and has_table_privilege('service_role', 'public.storage_cleanup_pending', 'delete'),
  'the service role reads it and clears it');
select ok(
  not has_function_privilege('authenticated', 'public.storage_cleanup_pending_settle(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.storage_cleanup_pending_settle(uuid)', 'execute'),
  'and no client role may run storage_cleanup_pending_settle()');

delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');

-- ── Removing a device ───────────────────────────────────────────────────────
select is(
  pg_temp.attempt(pg_temp.fx('mem'), format('select public.device_remove(%L)', pg_temp.fx('lee_lost'))),
  'MS006', 'a person can''t remove another person''s device');
select is((select count(*)::int from public.devices where id = pg_temp.fx('lee_lost')), 1,
  'which is still there');
select is(
  pg_temp.attempt(pg_temp.fx('lee'), format('select public.device_remove(%L)', pg_temp.fx('lee_lost'))),
  'rows:1', 'a person removes their own device');
select is(
  (select array_agg(pg_temp.name_of(id)) from public.devices where profile_id = pg_temp.fx('lee')),
  array['lee_phone'], 'the device is gone and their other one stays');
select is(
  (select count(*)::int from public.key_packages where device_id in (pg_temp.fx('lee_lost'), pg_temp.fx('lee_phone'))),
  3, 'its key packages go with it, the other device''s stay');
select is(
  (select row(sender_device_id, ciphertext)::text from public.mls_messages where id = pg_temp.fx('l1')),
  row(null::uuid, pg_temp.sealed('l1'))::text,
  'the row it sent stays, sealed as it was, with no sender');
select is(pg_temp.queued('lee'), array['remove:chat:lee_lost', 'remove:gc:lee_lost'],
  'its removal is queued in each conversation past its first commit, and not in the one that isn''t');
select is(
  pg_temp.attempt(pg_temp.fx('lee'), format('select public.device_remove(%L)', pg_temp.fx('lee_lost'))),
  'MS006', 'removing it again finds nothing');
select is(
  pg_temp.ask(pg_temp.fx('lee'), format('select public.message_report(%L, %L)', pg_temp.fx('l1'), 'what I said')),
  'MS005', 'with the device gone, its owner still can''t report what it sent');
insert into fx select 'report_lost', pg_temp.setup('mem',
  format('select public.message_report(%L, %L)', pg_temp.fx('l1'), 'what lee said'))::uuid;
select is(
  (select pg_temp.name_of(sender_profile_id) from public.reported_messages where id = pg_temp.fx('report_lost')),
  'lee', 'and someone else''s report of it still names who sent it');

-- ── Deleting a person ───────────────────────────────────────────────────────
create temp table sent_before on commit drop as
select m.id, m.ciphertext, m.content_type, m.recipient_device_id
from public.mls_messages m
where m.sender_device_id in (pg_temp.fx('gone_phone'), pg_temp.fx('gone_tablet'));

create function pg_temp.other_church() returns text language sql stable as $$
  select concat_ws(',',
    (select count(*) from public.devices where org_id = pg_temp.fx('other_org')),
    (select count(*) from public.key_packages where org_id = pg_temp.fx('other_org')),
    (select count(*) from public.mls_messages where org_id = pg_temp.fx('other_org') and sender_device_id is not null),
    (select count(*) from public.conversation_members where org_id = pg_temp.fx('other_org')),
    (select count(*) from public.conversation_pending_changes where org_id = pg_temp.fx('other_org')),
    (select count(*) from public.storage_cleanup_pending where org_id = pg_temp.fx('other_org')));
$$;
create temp table before_other on commit drop as select pg_temp.other_church() as counts;

select is(
  (select count(*)::int from public.key_packages
    where device_id = pg_temp.fx('mem_phone') and claimed_by = pg_temp.fx('gone')),
  1, 'before: gone holds one of mem''s key packages');

create temp table result (body jsonb) on commit drop;
grant insert on result to service_role;
grant select on fx to service_role;

select is(
  pg_temp.attempt(pg_temp.fx('ann'), format('select public.delete_person(%L, %L)', pg_temp.fx('gone'), pg_temp.fx('org'))),
  '42501', 'a church admin can''t call delete_person() themself');
select throws_ok(
  format('select public.delete_person(%L, %L)', pg_temp.fx('gone'), pg_temp.fx('other_org')),
  'AD001', null, 'a person can''t be deleted through another church');

set local role service_role;
insert into result select public.delete_person(pg_temp.fx('gone'), pg_temp.fx('org'));
set local role none;

select is((select count(*)::int from public.profiles where id = pg_temp.fx('gone')), 0, 'the person is deleted');

-- Their devices and keys
select is(
  (select count(*)::int from public.devices where id in (pg_temp.fx('gone_phone'), pg_temp.fx('gone_tablet'))),
  0, 'their devices are gone');
select is(
  (select count(*)::int from public.key_packages where device_id in (pg_temp.fx('gone_phone'), pg_temp.fx('gone_tablet'))),
  0, 'with every key package of theirs, claimed or not');
select is(
  (select row(count(*), count(claimed_by), count(claimed_at), count(claimed_for_conversation))::text
     from public.key_packages where device_id = pg_temp.fx('mem_phone') and claimed_at is not null),
  row(1, 0, 1, 1)::text,
  'a key package they claimed from someone else stays claimed, by nobody');
select is((select count(*)::int from public.key_packages where device_id = pg_temp.fx('mem_phone')), 3,
  'and the other person keeps all of theirs');

-- The rows they sent
select is(
  (select row(count(*), count(m.id), count(m.sender_device_id),
              count(*) filter (where m.ciphertext = b.ciphertext))::text
     from sent_before b left join public.mls_messages m on m.id = b.id
    where b.recipient_device_id is distinct from pg_temp.fx('gone_tablet')),
  row(9, 9, 0, 9)::text,
  'the four commits, four messages and one welcome their devices sent all stay, with no sender and the same ciphertext');
select is(
  (select count(*)::int from public.mls_messages where recipient_device_id = pg_temp.fx('gone_tablet'))
    + (select count(*)::int from sent_before b join public.mls_messages m on m.id = b.id
        where b.recipient_device_id = pg_temp.fx('gone_tablet')),
  0, 'the welcome addressed to their own device is gone');
select is(
  (select count(*)::int from public.mls_messages
    where content_type = 'welcome' and recipient_device_id = pg_temp.fx('mem_phone')),
  1, 'the welcome they sent to someone else''s device stays');
select is(
  (select row(sender_device_id, ciphertext)::text from public.mls_messages where id = pg_temp.fx('m1')),
  row(pg_temp.fx('mem_phone'), pg_temp.sealed('m1'))::text,
  'other people''s rows keep their sender');

-- Their conversation rows, blocks and reports
select is((select count(*)::int from public.conversation_members where profile_id = pg_temp.fx('gone')), 0,
  'their conversation rows, with their read points, are gone');
select is(
  (select count(*)::int from public.conversation_members
    where conversation_id in (pg_temp.fx('dm'), pg_temp.fx('chat')) and profile_id in (pg_temp.fx('mem'), pg_temp.fx('lee'))),
  3, 'the other people''s rows in those conversations stay');
select is(
  (select array_agg(pg_temp.name_of(blocker_id) || '>' || pg_temp.name_of(blocked_id)) from public.blocked_people
    where org_id = pg_temp.fx('org')),
  array['mem>lee'], 'blocks they made and blocks of them are gone; a block between two others stays');
select is(
  (select row(reporter_id, pg_temp.name_of(sender_profile_id), reported_text, note)::text
     from public.reported_messages where id = pg_temp.fx('report_by')),
  row(null::uuid, 'mem', 'what it said', 'unkind')::text,
  'a report they made stays, with no reporter');
select is(
  (select array_agg(row(pg_temp.name_of(reporter_id), sender_profile_id, reported_text)::text order by reported_text)
     from public.reported_messages where id in (pg_temp.fx('report_about'), pg_temp.fx('report_team'))),
  array[row('mem', null::uuid, 'what gone said')::text, row('mem', null::uuid, 'what gone said to the team')::text],
  'reports about rows they sent stay, with no sender named');
select is((select created_by from public.conversations where id = pg_temp.fx('chat')), null,
  'a chat they started stays, with no starter');
select is(
  (select row(count(*) filter (where profile_id = pg_temp.fx('gone')),
              count(*) filter (where message_id = pg_temp.fx('m1') and profile_id = pg_temp.fx('mem')))::text
     from public.mls_message_senders where org_id = pg_temp.fx('org')),
  row(0, 1)::text, 'who sent each of their rows is forgotten with their account, and nobody else''s');
insert into fx select 'report_after', pg_temp.setup('lee',
  format('select public.message_report(%L, %L)', pg_temp.fx('g3'), 'what gone said in the chat'))::uuid;
select is(
  (select row(pg_temp.name_of(reporter_id), sender_profile_id)::text
     from public.reported_messages where id = pg_temp.fx('report_after')),
  row('lee', null::uuid)::text, 'a row they sent can still be reported after their account is deleted');

-- Their photo files
select is(
  (select array_agg(k order by k) from result, jsonb_array_elements_text(body -> 'message_photo_keys') k),
  (select array_agg(k order by k) from unnest(array[
    pg_temp.key('org', 'gc', 'gone.bin'), pg_temp.key('org', 'dm', 'gone.bin')]) k),
  'message_photo_keys lists exactly the files they uploaded under their church''s messages');
select is(
  (select array_agg(k) from result, jsonb_array_elements_text(body -> 'photo_keys') k),
  array[pg_temp.fx('org') || '/profiles/' || pg_temp.fx('gone') || '/avatar.jpg'],
  'and photo_keys only their profile photo, which is in another bucket');
select is(
  (select array_agg(object_key order by object_key) from public.storage_cleanup_pending
    where org_id = pg_temp.fx('org') and bucket = 'message-photos'),
  (select array_agg(k order by k) from unnest(array[
    pg_temp.key('org', 'gc', 'gone.bin'), pg_temp.key('org', 'dm', 'gone.bin')]) k),
  'each waits in storage_cleanup_pending, under their church, until its file is removed');
select is((select count(*)::int from public.storage_cleanup_pending where org_id = pg_temp.fx('other_org')), 0,
  'and no other church gets a pending key');

-- What the conversations are told
select is(pg_temp.queued('gone'), array[
    'remove:chat:gone_phone', 'remove:chat:gone_tablet', 'remove:chat:person',
    'remove:dm:gone_phone', 'remove:dm:gone_tablet', 'remove:dm:person',
    'remove:gc:gone_phone', 'remove:gc:gone_tablet', 'remove:gc:person',
    'remove:tc:gone_phone', 'remove:tc:gone_tablet', 'remove:tc:person'],
  'each conversation past its first commit is told to remove each of their devices, and them');
select is(
  (select count(*)::int from public.conversation_pending_changes where conversation_id = pg_temp.fx('qc')),
  0, 'a conversation with no first commit is told nothing');
select is(
  (select count(*)::int from public.conversation_pending_changes
    where org_id = pg_temp.fx('org') and profile_id not in (pg_temp.fx('gone'), pg_temp.fx('lee'))),
  0, 'and nobody else''s removal is queued');

-- The people left behind
select is(pg_temp.reads('mem', 'conversations', 'dm') || '/' || pg_temp.reads('mem', 'mls_messages', 'dm'), '1/4',
  'the other person still reads their direct message: the commit, their welcome and both messages');
select is(pg_temp.reads('mem', 'conversation_pending_changes', 'dm'), '3',
  'and the removals queued in it, for their phone to commit');

select is(pg_temp.other_church(), (select counts from before_other),
  'another church''s devices, key packages, rows, conversation rows and queues are untouched');

-- ── Deleting a team or a group ──────────────────────────────────────────────
select is(pg_temp.holds('tc') || ' ' || pg_temp.holds('gc'), '1,t,t,t 1,t,t,t',
  'before: the team''s chat and the group''s chat each hold rows, queued changes and a report');

delete from public.teams where id = pg_temp.fx('t');

select is(pg_temp.holds('tc'), '0,f,f,f',
  'deleting a team deletes its chat, with its rows, queued changes and reports');
select is(
  (select array_agg(row(org_id, object_key)::text order by object_key) from public.storage_cleanup_pending
    where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  (select array_agg(row(pg_temp.fx('org'), k)::text order by k) from unnest(array[
    pg_temp.key('org', 'gc', 'gone.bin'), pg_temp.key('org', 'dm', 'gone.bin'),
    pg_temp.key('org', 'tc', 'mem.bin')]) k),
  'and adds only the photo file under it to the queue, whoever uploaded it: the group''s chat''s other file is not queued yet');

delete from public.groups where id = pg_temp.fx('g');

select is(pg_temp.holds('gc'), '0,f,f,f',
  'deleting a group deletes its chat, with its rows, queued changes and reports');
select is(
  (select array_agg(object_key order by object_key) from public.storage_cleanup_pending
    where org_id = pg_temp.fx('org')
      and object_key like pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/%'),
  (select array_agg(k order by k) from unnest(array[
    pg_temp.key('org', 'gc', 'gone.bin'), pg_temp.key('org', 'gc', 'mem.bin')]) k),
  'and queues every photo file under it, once each');
select is(pg_temp.holds('dm'), '1,t,t,f',
  'a direct message is left as it was');

-- ── Deleting a church ───────────────────────────────────────────────────────
-- Its conversations still have photo files and queued changes. A trigger that
-- queued a row for a church that is going would fail the delete on the row's
-- foreign key.
select lives_ok(
  format('delete from public.organizations where id in (%L, %L)', pg_temp.fx('org'), pg_temp.fx('other_org')),
  'deleting a church with conversations, photo files and queued changes succeeds');
select is(
  (select count(*)::int from public.conversations where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org')))
    + (select count(*)::int from public.storage_cleanup_pending where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org')))
    + (select count(*)::int from public.conversation_pending_changes where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  0, 'and leaves none of its conversations or queues');

select * from finish();
rollback;
