-- serving_signup_assign() and serving_signup_reassign(): who can put a team's
-- members on its dates and change a date a leader filled, and who can remove
-- one. Both functions are SECURITY DEFINER and neither table has an INSERT
-- policy, so their grants and the checks in their bodies are the whole
-- permission. Every refusal is proved by the SQLSTATE and by the rows it left
-- untouched.
--
-- Lena leads the group, Mona holds Manage teams in it and Pat is a member on
-- no team. Tina leads the Greeters, which Henry and Nora are on; Nora has no
-- account. Uma leads the Ushers, which Vic is on. Otto leads another group and
-- org B has its own owner.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/serving_signup_assign_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(80);

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_b uuid := gen_random_uuid();
  lena uuid := gen_random_uuid();
  mona uuid := gen_random_uuid();
  pat uuid := gen_random_uuid();
  tina uuid := gen_random_uuid();
  henry uuid := gen_random_uuid();
  nora uuid := gen_random_uuid();
  uma uuid := gen_random_uuid();
  vic uuid := gen_random_uuid();
  otto uuid := gen_random_uuid();
  g1 uuid;
  g2 uuid;
  greeters uuid;
  ushers uuid;
  self_signup uuid;
  zone text;
  today date;
  sunday date;
begin
  org_a := public.provision_organization('Assign Org A', 'owner-a@assign.example.test');
  org_b := public.provision_organization('Assign Org B', 'owner-b@assign.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Lena', 'lena@assign.example.test', 'approved'),
    (org_a, 'Mona', 'mona@assign.example.test', 'approved'),
    (org_a, 'Pat', 'pat@assign.example.test', 'approved'),
    (org_a, 'Tina', 'tina@assign.example.test', 'approved'),
    (org_a, 'Henry', 'henry@assign.example.test', 'approved'),
    (org_a, 'Uma', 'uma@assign.example.test', 'approved'),
    (org_a, 'Vic', 'vic@assign.example.test', 'approved'),
    (org_a, 'Otto', 'otto@assign.example.test', 'approved');
  insert into auth.users (id, email) values
    (owner_b, 'owner-b@assign.example.test'),
    (lena, 'lena@assign.example.test'),
    (mona, 'mona@assign.example.test'),
    (pat, 'pat@assign.example.test'),
    (tina, 'tina@assign.example.test'),
    (henry, 'henry@assign.example.test'),
    (uma, 'uma@assign.example.test'),
    (vic, 'vic@assign.example.test'),
    (otto, 'otto@assign.example.test');

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into g1;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into g2;

  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (nora, org_a, g1, 'Nora', 'Nolan', lena);
  insert into auth.users (id, email) values (nora, 'no-login-' || gen_random_uuid() || '@no-login.invalid');

  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, g1, lena, 'leader'), (org_a, g1, mona, 'member'), (org_a, g1, pat, 'member'),
    (org_a, g1, tina, 'member'), (org_a, g1, henry, 'member'),
    (org_a, g1, uma, 'member'), (org_a, g1, vic, 'member'),
    (org_a, g2, otto, 'leader');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, g1, mona, 'teams');

  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, g1, 'Greeters', true) returning id into greeters;
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, g1, 'Ushers', true) returning id into ushers;
  insert into public.serving_team_settings (org_id, team_id, enabled) values
    (org_a, greeters, true), (org_a, ushers, false);
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, greeters, tina, true), (org_a, greeters, henry, false), (org_a, greeters, nora, false),
    (org_a, ushers, uma, true), (org_a, ushers, vic, false);

  -- The function reads the church's local date, so the fixture does too.
  select o.timezone into zone from public.organizations o where o.id = org_a;
  today := (now() at time zone zone)::date;
  sunday := today + (7 - extract(dow from today)::int) % 7;

  -- A date Tina took herself, four Sundays out.
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by)
    values (org_a, greeters, sunday + 28, null, tina) returning id into self_signup;
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    values (org_a, self_signup, tina);

  perform set_config('sa.owner_b', owner_b::text, true);
  perform set_config('sa.lena', lena::text, true);
  perform set_config('sa.mona', mona::text, true);
  perform set_config('sa.pat', pat::text, true);
  perform set_config('sa.tina', tina::text, true);
  perform set_config('sa.henry', henry::text, true);
  perform set_config('sa.nora', nora::text, true);
  perform set_config('sa.uma', uma::text, true);
  perform set_config('sa.vic', vic::text, true);
  perform set_config('sa.otto', otto::text, true);
  perform set_config('sa.greeters', greeters::text, true);
  perform set_config('sa.ushers', ushers::text, true);
  perform set_config('sa.self_signup', self_signup::text, true);
  perform set_config('sa.today', today::text, true);
  perform set_config('sa.sunday', sunday::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('sa.' || _name)::uuid;
$$;

-- The nth Sunday of the team's rolling window, from 0.
create function pg_temp.week(_n int) returns date language sql stable as $$
  select current_setting('sa.sunday')::date + _n * 7;
$$;

create function pg_temp.ids(_names text[]) returns uuid[] language sql stable as $$
  select case when _names is not null then
    coalesce(array_agg(case when n is null then null else pg_temp.id(n) end), '{}')
  end
  from unnest(_names) as n;
$$;

create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- 'ok' on success, the SQLSTATE on failure.
create function pg_temp.assign(_actor text, _team text, _date date, _attendees text[]) returns text
  language plpgsql as $$
declare out text;
begin
  perform pg_temp.enter(_actor);
  begin
    perform public.serving_signup_assign(pg_temp.id(_team), _date, pg_temp.ids(_attendees));
    out := 'ok';
  exception when others then
    out := sqlstate;
  end;
  set local role none;
  return out;
end $$;

create function pg_temp.signup(_team text, _date date) returns uuid language sql stable as $$
  select id from public.serving_signups where team_id = pg_temp.id(_team) and service_date = _date;
$$;

-- 'added:<n> removed:<m>' on success, the SQLSTATE on failure.
create function pg_temp.reassign(_actor text, _signup uuid, _attendees text[]) returns text
  language plpgsql as $$
declare r record; out text;
begin
  perform pg_temp.enter(_actor);
  begin
    select * into r from public.serving_signup_reassign(_signup, pg_temp.ids(_attendees));
    out := format('added:%s removed:%s', r.added, r.removed);
  exception when others then
    out := sqlstate;
  end;
  set local role none;
  return out;
end $$;

-- How many signup rows the person's delete removed.
create function pg_temp.remove(_actor text, _signup uuid) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform pg_temp.enter(_actor);
  delete from public.serving_signups where id = _signup;
  get diagnostics n = row_count;
  set local role none;
  return n;
end $$;

-- 'ok' on success, the SQLSTATE on failure.
create function pg_temp.direct_insert(_actor text, _sql text) returns text language plpgsql as $$
declare out text := 'ok';
begin
  perform pg_temp.enter(_actor);
  begin
    execute _sql;
  exception when others then
    out := sqlstate;
  end;
  set local role none;
  return out;
end $$;

create function pg_temp.who(_id uuid) returns text language sql stable as $$
  select n from unnest(array['lena', 'mona', 'pat', 'tina', 'henry', 'nora', 'uma', 'vic', 'otto']) as n
  where pg_temp.id(n) = _id;
$$;

-- Who is on the date, then who it belongs to and who filled it.
create function pg_temp.state(_signup uuid) returns text language sql stable as $$
  select coalesce((
    select string_agg(pg_temp.who(a.profile_id), ',' order by pg_temp.who(a.profile_id))
    from public.serving_signup_attendees a
    where a.signup_id = s.id
  ), '') || ' by ' || pg_temp.who(s.created_by)
    || ' from ' || coalesce(pg_temp.who(s.assigned_by), 'self')
  from public.serving_signups s
  where s.id = _signup;
$$;

create function pg_temp.dates(_team text) returns bigint language sql stable as $$
  select count(*) from public.serving_signups where team_id = pg_temp.id(_team);
$$;

-- ── Shape and grants ────────────────────────────────────────────────────────
select is_definer('public', 'serving_signup_assign', array['uuid', 'date', 'uuid[]'],
  'serving_signup_assign is SECURITY DEFINER');
select is_definer('public', 'serving_signup_reassign', array['uuid', 'uuid[]'],
  'serving_signup_reassign is SECURITY DEFINER');
select ok(not has_function_privilege('anon', 'public.serving_signup_assign(uuid,date,uuid[])', 'execute'),
  'anon may not execute serving_signup_assign');
select ok(not has_function_privilege('anon', 'public.serving_signup_reassign(uuid,uuid[])', 'execute'),
  'anon may not execute serving_signup_reassign');
select ok(has_function_privilege('authenticated', 'public.serving_signup_assign(uuid,date,uuid[])', 'execute'),
  'authenticated may execute serving_signup_assign');

-- ── Who may not fill a date ─────────────────────────────────────────────────
select is(pg_temp.assign('pat', 'greeters', pg_temp.week(0), array['henry']), 'SV004',
  'a member cannot put someone on a date');
select is(pg_temp.assign('henry', 'greeters', pg_temp.week(0), array['nora']), 'SV004',
  'a team member who is not its lead cannot put someone else on a date');
select is(pg_temp.assign('henry', 'greeters', pg_temp.week(0), array['henry']), 'SV004',
  'nor themselves, through this function');
select is(pg_temp.assign('otto', 'greeters', pg_temp.week(0), array['henry']), 'SV004',
  'the leader of another group cannot');
select is(pg_temp.assign('uma', 'greeters', pg_temp.week(0), array['henry']), 'SV004',
  'the lead of another team cannot');
select is(pg_temp.assign('owner_b', 'greeters', pg_temp.week(0), array['henry']), 'SV002',
  'another church cannot');
select is(pg_temp.dates('greeters'), 1::bigint, 'and every refusal left the schedule as it was');

select is(
  pg_temp.direct_insert('lena', format(
    'insert into public.serving_signups (team_id, service_date, created_by) values (%L, %L, %L)',
    pg_temp.id('greeters'), pg_temp.week(0), pg_temp.id('henry'))), '42501',
  'a leader''s direct insert of a date is refused: the function is the only way');
select is(
  pg_temp.direct_insert('henry', format(
    'insert into public.serving_signups (team_id, service_date, created_by) values (%L, %L, %L)',
    pg_temp.id('greeters'), pg_temp.week(0), pg_temp.id('henry'))), '42501',
  'a member''s direct insert of a date is refused');
select is(
  pg_temp.direct_insert('lena', format(
    'insert into public.serving_signup_attendees (signup_id, profile_id) values (%L, %L)',
    pg_temp.id('self_signup'), pg_temp.id('henry'))), '42501',
  'a leader''s direct insert of an attendee is refused');
select is(
  pg_temp.direct_insert('henry', format(
    'insert into public.serving_signup_attendees (signup_id, profile_id) values (%L, %L)',
    pg_temp.id('self_signup'), pg_temp.id('henry'))), '42501',
  'a member''s direct insert of an attendee is refused');

-- ── Who may ─────────────────────────────────────────────────────────────────
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(0), array['henry']), 'ok',
  'the group leader puts a team member on an open date');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(0))), 'henry by henry from lena',
  'the date is the member''s, and records who filled it');
select is(pg_temp.assign('tina', 'greeters', pg_temp.week(1), array['nora']), 'ok',
  'the team''s lead puts a team member without an account on a date');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(1))), 'nora by nora from tina',
  'and that member shows on it by name');
select is(pg_temp.assign('mona', 'greeters', pg_temp.week(2), array['tina']), 'ok',
  'a member with Manage teams puts a team member on a date');

-- ── Who can be put on a date ────────────────────────────────────────────────
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['pat']), 'SV004',
  'a group member who is not on the team cannot be put on its dates');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['vic']), 'SV004',
  'nor a member of another team');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['henry', 'pat']), 'SV004',
  'one person off the team refuses the whole date');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['owner_b']), 'SV002',
  'a person in another church is refused');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['henry', null]), 'SV002',
  'a null among the attendees is refused');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array[]::text[]), 'SV002',
  'an empty date is refused');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), null), 'SV002',
  'and so is one with no attendee list');

-- ── Which dates ─────────────────────────────────────────────────────────────
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(0), array['nora']), 'SV001',
  'a date someone holds is not taken over');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(4), array['henry']), 'SV001',
  'including one the person took themselves');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(0))), 'henry by henry from lena',
  'and the held date is unchanged');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3) + 1, array['henry']), 'SV006',
  'a day that is not a Sunday is refused');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(-1), array['henry']), 'SV006',
  'a Sunday that has passed is refused');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(7), array['henry']), 'ok',
  'the last Sunday of the window is taken');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(8), array['henry']), 'SV006',
  'the Sunday after the window is refused');
select is(pg_temp.assign('uma', 'ushers', pg_temp.week(0), array['vic']), 'SV003',
  'a team with sign-ups off takes no date');
select is(pg_temp.dates('greeters'), 5::bigint, 'four dates filled, and the one Tina took');
select is(pg_temp.dates('ushers'), 0::bigint, 'none on the other team');

-- ── Changing a date a leader filled ─────────────────────────────────────────
select is(pg_temp.reassign('pat', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'SV004',
  'a member cannot change it');
select is(pg_temp.reassign('henry', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'SV004',
  'the person on the date cannot hand it to someone else');
select is(pg_temp.reassign('otto', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'SV004',
  'the leader of another group cannot change it');
select is(pg_temp.reassign('uma', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'SV004',
  'the lead of another team cannot change it');
select is(pg_temp.reassign('owner_b', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'SV002',
  'another church cannot change it');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(0)), array['pat']), 'SV004',
  'it cannot be changed to someone off the team');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(0)), array[]::text[]), 'SV002',
  'nor to nobody');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(0)), null), 'SV002',
  'nor to no attendee list');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(0))), 'henry by henry from lena',
  'every refusal left the date as it was');

select is(pg_temp.reassign('tina', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'added:1 removed:1',
  'the team''s lead changes a date the group leader filled');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(0))), 'nora by nora from tina',
  'the date is the new person''s');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(0)), array['nora']), 'added:0 removed:0',
  'saving the same person changes nothing');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(0))), 'nora by nora from tina',
  'and the date still names the leader who put them there');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(1)), array['henry']), 'added:1 removed:1',
  'the group leader changes a date the team''s lead filled');
select is(pg_temp.reassign('mona', pg_temp.signup('greeters', pg_temp.week(2)), array['henry']), 'added:1 removed:1',
  'a member with Manage teams changes a date');
update public.serving_team_settings set window_weeks = 4 where team_id = pg_temp.id('greeters');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(7)), array['nora']), 'SV006',
  'a date a shortened window no longer reaches is not changed');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(1)), array['henry']), 'added:0 removed:0',
  'one still inside it is');
update public.serving_team_settings
   set schedule = 'set', date_from = pg_temp.week(0), date_to = pg_temp.week(3), window_weeks = 8
 where team_id = pg_temp.id('greeters');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(7)), array['nora']), 'SV006',
  'nor a date after the set dates end');
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(5), array['henry']), 'SV006',
  'and none past them is filled');
update public.serving_team_settings
   set schedule = 'rolling', date_from = null, date_to = null
 where team_id = pg_temp.id('greeters');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(7))), 'henry by henry from lena',
  'and the date out of reach is as it was');
-- A date a leader filled that has passed, and one on a team whose sign-ups
-- are off, made here because neither can be filled through the function.
insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by, assigned_by)
  select t.org_id, t.id, pg_temp.week(-1), null, pg_temp.id('henry'), pg_temp.id('lena')
  from public.teams t where t.id = pg_temp.id('greeters');
insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by, assigned_by)
  select t.org_id, t.id, pg_temp.week(1), null, pg_temp.id('vic'), pg_temp.id('uma')
  from public.teams t where t.id = pg_temp.id('ushers');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(-1)), array['nora']), 'SV006',
  'a date that has passed is not changed');
select is(pg_temp.reassign('uma', pg_temp.signup('ushers', pg_temp.week(1)), array['vic']), 'SV003',
  'nor one on a team whose sign-ups are off');
delete from public.serving_signups
  where id in (pg_temp.signup('greeters', pg_temp.week(-1)), pg_temp.signup('ushers', pg_temp.week(1)));
select is(pg_temp.reassign('lena', pg_temp.id('self_signup'), array['henry']), 'SV005',
  'a date the person took themselves is not a leader''s to change');
select is(pg_temp.state(pg_temp.id('self_signup')), 'tina by tina from self', 'and it is unchanged');

select ok(
  pg_catalog.pg_get_functiondef('public.serving_signup_change(uuid,uuid[])'::regprocedure) ~* 'for update',
  'a member''s change locks the date first, so it waits for a leader''s change to commit');

-- ── Removing ────────────────────────────────────────────────────────────────
select is(pg_temp.remove('pat', pg_temp.signup('greeters', pg_temp.week(0))), 0::bigint,
  'a member''s remove touches nothing');
select is(pg_temp.remove('vic', pg_temp.signup('greeters', pg_temp.week(0))), 0::bigint,
  'nor a member of another team''s');
select is(pg_temp.remove('otto', pg_temp.signup('greeters', pg_temp.week(0))), 0::bigint,
  'nor the leader of another group''s');
select is(pg_temp.remove('uma', pg_temp.signup('greeters', pg_temp.week(0))), 0::bigint,
  'nor the lead of another team''s');
select is(pg_temp.remove('owner_b', pg_temp.signup('greeters', pg_temp.week(0))), 0::bigint,
  'nor another church''s');
select is(pg_temp.dates('greeters'), 5::bigint, 'and every date is still there');

select is(pg_temp.remove('henry', pg_temp.signup('greeters', pg_temp.week(1))), 1::bigint,
  'the person a leader put on a date cancels it themselves');
select is(pg_temp.remove('tina', pg_temp.signup('greeters', pg_temp.week(0))), 1::bigint,
  'the team''s lead removes a date');
select is(pg_temp.remove('mona', pg_temp.signup('greeters', pg_temp.week(2))), 1::bigint,
  'a member with Manage teams removes a date');
select is(pg_temp.remove('lena', pg_temp.signup('greeters', pg_temp.week(7))), 1::bigint,
  'the group leader removes a date');
select is(pg_temp.dates('greeters'), 1::bigint, 'only the date Tina took is left');
select is(
  (select count(*) from public.serving_signup_attendees a
    where not exists (select 1 from public.serving_signups s where s.id = a.signup_id)),
  0::bigint, 'and no attendee row outlives its date');

-- ── Two people on one date ──────────────────────────────────────────────────
select is(pg_temp.assign('lena', 'greeters', pg_temp.week(3), array['henry', 'nora']), 'ok',
  'two people on the team are put on one date');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(3))), 'henry,nora by henry from lena',
  'both are on it, and it is the first one''s');
select is(pg_temp.reassign('lena', pg_temp.signup('greeters', pg_temp.week(3)), array['nora']), 'added:0 removed:1',
  'changing it to one of them takes the other off');
select is(pg_temp.reassign('tina', pg_temp.signup('greeters', pg_temp.week(3)), array['nora', 'henry']), 'added:1 removed:0',
  'and changing it back adds only the one who was off it');
select is(pg_temp.state(pg_temp.signup('greeters', pg_temp.week(3))), 'henry,nora by nora from tina',
  'the date then names the leader who made that change');

select * from finish();
rollback;
