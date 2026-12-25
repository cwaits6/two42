-- Member since and Joined two42. Pins who sets, changes and clears a person's
-- Member since and who is refused, what each reader gets back, that a join
-- fills the date in and a copied membership does not, that nobody edits
-- Joined two42, and that profiles.created_at tells nobody anything.
--
-- Church A, in a time zone whose calendar day is never the database's (a day
-- ahead of UTC late in the UTC day, a day behind it early on). Group one:
-- lead and lena (leaders), penn (a leader moved back to pending), mel, ben,
-- mgr (holds Manage members), ida (hidden), pia (pending), noa and nia (no
-- account). Group two: otto (leader), ben, nia. Group three: acct, nia. Kin is
-- in mel's household and in no group; owner_a is the church admin and in no
-- group. Zed is in another church. Everyone above was in their groups before
-- the dates existed. The j people, nell and sue join during the test.
--
-- Run it on the stack that has this branch's migrations (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/member_since_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  org_c uuid;
  who text;
  person uuid;
  home uuid;
  grp uuid;
  grp_2 uuid;
  grp_3 uuid;
  grp_open uuid;
  grp_b uuid;
begin
  -- Memberships made here stand for the ones that were there before.
  perform set_config('app.member_since_copy', 'on', true);

  org_a := public.provision_organization('Member Since Org A', 'owner-a@since.example.test');
  org_b := public.provision_organization('Member Since Org B', 'owner-b@since.example.test');
  org_c := public.provision_organization('Member Since Org C', 'owner-c@since.example.test');
  -- UTC+14 from 11:00 UTC, UTC-11 before it: the church's day always differs from UTC's.
  perform set_config('ms.zone',
    case when extract(hour from now() at time zone 'UTC') >= 11 then 'Pacific/Kiritimati' else 'Pacific/Pago_Pago' end, true);
  update public.organizations set timezone = current_setting('ms.zone'), group_discovery = true where id = org_a;
  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_a, 'group three') returning id into grp_3;
  insert into public.groups (org_id, name, join_policy) values (org_a, 'open group', 'open') returning id into grp_open;
  insert into public.groups (org_id, name) values (org_b, 'group B') returning id into grp_b;
  perform set_config('ms.org_a', org_a::text, true);
  perform set_config('ms.org_c', org_c::text, true);
  perform set_config('ms.one', grp::text, true);
  perform set_config('ms.two', grp_2::text, true);
  perform set_config('ms.three', grp_3::text, true);
  perform set_config('ms.open', grp_open::text, true);
  perform set_config('ms.b', grp_b::text, true);

  insert into public.access_requests (org_id, name, email, status)
  select case when w = 'zed' then org_b else org_a end, w, w || '@since.example.test', 'approved'
  from unnest(array['lead', 'lena', 'penn', 'mel', 'ben', 'mgr', 'ida', 'pia', 'otto', 'acct', 'kin', 'zed',
                    'j1', 'j2', 'j3', 'j4', 'j5']) as w;
  foreach who in array array['owner-a', 'owner-b', 'owner-c', 'lead', 'lena', 'penn', 'mel', 'ben', 'mgr', 'ida',
                             'pia', 'otto', 'acct', 'kin', 'zed', 'j1', 'j2', 'j3', 'j4', 'j5'] loop
    person := gen_random_uuid();
    insert into auth.users (id, email) values (person, who || '@since.example.test');
    update public.profiles set first_name = who, last_name = 'Listed', family_id = null where id = person;
    perform set_config('ms.' || replace(who, '-', '_'), person::text, true);
  end loop;
  foreach who in array array['noa', 'nia'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'Listed', current_setting('ms.lead')::uuid);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    perform set_config('ms.' || who, person::text, true);
  end loop;

  -- provision_organization and sign-up may have put people in a group.
  delete from public.group_members gm
  where gm.org_id = org_a and gm.profile_id not in (current_setting('ms.noa')::uuid, current_setting('ms.nia')::uuid);
  insert into public.group_members (org_id, group_id, profile_id, role)
  select org_a, grp, current_setting('ms.' || w)::uuid, case when w in ('lead', 'lena', 'penn') then 'leader' else 'member' end
  from unnest(array['lead', 'lena', 'penn', 'mel', 'ben', 'mgr', 'ida', 'pia']) as w;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_2, current_setting('ms.otto')::uuid, 'leader'),
    (org_a, grp_2, current_setting('ms.ben')::uuid, 'member'),
    (org_a, grp_2, current_setting('ms.nia')::uuid, 'member'),
    (org_a, grp_3, current_setting('ms.acct')::uuid, 'leader'),
    (org_a, grp_3, current_setting('ms.nia')::uuid, 'member'),
    (org_a, grp_open, current_setting('ms.otto')::uuid, 'leader'),
    (org_b, grp_b, current_setting('ms.zed')::uuid, 'leader')
  on conflict do nothing;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by)
    values (org_a, grp, current_setting('ms.mgr')::uuid, 'members', current_setting('ms.lead')::uuid);

  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into home;
  update public.profiles set family_id = home, relationship = case when first_name = 'kin' then 'spouse' else 'primary' end
    where id in (current_setting('ms.mel')::uuid, current_setting('ms.kin')::uuid);
  update public.profiles set is_unlisted = true where id = current_setting('ms.ida')::uuid;
  update public.profiles set role = 'pending'
    where id in (current_setting('ms.penn')::uuid, current_setting('ms.pia')::uuid);

  delete from public.group_member_since s where s.org_id in (org_a, org_b, org_c);
  perform set_config('app.member_since_copy', '', true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('ms.' || _name)::uuid;
$$;

-- The church's calendar day, which is never the database's.
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone current_setting('ms.zone'))::date;
$$;
select isnt(pg_temp.today(), (now() at time zone 'UTC')::date, 'the church''s day is not the database''s day');

-- One value a signed-in person reads, as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ms.' || _who))::text, true);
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

-- A statement a signed-in person runs: 'ok', or the SQLSTATE.
create function pg_temp.try(_who text, _sql text) returns text language plpgsql as $$
declare out text := 'ok';
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ms.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

create function pg_temp.save(_who text, _group text, _person text, _year int, _month int, _day int default null)
  returns text language sql as $$
  select pg_temp.try(_who, format('select public.member_since_save(%L, %L, %L, %L, %L)',
    pg_temp.id(_group), pg_temp.id(_person), _year, _month, _day));
$$;

-- What is stored for a person in a group: "year-month-day origin setter", or null for no row.
create function pg_temp.stored(_person text, _group text) returns text language sql stable as $$
  select concat_ws('-', s.since_year, s.since_month, s.since_day) || ' ' || s.origin
         || coalesce(' ' || (select p.first_name from public.profiles p where p.id = s.changed_by), '')
  from public.group_member_since s
  join public.group_members gm on gm.id = s.group_member_id
  where gm.profile_id = pg_temp.id(_person) and gm.group_id = pg_temp.id(_group);
$$;

-- What a reader gets for a person from the group's dates: every column, or null for no row.
create function pg_temp.dates(_who text, _group text, _person text) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select row(since_year, since_month, since_day, since_origin, changed_by is not null, joined_year, joined_month)::text
       from public.group_member_dates(%L) where profile_id = %L', pg_temp.id(_group), pg_temp.id(_person)));
$$;

create function pg_temp.named(_who text, _group text) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select string_agg(p.first_name, '','' order by p.first_name)
       from public.group_member_dates(%L) d join public.profiles p on p.id = d.profile_id', pg_temp.id(_group)));
$$;

create function pg_temp.filled_today() returns text language sql stable as $$
  select concat_ws('-', extract(year from pg_temp.today()), extract(month from pg_temp.today()),
                   extract(day from pg_temp.today())) || ' filled';
$$;

-- ── Nobody reaches the tables ───────────────────────────────────────────────
select ok(
  not has_table_privilege(r, t, 'select') and not has_table_privilege(r, t, 'insert')
    and not has_table_privilege(r, t, 'update') and not has_table_privilege(r, t, 'delete'),
  format('%s holds nothing on %s', r, t))
from unnest(array['anon', 'authenticated']) r, unnest(array['public.group_member_since', 'public.account_dates']) t;

select is(pg_temp.read_as('lead', 'select count(*) from public.group_member_since'), '42501',
  'a leader cannot read Member since from the table');
select is(pg_temp.read_as('lead', 'select count(*) from public.account_dates'), '42501',
  'nor an account''s dates');
select is(pg_temp.try('mel', format('insert into public.group_member_since (group_member_id, group_id, since_year, since_month, origin)
  select id, group_id, 2001, 1, ''set'' from public.group_members where profile_id = %L', pg_temp.id('mel'))), '42501',
  'a member cannot insert a date directly');
select is(pg_temp.try('lead', 'update public.group_member_since set since_year = 2001'), '42501',
  'a leader cannot update one directly');
select is(pg_temp.try('owner_a', 'update public.account_dates set account_created_at = now()'), '42501',
  'nobody edits Joined two42, a church admin included');

select ok(
  has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'),
  format('%s is for signed-in people only', f))
from unnest(array['public.group_member_dates(uuid)', 'public.own_member_since()',
                  'public.member_since_save(uuid, uuid, integer, integer, integer)']) f;
select ok(
  not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'),
  format('%s cannot be called by a client', f))
from unnest(array['public.profiles_start_account_dates()', 'public.profiles_account_made()',
                  'public.group_members_fill_member_since()']) f;

-- ── People already in the group show nothing ────────────────────────────────
select is((select count(*) from public.group_member_since where org_id = pg_temp.id('org_a')), 0::bigint,
  'nobody who was in a group before has a date');
select is(pg_temp.dates('mel', 'one', 'ben'), '(,,,,f,,)', 'so a member reads none for them');
select is(pg_temp.named('mel', 'one'), 'ben,lead,lena,mel,mgr,nia,noa',
  'a member gets a row for each person in the group, and none for a pending or a hidden one');
select is(pg_temp.named('lead', 'one'), 'ben,lead,lena,mel,mgr,nia,noa', 'a leader gets the same people');

-- ── A member sets, changes and clears their own ─────────────────────────────
select is(pg_temp.save('mel', 'one', 'mel', 2015, 9), 'ok', 'a member sets their own with a month and a year');
select is(pg_temp.stored('mel', 'one'), '2015-9 set mel', 'and it is stored with who set it');
select is(pg_temp.save('mel', 'one', 'mel', 2014, 2, 28), 'ok', 'they change it, with a day');
select is(pg_temp.stored('mel', 'one'), '2014-2-28 set mel', 'and the day is kept');
select is(pg_temp.save('mel', 'one', 'mel', null, null), 'ok', 'they clear it');
select is(pg_temp.stored('mel', 'one'), ' cleared mel', 'and the row says who cleared it, with no date');
select is(pg_temp.save('mel', 'one', 'mel', 2015, 9), 'ok', 'and set it again after clearing');

select is(pg_temp.save('ben', 'one', 'ben', 2010, 1), 'ok', 'a person in two groups sets one');
select is(pg_temp.save('ben', 'two', 'ben', 2019, 6, 2), 'ok', 'and the other');
select is(pg_temp.stored('ben', 'one') || ' / ' || pg_temp.stored('ben', 'two'), '2010-1 set ben / 2019-6-2 set ben',
  'each group keeps its own date');
select is(
  pg_temp.read_as('ben', 'select string_agg(concat_ws(''-'', since_year, since_month, since_day), '','' order by since_year) from public.own_member_since()'),
  '2010-1,2019-6-2', 'and they read both back');

-- ── A leader sets, changes and clears anyone's ──────────────────────────────
select is(pg_temp.save('lead', 'one', 'mel', 2013, 5), 'ok', 'a leader changes a member''s date');
select is(pg_temp.stored('mel', 'one'), '2013-5 set lead', 'and the last edit wins');
select is(pg_temp.save('mel', 'one', 'mel', 2015, 9), 'ok', 'the member changes it back');
select is(pg_temp.save('lead', 'one', 'noa', 2008, 11, 3), 'ok', 'a leader sets a member without an account''s date');
select is(pg_temp.stored('noa', 'one'), '2008-11-3 set lead', 'and it is stored');
select is(pg_temp.save('lead', 'one', 'pia', 2020, 4), 'ok', 'a leader sets a pending member''s date');
select is(pg_temp.save('lead', 'one', 'pia', null, null), 'ok', 'and clears it');
select is(pg_temp.stored('pia', 'one'), ' cleared lead', 'which is stored as cleared by them');
select is(pg_temp.save('mgr', 'one', 'mgr', 2016, 7), 'ok', 'a member with Manage members sets their own, as any member does');

-- ── A date that is not allowed ──────────────────────────────────────────────
select is(pg_temp.save('mel', 'one', 'mel', 2015, null), 'MS002', 'a year with no month is refused');
select is(pg_temp.save('mel', 'one', 'mel', null, 9), 'MS002', 'a month with no year is refused');
select is(pg_temp.save('mel', 'one', 'mel', null, null, 4), 'MS002', 'a day alone is refused');
select is(pg_temp.save('mel', 'one', 'mel', 2015, 13), 'MS002', 'a month that does not exist is refused');
select is(pg_temp.save('mel', 'one', 'mel', 1815, 9), 'MS002', 'a year before 1900 is refused');
select is(pg_temp.save('mel', 'one', 'mel', 2015, 2, 30), 'MS003', 'a day that is not in the month is refused');
select is(pg_temp.save('mel', 'one', 'mel', 2023, 2, 29), 'MS003', 'February 29 in a year without one is refused');
select is(pg_temp.save('mel', 'one', 'mel', 2015, 9, 0), 'MS003', 'day zero is refused');
select is(pg_temp.save('mel', 'one', 'mel', extract(year from pg_temp.today())::int + 1, 1), 'MS004',
  'next year is refused');
select is(pg_temp.save('mel', 'one', 'mel',
    extract(year from pg_temp.today() + interval '1 month')::int,
    extract(month from pg_temp.today() + interval '1 month')::int), 'MS004', 'next month is refused');
select is(pg_temp.save('mel', 'one', 'mel',
    extract(year from pg_temp.today() + 1)::int, extract(month from pg_temp.today() + 1)::int,
    extract(day from pg_temp.today() + 1)::int), 'MS004', 'the day after the church''s today is refused');
select is(pg_temp.stored('mel', 'one'), '2015-9 set mel', 'and none of them changed the date');
select is(pg_temp.save('ben', 'two', 'ben', 2024, 2, 29), 'ok', 'a leap day is accepted');
select is(pg_temp.save('ben', 'two', 'ben',
    extract(year from pg_temp.today())::int, extract(month from pg_temp.today())::int,
    extract(day from pg_temp.today())::int), 'ok', 'the church''s today is accepted, also while the database''s day is behind it');
select is(pg_temp.save('ben', 'two', 'ben',
    extract(year from pg_temp.today())::int, extract(month from pg_temp.today())::int), 'ok',
  'this month with no day is accepted');
select is(pg_temp.save('ben', 'two', 'ben', 2019, 6, 2), 'ok', 'and the date goes back');

-- ── Who cannot change or clear one ──────────────────────────────────────────
select is(pg_temp.save(who, 'one', 'mel', y, m), '42501', why)
from (values
  ('ben', 2001, 1, 'another member cannot change someone''s date'),
  ('ben', null, null, 'or clear it'),
  ('otto', 2001, 1, 'a leader of another group cannot change it'),
  ('otto', null, null, 'or clear it'),
  ('mgr', 2001, 1, 'a member with Manage members cannot change it'),
  ('mgr', null, null, 'or clear it'),
  ('owner_a', 2001, 1, 'a church admin who does not lead the group cannot change it'),
  ('owner_a', null, null, 'or clear it'),
  ('kin', 2001, 1, 'someone in the same household cannot change it'),
  ('zed', 2001, 1, 'someone in another church cannot change it')
) as t (who, y, m, why);
select is(pg_temp.save('mel', 'two', 'mel', 2001, 1), '42501', 'a person cannot set a date in a group they are not in');
select is(pg_temp.save('lead', 'two', 'ben', 2001, 1), '42501', 'a leader cannot set one in a group they do not lead');
select is(pg_temp.stored('mel', 'one') || ' / ' || pg_temp.stored('ben', 'two'), '2015-9 set mel / 2019-6-2 set ben',
  'and every date is as it was');

-- ── A person moved back to pending ──────────────────────────────────────────
select is(pg_temp.save('pia', 'one', 'pia', 2001, 1), '42501', 'a pending member cannot set their own');
select is(pg_temp.save('penn', 'one', 'penn', 2001, 1), '42501', 'a leader moved back to pending cannot set their own');
select is(pg_temp.save('penn', 'one', 'mel', 2001, 1), '42501', 'or anyone''s in the group they led');
select is(pg_temp.save('penn', 'one', 'mel', null, null), '42501', 'or clear one');
select is(pg_temp.named('penn', 'one'), null, 'they read nobody''s dates');
select is(pg_temp.read_as('penn', 'select count(*) from public.own_member_since()'), '0', 'and not their own');
select is(pg_temp.stored('mel', 'one') || ' / ' || coalesce(pg_temp.stored('penn', 'one'), 'none'),
  '2015-9 set mel / none', 'and nothing changed');

-- ── Saving what is already there is not an edit ─────────────────────────────
select is(pg_temp.save('lead', 'one', 'mel', 2015, 9), 'ok', 'a leader saves the date a member already has');
select is(pg_temp.stored('mel', 'one'), '2015-9 set mel', 'and the member is still who set it');
select is(pg_temp.save('lead', 'one', 'lena', null, null), 'ok', 'a leader saves No date for someone who never had one');
select is(pg_temp.stored('lena', 'one'), null, 'and nothing is written');

-- ── What a member reads, and what a leader reads ────────────────────────────
-- A moment in April in the church's zone and in another month in UTC.
update public.account_dates
  set account_created_at = case current_setting('ms.zone')
    when 'Pacific/Kiritimati' then '2021-03-31 12:00+00'::timestamptz else '2021-05-01 05:00+00'::timestamptz end
  where profile_id = pg_temp.id('mel');
select is(pg_temp.dates('ben', 'one', 'mel'), '(2015,9,,,f,,)',
  'a member reads the date, and not who set it or when the account was made');
select is(pg_temp.dates('lead', 'one', 'mel'), '(2015,9,,set,t,2021,4)',
  'a leader also reads that it was set, by whom, and the month and year of the account in the church''s time zone');
select is(pg_temp.dates('mgr', 'one', 'mel'), '(2015,9,,,f,,)', 'a member with Manage members reads what a member does');
select is(pg_temp.dates('ben', 'one', 'pia'), null, 'a pending person has no row');
select is(pg_temp.dates('lead', 'one', 'noa'), '(2008,11,3,set,t,,)',
  'a member without an account has no Joined two42');
select is(pg_temp.named('otto', 'one'), null, 'a leader of another group reads nothing of this one');
select is(pg_temp.named('owner_a', 'one'), null, 'nor a church admin who is not in it');
select is(pg_temp.named('kin', 'one'), null, 'nor someone in a member''s household');
select is(pg_temp.named('zed', 'one'), null, 'nor another church');
select is(pg_temp.dates('otto', 'two', 'ben'), '(2019,6,2,set,t,' || extract(year from pg_temp.today()) || ','
    || extract(month from pg_temp.today()) || ')', 'the leader of the other group reads that group''s own date');
select is(pg_temp.read_as('zed', 'select count(*) from public.own_member_since()'), '1',
  'a person in another church reads only their own membership');

-- A name is dropped with the account.
select is(pg_temp.save('lena', 'one', 'ben', 2011, 8), 'ok', 'a second leader sets a date');
select is(pg_temp.dates('lead', 'one', 'ben'), '(2011,8,,set,t,' || extract(year from pg_temp.today()) || ','
    || extract(month from pg_temp.today()) || ')', 'and the first leader reads who');
delete from auth.users where id = pg_temp.id('lena');
select is(pg_temp.dates('lead', 'one', 'ben'), '(2011,8,,set,f,' || extract(year from pg_temp.today()) || ','
    || extract(month from pg_temp.today()) || ')', 'once that account is deleted the date stays and names nobody');

-- ── A hidden person ─────────────────────────────────────────────────────────
select is(pg_temp.save('ida', 'one', 'ida', 2005, 3), 'ok', 'a hidden person sets their own');
select is(pg_temp.read_as('ida', 'select concat_ws(''-'', since_year, since_month) from public.own_member_since()'),
  '2005-3', 'and reads it back');
select is(pg_temp.dates('mel', 'one', 'ida'), null, 'a member cannot read it');
select is(pg_temp.dates('lead', 'one', 'ida'), null, 'nor a leader');
select is(pg_temp.dates('ida', 'one', 'ida'), null, 'and it is not among the group''s dates for them either');
select is(pg_temp.save('lead', 'one', 'ida', 2001, 1), '42501', 'a leader cannot change it');
select is(pg_temp.save('lead', 'one', 'ida', null, null), '42501', 'or clear it');
select is(pg_temp.stored('ida', 'one'), '2005-3 set ida', 'and it is as they set it');

-- ── Every way into a group fills the date in ────────────────────────────────
select is(pg_temp.read_as('j1', format('select public.join_group(%L)', pg_temp.id('open'))), 'joined',
  'someone joins a group that is open to join');
select is(pg_temp.stored('j1', 'open'), pg_temp.filled_today(), 'and the church''s day is filled in');

insert into public.group_invites (org_id, group_id, created_by)
  values (pg_temp.id('org_a'), pg_temp.id('open'), pg_temp.id('otto'));
select is(pg_temp.read_as('j2', format('select public.group_invite_join(%L)',
    (select token from public.group_invites where group_id = pg_temp.id('open')))), 'joined',
  'someone joins from an invite link');
select is(pg_temp.stored('j2', 'open'), pg_temp.filled_today(), 'and it is filled in');

insert into public.group_join_requests (org_id, group_id, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('one'), pg_temp.id('j3'));
select is(pg_temp.read_as('lead', format('select public.review_group_join_request(%L, true)',
    (select id from public.group_join_requests where profile_id = pg_temp.id('j3')))), 'approved',
  'a leader approves a request to join');
select is(pg_temp.stored('j3', 'one'), pg_temp.filled_today(), 'and it is filled in');

select isnt(pg_temp.read_as('owner_a', format('select public.group_create(''made group'', null, %L)', pg_temp.id('j4'))), null,
  'a church admin makes a group with a leader');
select is(
  (select concat_ws('-', s.since_year, s.since_month, s.since_day) || ' ' || s.origin
     from public.group_member_since s join public.group_members gm on gm.id = s.group_member_id
    where gm.profile_id = pg_temp.id('j4')),
  pg_temp.filled_today(), 'and the leader''s date is filled in');

select is(pg_temp.try('lead', format('insert into public.group_members (group_id, profile_id, role) values (%L, %L, ''member'')',
    pg_temp.id('one'), pg_temp.id('j5'))), 'ok', 'a leader adds a member directly, as an installed app does');
select is(pg_temp.stored('j5', 'one'), pg_temp.filled_today(), 'and it is filled in');
select is(pg_temp.dates('lead', 'one', 'j5'),
  format('(%s,%s,%s,filled,f,%s,%s)', extract(year from pg_temp.today()), extract(month from pg_temp.today()),
    extract(day from pg_temp.today()), extract(year from pg_temp.today()), extract(month from pg_temp.today())),
  'the leader reads that two42 filled it in, with nobody named');

do $$
declare person uuid := gen_random_uuid();
begin
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (person, pg_temp.id('org_a'), pg_temp.id('one'), 'nell', 'Listed', pg_temp.id('lead'));
  insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
  perform set_config('ms.nell', person::text, true);
end $$;
select is(pg_temp.stored('nell', 'one'), pg_temp.filled_today(), 'a member added without an account has it filled in');

-- Sign-up into a church with one group.
do $$
declare person uuid := gen_random_uuid();
begin
  delete from public.groups where org_id = pg_temp.id('org_c');
  insert into public.groups (org_id, name) values (pg_temp.id('org_c'), 'only group');
  insert into public.access_requests (org_id, name, email, status)
    values (pg_temp.id('org_c'), 'sue', 'sue@since.example.test', 'approved');
  insert into auth.users (id, email) values (person, 'sue@since.example.test');
  perform set_config('ms.sue', person::text, true);
end $$;
select is(
  (select s.origin from public.group_member_since s join public.group_members gm on gm.id = s.group_member_id
    where gm.profile_id = pg_temp.id('sue')),
  'filled', 'someone who signs up into a church with one group has it filled in');

select is(pg_temp.save('j5', 'one', 'j5', 2003, 10), 'ok', 'a filled date can be changed by the person');
select is(pg_temp.stored('j5', 'one'), '2003-10 set j5', 'and is then theirs');
select is(pg_temp.save('lead', 'one', 'j3', extract(year from pg_temp.today())::int,
    extract(month from pg_temp.today())::int, extract(day from pg_temp.today())::int), 'ok',
  'saving the filled date again');
select is(pg_temp.stored('j3', 'one'), pg_temp.filled_today(), 'leaves it as filled in');

-- Leaving deletes it, and joining again starts over.
delete from public.group_members where profile_id = pg_temp.id('j5') and group_id = pg_temp.id('one');
select is(pg_temp.stored('j5', 'one'), null, 'leaving the group deletes the date');
select is(pg_temp.try('lead', format('insert into public.group_members (group_id, profile_id, role) values (%L, %L, ''member'')',
    pg_temp.id('one'), pg_temp.id('j5'))), 'ok', 'they join again');
select is(pg_temp.stored('j5', 'one'), pg_temp.filled_today(), 'and get the new join date');

-- A membership row moved in place has left one group and joined the other.
select is(pg_temp.save('j1', 'open', 'j1', 2002, 2), 'ok', 'someone sets a date in a group');
update public.group_members set group_id = pg_temp.id('three')
  where group_id = pg_temp.id('open') and profile_id = pg_temp.id('j1');
select is(pg_temp.stored('j1', 'three'), pg_temp.filled_today(),
  'a membership moved to another group starts over there with the day it moved');

-- ── Getting an account keeps the date ───────────────────────────────────────
update public.account_dates set profile_created_at = '2019-05-05 12:00+00' where profile_id = pg_temp.id('noa');
select is((select account_created_at from public.account_dates where profile_id = pg_temp.id('noa')), null,
  'a member without an account has no account day');
update public.profiles set email = 'noa@since.example.test' where id = pg_temp.id('noa');
insert into public.member_account_requests (org_id, kind, member_id, group_id, email, token_hash, expires_at, claim_id, claimed_at, created_by)
  values (pg_temp.id('org_a'), 'invite', pg_temp.id('noa'), pg_temp.id('one'), 'noa@since.example.test',
    repeat('a', 64), now() + interval '1 day', '00000000-0000-0000-0000-00000000c1a1', now(), pg_temp.id('lead'));
select lives_ok(format('select public.member_account_invite_complete(%L, %L, %L)',
  (select id from public.member_account_requests where member_id = pg_temp.id('noa')), pg_temp.id('org_a'),
  '00000000-0000-0000-0000-00000000c1a1'), 'the invite completes');
select is(pg_temp.stored('noa', 'one'), '2008-11-3 set lead', 'the date is as it was');
select is((select account_created_at = now() and profile_created_at = '2019-05-05 12:00+00'
             from public.account_dates where profile_id = pg_temp.id('noa')), true,
  'the account day is the day they set it up, not the day a leader added them');
select is(pg_temp.dates('lead', 'one', 'noa'),
  format('(2008,11,3,set,t,%s,%s)', extract(year from pg_temp.today()), extract(month from pg_temp.today())),
  'and that is the Joined two42 the leader reads');

-- nia has a date in group one, none in two, and one in three, where acct already has their own.
select is(pg_temp.save('lead', 'one', 'nia', 2012, 3, 4), 'ok', 'a leader sets a date for a member without an account');
select is(pg_temp.save('acct', 'three', 'nia', 2018, 1), 'ok', 'another leader sets one in another group');
select is(pg_temp.save('acct', 'three', 'acct', 2017, 12), 'ok', 'and has their own there');
insert into public.member_account_requests (org_id, kind, member_id, group_id, account_id, token_hash, expires_at, armed_at, created_by)
  values (pg_temp.id('org_a'), 'link', pg_temp.id('nia'), pg_temp.id('one'), pg_temp.id('acct'),
    repeat('b', 64), now() + interval '1 day', now(), pg_temp.id('lead'));
select is(pg_temp.try('acct', format('select * from public.member_without_account_link_confirm(%L)', repeat('b', 64))), 'ok',
  'the account holder confirms the link');
select is((select count(*) from public.profiles where id = pg_temp.id('nia')), 0::bigint, 'the member without an account is gone');
select is(pg_temp.stored('acct', 'one'), '2012-3-4 set lead', 'a date that was set moves with the group, with who set it');
select is(pg_temp.stored('acct', 'two'), null, 'an empty one stays empty, and is not filled in');
select is(pg_temp.stored('acct', 'three'), '2017-12 set acct', 'and the account keeps its own where it was already in the group');
select is(nullif(current_setting('app.member_since_copy', true), ''), null, 'the link leaves filling switched on');

-- ── profiles.created_at tells nobody anything ───────────────────────────────
select is((select count(*) from public.profiles where created_at is not null), 0::bigint, 'no profile holds a creation date');
select is(pg_temp.read_as('lead', 'select count(created_at) from public.profiles'), '0', 'so a leader reads none from profiles');
select is(pg_temp.read_as('lead', 'select count(created_at) from public.profiles_directory'), '0', 'or from the directory');
select is(pg_temp.read_as('mel', 'select count(*) from public.profiles where created_at is null and id = auth.uid()'), '1',
  'a read that names the column still works');
select is(pg_temp.try('mel', 'update public.profiles set created_at = now() where id = auth.uid()'), '23514',
  'and nobody can write a date into it');
select is((select count(*) from public.account_dates a join public.profiles p on p.id = a.profile_id
            where p.org_id = pg_temp.id('org_a') and p.has_login and a.account_created_at is null), 0::bigint,
  'every account made here has its day');
select is((select count(*) from public.profiles p
            where not exists (select 1 from public.account_dates a where a.profile_id = p.id)), 0::bigint,
  'and every profile has its row');

select * from finish();
rollback;
