-- Messages deletion suite: what delete_person() does with a person's messages.
-- The messages stay, with no author; their photos' rows go and the keys come
-- back for the caller to remove the files; their mentions, reactions,
-- conversation rows and blocks go; a report they filed stays with no reporter;
-- and another church's rows are untouched.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_deletion_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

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

create function pg_temp.key(_org text, _conversation text, _file text) returns text language sql stable as $$
  select pg_temp.fx(_org) || '/messages/' || pg_temp.fx(_conversation) || '/' || _file;
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; gone, the person deleted, and mem are members).
-- gone and mem have a direct message, and are in a chat with lee.
-- Church B: bob and bea, in group BG, with a message, a photo and a reaction.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
  values (_org, 'Messages Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('bg', _bg);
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
  ('other_org', 'bg', 'bob', 'leader'), ('other_org', 'bg', 'bea', 'member')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');
insert into fx select 'dm', pg_temp.ask(pg_temp.fx('gone'),
  format('select public.conversation_start_direct(%L)', pg_temp.fx('mem')))::uuid;
insert into fx select 'chat', pg_temp.ask(pg_temp.fx('gone'), format(
  'select public.conversation_start_chat(%L, array[%L, %L]::uuid[])', 'Three', pg_temp.fx('mem'), pg_temp.fx('lee')))::uuid;

-- gone's messages, one with a photo; mem's message, which gone reacted to,
-- was mentioned in, and reported; and a photo gone uploaded but never sent.
select is(
  pg_temp.post('gone', 'gc', 'g1') || pg_temp.post('gone', 'dm', 'g2') || pg_temp.post('gone', 'chat', 'g3')
  || pg_temp.post('mem', 'gc', 'm1', 'g1') || pg_temp.post('mem', 'gc', 'm2'),
  'rows:1rows:1rows:1rows:1rows:1', 'the fixture''s messages are posted');

-- The helpers leave the last person's claims set; these rows are written as nobody.
select set_config('request.jwt.claims', '', true);
insert into storage.objects (bucket_id, name, owner, owner_id) values
  ('message-photos', pg_temp.key('org', 'gc', 'sent.jpg'), pg_temp.fx('gone'), pg_temp.fx('gone')),
  ('message-photos', pg_temp.key('org', 'gc', 'unsent.jpg'), pg_temp.fx('gone'), pg_temp.fx('gone')),
  ('message-photos', pg_temp.key('org', 'gc', 'mem.jpg'), pg_temp.fx('mem'), pg_temp.fx('mem')),
  ('message-photos', pg_temp.key('other_org', 'bgc', 'bob.jpg'), pg_temp.fx('bob'), pg_temp.fx('bob'));
insert into public.message_attachments (org_id, message_id, conversation_id, storage_key) values
  (pg_temp.fx('org'), pg_temp.fx('g1'), pg_temp.fx('gc'), pg_temp.key('org', 'gc', 'sent.jpg')),
  (pg_temp.fx('org'), pg_temp.fx('m2'), pg_temp.fx('gc'), pg_temp.key('org', 'gc', 'mem.jpg'));
insert into public.message_reactions (org_id, message_id, conversation_id, profile_id, emoji) values
  (pg_temp.fx('org'), pg_temp.fx('m1'), pg_temp.fx('gc'), pg_temp.fx('gone'), '👍'),
  (pg_temp.fx('org'), pg_temp.fx('g1'), pg_temp.fx('gc'), pg_temp.fx('mem'), '🎉');
insert into public.message_mentions (org_id, message_id, conversation_id, profile_id) values
  (pg_temp.fx('org'), pg_temp.fx('m1'), pg_temp.fx('gc'), pg_temp.fx('gone')),
  (pg_temp.fx('org'), pg_temp.fx('g1'), pg_temp.fx('gc'), pg_temp.fx('mem'));
insert into public.conversation_members (org_id, conversation_id, profile_id, last_read_at)
values (pg_temp.fx('org'), pg_temp.fx('gc'), pg_temp.fx('gone'), now());
insert into public.blocked_people (org_id, blocker_id, blocked_id) values
  (pg_temp.fx('org'), pg_temp.fx('gone'), pg_temp.fx('lee')),
  (pg_temp.fx('org'), pg_temp.fx('lee'), pg_temp.fx('gone')),
  (pg_temp.fx('org'), pg_temp.fx('mem'), pg_temp.fx('lee'));
insert into fx select 'report', pg_temp.ask(pg_temp.fx('gone'),
  format('select public.message_report(%L, %L)', pg_temp.fx('m2'), 'unkind'))::uuid;

-- Church B's rows, which must come through unchanged.
select is(pg_temp.post('bob', 'bgc', 'b1'), 'rows:1', 'another church has a message of its own');
select set_config('request.jwt.claims', '', true);
insert into public.message_attachments (org_id, message_id, conversation_id, storage_key)
values (pg_temp.fx('other_org'), pg_temp.fx('b1'), pg_temp.fx('bgc'), pg_temp.key('other_org', 'bgc', 'bob.jpg'));
insert into public.message_reactions (org_id, message_id, conversation_id, profile_id, emoji)
values (pg_temp.fx('other_org'), pg_temp.fx('b1'), pg_temp.fx('bgc'), pg_temp.fx('bea'), '👍');

create temp table before_other on commit drop as
select
  (select count(*) from public.messages where org_id = pg_temp.fx('other_org')) as messages,
  (select count(*) from public.message_attachments where org_id = pg_temp.fx('other_org')) as attachments,
  (select count(*) from public.message_reactions where org_id = pg_temp.fx('other_org')) as reactions,
  (select count(*) from public.conversation_members where org_id = pg_temp.fx('other_org')) as members;

-- ── The call ────────────────────────────────────────────────────────────────
create temp table result (body jsonb) on commit drop;
grant insert on result to service_role;
grant select on fx to service_role;

select throws_ok(
  format('select public.delete_person(%L, %L)', pg_temp.fx('gone'), pg_temp.fx('other_org')),
  'AD001', null, 'a person can''t be deleted through another church');

set local role service_role;
insert into result select public.delete_person(pg_temp.fx('gone'), pg_temp.fx('org'));
set local role none;

select is((select count(*)::int from public.profiles where id = pg_temp.fx('gone')), 0, 'the person is deleted');

-- ── Their messages stay, with no author ─────────────────────────────────────
select is(
  (select array_agg(author_id is null order by id) from public.messages
    where id in (pg_temp.fx('g1'), pg_temp.fx('g2'), pg_temp.fx('g3'))),
  array[true, true, true], 'their three messages are kept, each with no author');
select is(
  (select array_agg(body order by body) from public.messages
    where id in (pg_temp.fx('g1'), pg_temp.fx('g2'), pg_temp.fx('g3'))),
  array['hello from gone', 'hello from gone', 'hello from gone'], 'with their text as it was');
select is((select reply_to_id from public.messages where id = pg_temp.fx('m1')), pg_temp.fx('g1'),
  'a reply to one of them still points at it');
select is((select author_id from public.messages where id = pg_temp.fx('m1')), pg_temp.fx('mem'),
  'other people''s messages keep their author');
select is(pg_temp.reads('mem', 'messages', 'dm'), '1',
  'the other person still reads their direct message');

-- ── Their photos ────────────────────────────────────────────────────────────
select is(
  (select array_agg(k order by k) from result, jsonb_array_elements_text(body -> 'message_photo_keys') k),
  array[pg_temp.key('org', 'gc', 'sent.jpg'), pg_temp.key('org', 'gc', 'unsent.jpg')],
  'message_photo_keys lists exactly their photos: the one a message carried and the one never sent');
select is((select jsonb_array_length(body -> 'photo_keys') from result), 0,
  'and none of them is mixed into photo_keys, which are in another bucket');
select is((select count(*)::int from public.message_attachments where message_id = pg_temp.fx('g1')), 0,
  'the row for their photo is gone');
select is((select count(*)::int from public.message_attachments where message_id = pg_temp.fx('m2')), 1,
  'another person''s photo row stays');
select is(
  (select array_agg(object_key order by object_key) from public.storage_cleanup_pending
    where org_id = pg_temp.fx('org') and bucket = 'message-photos'),
  array[pg_temp.key('org', 'gc', 'sent.jpg'), pg_temp.key('org', 'gc', 'unsent.jpg')],
  'their photo keys wait in storage_cleanup_pending, under their church, until the files are removed');
select is((select count(*)::int from public.storage_cleanup_pending where org_id = pg_temp.fx('other_org')), 0,
  'another church gets no pending keys');

-- ── Everything else of theirs ───────────────────────────────────────────────
select is((select count(*)::int from public.message_reactions where profile_id = pg_temp.fx('gone')), 0,
  'their reactions are gone');
select is((select count(*)::int from public.message_reactions where message_id = pg_temp.fx('g1')), 1,
  'a reaction someone else left on their message stays');
select is((select count(*)::int from public.message_mentions where profile_id = pg_temp.fx('gone')), 0,
  'mentions of them are gone');
select is((select count(*)::int from public.message_mentions where message_id = pg_temp.fx('g1')), 1,
  'a mention their message made of someone else stays');
select is((select count(*)::int from public.conversation_members where profile_id = pg_temp.fx('gone')), 0,
  'their conversation rows, with their read points, are gone');
select is(
  (select count(*)::int from public.conversation_members
    where conversation_id in (pg_temp.fx('dm'), pg_temp.fx('chat')) and profile_id in (pg_temp.fx('mem'), pg_temp.fx('lee'))),
  3, 'the other people''s rows in those conversations stay');
select is(
  (select array_agg(blocker_id::text || '>' || blocked_id::text) from public.blocked_people where org_id = pg_temp.fx('org')),
  array[pg_temp.fx('mem')::text || '>' || pg_temp.fx('lee')::text],
  'blocks they made and blocks of them are gone; a block between two others stays');
select is(
  (select (reporter_id is null)::text || '/' || note from public.reported_messages where id = pg_temp.fx('report')),
  'true/unkind', 'a report they filed stays, with no reporter');
select is((select created_by from public.conversations where id = pg_temp.fx('chat')), null,
  'a chat they started stays, with no starter');

-- ── Another church ──────────────────────────────────────────────────────────
select is(
  (select row(
     (select count(*) from public.messages where org_id = pg_temp.fx('other_org')),
     (select count(*) from public.message_attachments where org_id = pg_temp.fx('other_org')),
     (select count(*) from public.message_reactions where org_id = pg_temp.fx('other_org')),
     (select count(*) from public.conversation_members where org_id = pg_temp.fx('other_org')))::text),
  (select row(messages, attachments, reactions, members)::text from before_other),
  'another church''s messages, photos, reactions and conversation rows are untouched');
select is((select author_id from public.messages where id = pg_temp.fx('b1')), pg_temp.fx('bob'),
  'and its message keeps its author');

select * from finish();
rollback;
