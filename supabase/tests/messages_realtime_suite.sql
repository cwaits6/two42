-- Messages realtime suite: the one policy on realtime.messages, which no lint
-- reads. It asks the policy the way the Realtime service does when a client
-- joins a private channel: realtime.topic is set to the channel's topic, then
-- a read and a write of a broadcast row and of a presence row are tried as
-- that client. A person receives broadcast only on the topic of a conversation
-- they can read, receives no presence, and sends nothing anywhere. It also
-- proves what the trigger on mls_messages broadcasts: that a conversation has
-- rows up to a sequence number, and nothing a row holds.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_realtime_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(103);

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

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- Becomes the person, or someone not signed in when _who is 'anon'.
create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  if _who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;

-- As the person: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.attempt(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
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
create function pg_temp.ask(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- A time inside the newest partition of realtime.messages, so the suite's rows
-- have somewhere to go on a database whose Realtime service isn't running.
create function pg_temp.partition_time() returns timestamp language sql stable as $$
  select max((regexp_match(pg_get_expr(c.relpartbound, c.oid), 'FROM \(''([^'']+)''\)'))[1]::timestamp)
         + interval '1 hour'
  from pg_inherits i join pg_class c on c.oid = i.inhrelid
  where i.inhparent = 'realtime.messages'::regclass;
$$;

-- How many rows on _topic the person can read, having joined _joined (the
-- topic the service would have set). The suite's own rows carry event 'suite';
-- the trigger's carry 'rows'.
create function pg_temp.receives(
  _who text, _joined text, _topic text default null,
  _extension text default 'broadcast', _event text default 'suite'
) returns text
  language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  perform set_config('realtime.topic', coalesce(_joined, ''), true);
  begin
    execute format('select count(*) from realtime.messages where topic = %L and extension = %L and event = %L',
      coalesce(_topic, _joined), _extension, _event) into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform set_config('realtime.topic', '', true);
  return r;
end $$;

-- A write of one row as the person; undone either way.
create function pg_temp.sends(_who text, _joined text, _extension text, _topic text default null) returns text
  language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  perform set_config('realtime.topic', coalesce(_joined, ''), true);
  begin
    execute format('insert into realtime.messages (topic, extension, event, private, inserted_at) values (%L, %L, %L, true, %L)',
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

-- The person's reads of the group chat, the team chat, the direct message and
-- the chat, in that order, each on its own topic.
create function pg_temp.receives_each(_who text) returns text language sql as $$
  select pg_temp.receives(_who, pg_temp.topic('gc')) || pg_temp.receives(_who, pg_temp.topic('tc'))
      || pg_temp.receives(_who, pg_temp.topic('dm')) || pg_temp.receives(_who, pg_temp.topic('ch'));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, gil, tim and pending pen are members),
-- with team T (mem and tim), and group H (out). ann is a church admin in no
-- group. Church B: bob. mem and lee have a direct message; mem, lee and gil
-- have a chat.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _h uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
  _t uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
  values (_org, 'Messages Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into public.teams (id, org_id, group_id, name) values (_t, _org, _g, 'T');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg), ('t', _t);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@realtime.test', r)
from (values
  ('ann', 'org', 'admin'), ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('gil', 'org', 'member'),
  ('tim', 'org', 'member'), ('pen', 'org', 'pending'), ('out', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'gil', 'member'),
  ('org', 'g', 'tim', 'member'), ('org', 'g', 'pen', 'member'), ('org', 'h', 'out', 'leader'),
  ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into public.team_members (org_id, team_id, profile_id)
select pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx(k) from (values ('mem'), ('tim')) v (k);

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg')
union all select 'tc', id from public.conversations where team_id = pg_temp.fx('t');
insert into fx select 'dm', pg_temp.ask('mem',
  format('select public.conversation_start_direct(%L)', pg_temp.fx('lee')))::uuid;
insert into fx select 'ch', pg_temp.ask('mem',
  format('select public.conversation_start_chat(%L)', array[pg_temp.fx('lee'), pg_temp.fx('gil')]))::uuid;

-- Topics that name no conversation. The upper-case one is the group chat's id,
-- which the member below can read in its canonical form.
create temp table odd_topics (label text primary key, topic text not null) on commit drop;
grant select on odd_topics to authenticated, anon;
insert into odd_topics values
  ('a conversation topic with no uuid', 'conversation:not-a-uuid'),
  ('a conversation topic with nothing after the colon', 'conversation:'),
  ('an upper-case uuid', 'conversation:' || upper(pg_temp.fx('gc')::text)),
  ('a uuid with something after it', pg_temp.topic('gc') || 'x'),
  ('a uuid with a space before it', 'conversation: ' || pg_temp.fx('gc')::text),
  ('an upper-case prefix', 'Conversation:' || pg_temp.fx('gc')::text),
  ('another prefix', 'room:' || pg_temp.fx('gc')::text),
  ('a bare conversation id', pg_temp.fx('gc')::text),
  ('an empty topic', '');

-- What the service writes before it asks: one broadcast and one presence row
-- on the topic. The same on every other topic, to prove nothing crosses.
insert into realtime.messages (topic, extension, event, private, inserted_at)
select t.topic, e, 'suite', true, pg_temp.partition_time()
from (
  select pg_temp.topic(c) as topic from (values ('gc'), ('hc'), ('bgc'), ('tc'), ('dm'), ('ch')) v (c)
  union all select topic from odd_topics
) t, (values ('broadcast'), ('presence')) x (e);

-- ── The policy that exists ──────────────────────────────────────────────────
select ok((select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass),
  'row security is on for realtime.messages');
select is(
  (select array_agg(cmd || ' ' || roles::text order by cmd) from pg_policies
    where schemaname = 'realtime' and tablename = 'messages'),
  array['SELECT {authenticated}'],
  'realtime.messages has one policy: a read, for signed-in people only');
select ok(
  (select qual like '%broadcast%' and qual not like '%presence%' from pg_policies
    where schemaname = 'realtime' and tablename = 'messages' and cmd = 'SELECT'),
  'the read policy names broadcast and not presence');

-- ── Receiving on a topic ────────────────────────────────────────────────────
select is(pg_temp.receives('mem', pg_temp.topic('gc')), '1', 'a group member receives on the group chat''s topic');
select is(pg_temp.receives('lee', pg_temp.topic('gc')), '1', 'and so does its leader');
select is(pg_temp.receives('out', pg_temp.topic('gc')), '0', 'someone outside the group doesn''t');
select is(pg_temp.receives('ann', pg_temp.topic('gc')), '0', 'nor a church admin who isn''t in the group');
select is(pg_temp.receives('pen', pg_temp.topic('gc')), '0', 'nor a pending person in the group');
select is(pg_temp.receives('bob', pg_temp.topic('gc')), '0', 'nor another church''s member');
select is(pg_temp.receives('anon', pg_temp.topic('gc')), '0', 'nor someone not signed in');

select is(pg_temp.receives('mem', pg_temp.topic('tc')), '1', 'a team member receives on the team chat''s topic');
select is(pg_temp.receives('lee', pg_temp.topic('tc')), '0', 'a member of the group who isn''t on the team doesn''t');
select is(pg_temp.receives('ann', pg_temp.topic('tc')), '0', 'nor a church admin who isn''t on the team');
select is(pg_temp.receives('bob', pg_temp.topic('tc')), '0', 'nor another church''s member');
select is(pg_temp.receives('anon', pg_temp.topic('tc')), '0', 'nor someone not signed in');

select is(pg_temp.receives('lee', pg_temp.topic('dm')) || pg_temp.receives('mem', pg_temp.topic('dm')), '11',
  'both people receive on their direct message''s topic');
select is(pg_temp.receives('gil', pg_temp.topic('dm')), '0', 'a third person doesn''t');
select is(pg_temp.receives('ann', pg_temp.topic('dm')), '0', 'nor a church admin');
select is(pg_temp.receives('bob', pg_temp.topic('dm')), '0', 'nor another church''s member');
select is(pg_temp.receives('anon', pg_temp.topic('dm')), '0', 'nor someone not signed in');

select is(pg_temp.receives('gil', pg_temp.topic('ch')), '1', 'a person in a chat receives on its topic');
select is(pg_temp.receives('tim', pg_temp.topic('ch')), '0', 'someone who isn''t in the chat doesn''t');
select is(pg_temp.receives('ann', pg_temp.topic('ch')), '0', 'nor a church admin');
select is(pg_temp.receives('bob', pg_temp.topic('ch')), '0', 'nor another church''s member');
select is(pg_temp.receives('anon', pg_temp.topic('ch')), '0', 'nor someone not signed in');

select is(pg_temp.receives('bob', pg_temp.topic('bgc')), '1', 'another church''s member receives on their own group chat''s topic');
select is(pg_temp.receives('mem', pg_temp.topic('bgc')), '0', 'which nobody in this church does');

-- ── The row's own topic is pinned ───────────────────────────────────────────
select is(pg_temp.receives('mem', pg_temp.topic('gc'), pg_temp.topic('dm')), '0',
  'joined to the group chat, a person is shown no row of their direct message, which they can also read');
select is(pg_temp.receives('mem', pg_temp.topic('dm'), pg_temp.topic('gc')), '0', 'nor the other way round');
select is(pg_temp.receives('mem', pg_temp.topic('gc'), pg_temp.topic('hc')), '0',
  'joined to a topic they can read, a person is shown no row of a conversation they can''t');
select is(pg_temp.receives('out', pg_temp.topic('hc'), pg_temp.topic('gc')), '0', 'whichever of the two they are in');
select is(pg_temp.receives('mem', pg_temp.topic('gc'), pg_temp.topic('bgc')), '0', 'nor a row of another church''s');
select is(pg_temp.receives('mem', pg_temp.topic('hc'), pg_temp.topic('gc')), '0',
  'joined to a topic they can''t read, a person is shown no row of one they can');
select is(pg_temp.receives('mem', null, pg_temp.topic('gc')), '0', 'no topic set: nothing is readable');
select is(
  pg_temp.ask('mem', 'select count(*) from realtime.messages where event = ''suite'''),
  '0', 'no topic set: a read of the whole table returns nothing');

-- ── Topics that name no conversation ────────────────────────────────────────
select is(pg_temp.receives('mem', o.topic), '0', o.label || ' admits nobody and raises nothing')
from odd_topics o order by o.label;
select is(pg_temp.receives('anon', 'conversation:not-a-uuid') || pg_temp.receives('anon', ''), '00',
  'nor do they admit someone not signed in');

-- ── Presence ────────────────────────────────────────────────────────────────
select is(
  pg_temp.receives('mem', pg_temp.topic('gc'), null, 'presence')
  || pg_temp.receives('mem', pg_temp.topic('tc'), null, 'presence')
  || pg_temp.receives('lee', pg_temp.topic('dm'), null, 'presence')
  || pg_temp.receives('gil', pg_temp.topic('ch'), null, 'presence'),
  '0000', 'nobody in a conversation reads a presence row on its topic');
select is(
  pg_temp.receives('out', pg_temp.topic('gc'), null, 'presence')
  || pg_temp.receives('ann', pg_temp.topic('gc'), null, 'presence')
  || pg_temp.receives('bob', pg_temp.topic('gc'), null, 'presence')
  || pg_temp.receives('anon', pg_temp.topic('gc'), null, 'presence'),
  '0000', 'nor does anybody outside it');

-- ── Sending ─────────────────────────────────────────────────────────────────
select is(pg_temp.sends('mem', pg_temp.topic('gc'), 'broadcast'), '42501',
  'a group member can''t send broadcast on the group chat''s topic');
select is(pg_temp.sends('mem', pg_temp.topic('gc'), 'presence'), '42501', 'or presence');
select is(pg_temp.sends('lee', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('lee', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'nor can its leader');
select is(pg_temp.sends('mem', pg_temp.topic('tc'), 'broadcast') || pg_temp.sends('mem', pg_temp.topic('tc'), 'presence'),
  '4250142501', 'a team member can''t send broadcast or presence on the team chat''s topic');
select is(pg_temp.sends('lee', pg_temp.topic('dm'), 'broadcast') || pg_temp.sends('lee', pg_temp.topic('dm'), 'presence'),
  '4250142501', 'nor a person on their direct message''s topic');
select is(pg_temp.sends('gil', pg_temp.topic('ch'), 'broadcast') || pg_temp.sends('gil', pg_temp.topic('ch'), 'presence'),
  '4250142501', 'nor a person on their chat''s topic');
select is(pg_temp.sends('out', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('out', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'someone outside the group can''t send on its topic');
select is(pg_temp.sends('ann', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('ann', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'nor a church admin');
select is(pg_temp.sends('pen', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('pen', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'nor a pending person');
select is(pg_temp.sends('bob', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('bob', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'nor another church''s member');
select is(pg_temp.sends('anon', pg_temp.topic('gc'), 'broadcast') || pg_temp.sends('anon', pg_temp.topic('gc'), 'presence'),
  '4250142501', 'nor someone not signed in');
select is(pg_temp.sends('mem', pg_temp.topic('gc'), 'broadcast', pg_temp.topic('dm'))
  || pg_temp.sends('mem', pg_temp.topic('gc'), 'presence', pg_temp.topic('dm')),
  '4250142501', 'joined to one topic, a person can''t write a row of another');
select is(pg_temp.sends('mem', 'anything', 'broadcast') || pg_temp.sends('mem', 'anything', 'presence')
  || pg_temp.sends('mem', 'conversation:not-a-uuid', 'broadcast') || pg_temp.sends('mem', '', 'presence'),
  '42501425014250142501', 'no topic at all takes a row from a client');
select is(
  pg_temp.attempt('mem', format('update realtime.messages set payload = ''{"seq": 99}'' where topic = %L', pg_temp.topic('gc'))),
  'rows:0', 'and a client changes no row that is there');

-- ── Access ends with membership ─────────────────────────────────────────────
select is(pg_temp.receives('gil', pg_temp.topic('ch')), '1', 'before leaving the chat, a person receives on its topic');
select is(pg_temp.attempt('gil', format('select public.conversation_leave(%L)', pg_temp.fx('ch'))), 'rows:1',
  'they leave the chat');
select is(pg_temp.receives('gil', pg_temp.topic('ch')), '0', 'and no longer receive on it');
select is(pg_temp.receives('mem', pg_temp.topic('ch')), '1', 'the people still in it do');

select is(pg_temp.receives('tim', pg_temp.topic('tc')), '1', 'before leaving the team, a person receives on its topic');
delete from public.team_members where team_id = pg_temp.fx('t') and profile_id = pg_temp.fx('tim');
select is(pg_temp.receives('tim', pg_temp.topic('tc')), '0', 'having left the team, they don''t');
select is(pg_temp.receives('tim', pg_temp.topic('gc')), '1', 'and still receive on the group chat''s');

select is(pg_temp.receives('gil', pg_temp.topic('gc')), '1', 'before leaving the group, a member receives on its topic');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.receives('gil', pg_temp.topic('gc')), '0', 'having left the group, they don''t');

update public.profiles set role = 'pending' where id = pg_temp.fx('lee');
select is(pg_temp.receives('lee', pg_temp.topic('dm')) || pg_temp.receives('lee', pg_temp.topic('ch')), '00',
  'a person made pending stops receiving on their direct message and their chat');
update public.profiles set role = 'member' where id = pg_temp.fx('lee');

-- ── Access ends with each switch ────────────────────────────────────────────
select is(pg_temp.receives_each('mem'), '1111',
  'a person in a group chat, a team chat, a direct message and a chat receives on all four');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.receives_each('mem'), '0000', 'Messages off for the church: nobody receives on any topic');
select is(pg_temp.receives('bob', pg_temp.topic('bgc')), '1', 'another church is untouched by it');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

insert into public.group_settings (group_id, org_id, chat_enabled)
values (pg_temp.fx('g'), pg_temp.fx('org'), false)
on conflict (group_id) do update set chat_enabled = false;
select is(pg_temp.receives_each('mem'), '0111', 'the group''s chat off: nobody receives on its topic, and the rest go on');
select is(pg_temp.receives('lee', pg_temp.topic('gc')), '0', 'its leader included');
update public.group_settings set chat_enabled = true where group_id = pg_temp.fx('g');

update public.teams set chat_enabled = false where id = pg_temp.fx('t');
select is(pg_temp.receives_each('mem'), '1011', 'the team''s chat off: nobody receives on its topic, and the rest go on');
update public.teams set chat_enabled = true where id = pg_temp.fx('t');
select is(pg_temp.receives_each('mem'), '1111', 'every switch back on: all four again');

-- ── What the trigger broadcasts ─────────────────────────────────────────────
-- realtime.send() stamps its row with the present, so these need a partition
-- for today: there on a fresh database and wherever the service runs.
create function pg_temp.today_has_partition() returns boolean language sql stable as $$
  select exists (
    select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = 'realtime.messages'::regclass
      and pg_get_expr(c.relpartbound, c.oid)
          like 'FOR VALUES FROM (''' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || ' 00:00:00'')%');
$$;

-- Everything written to realtime.messages from here on is the trigger's.
create temp table realtime_before on commit drop as select id from realtime.messages;
create function pg_temp.broadcasts() returns setof realtime.messages language sql stable as $$
  select m.* from realtime.messages m where m.id not in (select id from realtime_before);
$$;

create function pg_temp.device(_who text, _key text) returns text language plpgsql as $$
declare _id uuid := gen_random_uuid(); r text;
begin
  r := pg_temp.attempt(_who, format('select public.device_register(%L, %L)', _id, decode(repeat('ab', 32), 'hex')));
  insert into fx values (_key, _id);
  return r;
end $$;

select is(pg_temp.device('mem', 'd_mem') || pg_temp.device('lee', 'd_lee1') || pg_temp.device('lee', 'd_lee2'),
  'rows:1rows:1rows:1', 'two people register their devices');

insert into fx values ('m1', gen_random_uuid());
create temp table sent (key text primary key, bytes bytea not null) on commit drop;
insert into sent values
  ('m1', convert_to('opaque-application-51c7e2', 'UTF8')),
  ('commit', convert_to('opaque-commit-9d04ab', 'UTF8')),
  ('w1', convert_to('opaque-welcome-one-3fe871', 'UTF8')),
  ('w2', convert_to('opaque-welcome-two-b620cd', 'UTF8'));

select is(
  pg_temp.ask('mem', format('select public.mls_message_send(%L, %L, %L, 0, %L, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), 'application', (select bytes from sent where key = 'm1'), pg_temp.fx('m1'))),
  '1', 'a group member''s device sends a row, which takes sequence number 1');

select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts()), 1,
  'sending one row writes exactly one row to realtime.messages')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select topic || '/' || extension || '/' || event || '/' || private from pg_temp.broadcasts()),
  pg_temp.topic('gc') || '/broadcast/rows/true',
  'a private broadcast named rows, on the conversation''s topic')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select array_agg(k order by k) from pg_temp.broadcasts() m, jsonb_object_keys(m.payload) k),
  array['conversation_id', 'id', 'seq'],
  'its payload holds the conversation, the sequence number and Realtime''s own id, and no other key')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select (payload ->> 'conversation_id') || '/' || (payload ->> 'seq') from pg_temp.broadcasts()),
  pg_temp.fx('gc') || '/' || (select seq from public.mls_messages where id = pg_temp.fx('m1')),
  'the conversation is the row''s and the sequence number is the row''s')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then ok(
  (select (payload ->> 'id') = id::text and (payload ->> 'id') <> pg_temp.fx('m1')::text
      and to_jsonb(m)::text not like '%' || pg_temp.fx('m1') || '%'
     from pg_temp.broadcasts() m),
  'the id in the payload is the broadcast''s own: the stored row''s id appears nowhere')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then ok(
  (select to_jsonb(m)::text not like '%' || convert_from(s.bytes, 'UTF8') || '%'
      and to_jsonb(m)::text not ilike '%' || encode(s.bytes, 'hex') || '%'
      and to_jsonb(m)::text not like '%' || encode(s.bytes, 'base64') || '%'
      and m.binary_payload is null
     from pg_temp.broadcasts() m, sent s where s.key = 'm1'),
  'the ciphertext appears nowhere in it, as text, hex or base64')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then ok(
  (select to_jsonb(m)::text not like '%' || pg_temp.fx('d_mem') || '%'
      and to_jsonb(m)::text not like '%' || pg_temp.fx('mem') || '%'
     from pg_temp.broadcasts() m),
  'nor does the device that sent it, or the person')
  else skip('no partition of realtime.messages for today') end;

select is(
  pg_temp.ask('mem', format('select public.conversation_commit(%L, %L, 0, %L, %L, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), (select bytes from sent where key = 'commit'),
    array[pg_temp.fx('d_lee1'), pg_temp.fx('d_lee2')],
    array[(select bytes from sent where key = 'w1'), (select bytes from sent where key = 'w2')])),
  '2', 'the device commits with a welcome for each of two devices: the commit takes 2, the welcomes 3 and 4');
select is(
  (select array_agg(seq || ' ' || content_type order by seq) from public.mls_messages
    where conversation_id = pg_temp.fx('gc')),
  array['1 application', '2 commit', '3 welcome', '4 welcome'], 'the conversation''s log holds all four rows in order');

-- The commit is one insert and the two welcomes another, so two broadcasts.
select case when pg_temp.today_has_partition() then is(
  (select array_agg((payload ->> 'seq')::bigint order by (payload ->> 'seq')::bigint) from pg_temp.broadcasts()),
  array[1, 2, 4]::bigint[],
  'one broadcast for each insert statement: the two welcomes share one, carrying the higher number')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select max((payload ->> 'seq')::bigint) from pg_temp.broadcasts()),
  (select max(seq) from public.mls_messages
    where conversation_id = pg_temp.fx('gc') and content_type = 'welcome'
      and recipient_device_id = pg_temp.fx('d_lee2')),
  'the highest number broadcast is the last welcome''s')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts() m
    where m.topic <> pg_temp.topic('gc') or m.extension <> 'broadcast' or m.event <> 'rows' or m.private is not true
       or (select array_agg(k order by k) from jsonb_object_keys(m.payload) k) <> array['conversation_id', 'id', 'seq']
       or m.payload ->> 'conversation_id' <> pg_temp.fx('gc')::text
       or m.binary_payload is not null),
  0, 'every broadcast is on the conversation''s own topic with the same three keys and no binary payload, and no other topic got one')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts() m, fx f
    where f.key in ('d_mem', 'd_lee1', 'd_lee2', 'mem', 'lee') and to_jsonb(m)::text like '%' || f.id || '%'),
  0, 'no broadcast names a device, a welcome''s recipient or a person')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts() m, public.mls_messages r
    where r.conversation_id = pg_temp.fx('gc') and to_jsonb(m)::text like '%' || r.id || '%'),
  0, 'or the id of a stored row')
  else skip('no partition of realtime.messages for today') end;
select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts() m, sent s
    where to_jsonb(m)::text like '%' || convert_from(s.bytes, 'UTF8') || '%'
       or to_jsonb(m)::text ilike '%' || encode(s.bytes, 'hex') || '%'
       or to_jsonb(m)::text like '%' || encode(s.bytes, 'base64') || '%'),
  0, 'or any byte of the commit or of a welcome')
  else skip('no partition of realtime.messages for today') end;

select case when pg_temp.today_has_partition() then is(
  pg_temp.receives('lee', pg_temp.topic('gc'), null, 'broadcast', 'rows'), '3',
  'a member of the group receives the trigger''s broadcasts on its topic')
  else skip('no partition of realtime.messages for today') end;
select is(
  pg_temp.receives('out', pg_temp.topic('gc'), null, 'broadcast', 'rows')
  || pg_temp.receives('ann', pg_temp.topic('gc'), null, 'broadcast', 'rows')
  || pg_temp.receives('bob', pg_temp.topic('gc'), null, 'broadcast', 'rows')
  || pg_temp.receives('mem', pg_temp.topic('dm'), pg_temp.topic('gc'), 'broadcast', 'rows'),
  '0000', 'nobody outside it does, and nobody joined to another topic');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(
  pg_temp.ask('mem', format('select public.mls_message_send(%L, %L, %L, 1, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), 'application', (select bytes from sent where key = 'm1'))),
  'MS001', 'Messages off for the church: a send is refused');
select case when pg_temp.today_has_partition() then is(
  (select count(*)::int from pg_temp.broadcasts()), 3, 'and broadcasts nothing')
  else skip('no partition of realtime.messages for today') end;
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

-- ── Functions no client runs ────────────────────────────────────────────────
select is(
  has_function_privilege('authenticated', 'public.mls_messages_broadcast()', 'execute')::text
  || '/' || has_function_privilege('anon', 'public.mls_messages_broadcast()', 'execute')::text,
  'false/false', 'neither a signed-in person nor anyone else can execute the broadcast trigger''s function');
select is(
  has_function_privilege('authenticated', 'public.conversation_reader(uuid, uuid)', 'execute')::text
  || '/' || has_function_privilege('anon', 'public.conversation_reader(uuid, uuid)', 'execute')::text,
  'false/false', 'or conversation_reader(), which answers for any person');
select is(
  pg_temp.ask('mem', format('select public.conversation_reader(%L, %L)', pg_temp.fx('gc'), pg_temp.fx('lee'))),
  '42501', 'a member who asks whether someone else can read a conversation is refused');
select is(
  pg_temp.ask('anon', format('select public.can_read_conversation(%L)', pg_temp.fx('gc'))),
  '42501', 'and someone not signed in can''t ask even about themself');

select * from finish();
rollback;
