-- "Hide me from the directory" keeps a person's details private from the people
-- they share a group with, and not their name and photo. Pins who
-- hidden_group_people() names and to whom, that it carries nothing else and
-- never another group, that profiles and profiles_directory stay as closed as
-- they were, and who holds the functions behind it.
--
-- Group one: lead (its leader), mel, ida (hidden), penn (pending), pia (hidden
-- and pending) and noa (hidden, no account). Group two: otto and ida. Kin is in
-- ida's household and in no group; owner_a is the church admin and in no group.
-- Zed is hidden in another church.
--
-- Run it on the stack that has this branch's migrations (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/hidden_group_people_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  who text;
  person uuid;
  home uuid;
  grp uuid;
  grp_2 uuid;
  grp_b uuid;
begin
  org_a := public.provision_organization('Hidden People Org A', 'owner-a@hidden.example.test');
  org_b := public.provision_organization('Hidden People Org B', 'owner-b@hidden.example.test');
  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'group B') returning id into grp_b;
  perform set_config('hp.one', grp::text, true);
  perform set_config('hp.two', grp_2::text, true);

  insert into public.access_requests (org_id, name, email, status)
  select case when w = 'zed' then org_b else org_a end, w, w || '@hidden.example.test', 'approved'
  from unnest(array['lead', 'mel', 'ida', 'penn', 'pia', 'otto', 'kin', 'zed']) as w;
  foreach who in array array['owner-a', 'owner-b', 'lead', 'mel', 'ida', 'penn', 'pia', 'otto', 'kin', 'zed'] loop
    person := gen_random_uuid();
    insert into auth.users (id, email) values (person, who || '@hidden.example.test');
    update public.profiles set first_name = who, last_name = 'Listed', family_id = null, phone_mobile = '555-0100',
      birth_month = 4, birth_day = 9, gender = 'female', title = 'Dr.', address_line1 = '1 Private Way'
      where id = person;
    perform set_config('hp.' || replace(who, '-', '_'), person::text, true);
  end loop;
  person := gen_random_uuid();
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (person, org_a, grp, 'noa', 'Listed', current_setting('hp.lead')::uuid);
  insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
  perform set_config('hp.noa', person::text, true);

  insert into public.group_members (org_id, group_id, profile_id, role)
  select org_a, grp, current_setting('hp.' || w)::uuid, case when w = 'lead' then 'leader' else 'member' end
  from unnest(array['lead', 'mel', 'ida', 'penn', 'pia', 'noa']) as w
  on conflict do nothing;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_2, current_setting('hp.otto')::uuid, 'member'),
    (org_a, grp_2, current_setting('hp.ida')::uuid, 'member'),
    (org_b, grp_b, current_setting('hp.owner_b')::uuid, 'member'),
    (org_b, grp_b, current_setting('hp.zed')::uuid, 'member')
  on conflict do nothing;
  -- provision_organization may have put the first church admin in a group.
  delete from public.group_members where profile_id in
    (current_setting('hp.owner_a')::uuid, current_setting('hp.kin')::uuid);

  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into home;
  update public.profiles set family_id = home
    where id in (current_setting('hp.ida')::uuid, current_setting('hp.kin')::uuid);
  update public.profiles set is_unlisted = true
    where id in (select current_setting('hp.' || w)::uuid from unnest(array['ida', 'pia', 'noa', 'zed']) w);
  update public.profiles set preferred_name = 'Idie', suffix = 'Jr.',
    avatar_url = format('http://127.0.0.1:54321/storage/v1/object/public/avatars/%s/profiles/%s/a.jpg', org_a, id)
    where id = current_setting('hp.ida')::uuid;
  update public.profiles set role = 'pending'
    where id in (current_setting('hp.penn')::uuid, current_setting('hp.pia')::uuid);
end $$;

-- One value a signed-in person reads, as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('hp.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql into out;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

create function pg_temp.hidden_to(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select string_agg(first_name, '','' order by first_name) from public.hidden_group_people()');
$$;

create function pg_temp.shared_with(_who text, _person text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select group_ids::text from public.hidden_group_people() where id = %L',
    current_setting('hp.' || _person)));
$$;

-- ── What is released ────────────────────────────────────────────────────────
select is(
  pg_get_function_result('public.hidden_group_people()'::regprocedure),
  'TABLE(id uuid, first_name text, last_name text, preferred_name text, suffix text, avatar_url text, has_login boolean, group_ids uuid[])',
  'the function carries the name, the photo, whether they have an account and the shared groups, and nothing else');
select is(
  pg_temp.read_as('mel', format('select row(first_name, last_name, preferred_name, suffix, avatar_url like ''%%a.jpg'', has_login)::text from public.hidden_group_people() where id = %L', current_setting('hp.ida'))),
  '(ida,Listed,Idie,Jr.,t,t)', 'someone in the group reads a hidden member''s name and photo');

-- ── To whom ─────────────────────────────────────────────────────────────────
select is(pg_temp.hidden_to('mel'), 'ida,noa', 'a member sees the hidden people of their group, and not the pending one');
select is(pg_temp.hidden_to('lead'), 'ida,noa', 'so does a leader');
select is(pg_temp.hidden_to('ida'), 'ida,noa', 'a hidden person sees themselves among them');
select is(pg_temp.hidden_to('otto'), 'ida', 'a member of another group sees only who shares that group');
select is(pg_temp.hidden_to('penn'), null, 'a pending viewer sees nobody');
select is(pg_temp.hidden_to('pia'), null, 'nor does a pending viewer who is hidden');
select is(pg_temp.hidden_to('kin'), null, 'someone in the household who shares no group gets nobody from it');
select is(pg_temp.hidden_to('owner_a'), null, 'nor does a church admin who shares no group');
select is(pg_temp.hidden_to('owner_b'), 'zed', 'another church sees its own hidden people and none of these');

select is(pg_temp.shared_with('mel', 'ida'), format('{%s}', current_setting('hp.one')),
  'a member never learns of a group they are not in');
select is(pg_temp.shared_with('otto', 'ida'), format('{%s}', current_setting('hp.two')),
  'nor does a member of the other group');

-- ── The whole row stays closed ──────────────────────────────────────────────
create function pg_temp.rows_of(_who text, _table text, _person text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select count(*) from public.%I where id = %L', _table, current_setting('hp.' || _person)));
$$;
select is(pg_temp.rows_of(viewer, source, 'ida'), wanted, format('%s reads %s row(s) of a hidden person in %s', viewer, wanted, source))
from (values
  ('mel', 'profiles', '0'), ('lead', 'profiles', '0'), ('otto', 'profiles', '0'), ('penn', 'profiles', '0'),
  ('mel', 'profiles_directory', '0'), ('lead', 'profiles_directory', '0'), ('otto', 'profiles_directory', '0'),
  ('kin', 'profiles', '1'), ('owner_a', 'profiles', '1'), ('owner_b', 'profiles', '0')
) v (viewer, source, wanted);

-- With the church's directory open to everyone, a hidden person still shows only
-- through a shared group.
update public.organizations set directory_visibility = 'org'
  where id = (select org_id from public.profiles where id = current_setting('hp.mel')::uuid);
insert into public.groups (org_id, name)
  select org_id, 'group three' from public.profiles where id = current_setting('hp.mel')::uuid;
insert into public.group_members (org_id, group_id, profile_id, role)
  select org_id, id, current_setting('hp.kin')::uuid, 'member' from public.groups where name = 'group three';
update public.profiles set family_id = null where id = current_setting('hp.kin')::uuid;
select is(pg_temp.hidden_to('kin'), null, 'an open directory names no hidden person to someone who shares no group');
select is(pg_temp.rows_of('kin', source, 'ida'), '0', 'and gives them no row in ' || source)
from unnest(array['profiles', 'profiles_directory']) source;
select is(pg_temp.hidden_to('mel'), 'ida,noa', 'and changes nothing for their group');

-- ── Live on both sides ──────────────────────────────────────────────────────
delete from public.group_members
  where group_id = current_setting('hp.one')::uuid and profile_id = current_setting('hp.ida')::uuid;
select is(pg_temp.hidden_to('mel'), 'noa', 'leaving the last shared group takes the name away');
select is(pg_temp.hidden_to('otto'), 'ida', 'and leaves it with the group they are still in');

update public.profiles set role = 'pending' where id = current_setting('hp.ida')::uuid;
select is(pg_temp.hidden_to('otto'), null, 'a hidden person who becomes pending is not named');
update public.profiles set role = 'member' where id = current_setting('hp.ida')::uuid;
select is(pg_temp.hidden_to('otto'), 'ida', 'and is again once approved');
update public.profiles set role = 'pending' where id = current_setting('hp.otto')::uuid;
select is(pg_temp.hidden_to('otto'), null, 'a viewer who becomes pending sees nobody');
update public.profiles set role = 'member' where id = current_setting('hp.otto')::uuid;
update public.profiles set is_unlisted = false where id = current_setting('hp.ida')::uuid;
select is(pg_temp.hidden_to('otto'), null, 'someone who stops hiding is left to the profiles policy');

-- ── Who may call what ───────────────────────────────────────────────────────
select is(
  (select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, f, 'execute')),
  held, format('%s is held by %s', f, held))
from (values
  ('public.named_group_members(uuid, uuid)', array['service_role']),
  ('public.hidden_group_people()', array['authenticated', 'service_role']),
  ('public.prayer_request_hidden_author(uuid)', array['authenticated'])
) g (f, held);

select * from finish();
rollback;
