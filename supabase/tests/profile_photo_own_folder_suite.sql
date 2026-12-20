-- Photo addresses point only into the row's own folder: profiles.avatar_url
-- under <org>/profiles/<id>/, family_units.photo_url under
-- <org>/families/<id>/ and family_members.avatar_url under
-- <org>/family-members/<id>/. Every refusal is proved by its SQLSTATE and by
-- the value it left in place; every writer's own address is proved to save.
--
-- Ann and Ben are members of church A. Hal is the primary of the Hale
-- household, with Nora (a member without an account) and the household member
-- row Kit. Ada is church A's church admin. Zed owns church B.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/profile_photo_own_folder_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

do $$
declare
  org_a uuid;
  org_b uuid;
  ada uuid := gen_random_uuid();
  zed uuid := gen_random_uuid();
  ann uuid := gen_random_uuid();
  ben uuid := gen_random_uuid();
  hal uuid := gen_random_uuid();
  nora uuid := gen_random_uuid();
  g1 uuid;
  hale uuid;
  other_home uuid;
  kit uuid;
  kit_other uuid;
  conn uuid;
begin
  org_a := public.provision_organization('Photo Folder Church', 'ada@photo-folder.example.test');
  org_b := public.provision_organization('Photo Folder Other', 'zed@photo-folder.example.test');
  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Ann', 'ann@photo-folder.example.test', 'approved'),
    (org_a, 'Ben', 'ben@photo-folder.example.test', 'approved'),
    (org_a, 'Hal', 'hal@photo-folder.example.test', 'approved');
  insert into auth.users (id, email) values
    (ada, 'ada@photo-folder.example.test'),
    (zed, 'zed@photo-folder.example.test'),
    (ann, 'ann@photo-folder.example.test'),
    (ben, 'ben@photo-folder.example.test'),
    (hal, 'hal@photo-folder.example.test');
  update public.profiles set role = 'admin' where id in (ada, zed);

  insert into public.groups (org_id, name) values (org_a, 'Photo group') returning id into g1;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, g1, hal, 'leader');
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (nora, org_a, g1, 'Nora', 'Hale', hal);
  insert into auth.users (id, email) values (nora, 'no-login-' || gen_random_uuid() || '@no-login.invalid');

  insert into public.family_units (org_id, family_name) values (org_a, 'Hale') returning id into hale;
  insert into public.family_units (org_id, family_name) values (org_a, 'Other') returning id into other_home;
  update public.profiles set family_id = hale, relationship = 'primary' where id = hal;
  update public.profiles set family_id = hale, relationship = 'child' where id = nora;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_a, hale, 'Kit', 'child') returning id into kit;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_a, other_home, 'Other kid', 'child') returning id into kit_other;

  insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
    values (org_a, 'rock', 'https://rock.example.org', 'k1.kid.iv.sealed', '9012', ada)
    returning connection_id into conn;
  insert into public.records_person_links (org_id, connection_id, profile_id, external_person_id)
    values (org_a, conn, ann, '700');

  perform set_config('pf.org_a', org_a::text, true);
  perform set_config('pf.org_b', org_b::text, true);
  perform set_config('pf.ada', ada::text, true);
  perform set_config('pf.zed', zed::text, true);
  perform set_config('pf.ann', ann::text, true);
  perform set_config('pf.ben', ben::text, true);
  perform set_config('pf.hal', hal::text, true);
  perform set_config('pf.nora', nora::text, true);
  perform set_config('pf.hale', hale::text, true);
  perform set_config('pf.other_home', other_home::text, true);
  perform set_config('pf.kit', kit::text, true);
  perform set_config('pf.kit_other', kit_other::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('pf.' || _name)::uuid;
$$;

-- The address getPublicUrl() returns for a key in the avatars bucket.
create function pg_temp.url(_org text, _kind text, _id text, _file text) returns text language sql stable as $$
  select format('http://127.0.0.1:54321/storage/v1/object/public/avatars/%s/%s/%s/%s',
    pg_temp.id(_org), _kind, pg_temp.id(_id), _file);
$$;

create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  if _who = 'service_role' then
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;

-- rows:<n> or the SQLSTATE. A write that succeeds is kept.
create function pg_temp.try(_who text, _sql text) returns text language plpgsql as $$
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

create function pg_temp.set_profile(_who text, _target text, _url text) returns text language sql as $$
  select pg_temp.try(_who, format('update public.profiles set avatar_url = %L where id = %L', _url, pg_temp.id(_target)));
$$;
create function pg_temp.set_member(_who text, _target text, _url text) returns text language sql as $$
  select pg_temp.try(_who, format('update public.family_members set avatar_url = %L where id = %L', _url, pg_temp.id(_target)));
$$;
create function pg_temp.set_home(_who text, _target text, _url text) returns text language sql as $$
  select pg_temp.try(_who, format('update public.family_units set photo_url = %L where id = %L', _url, pg_temp.id(_target)));
$$;

create function pg_temp.profile_photo(_name text) returns text language sql stable as $$
  select coalesce(avatar_url, '-') from public.profiles where id = pg_temp.id(_name);
$$;
create function pg_temp.member_photo(_name text) returns text language sql stable as $$
  select coalesce(avatar_url, '-') from public.family_members where id = pg_temp.id(_name);
$$;
create function pg_temp.home_photo(_name text) returns text language sql stable as $$
  select coalesce(photo_url, '-') from public.family_units where id = pg_temp.id(_name);
$$;

-- records_apply_copy() as the records sync calls it, with only the photo.
create function pg_temp.copy_photo(_who text, _url text) returns text language plpgsql as $$
declare r text;
begin
  set local role service_role;
  begin
    r := public.records_apply_copy(
      pg_temp.id('org_a'), pg_temp.id(_who),
      jsonb_build_object('person', '700', 'profile',
        (select public.records_pick(to_jsonb(p), array['avatar_url']) from public.profiles p where p.id = pg_temp.id(_who))),
      case when _url is null then '{}'::jsonb else jsonb_build_object('avatar_url', _url) end,
      '{}', '{}', '[]', '{}');
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

select is(
  (select array_agg(p.role || ':' || (p.family_id is not null)::text || ':' || (p.org_id = pg_temp.id('org_a'))::text
                    order by p.email)
     from public.profiles p
    where p.id in (pg_temp.id('ada'), pg_temp.id('ann'), pg_temp.id('ben'), pg_temp.id('hal'), pg_temp.id('zed'))),
  array['admin:false:true', 'member:false:true', 'member:false:true', 'member:true:true', 'admin:false:false'],
  'non-vacuity: a church admin, three members of church A (Hal in a household), and church B''s owner');
select is(
  (select (has_login, family_id = pg_temp.id('hale'))::text from public.profiles where id = pg_temp.id('nora')),
  '(f,t)', 'non-vacuity: Nora is a member without an account in Hal''s household');

-- ── A member ────────────────────────────────────────────────────────────────
select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg')), 'rows:1',
  'a member saves a photo in their own folder');
select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', 'records-photo.jpg')), 'rows:1',
  'and their church records photo in it');
select is(pg_temp.set_profile('ann', 'ann', null), 'rows:1', 'and clears their photo');
select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg')), 'rows:1',
  'and saves it again');

select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')), '23514',
  'a member cannot point their photo at another member''s photo');
select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_b', 'profiles', 'ann', 'avatar.jpg')), '23514',
  'nor at their own id under another church');
select is(pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'family-members', 'ann', 'avatar.jpg')), '23514',
  'nor at another kind of folder');
select is(pg_temp.set_profile('ann', 'ann',
    format('http://127.0.0.1:54321/storage/v1/object/public/avatars/%s/avatar.jpg', pg_temp.id('ann'))), '23514',
  'nor at the older key shape, as a new value');
select is(pg_temp.set_profile('ann', 'ann',
    replace(pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg'), '/avatars/', '/event-images/')), '23514',
  'nor at another bucket');
select is(
  array[
    pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', '..')),
    pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', '../' || pg_temp.id('ben') || '/avatar.jpg')),
    pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', 'sub/avatar.jpg')),
    pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg?x=1')),
    pg_temp.set_profile('ann', 'ann', pg_temp.url('org_a', 'profiles', 'ann', ''))
  ],
  array['23514', '23514', '23514', '23514', '23514'],
  'nor at a dot segment, a deeper path, a query string or the folder itself');
select is(pg_temp.set_profile('ann', 'ann',
    pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg') || '/' || pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg')),
  '23514', 'nor at another member''s photo followed by their own address');
select is(pg_temp.set_profile('ann', 'ann',
    format('%s/profiles/%s/avatar.jpg', pg_temp.id('org_a'), pg_temp.id('ann'))), '23514',
  'nor at a bare key');
select is(pg_temp.profile_photo('ann'), pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg'),
  'every refusal leaves the member''s photo as it was');
-- ── A household primary writing for their household ─────────────────────────
select is(pg_temp.set_profile('hal', 'nora', pg_temp.url('org_a', 'profiles', 'nora', 'avatar.jpg')), 'rows:1',
  'a household primary saves the photo of a member without an account in its own folder');
select is(pg_temp.set_profile('hal', 'nora', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')), '23514',
  'but not another member''s photo');
select is(pg_temp.set_profile('hal', 'nora', pg_temp.url('org_a', 'profiles', 'hal', 'avatar.jpg')), '23514',
  'nor their own photo');
select is(pg_temp.profile_photo('nora'), pg_temp.url('org_a', 'profiles', 'nora', 'avatar.jpg'),
  'and the refusals leave it as it was');

select is(pg_temp.set_member('hal', 'kit', pg_temp.url('org_a', 'family-members', 'kit', 'avatar.jpg')), 'rows:1',
  'a household primary saves a household member''s photo in its own folder');
select is(
  array[
    pg_temp.set_member('hal', 'kit', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')),
    pg_temp.set_member('hal', 'kit', pg_temp.url('org_a', 'family-members', 'kit_other', 'avatar.jpg')),
    pg_temp.set_member('hal', 'kit', pg_temp.url('org_b', 'family-members', 'kit', 'avatar.jpg'))
  ],
  array['23514', '23514', '23514'],
  'but not a member''s photo, another household member''s, or its own id under another church');
select is(pg_temp.member_photo('kit'), pg_temp.url('org_a', 'family-members', 'kit', 'avatar.jpg'),
  'and the refusals leave it as it was');
select is(
  pg_temp.try('hal', format(
    'insert into public.family_members (org_id, family_id, first_name, relationship, avatar_url) values (%L, %L, %L, %L, %L)',
    pg_temp.id('org_a'), pg_temp.id('hale'), 'New kid', 'child', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg'))),
  '23514', 'a household member cannot be added with someone else''s photo');
select is(
  pg_temp.try('hal', format(
    'insert into public.family_members (org_id, family_id, first_name, relationship) values (%L, %L, %L, %L)',
    pg_temp.id('org_a'), pg_temp.id('hale'), 'New kid', 'child')),
  'rows:1', 'and is added without a photo');

select is(pg_temp.set_home('hal', 'hale', pg_temp.url('org_a', 'families', 'hale', 'photo.jpg')), 'rows:1',
  'a household primary saves the household photo in its own folder');
select is(
  array[
    pg_temp.set_home('hal', 'hale', pg_temp.url('org_a', 'families', 'other_home', 'photo.jpg')),
    pg_temp.set_home('hal', 'hale', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg'))
  ],
  array['23514', '23514'], 'but not another household''s photo or a member''s');
select is(pg_temp.home_photo('hale'), pg_temp.url('org_a', 'families', 'hale', 'photo.jpg'),
  'and the refusals leave it as it was');

-- ── A church admin ──────────────────────────────────────────────────────────
select is(pg_temp.set_profile('ada', 'ann', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')), '23514',
  'a church admin cannot point a member''s photo at another member''s');
select is(pg_temp.set_profile('ada', 'nora', pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg')), '23514',
  'nor a member without an account''s');
select is(pg_temp.set_member('ada', 'kit', pg_temp.url('org_a', 'profiles', 'nora', 'avatar.jpg')), '23514',
  'nor a household member''s');
select is(pg_temp.set_home('ada', 'hale', pg_temp.url('org_a', 'families', 'other_home', 'photo.jpg')), '23514',
  'nor a household''s');
select is(
  array[pg_temp.profile_photo('ann'), pg_temp.profile_photo('nora'), pg_temp.member_photo('kit'), pg_temp.home_photo('hale')],
  array[pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg'), pg_temp.url('org_a', 'profiles', 'nora', 'avatar.jpg'),
        pg_temp.url('org_a', 'family-members', 'kit', 'avatar.jpg'), pg_temp.url('org_a', 'families', 'hale', 'photo.jpg')],
  'and the refusals leave every photo as it was');
select is(
  array[
    pg_temp.set_profile('ada', 'ben', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')),
    pg_temp.set_home('ada', 'other_home', pg_temp.url('org_a', 'families', 'other_home', 'photo.jpg')),
    pg_temp.set_member('ada', 'kit_other', pg_temp.url('org_a', 'family-members', 'kit_other', 'avatar.jpg'))
  ],
  array['rows:1', 'rows:1', 'rows:1'],
  'a church admin saves a member''s, a household''s and a household member''s photo in its own folder');

select is(
  pg_temp.try('ada', format('insert into public.family_units (org_id, family_name, photo_url) values (%L, %L, %L)',
    pg_temp.id('org_a'), 'New home', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg'))),
  '23514', 'a household cannot be added with someone else''s photo');

-- ── The church records sync ─────────────────────────────────────────────────
select is(pg_temp.copy_photo('ann', pg_temp.url('org_a', 'profiles', 'ben', 'records-photo.jpg')), '23514',
  'the records copy cannot point a member''s photo at another member''s folder');
select is(pg_temp.profile_photo('ann'), pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg'),
  'and the refused copy changes nothing');
select is(pg_temp.copy_photo('ann', pg_temp.url('org_a', 'profiles', 'ann', 'records-photo.jpg')), 'applied',
  'the records copy saves the church''s photo in the member''s own folder');
select is(pg_temp.profile_photo('ann'), pg_temp.url('org_a', 'profiles', 'ann', 'records-photo.jpg'),
  'and the member shows it');
select is(pg_temp.set_member('service_role', 'kit', pg_temp.url('org_a', 'family-members', 'kit', 'records-photo.jpg')),
  'rows:1', 'the records sync saves a household member''s church photo in its own folder');
select is(pg_temp.set_member('service_role', 'kit', pg_temp.url('org_a', 'family-members', 'kit_other', 'records-photo.jpg')),
  '23514', 'but not in another household member''s');
select is(pg_temp.set_profile('service_role', 'ann', pg_temp.url('org_a', 'profiles', 'ben', 'avatar.jpg')),
  '23514', 'the service role is held to the same rule');

-- ── A row already holding an older address ──────────────────────────────────
alter table public.profiles disable trigger profiles_photo_own_folder;
update public.profiles
   set avatar_url = format('https://example.test/storage/v1/object/public/avatars/%s/avatar.jpg', pg_temp.id('ben'))
 where id = pg_temp.id('ben');
alter table public.profiles enable trigger profiles_photo_own_folder;

select is(pg_temp.try('ben', format('update public.profiles set bio = %L where id = %L', 'Hello', pg_temp.id('ben'))),
  'rows:1', 'a member whose photo has an older address still saves the rest of their profile');
select is(
  pg_temp.try('ada', format('update public.profiles set avatar_url = avatar_url, bio = %L where id = %L', 'Hi', pg_temp.id('ben'))),
  'rows:1', 'and a write that keeps the photo as it is saves');
select is(pg_temp.profile_photo('ben'),
  format('https://example.test/storage/v1/object/public/avatars/%s/avatar.jpg', pg_temp.id('ben')),
  'and the older address stays readable as it was');
select is(pg_temp.set_profile('ben', 'ben', null), 'rows:1', 'and they can clear it');

-- ── The check itself ────────────────────────────────────────────────────────
select is(
  array[
    has_function_privilege('anon', 'public.photo_url_in_folder(text, uuid, text, uuid)', 'execute'),
    has_function_privilege('authenticated', 'public.photo_url_in_folder(text, uuid, text, uuid)', 'execute')
  ],
  array[false, true], 'the check is not callable signed out');
select is(
  public.photo_url_in_folder(
    format('https://abc.supabase.co/storage/v1/object/public/avatars/%s/profiles/%s/avatar.jpg', pg_temp.id('org_a'), pg_temp.id('ann')),
    pg_temp.id('org_a'), 'profiles', pg_temp.id('ann')),
  true, 'the check accepts the hosted project''s address');
select is(
  public.photo_url_in_folder(pg_temp.url('org_a', 'profiles', 'ann', 'avatar.jpg'), null, 'profiles', pg_temp.id('ann')),
  false, 'and refuses when the org is unknown');

select * from finish();
rollback;
