-- Who the server gives a team's serving dates to: the people on the team, the
-- group's leaders and the people with Manage teams. Everyone else gets none,
-- except a date they are on themselves while they are in the team's group.
--
-- Run it through the container of the branch's own database (never
-- `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/serving_dates_visibility_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- Org A, group G, team Greeters with sign-ups on and three dates: one mem
-- serves, one gone serves and one left serves. ava leads the team and mem is
-- on it. lea leads the group and mgr holds Manage teams; neither is on the
-- team. adm is a church admin in the group with no other role. out is a member
-- on no team, and asks to join. gone was taken off the team and left left the
-- group, each still on a date. pen is on the team and pending. far leads a
-- team in org B.
do $$
declare
  org_a uuid; org_b uuid; who text; _id uuid; grp uuid; grp_b uuid; team uuid; team_b uuid; _org uuid; s uuid;
begin
  org_a := public.provision_organization('Dates Org A', 'owner-a@dates.example.test');
  org_b := public.provision_organization('Dates Org B', 'owner-b@dates.example.test');
  insert into ids values ('org_a', org_a), ('org_b', org_b);
  insert into public.groups (org_id, name) values (org_a, 'Group G') returning id into grp;
  insert into public.groups (org_id, name) values (org_b, 'Group B') returning id into grp_b;
  insert into ids values ('grp', grp), ('grp_b', grp_b);
  foreach who in array array['lea', 'ava', 'mem', 'mgr', 'adm', 'out', 'gone', 'left', 'pen', 'far'] loop
    _id := gen_random_uuid();
    _org := case who when 'far' then org_b else org_a end;
    insert into public.access_requests (org_id, name, email, status)
      values (_org, who, who || '@dates.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@dates.example.test');
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (_org, case who when 'far' then grp_b else grp end, _id, case when who in ('lea', 'far') then 'leader' else 'member' end)
      on conflict do nothing;
    insert into ids values (who, _id);
  end loop;
  -- The sign-up trigger already seats each new person in the group as a member, so the leader is set after.
  update public.group_members set role = 'leader' where profile_id in (pg_temp.id('lea'), pg_temp.id('far'));
  update public.profiles set role = 'admin' where id = pg_temp.id('adm');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, pg_temp.id('mgr'), 'teams');

  insert into public.teams (org_id, group_id, name, is_serving_role, join_requests_open)
    values (org_a, grp, 'Greeters', true, true) returning id into team;
  insert into public.teams (org_id, group_id, name, is_serving_role) values (org_b, grp_b, 'Org B team', true) returning id into team_b;
  insert into ids values ('team', team), ('team_b', team_b);
  insert into public.serving_team_settings (org_id, team_id, enabled) values (org_a, team, true), (org_b, team_b, true);
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, team, pg_temp.id('ava'), true),
    (org_a, team, pg_temp.id('mem'), false),
    (org_a, team, pg_temp.id('gone'), false),
    (org_a, team, pg_temp.id('left'), false),
    (org_a, team, pg_temp.id('pen'), false),
    (org_b, team_b, pg_temp.id('far'), true);
  update public.profiles set role = 'pending' where id = pg_temp.id('pen');

  foreach who in array array['mem', 'gone', 'left'] loop
    insert into public.serving_signups (org_id, team_id, service_date, created_by)
      values (org_a, team, current_date + 7 * (1 + array_position(array['mem', 'gone', 'left'], who)), pg_temp.id(who))
      returning id into s;
    insert into public.serving_signup_attendees (org_id, signup_id, profile_id) values (org_a, s, pg_temp.id(who));
    insert into ids values ('date_' || who, s);
  end loop;
  insert into public.serving_signups (org_id, team_id, service_date, created_by)
    values (org_b, team_b, current_date + 7, pg_temp.id('far')) returning id into s;
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id) values (org_b, s, pg_temp.id('far'));

  -- Taken off the team, and gone from the group: nothing removes their dates.
  delete from public.team_members where team_id = team and profile_id = pg_temp.id('gone');
  delete from public.group_members where group_id = grp and profile_id = pg_temp.id('left');
end $$;

-- What one query answers a person: its single value as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql into out;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- Runs one statement as a person: the rows it touched, or the SQLSTATE.
create function pg_temp.run_as(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    out := n::text;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- What a person reads of the team when they ask the server directly, as
-- "settings rows, sign-ups, people on them".
create function pg_temp.reads(_who text, _team text default 'team') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    $q$select concat_ws(' ',
         (select count(*) from public.serving_team_settings where team_id = %1$L),
         (select count(*) from public.serving_signups where team_id = %1$L),
         (select count(*) from public.serving_signup_attendees a
            join public.serving_signups s on s.id = a.signup_id where s.team_id = %1$L))$q$, pg_temp.id(_team)));
$$;
create function pg_temp.sees(_who text, _team text default 'team') returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.sees_team_dates(%L)', pg_temp.id(_team)));
$$;

select is_definer('public', 'sees_team_dates', array['uuid'], 'sees_team_dates is SECURITY DEFINER');
select ok(
  not has_function_privilege('anon', 'public.sees_team_dates(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.sees_team_dates(uuid)', 'execute'),
  'only a signed-in person may execute it');

-- ── Who is given the dates ──────────────────────────────────────────────────
select is(pg_temp.reads(who), '1 3 3', who || ' reads the team''s settings and every date')
from unnest(array['mem', 'ava', 'lea', 'mgr']) who;
select is(pg_temp.sees(who), 'true', who || ' sees the team''s dates')
from unnest(array['mem', 'ava', 'lea', 'mgr']) who;

select is(pg_temp.reads(who), '0 0 0', who || ' reads no settings and no date, and gets no error')
from unnest(array['adm', 'out', 'pen', 'far']) who;
select is(pg_temp.sees(who), 'false', who || ' does not see the team''s dates')
from unnest(array['adm', 'out', 'gone', 'left', 'pen', 'far']) who;

-- The reads an installed app version makes, for a person who may not see the dates.
select is(pg_temp.read_as('out', format(
    $q$select count(*) from (select team_id, enabled, schedule, window_weeks, date_from, date_to, extra_weeks, reminder_days, send_hour
         from public.serving_team_settings where team_id = %L) x$q$, pg_temp.id('team'))),
  '0', 'the settings read an installed app makes finds no row');
select is(pg_temp.read_as('out', format(
    $q$select count(*) from (select id, service_date, created_by, assigned_by from public.serving_signups
         where team_id = %L and service_date >= current_date order by service_date) x$q$, pg_temp.id('team'))),
  '0', 'and its read of the dates finds none');

-- ── A person's own date ─────────────────────────────────────────────────────
select is(pg_temp.reads('gone'), '0 1 1', 'a person taken off the team reads no settings and only the date they are on');
select is(pg_temp.read_as('gone', format('select count(*) from public.serving_signups where id = %L', pg_temp.id('date_gone'))),
  '1', 'which is their own');
select is(pg_temp.read_as('gone', format('select count(*) from public.serving_signups where id = %L', pg_temp.id('date_mem'))),
  '0', 'never another person''s');
select is(pg_temp.reads('left'), '0 0 0', 'a person who left the group reads nothing, not even their own date');
select is(pg_temp.run_as('left', format('delete from public.serving_signups where id = %L', pg_temp.id('date_left'))),
  '0', 'and removes nothing');

-- ── A request that waits, then an approval ──────────────────────────────────
select is(pg_temp.run_as('out', format('select public.team_join_request_ask(%L)', pg_temp.id('team'))), '1', 'out asks to join');
select is(pg_temp.reads('out'), '0 0 0', 'a person whose request waits reads no dates');
select is(pg_temp.read_as('ava', format(
    'select public.team_join_request_answer(%L, true)',
    (select id from public.team_join_requests where profile_id = pg_temp.id('out')))), 'approved', 'the team''s lead approves');
select is(pg_temp.reads('out'), '1 3 3', 'after approval they read every date');
delete from public.team_members where team_id = pg_temp.id('team') and profile_id = pg_temp.id('out');
select is(pg_temp.reads('out'), '0 0 0', 'and none again the moment they are taken off the team');

-- ── The rule does not depend on sign-ups being on ───────────────────────────
update public.serving_team_settings set enabled = false where team_id = pg_temp.id('team');
select is(pg_temp.reads('mem'), '1 3 3', 'with sign-ups off, a person on the team is still given the dates');
select is(pg_temp.reads('adm'), '0 0 0', 'and a person who may not see them still is not');
update public.serving_team_settings set enabled = true where team_id = pg_temp.id('team');

-- ── Another church ──────────────────────────────────────────────────────────
select is(pg_temp.reads('far', 'team_b'), '1 1 1', 'the other church reads its own team''s dates');
select is(pg_temp.reads(who, 'team_b'), '0 0 0', who || ' reads nothing of another church''s team')
from unnest(array['lea', 'mgr', 'mem']) who;

-- ── Taking a person off a date ──────────────────────────────────────────────
select is(pg_temp.run_as('gone', format('delete from public.serving_signups where id = %L', pg_temp.id('date_mem'))),
  '0', 'a person off the team removes nobody else''s date');
select is(pg_temp.run_as('adm', format('delete from public.serving_signups where id = %L', pg_temp.id('date_gone'))),
  '0', 'a church admin with no other role removes none');
savepoint by_lead;
select is(pg_temp.run_as('ava', format('delete from public.serving_signups where id = %L', pg_temp.id('date_gone'))),
  '1', 'the team''s lead takes the person who is off the team off their date');
rollback to by_lead;
savepoint by_leader;
select is(pg_temp.run_as('lea', format('delete from public.serving_signups where id = %L', pg_temp.id('date_gone'))),
  '1', 'so does a leader');
rollback to by_leader;
select is(pg_temp.run_as('mgr', format('delete from public.serving_signups where id = %L', pg_temp.id('date_gone'))),
  '1', 'and so does someone with Manage teams');

select * from finish();
rollback;
