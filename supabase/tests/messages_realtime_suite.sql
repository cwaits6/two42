-- Messages realtime suite: the one policy on realtime.messages, which no lint
-- reads. It asks the policy the way the Realtime service does when a client
-- joins a private channel: realtime.topic is set to the channel's topic, then
-- a read and a write of a broadcast row and of a presence row are tried as
-- that client. A person receives broadcast only on their own topic,
-- messages:<profile_id>, receives no presence, and sends nothing anywhere. It
-- also proves who the trigger on mls_messages tells, which is decided on every
-- insert, so someone who has left is told nothing more even with a channel
-- still open; and what it says: that a conversation has rows up to a sequence
-- number, and nothing a row holds.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_realtime_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
-- Repeatable read, so the broadcasts counted below are this transaction's own
-- even on a shared stack where another session is writing.
set transaction isolation level repeatable read;
create extension if not exists pgtap with schema extensions;
select plan(101);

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

-- A person's own topic, and the old per-conversation form, which admits nobody.
create function pg_temp.topic(_who text) returns text language sql stable as $$
  select 'messages:' || pg_temp.fx(_who)::text;
$$;
create function pg_temp.conversation_topic(_conversation text) returns text language sql stable as $$
  select 'conversation:' || pg_temp.fx(_conversation)::text;
$$;

-- conversation_readers() of a conversation, as a sorted list of fixture names.
create function pg_temp.readers(_conversation text) returns text language sql as $$
  select coalesce(string_agg(f.key, ',' order by f.key), '')
  from public.conversation_readers(pg_temp.fx(_conversation)) r
  join fx f on f.id = r
  where f.key in ('ann', 'lee', 'mem', 'gil', 'tim', 'pen', 'out', 'bob');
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

-- Topics that are not exactly the member's own. The upper-case one is mem's
-- own id, in a form the policy doesn't take.
create temp table odd_topics (label text primary key, topic text not null) on commit drop;
grant select on odd_topics to authenticated, anon;
insert into odd_topics values
  ('a topic with no uuid', 'messages:not-a-uuid'),
  ('a topic with nothing after the colon', 'messages:'),
  ('an upper-case uuid', 'messages:' || upper(pg_temp.fx('mem')::text)),
  ('a uuid with something after it', pg_temp.topic('mem') || 'x'),
  ('a uuid with a space before it', 'messages: ' || pg_temp.fx('mem')::text),
  ('an upper-case prefix', 'Messages:' || pg_temp.fx('mem')::text),
  ('another prefix', 'room:' || pg_temp.fx('mem')::text),
  ('a bare profile id', pg_temp.fx('mem')::text),
  ('a conversation''s topic', pg_temp.conversation_topic('gc')),
  ('an empty topic', '');

-- What the service writes before it asks: one broadcast and one presence row
-- on the topic. The same on every other topic, to prove nothing crosses.
insert into realtime.messages (topic, extension, event, private, inserted_at)
select t.topic, e, 'suite', true, pg_temp.partition_time()
from (
  select pg_temp.topic(k) as topic
  from (values ('ann'), ('lee'), ('mem'), ('gil'), ('tim'), ('pen'), ('out'), ('bob')) v (k)
  union all
  select pg_temp.conversation_topic(c) from (values ('gc'), ('hc'), ('bgc'), ('tc'), ('dm'), ('ch')) v (c)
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
select is(
  pg_temp.receives('mem', pg_temp.topic('mem')) || pg_temp.receives('lee', pg_temp.topic('lee'))
  || pg_temp.receives('ann', pg_temp.topic('ann')) || pg_temp.receives('out', pg_temp.topic('out'))
  || pg_temp.receives('bob', pg_temp.topic('bob')),
  '11111', 'each signed-in person receives on their own topic, in either church');
select is(pg_temp.receives('pen', pg_temp.topic('pen')), '1',
  'a pending person joins theirs too: nothing is ever sent to it, since the trigger tells readers only');
select is(pg_temp.receives('mem', pg_temp.topic('lee')), '0', 'a person doesn''t receive on someone else''s topic');
select is(pg_temp.receives('lee', pg_temp.topic('mem')), '0', 'even someone they share every conversation with');
select is(pg_temp.receives('ann', pg_temp.topic('mem')), '0', 'nor does a church admin on a member''s');
select is(pg_temp.receives('bob', pg_temp.topic('mem')), '0', 'nor another church''s member');
select is(pg_temp.receives('mem', pg_temp.topic('bob')), '0', 'nor a member on another church''s member''s');
select is(pg_temp.receives('anon', pg_temp.topic('mem')), '0', 'nor someone not signed in');

select is(
  pg_temp.receives('mem', pg_temp.conversation_topic('gc')) || pg_temp.receives('mem', pg_temp.conversation_topic('tc'))
  || pg_temp.receives('mem', pg_temp.conversation_topic('dm')) || pg_temp.receives('mem', pg_temp.conversation_topic('ch')),
  '0000', 'a conversation''s own topic admits nobody, even a person who can read it');

-- ── The row's own topic is pinned ───────────────────────────────────────────
select is(pg_temp.receives('mem', pg_temp.topic('mem'), pg_temp.topic('lee')), '0',
  'joined to their own topic, a person is shown no row of someone else''s');
select is(pg_temp.receives('mem', pg_temp.topic('mem'), pg_temp.topic('bob')), '0', 'nor of another church''s');
select is(pg_temp.receives('mem', pg_temp.topic('mem'), pg_temp.conversation_topic('gc')), '0',
  'nor of a conversation''s topic');
select is(pg_temp.receives('mem', pg_temp.topic('lee'), pg_temp.topic('mem')), '0',
  'joined to someone else''s topic, a person is shown no row of their own');
select is(pg_temp.receives('mem', null, pg_temp.topic('mem')), '0', 'no topic set: nothing is readable');
select is(
  pg_temp.ask('mem', 'select count(*) from realtime.messages where event = ''suite'''),
  '0', 'no topic set: a read of the whole table returns nothing');

-- ── Topics that are not a person's own ──────────────────────────────────────
select is(pg_temp.receives('mem', o.topic), '0', o.label || ' admits nobody and raises nothing')
from odd_topics o order by o.label;
select is(pg_temp.receives('anon', 'messages:not-a-uuid') || pg_temp.receives('anon', ''), '00',
  'nor do they admit someone not signed in');

-- ── Presence ────────────────────────────────────────────────────────────────
select is(
  pg_temp.receives('mem', pg_temp.topic('mem'), null, 'presence')
  || pg_temp.receives('lee', pg_temp.topic('lee'), null, 'presence')
  || pg_temp.receives('bob', pg_temp.topic('bob'), null, 'presence'),
  '000', 'nobody reads a presence row on their own topic');
select is(
  pg_temp.receives('lee', pg_temp.topic('mem'), null, 'presence')
  || pg_temp.receives('ann', pg_temp.topic('mem'), null, 'presence')
  || pg_temp.receives('anon', pg_temp.topic('mem'), null, 'presence'),
  '000', 'nor on anybody else''s');

-- ── Sending ─────────────────────────────────────────────────────────────────
select is(pg_temp.sends('mem', pg_temp.topic('mem'), 'broadcast'), '42501',
  'a person can''t send broadcast on their own topic');
select is(pg_temp.sends('mem', pg_temp.topic('mem'), 'presence'), '42501', 'or presence');
select is(pg_temp.sends('lee', pg_temp.topic('mem'), 'broadcast') || pg_temp.sends('lee', pg_temp.topic('mem'), 'presence'),
  '4250142501', 'nor on someone else''s');
select is(pg_temp.sends('ann', pg_temp.topic('mem'), 'broadcast') || pg_temp.sends('ann', pg_temp.topic('mem'), 'presence'),
  '4250142501', 'nor can a church admin');
select is(pg_temp.sends('pen', pg_temp.topic('pen'), 'broadcast') || pg_temp.sends('pen', pg_temp.topic('pen'), 'presence'),
  '4250142501', 'nor a pending person');
select is(pg_temp.sends('bob', pg_temp.topic('mem'), 'broadcast') || pg_temp.sends('bob', pg_temp.topic('mem'), 'presence'),
  '4250142501', 'nor another church''s member');
select is(pg_temp.sends('anon', pg_temp.topic('mem'), 'broadcast') || pg_temp.sends('anon', pg_temp.topic('mem'), 'presence'),
  '4250142501', 'nor someone not signed in');
select is(pg_temp.sends('mem', pg_temp.conversation_topic('gc'), 'broadcast')
  || pg_temp.sends('mem', pg_temp.conversation_topic('gc'), 'presence'),
  '4250142501', 'nor anyone on a conversation''s topic');
select is(pg_temp.sends('mem', pg_temp.topic('mem'), 'broadcast', pg_temp.topic('lee'))
  || pg_temp.sends('mem', pg_temp.topic('mem'), 'presence', pg_temp.topic('lee')),
  '4250142501', 'joined to one topic, a person can''t write a row of another');
select is(pg_temp.sends('mem', 'anything', 'broadcast') || pg_temp.sends('mem', 'anything', 'presence')
  || pg_temp.sends('mem', 'messages:not-a-uuid', 'broadcast') || pg_temp.sends('mem', '', 'presence'),
  '42501425014250142501', 'no topic at all takes a row from a client');
select is(
  pg_temp.attempt('mem', format('update realtime.messages set payload = ''{"seq": 99}'' where topic = %L', pg_temp.topic('mem'))),
  'rows:0', 'and a client changes no row that is there');

-- ── Who is told: the readers, now ───────────────────────────────────────────
select is(pg_temp.readers('gc'), 'gil,lee,mem,tim',
  'the group chat''s readers are its members, leader included, and not the pending one');
select is(pg_temp.readers('tc'), 'mem,tim', 'the team chat''s are the team''s members');
select is(pg_temp.readers('dm'), 'lee,mem', 'a direct message''s are its two people');
select is(pg_temp.readers('ch'), 'gil,lee,mem', 'a chat''s are the people in it');
select is(pg_temp.readers('hc'), 'out', 'another group''s chat is its own members'' only');
select is(pg_temp.readers('bgc'), 'bob', 'and another church''s is theirs');

-- ── Access ends with membership ─────────────────────────────────────────────
select is(pg_temp.attempt('gil', format('select public.conversation_leave(%L)', pg_temp.fx('ch'))), 'rows:1',
  'gil leaves the chat');
select is(pg_temp.readers('ch'), 'lee,mem', 'and is no longer one of its readers, in the same transaction');

delete from public.team_members where team_id = pg_temp.fx('t') and profile_id = pg_temp.fx('tim');
select is(pg_temp.readers('tc'), 'mem', 'someone who leaves the team is no longer a reader of its chat');
select is(pg_temp.readers('gc'), 'gil,lee,mem,tim', 'and still reads the group''s');

delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.readers('gc'), 'lee,mem,tim', 'someone who leaves the group is no longer a reader of its chat');

update public.profiles set role = 'pending' where id = pg_temp.fx('lee');
select is(pg_temp.readers('dm') || '/' || pg_temp.readers('ch') || '/' || pg_temp.readers('gc'),
  'mem/mem/mem,tim', 'a person made pending is a reader of nothing');
update public.profiles set role = 'member' where id = pg_temp.fx('lee');

-- ── Access ends with each switch ────────────────────────────────────────────
update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.readers('gc') || pg_temp.readers('tc') || pg_temp.readers('dm') || pg_temp.readers('ch'), '',
  'Messages off for the church: no conversation has a reader');
select is(pg_temp.readers('bgc'), 'bob', 'another church is untouched by it');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

insert into public.group_settings (group_id, org_id, chat_enabled)
values (pg_temp.fx('g'), pg_temp.fx('org'), false)
on conflict (group_id) do update set chat_enabled = false;
select is(pg_temp.readers('gc') || '/' || pg_temp.readers('tc'), '/mem',
  'the group''s chat off: it has no reader, and the team''s chat goes on');
update public.group_settings set chat_enabled = true where group_id = pg_temp.fx('g');

update public.teams set chat_enabled = false where id = pg_temp.fx('t');
select is(pg_temp.readers('tc') || '/' || pg_temp.readers('gc'), '/lee,mem,tim',
  'the team''s chat off: it has no reader, and the group''s chat goes on');
update public.teams set chat_enabled = true where id = pg_temp.fx('t');

select ok(
  (select prosrc like '%conversation_readers(%' and prosrc not like '%''conversation:''%'
     from pg_proc where oid = 'public.mls_messages_broadcast()'::regprocedure),
  'the broadcast trigger sends to conversation_readers(), and never to a conversation''s topic');

-- ── What the trigger broadcasts ─────────────────────────────────────────────
-- realtime.send() stamps its row with the present and turns a failed insert
-- into a warning, so without a partition for today every check below would see
-- nothing. A fresh database has one, made with it, as does any stack whose
-- Realtime service runs; this suite can't make one, so it fails instead.
select ok(
  exists (
    select 1 from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = 'realtime.messages'::regclass
      and pg_get_expr(c.relpartbound, c.oid)
          like 'FOR VALUES FROM (''' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || ' 00:00:00'')%'),
  'realtime.messages has a partition for today, so the trigger''s broadcasts are stored');

-- Everything written to realtime.messages from here on is the trigger's: the
-- transaction is repeatable read, so nothing another session writes is seen.
create temp table realtime_before on commit drop as select id from realtime.messages;
create function pg_temp.broadcasts() returns setof realtime.messages language sql stable as $$
  select m.* from realtime.messages m where m.id not in (select id from realtime_before);
$$;
-- The trigger's broadcasts, as name:seq per topic, sorted.
create function pg_temp.told() returns text language sql stable as $$
  select coalesce(string_agg(f.key || ':' || (m.payload ->> 'seq'), ',' order by f.key, (m.payload ->> 'seq')::bigint), '')
  from pg_temp.broadcasts() m
  join fx f on m.topic = 'messages:' || f.id::text;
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
  ('m2', convert_to('opaque-application-e40a19', 'UTF8')),
  ('commit', convert_to('opaque-commit-9d04ab', 'UTF8')),
  ('w1', convert_to('opaque-welcome-one-3fe871', 'UTF8')),
  ('w2', convert_to('opaque-welcome-two-b620cd', 'UTF8'));

select is(
  pg_temp.ask('mem', format('select public.mls_message_send(%L, %L, %L, 0, %L, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), 'application', (select bytes from sent where key = 'm1'), pg_temp.fx('m1'))),
  '1', 'a group member''s device sends a row, which takes sequence number 1');

select is(
  pg_temp.told(), 'lee:1,mem:1,tim:1',
  'sending one row writes one broadcast to each reader''s own topic, and to no one else''s');
select is(
  (select count(*)::int from pg_temp.broadcasts()), 3,
  'and nothing else to realtime.messages');
select is(
  (select count(*)::int from pg_temp.broadcasts()
    where extension = 'broadcast' and event = 'rows' and private is true),
  3, 'each a private broadcast named rows');
select is(
  (select array_agg(distinct k order by k) from pg_temp.broadcasts() m, jsonb_object_keys(m.payload) k),
  array['conversation_id', 'id', 'seq'],
  'its payload holds the conversation, the sequence number and Realtime''s own id, and no other key');
select is(
  (select array_agg(distinct (payload ->> 'conversation_id') || '/' || (payload ->> 'seq')) from pg_temp.broadcasts()),
  array[pg_temp.fx('gc') || '/' || (select seq from public.mls_messages where id = pg_temp.fx('m1'))],
  'the conversation is the row''s and the sequence number is the row''s');
select ok(
  (select bool_and((payload ->> 'id') = id::text and (payload ->> 'id') <> pg_temp.fx('m1')::text
      and to_jsonb(m)::text not like '%' || pg_temp.fx('m1') || '%')
     from pg_temp.broadcasts() m),
  'the id in each payload is the broadcast''s own: the stored row''s id appears nowhere');
select ok(
  (select bool_and(to_jsonb(m)::text not like '%' || convert_from(s.bytes, 'UTF8') || '%'
      and to_jsonb(m)::text not ilike '%' || encode(s.bytes, 'hex') || '%'
      and to_jsonb(m)::text not like '%' || encode(s.bytes, 'base64') || '%'
      and m.binary_payload is null)
     from pg_temp.broadcasts() m, sent s where s.key = 'm1'),
  'the ciphertext appears nowhere in them, as text, hex or base64');
select ok(
  (select bool_and(m.payload::text not like '%' || pg_temp.fx('d_mem') || '%'
      and m.payload::text not like '%' || pg_temp.fx('mem') || '%')
     from pg_temp.broadcasts() m),
  'nor does the device that sent it, or the person');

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

-- The commit is one insert and the two welcomes another, so two broadcasts each.
select is(
  pg_temp.told(), 'lee:1,lee:2,lee:4,mem:1,mem:2,mem:4,tim:1,tim:2,tim:4',
  'one broadcast for each insert statement and reader: the two welcomes share one, carrying the higher number');
select is(
  (select count(*)::int from pg_temp.broadcasts() m
    where not coalesce(m.topic = any (array[pg_temp.topic('lee'), pg_temp.topic('mem'), pg_temp.topic('tim')]), false)
       or m.extension is distinct from 'broadcast' or m.event is distinct from 'rows' or m.private is not true
       or (select array_agg(k order by k) from jsonb_object_keys(m.payload) k)
          is distinct from array['conversation_id', 'id', 'seq']
       or (m.payload ->> 'conversation_id') is distinct from pg_temp.fx('gc')::text
       or m.binary_payload is not null),
  0, 'every broadcast is on a reader''s topic with the same three keys, the conversation''s id and no binary payload');
select is(
  (select count(*)::int from pg_temp.broadcasts() m, fx f
    where f.key in ('d_mem', 'd_lee1', 'd_lee2') and m.payload::text like '%' || f.id || '%'),
  0, 'no broadcast names a device or a welcome''s recipient');
select is(
  (select count(*)::int from pg_temp.broadcasts() m, public.mls_messages r
    where r.conversation_id = pg_temp.fx('gc') and to_jsonb(m)::text like '%' || r.id || '%'),
  0, 'or the id of a stored row');
select is(
  (select count(*)::int from pg_temp.broadcasts() m, sent s
    where to_jsonb(m)::text like '%' || convert_from(s.bytes, 'UTF8') || '%'
       or to_jsonb(m)::text ilike '%' || encode(s.bytes, 'hex') || '%'
       or to_jsonb(m)::text like '%' || encode(s.bytes, 'base64') || '%'),
  0, 'or any byte of the commit or of a welcome');

select is(
  pg_temp.receives('lee', pg_temp.topic('lee'), null, 'broadcast', 'rows'), '3',
  'a member of the group receives the trigger''s broadcasts on their own topic');
select is(
  pg_temp.receives('out', pg_temp.topic('out'), null, 'broadcast', 'rows')
  || pg_temp.receives('ann', pg_temp.topic('ann'), null, 'broadcast', 'rows')
  || pg_temp.receives('bob', pg_temp.topic('bob'), null, 'broadcast', 'rows')
  || pg_temp.receives('pen', pg_temp.topic('pen'), null, 'broadcast', 'rows'),
  '0000', 'nobody outside the group gets one on their own topic, nor its pending member');
select is(
  pg_temp.receives('gil', pg_temp.topic('gil'), null, 'broadcast', 'rows'), '0',
  'and someone who left the group earlier in the transaction gets none, though their own topic is still theirs');
select is(
  pg_temp.receives('mem', pg_temp.topic('mem'), pg_temp.topic('lee'), 'broadcast', 'rows'), '0',
  'joined to their own topic, a reader is shown none of another reader''s');

-- The case a per-conversation topic could not close: tim's channel is open,
-- tim leaves, the next row reaches everyone still in the group and not tim.
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('tim');
select is(
  pg_temp.ask('mem', format('select public.mls_message_send(%L, %L, %L, 1, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), 'application', (select bytes from sent where key = 'm2'))),
  '5', 'after tim leaves the group, a member sends the next row');
select is(
  pg_temp.told(), 'lee:1,lee:2,lee:4,lee:5,mem:1,mem:2,mem:4,mem:5,tim:1,tim:2,tim:4',
  'it reaches the readers still there and not tim, whose topic got nothing after leaving');
select is(
  pg_temp.receives('tim', pg_temp.topic('tim'), null, 'broadcast', 'rows'), '3',
  'what tim''s open channel holds ends at the last row before they left');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(
  pg_temp.ask('mem', format('select public.mls_message_send(%L, %L, %L, 1, %L)',
    pg_temp.fx('gc'), pg_temp.fx('d_mem'), 'application', (select bytes from sent where key = 'm1'))),
  'MS001', 'Messages off for the church: a send is refused');
select is(
  (select count(*)::int from pg_temp.broadcasts()), 11, 'and broadcasts nothing');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

-- ── An event's chat ─────────────────────────────────────────────────────────
-- lee leads the group and mem and gil are Going, mem on the last spot and gil
-- waiting for one, so gil is told of nothing until mem gives theirs up.
insert into public.group_members (org_id, group_id, profile_id)
select pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx(k) from unnest(array['gil', 'tim']) k on conflict do nothing;
insert into fx values ('ev', gen_random_uuid());
insert into public.events (id, org_id, group_id, title, start_time, is_rsvp_enabled, spot_limit, chat_enabled)
values (pg_temp.fx('ev'), pg_temp.fx('org'), pg_temp.fx('g'), 'Picnic', '2031-05-03 16:00+00', true, 1, true);
insert into public.rsvps (org_id, event_id, user_id, occurrence_date, status)
values (pg_temp.fx('org'), pg_temp.fx('ev'), pg_temp.fx('mem'), '2031-05-03', 'yes');
insert into public.rsvps (org_id, event_id, user_id, occurrence_date, status)
values (pg_temp.fx('org'), pg_temp.fx('ev'), pg_temp.fx('gil'), '2031-05-03', 'yes');
insert into fx select 'ec', id from public.conversations where event_id = pg_temp.fx('ev');
create function pg_temp.told_event() returns text language sql stable as $$
  select coalesce(string_agg(f.key || ':' || (m.payload ->> 'seq'), ',' order by f.key, m.payload ->> 'seq'), '')
  from pg_temp.broadcasts() m join fx f on m.topic = 'messages:' || f.id
  where m.payload ->> 'conversation_id' = pg_temp.fx('ec')::text;
$$;
create function pg_temp.says(_who text, _device text) returns text language sql as $$
  select pg_temp.ask(_who, format('select public.mls_message_send(%L, %L, %L, 0, %L)',
    pg_temp.fx('ec'), pg_temp.fx(_device), 'application', (select bytes from sent where key = 'm2')));
$$;
select is(pg_temp.says('mem', 'd_mem'), '1', 'someone Going posts in an event''s chat');
select is(pg_temp.told_event(), 'lee:1,mem:1', 'it reaches the host and whoever is Going, not someone waiting for a spot');
update public.rsvps set status = 'no' where event_id = pg_temp.fx('ev') and user_id = pg_temp.fx('mem');
select is(pg_temp.says('mem', 'd_mem'), 'MS003', 'having changed to Can''t go, they are refused');
select is(pg_temp.says('lee', 'd_lee1'), '2', 'the host posts the next row');
select is(pg_temp.told_event(), 'gil:2,lee:1,lee:2,mem:1', 'it reaches the person who got the spot, and not the one who left it');
update public.events set show_attendee_list = false where id = pg_temp.fx('ev');
select is(pg_temp.says('lee', 'd_lee1'), 'MS003', 'with the names off, a send is refused');
update public.events set show_attendee_list = true, start_time = '2020-05-03 16:00+00' where id = pg_temp.fx('ev');
select is(pg_temp.says('lee', 'd_lee1'), 'MS003', 'and once the chat has closed');
select is(pg_temp.told_event(), 'gil:2,lee:1,lee:2,mem:1', 'and neither broadcasts anything');
select is(pg_temp.receives('mem', pg_temp.topic('mem'), pg_temp.topic('lee'), 'broadcast', 'rows'), '0', 'nobody is shown another person''s topic');

-- ── Functions no client runs ────────────────────────────────────────────────
select is(
  has_function_privilege('authenticated', 'public.mls_messages_broadcast()', 'execute')::text
  || '/' || has_function_privilege('anon', 'public.mls_messages_broadcast()', 'execute')::text,
  'false/false', 'neither a signed-in person nor anyone else can execute the broadcast trigger''s function');
select is(
  has_function_privilege('authenticated', 'public.conversation_readers(uuid)', 'execute')::text
  || '/' || has_function_privilege('anon', 'public.conversation_readers(uuid)', 'execute')::text,
  'false/false', 'or conversation_readers(), which lists who reads a conversation');
select is(
  pg_temp.ask('mem', format('select count(*) from public.conversation_readers(%L)', pg_temp.fx('gc'))),
  '42501', 'a member who asks who reads their own group''s chat is refused');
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
