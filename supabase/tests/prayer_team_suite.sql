-- Prayer team suite: a request shared with the prayer team, its comments and
-- its praying count reach only its poster and the team's members, by every
-- read path. A leader not on the team, the church admin, the prayer permission
-- and another church read and count nothing. The team's lead moderates it;
-- only a leader or the lead changes who is on the team; turning the team off,
-- deleting it or picking another leaves the request with its poster alone.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/prayer_team_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.uid(_email text) returns uuid language sql stable as $$
  select id from public.profiles where email = _email;
$$;

create function pg_temp.enter(_who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', _who, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- The query's single text value as the person, or the SQLSTATE.
create function pg_temp.val(_who uuid, _sql text) returns text language plpgsql as $$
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

-- rows:<n> or the SQLSTATE; the write is always undone.
create function pg_temp.try(_who uuid, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
    raise exception using errcode = 'P0U01';
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.new_person(_org uuid, _email text) returns uuid language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  return _id;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- What each person reads of the prayer-team request, by every path:
-- requests/wall/comments/embedded comments/responses/praying count.
create function pg_temp.reads(_who uuid) returns text language plpgsql as $$
declare
  _r uuid := pg_temp.fx('team_request');
  r text;
begin
  perform pg_temp.enter(_who);
  begin
    select concat_ws('/',
      (select count(*) from public.prayer_requests where id = _r),
      (select count(*) from public.prayer_wall where id = _r),
      (select count(*) from public.prayer_comments where request_id = _r),
      (select count(*) from public.prayer_requests pr join public.prayer_comments c on c.request_id = pr.id where pr.id = _r),
      (select count(*) from public.prayer_responses where request_id = _r),
      coalesce((select praying_count from public.prayer_wall where id = _r)::text, '-'))
    into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Group B, led by Zoe. Chloe posts; Leo is on the care team and Ruth leads it;
-- Henry holds the prayer permission; Isaac is a plain member; the church admin is
-- a plain member of the group and on no team.
insert into fx select 'org', org_id from public.groups where id = 'c0000000-0000-0000-0000-00000000000b';
insert into fx values
  ('b', 'c0000000-0000-0000-0000-00000000000b'),
  ('group_request', 'b1000000-0000-0000-0000-000000000001'),
  ('zoe', pg_temp.uid('zoe.dummyfield@example.test')),
  ('chloe', pg_temp.uid('chloe.mockingham@example.test')),
  ('leo', pg_temp.uid('leo.loremsworth@example.test')),
  ('ruth', pg_temp.uid('ruth.fixtureton@example.test')),
  ('henry', pg_temp.uid('henry.mockingham@example.test')),
  ('isaac', pg_temp.uid('isaac.seedly@example.test')),
  ('caleb', pg_temp.uid('caleb.dummyfield@example.test')),
  ('admin', pg_temp.uid('admin@local.dev'));

select is(
  (select array_agg(p.email || '/' || gm.role order by p.email)
     from public.group_members gm join public.profiles p on p.id = gm.profile_id
    where gm.group_id = pg_temp.fx('b')
      and gm.profile_id in (select id from fx where key in ('zoe', 'chloe', 'leo', 'ruth', 'henry', 'isaac', 'admin'))),
  array['admin@local.dev/member', 'chloe.mockingham@example.test/member', 'henry.mockingham@example.test/member',
        'isaac.seedly@example.test/member', 'leo.loremsworth@example.test/member',
        'ruth.fixtureton@example.test/member', 'zoe.dummyfield@example.test/leader'],
  'non-vacuity: everyone is in Group B, Zoe leads it');

do $$
declare _team uuid; _other uuid; _req uuid := gen_random_uuid();
begin
  insert into public.teams (org_id, group_id, name) values (pg_temp.fx('org'), pg_temp.fx('b'), 'Care team')
    returning id into _team;
  insert into public.teams (org_id, group_id, name) values (pg_temp.fx('org'), pg_temp.fx('b'), 'Second team')
    returning id into _other;
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (pg_temp.fx('org'), _team, pg_temp.fx('leo'), false),
    (pg_temp.fx('org'), _team, pg_temp.fx('ruth'), true),
    (pg_temp.fx('org'), _other, pg_temp.fx('isaac'), false);
  insert into public.group_settings (org_id, group_id, prayer_team_id)
    values (pg_temp.fx('org'), pg_temp.fx('b'), _team)
    on conflict (group_id) do update set prayer_team_id = excluded.prayer_team_id;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('henry'), 'prayer');
  insert into public.prayer_requests (id, org_id, group_id, author_id, body, is_anonymous, audience, prayer_team_id)
    values (_req, pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('chloe'), 'For the team', false, 'prayer_team', _team);
  insert into public.prayer_comments (id, org_id, request_id, writer_id, body_ciphertext, only_asker) values
    (gen_random_uuid(), pg_temp.fx('org'), _req, pg_temp.fx('leo'), 'v1.k.a.b', false),
    (gen_random_uuid(), pg_temp.fx('org'), _req, pg_temp.fx('leo'), 'v1.k.a.b', true);
  insert into public.prayer_responses (org_id, group_id, request_id, profile_id)
    values (pg_temp.fx('org'), pg_temp.fx('b'), _req, pg_temp.fx('leo'));
  insert into fx values ('team', _team), ('other_team', _other), ('team_request', _req);
end $$;

-- ── Who reads it ────────────────────────────────────────────────────────────
-- requests / wall / comments / embedded comments / responses / praying count
select is(pg_temp.reads(pg_temp.fx('chloe')), '1/1/2/2/1/1', 'the poster reads the request, both comments and the count');
select is(pg_temp.reads(pg_temp.fx('leo')), '1/1/2/2/1/1', 'a team member reads the request, the comments and the count');
select is(pg_temp.reads(pg_temp.fx('ruth')), '1/1/1/1/1/1', 'the team lead reads the request, the group comment and the count');
select is(pg_temp.reads(pg_temp.fx('zoe')), '0/0/0/0/0/-', 'a leader not on the team reads and counts nothing');
select is(pg_temp.reads(pg_temp.fx('admin')), '0/0/0/0/0/-', 'the church admin reads and counts nothing');
select is(pg_temp.reads(pg_temp.fx('henry')), '0/0/0/0/0/-', 'the prayer permission reads and counts nothing');
select is(pg_temp.reads(pg_temp.fx('isaac')), '0/0/0/0/0/-', 'a member of another team reads and counts nothing');

-- is_prayer_team_member() drops a team member moved to pending.
select is(pg_temp.val(pg_temp.fx('leo'), format($q$select public.is_prayer_team_member(%L, %L)::text$q$, pg_temp.fx('b'), pg_temp.fx('team'))),
  'true', 'non-vacuity: the helper answers true for a team member');
update public.profiles set role = 'pending' where id = pg_temp.fx('leo');
select is(pg_temp.val(pg_temp.fx('leo'), format($q$select public.is_prayer_team_member(%L, %L)::text$q$, pg_temp.fx('b'), pg_temp.fx('team'))),
  'false', 'the helper answers false for a team member moved to pending');
select is(pg_temp.reads(pg_temp.fx('leo')), '0/0/0/0/0/-', 'a team member moved to pending reads and counts nothing');
update public.profiles set role = 'member' where id = pg_temp.fx('leo');

select is(pg_temp.val(pg_temp.fx('zoe'), format(
  $q$select public.prayer_request_visible_author(%L)::text$q$, pg_temp.fx('team_request'))), null,
  'a leader not on the team learns nothing of its poster through the author helper');
select is(pg_temp.val(pg_temp.fx('leo'), format(
  $q$select (first_name is not null)::text from public.prayer_wall where id = %L$q$, pg_temp.fx('team_request'))), 'true',
  'a team member sees the poster''s name');
update public.profiles set is_unlisted = true where id = pg_temp.fx('chloe');
select is(pg_temp.val(pg_temp.fx('leo'), format(
  $q$select public.prayer_request_hidden_author(%L)::text$q$, pg_temp.fx('team_request'))), pg_temp.fx('chloe')::text,
  'non-vacuity: a team member learns which hidden person posted it');
select is(pg_temp.val(pg_temp.fx('zoe'), format(
  $q$select public.prayer_request_hidden_author(%L)::text$q$, pg_temp.fx('team_request'))), null,
  'a leader not on the team does not, though they share the group');
update public.profiles set is_unlisted = false where id = pg_temp.fx('chloe');
select is(pg_temp.val(pg_temp.fx('zoe'), format(
  $q$select count(*)::text from public.prayer_wall where group_id = %L$q$, pg_temp.fx('b'))),
  (select count(*)::text from public.prayer_requests where group_id = pg_temp.fx('b') and audience = 'group'),
  'a leader not on the team sees every whole-group request and no prayer-team one');

-- ── Who can pray, comment and moderate ──────────────────────────────────────
select is(pg_temp.try(pg_temp.fx('zoe'), format(
  $q$insert into public.prayer_responses (group_id, request_id, profile_id) values (%L, %L, %L)$q$,
  pg_temp.fx('b'), pg_temp.fx('team_request'), pg_temp.fx('zoe'))),
  '42501', 'a leader not on the team cannot pray for it');
select is(pg_temp.try(pg_temp.fx('ruth'), format(
  $q$insert into public.prayer_responses (group_id, request_id, profile_id) values (%L, %L, %L)$q$,
  pg_temp.fx('b'), pg_temp.fx('team_request'), pg_temp.fx('ruth'))),
  'rows:1', 'the team lead prays for it');

create function pg_temp.moderates(_request uuid) returns text language sql as $$
  select string_agg(k.key || ':' || pg_temp.val(fx.id, format('select public.can_moderate_prayer_request(%L)::text', _request)), ' ' order by k.ord)
  from unnest(array['ruth', 'leo', 'zoe', 'henry', 'admin', 'chloe']) with ordinality k(key, ord)
  join fx on fx.key = k.key;
$$;
select is(pg_temp.moderates(pg_temp.fx('team_request')),
  'ruth:true leo:false zoe:false henry:false admin:false chloe:false',
  'only the team lead moderates a prayer-team request');
select is(pg_temp.moderates(pg_temp.fx('group_request')),
  'ruth:false leo:false zoe:true henry:true admin:false chloe:false',
  'a leader and the prayer permission moderate a whole-group request, the team lead does not');

-- ── Shape ───────────────────────────────────────────────────────────────────
select throws_ok(format(
  $q$insert into public.prayer_requests (org_id, group_id, author_hash, body, is_anonymous, audience, prayer_team_id) values (%L, %L, 'h1.k.x', 'Hidden', true, 'prayer_team', %L)$q$,
  pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('team')),
  '23514', null, 'a prayer-team request cannot be posted without a name');
select throws_ok(format(
  $q$insert into public.prayer_requests (org_id, group_id, author_id, body, audience, prayer_team_id) values (%L, %L, %L, 'Mixed', 'group', %L)$q$,
  pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('chloe'), pg_temp.fx('team')),
  '23514', null, 'a whole-group request names no team');

-- ── The team's roster ───────────────────────────────────────────────────────
insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
  values (pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('isaac'), 'teams');
select is(
  array[
    pg_temp.try(pg_temp.fx('isaac'), format($q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('isaac'), format($q$delete from public.team_members where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
    pg_temp.try(pg_temp.fx('isaac'), format($q$update public.team_members set is_leader = true where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
    pg_temp.try(pg_temp.fx('isaac'), format($q$delete from public.teams where id = %L$q$, pg_temp.fx('team')))
  ],
  array['42501', 'rows:0', 'rows:0', 'rows:0'],
  'the teams permission cannot add to, remove from, change or delete the prayer team');
select is(pg_temp.try(pg_temp.fx('isaac'), format(
  $q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('other_team'), pg_temp.fx('caleb'))),
  'rows:1', 'non-vacuity: the teams permission adds to an ordinary team');
select is(
  array[
    pg_temp.try(pg_temp.fx('admin'), format($q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('admin'), format($q$delete from public.team_members where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo')))
  ],
  array['42501', 'rows:0'],
  'the church admin cannot change who is on the prayer team');

-- A church admin outside the group reaches teams only through the admin arm,
-- which can_change_team_members() withholds whenever is_prayer_team() is true.
savepoint admin_outside;
delete from public.group_members where group_id = pg_temp.fx('b') and profile_id = pg_temp.fx('admin');
select is(pg_temp.val(pg_temp.fx('admin'), format($q$select public.is_prayer_team(%L)::text$q$, pg_temp.fx('team'))),
  'true', 'is_prayer_team() answers true for a church admin outside the group');
select is(
  array[
    pg_temp.try(pg_temp.fx('admin'), format($q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('admin'), format($q$delete from public.team_members where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo')))
  ],
  array['42501', 'rows:0'],
  'a church admin outside the group cannot change who is on the prayer team');
select is(pg_temp.try(pg_temp.fx('admin'), format(
  $q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('other_team'), pg_temp.fx('caleb'))),
  'rows:1', 'non-vacuity: a church admin outside the group adds to an ordinary team');
rollback to savepoint admin_outside;
select is(
  array[
    pg_temp.try(pg_temp.fx('ruth'), format($q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('ruth'), format($q$delete from public.team_members where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
    pg_temp.try(pg_temp.fx('ruth'), format($q$insert into public.team_members (team_id, profile_id, is_leader) values (%L, %L, true)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('ruth'), format($q$update public.team_members set is_leader = true where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo')))
  ],
  array['rows:1', 'rows:1', '42501', 'rows:0'],
  'the team lead adds and removes members, but never makes a lead');
select is(
  array[
    pg_temp.try(pg_temp.fx('zoe'), format($q$insert into public.team_members (team_id, profile_id) values (%L, %L)$q$, pg_temp.fx('team'), pg_temp.fx('caleb'))),
    pg_temp.try(pg_temp.fx('zoe'), format($q$delete from public.team_members where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
    pg_temp.try(pg_temp.fx('zoe'), format($q$update public.team_members set is_leader = true where team_id = %L and profile_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('leo')))
  ],
  array['rows:1', 'rows:1', 'rows:1'],
  'a group leader adds, removes and makes leads on the prayer team');
select is(pg_temp.try(pg_temp.fx('isaac'), format(
  $q$update public.group_settings set prayer_team_id = null where group_id = %L$q$, pg_temp.fx('b'))),
  'rows:0', 'the teams permission cannot turn the prayer team off');

-- ── Another church ──────────────────────────────────────────────────────────
do $$
declare _org uuid := gen_random_uuid(); _g uuid := gen_random_uuid(); _p uuid;
begin
  insert into public.organizations (id, name) values (_org, 'Prayer Team Boundary Church');
  _p := pg_temp.new_person(_org, 'outsider@prayer-team.test');
  insert into public.groups (id, org_id, name) values (_g, _org, 'Elsewhere');
  insert into public.group_members (org_id, group_id, profile_id, role) values (_org, _g, _p, 'leader');
  insert into fx values ('outsider', _p);
end $$;
select is(pg_temp.reads(pg_temp.fx('outsider')), '0/0/0/0/0/-', 'another church reads and counts nothing');
select is(pg_temp.val(pg_temp.fx('outsider'), format(
  $q$select public.can_moderate_prayer_request(%L)::text$q$, pg_temp.fx('team_request'))), 'false',
  'another church moderates nothing');

-- ── Turned off, deleted, or another team ────────────────────────────────────
update public.group_settings set prayer_team_id = pg_temp.fx('other_team') where group_id = pg_temp.fx('b');
select is(pg_temp.reads(pg_temp.fx('leo')), '0/0/0/0/0/-', 'after picking another team, the old team reads nothing');
select is(pg_temp.reads(pg_temp.fx('isaac')), '0/0/0/0/0/-', 'and the new team does not inherit the old requests');
select is(pg_temp.reads(pg_temp.fx('chloe')), '1/1/2/2/1/1', 'the poster still reads it');

update public.group_settings set prayer_team_id = null where group_id = pg_temp.fx('b');
select is(pg_temp.reads(pg_temp.fx('leo')), '0/0/0/0/0/-', 'turned off, the team reads nothing');
select is(pg_temp.reads(pg_temp.fx('zoe')), '0/0/0/0/0/-', 'turned off, the leader still reads nothing');
select is(pg_temp.reads(pg_temp.fx('chloe')), '1/1/2/2/1/1', 'turned off, the poster reads the request and its comments');

update public.group_settings set prayer_team_id = pg_temp.fx('team') where group_id = pg_temp.fx('b');
delete from public.teams where id = pg_temp.fx('team');
select is(
  (select audience || '/' || coalesce(prayer_team_id::text, 'none') from public.prayer_requests where id = pg_temp.fx('team_request')),
  'prayer_team/none', 'deleting the team keeps the request on the prayer team audience with no team');
select is(
  (select coalesce(prayer_team_id::text, 'off') from public.group_settings where group_id = pg_temp.fx('b')),
  'off', 'deleting the team turns the prayer team off');
select is(pg_temp.reads(pg_temp.fx('zoe')), '0/0/0/0/0/-', 'after the team is deleted the leader reads nothing');
select is(pg_temp.reads(pg_temp.fx('chloe')), '1/1/2/2/1/1', 'and the poster reads it, with the comments still there');

select * from finish();
rollback;
