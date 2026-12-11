-- Role changes suite: the role_changes table and the triggers that are its
-- only writers. Pins that each leader, permission and prayer-team change
-- leaves exactly one row naming the person, the group and who did it; that
-- changes which are not role changes (a plain member, another team, a
-- cascade from deleting a group or a person) leave none; and that only the
-- church's own admins can read the record and no client can write it.
--
-- Run locally (rollback-safe):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/role_changes_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(56);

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

-- The groups of the rows of the record the person can read.
create function pg_temp.reads(_who uuid, _role text default 'authenticated') returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.claims(_who);
  execute format('set local role %I', _role);
  begin
    select coalesce(string_agg(pg_temp.who(group_id), ' ' order by pg_temp.who(group_id)), 'none') into r
    from public.role_changes;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

-- Whether this transaction holds the group's prayer team lock.
create function pg_temp.locked(_group uuid) returns boolean language sql as $$
  select exists (
    select 1 from pg_catalog.pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1
      and ((l.classid::bigint << 32) | l.objid::bigint)
        = hashtextextended('public.role_changes:prayer_team:' || _group::text, 0));
$$;

-- Every row recorded since the last call, as change[/permission]:person>actor@group,
-- then cleared so the next step reads only its own.
create function pg_temp.take() returns text language plpgsql as $$
declare r text;
begin
  select coalesce(string_agg(x, ' ' order by x), 'none') into r
  from (
    select change || coalesce('/' || permission::text, '') || ':' || pg_temp.who(profile_id)
        || '>' || pg_temp.who(actor_id) || '@' || pg_temp.who(group_id) as x
    from public.role_changes
    where org_id in (pg_temp.fx('org_a'), pg_temp.fx('org_b'))
  ) rows;
  delete from public.role_changes where org_id in (pg_temp.fx('org_a'), pg_temp.fx('org_b'));
  return r;
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A: admin is the church admin and in no group. lead leads G1 and G2;
-- sam, pat and kim are members of G1; ned signed up and is pending. Org B:
-- owner_b leads GB. Users are made before any group so the one-group signup
-- enrolment never fires.
do $$
declare
  org_a uuid;
  org_b uuid;
  _person text;
  _id uuid;
begin
  org_a := public.provision_organization('Role Changes Org A', 'admin@role-changes.example.test');
  org_b := public.provision_organization('Role Changes Org B', 'owner-b@role-changes.example.test');
  insert into fx values ('org_a', org_a), ('org_b', org_b);

  foreach _person in array array['admin', 'lead', 'sam', 'pat', 'kim', 'ned', 'owner-b'] loop
    _id := gen_random_uuid();
    if _person not in ('admin', 'owner-b') then
      insert into public.access_requests (org_id, name, email, status)
        values (org_a, _person, _person || '@role-changes.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _person || '@role-changes.example.test');
    insert into fx values (replace(_person, '-', '_'), _id);
  end loop;
  update public.profiles set role = 'pending' where id = pg_temp.fx('ned');

  insert into fx values ('g1', gen_random_uuid()), ('g2', gen_random_uuid()), ('gb', gen_random_uuid()),
    ('t1', gen_random_uuid()), ('t2', gen_random_uuid()), ('other_team', gen_random_uuid());
  insert into public.groups (id, org_id, name) values
    (pg_temp.fx('g1'), org_a, 'G1'), (pg_temp.fx('g2'), org_a, 'G2'), (pg_temp.fx('gb'), org_b, 'GB');
end $$;

select is(
  (select string_agg(role, ',' order by email) from public.profiles
     where id in (pg_temp.fx('admin'), pg_temp.fx('lead'), pg_temp.fx('ned'), pg_temp.fx('owner_b'))),
  'admin,member,pending,admin', 'non-vacuity: a church admin, a member, a pending person and another church''s admin');

-- ── 1. Shape and grants ─────────────────────────────────────────────────────
select ok(
  (select pg_get_expr(d.adbin, d.adrelid) in ('app_current_org_id()', 'public.app_current_org_id()')
     from pg_catalog.pg_attrdef d
     join pg_catalog.pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
     where d.adrelid = 'public.role_changes'::regclass and a.attname = 'org_id'),
  'role_changes.org_id defaults to app_current_org_id()');
select col_not_null('public', 'role_changes', 'org_id', 'role_changes.org_id is NOT NULL');
select ok(
  (select relrowsecurity from pg_catalog.pg_class where oid = 'public.role_changes'::regclass),
  'role_changes has row level security on');
select ok(
  not has_table_privilege('anon', 'public.role_changes', 'select')
  and not has_table_privilege('authenticated', 'public.role_changes', 'insert')
  and not has_table_privilege('authenticated', 'public.role_changes', 'update')
  and not has_table_privilege('authenticated', 'public.role_changes', 'delete'),
  'anon holds nothing on role_changes and authenticated cannot write it');
select ok(
  has_table_privilege('authenticated', 'public.role_changes', 'select'),
  'positive control: authenticated can select, so the policy decides who reads');
select is(
  (select count(*)::int from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'role\_change\_%'
       and (has_function_privilege('anon', p.oid, 'execute')
         or has_function_privilege('authenticated', p.oid, 'execute'))),
  0, 'no client role can execute a role_change function');
select is(
  (select count(*)::int from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'role\_change\_on\_%' and p.prosecdef),
  5, 'the five trigger functions are SECURITY DEFINER');
select throws_ok(
  format($q$ insert into public.role_changes (org_id, group_id, profile_id, change) values (%L, %L, %L, 'permission_added') $q$,
    pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam')),
  '23514', null, 'a permission change must name its permission');
select throws_ok(
  format($q$ insert into public.role_changes (org_id, group_id, profile_id, change) values (%L, %L, %L, 'leader_added') $q$,
    pg_temp.fx('org_a'), pg_temp.fx('gb'), pg_temp.fx('sam')),
  '23503', null, 'a row cannot name a group of another church');

-- ── 2. Leaders ──────────────────────────────────────────────────────────────
-- A write with no signed-in person and no recorded giver names nobody.
insert into public.group_members (org_id, group_id, profile_id, role) values
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('lead'), 'leader'),
  (pg_temp.fx('org_b'), pg_temp.fx('gb'), pg_temp.fx('owner_b'), 'leader');
select is(pg_temp.take(), 'leader_added:lead>-@g1 leader_added:owner_b>-@gb',
  'a leader row written with nobody signed in is recorded with no actor');
select is(
  (select count(*)::int from public.role_changes),
  (select count(*)::int from public.role_changes where org_id not in (pg_temp.fx('org_a'), pg_temp.fx('org_b'))),
  'take() clears this suite''s rows');

-- The same write naming who added them records that person.
insert into public.group_members (org_id, group_id, profile_id, role, added_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('g2'), pg_temp.fx('lead'), 'leader', pg_temp.fx('admin'));
select is(pg_temp.take(), 'leader_added:lead>admin@g2',
  'a service write that names who added the leader records them');

-- Plain members are not a role change.
insert into public.group_members (org_id, group_id, profile_id, role, added_by) values
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam'), 'member', pg_temp.fx('lead')),
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('pat'), 'member', pg_temp.fx('lead')),
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('kim'), 'member', pg_temp.fx('lead'));
delete from public.group_members where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('kim');
select is(pg_temp.take(), 'none', 'a plain member joining or leaving is not recorded');

select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ update public.group_members set role = 'leader' where group_id = %L and profile_id = %L $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'))),
  'rows:1', 'a leader promotes a member');
select is(pg_temp.take(), 'leader_added:sam>lead@g1', 'the promotion is recorded with the leader who did it');

-- An update that leaves the role alone is not a change.
update public.group_members set joined_at = now() where group_id = pg_temp.fx('g1');
select is(pg_temp.take(), 'none', 'an update that does not change the role is not recorded');

select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ update public.group_members set role = 'member' where group_id = %L and profile_id = %L $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'))),
  'rows:1', 'a leader demotes a leader');
select is(pg_temp.take(), 'leader_removed:sam>lead@g1', 'the demotion is recorded with the leader who did it');

-- Someone signed in to another church is nobody here.
select pg_temp.claims(pg_temp.fx('owner_b'));
update public.group_members set role = 'leader' where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('pat');
select pg_temp.claims(null);
select is(pg_temp.take(), 'leader_added:pat>-@g1', 'an actor from another church is never recorded');

-- A leader removed from the group stops being one.
select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ delete from public.group_members where group_id = %L and profile_id = %L $q$,
    pg_temp.fx('g1'), pg_temp.fx('pat'))),
  'rows:1', 'a leader removes another leader from the group');
select is(pg_temp.take(), 'leader_removed:pat>lead@g1', 'removing a leader from the group is recorded');

-- group_create() names its leader.
select pg_temp.claims(pg_temp.fx('admin'));
insert into fx select 'g3', public.group_create('G3', null, pg_temp.fx('sam'));
select pg_temp.claims(null);
select is(pg_temp.take(), 'leader_added:sam>admin@g3', 'group_create() records the leader it names and who made the group');

-- ── 3. Permissions ──────────────────────────────────────────────────────────
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('pat'), 'member');
select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ insert into public.group_member_permissions (group_id, profile_id, permission, granted_by)
        values (%1$L, %2$L, 'members', %3$L), (%1$L, %2$L, 'calendar', %3$L), (%1$L, %2$L, 'teams', %3$L) $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'), pg_temp.fx('lead'))),
  'rows:3', 'a leader gives a member three permissions in one write');
select is(pg_temp.take(),
  'permission_added/calendar:sam>lead@g1 permission_added/members:sam>lead@g1 permission_added/teams:sam>lead@g1',
  'each permission given is one row');

select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ delete from public.group_member_permissions where group_id = %L and profile_id = %L and permission = 'teams' $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'))),
  'rows:1', 'a leader takes one permission back');
select is(pg_temp.take(), 'permission_removed/teams:sam>lead@g1', 'the permission taken is recorded');

insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('pat'), 'giving', pg_temp.fx('lead'));
select is(pg_temp.take(), 'permission_added/giving:pat>lead@g1',
  'a service write that names who gave the permission records them');

-- Leaving the group takes the permissions with it.
select is(
  pg_temp.run(pg_temp.fx('lead'), format(
    $q$ delete from public.group_members where group_id = %L and profile_id = %L $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam'))),
  'rows:1', 'a leader removes a member who holds permissions');
select is(pg_temp.take(), 'permission_removed/calendar:sam>lead@g1 permission_removed/members:sam>lead@g1',
  'the permissions a removed member loses are recorded');

-- ── 4. The prayer team ──────────────────────────────────────────────────────
insert into public.group_members (org_id, group_id, profile_id, role) values
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam'), 'member'),
  (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('kim'), 'member');
insert into public.teams (id, org_id, group_id, name) values
  (pg_temp.fx('t1'), pg_temp.fx('org_a'), pg_temp.fx('g1'), 'Care team'),
  (pg_temp.fx('t2'), pg_temp.fx('org_a'), pg_temp.fx('g1'), 'Second team'),
  (pg_temp.fx('other_team'), pg_temp.fx('org_a'), pg_temp.fx('g1'), 'Setup team');
-- sam is on both teams, pat only on the second.
insert into public.team_members (org_id, team_id, profile_id) values
  (pg_temp.fx('org_a'), pg_temp.fx('t1'), pg_temp.fx('sam')),
  (pg_temp.fx('org_a'), pg_temp.fx('t2'), pg_temp.fx('sam')),
  (pg_temp.fx('org_a'), pg_temp.fx('t2'), pg_temp.fx('pat')),
  (pg_temp.fx('org_a'), pg_temp.fx('other_team'), pg_temp.fx('kim'));
select is(pg_temp.take(), 'none', 'joining a team that is not the prayer team is not recorded');

select pg_temp.claims(pg_temp.fx('lead'));
insert into public.group_settings (org_id, group_id, prayer_team_id, updated_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('t1'), pg_temp.fx('lead'));
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_joined:sam>lead@g1', 'naming the prayer team records each of its members joining');

select pg_temp.claims(pg_temp.fx('lead'));
insert into public.team_members (org_id, team_id, profile_id, assigned_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('t1'), pg_temp.fx('kim'), pg_temp.fx('lead'));
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_joined:kim>lead@g1', 'someone added to the prayer team is recorded');

insert into public.team_members (org_id, team_id, profile_id, assigned_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('other_team'), pg_temp.fx('sam'), pg_temp.fx('lead'));
update public.team_members set is_leader = true where team_id = pg_temp.fx('t1') and profile_id = pg_temp.fx('kim');
select is(pg_temp.take(), 'none', 'another team''s roster and a team lead change are not recorded');

select pg_temp.claims(pg_temp.fx('admin'));
delete from public.team_members where team_id = pg_temp.fx('t1') and profile_id = pg_temp.fx('kim');
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_left:kim>admin@g1', 'someone removed from the prayer team is recorded');

-- Switching teams: sam is on both and neither left nor joined.
select pg_temp.claims(pg_temp.fx('lead'));
update public.group_settings set prayer_team_id = pg_temp.fx('t2') where group_id = pg_temp.fx('g1');
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_joined:pat>lead@g1',
  'switching the prayer team records only the people whose place changed');

update public.group_settings set supper_club_enabled = true, prayer_team_id = pg_temp.fx('t2') where group_id = pg_temp.fx('g1');
select is(pg_temp.take(), 'none', 'saving the settings without changing the prayer team is not recorded');

-- Leaving the group leaves its teams.
select pg_temp.claims(pg_temp.fx('lead'));
delete from public.group_members where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('pat');
select pg_temp.claims(null);
select is(pg_temp.take(), 'permission_removed/giving:pat>lead@g1 prayer_team_left:pat>lead@g1',
  'a member removed from the group leaves the prayer team and loses their permissions');

select pg_temp.claims(pg_temp.fx('lead'));
update public.group_settings set prayer_team_id = null where group_id = pg_temp.fx('g1');
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_left:sam>lead@g1', 'turning the prayer team off records each member leaving');

-- Deleting the prayer team: one row a person, whichever cascade runs first.
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('pat'), 'member');
insert into public.team_members (org_id, team_id, profile_id)
  values (pg_temp.fx('org_a'), pg_temp.fx('t2'), pg_temp.fx('pat'));
update public.group_settings set prayer_team_id = pg_temp.fx('t2') where group_id = pg_temp.fx('g1');
select is(pg_temp.take(), 'prayer_team_joined:pat>-@g1 prayer_team_joined:sam>-@g1',
  'naming the prayer team again records both members');
-- Deleting the settings row ends the prayer team as turning it off does.
select pg_temp.claims(pg_temp.fx('lead'));
delete from public.group_settings where group_id = pg_temp.fx('g1');
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_left:pat>lead@g1 prayer_team_left:sam>lead@g1',
  'deleting a group''s settings records each prayer team member leaving');
insert into public.group_settings (org_id, group_id, prayer_team_id)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('t2'));
select is(pg_temp.take(), 'prayer_team_joined:pat>-@g1 prayer_team_joined:sam>-@g1',
  'and adding them back records both joining');
select pg_temp.claims(pg_temp.fx('lead'));
delete from public.teams where id = pg_temp.fx('t2');
select pg_temp.claims(null);
select is(pg_temp.take(), 'prayer_team_left:pat>lead@g1 prayer_team_left:sam>lead@g1',
  'deleting the prayer team records each member leaving exactly once');
select is(
  (select prayer_team_id from public.group_settings where group_id = pg_temp.fx('g1')),
  null, 'and the group has no prayer team');
delete from public.teams where id = pg_temp.fx('other_team');
select is(pg_temp.take(), 'none', 'deleting another team is not recorded');

-- Each of the three writes waits its turn on the group, so two open
-- transactions cannot both record, or both miss, the same change.
select ok(pg_temp.locked(pg_temp.fx('g1')) and not pg_temp.locked(pg_temp.fx('g2'))
  and not pg_temp.locked(pg_temp.fx('gb')),
  'a seat on a team locks its group and no other');
insert into fx values ('t3', gen_random_uuid());
insert into public.teams (id, org_id, group_id, name)
  values (pg_temp.fx('t3'), pg_temp.fx('org_a'), pg_temp.fx('g2'), 'Care team');
delete from public.teams where id = pg_temp.fx('t3');
select ok(pg_temp.locked(pg_temp.fx('g2')), 'deleting a team locks its group');
insert into fx values ('tb', gen_random_uuid());
insert into public.teams (id, org_id, group_id, name)
  values (pg_temp.fx('tb'), pg_temp.fx('org_b'), pg_temp.fx('gb'), 'Care team');
insert into public.group_settings (org_id, group_id, prayer_team_id)
  values (pg_temp.fx('org_b'), pg_temp.fx('gb'), pg_temp.fx('tb'))
  on conflict (group_id) do update set prayer_team_id = excluded.prayer_team_id;
select ok(pg_temp.locked(pg_temp.fx('gb')), 'writing a group''s prayer team setting locks its group');
select is(pg_temp.take(), 'none', 'and none of that is a role change');

-- ── 5. Who can read and write the record ────────────────────────────────────
-- One row in each church to read.
update public.group_members set role = 'leader' where group_id = pg_temp.fx('g1') and profile_id = pg_temp.fx('sam');
insert into fx values ('gb2', gen_random_uuid());
insert into public.groups (id, org_id, name) values (pg_temp.fx('gb2'), pg_temp.fx('org_b'), 'GB2');
insert into public.group_members (org_id, group_id, profile_id, role, added_by)
  values (pg_temp.fx('org_b'), pg_temp.fx('gb2'), pg_temp.fx('owner_b'), 'leader', pg_temp.fx('owner_b'));

select is(pg_temp.reads(pg_temp.fx('admin')), 'g1', 'a church admin reads their church''s record, and only theirs');
select is(pg_temp.reads(pg_temp.fx('owner_b')), 'gb2', 'another church''s admin reads only their own church''s');
select is(
  pg_temp.reads(pg_temp.fx('lead')) || ',' || pg_temp.reads(pg_temp.fx('sam')) || ',' || pg_temp.reads(pg_temp.fx('ned'))
    || ',' || pg_temp.reads(null, 'anon'),
  'none,none,none,42501', 'a leader, a member and a pending person read nothing, and anon is refused');
select is(
  pg_temp.run(pg_temp.fx('admin'), format(
    $q$ insert into public.role_changes (group_id, profile_id, change) values (%L, %L, 'leader_added') $q$,
    pg_temp.fx('g1'), pg_temp.fx('sam')))
  || ',' || pg_temp.run(pg_temp.fx('admin'), $q$ update public.role_changes set actor_id = null $q$)
  || ',' || pg_temp.run(pg_temp.fx('admin'), $q$ delete from public.role_changes $q$),
  '42501,42501,42501', 'a church admin cannot add to, change or delete the record');

-- ── 6. Deleting a group or a person ─────────────────────────────────────────
-- The record so far: sam leads g1 (no actor), owner_b leads gb2 (by owner_b).
delete from public.groups where id = pg_temp.fx('gb2');
select is(
  (select count(*)::int from public.role_changes where org_id = pg_temp.fx('org_b')),
  0, 'deleting a group records nothing and takes its rows with it');

-- lead acts on sam, then lead's account is deleted: the row stays, the actor is cleared.
select pg_temp.claims(pg_temp.fx('lead'));
insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by)
  values (pg_temp.fx('org_a'), pg_temp.fx('g1'), pg_temp.fx('sam'), 'lessons', pg_temp.fx('lead'));
select pg_temp.claims(null);
delete from auth.users where id = pg_temp.fx('lead');
select is(
  (select string_agg(change || ':' || pg_temp.who(profile_id) || '>' || pg_temp.who(actor_id), ' ' order by change)
     from public.role_changes where org_id = pg_temp.fx('org_a')),
  'leader_added:sam>- permission_added:sam>-',
  'deleting a leader''s account records nothing, removes the rows about them and clears them as the actor of the rest');
delete from auth.users where id = pg_temp.fx('sam');
select is(
  (select count(*)::int from public.role_changes where org_id = pg_temp.fx('org_a')),
  0, 'deleting a person removes every row about them and records nothing');

select * from finish();
rollback;
