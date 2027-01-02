-- Group permissions suite: a member a leader gave one permission can do that part of
-- the job and nothing else a leader does; the members permission can't make a
-- leader or give a permission; a lesson's creator edits it without the lessons
-- permission; a group keeps its last leader; the giving permission reaches only its
-- own group's funds; and permission rows stay inside their church.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/group_permissions_suite.sql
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

-- ok when the statement touched a row, no when it was refused or touched none.
create function pg_temp.okno(_who uuid, _sql text) returns text language sql as $$
  select case when r like 'rows:%' and r <> 'rows:0' then 'ok' else 'no' end
  from pg_temp.try(_who, _sql) r;
$$;

-- As the person, kept (not undone).
create function pg_temp.keep(_who uuid, _sql text) returns text language plpgsql as $$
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

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Group B: Zoe leads it; Leo, Ruth and Henry are plain members. Leo is also a
-- plain member of Group C. Ava is in the church but not in Group B.
insert into fx select 'org', org_id from public.groups where id = 'c0000000-0000-0000-0000-00000000000b';
insert into fx values
  ('b', 'c0000000-0000-0000-0000-00000000000b'),
  ('c', 'c0000000-0000-0000-0000-00000000000c'),
  ('request', 'b1000000-0000-0000-0000-000000000001'),
  ('zoe', pg_temp.uid('zoe.dummyfield@example.test')),
  ('leo', pg_temp.uid('leo.loremsworth@example.test')),
  ('ruth', pg_temp.uid('ruth.fixtureton@example.test')),
  ('henry', pg_temp.uid('henry.mockingham@example.test')),
  ('ava', pg_temp.uid('ava.sampleton@example.test')),
  ('amelia', pg_temp.uid('amelia.demoski@example.test')),
  ('admin', pg_temp.uid('admin@local.dev'));

select is(
  (select array_agg(p.email || '/' || gm.role order by p.email)
     from public.group_members gm join public.profiles p on p.id = gm.profile_id
    where gm.group_id = pg_temp.fx('b')
      and gm.profile_id in (pg_temp.fx('zoe'), pg_temp.fx('leo'), pg_temp.fx('ruth'), pg_temp.fx('henry'), pg_temp.fx('ava'))),
  array['henry.mockingham@example.test/member', 'leo.loremsworth@example.test/member',
        'ruth.fixtureton@example.test/member', 'zoe.dummyfield@example.test/leader'],
  'non-vacuity: Zoe leads Group B, Leo, Ruth and Henry are members, Ava is not in it');
select is(
  (select role from public.group_members where group_id = pg_temp.fx('c') and profile_id = pg_temp.fx('leo')),
  'member', 'non-vacuity: Leo is a plain member of Group C');

insert into public.group_settings (org_id, group_id) values (pg_temp.fx('org'), pg_temp.fx('b'))
  on conflict (group_id) do nothing;
insert into public.about_page (org_id, group_id) values (pg_temp.fx('org'), pg_temp.fx('b'))
  on conflict (group_id) do nothing;

do $$
declare _team uuid; _fund_b uuid; _fund_c uuid; _lesson_ruth uuid; _lesson_zoe uuid;
begin
  insert into public.teams (org_id, group_id, name) values (pg_temp.fx('org'), pg_temp.fx('b'), 'Hospitality')
    returning id into _team;
  insert into public.giving_funds (org_id, group_id, name, steward_id)
    values (pg_temp.fx('org'), pg_temp.fx('b'), 'Group B fund', pg_temp.fx('zoe')) returning id into _fund_b;
  insert into public.giving_funds (org_id, group_id, name, steward_id)
    values (pg_temp.fx('org'), pg_temp.fx('c'), 'Group C fund', pg_temp.fx('amelia')) returning id into _fund_c;
  insert into public.lectures (org_id, group_id, title, video_url, created_by)
    values (pg_temp.fx('org'), pg_temp.fx('b'), 'Ruth''s lesson', 'https://example.test/r', pg_temp.fx('ruth'))
    returning id into _lesson_ruth;
  insert into public.lectures (org_id, group_id, title, video_url, created_by)
    values (pg_temp.fx('org'), pg_temp.fx('b'), 'Zoe''s lesson', 'https://example.test/z', pg_temp.fx('zoe'))
    returning id into _lesson_zoe;
  insert into fx values ('team', _team), ('fund_b', _fund_b), ('fund_c', _fund_c),
    ('lesson_ruth', _lesson_ruth), ('lesson_zoe', _lesson_zoe);
  -- A permission someone else holds, for the "take a permission" probe.
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('henry'), 'announcements');
end $$;

-- One representative write per permission, then the leader-only writes, each with
-- %1$s = the actor's id. Every write is undone.
create temp table probe (ord int primary key, permission text, q text) on commit drop;
insert into probe values
  (1, 'members', format($q$insert into public.group_members (group_id, profile_id, role) values (%L, %L, 'member')$q$, pg_temp.fx('b'), pg_temp.fx('ava'))),
  (2, 'calendar', format($q$insert into public.events (group_id, title, start_time) values (%L, 'Picnic', now())$q$, pg_temp.fx('b'))),
  (3, 'announcements', format($q$insert into public.announcements (group_id, title, content) values (%L, 'Hello', 'Hi')$q$, pg_temp.fx('b'))),
  (4, 'lessons', format($q$insert into public.lectures (group_id, title, video_url) values (%L, 'Week 1', 'https://example.test/1')$q$, pg_temp.fx('b'))),
  (5, 'teams', format($q$insert into public.teams (group_id, name) values (%L, 'Setup')$q$, pg_temp.fx('b'))),
  (6, 'supper_club', format($q$insert into public.supper_rotations (group_id, title, format, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on) values (%L, 'Spring', 'new_tables', current_date + 30, current_date + 120, 'weeks', 2, 5, current_date + 20)$q$, pg_temp.fx('b'))),
  (7, 'prayer', format($q$select 1 where public.can_moderate_prayer_request(%L)$q$, pg_temp.fx('request'))),
  (8, 'giving', format($q$insert into public.giving_funds (group_id, name, created_by, steward_id) values (%L, 'Meals', '%%1$s', %L)$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  (9, 'leader', format($q$update public.group_settings set supper_club_enabled = not supper_club_enabled where group_id = %L$q$, pg_temp.fx('b'))),
  (10, 'leader', format($q$update public.group_settings set prayer_team_id = %L where group_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('b'))),
  (11, 'leader', format($q$update public.groups set name = name where id = %L$q$, pg_temp.fx('b'))),
  (12, 'leader', format($q$update public.group_members set role = 'leader' where group_id = %L and profile_id = '%%1$s'$q$, pg_temp.fx('b'))),
  (13, 'leader', format($q$insert into public.group_member_permissions (group_id, profile_id, permission, granted_by) values (%L, %L, 'lessons', '%%1$s')$q$, pg_temp.fx('b'), pg_temp.fx('ruth'))),
  (14, 'leader', format($q$delete from public.group_member_permissions where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('henry'))),
  (15, 'leader', format($q$update public.about_page set updated_at = now() where group_id = %L$q$, pg_temp.fx('b'))),
  (16, 'leader', format($q$update public.group_settings set supper_about_hosting = 'The host makes the main dish.' where group_id = %L$q$, pg_temp.fx('b')));

create function pg_temp.row_for(_who uuid) returns text language sql as $$
  select string_agg(pg_temp.okno(_who, format(p.q, _who)), ' ' order by p.ord) from probe p;
$$;

create function pg_temp.expected(_permission text) returns text language sql as $$
  select string_agg(case when p.permission = _permission then 'ok' else 'no' end, ' ' order by p.ord) from probe p;
$$;

create function pg_temp.hold_only(_who uuid, _permission text) returns void language sql as $$
  delete from public.group_member_permissions where group_id = pg_temp.fx('b') and profile_id = _who;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (pg_temp.fx('org'), pg_temp.fx('b'), _who, _permission::public.group_permission);
$$;

create function pg_temp.row_holding(_who uuid, _permission text) returns text language plpgsql as $$
begin
  perform pg_temp.hold_only(_who, _permission);
  return pg_temp.row_for(_who);
end $$;

-- The leader's row is the matrix's non-vacuity: every probe can succeed.
select is(pg_temp.row_for(pg_temp.fx('zoe')),
  'ok ok ok ok ok ok ok ok ok ok ok ok ok ok ok ok',
  'non-vacuity: the leader makes every write, leader-only ones included');

select is(pg_temp.row_for(pg_temp.fx('ruth')), pg_temp.expected('none'),
  'a plain member makes none of them');

-- ── Each permission allows its own write and nothing else ──────────────────────
select is(pg_temp.row_holding(pg_temp.fx('leo'), a), pg_temp.expected(a),
  'holding only ' || a || ' allows its own write and nothing else, leader-only writes included')
from unnest(enum_range(null::public.group_permission)::text[]) a;

-- has_group_permission() drops a person moved to pending, whatever they hold.
select pg_temp.hold_only(pg_temp.fx('leo'), 'calendar');
select is(pg_temp.try(pg_temp.fx('leo'), format($q$select 1 where public.has_group_permission(%L, 'calendar')$q$, pg_temp.fx('b'))),
  'rows:1', 'non-vacuity: the helper answers true for the permission held');
update public.profiles set role = 'pending' where id = pg_temp.fx('leo');
select is(pg_temp.try(pg_temp.fx('leo'), format($q$select 1 where public.has_group_permission(%L, 'calendar')$q$, pg_temp.fx('b'))),
  'rows:0', 'the helper answers false for a member moved to pending');
select is(pg_temp.row_for(pg_temp.fx('leo')), pg_temp.expected('none'),
  'a member moved to pending makes none of the writes, the one their permission allowed included');
update public.profiles set role = 'member' where id = pg_temp.fx('leo');

-- The same matrix, spelt out once so a failure names the write.
select pg_temp.hold_only(pg_temp.fx('leo'), 'calendar');
select is(pg_temp.row_for(pg_temp.fx('leo')), 'no ok no no no no no no no no no no no no no no',
  'an Event planner''s calendar alone adds an event and nothing else');

-- ── Members: plain members only ─────────────────────────────────────────────
select pg_temp.hold_only(pg_temp.fx('leo'), 'members');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.group_members (group_id, profile_id, role) values (%L, %L, 'leader')$q$, pg_temp.fx('b'), pg_temp.fx('ava'))),
  '42501', 'the members permission cannot add a leader');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$delete from public.group_members where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'rows:0', 'the members permission cannot remove a leader');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$update public.group_members set role = 'member' where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'rows:0', 'the members permission cannot change anyone''s role');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.group_member_permissions (group_id, profile_id, permission, granted_by) values (%L, %L, 'giving', %L)$q$,
  pg_temp.fx('b'), pg_temp.fx('leo'), pg_temp.fx('leo'))),
  '42501', 'the members permission cannot give its holder another permission');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.group_member_permissions (group_id, profile_id, permission, granted_by) values (%L, %L, 'members', %L)$q$,
  pg_temp.fx('b'), pg_temp.fx('ruth'), pg_temp.fx('leo'))),
  '42501', 'the members permission cannot give anyone a permission');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$update public.group_settings set prayer_team_id = %L where group_id = %L$q$, pg_temp.fx('team'), pg_temp.fx('b'))),
  'rows:0', 'the members permission cannot pick the prayer team');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$delete from public.group_members where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('ruth'))),
  'rows:1', 'the members permission removes a plain member');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.group_labels (group_id, name) values (%L, 'Newcomer')$q$, pg_temp.fx('b'))),
  'rows:1', 'the members permission adds a directory label');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.group_invites (group_id, created_by) values (%L, %L)$q$, pg_temp.fx('b'), pg_temp.fx('leo'))),
  'rows:1', 'the members permission makes an invite link');

-- Removing someone takes their permissions with them.
select is(pg_temp.keep(pg_temp.fx('zoe'), format(
  $q$delete from public.group_members where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('henry'))),
  'rows:1', 'a leader removes Henry from the group');
select is((select count(*)::int from public.group_member_permissions where profile_id = pg_temp.fx('henry')), 0,
  'leaving the group removes the permissions held in it');
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('henry'), 'member');

-- ── Teams: not the prayer team ──────────────────────────────────────────────
select pg_temp.hold_only(pg_temp.fx('leo'), 'teams');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$insert into public.team_members (team_id, profile_id, is_leader) values (%L, %L, true)$q$, pg_temp.fx('team'), pg_temp.fx('ruth'))),
  'rows:1', 'the teams permission adds a team lead to an ordinary team');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$delete from public.teams where id = %L$q$, pg_temp.fx('team'))),
  'rows:1', 'the teams permission removes an ordinary team');

-- ── Lessons: a creator edits their own ──────────────────────────────────────
delete from public.group_member_permissions where profile_id = pg_temp.fx('ruth');
select is(pg_temp.try(pg_temp.fx('ruth'), format(
  $q$update public.lectures set title = 'Ruth''s lesson, revised' where id = %L$q$, pg_temp.fx('lesson_ruth'))),
  'rows:1', 'a lesson''s creator edits it without the lessons permission');
select is(pg_temp.try(pg_temp.fx('ruth'), format(
  $q$update public.lectures set title = 'Mine now' where id = %L$q$, pg_temp.fx('lesson_zoe'))),
  'rows:0', 'a creator cannot edit someone else''s lesson');
select is(pg_temp.try(pg_temp.fx('ruth'), format(
  $q$delete from public.lectures where id = %L$q$, pg_temp.fx('lesson_ruth'))),
  'rows:0', 'a creator cannot delete their lesson without the lessons permission');
select is(pg_temp.try(pg_temp.fx('ruth'), format(
  $q$update public.lectures set created_by = %L where id = %L$q$, pg_temp.fx('zoe'), pg_temp.fx('lesson_ruth'))),
  '42501', 'a creator cannot hand their lesson to someone else');

-- ── Giving: only its own group's funds ──────────────────────────────────────
select pg_temp.hold_only(pg_temp.fx('leo'), 'giving');
select is(
  array[
    pg_temp.try(pg_temp.fx('leo'), format($q$update public.giving_funds set name = 'Renamed' where id = %L$q$, pg_temp.fx('fund_b'))),
    pg_temp.try(pg_temp.fx('leo'), format($q$insert into public.giving_fund_methods (fund_id, group_id, method, custom_handle) values (%L, %L, 'venmo', 'groupb')$q$, pg_temp.fx('fund_b'), pg_temp.fx('b'))),
    pg_temp.try(pg_temp.fx('leo'), format($q$delete from public.giving_funds where id = %L$q$, pg_temp.fx('fund_b')))
  ],
  array['rows:1', 'rows:1', 'rows:1'],
  'the giving permission edits, adds a payment method to, and deletes its own group''s fund');
select is(
  array[
    pg_temp.try(pg_temp.fx('leo'), format($q$update public.giving_funds set name = 'Renamed' where id = %L$q$, pg_temp.fx('fund_c'))),
    pg_temp.try(pg_temp.fx('leo'), format($q$insert into public.giving_fund_methods (fund_id, group_id, method, custom_handle) values (%L, %L, 'venmo', 'groupc')$q$, pg_temp.fx('fund_c'), pg_temp.fx('c'))),
    pg_temp.try(pg_temp.fx('leo'), format($q$delete from public.giving_funds where id = %L$q$, pg_temp.fx('fund_c'))),
    pg_temp.try(pg_temp.fx('leo'), format($q$insert into public.giving_funds (group_id, name, created_by, steward_id) values (%L, 'Elsewhere', %L, %L)$q$, pg_temp.fx('c'), pg_temp.fx('leo'), pg_temp.fx('amelia')))
  ],
  array['rows:0', '42501', 'rows:0', '42501'],
  'the giving permission in Group B reaches none of Group C''s funds, where its holder is a plain member');

-- ── Definer functions and triggers ─────────────────────────────────────────
-- These bypass RLS, so the matrix above never reaches their permission checks. A
-- leader can't prove them either: has_group_permission() is true for every
-- leader. Each check is run as a member holding the permission, then holding
-- calendar instead.
create function pg_temp.holding(_who uuid, _permission text, _sql text) returns text language plpgsql as $$
begin
  perform pg_temp.hold_only(_who, _permission);
  return pg_temp.try(_who, _sql);
end $$;

create function pg_temp.with_and_without(_who uuid, _permission text, _sql text) returns text[] language sql as $$
  select array[pg_temp.holding(_who, _permission, _sql), pg_temp.holding(_who, 'calendar', _sql)];
$$;

do $$
declare _req uuid; _rot uuid; _party uuid; _fund uuid;
begin
  insert into public.group_join_requests (org_id, group_id, profile_id)
    values (pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('ava')) returning id into _req;
  -- Open, with sign-ups already closed, so only the supper_club arms let a write through.
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on,
                                       repeat_kind, repeat_weeks, weekday, signup_closes_on)
    values (pg_temp.fx('org'), pg_temp.fx('b'), 'Autumn', 'new_tables', 'open', current_date + 30,
            current_date + 120, 'weeks', 2, 5, current_date - 2)
    returning id into _rot;
  insert into public.supper_parties (org_id, rotation_id, group_id) values (pg_temp.fx('org'), _rot, pg_temp.fx('b'))
    returning id into _party;
  insert into public.supper_party_members (org_id, party_id, rotation_id, group_id, profile_id)
    values (pg_temp.fx('org'), _party, _rot, pg_temp.fx('b'), pg_temp.fx('ruth'));
  insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
    values (pg_temp.fx('org'), _party, _rot, pg_temp.fx('b'), 'None');
  insert into public.giving_funds (org_id, group_id, name, steward_id, needs_review)
    values (pg_temp.fx('org'), pg_temp.fx('b'), 'Flagged fund', pg_temp.fx('zoe'), true) returning id into _fund;
  insert into fx values ('join_request', _req), ('rotation', _rot), ('party', _party), ('flagged_fund', _fund);
end $$;

select is(pg_temp.with_and_without(pg_temp.fx('leo'), 'members', format(
  $q$select * from public.pending_group_join_requests(%L)$q$, pg_temp.fx('b'))),
  array['rows:1', 'rows:0'], 'pending_group_join_requests() lists the group''s requests for the members permission only');
select is(pg_temp.with_and_without(pg_temp.fx('leo'), 'members', format(
  $q$select public.review_group_join_request(%L, false)$q$, pg_temp.fx('join_request'))),
  array['rows:1', 'GJ004'], 'review_group_join_request() answers a request for the members permission only');

select is(pg_temp.with_and_without(pg_temp.fx('leo'), 'giving', format(
  $q$update public.giving_funds set needs_review = false where id = %L$q$, pg_temp.fx('flagged_fund'))),
  array['rows:1', 'rows:0'], 'the giving permission confirms a flagged fund in its group');

select is(pg_temp.with_and_without(pg_temp.fx('leo'), 'teams', format(
  $q$select 1 where public.serving_team_email_count(%L) is not null$q$, pg_temp.fx('team'))),
  array['rows:1', 'rows:0'], 'serving_team_email_count() answers for the teams permission only');
select is(pg_temp.holding(pg_temp.fx('leo'), 'calendar', format(
  $q$select * from public.serving_signup_create(%L, current_date + 7, array[%L]::uuid[])$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
  'SV004', 'serving_signup_create() refuses someone who is not on the team and does not manage teams');
-- SV003: past the actor check, stopped only because the team takes no signups.
select is(pg_temp.holding(pg_temp.fx('leo'), 'teams', format(
  $q$select * from public.serving_signup_create(%L, current_date + 7, array[%L]::uuid[])$q$, pg_temp.fx('team'), pg_temp.fx('leo'))),
  'SV003', 'serving_signup_create() lets the teams permission sign up for a team it is not on');

select is(pg_temp.with_and_without(pg_temp.fx('henry'), 'supper_club', format(
  $q$select public.supper_party_create(%L, array[%L]::uuid[])$q$, pg_temp.fx('rotation'), pg_temp.fx('henry'))),
  array['rows:1', 'SC003'], 'supper_party_create() signs up after sign-ups close for the supper_club permission only');
select is(pg_temp.with_and_without(pg_temp.fx('ruth'), 'supper_club', format(
  $q$update public.supper_parties set access_notes = 'Side door' where id = %L$q$, pg_temp.fx('party'))),
  array['rows:1', 'SC003'], 'supper_parties_guard lets the supper_club permission edit a party after sign-ups close');
select is(pg_temp.with_and_without(pg_temp.fx('ruth'), 'supper_club', format(
  $q$delete from public.supper_parties where id = %L$q$, pg_temp.fx('party'))),
  array['rows:1', 'SC003'], 'supper_parties_guard lets the supper_club permission remove a party after sign-ups close');
select is(pg_temp.with_and_without(pg_temp.fx('ruth'), 'supper_club', format(
  $q$update public.supper_party_notes set food_notes = 'Nuts' where party_id = %L$q$, pg_temp.fx('party'))),
  array['rows:1', 'SC003'], 'supper_party_detail_guard lets the supper_club permission edit a party''s details after sign-ups close');
select is(pg_temp.with_and_without(pg_temp.fx('ruth'), 'supper_club', format(
  $q$delete from public.supper_party_members where party_id = %L and profile_id = %L$q$, pg_temp.fx('party'), pg_temp.fx('ruth'))),
  array['rows:1', 'SC003'], 'supper_party_members_guard lets the supper_club permission change a party after sign-ups close');
select is(pg_temp.holding(pg_temp.fx('henry'), 'calendar', format(
  $q$select * from public.supper_tables_publish(%L)$q$, pg_temp.fx('rotation'))),
  'SC001', 'supper_tables_publish() refuses someone without the supper_club permission');
-- SC002: past the actor check, stopped only because there is no draft.
select is(pg_temp.holding(pg_temp.fx('henry'), 'supper_club', format(
  $q$select * from public.supper_tables_publish(%L)$q$, pg_temp.fx('rotation'))),
  'SC002', 'supper_tables_publish() lets the supper_club permission publish');
insert into public.group_settings (org_id, group_id, supper_club_enabled) values (pg_temp.fx('org'), pg_temp.fx('b'), true)
  on conflict (group_id) do update set supper_club_enabled = true;
select is(pg_temp.with_and_without(pg_temp.fx('henry'), 'supper_club', format(
  $q$select public.supper_rotation_delete(%L, 'open')$q$, pg_temp.fx('rotation'))),
  array['rows:1', 'SC001'], 'supper_rotation_delete() deletes a rotation for the supper_club permission only');

delete from public.group_member_permissions where profile_id in (pg_temp.fx('ruth'), pg_temp.fx('henry'));
select pg_temp.hold_only(pg_temp.fx('leo'), 'giving');

-- ── What the app reads ──────────────────────────────────────────────────────
select is(
  (select count(*)::int from pg_temp.try(pg_temp.fx('zoe'), 'select 1') x), 1, 'non-vacuity: Zoe can sign in');
do $$
declare r text; _zoe uuid := pg_temp.fx('zoe'); _leo uuid := pg_temp.fx('leo'); _org uuid := pg_temp.fx('org');
begin
  perform pg_temp.enter(_zoe);
  select string_agg(permission::text, ',' order by permission::text) into r
    from public.my_group_permissions(_org) where group_id = 'c0000000-0000-0000-0000-00000000000b';
  perform set_config('ga.zoe', coalesce(r, ''), true);
  perform pg_temp.enter(_leo);
  select string_agg(group_id::text || ':' || permission, ',' order by group_id, permission) into r
    from public.my_group_permissions(_org);
  perform set_config('ga.leo', coalesce(r, ''), true);
  select count(*)::text into r from public.my_group_permissions(gen_random_uuid());
  perform set_config('ga.leo_other', r, true);
  set local role none;
end $$;
select is(current_setting('ga.zoe'), 'announcements,calendar,giving,lessons,members,prayer,supper_club,teams',
  'a leader has every permission');
select is(current_setting('ga.leo'), 'c0000000-0000-0000-0000-00000000000b:giving',
  'a member has only the permissions ticked for them, in the group they were ticked in');
select is(current_setting('ga.leo_other'), '0', 'another church''s id returns nothing');
select ok(not has_function_privilege('anon', 'public.has_group_permission(uuid, public.group_permission)', 'execute'),
  'anon cannot ask has_group_permission()');
select ok(not has_function_privilege('anon', 'public.my_group_permissions(uuid)', 'execute'),
  'anon cannot call my_group_permissions()');

-- ── A group keeps a leader ──────────────────────────────────────────────────
select is(pg_temp.try(pg_temp.fx('zoe'), format(
  $q$delete from public.group_members where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'GL001', 'the last leader cannot leave');
select is(pg_temp.try(pg_temp.fx('zoe'), format(
  $q$update public.group_members set role = 'member' where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'GL001', 'the last leader cannot step down');
select is(pg_temp.try(pg_temp.fx('admin'), format(
  $q$delete from public.group_members where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'GL001', 'a church admin cannot remove the last leader');
select is(pg_temp.try(pg_temp.fx('admin'), format(
  $q$update public.group_members set role = 'member' where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'GL001', 'a church admin cannot demote the last leader');

update public.group_members set role = 'leader' where group_id = pg_temp.fx('b') and profile_id = pg_temp.fx('leo');
select is(pg_temp.keep(pg_temp.fx('zoe'), format(
  $q$update public.group_members set role = 'member' where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('zoe'))),
  'rows:1', 'with two leaders, one steps down');
select is(pg_temp.try(pg_temp.fx('leo'), format(
  $q$update public.group_members set role = 'member' where group_id = %L and profile_id = %L$q$, pg_temp.fx('b'), pg_temp.fx('leo'))),
  'GL001', 'then the other is the last leader and cannot');
select is(pg_temp.try(pg_temp.fx('admin'), format(
  $q$delete from public.group_members where group_id = %L$q$, pg_temp.fx('b'))),
  'GL001', 'removing everyone at once is refused too');

do $$
declare _org uuid := gen_random_uuid(); _g uuid := gen_random_uuid(); _g2 uuid := gen_random_uuid(); _p uuid; _q uuid;
begin
  insert into public.organizations (id, name) values (_org, 'Leader Guard Church');
  _p := pg_temp.new_person(_org, 'sole-leader@permissions.test');
  _q := pg_temp.new_person(_org, 'other-leader@permissions.test');
  insert into public.groups (id, org_id, name) values (_g, _org, 'Short-lived'), (_g2, _org, 'Kept');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (_org, _g, _p, 'leader'), (_org, _g2, _q, 'leader');
  insert into fx values ('guard_org', _org), ('guard_group', _g), ('guard_group2', _g2), ('guard_person', _p), ('guard_other', _q);
end $$;
select is(
  (select count(*)::int from (select 1 from public.groups where id = pg_temp.fx('guard_group')) x), 1,
  'non-vacuity: the short-lived group exists with one leader');
delete from public.groups where id = pg_temp.fx('guard_group');
select is((select count(*)::int from public.group_members where group_id = pg_temp.fx('guard_group')), 0,
  'deleting a group still removes its last leader');
delete from auth.users where id = pg_temp.fx('guard_other');
select is((select count(*)::int from public.group_members where group_id = pg_temp.fx('guard_group2')), 0,
  'deleting a person still removes them as a group''s last leader');
delete from public.organizations where id = pg_temp.fx('guard_org');
select is((select count(*)::int from public.profiles where id = pg_temp.fx('guard_person')), 0,
  'deleting a church still goes through');

-- ── Church boundary ─────────────────────────────────────────────────────────
do $$
declare _org uuid := gen_random_uuid(); _g uuid := gen_random_uuid(); _p uuid;
begin
  insert into public.organizations (id, name) values (_org, 'Permissions Boundary Church');
  _p := pg_temp.new_person(_org, 'outsider@permissions.test');
  insert into public.groups (id, org_id, name) values (_g, _org, 'Elsewhere');
  insert into public.group_members (org_id, group_id, profile_id, role) values (_org, _g, _p, 'leader');
  insert into public.group_members (org_id, group_id, profile_id, role)
    values (_org, _g, pg_temp.new_person(_org, 'outsider-member@permissions.test'), 'member')
    on conflict (group_id, profile_id) do nothing;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    select _org, _g, gm.profile_id, 'calendar' from public.group_members gm where gm.group_id = _g and gm.role = 'member';
  insert into fx values ('other_org', _org), ('other_group', _g), ('outsider', _p);
end $$;

select is(
  (select count(*)::int from public.group_member_permissions where org_id = pg_temp.fx('org')) > 0, true,
  'non-vacuity: this church has permission rows');
select is(pg_temp.try(pg_temp.fx('outsider'), 'select * from public.group_member_permissions'), 'rows:1',
  'another church''s leader reads only their own church''s permission rows');
select is(pg_temp.try(pg_temp.fx('outsider'), format(
  $q$insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by) values (%L, %L, %L, 'calendar', %L)$q$,
  pg_temp.fx('org'), pg_temp.fx('b'), pg_temp.fx('ruth'), pg_temp.fx('outsider'))),
  '42501', 'another church''s leader cannot give a permission here');
select is(pg_temp.try(pg_temp.fx('outsider'), format(
  $q$delete from public.group_member_permissions where group_id = %L$q$, pg_temp.fx('b'))),
  'rows:0', 'another church''s leader cannot take a permission here');
select is(pg_temp.try(pg_temp.fx('zoe'), format(
  $q$select * from public.group_member_permissions where org_id = %L$q$, pg_temp.fx('other_org'))),
  'rows:0', 'this church reads none of another church''s permission rows');
select is(pg_temp.try(pg_temp.fx('outsider'), format(
  $q$select 1 where public.has_group_permission(%L, 'calendar')$q$, pg_temp.fx('b'))),
  'rows:0', 'has_group_permission() is false for another church''s group');

select * from finish();
rollback;
