-- Messages storage suite: the policies on storage.objects for the
-- message-photos bucket, which no lint reads, and the rows that point at its
-- files. Only someone in a conversation reads its photos or their rows; no key
-- lands outside <org_id>/messages/<conversation_id>/; a message holds four
-- photos at most; and a deleted message's photo stops being readable.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_storage_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(56);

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

-- An upload as the person: what the Storage service inserts for them.
create function pg_temp.upload(_who text, _bucket text, _key text) returns text language sql as $$
  select pg_temp.attempt(pg_temp.fx(_who), format(
    'insert into storage.objects (bucket_id, name, owner, owner_id) values (%L, %L, %L, %L)',
    _bucket, _key, pg_temp.fx(_who), pg_temp.fx(_who)));
$$;

create function pg_temp.sees_file(_who text, _key text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select count(*) from storage.objects where bucket_id = %L and name = %L', 'message-photos', _key));
$$;

create function pg_temp.attach(_who text, _message text, _conversation text, _key text) returns text language sql as $$
  select pg_temp.attempt(pg_temp.fx(_who), format(
    'insert into public.message_attachments (message_id, conversation_id, storage_key, width, height) values (%L, %L, %L, 800, 600)',
    pg_temp.fx(_message), pg_temp.fx(_conversation), _key));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem and gil are members) and group H (out).
-- ann is a church admin in no group. Church B: bob, in group BG.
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
select k, pg_temp.new_person(pg_temp.fx(o), k || '@storage.test', r)
from (values
  ('ann', 'org', 'admin'), ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('gil', 'org', 'member'),
  ('out', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'gil', 'member'),
  ('org', 'h', 'out', 'leader'), ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

select is(pg_temp.post('mem', 'gc', 'm1'), 'rows:1', 'a group member posts a message');
select is(pg_temp.post('lee', 'gc', 'm2'), 'rows:1', 'and so does another');

-- ── The bucket ──────────────────────────────────────────────────────────────
select is(
  (select public::text || '/' || file_size_limit || '/' || array_to_string(allowed_mime_types, ',')
     from storage.buckets where id = 'message-photos'),
  'false/2097152/image/jpeg,image/png,image/webp',
  'message-photos is private, capped at 2 MB, and takes images only');

-- ── Where a key can land ────────────────────────────────────────────────────
-- A database that has been used already holds photos; only this run's count.
create temp table objects_before on commit drop as
  select id from storage.objects where bucket_id = 'message-photos';
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'a.jpg')), 'rows:1',
  'a person in the conversation uploads to <org_id>/messages/<conversation_id>/');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('mem') || '/a.jpg'),
  '42501', 'no key lands under another kind');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.fx('org') || '/messages/a.jpg'),
  '42501', 'no key lands straight under messages/');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'deeper/a.jpg')),
  '42501', 'no key lands in a folder below the conversation''s');
select is(pg_temp.upload('mem', 'message-photos', 'a.jpg'), '42501', 'no bare key lands');
select is(pg_temp.upload('mem', 'message-photos', 'messages/' || pg_temp.fx('gc') || '/a.jpg'),
  '42501', 'no key lands without the church''s prefix');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('other_org', 'bgc', 'a.jpg')),
  '42501', 'no key lands under another church');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('other_org', 'gc', 'a.jpg')),
  '42501', 'not even one naming a conversation the person is in');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'hc', 'a.jpg')),
  '42501', 'no key lands in a conversation the person isn''t in');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.fx('org') || '/messages/not-a-uuid/a.jpg'),
  '42501', 'a folder that names no conversation takes nothing and raises nothing else');
select is(pg_temp.upload('mem', 'avatars', pg_temp.key('org', 'gc', 'a.jpg')),
  '42501', 'a message key can''t be put in the avatars bucket, where the whole church could read it');
select is(pg_temp.upload('out', 'message-photos', pg_temp.key('org', 'gc', 'b.jpg')),
  '42501', 'someone outside the conversation can''t upload to it');
select is(pg_temp.upload('bob', 'message-photos', pg_temp.key('org', 'gc', 'b.jpg')),
  '42501', 'another church''s member can''t upload to it');
select is(
  (select count(*)::int from storage.objects
    where bucket_id = 'message-photos'
      and id not in (select id from objects_before)
      and name not like pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/%'),
  0, 'after every attempt, no object in the bucket sits outside the conversation''s folder');

-- ── Rows that point at files ────────────────────────────────────────────────
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'a.jpg')), 'rows:1',
  'an author adds their uploaded photo to their message');
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'missing.jpg')), 'MS005',
  'a row can''t name a key with no stored object');
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'hc', 'a.jpg')), 'MS005',
  'a row can''t name a key in another conversation''s folder');
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('other_org', 'gc', 'a.jpg')), 'MS005',
  'or under another church');
select is(pg_temp.upload('lee', 'message-photos', pg_temp.key('org', 'gc', 'lee.jpg')), 'rows:1',
  'another member uploads a photo of their own');
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'lee.jpg')), 'MS005',
  'nobody adds a photo someone else uploaded');
select is(pg_temp.attach('lee', 'm1', 'gc', pg_temp.key('org', 'gc', 'lee.jpg')), '42501',
  'only the author adds photos to a message, even a photo of the other person''s own');

select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'b.jpg')), 'rows:1', 'a second upload');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'c.jpg')), 'rows:1', 'a third');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'd.jpg')), 'rows:1', 'a fourth');
select is(pg_temp.upload('mem', 'message-photos', pg_temp.key('org', 'gc', 'e.jpg')), 'rows:1', 'a fifth');
select is(
  pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'b.jpg'))
  || pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'c.jpg'))
  || pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'd.jpg')),
  'rows:1rows:1rows:1', 'a message takes four photos');
select is(pg_temp.attach('mem', 'm1', 'gc', pg_temp.key('org', 'gc', 'e.jpg')), 'MS007', 'and refuses a fifth');

-- ── Who reads a photo ───────────────────────────────────────────────────────
select is(pg_temp.sees_file('lee', pg_temp.key('org', 'gc', 'a.jpg')), '1',
  'someone in the conversation reads a photo a message carries');
select is(pg_temp.sees_file('lee', pg_temp.key('org', 'gc', 'e.jpg')), '0',
  'but not an upload no message carries');
select is(pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'e.jpg')), '1', 'which its uploader still reads');
select is(pg_temp.sees_file('out', pg_temp.key('org', 'gc', 'a.jpg')), '0',
  'someone outside the conversation can''t read its photo file');
select is(pg_temp.sees_file('ann', pg_temp.key('org', 'gc', 'a.jpg')), '0', 'nor can a church admin outside it');
select is(pg_temp.sees_file('bob', pg_temp.key('org', 'gc', 'a.jpg')), '0', 'nor another church''s member');
select is(pg_temp.reads('lee', 'message_attachments', 'gc'), '4', 'someone in the conversation reads its photo rows');
select is(pg_temp.reads('out', 'message_attachments', 'gc'), '0', 'someone outside the conversation reads none');
select is(pg_temp.reads('bob', 'message_attachments', 'gc'), '0', 'nor does another church''s member');

select is(pg_temp.sees_file('gil', pg_temp.key('org', 'gc', 'a.jpg')), '1', 'before leaving the group, a member reads the photo');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('gil');
select is(pg_temp.sees_file('gil', pg_temp.key('org', 'gc', 'a.jpg')), '0', 'having left the group, they can''t');

-- ── Removing a file ─────────────────────────────────────────────────────────
-- The Storage service sets this when it deletes; a bare SQL delete is refused without it.
select set_config('storage.allow_delete_query', 'true', true);
select is(pg_temp.attempt(pg_temp.fx('lee'), format(
  'delete from storage.objects where bucket_id = %L and name = %L', 'message-photos', pg_temp.key('org', 'gc', 'e.jpg'))),
  'rows:0', 'nobody removes a file someone else uploaded');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'delete from storage.objects where bucket_id = %L and name = %L', 'message-photos', pg_temp.key('org', 'gc', 'e.jpg'))),
  'rows:1', 'the uploader removes their own file');
select is(pg_temp.attempt(pg_temp.fx('mem'), format(
  'delete from storage.objects where bucket_id = %L and name = %L', 'message-photos', pg_temp.key('org', 'gc', 'a.jpg'))),
  'rows:0', 'but not one a message still carries');

-- ── A deleted message's photos ──────────────────────────────────────────────
select is(
  pg_temp.ask(pg_temp.fx('lee'), format('select array_length(public.message_delete(%L), 1)', pg_temp.fx('m1'))),
  '4', 'a leader deleting the message gets its four keys back, to remove the files');
select is(pg_temp.sees_file('lee', pg_temp.key('org', 'gc', 'a.jpg')), '0',
  'and the photo is unreadable to the conversation at once, before the file is removed');

-- ── Keys waiting to be removed ──────────────────────────────────────────────
create function pg_temp.pending() returns int language sql as $$
  select count(*)::int from public.storage_cleanup_pending
  where org_id = pg_temp.fx('org') and bucket = 'message-photos'
    and object_key like pg_temp.fx('org')::text || '/messages/' || pg_temp.fx('gc')::text || '/%';
$$;
select is(pg_temp.pending(), 4, 'the deleted message''s four keys wait in storage_cleanup_pending');
select is(
  pg_temp.ask(pg_temp.fx('lee'), format('select array_length(public.message_delete(%L), 1)', pg_temp.fx('m1'))),
  null, 'deleting it again returns no keys');
select is(pg_temp.pending(), 4, 'and the keys still wait, so the files can still be removed');
select is(pg_temp.ask(pg_temp.fx('lee'), 'select count(*) from public.storage_cleanup_pending'),
  '42501', 'a member can''t read the keys waiting to be removed');
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*) from public.storage_cleanup_pending'),
  '42501', 'nor can a church admin');
select is(pg_temp.ask(pg_temp.fx('lee'), format('select public.storage_cleanup_pending_settle(%L)', pg_temp.fx('org'))),
  '42501', 'a member can''t settle them');

grant select on fx to service_role;
set local role service_role;
select is(public.storage_cleanup_pending_settle(pg_temp.fx('org')), 0,
  'settling leaves every key whose file is still stored');
set local role none;
delete from storage.objects where bucket_id = 'message-photos' and name = pg_temp.key('org', 'gc', 'a.jpg');
set local role service_role;
select is(public.storage_cleanup_pending_settle(pg_temp.fx('other_org')), 0,
  'settling another church touches none of this church''s keys');
select is(public.storage_cleanup_pending_settle(pg_temp.fx('org')), 1,
  'settling clears the key whose file is already gone');
set local role none;
select is(pg_temp.pending(), 3, 'and only that one');

select * from finish();
rollback;
