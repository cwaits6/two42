-- Household people counts suite: household_people_counts() tells a reader how
-- many people each household has, so a printed household photo never shows
-- someone who is not on the list.
--
-- Proves, by exact keys and counts, that the count includes a person hidden
-- from the directory, a pending person and a member without an account, and
-- leaves out a child who is only listed; that it answers for no household the
-- caller can't already read (outside their groups, hidden from the directory,
-- in another church), nothing for a pending caller, and that anon can't call it.
--
-- Run locally (rollback-safe), against the database the migration is applied to:
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/household_people_counts_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.new_person(_org uuid, _email text, _role text, _family uuid, _unlisted boolean)
  returns uuid language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  update public.profiles set role = _role, family_id = _family, is_unlisted = _unlisted where id = _id;
  return _id;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated;

create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.sign_in(_viewer text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.fx(_viewer), 'role', 'authenticated')::text, true);
end $$;

-- What a caller is told when asking about every household in the fixture, as "key:people".
create function pg_temp.counts(_viewer text) returns text language plpgsql as $$
declare _seen text;
begin
  perform pg_temp.sign_in(_viewer);
  set local role authenticated;
  select string_agg(x.key || ':' || c.people, ',' order by x.key) into _seen
    from public.household_people_counts(array(select id from fx where key like 'h\_%')) c
    join fx x on x.id = c.family_id;
  reset role;
  return coalesce(_seen, '');
end $$;

-- ── Fixture: two churches ───────────────────────────────────────────────────
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, directory_visibility) values
    (_org, 'People Counts Church', 'shared_groups'),
    (_other, 'People Counts Other', 'shared_groups');
  insert into fx values ('org', _org), ('other_org', _other),
    ('h_viewer', gen_random_uuid()), ('h_mixed', gen_random_uuid()),
    ('h_far', gen_random_uuid()), ('h_hidden', gen_random_uuid()),
    ('h_admin', gen_random_uuid()), ('h_b_member', gen_random_uuid());
  insert into public.family_units (id, org_id, family_name)
  select x.id, case when x.key like 'h\_b\_%' then _other else _org end, x.key
    from fx x where x.key like 'h\_%';
end $$;

insert into fx values
  ('viewer', pg_temp.new_person(pg_temp.fx('org'), 'viewer@people-counts.test', 'member', pg_temp.fx('h_viewer'), false)),
  ('listed', pg_temp.new_person(pg_temp.fx('org'), 'listed@people-counts.test', 'member', pg_temp.fx('h_mixed'), false)),
  ('unlisted', pg_temp.new_person(pg_temp.fx('org'), 'unlisted@people-counts.test', 'member', pg_temp.fx('h_mixed'), true)),
  ('pending', pg_temp.new_person(pg_temp.fx('org'), 'pending@people-counts.test', 'pending', pg_temp.fx('h_mixed'), false)),
  ('far', pg_temp.new_person(pg_temp.fx('org'), 'far@people-counts.test', 'member', pg_temp.fx('h_far'), false)),
  ('hid1', pg_temp.new_person(pg_temp.fx('org'), 'hid1@people-counts.test', 'member', pg_temp.fx('h_hidden'), true)),
  ('hid2', pg_temp.new_person(pg_temp.fx('org'), 'hid2@people-counts.test', 'member', pg_temp.fx('h_hidden'), true)),
  ('admin', pg_temp.new_person(pg_temp.fx('org'), 'admin@people-counts.test', 'admin', pg_temp.fx('h_admin'), false)),
  ('b_member', pg_temp.new_person(pg_temp.fx('other_org'), 'b-member@people-counts.test', 'member', pg_temp.fx('h_b_member'), false));

-- After the people: someone who joins a church with one group is added to it.
insert into fx values ('group', gen_random_uuid()), ('far_group', gen_random_uuid());
insert into public.groups (id, org_id, name) values
  (pg_temp.fx('group'), pg_temp.fx('org'), 'People Counts Group'),
  (pg_temp.fx('far_group'), pg_temp.fx('org'), 'People Counts Far Group');
insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx(k), 'member'
from unnest(array['viewer', 'listed', 'unlisted', 'hid1', 'hid2']) k;
insert into public.group_members (org_id, group_id, profile_id, role)
values (pg_temp.fx('org'), pg_temp.fx('far_group'), pg_temp.fx('far'), 'member');

-- A member without an account in the mixed household.
do $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (_id, pg_temp.fx('org'), pg_temp.fx('far_group'), 'Nolan', 'Mixed', pg_temp.fx('admin'));
  insert into auth.users (id, email) values (_id, 'no-login-' || _id || '@no-login.invalid');
  update public.profiles set family_id = pg_temp.fx('h_mixed'), relationship = 'child' where id = _id;
  insert into fx values ('no_account', _id);
end $$;

-- A child who is only listed, in every household: never a profile, so never counted.
insert into public.family_members (org_id, family_id, first_name, last_name, relationship)
select u.org_id, u.id, 'Child', u.family_name, 'child'
from fx x join public.family_units u on u.id = x.id
where x.key like 'h\_%';

select is((select count(*) from public.profiles where family_id = pg_temp.fx('h_mixed') and not has_login), 1::bigint,
  'the mixed household holds a member without an account');
select is((select role from public.profiles where id = pg_temp.fx('pending')), 'pending',
  'the mixed household holds a pending person');

-- ── The function ────────────────────────────────────────────────────────────
select is(
  (select pg_get_function_result(p.oid) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'household_people_counts'),
  'TABLE(family_id uuid, people integer)',
  'it returns a household id and a number, and nothing that names a person');
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'household_people_counts'),
  'it runs with definer rights and an empty search_path');
select ok(not has_function_privilege('anon', 'public.household_people_counts(uuid[])', 'execute'),
  'anon cannot execute it');
select ok(has_function_privilege('authenticated', 'public.household_people_counts(uuid[])', 'execute'),
  'a signed-in person can execute it');

-- ── What a member is told ───────────────────────────────────────────────────
select is(pg_temp.counts('viewer'), 'h_mixed:4,h_viewer:1',
  'a member is told the count of their own household and of one they share a group with: the hidden person, the pending person and the member without an account are counted, the listed child is not');

-- The member's own reads show fewer people than the count, which is the point.
do $$ begin
  perform pg_temp.sign_in('viewer');
  set local role authenticated;
  perform set_config('pc.visible',
    (select count(*)::text from public.profiles_directory where family_id = pg_temp.fx('h_mixed')), true);
  perform set_config('pc.households',
    (select count(*)::text from public.family_units where id in (pg_temp.fx('h_far'), pg_temp.fx('h_hidden'), pg_temp.fx('h_b_member'))), true);
  reset role;
end $$;
select cmp_ok(current_setting('pc.visible')::int, '<', 4,
  'the directory shows that member fewer people in the mixed household than the count');
select is(current_setting('pc.households'), '0',
  'that member reads none of the three households the function left out');

select unalike(pg_temp.counts('viewer'), '%h_far%',
  'no row for a household outside the member''s groups');
select unalike(pg_temp.counts('viewer'), '%h_hidden%',
  'no row for a household whose people with an account are all hidden from the directory');
select unalike(pg_temp.counts('viewer'), '%h_b_member%',
  'no row for another church''s household');

-- ── Other callers ───────────────────────────────────────────────────────────
select is(pg_temp.counts('hid1'), 'h_hidden:2,h_mixed:4,h_viewer:1',
  'a hidden person is told their own household''s count, and those of the households they share a group with');
select is(pg_temp.counts('admin'), 'h_admin:1,h_far:1,h_hidden:2,h_mixed:4,h_viewer:1',
  'a church admin is told every household in their church, and none in another');
select is(pg_temp.counts('pending'), '',
  'a pending caller is told nothing, their own household included');
select is(pg_temp.counts('b_member'), 'h_b_member:1',
  'a member of the other church is told only their own church''s household');

-- anon is refused before the body runs.
select pg_temp.sign_in('viewer');
set local role anon;
select throws_ok(
  $$ select * from public.household_people_counts(array[]::uuid[]) $$,
  '42501', null, 'anon is refused');
reset role;

select * from finish();
rollback;
