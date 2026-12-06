-- Members without an account: a leader starts the add with a row only they
-- may write; handle_new_user() makes the profile and the membership only for
-- an auth user whose id is that row; and
-- group_member_without_account_update() is the one way a leader edits them.
-- Every refusal is proved by its SQLSTATE or by the rows it left untouched.
--
-- Lena leads group one, Mona holds Manage members in it and Pat is a plain
-- member. Otto leads group two. Org B has its own owner. Nora is the member
-- without an account, made for group one.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/members_without_account_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(72);

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  lena uuid := gen_random_uuid();
  mona uuid := gen_random_uuid();
  pat uuid := gen_random_uuid();
  otto uuid := gen_random_uuid();
  nora uuid := gen_random_uuid();
  g1 uuid;
  g2 uuid;
  team uuid;
  fam uuid;
  spouse uuid;
begin
  org_a := public.provision_organization('No Account Org A', 'owner-a@noacct.example.test');
  org_b := public.provision_organization('No Account Org B', 'owner-b@noacct.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Lena', 'lena@noacct.example.test', 'approved'),
    (org_a, 'Mona', 'mona@noacct.example.test', 'approved'),
    (org_a, 'Pat', 'pat@noacct.example.test', 'approved'),
    (org_a, 'Otto', 'otto@noacct.example.test', 'approved'),
    (org_a, 'Ivy', 'invited@noacct.example.test', 'pending');
  insert into auth.users (id, email) values
    (owner_a, 'owner-a@noacct.example.test'),
    (owner_b, 'owner-b@noacct.example.test'),
    (lena, 'lena@noacct.example.test'),
    (mona, 'mona@noacct.example.test'),
    (pat, 'pat@noacct.example.test'),
    (otto, 'otto@noacct.example.test');

  -- Whether members of other groups see each other is the church's setting;
  -- "shared_groups" keeps the group boundary visible to the assertions below.
  update public.organizations set directory_visibility = 'shared_groups' where id in (org_a, org_b);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into g1;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into g2;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, g1, lena, 'leader'), (org_a, g1, mona, 'member'), (org_a, g1, pat, 'member'),
    (org_a, g2, otto, 'leader');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, g1, mona, 'members');
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, g1, 'Greeters', true) returning id into team;
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, team, lena, true), (org_a, team, pat, false);

  insert into public.family_units (org_id, family_name) values (org_a, 'Household') returning id into fam;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_a, fam, 'Sam', 'spouse') returning id into spouse;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (org_a, fam, spouse, 'spouse@noacct.example.test');

  -- Nora is added to group one by Lena. The org id in the metadata names the
  -- other church on purpose: the org must come from the row and nothing else.
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (nora, org_a, g1, 'Nora', 'Nolan', lena);
  insert into auth.users (id, email, raw_app_meta_data) values
    (nora, 'no-login-' || gen_random_uuid() || '@no-login.invalid', jsonb_build_object('org_id', org_b));

  perform set_config('na.org_a', org_a::text, true);
  perform set_config('na.org_b', org_b::text, true);
  perform set_config('na.owner_a', owner_a::text, true);
  perform set_config('na.owner_b', owner_b::text, true);
  perform set_config('na.lena', lena::text, true);
  perform set_config('na.mona', mona::text, true);
  perform set_config('na.pat', pat::text, true);
  perform set_config('na.otto', otto::text, true);
  perform set_config('na.nora', nora::text, true);
  perform set_config('na.g1', g1::text, true);
  perform set_config('na.g2', g2::text, true);
  perform set_config('na.team', team::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('na.' || _name)::uuid;
$$;

create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- rows:<n> or the SQLSTATE. The write is undone unless _keep.
create function pg_temp.try(_who text, _sql text, _keep boolean default false) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
    if not _keep then
      raise exception using errcode = 'P0U01';
    end if;
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- How many of the given profiles the person can read.
create function pg_temp.sees(_who text, _target text) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform pg_temp.enter(_who);
  select count(*) into n from public.profiles p where p.id = pg_temp.id(_target);
  set local role none;
  return n;
end $$;

-- Creates an auth user with the given id and address: 'created' or the SQLSTATE.
create function pg_temp.new_user(_id uuid, _email text) returns text language plpgsql as $$
begin
  insert into auth.users (id, email) values (_id, _email);
  return 'created';
exception when others then
  return sqlstate;
end $$;

create function pg_temp.start_sql(_group text, _id uuid, _by text) returns text language sql stable as $$
  select format(
    'insert into public.member_without_account_adds (id, group_id, first_name, last_name, created_by)
     values (%L, %L, ''Ned'', ''Nolan'', %L)',
    _id, pg_temp.id(_group), pg_temp.id(_by));
$$;

create function pg_temp.add_sql(_group text, _who text) returns text language sql stable as $$
  select format(
    'insert into public.group_members (group_id, profile_id, role) values (%L, %L, ''member'')',
    pg_temp.id(_group), pg_temp.id(_who));
$$;

create function pg_temp.edit_sql(_group text, _who text, _first text, _last text, _email text, _phone text)
  returns text language sql stable as $$
  select format(
    'select public.group_member_without_account_update(%L, %L, %L, %L, %L, %L)',
    pg_temp.id(_group), pg_temp.id(_who), _first, _last, _email, _phone);
$$;

-- ── The profile the trigger makes ───────────────────────────────────────────
select is(
  (select org_id from public.profiles where id = pg_temp.id('nora')), pg_temp.id('org_a'),
  'the profile lands in the group''s org, not the org named in the metadata');
select is(
  (select row(first_name, last_name, email, role, relationship, has_login, email_event_reminders, email_supper_club)::text
     from public.profiles where id = pg_temp.id('nora')),
  '(Nora,Nolan,,member,primary,f,f,f)',
  'the name from the row, no address, role member, no sign-in, event and Supper club email off');
select is(
  (select row(group_id, role, added_by)::text from public.group_members where profile_id = pg_temp.id('nora')),
  format('(%s,member,%s)', pg_temp.id('g1'), pg_temp.id('lena')),
  'they are a member of that group and no other, added by the leader');
select is(
  (select count(*) from public.member_without_account_adds), 0::bigint,
  'the row is gone once it is used');
select ok(
  (select has_login from public.profiles where id = pg_temp.id('pat')),
  'a person who signed up the usual way has a sign-in');

-- ── Who may start an add ────────────────────────────────────────────────────
select set_config('na.ned', gen_random_uuid()::text, true);
select is(pg_temp.try('pat', pg_temp.start_sql('g1', pg_temp.id('ned'), 'pat')), '42501',
  'a plain member cannot start an add');
select is(pg_temp.try('otto', pg_temp.start_sql('g1', pg_temp.id('ned'), 'otto')), '42501',
  'the leader of another group cannot start one for this group');
-- The row defaults to the caller's org and a church admin passes the insert
-- policy there, so it is the composite key into groups that refuses it.
select is(pg_temp.try('owner_b', pg_temp.start_sql('g1', pg_temp.id('ned'), 'owner_b')), '23503',
  'another church cannot start one');
select is(pg_temp.try('lena', pg_temp.start_sql('g1', pg_temp.id('ned'), 'pat')), '42501',
  'nobody starts one in another person''s name');
select is(pg_temp.try('mona', pg_temp.start_sql('g1', pg_temp.id('ned'), 'mona')), 'rows:1',
  'a member with Manage members starts one');
select is(
  pg_temp.try('lena', format(
    'insert into public.member_without_account_adds (id, group_id, first_name, last_name, created_by)
     values (%L, %L, '' '', ''Nolan'', %L)', gen_random_uuid(), pg_temp.id('g1'), pg_temp.id('lena'))),
  '23514', 'a blank name is refused');
select is(pg_temp.try('lena', pg_temp.start_sql('g1', pg_temp.id('ned'), 'lena'), true), 'rows:1',
  'the leader starts one');
select is(
  pg_temp.try('mona', 'delete from public.member_without_account_adds'), 'rows:0',
  'only whoever started an add can withdraw it');
select is(
  pg_temp.try('lena', format('update public.member_without_account_adds set group_id = %L', pg_temp.id('g2'))),
  '42501', 'and nobody can point it at another group');

-- ── Which auth users the trigger admits ─────────────────────────────────────
select is(
  pg_temp.new_user(gen_random_uuid(), 'no-login-x@no-login.invalid'),
  'TN001', 'the placeholder domain alone admits nobody: there is no row for that id');
select is(
  pg_temp.new_user(pg_temp.id('ned'), 'ned@noacct.example.test'),
  'TN001', 'a started add takes only a placeholder address, never a real one');
select is(
  pg_temp.new_user(pg_temp.id('ned'), 'no-login-x@no-login.invalid.example.test'),
  'TN001', 'nor one that only starts like a placeholder');
select is(
  pg_temp.new_user(gen_random_uuid(), 'nobody@noacct.example.test'),
  'TN001', 'an ordinary sign-up with no approval is still refused');
select is(
  pg_temp.new_user(pg_temp.id('ned'), 'no-login-' || gen_random_uuid() || '@no-login.invalid'),
  'created', 'the id of a started add with its placeholder address is admitted');
select is(
  (select row(p.first_name, p.has_login, gm.group_id)::text
     from public.profiles p join public.group_members gm on gm.profile_id = p.id
    where p.id = pg_temp.id('ned')),
  format('(Ned,f,%s)', pg_temp.id('g1')),
  'and is a member without an account in the group');

-- ── has_login is not a client's to change ───────────────────────────────────
select is(
  pg_temp.try('pat', format('update public.profiles set has_login = false where id = %L', pg_temp.id('pat'))),
  '42501', 'a member cannot clear their own has_login');
select is(
  pg_temp.try('owner_a', format('update public.profiles set has_login = true where id = %L', pg_temp.id('nora'))),
  '42501', 'a church admin cannot give the person a sign-in by setting the flag');
select is(
  pg_temp.try('owner_a', format('update public.profiles set bio = ''x'' where id = %L', pg_temp.id('nora'))),
  'rows:1', 'a church admin still edits the rest of the profile');

-- ── The group and its teams ─────────────────────────────────────────────────
select is(
  pg_temp.try('lena', format(
    'delete from public.group_members where group_id = %L and profile_id = %L',
    pg_temp.id('g1'), pg_temp.id('ned')), true),
  'rows:1', 'the leader removes one from the group');
select is(pg_temp.try('pat', pg_temp.add_sql('g1', 'ned')), '42501', 'a plain member cannot add them back');
select is(pg_temp.try('otto', pg_temp.add_sql('g1', 'ned')), '42501',
  'nor the leader of another group, to this one');
select is(pg_temp.try('mona', pg_temp.add_sql('g1', 'ned')), 'rows:1', 'a member with Manage members can');
select is(
  pg_temp.try('lena', format(
    'insert into public.team_members (team_id, profile_id) values (%L, %L)',
    pg_temp.id('team'), pg_temp.id('nora')), true),
  'rows:1', 'the leader puts a member without an account on a team');

-- ── Who sees them ───────────────────────────────────────────────────────────
select is(pg_temp.sees('pat', 'nora'), 1::bigint, 'a member of the group sees them');
select is(pg_temp.sees('otto', 'nora'), pg_temp.sees('otto', 'pat'),
  'someone in another group sees them exactly as they see any member of this group');
select is(pg_temp.sees('otto', 'nora'), 0::bigint, 'which is not at all while the church keeps groups apart');
select is(pg_temp.sees('owner_b', 'nora'), 0::bigint, 'another church sees nothing');
select is(pg_temp.sees('pat', 'ned'), 0::bigint, 'one who is in no group is seen by no member');
select is(pg_temp.sees('owner_a', 'ned'), 1::bigint, 'but by the church admin');

select pg_temp.enter('pat');
select is(
  (select has_login from public.profiles_directory where id = pg_temp.id('nora')), false,
  'the directory view carries has_login');
set local role none;

-- ── Editing them ────────────────────────────────────────────────────────────
select is_definer('public', 'group_member_without_account_update',
  array['uuid', 'uuid', 'text', 'text', 'text', 'text'],
  'group_member_without_account_update is SECURITY DEFINER');
select ok(
  not has_function_privilege('anon',
    'public.group_member_without_account_update(uuid,uuid,text,text,text,text)', 'execute'),
  'anon may not execute it');

select is(pg_temp.try('pat', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', null, null)), 'NA001',
  'a plain member cannot edit them');
select is(pg_temp.try('otto', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', null, null)), 'NA001',
  'the leader of another group cannot edit them');
select is(pg_temp.try('otto', pg_temp.edit_sql('g2', 'nora', 'X', 'Y', null, null)), 'NA002',
  'not even by naming their own group, which the person is not in');
select is(pg_temp.try('owner_b', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', null, null)), 'NA001',
  'another church cannot edit them');
select is(
  pg_temp.try('lena', format('update public.profiles set first_name = ''X'' where id = %L', pg_temp.id('nora'))),
  'rows:0', 'a leader''s direct update of the profile touches nothing');
select is(
  (select first_name from public.profiles where id = pg_temp.id('nora')), 'Nora',
  'and every refusal left the name as it was');

select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'pat', 'X', 'Y', null, null)), 'NA002',
  'a member with an account cannot be edited this way');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'ned', 'X', 'Y', null, null)), 'NA002',
  'nor a member without an account who is not in the group');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', ' ', 'Y', null, null)), 'NA004',
  'a blank first name is refused');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', 'not-an-address', null)), 'NA004',
  'an email that is not an address is refused');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', 'PAT@noacct.example.test', null)), 'NA003',
  'an address another person in the church has is refused, whatever its capitals');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', 'invited@noacct.example.test', null)), 'NA003',
  'an address someone was invited at is refused');
select is(pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'X', 'Y', 'Spouse@noacct.example.test', null)), 'NA003',
  'so is one with a household invite not yet accepted');
select is(pg_temp.try('owner_a', format('update public.profiles set email = %L where id = %L',
    'PAT@noacct.example.test', pg_temp.id('nora'))), 'NA003',
  'the church admin''s Edit member form, which updates the profile, is refused the same address');
select is(pg_temp.try('owner_a', format('update public.profiles set email = %L where id = %L',
    'invited@noacct.example.test', pg_temp.id('nora'))), 'NA003',
  'and an address someone was invited at');
select is(pg_temp.try('owner_a', format('update public.profiles set email = %L where id = %L',
    'nora@noacct.example.test', pg_temp.id('nora'))), 'rows:1',
  'but gives them an address no one has');
select is(pg_temp.try('owner_a', pg_temp.edit_sql('g1', 'nora', 'Nora', 'Nolan-Reed', null, null), true), 'rows:1',
  'a church admin, who may add them, edits them without a role in the group');
select is(
  (select last_name from public.profiles where id = pg_temp.id('nora')), 'Nolan-Reed',
  'and the profile carries the church admin''s edit');

select is(pg_temp.try('mona', pg_temp.edit_sql('g1', 'nora', 'Norah', 'Nolan', null, '555-0100'), true), 'rows:1',
  'a member with Manage members edits them');
select is(
  (select row(first_name, last_name, phone_mobile)::text from public.profiles where id = pg_temp.id('nora')),
  '(Norah,Nolan,555-0100)',
  'and the profile carries their edit');

-- ── Email only once they have an address ────────────────────────────────────
select pg_temp.enter('lena');
select is(public.serving_team_email_count(pg_temp.id('team')), 2,
  'with no address they are not among the team''s email recipients');
set local role none;

select is(
  pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', ' Nora ', 'Nolan', ' nora@noacct.example.test ', ' 555-0101 '), true),
  'rows:1', 'the leader sets a name, an address and a phone');
select is(
  (select row(first_name, last_name, email, phone_mobile, has_login)::text
     from public.profiles where id = pg_temp.id('nora')),
  '(Nora,Nolan,nora@noacct.example.test,555-0101,f)',
  'trimmed, saved on the profile, and still no sign-in');
select ok(
  (select email ~ '^no-login-[0-9a-f-]{36}@no-login\.invalid$' from auth.users where id = pg_temp.id('nora')),
  'the address on the auth user is still the placeholder');

select pg_temp.enter('lena');
select is(public.serving_team_email_count(pg_temp.id('team')), 3,
  'with an address they are among the team''s email recipients');
set local role none;

select is(
  pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'Nora', 'Nolan', 'nora@noacct.example.test', null), true),
  'rows:1', 'saving their own address again is not a duplicate');
select is(
  pg_temp.try('lena', pg_temp.edit_sql('g1', 'nora', 'Nora', 'Nolan', null, null), true),
  'rows:1', 'the leader clears the address and phone');
select is(
  (select row(email, phone_mobile)::text from public.profiles where id = pg_temp.id('nora')), '(,)',
  'and both are empty again');

-- ── Removing them ───────────────────────────────────────────────────────────
select is(
  pg_temp.try('pat', format(
    'delete from public.group_members where group_id = %L and profile_id = %L',
    pg_temp.id('g1'), pg_temp.id('nora'))),
  'rows:0', 'a plain member''s remove touches nothing');

-- ── Requests and invites take the address lock ──────────────────────────────
-- One session cannot race another, so these show the lock is taken; while it
-- is held, an address edit in the same church waits for it.
select trigger_is('public', 'access_requests', 'access_requests_member_without_account_email_lock',
  'public', 'member_without_account_email_lock', 'an access request takes the address lock');
select trigger_is('public', 'family_invites', 'family_invites_member_without_account_email_lock',
  'public', 'member_without_account_email_lock', 'so does a household invite');

create function pg_temp.holds_email_lock(_org uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from pg_catalog.pg_locks l
    where l.locktype = 'advisory'
      and l.pid = pg_catalog.pg_backend_pid()
      and l.granted
      and l.classid = pg_catalog.hashtext('public.profiles:member_without_account_email')::oid
      and l.objid = pg_catalog.hashtext(_org::text)::oid
      and l.objsubid = 2
  );
$$;

select set_config('na.org_c', gen_random_uuid()::text, true);
select set_config('na.org_d', gen_random_uuid()::text, true);
insert into public.organizations (id, name) values
  (pg_temp.id('org_c'), 'No Account Org C'), (pg_temp.id('org_d'), 'No Account Org D');

select ok(not pg_temp.holds_email_lock(pg_temp.id('org_c')), 'a new church''s address lock is free');
insert into public.access_requests (org_id, name, email, status)
  values (pg_temp.id('org_c'), 'Ria', 'ria@noacct.example.test', 'pending');
select ok(pg_temp.holds_email_lock(pg_temp.id('org_c')),
  'an access request holds its church''s address lock until it commits');

select ok(not pg_temp.holds_email_lock(pg_temp.id('org_d')), 'another new church''s lock is free');
do $$
declare
  fam uuid;
  spouse uuid;
begin
  insert into public.family_units (org_id, family_name) values (pg_temp.id('org_d'), 'Household D')
    returning id into fam;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (pg_temp.id('org_d'), fam, 'Sky', 'spouse') returning id into spouse;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (pg_temp.id('org_d'), fam, spouse, 'sky@noacct.example.test');
end $$;
select ok(pg_temp.holds_email_lock(pg_temp.id('org_d')),
  'a household invite holds its church''s address lock until it commits');

select * from finish();
rollback;
