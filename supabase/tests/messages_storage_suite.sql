-- Messages storage suite: the policies on storage.objects for the
-- message-photos bucket, which no lint reads, and the list of files waiting to
-- be removed. Only someone in a conversation reads its files, only someone who
-- can post in it uploads, only the uploader removes one, nobody changes one,
-- and no key lands outside <org_id>/messages/<conversation_id>/.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_storage_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(97);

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

create function pg_temp.key(_org text, _conversation text, _file text) returns text language sql stable as $$
  select pg_temp.fx(_org) || '/messages/' || pg_temp.fx(_conversation) || '/' || _file;
$$;

-- An upload as the person: what the Storage service inserts for them.
create function pg_temp.upload(_who text, _key text, _bucket text default 'message-photos') returns text language sql as $$
  select pg_temp.attempt(_who, format(
    'insert into storage.objects (bucket_id, name, owner, owner_id) values (%L, %L, %L, %L)',
    _bucket, _key, pg_temp.fx(_who), pg_temp.fx(_who)));
$$;

create function pg_temp.sees_file(_who text, _key text, _bucket text default 'message-photos') returns text language sql as $$
  select pg_temp.ask(_who, format(
    'select count(*) from storage.objects where bucket_id = %L and name = %L', _bucket, _key));
$$;

create function pg_temp.removes(_who text, _key text, _bucket text default 'message-photos') returns text language sql as $$
  select pg_temp.attempt(_who, format(
    'delete from storage.objects where bucket_id = %L and name = %L', _bucket, _key));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, gil, tim and pending pen are members) and
-- group H (out). ann is a church admin in no group. Church B: bob, in group BG.
-- mem and lee have a direct message, and so do mem and gil.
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

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');
insert into fx select 'dm', pg_temp.ask('mem',
  format('select public.conversation_start_direct(%L)', pg_temp.fx('lee')))::uuid;
insert into fx select 'dmb', pg_temp.ask('mem',
  format('select public.conversation_start_direct(%L)', pg_temp.fx('gil')))::uuid;
insert into fx values ('nowhere', gen_random_uuid());

-- ── The bucket ──────────────────────────────────────────────────────────────
select is(
  (select public::text || '/' || file_size_limit || '/' || array_to_string(allowed_mime_types, ',')
     from storage.buckets where id = 'message-photos'),
  'false/3145728/application/octet-stream',
  'message-photos is private, capped at 3145728 bytes, and takes only application/octet-stream');
select is(
  (select array_agg(cmd || ' ' || roles::text order by cmd) from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%message-photos%'),
  array['DELETE {authenticated}', 'INSERT {authenticated}', 'SELECT {authenticated}'],
  'three policies name the bucket: a read, an upload and a delete, for signed-in people only, and no update');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and permissive = 'PERMISSIVE'
      and (coalesce(qual, '') || coalesce(with_check, '')) not like '%bucket_id = %'),
  0, 'every permissive policy on storage.objects names its bucket, so none of another bucket''s reaches these files');

-- ── A group chat's files ────────────────────────────────────────────────────
-- A database that has been used already holds files; only this run's count.
create temp table objects_before on commit drop as
  select id from storage.objects where bucket_id = 'message-photos';

select is(pg_temp.upload('mem', pg_temp.key('org', 'gc', 'a.bin')), 'rows:1',
  'a group member uploads to <org_id>/messages/<conversation_id>/ of the group''s chat');
select is(pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'a.bin')), '1', 'and reads the file');
select is(pg_temp.sees_file('lee', pg_temp.key('org', 'gc', 'a.bin')), '1', 'as does another member of the group');
select is(pg_temp.sees_file('out', pg_temp.key('org', 'gc', 'a.bin')), '0', 'someone outside the group reads nothing');
select is(pg_temp.sees_file('ann', pg_temp.key('org', 'gc', 'a.bin')), '0', 'nor does a church admin who isn''t in it');
select is(pg_temp.sees_file('pen', pg_temp.key('org', 'gc', 'a.bin')), '0', 'nor a pending person in the group');
select is(pg_temp.sees_file('bob', pg_temp.key('org', 'gc', 'a.bin')), '0', 'nor another church''s member');
select is(pg_temp.sees_file('anon', pg_temp.key('org', 'gc', 'a.bin')), '0', 'nor someone not signed in');
select is(
  pg_temp.ask('out', 'select count(*) from storage.objects where bucket_id = ''message-photos''')
  || pg_temp.ask('ann', 'select count(*) from storage.objects where bucket_id = ''message-photos''')
  || pg_temp.ask('bob', 'select count(*) from storage.objects where bucket_id = ''message-photos''')
  || pg_temp.ask('anon', 'select count(*) from storage.objects where bucket_id = ''message-photos'''),
  '0000', 'a read of the whole bucket returns none of them a row');

select is(pg_temp.upload('out', pg_temp.key('org', 'gc', 'x.bin')), '42501', 'someone outside the group can''t upload to its chat');
select is(pg_temp.upload('ann', pg_temp.key('org', 'gc', 'x.bin')), '42501', 'nor can a church admin who isn''t in it');
select is(pg_temp.upload('pen', pg_temp.key('org', 'gc', 'x.bin')), '42501', 'nor a pending person in the group');
select is(pg_temp.upload('bob', pg_temp.key('org', 'gc', 'x.bin')), '42501', 'nor another church''s member');
select is(pg_temp.upload('bob', pg_temp.key('other_org', 'gc', 'x.bin')), '42501',
  'not even under their own church''s prefix');
select is(pg_temp.upload('anon', pg_temp.key('org', 'gc', 'x.bin')), '42501', 'nor someone not signed in');

-- ── Where a key can land ────────────────────────────────────────────────────
-- Every attempt is by a member who can post in the group chat.
select is(pg_temp.upload('mem', pg_temp.key('other_org', 'gc', 'k.bin')), '42501',
  'no key lands under another church, even one naming a conversation the person is in');
select is(pg_temp.upload('mem', pg_temp.key('other_org', 'bgc', 'k.bin')), '42501',
  'or naming one of that church''s own conversations');
select is(pg_temp.upload('mem', 'messages/' || pg_temp.fx('gc') || '/k.bin'), '42501',
  'no key lands without the church''s prefix');
select is(pg_temp.upload('mem', pg_temp.fx('gc') || '/k.bin'), '42501', 'or under the conversation alone');
select is(pg_temp.upload('mem', 'k.bin'), '42501', 'no bare key lands');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('gc') || '/k.bin'), '42501',
  'no key lands under another kind');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/Messages/' || pg_temp.fx('gc') || '/k.bin'), '42501',
  'or under messages spelled another way');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/messages/not-a-uuid/k.bin'), '42501',
  'a folder that names no conversation takes nothing and raises nothing else');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/messages/' || upper(pg_temp.fx('gc')::text) || '/k.bin'), '42501',
  'nor does the conversation''s id in upper case');
select is(pg_temp.upload('mem', pg_temp.key('org', 'nowhere', 'k.bin')), '42501',
  'nor an id that is no conversation');
select is(pg_temp.upload('mem', pg_temp.key('org', 'hc', 'k.bin')), '42501',
  'no key lands in a conversation the person isn''t in');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/messages/k.bin'), '42501',
  'no key lands straight under messages/');
select is(pg_temp.upload('mem', pg_temp.key('org', 'gc', 'deeper/k.bin')), '42501',
  'no key lands in a folder below the conversation''s');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/messages/extra/' || pg_temp.fx('gc') || '/k.bin'), '42501',
  'or with a folder between messages/ and the conversation');
select is(pg_temp.upload('mem', pg_temp.fx('org') || '/' || pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/k.bin'),
  '42501', 'or with the church''s prefix twice');
select is(
  (select count(*)::int from storage.objects
    where bucket_id = 'message-photos'
      and id not in (select id from objects_before)
      and name not like pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/%'),
  0, 'after every attempt, no new object in the bucket sits outside the conversation''s folder');

-- Files the service role could put at a wrong depth are still unreadable.
insert into storage.objects (bucket_id, name, owner_id)
values ('message-photos', pg_temp.key('org', 'gc', 'deeper/placed.bin'), pg_temp.fx('mem')::text),
       ('message-photos', pg_temp.fx('org') || '/messages/placed.bin', pg_temp.fx('mem')::text),
       ('message-photos', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('gc') || '/placed.bin', pg_temp.fx('mem')::text);
select is(
  pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'deeper/placed.bin'))
  || pg_temp.sees_file('mem', pg_temp.fx('org') || '/messages/placed.bin')
  || pg_temp.sees_file('mem', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('gc') || '/placed.bin'),
  '000', 'a file at the wrong depth or under another kind is read by nobody, a member of the conversation included');

-- ── A direct message's files ────────────────────────────────────────────────
select is(pg_temp.upload('mem', pg_temp.key('org', 'dm', 'a.bin')), 'rows:1', 'a person uploads to their direct message');
select is(pg_temp.sees_file('lee', pg_temp.key('org', 'dm', 'a.bin')), '1', 'and the other person reads the file');
select is(pg_temp.upload('lee', pg_temp.key('org', 'dm', 'b.bin')), 'rows:1', 'and uploads one too');
select is(pg_temp.sees_file('gil', pg_temp.key('org', 'dm', 'a.bin')), '0', 'a third person reads nothing');
select is(pg_temp.sees_file('ann', pg_temp.key('org', 'dm', 'a.bin')), '0', 'nor does a church admin');
select is(pg_temp.sees_file('bob', pg_temp.key('org', 'dm', 'a.bin')) || pg_temp.sees_file('anon', pg_temp.key('org', 'dm', 'a.bin')),
  '00', 'nor another church''s member, nor someone not signed in');
select is(pg_temp.upload('gil', pg_temp.key('org', 'dm', 'x.bin')), '42501', 'a third person can''t upload to it');
select is(pg_temp.upload('ann', pg_temp.key('org', 'dm', 'x.bin')), '42501', 'nor can a church admin');
select is(pg_temp.upload('mem', pg_temp.key('other_org', 'dm', 'x.bin')), '42501',
  'and its files stay under the church''s prefix too');

-- ── A blocked direct message ────────────────────────────────────────────────
select is(pg_temp.upload('mem', pg_temp.key('org', 'dmb', 'a.bin')), 'rows:1',
  'before a block, a person uploads to their direct message');
select is(pg_temp.upload('gil', pg_temp.key('org', 'dmb', 'b.bin')), 'rows:1', 'and so does the other person');
select is(
  pg_temp.attempt('gil', format('insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)',
    pg_temp.fx('gil'), pg_temp.fx('mem'))),
  'rows:1', 'one of them blocks the other');
select is(pg_temp.upload('mem', pg_temp.key('org', 'dmb', 'c.bin')), '42501', 'the blocked person can''t upload to it any more');
select is(pg_temp.upload('gil', pg_temp.key('org', 'dmb', 'c.bin')), '42501', 'nor can the person who blocked them');
select is(
  pg_temp.sees_file('mem', pg_temp.key('org', 'dmb', 'a.bin')) || pg_temp.sees_file('mem', pg_temp.key('org', 'dmb', 'b.bin'))
  || pg_temp.sees_file('gil', pg_temp.key('org', 'dmb', 'a.bin')) || pg_temp.sees_file('gil', pg_temp.key('org', 'dmb', 'b.bin')),
  '1111', 'both still read the files that are there');
select is(pg_temp.upload('mem', pg_temp.key('org', 'dm', 'c.bin')) || pg_temp.upload('mem', pg_temp.key('org', 'gc', 'b.bin')),
  'rows:1rows:1', 'the block touches no other conversation: both still upload to the ones they share with others');
select is(pg_temp.upload('gil', pg_temp.key('org', 'gc', 'gil.bin')), 'rows:1', 'the group''s chat included, for the one who blocked');

-- ── Access ends with membership and with the switch ─────────────────────────
select is(pg_temp.sees_file('tim', pg_temp.key('org', 'gc', 'a.bin')), '1', 'before leaving the group, a member reads its chat''s file');
select is(pg_temp.upload('tim', pg_temp.key('org', 'gc', 'tim.bin')), 'rows:1', 'and uploads one');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('tim');
select is(pg_temp.sees_file('tim', pg_temp.key('org', 'gc', 'a.bin')), '0', 'having left the group, they read nothing');
select is(pg_temp.sees_file('tim', pg_temp.key('org', 'gc', 'tim.bin')), '0', 'not even the file they uploaded');
select is(pg_temp.upload('tim', pg_temp.key('org', 'gc', 'tim2.bin')), '42501', 'and can''t upload');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(
  pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'a.bin')) || pg_temp.sees_file('lee', pg_temp.key('org', 'dm', 'a.bin')),
  '00', 'Messages off for the church: nobody reads a file');
select is(
  pg_temp.upload('mem', pg_temp.key('org', 'gc', 'off.bin')) || pg_temp.upload('lee', pg_temp.key('org', 'dm', 'off.bin')),
  '4250142501', 'Messages off for the church: nobody uploads');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');
select is(pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'a.bin')), '1', 'back on: the file is readable again');

-- ── Removing and changing a file ────────────────────────────────────────────
-- The Storage service sets this when it deletes; a bare SQL delete is refused without it.
select set_config('storage.allow_delete_query', 'true', true);
select is(pg_temp.removes('lee', pg_temp.key('org', 'gc', 'b.bin')), 'rows:0',
  'another member of the conversation can''t remove a file someone else uploaded');
select is(pg_temp.removes('ann', pg_temp.key('org', 'gc', 'b.bin')), 'rows:0', 'nor can a church admin');
select is(pg_temp.removes('bob', pg_temp.key('org', 'gc', 'b.bin')) || pg_temp.removes('anon', pg_temp.key('org', 'gc', 'b.bin')),
  'rows:0rows:0', 'nor another church''s member, nor someone not signed in');
select is(pg_temp.removes('mem', pg_temp.key('org', 'gc', 'b.bin')), 'rows:1', 'the uploader removes their own file');
-- A delete only reaches rows the read policy shows, so it ends with access.
select is(pg_temp.removes('tim', pg_temp.key('org', 'gc', 'tim.bin')), 'rows:0',
  'someone who left the group can''t remove the file they uploaded to its chat');
select is(pg_temp.removes('mem', pg_temp.key('org', 'gc', 'deeper/placed.bin')), 'rows:0',
  'a file at the wrong depth isn''t removable by the person it names as uploader');

select is(
  pg_temp.attempt('mem', format('update storage.objects set name = %L where bucket_id = %L and name = %L',
    pg_temp.key('org', 'dm', 'moved.bin'), 'message-photos', pg_temp.key('org', 'gc', 'a.bin'))),
  'rows:0', 'the uploader can''t move a file to another conversation');
select is(
  pg_temp.attempt('mem', format('update storage.objects set metadata = ''{"mimetype": "image/jpeg"}'' where bucket_id = %L and name = %L',
    'message-photos', pg_temp.key('org', 'gc', 'a.bin'))),
  'rows:0', 'or change it where it is');
select is(
  pg_temp.attempt('lee', format('update storage.objects set owner_id = %L where bucket_id = %L and name = %L',
    pg_temp.fx('lee'), 'message-photos', pg_temp.key('org', 'gc', 'a.bin'))),
  'rows:0', 'and another member can''t take it over');
select is(
  pg_temp.attempt('mem', format('update storage.objects set bucket_id = %L where bucket_id = %L and name = %L',
    'avatars', 'message-photos', pg_temp.key('org', 'gc', 'a.bin'))),
  'rows:0', 'nobody moves one into the avatars bucket');
select is(
  (select name || ' ' || owner_id from storage.objects
    where bucket_id = 'message-photos' and name = pg_temp.key('org', 'gc', 'a.bin')),
  pg_temp.key('org', 'gc', 'a.bin') || ' ' || pg_temp.fx('mem'), 'the file is where it was, and whose it was');

-- ── The avatars bucket ──────────────────────────────────────────────────────
-- Every member of a church reads every key in avatars, so no message key may
-- get there and no avatars policy may reach message-photos.
select is(pg_temp.upload('mem', pg_temp.key('org', 'gc', 'a.bin'), 'avatars'), '42501',
  'a message key can''t be put in the avatars bucket, where the whole church could read it');
select is(pg_temp.upload('ann', pg_temp.key('org', 'gc', 'a.bin'), 'avatars'), '42501', 'not even by a church admin');
insert into storage.objects (bucket_id, name, owner_id)
values ('avatars', pg_temp.key('org', 'gc', 'placed.bin'), pg_temp.fx('mem')::text),
       ('message-photos', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('out') || '/avatar.bin', pg_temp.fx('out')::text);
select is(pg_temp.removes('mem', pg_temp.key('org', 'gc', 'placed.bin'), 'avatars'), 'rows:0',
  'a message key the service role put in avatars isn''t removable by the person it names as uploader');
select is(
  pg_temp.attempt('mem', format('update storage.objects set name = %L where bucket_id = %L and name = %L',
    pg_temp.key('org', 'gc', 'renamed.bin'), 'avatars', pg_temp.key('org', 'gc', 'placed.bin'))),
  'rows:0', 'or changeable by them');
select is(
  pg_temp.sees_file('out', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('out') || '/avatar.bin'),
  '0', 'a key shaped like a person''s own avatar is unreadable to them in message-photos');
select is(
  pg_temp.removes('out', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('out') || '/avatar.bin')
  || pg_temp.attempt('out', format('update storage.objects set metadata = ''{}'' where bucket_id = %L and name = %L',
       'message-photos', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('out') || '/avatar.bin')),
  'rows:0rows:0', 'and they can''t remove or change it there');
select is(pg_temp.upload('out', pg_temp.fx('org') || '/profiles/' || pg_temp.fx('out') || '/mine.bin'), '42501',
  'nor upload one there');

-- ── Keys waiting to be removed ──────────────────────────────────────────────
insert into public.storage_cleanup_pending (org_id, bucket, object_key)
values (pg_temp.fx('org'), 'message-photos', pg_temp.key('org', 'gc', 'a.bin')),
       (pg_temp.fx('org'), 'message-photos', pg_temp.key('org', 'gc', 'gone.bin')),
       (pg_temp.fx('org'), 'message-photos', pg_temp.key('org', 'dm', 'gone.bin')),
       (pg_temp.fx('other_org'), 'message-photos', pg_temp.key('other_org', 'bgc', 'gone.bin'));

select is(
  pg_temp.ask('mem', 'select count(*) from public.storage_cleanup_pending')
  || pg_temp.ask('ann', 'select count(*) from public.storage_cleanup_pending')
  || pg_temp.ask('anon', 'select count(*) from public.storage_cleanup_pending'),
  '425014250142501', 'no member, church admin or person not signed in can read the keys waiting to be removed');
select is(
  pg_temp.attempt('mem', format('insert into public.storage_cleanup_pending (bucket, object_key) values (%L, %L)',
    'message-photos', pg_temp.key('org', 'gc', 'lee.bin')))
  || pg_temp.attempt('ann', format('insert into public.storage_cleanup_pending (org_id, bucket, object_key) values (%L, %L, %L)',
    pg_temp.fx('org'), 'message-photos', pg_temp.key('org', 'gc', 'lee.bin')))
  || pg_temp.attempt('anon', format('insert into public.storage_cleanup_pending (org_id, bucket, object_key) values (%L, %L, %L)',
    pg_temp.fx('org'), 'message-photos', pg_temp.key('org', 'gc', 'lee.bin'))),
  '425014250142501', 'or add one');
select is(
  pg_temp.attempt('mem', 'delete from public.storage_cleanup_pending')
  || pg_temp.attempt('ann', 'delete from public.storage_cleanup_pending')
  || pg_temp.attempt('ann', 'update public.storage_cleanup_pending set created_at = now()')
  || pg_temp.attempt('anon', 'delete from public.storage_cleanup_pending'),
  '42501425014250142501', 'or drop or change one');
select is(
  pg_temp.ask('mem', format('select public.storage_cleanup_pending_settle(%L)', pg_temp.fx('org')))
  || pg_temp.ask('ann', format('select public.storage_cleanup_pending_settle(%L)', pg_temp.fx('org')))
  || pg_temp.ask('anon', format('select public.storage_cleanup_pending_settle(%L)', pg_temp.fx('org'))),
  '425014250142501', 'or settle them');
select is(
  has_function_privilege('authenticated', 'public.storage_cleanup_pending_settle(uuid)', 'execute')::text
  || '/' || has_function_privilege('anon', 'public.storage_cleanup_pending_settle(uuid)', 'execute')::text
  || '/' || has_function_privilege('service_role', 'public.storage_cleanup_pending_settle(uuid)', 'execute')::text,
  'false/false/true', 'settling is for the service role only');

select throws_ok(
  format('insert into public.storage_cleanup_pending (org_id, bucket, object_key) values (%L, %L, %L)',
    pg_temp.fx('org'), 'message-photos', pg_temp.key('other_org', 'bgc', 'a.bin')),
  '23514', null, 'a key under another church''s prefix can''t wait under this church');
select throws_ok(
  format('insert into public.storage_cleanup_pending (org_id, bucket, object_key) values (%L, %L, %L)',
    pg_temp.fx('org'), 'message-photos', 'messages/' || pg_temp.fx('gc') || '/a.bin'),
  '23514', null, 'nor a key with no church prefix');
select throws_ok(
  format('insert into public.storage_cleanup_pending (org_id, bucket, object_key) values (%L, %L, %L)',
    pg_temp.fx('org'), 'avatars', pg_temp.key('org', 'gc', 'a.bin')),
  '23514', null, 'nor a key in another bucket');

create function pg_temp.pending(_org text) returns int language sql as $$
  select count(*)::int from public.storage_cleanup_pending where org_id = pg_temp.fx(_org);
$$;

grant select on fx to service_role;
set local role service_role;
select is(public.storage_cleanup_pending_settle(pg_temp.fx('org')), 2,
  'settling a church returns how many of its keys had no file left');
select is(
  (select array_agg(object_key) from public.storage_cleanup_pending where org_id = pg_temp.fx('org')),
  array[pg_temp.key('org', 'gc', 'a.bin')], 'the key whose file is still stored waits on');
select is(pg_temp.pending('other_org'), 1, 'and another church''s key is untouched, though its file is gone too');
select is(public.storage_cleanup_pending_settle(pg_temp.fx('org')), 0, 'settling again finds nothing to clear');
select is(public.storage_cleanup_pending_settle(pg_temp.fx('other_org')), 1, 'settling the other church clears its own key');
select is(pg_temp.pending('org'), 1, 'and leaves this church''s');
set local role none;
-- The sweep removes by key, so a row must not outlive the file it was for.
update storage.objects set created_at = clock_timestamp() + interval '1 second'
  where bucket_id = 'message-photos' and name = pg_temp.key('org', 'gc', 'a.bin');
set local role service_role;
select is(public.storage_cleanup_pending_settle(pg_temp.fx('org')), 1,
  'a key whose file was stored again after it was queued is cleared, so the new file is never removed');
set local role none;
select is(
  pg_temp.pending('org') || '/' || (select count(*) from storage.objects
    where bucket_id = 'message-photos' and name = pg_temp.key('org', 'gc', 'a.bin')),
  '0/1', 'its row is gone and the new file is still stored');

-- ── A deleted group's files ─────────────────────────────────────────────────
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');
select isnt(
  (select count(*)::int from storage.objects
    where bucket_id = 'message-photos' and name like pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/%'),
  0, 'the group''s chat holds files');
create temp table group_files on commit drop as
  select name from storage.objects
  where bucket_id = 'message-photos' and name like pg_temp.fx('org') || '/messages/' || pg_temp.fx('gc') || '/%';
delete from public.groups where id = pg_temp.fx('g');
select is(
  (select array_agg(object_key order by object_key) from public.storage_cleanup_pending where org_id = pg_temp.fx('org')),
  (select array_agg(name order by name) from group_files),
  'deleting the group queues every file of its chat for removal, and no file of another conversation');
select is(pg_temp.sees_file('mem', pg_temp.key('org', 'gc', 'a.bin')) || pg_temp.sees_file('lee', pg_temp.key('org', 'gc', 'a.bin')),
  '00', 'and nobody reads them while they wait');

select * from finish();
rollback;
