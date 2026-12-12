-- Messages realtime suite: the policies on realtime.messages, which no lint
-- reads. It asks them the way the Realtime service does when a client joins a
-- private channel: realtime.topic is set to the channel's topic, then a read
-- and a write of a broadcast row and of a presence row are tried as that
-- client. A person joins only the topic of a conversation they can read, sends
-- presence only there, and sends broadcast nowhere. It also proves what the
-- triggers broadcast: which message changed, never its text.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_realtime_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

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

-- A message as the person, kept; the id is stored under _key.
create function pg_temp.post(_who text, _conversation text, _key text, _reply text default null) returns text
  language plpgsql as $$
declare _id uuid := gen_random_uuid(); r text;
begin
  r := pg_temp.attempt(pg_temp.fx(_who), format(
    'insert into public.messages (id, conversation_id, author_id, body, reply_to_id) values (%L, %L, %L, %L, %L)',
    _id, pg_temp.fx(_conversation), pg_temp.fx(_who), 'hello from ' || _who, pg_temp.fx(_reply)));
  if r = 'rows:1' and _key is not null then
    insert into fx values (_key, _id);
  end if;
  return r;
end $$;

create function pg_temp.reads(_who text, _table text, _conversation text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select count(*) from public.%I where %I = %L',
    _table, case when _table = 'conversations' then 'id' else 'conversation_id' end, pg_temp.fx(_conversation)));
$$;

-- A time inside the newest partition of realtime.messages, so the suite's rows
-- have somewhere to go on a database whose Realtime service isn't running.
create function pg_temp.partition_time() returns timestamp language sql stable as $$
  select max((regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \(''([^'']+)''\)'))[1]::timestamp)
         + interval '1 hour'
  from pg_inherits i join pg_class c on c.oid = i.inhrelid
  where i.inhparent = 'realtime.messages'::regclass;
$$;

-- How many of the suite's rows on _topic the person can read, having joined
-- _joined (the topic the service would have set).
create function pg_temp.receives(_who uuid, _joined text, _topic text default null) returns text
  language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  perform set_config('realtime.topic', coalesce(_joined, ''), true);
  begin
    execute format('select count(*) from realtime.messages where topic = %L and event = %L',
      coalesce(_topic, _joined), 'suite') into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform set_config('realtime.topic', '', true);
  return r;
end $$;

-- A write of one row as the person; undone either way.
create function pg_temp.sends(_who uuid, _joined text, _extension text, _topic text default null) returns text
  language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  perform set_config('realtime.topic', coalesce(_joined, ''), true);
  begin
    execute format('insert into realtime.messages (topic, extension, event, inserted_at) values (%L, %L, %L, %L)',
      coalesce(_topic, _joined), _extension, 'suite-write', pg_temp.partition_time());
    r := 'sent';
    raise exception using errcode = 'P0U01';
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  perform set_config('realtime.topic', '', true);
  return r;
end $$;

create function pg_temp.topic(_conversation text) returns text language sql stable as $$
  select 'conversation:' || pg_temp.fx(_conversation)::text;
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, gil and pending pen are members) and
-- group H (out). Church B: bob. lee and mem have a direct message.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _h uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
  values (_org, 'Messages Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@realtime.test', r)
from (values
  ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('gil', 'org', 'member'), ('pen', 'org', 'pending'),
  ('out', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'gil', 'member'),
  ('org', 'g', 'pen', 'member'), ('org', 'h', 'out', 'leader'), ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h');
insert into fx select 'dm', pg_temp.ask(pg_temp.fx('mem'),
  format('select public.conversation_start_direct(%L)', pg_temp.fx('lee')))::uuid;

-- What the service writes before it asks: one broadcast and one presence row
-- on the topic. The same on two other topics, to prove nothing crosses.
insert into realtime.messages (topic, extension, event, private, inserted_at)
select pg_temp.topic(c), e, 'suite', true, pg_temp.partition_time()
from (values ('gc'), ('hc'), ('dm')) v (c), (values ('broadcast'), ('presence')) x (e);

-- ── The policies that exist ─────────────────────────────────────────────────
select ok((select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass),
  'row security is on for realtime.messages');
select is(
  (select array_agg(cmd || ' ' || roles::text order by cmd) from pg_policies
    where schemaname = 'realtime' and tablename = 'messages'),
  array['INSERT {authenticated}', 'SELECT {authenticated}'],
  'realtime.messages has one read policy and one write policy, both for signed-in people only');
select ok(
  (select with_check like '%presence%' and with_check not like '%broadcast%' from pg_policies
    where schemaname = 'realtime' and tablename = 'messages' and cmd = 'INSERT'),
  'the write policy names presence and not broadcast');

-- ── Joining a topic ─────────────────────────────────────────────────────────
select is(pg_temp.receives(pg_temp.fx('mem'), pg_temp.topic('gc')), '2',
  'a group member joins the group chat''s topic: broadcast and presence both readable');
select is(pg_temp.receives(pg_temp.fx('out'), pg_temp.topic('gc')), '0', 'someone outside the group can''t join it');
select is(pg_temp.receives(pg_temp.fx('bob'), pg_temp.topic('gc')), '0', 'another church''s member can''t join it');
select is(pg_temp.receives(pg_temp.fx('pen'), pg_temp.topic('gc')), '0', 'a pending person in the group can''t join it');
select is(pg_temp.receives(pg_temp.fx('lee'), pg_temp.topic('dm')), '2', 'a person joins their direct message''s topic');
select is(pg_temp.receives(pg_temp.fx('gil'), pg_temp.topic('dm')), '0', 'a third person can''t join it');
select is(pg_temp.receives(pg_temp.fx('mem'), pg_temp.topic('gc'), pg_temp.topic('hc')), '0',
  'joined to one topic, a person is shown no row of another');
select is(pg_temp.receives(pg_temp.fx('mem'), 'conversation:not-a-uuid'), '0', 'a malformed topic joins nothing and raises nothing');
select is(pg_temp.receives(pg_temp.fx('mem'), 'room:' || pg_temp.fx('gc')), '0', 'a topic that isn''t a conversation joins nothing');
select is(pg_temp.receives(pg_temp.fx('mem'), null, pg_temp.topic('gc')), '0', 'no topic set: nothing is readable');

create function pg_temp.anon_receives(_topic text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('realtime.topic', _topic, true);
  set local role anon;
  begin
    execute format('select count(*) from realtime.messages where topic = %L', _topic) into r;
  exception when others then r := sqlstate;
  end;
  set local role none;
  perform set_config('realtime.topic', '', true);
  return r;
end $$;
select is(pg_temp.anon_receives(pg_temp.topic('gc')), '0', 'someone not signed in can''t join it');

-- ── Sending ─────────────────────────────────────────────────────────────────
select is(pg_temp.sends(pg_temp.fx('mem'), pg_temp.topic('gc'), 'presence'), 'sent',
  'a group member sends presence on the group chat''s topic');
select is(pg_temp.sends(pg_temp.fx('mem'), pg_temp.topic('gc'), 'broadcast'), '42501',
  'a group member can''t send broadcast on it');
select is(pg_temp.sends(pg_temp.fx('lee'), pg_temp.topic('dm'), 'broadcast'), '42501',
  'nor can a person on their direct message''s topic');
select is(pg_temp.sends(pg_temp.fx('out'), pg_temp.topic('gc'), 'presence'), '42501',
  'someone outside the group can''t send presence on its topic');
select is(pg_temp.sends(pg_temp.fx('out'), pg_temp.topic('gc'), 'broadcast'), '42501', 'or broadcast');
select is(pg_temp.sends(pg_temp.fx('bob'), pg_temp.topic('gc'), 'presence'), '42501',
  'another church''s member can''t send presence on it');
select is(pg_temp.sends(pg_temp.fx('bob'), pg_temp.topic('gc'), 'broadcast'), '42501', 'or broadcast');
select is(pg_temp.sends(pg_temp.fx('pen'), pg_temp.topic('gc'), 'presence'), '42501', 'a pending person can''t send presence');
select is(pg_temp.sends(pg_temp.fx('mem'), pg_temp.topic('gc'), 'presence', pg_temp.topic('hc')), '42501',
  'joined to one topic, a person can''t write a presence row of another');
select is(pg_temp.sends(pg_temp.fx('mem'), 'conversation:not-a-uuid', 'presence'), '42501',
  'a malformed topic takes no presence');
select is(pg_temp.sends(pg_temp.fx('mem'), 'anything', 'broadcast'), '42501', 'no topic at all takes a client''s broadcast');

-- ── Access ends with membership and with the switch ─────────────────────────
select is(pg_temp.receives(pg_temp.fx('gil'), pg_temp.topic('gc')), '2', 'before leaving the group, a member joins its topic');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.receives(pg_temp.fx('gil'), pg_temp.topic('gc')), '0', 'having left the group, they can''t join it');
select is(pg_temp.sends(pg_temp.fx('gil'), pg_temp.topic('gc'), 'presence'), '42501', 'or send presence on it');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.receives(pg_temp.fx('mem'), pg_temp.topic('gc')), '0', 'Messages off: nobody joins a topic');
select is(pg_temp.sends(pg_temp.fx('mem'), pg_temp.topic('gc'), 'presence'), '42501', 'Messages off: nobody sends presence');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

-- ── What the triggers broadcast ─────────────────────────────────────────────
-- realtime.send() stamps its row with the present, so these need a partition
-- for today: there on a fresh database and wherever the service runs.
create function pg_temp.today_has_partition() returns boolean language sql stable as $$
  select exists (
    select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = 'realtime.messages'::regclass
      and pg_get_expr(c.relpartbound, c.oid)
          like 'FOR VALUES FROM (''' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || ' 00:00:00'')%');
$$;

select is(pg_temp.post('mem', 'gc', 'm1'), 'rows:1', 'a group member posts a message');
select case when pg_temp.today_has_partition() then is(
  (select extension || '/' || private || '/' || (payload ->> 'table') || '/' || (payload -> 'record' ->> 'id')
     from realtime.messages where topic = pg_temp.topic('gc') and event = 'INSERT'),
  'broadcast/true/messages/' || pg_temp.fx('m1'),
  'the insert is broadcast, private, on the conversation''s topic')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then ok(
  (select not (payload -> 'record' ? 'body') and payload::text not like '%hello from mem%'
     from realtime.messages where topic = pg_temp.topic('gc') and event = 'INSERT'),
  'the broadcast carries no message text')
  else skip('no partition of realtime.messages for today') end;

select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.message_reactions (message_id, conversation_id, profile_id, emoji) values (%L, %L, %L, %L)',
  pg_temp.fx('m1'), pg_temp.fx('gc'), pg_temp.fx('lee'), '👍')), 'rows:1', 'another member reacts');
select case when pg_temp.today_has_partition() then is(
  (select (payload -> 'record' ->> 'message_id') || '/' || (payload -> 'record' ? 'emoji') || '/' || (payload -> 'record' ? 'profile_id')
     from realtime.messages
    where topic = pg_temp.topic('gc') and event = 'INSERT' and payload ->> 'table' = 'message_reactions'),
  pg_temp.fx('m1') || '/false/false',
  'the reaction is broadcast as a change to that message, naming no person and no emoji')
  else skip('no partition of realtime.messages for today') end;

select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_at = now(), muted = true where conversation_id = %L and profile_id = %L',
  pg_temp.fx('dm'), pg_temp.fx('lee'))), 'rows:1', 'a person marks their direct message read');
select case when pg_temp.today_has_partition() then is(
  (select array_agg(k order by k) from realtime.messages m, jsonb_object_keys(m.payload) k
    where m.topic = pg_temp.topic('dm') and m.event = 'seen'),
  array['id', 'last_read_at', 'profile_id'],
  'direct message: the read point is broadcast as seen, with the person and the time and not their mute')
  else skip('no partition of realtime.messages for today') end;

select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.conversation_members (conversation_id, profile_id, last_read_at) values (%L, %L, now() - interval ''1 hour'')',
  pg_temp.fx('gc'), pg_temp.fx('lee'))), 'rows:1', 'a person keeps a read point in a group chat');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_at = now() where conversation_id = %L and profile_id = %L',
  pg_temp.fx('gc'), pg_temp.fx('lee'))), 'rows:1', 'and moves it');
select is(
  (select count(*)::int from realtime.messages where topic = pg_temp.topic('gc') and event = 'seen'),
  0, 'group chat: no read point is ever broadcast');

-- The own-row update policy still admits someone who lost access; Seen doesn't.
create function pg_temp.seen_count() returns int language sql as $$
  select count(*)::int from realtime.messages where topic = pg_temp.topic('dm') and event = 'seen';
$$;
create function pg_temp.lee_reads_dm() returns text language sql as $$
  select pg_temp.attempt(pg_temp.fx('lee'), format(
    'update public.conversation_members set last_read_at = clock_timestamp() where conversation_id = %L and profile_id = %L',
    pg_temp.fx('dm'), pg_temp.fx('lee')));
$$;
update public.profiles set role = 'pending' where id = pg_temp.fx('lee');
select is(pg_temp.lee_reads_dm(), 'rows:1', 'a person made pending still moves their own read point');
select case when pg_temp.today_has_partition() then is(pg_temp.seen_count(), 1,
  'pending: no seen is broadcast')
  else skip('no partition of realtime.messages for today') end;
update public.profiles set role = 'member' where id = pg_temp.fx('lee');
update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.lee_reads_dm(), 'rows:1', 'with Messages off, a person still moves their own read point');
select case when pg_temp.today_has_partition() then is(pg_temp.seen_count(), 1,
  'Messages off: no seen is broadcast')
  else skip('no partition of realtime.messages for today') end;
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');
select is(pg_temp.lee_reads_dm(), 'rows:1', 'an approved member in the direct message moves their read point');
select case when pg_temp.today_has_partition() then is(pg_temp.seen_count(), 2,
  'and seen is broadcast again')
  else skip('no partition of realtime.messages for today') end;

select * from finish();
rollback;
