-- One person answers a date of an event for their household: who
-- my_household_profile_ids() offers, that rsvp_set_for() writes all of the
-- named people's replies or none, that every refusal leaves the replies as
-- they were, and that a direct write still reaches only the caller's own row.
--
-- Henry and Chloe are a household with Nell, who has no account, Hal, who is
-- not in the group, and Penn, who is waiting for approval. Sol and Sid are in
-- the group with no household. Otto leads another group.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_household_answers_suite.sql
--
-- On a branch that adds a migration, use that branch's own stack instead of
-- the shared one: supabase_db_<project_id>.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  henry uuid := gen_random_uuid();
  chloe uuid := gen_random_uuid();
  nell uuid := gen_random_uuid();
  hal uuid := gen_random_uuid();
  penn uuid := gen_random_uuid();
  sol uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  otto uuid := gen_random_uuid();
  home uuid;
  grp uuid;
  grp_2 uuid;
  grp_b uuid;
  weekly uuid;
  moved uuid;
  hidden uuid;
  event_b uuid;
begin
  org_a := public.provision_organization('Household Answers Org A', 'owner-a@house-answers.example.test');
  org_b := public.provision_organization('Household Answers Org B', 'owner-b@house-answers.example.test');

  insert into public.access_requests (org_id, name, email, status)
  select org_a, who, who || '@house-answers.example.test', 'approved'
  from unnest(array['henry', 'chloe', 'hal', 'penn', 'sol', 'sid', 'otto']) as who;
  insert into auth.users (id, email) values
    (owner_a, 'owner-a@house-answers.example.test'),
    (owner_b, 'owner-b@house-answers.example.test'),
    (henry, 'henry@house-answers.example.test'),
    (chloe, 'chloe@house-answers.example.test'),
    (hal, 'hal@house-answers.example.test'),
    (penn, 'penn@house-answers.example.test'),
    (sol, 'sol@house-answers.example.test'),
    (sid, 'sid@house-answers.example.test'),
    (otto, 'otto@house-answers.example.test');

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'group B') returning id into grp_b;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp, owner_a, 'leader'),
    (org_a, grp, henry, 'member'),
    (org_a, grp, chloe, 'member'),
    (org_a, grp, penn, 'member'),
    (org_a, grp, sol, 'member'),
    (org_a, grp, sid, 'member'),
    (org_a, grp_2, otto, 'leader'),
    (org_a, grp_2, hal, 'member'),
    (org_b, grp_b, owner_b, 'leader');
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (nell, org_a, grp, 'Nell', 'House', owner_a);
  insert into auth.users (id, email) values (nell, 'no-login-' || nell || '@no-login.invalid');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into home;
  update public.profiles set family_id = home where id in (henry, chloe, nell, hal, penn);
  update public.profiles set family_id = null where id in (sol, sid);
  update public.profiles set role = 'pending' where id = penn;

  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode)
    values (org_a, grp, 'Weekly', '2031-11-02 10:00-05', 'weekly', 'never') returning id into weekly;
  insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date)
    values (org_a, grp, 'Weekly, moved', '2031-11-14 10:00-05', weekly, '2031-11-16 10:00-05')
    returning id into moved;
  insert into public.events (org_id, group_id, title, start_time)
    values (org_a, grp_2, 'Group two only', '2031-11-02 10:00-05') returning id into hidden;
  insert into public.events (org_id, group_id, title, start_time)
    values (org_b, grp_b, 'Org B event', '2031-11-02 10:00-05') returning id into event_b;
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (org_b, event_b, owner_b, 'yes', '2031-11-02');

  perform set_config('ha.org_a', org_a::text, true);
  perform set_config('ha.owner_b', owner_b::text, true);
  perform set_config('ha.henry', henry::text, true);
  perform set_config('ha.chloe', chloe::text, true);
  perform set_config('ha.nell', nell::text, true);
  perform set_config('ha.hal', hal::text, true);
  perform set_config('ha.penn', penn::text, true);
  perform set_config('ha.sol', sol::text, true);
  perform set_config('ha.sid', sid::text, true);
  perform set_config('ha.otto', otto::text, true);
  perform set_config('ha.grp', grp::text, true);
  perform set_config('ha.grp_b', grp_b::text, true);
  perform set_config('ha.weekly', weekly::text, true);
  perform set_config('ha.moved', moved::text, true);
  perform set_config('ha.hidden', hidden::text, true);
  perform set_config('ha.event_b', event_b::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('ha.' || _name)::uuid;
$$;

-- Runs one statement as a signed-in person (or nobody, for null) and returns
-- how many rows it wrote, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims',
    case when _who is null then '' else json_build_object('sub', current_setting('ha.' || _who))::text end, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql;
    get diagnostics n = row_count;
    out := n::text;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- One value a signed-in person reads, as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ha.' || _who))::text, true);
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

-- Every reply of the people here, as postgres: "date name:answer", in order.
create function pg_temp.replies() returns text language sql stable as $$
  select coalesce(string_agg(to_char(r.occurrence_date, 'MM-DD') || ' ' || w.who || ':' || r.status, ', '
                             order by r.occurrence_date, w.who), '')
  from public.rsvps r
  join unnest(array['henry', 'chloe', 'nell', 'hal', 'penn', 'sol', 'sid', 'otto']) as w(who)
    on r.user_id = pg_temp.id(w.who);
$$;

create function pg_temp.save_sql(_event text, _date text, _who text[], _status text default null)
  returns text language sql as $$
  select format('select public.rsvp_set_for(%L, %L, %L, %L)', pg_temp.id(_event), _date::date,
    (select array_agg(case when w is null then null else pg_temp.id(w) end order by n)
       from unnest(_who) with ordinality as t(w, n)), _status);
$$;

-- The names on the caller's list for a group.
create function pg_temp.offered(_who text, _group text default 'grp') returns text language plpgsql as $$
declare ids uuid[];
begin
  ids := pg_temp.read_as(_who, format('select public.my_household_profile_ids(%L)', pg_temp.id(_group)))::uuid[];
  return (select coalesce(string_agg(w, ',' order by w), '')
          from unnest(array['henry', 'chloe', 'nell', 'hal', 'penn', 'sol', 'sid', 'otto', 'owner_b']) as w
          where pg_temp.id(w) = any (ids)) || '/' || cardinality(ids);
end $$;

-- ── Who a member can answer for ─────────────────────────────────────────────
select is((select has_login from public.profiles where id = pg_temp.id('nell')), false, 'Nell has no account');
select is(pg_temp.offered('henry'), 'chloe,henry,nell/3',
  'the caller, their spouse and the household member without an account; not the one outside the group or the pending one');
select is(pg_temp.offered('chloe'), 'chloe,henry,nell/3', 'and the same people for the spouse');
select is(pg_temp.offered('sol'), 'sol/1', 'a caller with no household gets only themselves, not others with none');
select is(pg_temp.offered('hal'), '/0', 'a household member who is not in the group gets nobody');
select is(pg_temp.offered('otto'), '/0', 'and so does a leader of another group');
select is(pg_temp.offered('penn'), '/0', 'and a pending person');
select is(pg_temp.offered('henry', 'grp_b'), '/0', 'and a member asking about another church''s group');

-- ── Saving for the household ────────────────────────────────────────────────
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'chloe'], 'yes')), '1',
  'one save answers for both');
select is(pg_temp.replies(), '11-02 chloe:yes, 11-02 henry:yes', 'one row each, on that date only');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('weekly') and org_id = pg_temp.id('org_a')), 2,
  'and both rows carry the caller''s church');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['nell'], 'maybe')), '1',
  'a member without an account is answered for');
select is(pg_temp.replies(), '11-02 chloe:yes, 11-02 henry:yes, 11-02 nell:maybe', 'and nobody else changes');
select is(pg_temp.wrote('chloe', pg_temp.save_sql('weekly', '2031-11-02', array['chloe'], 'no')), '1',
  'the spouse changes the answer given for them');
select is(pg_temp.replies(), '11-02 chloe:no, 11-02 henry:yes, 11-02 nell:maybe', 'on the one row they hold');
select is(pg_temp.read_as('henry', format(
    'select count(*)::text || max(status) from public.rsvps where event_id = %L and user_id = %L',
    pg_temp.id('weekly'), pg_temp.id('chloe'))), '1no',
  'the member reads their spouse''s Can''t go');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['chloe', 'nell'], 'yes')), '1',
  'a save that leaves the caller out is accepted');
select is(pg_temp.replies(), '11-02 chloe:yes, 11-02 henry:yes, 11-02 nell:yes', 'and writes the people named');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['chloe'], 'maybe')), '1',
  'saving for the spouse alone');
select is(pg_temp.replies(), '11-02 chloe:maybe, 11-02 henry:yes, 11-02 nell:yes', 'leaves the caller''s own answer');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-09', array['henry', 'chloe', 'chloe'], 'no')), '1',
  'a person named twice is answered for once');
select is(pg_temp.replies(),
  '11-02 chloe:maybe, 11-02 henry:yes, 11-02 nell:yes, 11-09 chloe:no, 11-09 henry:no',
  'and the first date keeps its answers');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-09', array['henry', 'chloe'])), '1',
  'a save with no answer clears both');
select is(pg_temp.replies(), '11-02 chloe:maybe, 11-02 henry:yes, 11-02 nell:yes', 'on that date only');

-- ── Refusals, each leaving every reply as it was ────────────────────────────
select set_config('ha.before', pg_temp.replies(), true);
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'sol'], 'no')), '42501',
  'a person outside the household is refused, with the caller named too');
select is(pg_temp.replies(), current_setting('ha.before'), 'and the caller''s own answer is not written either');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'sol'])), '42501',
  'and a clear that names them');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'hal'], 'no')), '42501',
  'a household member outside the group is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'penn'], 'no')), '42501',
  'a pending household member is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'owner_b'], 'no')), '42501',
  'a person in another church is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', null], 'no')), '42501',
  'a missing person in the list is refused');
select is(pg_temp.wrote('sol', pg_temp.save_sql('weekly', '2031-11-02', array['sid'], 'no')), '42501',
  'two people with no household cannot answer for each other');
select is(pg_temp.wrote('henry', pg_temp.save_sql('hidden', '2031-11-02', array['henry'], 'yes')), '42501',
  'an event in a group the caller is not in is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('event_b', '2031-11-02', array['henry'], 'yes')), '42501',
  'and another church''s event');
select is(pg_temp.wrote('hal', pg_temp.save_sql('weekly', '2031-11-02', array['henry'], 'no')), '42501',
  'a household member outside the group cannot answer for those in it');
select is(pg_temp.wrote('penn', pg_temp.save_sql('weekly', '2031-11-02', array['penn'], 'yes')), '42501',
  'a pending caller is refused, even for themselves');
select is(pg_temp.wrote(null, pg_temp.save_sql('weekly', '2031-11-02', array['henry'], 'no')), '42501',
  'a caller with no signed-in person is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('moved', '2031-11-16', array['henry', 'chloe'], 'yes')), '22023',
  'a date edited on its own is refused: a reply names the series');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, %L, %L, %L)',
    pg_temp.id('weekly'), '2031-11-02', '{}', 'no')), '22023', 'nobody chosen is refused');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, %L, null, %L)',
    pg_temp.id('weekly'), '2031-11-02', 'no')), '22023', 'and so is no list at all');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, null, %L, %L)',
    pg_temp.id('weekly'), array[pg_temp.id('henry')], 'no')), '22023', 'a reply with no date is refused');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['henry', 'chloe'], 'perhaps')), '23514',
  'an answer other than yes, no or maybe is refused');
select is(pg_temp.replies(), current_setting('ha.before'), 'no refusal wrote, changed or cleared a reply');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('event_b')), 1,
  'and the other church''s event keeps its one reply');

update public.profiles set role = 'pending' where id = pg_temp.id('henry');
select is(pg_temp.wrote('henry', pg_temp.save_sql('weekly', '2031-11-02', array['chloe'], 'no')), '42501',
  'a member moved back to pending can no longer answer for their household');
update public.profiles set role = 'member' where id = pg_temp.id('henry');

-- ── A direct write reaches only the caller's own row ────────────────────────
select is(pg_temp.wrote('henry', format(
    'insert into public.rsvps (event_id, user_id, status, occurrence_date) values (%L, %L, ''yes'', ''2031-11-23'')',
    pg_temp.id('weekly'), pg_temp.id('chloe'))), '42501', 'a direct insert for the spouse is refused');
select is(pg_temp.wrote('henry', format(
    'update public.rsvps set status = ''no'' where user_id = %L', pg_temp.id('chloe'))), '0',
  'a direct update changes none of the spouse''s replies');
select is(pg_temp.wrote('henry', format(
    'delete from public.rsvps where user_id = %L', pg_temp.id('chloe'))), '0', 'and a direct delete removes none');
select is(pg_temp.replies(), current_setting('ha.before'), 'so the spouse''s answer stands');

-- ── Who can run them ────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint)', 'execute'),
  'anon cannot run rsvp_set_for');
select ok(not has_function_privilege('anon', 'public.my_household_profile_ids(uuid)', 'execute'),
  'anon cannot run my_household_profile_ids');
select ok(has_function_privilege('authenticated', 'public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint)', 'execute')
    and has_function_privilege('authenticated', 'public.my_household_profile_ids(uuid)', 'execute'),
  'a signed-in person can run both');

select * from finish();
rollback;
