-- Team couple households suite: team_couple_households() says which households
-- in a team's group have exactly two people stored as Primary or Spouse, so
-- the team page asks about a spouse only where there is one to name.
--
-- Proves, by exact keys, that the count includes a person already on the team,
-- outside the group, hidden, pending or without an account, and never a child
-- who is only listed; that it answers only whoever may add people to that
-- team; and that it names no household the caller can't already read.
--
-- Household h_two has a Primary, a Spouse and a grown child stored as Child,
-- plus a listed child. Each h_three_* has a third person stored as Primary.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/team_couple_households_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.person(_key text, _org text, _role text, _family text, _relationship text, _group text)
  returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status)
    values (pg_temp.fx(_org), _key, _key || '@couples.example.test', 'approved');
  insert into auth.users (id, email) values (_id, _key || '@couples.example.test');
  update public.profiles
     set role = _role, family_id = pg_temp.fx(_family), relationship = _relationship
   where id = _id;
  insert into fx values (_key, _id);
  if _group is not null then
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (pg_temp.fx(_org), pg_temp.fx(_group), _id, 'member')
      on conflict do nothing;
  end if;
end $$;

-- The households a caller is told of for a team, as sorted keys.
create function pg_temp.told(_viewer text, _team text default 'team') returns text language plpgsql as $$
declare _seen text;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.fx(_viewer), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select string_agg(coalesce(x.key, '?'), ',' order by x.key) into _seen
    from public.team_couple_households(pg_temp.fx(_team)) c
    left join fx x on x.id = c.family_id;
  reset role;
  return coalesce(_seen, '');
end $$;

-- ── Two churches ────────────────────────────────────────────────────────────
do $$
begin
  insert into fx values
    ('org', public.provision_organization('Couples Org', 'admin@couples.example.test')),
    ('other_org', public.provision_organization('Couples Other Org', 'b_admin@couples.example.test'));
  insert into fx select k, gen_random_uuid() from unnest(array[
    'admin', 'b_admin', 'h_two', 'h_three_team', 'h_three_far', 'h_three_hidden', 'h_three_pending', 'h_three_no_account',
    'h_both_hidden', 'h_one', 'h_far', 'h_b_two', 'group', 'far_group', 'b_group',
    'team', 'other_team', 'permission_team', 'b_team']) k;
  insert into auth.users (id, email) values
    (pg_temp.fx('admin'), 'admin@couples.example.test'), (pg_temp.fx('b_admin'), 'b_admin@couples.example.test');
  update public.organizations set directory_visibility = 'shared_groups' where id in (pg_temp.fx('org'), pg_temp.fx('other_org'));
end $$;
insert into public.family_units (id, org_id, family_name)
  select x.id, pg_temp.fx(case when x.key like 'h\_b\_%' and x.key <> 'h_both_hidden' then 'other_org' else 'org' end), x.key
  from fx x where x.key like 'h\_%';
insert into public.groups (id, org_id, name) values
  (pg_temp.fx('group'), pg_temp.fx('org'), 'Couples Group'),
  (pg_temp.fx('far_group'), pg_temp.fx('org'), 'Couples Far Group'),
  (pg_temp.fx('b_group'), pg_temp.fx('other_org'), 'Couples B Group');
insert into public.teams (id, org_id, group_id, name) values
  (pg_temp.fx('team'), pg_temp.fx('org'), pg_temp.fx('group'), 'Greeters'),
  (pg_temp.fx('other_team'), pg_temp.fx('org'), pg_temp.fx('group'), 'Ushers'),
  (pg_temp.fx('permission_team'), pg_temp.fx('org'), pg_temp.fx('group'), 'Helpers'),
  (pg_temp.fx('b_team'), pg_temp.fx('other_org'), pg_temp.fx('b_group'), 'B Greeters');

select pg_temp.person(k, 'org', 'member', null, 'primary', 'group')
  from unnest(array['leader', 'manager', 'team_lead', 'other_lead', 'member']) k;
update public.group_members set role = 'leader' where profile_id = pg_temp.fx('leader');
insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
  values (pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx('manager'), 'teams');

select pg_temp.person('two_a', 'org', 'member', 'h_two', 'primary', 'group');
select pg_temp.person('two_b', 'org', 'member', 'h_two', 'spouse', 'group');
select pg_temp.person('two_child', 'org', 'member', 'h_two', 'child', 'group');
insert into public.family_members (org_id, family_id, first_name, relationship) values
  (pg_temp.fx('org'), pg_temp.fx('h_two'), 'Listed child', 'child'),
  -- Not a person in the church either, whatever the listing says.
  (pg_temp.fx('org'), pg_temp.fx('h_two'), 'Listed spouse', 'spouse');

select pg_temp.person('t_a', 'org', 'member', 'h_three_team', 'primary', 'group');
select pg_temp.person('t_b', 'org', 'member', 'h_three_team', 'spouse', 'group');
select pg_temp.person('t_c', 'org', 'member', 'h_three_team', 'primary', 'group');
select pg_temp.person('f_a', 'org', 'member', 'h_three_far', 'primary', 'group');
select pg_temp.person('f_b', 'org', 'member', 'h_three_far', 'spouse', 'group');
select pg_temp.person('f_c', 'org', 'member', 'h_three_far', 'primary', 'far_group');
select pg_temp.person('u_a', 'org', 'member', 'h_three_hidden', 'primary', 'group');
select pg_temp.person('u_b', 'org', 'member', 'h_three_hidden', 'spouse', 'group');
select pg_temp.person('u_c', 'org', 'member', 'h_three_hidden', 'primary', 'group');
select pg_temp.person('p_a', 'org', 'member', 'h_three_pending', 'primary', 'group');
select pg_temp.person('p_b', 'org', 'member', 'h_three_pending', 'spouse', 'group');
select pg_temp.person('p_c', 'org', 'pending', 'h_three_pending', 'primary', null);
select pg_temp.person('n_a', 'org', 'member', 'h_three_no_account', 'primary', 'group');
select pg_temp.person('n_b', 'org', 'member', 'h_three_no_account', 'spouse', 'group');
select pg_temp.person('h_a', 'org', 'member', 'h_both_hidden', 'primary', 'group');
select pg_temp.person('h_b', 'org', 'member', 'h_both_hidden', 'spouse', 'group');
select pg_temp.person('one', 'org', 'member', 'h_one', 'primary', 'group');
select pg_temp.person('far_a', 'org', 'member', 'h_far', 'primary', 'far_group');
select pg_temp.person('far_b', 'org', 'member', 'h_far', 'spouse', 'far_group');
select pg_temp.person('b_a', 'other_org', 'member', 'h_b_two', 'primary', 'b_group');
select pg_temp.person('b_b', 'other_org', 'member', 'h_b_two', 'spouse', 'b_group');
update public.profiles set is_unlisted = true where id in (pg_temp.fx('u_c'), pg_temp.fx('h_a'), pg_temp.fx('h_b'));
do $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (_id, pg_temp.fx('org'), pg_temp.fx('far_group'), 'Nell', 'Three', pg_temp.fx('admin'));
  insert into auth.users (id, email) values (_id, 'no-login-' || _id || '@no-login.invalid');
  update public.profiles set family_id = pg_temp.fx('h_three_no_account'), relationship = 'primary' where id = _id;
  insert into fx values ('n_c', _id);
end $$;

insert into public.team_members (org_id, team_id, profile_id, is_leader) values
  (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('team_lead'), true),
  (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('t_c'), false),
  (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('member'), false),
  (pg_temp.fx('org'), pg_temp.fx('other_team'), pg_temp.fx('other_lead'), true),
  (pg_temp.fx('org'), pg_temp.fx('permission_team'), pg_temp.fx('team_lead'), true);
insert into public.team_permissions (org_id, team_id, group_id, permission)
  values (pg_temp.fx('org'), pg_temp.fx('permission_team'), pg_temp.fx('group'), 'calendar');

-- ── The function ────────────────────────────────────────────────────────────
select is(
  (select pg_get_function_result(p.oid) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'team_couple_households'),
  'TABLE(family_id uuid)', 'it returns household ids and nothing about a person');
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'team_couple_households'),
  'it runs with definer rights and an empty search_path');
select ok(not has_function_privilege('anon', 'public.team_couple_households(uuid)', 'execute'), 'anon cannot execute it');
select ok(has_function_privilege('authenticated', 'public.team_couple_households(uuid)', 'execute'), 'a signed-in person can');

-- ── The count ───────────────────────────────────────────────────────────────
select is((select count(*) from public.profiles where family_id = pg_temp.fx('h_three_no_account') and not has_login), 1::bigint,
  'one household''s third Primary has no account');
select is((select role from public.profiles where id = pg_temp.fx('p_c')), 'pending', 'and another''s is pending');
select is(pg_temp.told('leader'), 'h_two',
  'a leader is told only of the household with exactly two, whose grown and listed children don''t count; a third on the team, outside the group, hidden, pending or without an account keeps a household out');

-- Each third person is what keeps their household out: without them it is told.
create function pg_temp.without(_who text) returns text language plpgsql as $$
declare _seen text;
begin
  update public.profiles set relationship = 'child' where id = pg_temp.fx(_who);
  _seen := pg_temp.told('leader');
  update public.profiles set relationship = 'primary' where id = pg_temp.fx(_who);
  return _seen;
end $$;
select is(pg_temp.without('t_c'), 'h_three_team,h_two', 'the one already on the team');
select is(pg_temp.without('f_c'), 'h_three_far,h_two', 'the one outside the group');
select is(pg_temp.without('u_c'), 'h_three_hidden,h_two', 'the hidden one');
select is(pg_temp.without('p_c'), 'h_three_pending,h_two', 'the pending one');
select is(pg_temp.without('n_c'), 'h_three_no_account,h_two', 'the one without an account');

insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('two_a'));
select is(pg_temp.told('leader'), 'h_two', 'a household of two with one on the team still has two');

-- ── Who is told ─────────────────────────────────────────────────────────────
select is(pg_temp.told('manager'), 'h_two', 'a member with Manage teams is told');
select is(pg_temp.told('team_lead'), 'h_two', 'the team''s lead is told');
select is(pg_temp.told('admin'), 'h_both_hidden,h_two', 'a church admin is told of a hidden couple too, whom they can read');
select is(pg_temp.told('member'), '', 'a member of the team who can''t change it is told nothing');
select is(pg_temp.told('other_lead'), '', 'nor the lead of another team');
select is(pg_temp.told('p_c'), '', 'nor a pending person');
select is(pg_temp.told('team_lead', 'permission_team'), '', 'nor the lead of a team that gives permissions');
select is(pg_temp.told('b_admin'), '', 'nor another church''s admin');
select is(pg_temp.told('admin', 'b_team'), '', 'and no one asks about another church''s team');

-- A hidden couple are readable to the people they live with, whoever leads the team.
insert into public.team_members (org_id, team_id, profile_id, is_leader)
  values (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('other_lead'), true);
update public.profiles set family_id = pg_temp.fx('h_both_hidden'), relationship = 'child' where id = pg_temp.fx('team_lead');
select is(pg_temp.told('team_lead'), 'h_both_hidden,h_two', 'a team lead who lives with a hidden couple is told of them');
select is(pg_temp.told('other_lead'), 'h_two', 'and the team''s other lead is not');

-- Moved back to pending, a couple keep their places in the group but can't be read.
update public.profiles set role = 'pending' where id in (pg_temp.fx('two_a'), pg_temp.fx('two_b'));
select is((select count(*) from public.group_members where group_id = pg_temp.fx('group')
    and profile_id in (pg_temp.fx('two_a'), pg_temp.fx('two_b'))), 2::bigint, 'a couple who are both pending are still in the group');
select is(pg_temp.told('leader'), '', 'and a leader is told nothing of their household');

select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$ select * from public.team_couple_households(gen_random_uuid()) $$, '42501', null, 'anon is refused');
reset role;

select * from finish();
rollback;
