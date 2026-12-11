-- Team permissions suite: the team_permissions table, the team arm of
-- has_group_permission(), and the rule that keeps a team from becoming a way
-- to hand out permissions. Pins that another church reads and writes nothing;
-- that a member holds a team's permissions exactly while they are on it, on top
-- of their own; that only the group's leader changes the roster or the
-- permissions of a team that carries any (Manage teams, a team lead and a
-- church admin are each refused); and that every such change leaves exactly
-- one row in role_changes.
--
-- Run locally (rollback-safe):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/team_permissions_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(103);

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated, anon;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;
create function pg_temp.who(_id uuid) returns text language sql stable as $$
  select coalesce((select key from fx where id = _id), '-');
$$;

-- The claims alone name the actor: auth.uid() reads them under any role.
create function pg_temp.claims(_who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    case when _who is null then '' else json_build_object('sub', _who, 'role', 'authenticated')::text end, true);
end $$;

-- Runs the statement as the person, under RLS: rows:<n> or the SQLSTATE.
create function pg_temp.run(_who uuid, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.claims(_who);
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

-- The teams whose permissions the person can read.
create function pg_temp.reads(_who uuid, _role text default 'authenticated') returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.claims(_who);
  execute format('set local role %I', _role);
  begin
    select coalesce(string_agg(distinct pg_temp.who(team_id), ' ' order by pg_temp.who(team_id)), 'none') into r
    from public.team_permissions;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

create function pg_temp.has(_who uuid, _group text, _permission public.group_permission) returns boolean
  language plpgsql as $$
declare r boolean;
begin
  perform pg_temp.claims(_who);
  set local role authenticated;
  r := public.has_group_permission(pg_temp.fx(_group), _permission);
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

-- What the app is told the person holds, as group/permission.
create function pg_temp.mine(_who uuid) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.claims(_who);
  set local role authenticated;
  select coalesce(string_agg(pg_temp.who(group_id) || '/' || permission, ' ' order by pg_temp.who(group_id), permission), 'none')
    into r from public.my_group_permissions(pg_temp.fx('org_a'));
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

-- An event written under RLS by the person, then undone.
create function pg_temp.adds_event(_who uuid, _group text) returns text language plpgsql as $$
declare r text;
begin
  r := pg_temp.run(_who, format(
    $q$ insert into public.events (group_id, title, start_time) values (%L, 'Team permissions probe', now()) $q$,
    pg_temp.fx(_group)));
  delete from public.events where title = 'Team permissions probe';
  return r;
end $$;

create function pg_temp.seat(_who uuid, _team text, _person text) returns text language sql as $$
  select pg_temp.run(_who, format(
    $q$ insert into public.team_members (team_id, profile_id, assigned_by) values (%L, %L, %L) $q$,
    pg_temp.fx(_team), pg_temp.fx(_person), _who));
$$;
create function pg_temp.unseat(_who uuid, _team text, _person text) returns text language sql as $$
  select pg_temp.run(_who, format(
    $q$ delete from public.team_members where team_id = %L and profile_id = %L $q$,
    pg_temp.fx(_team), pg_temp.fx(_person)));
$$;
create function pg_temp.give(_who uuid, _team text, _group text, _permission text) returns text language sql as $$
  select pg_temp.run(_who, format(
    $q$ insert into public.team_permissions (team_id, group_id, permission, granted_by) values (%L, %L, %L, %L) $q$,
    pg_temp.fx(_team), pg_temp.fx(_group), _permission, _who));
$$;
create function pg_temp.take_back(_who uuid, _team text, _permission text) returns text language sql as $$
  select pg_temp.run(_who, format(
    $q$ delete from public.team_permissions where team_id = %L and permission = %L $q$,
    pg_temp.fx(_team), _permission));
$$;

-- Whether this transaction holds the group's role-change lock.
create function pg_temp.locked(_group uuid) returns boolean language sql as $$
  select exists (
    select 1 from pg_catalog.pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
      and ((l.classid::bigint << 32) | l.objid::bigint)
        = hashtextextended('public.role_changes:prayer_team:' || _group::text, 0));
$$;

-- Every row recorded since the last call, as
-- change[/permission]:person>actor@group#team, then cleared.
create function pg_temp.take() returns text language plpgsql as $$
declare r text;
begin
  select coalesce(string_agg(x, ' ' order by x), 'none') into r
  from (
    select change || coalesce('/' || permission::text, '') || ':' || pg_temp.who(profile_id)
        || '>' || pg_temp.who(actor_id) || '@' || pg_temp.who(group_id) || '#' || coalesce(team_name, '-') as x
    from public.role_changes
    where org_id in (pg_temp.fx('org_a'), pg_temp.fx('org_b'))
  ) rows;
  delete from public.role_changes where org_id in (pg_temp.fx('org_a'), pg_temp.fx('org_b'));
  return r;
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A: admin is the church admin and in no group. lead leads G1 and G2. In
-- G1, mgr holds only Manage teams; sam, pat and kim are members; ned is
-- pending. sam is in G2 as well. Org B: owner_b leads GB and bea is a member.
do $$
declare
  org_a uuid;
  org_b uuid;
  _person text;
  _id uuid;
begin
  org_a := public.provision_organization('Team Permissions Org A', 'admin@team-permissions.example.test');
  org_b := public.provision_organization('Team Permissions Org B', 'owner-b@team-permissions.example.test');
  insert into fx values ('org_a', org_a), ('org_b', org_b);

  foreach _person in array array['admin', 'lead', 'mgr', 'sam', 'pat', 'kim', 'ned', 'owner-b', 'bea'] loop
    _id := gen_random_uuid();
    if _person not in ('admin', 'owner-b') then
      insert into public.access_requests (org_id, name, email, status)
        values (case when _person = 'bea' then org_b else org_a end, _person,
          _person || '@team-permissions.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _person || '@team-permissions.example.test');
    insert into fx values (replace(_person, '-', '_'), _id);
  end loop;

  insert into fx values ('g1', gen_random_uuid()), ('g2', gen_random_uuid()), ('gb', gen_random_uuid()),
    ('events', gen_random_uuid()), ('setup', gen_random_uuid()), ('far', gen_random_uuid()),
    ('tb', gen_random_uuid()), ('rec', gen_random_uuid()), ('spare', gen_random_uuid());
  insert into public.groups (id, org_id, name) values
    (pg_temp.fx('g1'), org_a, 'G1'), (pg_temp.fx('g2'), org_a, 'G2'), (pg_temp.fx('gb'), org_b, 'GB');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, pg_temp.fx('g1'), pg_temp.fx('lead'), 'leader'),
    (org_a, pg_temp.fx('g2'), pg_temp.fx('lead'), 'leader'),
    (org_a, pg_temp.fx('g1'), pg_temp.fx('mgr'), 'member'),
    (org_a, pg_temp.fx('g1'), pg_temp.fx('sam'), 'member'),
    (org_a, pg_temp.fx('g2'), pg_temp.fx('sam'), 'member'),
    (org_a, pg_temp.fx('g1'), pg_temp.fx('pat'), 'member'),
    (org_a, pg_temp.fx('g1'), pg_temp.fx('kim'), 'member'),
    (org_a, pg_temp.fx('g1'), pg_temp.fx('ned'), 'member'),
    (org_b, pg_temp.fx('gb'), pg_temp.fx('owner_b'), 'leader'),
    (org_b, pg_temp.fx('gb'), pg_temp.fx('bea'), 'member');
  update public.profiles set role = 'pending' where id = pg_temp.fx('ned');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, pg_temp.fx('g1'), pg_temp.fx('mgr'), 'teams');
  insert into public.teams (id, org_id, group_id, name) values
    (pg_temp.fx('events'), org_a, pg_temp.fx('g1'), 'Events'),
    (pg_temp.fx('setup'), org_a, pg_temp.fx('g1'), 'Setup'),
    (pg_temp.fx('rec'), org_a, pg_temp.fx('g1'), 'Welcome'),
    (pg_temp.fx('spare'), org_a, pg_temp.fx('g1'), 'Spare'),
    (pg_temp.fx('far'), org_a, pg_temp.fx('g2'), 'Far'),
    (pg_temp.fx('tb'), org_b, pg_temp.fx('gb'), 'Other church');
end $$;

select is(
  (select string_agg(role, ',' order by email) from public.profiles
     where id in (pg_temp.fx('admin'), pg_temp.fx('mgr'), pg_temp.fx('ned'), pg_temp.fx('owner_b'))),
  'admin,member,pending,admin', 'non-vacuity: a church admin, a member, a pending person and another church''s admin');
select is(pg_temp.mine(pg_temp.fx('mgr')), 'g1/teams', 'non-vacuity: mgr holds Manage teams in G1 and nothing else');

-- ── 1. Shape and grants ─────────────────────────────────────────────────────
select ok(
  (select pg_get_expr(d.adbin, d.adrelid) in ('app_current_org_id()', 'public.app_current_org_id()')
     from pg_catalog.pg_attrdef d
     join pg_catalog.pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
     where d.adrelid = 'public.team_permissions'::regclass and a.attname = 'org_id'),
  'team_permissions.org_id defaults to app_current_org_id()');
select col_not_null('public', 'team_permissions', 'org_id', 'team_permissions.org_id is NOT NULL');
select ok(
  (select relrowsecurity from pg_catalog.pg_class where oid = 'public.team_permissions'::regclass),
  'team_permissions has row level security on');
select ok(
  not has_table_privilege('anon', 'public.team_permissions', 'select')
  and not has_table_privilege('anon', 'public.team_permissions', 'insert')
  and not has_table_privilege('authenticated', 'public.team_permissions', 'update')
  and not has_table_privilege('authenticated', 'public.team_permissions', 'truncate'),
  'anon holds nothing on team_permissions and authenticated cannot update it');
select ok(
  not has_function_privilege('anon', 'public.has_group_permission(uuid, public.group_permission)', 'execute')
  and not has_function_privilege('anon', 'public.can_change_team_members(uuid, boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.has_group_permission(uuid, public.group_permission)', 'execute')
  and has_function_privilege('authenticated', 'public.can_change_team_members(uuid, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.teams_permission_team_guard()', 'execute'),
  'replacing the two helpers kept their grants, and no client can execute the delete guard');
select ok(
  (select provolatile = 'v' from pg_proc where oid = 'public.can_change_team_members(uuid, boolean)'::regprocedure)
  and exists (
    select 1 from pg_trigger
    where tgrelid = 'public.team_permissions'::regclass and tgname = 'team_permissions_hold_team'
      and tgtype & 2 = 2 and tgtype & 4 = 4)
  and not has_function_privilege('authenticated', 'public.team_permissions_hold_team()', 'execute'),
  'the roster check reads committed rows and a permission being given takes the team lock first, so a seat cannot slip in beside it');

-- ── 2. Another church ───────────────────────────────────────────────────────
select is(pg_temp.give(pg_temp.fx('lead'), 'events', 'g1', 'calendar'), 'rows:1',
  'a leader gives a team of their group a permission');
select is(pg_temp.give(pg_temp.fx('owner_b'), 'tb', 'gb', 'calendar'), 'rows:1',
  'and so does the other church''s leader, for their own team');

select is(pg_temp.reads(pg_temp.fx('owner_b')) || ',' || pg_temp.reads(pg_temp.fx('bea')), 'tb,tb',
  'the other church''s leader and member read only their own church''s team permissions');
select is(
  pg_temp.reads(pg_temp.fx('admin')) || ',' || pg_temp.reads(pg_temp.fx('lead')) || ',' || pg_temp.reads(pg_temp.fx('sam')),
  'events,events,events', 'the church admin, the leader and a member of the group read the group''s');
select is(pg_temp.reads(pg_temp.fx('ned')) || ',' || pg_temp.reads(null, 'anon'), 'none,42501',
  'a pending person reads nothing and anon is refused');

select is(
  pg_temp.give(pg_temp.fx('owner_b'), 'setup', 'g1', 'members')
  || ',' || pg_temp.run(pg_temp.fx('owner_b'), format(
    $q$ insert into public.team_permissions (org_id, team_id, group_id, permission, granted_by) values (%L, %L, %L, 'members', %L) $q$,
    pg_temp.fx('org_a'), pg_temp.fx('setup'), pg_temp.fx('g1'), pg_temp.fx('owner_b')))
  || ',' || pg_temp.give(pg_temp.fx('bea'), 'setup', 'g1', 'members'),
  '42501,42501,42501', 'nobody in another church can give a team here a permission, under either org id');
select is(
  pg_temp.take_back(pg_temp.fx('owner_b'), 'events', 'calendar')
  || ',' || pg_temp.run(pg_temp.fx('owner_b'), $q$ update public.team_permissions set granted_at = now() $q$),
  'rows:0,42501', 'and cannot take one away or change one');
select is((select count(*)::int from public.team_permissions where team_id = pg_temp.fx('events')), 1,
  'the permission is still there');
select throws_ok(
  format($q$ insert into public.team_permissions (org_id, team_id, group_id, permission) values (%L, %L, %L, 'members') $q$,
    pg_temp.fx('org_b'), pg_temp.fx('setup'), pg_temp.fx('g1')),
  '23503', null, 'a row cannot name a team of another church');
select throws_ok(
  format($q$ insert into public.team_permissions (org_id, team_id, group_id, permission) values (%L, %L, %L, 'members') $q$,
    pg_temp.fx('org_a'), pg_temp.fx('setup'), pg_temp.fx('g2')),
  '23503', null, 'or a group the team is not in');
insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_b'), pg_temp.fx('tb'), pg_temp.fx('bea'));
select ok(
  pg_temp.has(pg_temp.fx('bea'), 'gb', 'calendar')
  and not pg_temp.has(pg_temp.fx('bea'), 'g1', 'calendar')
  and not pg_temp.has(pg_temp.fx('owner_b'), 'g1', 'calendar'),
  'a seat on a team in one church gives nothing in another');

-- ── 3. Inherited ────────────────────────────────────────────────────────────
select ok(not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'a member who is not on the team does not hold its permission');
select is(pg_temp.adds_event(pg_temp.fx('sam'), 'g1'), '42501', 'and cannot add an event');

select is(pg_temp.seat(pg_temp.fx('lead'), 'events', 'sam'), 'rows:1', 'the leader adds them to the team');
select ok(pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'now they hold the team''s permission');
select is(pg_temp.mine(pg_temp.fx('sam')), 'g1/calendar', 'the app is told so, and told nothing more');
select is(pg_temp.adds_event(pg_temp.fx('sam'), 'g1'), 'rows:1', 'and they can add an event');
select ok(
  not pg_temp.has(pg_temp.fx('sam'), 'g1', 'announcements')
  and not pg_temp.has(pg_temp.fx('sam'), 'g2', 'calendar'),
  'they hold no other permission, and none in another group they are in');
select is(pg_temp.adds_event(pg_temp.fx('sam'), 'g2'), '42501', 'so they cannot add an event to the other group');

insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_a'), pg_temp.fx('events'), pg_temp.fx('ned'));
select ok(not pg_temp.has(pg_temp.fx('ned'), 'g1', 'calendar'), 'a pending person on the team holds nothing');
delete from public.team_members where team_id = pg_temp.fx('events') and profile_id = pg_temp.fx('ned');

-- ── 4. Losing them ──────────────────────────────────────────────────────────
select is(pg_temp.unseat(pg_temp.fx('lead'), 'events', 'sam'), 'rows:1', 'the leader removes them from the team');
select ok(not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'the permission goes with the seat');
select is(pg_temp.adds_event(pg_temp.fx('sam'), 'g1'), '42501', 'and they can no longer add an event');

select is(pg_temp.seat(pg_temp.fx('lead'), 'events', 'sam'), 'rows:1', 'back on the team');
select is(pg_temp.take_back(pg_temp.fx('lead'), 'events', 'calendar'), 'rows:1', 'the leader takes the permission from the team');
select ok(not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'its members lose it');
select is(pg_temp.give(pg_temp.fx('lead'), 'events', 'g1', 'calendar'), 'rows:1', 'given again');

-- Additive: a tick of their own outlives the seat.
insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam'), 'calendar');
select is(pg_temp.unseat(pg_temp.fx('lead'), 'events', 'sam'), 'rows:1', 'someone who also holds the permission directly leaves the team');
select ok(pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'and keeps it');
delete from public.group_member_permissions where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('sam');
select ok(not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'until that is taken too');

-- Leaving the group leaves its teams.
select is(pg_temp.seat(pg_temp.fx('lead'), 'events', 'sam'), 'rows:1', 'on the team once more');
select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ delete from public.group_members where group_id = %L and profile_id = %L $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'))),
  'rows:1', 'the leader removes them from the group');
select ok(
  not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar')
  and not exists (select 1 from public.team_members where team_id = pg_temp.fx('events') and profile_id = pg_temp.fx('sam')),
  'which takes the seat and the permission');
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam'), 'member');
select ok(not pg_temp.has(pg_temp.fx('sam'), 'g1', 'calendar'), 'joining the group again does not bring it back');

-- ── 5. No back door ─────────────────────────────────────────────────────────
-- Events carries Calendar. pat is its team lead and sam is on it.
insert into public.team_members (org_id, team_id, profile_id, is_leader) values
  (pg_temp.fx('org_a'), pg_temp.fx('events'), pg_temp.fx('pat'), true),
  (pg_temp.fx('org_a'), pg_temp.fx('events'), pg_temp.fx('sam'), false);

select is(pg_temp.seat(pg_temp.fx('mgr'), 'setup', 'kim'), 'rows:1',
  'positive control: Manage teams adds someone to a team that carries no permissions');
select is(
  pg_temp.seat(pg_temp.fx('mgr'), 'events', 'kim') || ',' || pg_temp.seat(pg_temp.fx('mgr'), 'events', 'mgr'),
  '42501,42501', 'Manage teams cannot add anyone, themselves included, to a team that carries permissions');
select ok(not pg_temp.has(pg_temp.fx('mgr'), 'g1', 'calendar'), 'so they did not give themselves its permission');
select is(
  pg_temp.unseat(pg_temp.fx('mgr'), 'events', 'sam')
  || ',' || pg_temp.run(pg_temp.fx('mgr'), format(
    $q$ update public.team_members set is_leader = true where team_id = %L and profile_id = %L $q$,
    pg_temp.fx('events'), pg_temp.fx('sam'))),
  'rows:0,rows:0', 'and cannot remove a member of it or change who leads it');
select is(
  pg_temp.give(pg_temp.fx('mgr'), 'setup', 'g1', 'members') || ',' || pg_temp.give(pg_temp.fx('mgr'), 'events', 'g1', 'members'),
  '42501,42501', 'Manage teams cannot give a team permissions');
select is(pg_temp.take_back(pg_temp.fx('mgr'), 'events', 'calendar'), 'rows:0', 'or take a team''s permission');
select is(
  pg_temp.run(pg_temp.fx('mgr'), format($q$ delete from public.teams where id = %L $q$, pg_temp.fx('events'))),
  'TP001', 'Manage teams cannot delete a team that carries permissions');
select is(
  (select count(*)::int from public.teams where id = pg_temp.fx('events'))
  + (select count(*)::int from public.team_members where team_id = pg_temp.fx('events'))
  + (select count(*)::int from public.team_permissions where team_id = pg_temp.fx('events')),
  4, 'the team, its two members and its permission are all still there');

select is(
  pg_temp.seat(pg_temp.fx('pat'), 'events', 'kim') || ',' || pg_temp.unseat(pg_temp.fx('pat'), 'events', 'sam'),
  '42501,rows:0', 'its team lead cannot add or remove a member');
select is(
  pg_temp.seat(pg_temp.fx('admin'), 'events', 'kim') || ',' || pg_temp.unseat(pg_temp.fx('admin'), 'events', 'sam')
  || ',' || pg_temp.give(pg_temp.fx('admin'), 'events', 'g1', 'members'),
  '42501,rows:0,42501', 'a church admin who does not lead the group cannot change its roster or its permissions');
select is(
  pg_temp.seat(pg_temp.fx('sam'), 'events', 'kim') || ',' || pg_temp.unseat(pg_temp.fx('sam'), 'events', 'sam'),
  '42501,rows:0', 'a member of it cannot add anyone or leave it on their own');

-- The team cannot be moved to a group where the permission would follow it.
select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ update public.teams set group_id = %L where id = %L $q$, pg_temp.fx('g2'), pg_temp.fx('events'))),
  '23503', 'even a leader of both groups cannot move a team that carries permissions to another group');

-- A team that carries Manage teams does not let its members change its roster.
select is(pg_temp.give(pg_temp.fx('lead'), 'setup', 'g1', 'teams'), 'rows:1', 'the leader gives the Setup team Manage teams');
select ok(pg_temp.has(pg_temp.fx('kim'), 'g1', 'teams'), 'kim, who is on it, now manages teams');
select is(
  pg_temp.seat(pg_temp.fx('kim'), 'setup', 'pat') || ',' || pg_temp.seat(pg_temp.fx('kim'), 'events', 'kim')
  || ',' || pg_temp.seat(pg_temp.fx('mgr'), 'setup', 'pat'),
  '42501,42501,42501', 'but nobody with Manage teams, from the team or their own, can add to a team that carries permissions');
select is(pg_temp.seat(pg_temp.fx('kim'), 'spare', 'pat'), 'rows:1',
  'positive control: kim still manages a team that carries none');
select is(
  pg_temp.run(pg_temp.fx('kim'), format($q$ delete from public.teams where id = %L $q$, pg_temp.fx('spare'))),
  'rows:1', 'and Manage teams still deletes such a team');

-- The leader does all of it.
select is(
  pg_temp.seat(pg_temp.fx('lead'), 'events', 'kim')
  || ',' || pg_temp.run(pg_temp.fx('lead'), format(
    $q$ update public.team_members set is_leader = true where team_id = %L and profile_id = %L $q$,
    pg_temp.fx('events'), pg_temp.fx('kim')))
  || ',' || pg_temp.unseat(pg_temp.fx('lead'), 'events', 'kim')
  || ',' || pg_temp.give(pg_temp.fx('lead'), 'events', 'g1', 'lessons')
  || ',' || pg_temp.take_back(pg_temp.fx('lead'), 'events', 'lessons'),
  'rows:1,rows:1,rows:1,rows:1,rows:1',
  'the group leader adds, changes and removes a member of it, and gives and takes its permissions');

-- Deleting it: the leader or a church admin.
select is(
  pg_temp.run(pg_temp.fx('admin'), format($q$ delete from public.teams where id = %L $q$, pg_temp.fx('setup'))),
  'rows:1', 'a church admin deletes a team that carries permissions');
select ok(not pg_temp.has(pg_temp.fx('kim'), 'g1', 'teams'), 'and its members lose them');
select is(
  pg_temp.run(pg_temp.fx('lead'), format($q$ delete from public.teams where id = %L $q$, pg_temp.fx('events'))),
  'rows:1', 'the group leader deletes one too');
select is((select count(*)::int from public.team_permissions where org_id = pg_temp.fx('org_a')), 0,
  'which removes its permissions');

-- ── 6. The record ───────────────────────────────────────────────────────────
select ok(pg_temp.take() is not null, 'clear what the sections above recorded');

select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ insert into public.team_permissions (team_id, group_id, permission, granted_by)
        values (%1$L, %2$L, 'calendar', %3$L), (%1$L, %2$L, 'lessons', %3$L) $q$,
    pg_temp.fx('rec'), pg_temp.fx('g1'), pg_temp.fx('lead'))),
  'rows:2', 'a leader gives a team with nobody on it two permissions in one write');
select is(pg_temp.take(),
  'team_permission_added/calendar:->lead@g1#Welcome team_permission_added/lessons:->lead@g1#Welcome',
  'each is one row about the team, naming the leader');
select ok(pg_temp.locked(pg_temp.fx('g1')) and not pg_temp.locked(pg_temp.fx('g2')),
  'giving a team a permission locks its group and no other');
-- G1 was written to above, so its lock proves nothing about this trigger: G2 was not.
select is(pg_temp.give(pg_temp.fx('lead'), 'far', 'g2', 'lessons'), 'rows:1', 'the leader gives a team of the untouched G2 a permission');
select ok(pg_temp.locked(pg_temp.fx('g2')), 'which takes that group''s lock');
select is(pg_temp.take_back(pg_temp.fx('lead'), 'far', 'lessons'), 'rows:1', 'and takes it back');
select is(pg_temp.take(), 'team_permission_added/lessons:->lead@g2#Far team_permission_removed/lessons:->lead@g2#Far',
  'both recorded about that team');

select is(pg_temp.seat(pg_temp.fx('lead'), 'rec', 'sam'), 'rows:1', 'the leader adds someone to it');
select is(pg_temp.take(), 'team_joined:sam>lead@g1#Welcome', 'joining a team that carries permissions is recorded');

update public.team_members set is_leader = true where team_id = pg_temp.fx('rec') and profile_id = pg_temp.fx('sam');
select is(pg_temp.seat(pg_temp.fx('mgr'), 'far', 'sam'), '42501', 'mgr has no say over a team of another group');
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org_a'), pg_temp.fx('far'), pg_temp.fx('sam'));
select is(pg_temp.take(), 'none', 'a team lead change, and a seat on a team that carries none, are not recorded');

select is(pg_temp.take_back(pg_temp.fx('lead'), 'rec', 'lessons'), 'rows:1', 'the leader takes one of the two');
select is(pg_temp.take(), 'team_permission_removed/lessons:->lead@g1#Welcome',
  'one row about the team; its members still get the other, so none about them');

select is(pg_temp.take_back(pg_temp.fx('lead'), 'rec', 'calendar'), 'rows:1', 'then the last');
select is(pg_temp.take(), 'team_left:sam>lead@g1#Welcome team_permission_removed/calendar:->lead@g1#Welcome',
  'a team losing its last permission records each member no longer getting any from it');

select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ insert into public.team_permissions (team_id, group_id, permission, granted_by)
        values (%1$L, %2$L, 'calendar', %3$L), (%1$L, %2$L, 'members', %3$L) $q$,
    pg_temp.fx('rec'), pg_temp.fx('g1'), pg_temp.fx('lead'))),
  'rows:2', 'the leader gives the team, with someone on it, two permissions at once');
select is(pg_temp.take(),
  'team_joined:sam>lead@g1#Welcome team_permission_added/calendar:->lead@g1#Welcome team_permission_added/members:->lead@g1#Welcome',
  'a team''s first permissions record each member once, however many came in the write');

select is(pg_temp.give(pg_temp.fx('lead'), 'rec', 'g1', 'giving'), 'rows:1', 'a third permission');
select is(pg_temp.take(), 'team_permission_added/giving:->lead@g1#Welcome', 'is one row about the team and none about its members');

-- Clearing the giver changes nobody's permissions.
update public.team_permissions set granted_by = null where team_id = pg_temp.fx('rec');
select is(pg_temp.take(), 'none', 'clearing who gave a permission is not recorded');

-- A write with no signed-in person names the giver the row carries.
insert into public.team_members (org_id, team_id, profile_id, assigned_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('rec'), pg_temp.fx('pat'), pg_temp.fx('admin'));
select is(pg_temp.take(), 'team_joined:pat>admin@g1#Welcome', 'a service write that names who added the member records them');

select is(pg_temp.unseat(pg_temp.fx('lead'), 'rec', 'pat'), 'rows:1', 'the leader removes a member');
select is(pg_temp.take(), 'team_left:pat>lead@g1#Welcome', 'leaving a team that carries permissions is recorded');

-- Leaving the group leaves the team.
insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_a'), pg_temp.fx('rec'), pg_temp.fx('pat'));
select pg_temp.claims(pg_temp.fx('lead'));
delete from public.group_members where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('pat');
select pg_temp.claims(null);

-- The record is the church admin's alone, team rows included.
select is(
  pg_temp.run(pg_temp.fx('admin'), $q$ select 1 from public.role_changes where team_name is not null $q$),
  'rows:2', 'non-vacuity: the church admin reads the two team rows just recorded');
select is(
  (select pg_temp.run(pg_temp.fx('lead'), $q$ select 1 from public.role_changes $q$)
    || ',' || pg_temp.run(pg_temp.fx('owner_b'), format(
      $q$ select 1 from public.role_changes where org_id = %L $q$, pg_temp.fx('org_a')))),
  'rows:0,rows:0', 'a leader and another church''s admin read no team rows');
select is(pg_temp.take(), 'team_joined:pat>-@g1#Welcome team_left:pat>lead@g1#Welcome',
  'a member removed from the group is recorded leaving the team');
select throws_ok(
  format($q$ insert into public.role_changes (org_id, group_id, profile_id, change, permission, team_name)
             values (%L, %L, %L, 'team_permission_added', 'calendar', 'Welcome') $q$,
    pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam')),
  '23514', null, 'a row about a team''s permission names no person');
select throws_ok(
  format($q$ insert into public.role_changes (org_id, group_id, profile_id, change) values (%L, %L, %L, 'team_joined') $q$,
    pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam')),
  '23514', null, 'and a row about a team names the team');
select throws_ok(
  format($q$ update public.teams set name = '  ' where id = %L $q$, pg_temp.fx('rec')),
  '23514', null, 'a team cannot be given a blank name, which the record would show as no team');

-- Deleting the team: one row a person and one a permission, whichever cascade runs first.
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('pat'), 'member');
insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_a'), pg_temp.fx('rec'), pg_temp.fx('pat'));
select is(pg_temp.take(), 'team_joined:pat>-@g1#Welcome', 'pat is back on the team');
select is(
  pg_temp.run(pg_temp.fx('lead'), format($q$ delete from public.teams where id = %L $q$, pg_temp.fx('rec'))),
  'rows:1', 'the leader deletes the team');
select is(
  (select count(*)::int from public.role_changes where org_id = pg_temp.fx('org_a') and team_id = pg_temp.fx('rec')),
  5, 'the rows outlive the team and keep its id: history, not a reference');
select is(pg_temp.take(),
  'team_left:pat>lead@g1#Welcome team_left:sam>lead@g1#Welcome'
  || ' team_permission_removed/calendar:->lead@g1#Welcome team_permission_removed/giving:->lead@g1#Welcome'
  || ' team_permission_removed/members:->lead@g1#Welcome',
  'deleting a team that carries permissions records each member and each permission exactly once, with its name kept');

-- ── 7. Deleting a group or a person ─────────────────────────────────────────
insert into public.team_permissions (org_id, team_id, group_id, permission) values
  (pg_temp.fx('org_a'), pg_temp.fx('far'), pg_temp.fx('g2'), 'lessons');
select is(pg_temp.take(), 'team_joined:sam>-@g2#Far team_permission_added/lessons:->-@g2#Far',
  'a service write that gives a team its first permission records the team and its member, with no actor');
insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_b'), pg_temp.fx('tb'), pg_temp.fx('owner_b'));
select is(
  (select count(*)::int from public.role_changes where org_id = pg_temp.fx('org_b')),
  1, 'non-vacuity: the other church has a row about its team');
delete from public.groups where id = pg_temp.fx('gb');
select is(
  (select count(*)::int from public.role_changes where org_id = pg_temp.fx('org_b')),
  0, 'deleting a group records nothing and takes its rows with it');

delete from auth.users where id = pg_temp.fx('sam');
select is(pg_temp.take(), 'none', 'deleting a person records nothing: the rows about them go with them');
select is((select count(*)::int from public.team_permissions where team_id = pg_temp.fx('far')), 1,
  'and the team keeps its permission');

select * from finish();
rollback;
