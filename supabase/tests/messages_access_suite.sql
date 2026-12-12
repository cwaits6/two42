-- Messages access suite: who can read and post in each kind of conversation.
-- The church switch refuses everything while off; a group chat and a team chat
-- follow current membership, so leaving removes access in the same
-- transaction; a direct message or chat starts only between approved members
-- who share a group; reactions, replies, mentions, reports and read points
-- stay inside the conversation; and a person is held to 30 messages a minute.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_access_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(170);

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

-- As the service role: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.as_service(_sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  set local role service_role;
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

-- ── Fixture: two churches ───────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, tom, tia, gil, ray and pending pen are
-- members) with team T (tom leads; mem and tia are on it), and group H (out
-- leads, nobody else). ann is a church admin in no group; solo is in no group.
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
  ('out', 'org', 'member'), ('solo', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'tom', 'member'),
  ('org', 'g', 'tia', 'member'), ('org', 'g', 'gil', 'member'), ('org', 'g', 'ray', 'member'),
  ('org', 'g', 'pen', 'member'), ('org', 'h', 'out', 'leader'), ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into public.team_members (org_id, team_id, profile_id, is_leader)
select pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx(k), l
from (values ('tom', true), ('mem', false), ('tia', false)) v (k, l);

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'tc', id from public.conversations where team_id = pg_temp.fx('t')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

-- ── The church switch ───────────────────────────────────────────────────────
select is(
  (select array_agg(messages_enabled) from public.organizations where id in (pg_temp.fx('org'), pg_temp.fx('other_org'))),
  array[false, false], 'Messages is off for a new church');
select isnt(pg_temp.fx('gc'), null, 'a new group gets its chat');
select isnt(pg_temp.fx('tc'), null, 'a new team gets its chat');
select is(pg_temp.reads('mem', 'conversations', 'gc'), '0', 'switch off: a member sees no conversation');
select is(pg_temp.post('mem', 'gc', null), 'MS001', 'switch off: a member''s message is refused');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('lee'))),
  'MS001', 'switch off: nobody starts a direct message');
select is(pg_temp.as_service(
  format('insert into public.messages (org_id, conversation_id, body) values (%L, %L, %L)',
    pg_temp.fx('org'), pg_temp.fx('gc'), 'service')),
  'MS001', 'switch off: the service role''s insert is refused too');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.organizations set messages_enabled = true where id = %L', pg_temp.fx('org'))),
  'rows:0', 'a member can''t turn Messages on');
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.organizations set messages_enabled = true where id = %L', pg_temp.fx('org'))),
  'rows:1', 'a church admin turns Messages on');
update public.organizations set messages_enabled = true where id = pg_temp.fx('other_org');
select is(pg_temp.as_service(
  format('insert into public.messages (org_id, conversation_id, body) values (%L, %L, %L)',
    pg_temp.fx('other_org'), pg_temp.fx('bgc'), 'service')),
  'rows:1', 'switch on: the service role''s insert goes through, so the refusal was the switch');

-- ── Group chat ──────────────────────────────────────────────────────────────
select is(pg_temp.reads('mem', 'conversations', 'gc'), '1', 'a group member sees the group''s chat');
select is(pg_temp.post('mem', 'gc', 'm1'), 'rows:1', 'a group member posts in it');
select is(pg_temp.reads('lee', 'messages', 'gc'), '1', 'another group member reads the message');
select is(pg_temp.reads('out', 'conversations', 'gc'), '0', 'someone outside the group can''t see its chat');
select is(pg_temp.reads('out', 'messages', 'gc'), '0', 'someone outside the group reads no message');
select is(pg_temp.post('out', 'gc', null), '42501', 'someone outside the group can''t post');
select is(pg_temp.reads('ann', 'messages', 'gc'), '0', 'a church admin outside the group reads no message');
select is(pg_temp.reads('bob', 'conversations', 'gc'), '0', 'another church''s member can''t see the chat');
select is(pg_temp.reads('bob', 'messages', 'gc'), '0', 'another church''s member reads no message');
select is(pg_temp.post('bob', 'gc', null), '42501', 'another church''s member can''t post');
select is(pg_temp.reads('pen', 'messages', 'gc'), '0', 'a pending person in the group reads no message');
select is(pg_temp.post('pen', 'gc', null), '42501', 'a pending person in the group can''t post');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.messages (conversation_id, author_id, body) values (%L, %L, %L)',
  pg_temp.fx('gc'), pg_temp.fx('lee'), 'forged')),
  '42501', 'nobody posts as someone else');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.messages set body = %L where id = %L', 'changed', pg_temp.fx('m1'))),
  '42501', 'a client can''t update a message row');
select is(pg_temp.attempt(pg_temp.fx('mem'), format('delete from public.messages where id = %L', pg_temp.fx('m1'))),
  '42501', 'a client can''t delete a message row');

select is(pg_temp.reads('gil', 'messages', 'gc'), '1', 'before leaving the group, a member reads its chat');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.reads('gil', 'conversations', 'gc'), '0', 'leaving the group hides its chat at once');
select is(pg_temp.reads('gil', 'messages', 'gc'), '0', 'leaving the group ends reading at once');
select is(pg_temp.post('gil', 'gc', null), '42501', 'leaving the group ends posting at once');

insert into public.group_settings (org_id, group_id, chat_enabled) values (pg_temp.fx('org'), pg_temp.fx('g'), false);
select is(pg_temp.reads('mem', 'messages', 'gc'), '0', 'group chat switch off: a member reads no message');
select is(pg_temp.post('mem', 'gc', null), '42501', 'group chat switch off: a member can''t post');
update public.group_settings set chat_enabled = true where group_id = pg_temp.fx('g');
select is(pg_temp.reads('mem', 'messages', 'gc'), '1', 'group chat switch back on: the messages are still there');

-- ── Team chat ───────────────────────────────────────────────────────────────
select is(pg_temp.post('tom', 'tc', 't1'), 'rows:1', 'a team member posts in the team''s chat');
select is(pg_temp.reads('tia', 'messages', 'tc'), '1', 'another team member reads it');
select is(pg_temp.reads('lee', 'messages', 'tc'), '0', 'the group''s leader, not on the team, reads no team message');
select is(pg_temp.post('lee', 'tc', null), '42501', 'someone not on the team can''t post');
delete from public.team_members where team_id = pg_temp.fx('t') and profile_id = pg_temp.fx('tia');
select is(pg_temp.reads('tia', 'messages', 'tc'), '0', 'leaving the team ends reading at once');
select is(pg_temp.post('tia', 'tc', null), '42501', 'leaving the team ends posting at once');

select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'MS003', 'a team member who isn''t a lead can''t set the team''s chat');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.team_chat_set(%L, false)', pg_temp.fx('t'))),
  'rows:1', 'a team lead turns the team''s chat off');
select is(pg_temp.reads('mem', 'messages', 'tc'), '0', 'team chat switch off: a team member reads no message');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.team_chat_set(%L, true)', pg_temp.fx('t'))),
  'MS006', 'another church''s member can''t find the team');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.team_chat_set(%L, true)', pg_temp.fx('t'))),
  'rows:1', 'the group''s leader turns it back on');
select is(pg_temp.reads('mem', 'messages', 'tc'), '1', 'team chat switch back on: the messages are still there');

-- ── Direct messages ─────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('pen'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS003', 'a pending person can''t start a direct message');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('pen'))),
  'MS004', 'nobody starts one with a pending person');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('solo'))),
  'MS004', 'two approved members who share no group can''t start one');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('bob'))),
  'MS004', 'nobody starts one with another church''s member');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  'MS004', 'nobody starts one with themself');

insert into fx select 'dm', pg_temp.ask(pg_temp.fx('mem'),
  format('select public.conversation_start_direct(%L)', pg_temp.fx('lee')))::uuid;
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.conversation_start_direct(%L)', pg_temp.fx('mem'))),
  pg_temp.fx('dm')::text, 'the other person starting it gets the same direct message');
select is(pg_temp.post('mem', 'dm', 'd1'), 'rows:1', 'one of the two posts');
select is(pg_temp.reads('lee', 'messages', 'dm'), '1', 'the other reads it');
select is(pg_temp.reads('tom', 'conversations', 'dm'), '0', 'a third person can''t see the direct message');
select is(pg_temp.reads('tom', 'messages', 'dm'), '0', 'a third person reads no message');
select is(pg_temp.post('tom', 'dm', null), '42501', 'a third person can''t post');
select is(pg_temp.reads('ann', 'messages', 'dm'), '0', 'a church admin reads no direct message they aren''t in');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('dm'))),
  '2', 'someone in it can list its two people');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select count(*) from public.conversation_people(%L)', pg_temp.fx('dm'))),
  '0', 'someone outside it can''t');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('dm'), pg_temp.fx('tom'))),
  '42501', 'nobody adds themself to a direct message');

-- Blocks.
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('mem'))),
  'rows:1', 'a person blocks another');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('lee'), pg_temp.fx('tom'))),
  '42501', 'nobody blocks on someone else''s behalf');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.blocked_people'),
  '0', 'the blocked person can''t see the block');
select is(pg_temp.post('mem', 'dm', null), '42501', 'blocked: the blocked person can''t post in their direct message');
select is(pg_temp.post('lee', 'dm', null), '42501', 'blocked: neither can the blocker');
select is(pg_temp.reads('mem', 'messages', 'dm'), '1', 'blocked: the earlier messages stay readable');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(null, array[%L]::uuid[])', pg_temp.fx('lee'))),
  'MS004', 'blocked: no new chat between the two');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'delete from public.blocked_people where blocked_id = %L', pg_temp.fx('mem'))),
  'rows:1', 'the blocker unblocks');
select is(pg_temp.post('mem', 'dm', 'd2'), 'rows:1', 'unblocked: posting works again');

-- ── Chats ───────────────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(%L, array[%L, %L]::uuid[])', 'Lunch', pg_temp.fx('lee'), pg_temp.fx('pen'))),
  'MS004', 'a chat can''t include a pending person');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(%L, array[%L]::uuid[])', 'Lunch', pg_temp.fx('out'))),
  'MS004', 'a chat can''t include someone the starter shares no group with');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select public.conversation_start_chat(null, array[]::uuid[])'),
  'MS005', 'a chat needs someone else in it');

insert into fx select 'chat', pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_start_chat(%L, array[%L, %L]::uuid[])', ' Lunch ', pg_temp.fx('lee'), pg_temp.fx('tom')))::uuid;
select is((select name from public.conversations where id = pg_temp.fx('chat')), 'Lunch', 'a chat keeps its trimmed name');
select is(pg_temp.reads('tom', 'conversations', 'chat'), '1', 'a person in the chat sees it');
select is(pg_temp.post('tom', 'chat', 'c1'), 'rows:1', 'and posts in it');
select is(pg_temp.reads('tia', 'messages', 'chat'), '0', 'a person not in the chat reads no message');
select is(pg_temp.post('tia', 'chat', null), '42501', 'and can''t post');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'MS003', 'nobody adds themself to a chat they aren''t in');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('solo'))),
  'MS004', 'nobody adds someone they share no group with');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('gc'), pg_temp.fx('tia'))),
  'MS003', 'nobody is added to a group chat: its people are the group''s');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'select public.conversation_add_members(%L, array[%L]::uuid[])', pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'rows:1', 'someone in the chat adds a person they share a group with');
select is(pg_temp.reads('tia', 'messages', 'chat'), '1', 'the added person reads the chat');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select unread_count from public.conversation_list() where conversation_id = %L', pg_temp.fx('chat'))),
  '1', 'the list counts their unread message');
select is(pg_temp.attempt(pg_temp.fx('tia'), format(
  'update public.conversation_members set last_read_at = now() + interval ''1 day'' where conversation_id = %L and profile_id = %L',
  pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'rows:1', 'a person moves their own read point');
select ok(
  (select last_read_at <= clock_timestamp() from public.conversation_members
    where conversation_id = pg_temp.fx('chat') and profile_id = pg_temp.fx('tia')),
  'a read point set in the future is held to the present');
select is(pg_temp.ask(pg_temp.fx('tia'), format(
  'select unread_count from public.conversation_list() where conversation_id = %L', pg_temp.fx('chat'))),
  '0', 'and the list then counts nothing unread');
select is(pg_temp.ask(pg_temp.fx('out'), 'select count(*) from public.conversation_list()'),
  '1', 'the list holds only conversations the person can read');

select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversations set name = %L where id = %L', 'Dinner', pg_temp.fx('chat'))),
  'rows:1', 'a person in the chat renames it');
select is(pg_temp.attempt(pg_temp.fx('out'), format(
  'update public.conversations set name = %L where id = %L', 'Mine', pg_temp.fx('chat'))),
  'rows:0', 'a person outside it can''t');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))),
  'rows:1', 'a person leaves the chat');
select is(pg_temp.reads('tom', 'messages', 'chat'), '0', 'having left, they read no message');
select is(pg_temp.post('tom', 'chat', null), '42501', 'and can''t post');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.conversation_leave(%L)', pg_temp.fx('gc'))),
  'MS006', 'a group chat can''t be left that way');

-- ── Seen ────────────────────────────────────────────────────────────────────
-- now() is the transaction's start, before the direct messages were sent.
create temp table read_at on commit drop as select clock_timestamp() as at;
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'update public.conversation_members set last_read_at = %L where conversation_id = %L and profile_id = %L',
  (select at from read_at), pg_temp.fx('dm'), pg_temp.fx('lee'))),
  'rows:1', 'a person marks their direct message read');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_seen_at(%L)', pg_temp.fx('dm'))),
  (select at::text from read_at),
  'direct message: the other person can read that read point');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select unread_count from public.conversation_list() where conversation_id = %L', pg_temp.fx('dm'))),
  '0', 'direct message: marking it read leaves nothing unread');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.conversation_seen_at(%L)', pg_temp.fx('dm'))),
  null, 'and gets nothing for someone who hasn''t read');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.conversation_seen_at(%L)', pg_temp.fx('dm'))),
  null, 'a third person can''t read either read point');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.conversation_members where conversation_id = %L and profile_id <> %L',
  pg_temp.fx('dm'), pg_temp.fx('mem'))),
  '0', 'direct message: the other person''s row is not readable from the table');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_seen_at(%L)', pg_temp.fx('chat'))),
  null, 'chat: nobody can read anyone else''s read point');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.conversation_members where conversation_id = %L and profile_id <> %L',
  pg_temp.fx('chat'), pg_temp.fx('mem'))),
  '0', 'chat: nobody else''s row is readable from the table');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'insert into public.conversation_members (conversation_id, profile_id, last_read_at) values (%L, %L, now())',
  pg_temp.fx('gc'), pg_temp.fx('lee'))),
  'rows:1', 'a group member keeps a read point for the group''s chat');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_seen_at(%L)', pg_temp.fx('gc'))),
  null, 'group chat: nobody can read anyone else''s read point');
select is(pg_temp.ask(pg_temp.fx('mem'), format(
  'select count(*) from public.conversation_members where conversation_id = %L', pg_temp.fx('gc'))),
  '0', 'group chat: nobody else''s row is readable from the table');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.conversation_members (conversation_id, profile_id, last_read_at) values (%L, %L, now())',
  pg_temp.fx('tc'), pg_temp.fx('tom'))),
  'rows:1', 'a team member keeps a read point for the team''s chat');
select is(pg_temp.ask(pg_temp.fx('tom'), format(
  'select count(*) from public.conversation_members where conversation_id = %L and last_read_at is not null',
  pg_temp.fx('tc'))),
  '1', 'and reads it back');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.conversation_seen_at(%L)', pg_temp.fx('tc'))),
  null, 'team chat: nobody can read anyone else''s read point');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'update public.conversation_members set muted = true where conversation_id = %L and profile_id = %L',
  pg_temp.fx('dm'), pg_temp.fx('lee'))),
  'rows:0', 'nobody changes another person''s row');
select is(pg_temp.attempt(pg_temp.fx('out'), format(
  'insert into public.conversation_members (conversation_id, profile_id) values (%L, %L)', pg_temp.fx('gc'), pg_temp.fx('out'))),
  '42501', 'a row in a group chat can''t be made by someone outside the group');

-- ── Reactions ───────────────────────────────────────────────────────────────
create function pg_temp.react(_who text, _as text, _message text, _conversation text, _emoji text) returns text
  language sql as $$
  select pg_temp.attempt(pg_temp.fx(_who), format(
    'insert into public.message_reactions (message_id, conversation_id, profile_id, emoji) values (%L, %L, %L, %L)',
    pg_temp.fx(_message), pg_temp.fx(_conversation), pg_temp.fx(_as), _emoji));
$$;

select is(pg_temp.react('lee', 'lee', 'm1', 'gc', '👍'), 'rows:1', 'a person in the conversation reacts to a message');
select is(pg_temp.react('lee', 'lee', 'm1', 'gc', '👍'), '23505', 'one row per person per emoji per message');
select is(pg_temp.react('lee', 'lee', 'm1', 'gc', '👨‍👩‍👧‍👦'), 'rows:1', 'a joined emoji fits');
select is(pg_temp.react('lee', 'lee', 'm1', 'gc', 'this is a sentence, not an emoji'), '23514', 'more than one emoji''s worth of text is refused');
select is(pg_temp.reads('mem', 'message_reactions', 'gc'), '2', 'people in the conversation see its reactions');
select is(pg_temp.reads('out', 'message_reactions', 'gc'), '0', 'someone outside sees no reaction');
select is(pg_temp.reads('bob', 'message_reactions', 'gc'), '0', 'another church''s member sees no reaction');
select is(pg_temp.react('out', 'out', 'm1', 'gc', '👍'), '42501', 'someone outside can''t react to a message they can''t read');
select is(pg_temp.react('bob', 'bob', 'm1', 'gc', '👍'), 'MS006', 'another church''s member finds no message to react to');
select is(pg_temp.react('mem', 'lee', 'm1', 'gc', '🎉'), '42501', 'nobody reacts as someone else');
select is(pg_temp.react('lee', 'lee', 'm1', 'dm', '🎉'), 'MS006', 'a reaction can''t name a conversation the message isn''t in');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'delete from public.message_reactions where message_id = %L', pg_temp.fx('m1'))),
  'rows:0', 'nobody removes someone else''s reaction');
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'delete from public.message_reactions where message_id = %L and emoji = %L', pg_temp.fx('m1'), '👍')),
  'rows:1', 'a person removes their own reaction');

-- ── Replies ─────────────────────────────────────────────────────────────────
select is(pg_temp.post('lee', 'gc', 'm2', 'm1'), 'rows:1', 'a reply points at a message in its own conversation');
select is(pg_temp.post('lee', 'gc', null, 'd1'), '23503', 'a reply can''t point at a message in another conversation');

-- ── Mentions ────────────────────────────────────────────────────────────────
create function pg_temp.mention(_who text, _message text, _conversation text, _person text) returns text
  language sql as $$
  select pg_temp.attempt(pg_temp.fx(_who), format(
    'insert into public.message_mentions (message_id, conversation_id, profile_id) values (%L, %L, %L)',
    pg_temp.fx(_message), pg_temp.fx(_conversation), pg_temp.fx(_person)));
$$;

select is(pg_temp.mention('mem', 'm1', 'gc', 'lee'), 'rows:1', 'an author mentions someone in the conversation');
select is(pg_temp.mention('mem', 'm1', 'gc', 'out'), 'MS004', 'a mention can''t name someone outside the conversation');
select is(pg_temp.mention('mem', 'm1', 'gc', 'gil'), 'MS004', 'or someone who left the group');
select is(pg_temp.mention('mem', 'm1', 'gc', 'bob'), 'MS004', 'or another church''s member');
select is(pg_temp.mention('lee', 'm1', 'gc', 'tom'), '42501', 'only the author adds mentions to a message');
select is(pg_temp.reads('out', 'message_mentions', 'gc'), '0', 'someone outside sees no mention');

-- ── Editing, reporting and deleting ─────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('mem'), format('select public.message_edit(%L, %L)', pg_temp.fx('m1'), ' edited ')),
  'rows:1', 'an author edits their own message');
select is((select body || '/' || (edited_at is not null) from public.messages where id = pg_temp.fx('m1')),
  'edited/true', 'the edit is stored trimmed and stamped');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.message_edit(%L, %L)', pg_temp.fx('m1'), 'not mine')),
  'MS006', 'nobody edits someone else''s message');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.message_edit(%L, %L)', pg_temp.fx('m1'), '  ')),
  'MS005', 'an edit can''t leave a message with no text and no photo');

insert into fx select 'r1', pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'unkind'))::uuid;
insert into fx select 'r2', pg_temp.ask(pg_temp.fx('lee'), format('select public.message_report(%L, null)', pg_temp.fx('d1')))::uuid;
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.message_report(%L, %L)', pg_temp.fx('m1'), 'again')),
  pg_temp.fx('r1')::text, 'reporting the same message twice returns the first report');
select is(pg_temp.ask(pg_temp.fx('mem'), format('select public.message_report(%L, null)', pg_temp.fx('m1'))),
  'MS005', 'nobody reports their own message');
select is(pg_temp.ask(pg_temp.fx('out'), format('select public.message_report(%L, null)', pg_temp.fx('m1'))),
  'MS006', 'nobody reports a message they can''t read');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.message_report(%L, null)', pg_temp.fx('m1'))),
  'MS006', 'another church''s member can''t report it');
select is(pg_temp.attempt(pg_temp.fx('tom'), format(
  'insert into public.reported_messages (message_id, conversation_id, reporter_id) values (%L, %L, %L)',
  pg_temp.fx('m2'), pg_temp.fx('gc'), pg_temp.fx('tom'))),
  '42501', 'a report is never written straight to the table');

select is(pg_temp.ask(pg_temp.fx('tom'), 'select count(*) from public.reported_messages'), '1', 'a reporter sees their own report');
select is(pg_temp.ask(pg_temp.fx('mem'), 'select count(*) from public.reported_messages'), '0', 'the reported author, a plain member, sees none');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.reported_messages'), '2', 'a church admin sees every report');
select is(pg_temp.ask(pg_temp.fx('lee'), format(
  'select count(*) from public.reported_messages where id = %L', pg_temp.fx('r1'))),
  '1', 'the group''s leader sees a report on a group chat message');
select is(pg_temp.ask(pg_temp.fx('out'), 'select count(*) from public.reported_messages'),
  '0', 'another group''s leader sees no report');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select count(*) from public.reported_messages'),
  '0', 'another church''s member sees no report');

select is(pg_temp.ask(pg_temp.fx('ann'), format(
  'select count(*) || ''/'' || count(*) filter (where reported) from public.reported_message_context(%L)', pg_temp.fx('r2'))),
  '2/1', 'a church admin reads a reported direct message with the messages around it');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select count(*) from public.reported_message_context(%L)', pg_temp.fx('r2'))),
  'MS006', 'someone who can''t review reports gets no context');
select is(pg_temp.ask(pg_temp.fx('tom'), format('select public.report_dismiss(%L)', pg_temp.fx('r1'))),
  'MS006', 'or dismiss one');
select is(pg_temp.attempt(pg_temp.fx('ann'), format('select public.report_dismiss(%L)', pg_temp.fx('r2'))),
  'rows:1', 'a church admin dismisses a report');
select is((select resolution from public.reported_messages where id = pg_temp.fx('r2')), 'dismissed', 'which closes it as dismissed');

select is(pg_temp.ask(pg_temp.fx('out'), format('select public.message_delete(%L)', pg_temp.fx('m2'))),
  'MS006', 'someone outside the group is told there is no such message, as for an id that names none');
select is(pg_temp.ask(pg_temp.fx('bob'), format('select public.message_delete(%L)', pg_temp.fx('m2'))),
  'MS006', 'another church''s member can''t find it');
select is(pg_temp.ask(pg_temp.fx('ann'), format('select public.message_delete(%L)', pg_temp.fx('m2'))),
  'MS006', 'nor is a church admin outside the chat, for a message nobody reported');
select is(pg_temp.attempt(pg_temp.fx('ann'), format('select public.message_delete(%L)', pg_temp.fx('m1'))),
  'rows:1', 'a church admin deletes a reported message');
select is(
  (select body || '/' || deleted_as || '/' || (deleted_by = pg_temp.fx('ann')) from public.messages where id = pg_temp.fx('m1')),
  '/church_admin/true', 'the row stays, emptied, and says who deleted it as what');
select is(
  (select count(*)::int from public.message_reactions where message_id = pg_temp.fx('m1'))
  + (select count(*)::int from public.message_mentions where message_id = pg_temp.fx('m1')),
  0, 'its reactions and mentions go with it');
select is((select resolution from public.reported_messages where id = pg_temp.fx('r1')), 'deleted', 'and its open report closes as deleted');
select is(pg_temp.react('lee', 'lee', 'm1', 'gc', '👍'), 'MS006', 'nobody reacts to a deleted message');
select is(pg_temp.mention('mem', 'm1', 'gc', 'lee'), 'MS006', 'or mentions someone in one');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.message_report(%L, null)', pg_temp.fx('m1'))),
  'MS006', 'or reports one');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.message_delete(%L)', pg_temp.fx('c1'))),
  'MS003', 'in a chat only the author deletes a message');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.message_delete(%L)', pg_temp.fx('m2'))),
  'MS003', 'a team lead is no leader of the group''s chat');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.message_delete(%L)', pg_temp.fx('m2'))),
  'rows:1', 'an author deletes their own message');
select is(pg_temp.post('mem', 'tc', 't2'), 'rows:1', 'a team member posts');
select is(pg_temp.attempt(pg_temp.fx('tom'), format('select public.message_delete(%L)', pg_temp.fx('t2'))),
  'rows:1', 'a team lead deletes a message in the team''s chat');
select is(pg_temp.post('mem', 'gc', 'm4'), 'rows:1', 'a group member posts');
select is(pg_temp.attempt(pg_temp.fx('lee'), format('select public.message_delete(%L)', pg_temp.fx('m4'))),
  'rows:1', 'a leader of the group deletes a message in its chat');
select is((select deleted_as from public.messages where id = pg_temp.fx('m4')), 'leader', 'recorded as deleted by a leader');

-- ── Rate limit ──────────────────────────────────────────────────────────────
do $$
begin
  for i in 1..30 loop
    insert into public.messages (org_id, conversation_id, author_id, body)
    values (pg_temp.fx('org'), pg_temp.fx('gc'), pg_temp.fx('ray'), 'burst ' || i);
  end loop;
end $$;
select is(pg_temp.post('ray', 'gc', null), 'MS002', 'a person''s 31st message inside a minute is refused');
select is(pg_temp.post('mem', 'gc', 'm3'), 'rows:1', 'another person is unaffected');
select is(pg_temp.attempt(pg_temp.fx('tia'), format(
  'insert into public.messages (conversation_id, author_id, body) select %L, %L, ''batch '' || n from generate_series(1, 31) n',
  pg_temp.fx('chat'), pg_temp.fx('tia'))),
  'MS002', 'one insert of 31 messages is refused as a whole');

select * from finish();
rollback;
