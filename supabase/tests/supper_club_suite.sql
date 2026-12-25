-- Supper club: who reads a host's address and a party's food notes, before
-- and after the tables are published, who writes rotations, parties, suppers
-- and replies, what publish checks and returns, and who the day-before
-- reminder reaches.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/supper_club_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Org A, group G: leader l; host h (party ph) and the couple g1 + g2 (party
-- pg) at table one; host h2 (ph2) and u (pu) at table two; n, a member who
-- did not sign up. om is in group O of the same church, admin_a is the
-- church admin and in no group, xb leads a group in org B.
do $$
declare
  org_a uuid;
  org_b uuid;
  admin_a uuid := gen_random_uuid();
  xb uuid := gen_random_uuid();
  l uuid := gen_random_uuid();
  h uuid := gen_random_uuid();
  g1 uuid := gen_random_uuid();
  g2 uuid := gen_random_uuid();
  h2 uuid := gen_random_uuid();
  u uuid := gen_random_uuid();
  n uuid := gen_random_uuid();
  om uuid := gen_random_uuid();
  grp uuid;
  grp_o uuid;
  grp_b uuid;
begin
  org_a := public.provision_organization('Supper club Org A', 'admin-a@supper-club.example.test');
  org_b := public.provision_organization('Supper club Org B', 'xb@supper-club.example.test');
  update public.organizations set timezone = 'America/Chicago' where id = org_a;

  insert into public.access_requests (org_id, name, email, status)
  select org_a, who, who || '@supper-club.example.test', 'approved'
  from unnest(array['l', 'h', 'g1', 'g2', 'h2', 'u', 'n', 'om']) as who;
  insert into auth.users (id, email) values
    (admin_a, 'admin-a@supper-club.example.test'),
    (xb, 'xb@supper-club.example.test'),
    (l, 'l@supper-club.example.test'),
    (h, 'h@supper-club.example.test'),
    (g1, 'g1@supper-club.example.test'),
    (g2, 'g2@supper-club.example.test'),
    (h2, 'h2@supper-club.example.test'),
    (u, 'u@supper-club.example.test'),
    (n, 'n@supper-club.example.test'),
    (om, 'om@supper-club.example.test');

  insert into public.groups (org_id, name) values (org_a, 'Fixture group') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'other group') returning id into grp_o;
  insert into public.groups (org_id, name) values (org_b, 'org b group') returning id into grp_b;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp, l, 'leader'),
    (org_a, grp, h, 'member'),
    (org_a, grp, g1, 'member'),
    (org_a, grp, g2, 'member'),
    (org_a, grp, h2, 'member'),
    (org_a, grp, u, 'member'),
    (org_a, grp, n, 'member'),
    (org_a, grp_o, om, 'leader'),
    (org_b, grp_b, xb, 'leader');

  perform set_config('sc.org_a', org_a::text, true);
  perform set_config('sc.org_b', org_b::text, true);
  perform set_config('sc.admin_a', admin_a::text, true);
  perform set_config('sc.xb', xb::text, true);
  perform set_config('sc.l', l::text, true);
  perform set_config('sc.h', h::text, true);
  perform set_config('sc.g1', g1::text, true);
  perform set_config('sc.g2', g2::text, true);
  perform set_config('sc.h2', h2::text, true);
  perform set_config('sc.u', u::text, true);
  perform set_config('sc.n', n::text, true);
  perform set_config('sc.om', om::text, true);
  perform set_config('sc.grp', grp::text, true);
  perform set_config('sc.grp_o', grp_o::text, true);
  perform set_config('sc.grp_b', grp_b::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('sc.' || _name)::uuid;
$$;

create function pg_temp.keep(_name text, _value text) returns text language sql as $$
  select set_config('sc.' || _name, _value, true);
$$;

-- Runs one statement as a signed-in person and returns how many rows it
-- wrote, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('sc.' || _who))::text, true);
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
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('sc.' || _who))::text, true);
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

create function pg_temp.count_as(_who text, _table text, _where text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select count(*) from public.%I where %s', _table, _where));
$$;

-- A party of the named people, written as the server would, for a rotation
-- built directly rather than through sign-up.
create function pg_temp.party_of(_rotation uuid, _who text[], _host boolean) returns text language plpgsql as $$
declare p uuid;
begin
  insert into public.supper_parties (org_id, rotation_id, group_id, can_host, seats)
  values (pg_temp.id('org_a'), _rotation, pg_temp.id('grp'), _host, case when _host then 6 end)
  returning id into p;
  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id)
  select pg_temp.id('org_a'), p, pg_temp.id(w), _rotation, pg_temp.id('grp') from unnest(_who) w;
  return p::text;
end $$;

-- ── Grants ──────────────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.supper_my_party_ids()', 'execute'),
  'anon runs no Supper club policy helper');
select ok(not has_function_privilege('anon', 'public.supper_party_create(uuid, uuid[])', 'execute')
  and not has_function_privilege('anon', 'public.supper_tables_publish(uuid, jsonb)', 'execute'),
  'anon runs neither sign-up nor publish');
select ok(has_function_privilege('authenticated', 'public.supper_tables_publish(uuid, jsonb)', 'execute'),
  'a signed-in person may call publish, which checks who they are');
select ok(not has_function_privilege('authenticated', 'public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid)', 'execute'),
  'only the service key claims reminders');
select is(pg_temp.wrote('l', 'select * from public.supper_reminder_passes'), '42501',
  'a signed-in person cannot read the reminder record');
select is(pg_temp.wrote('l', 'select * from public.supper_reminder_sends'), '42501',
  'nor its sends');
select is((select count(*)::int from cron.job where jobname = 'send-supper-reminders-daily'
    and schedule = '0 15-17 * * *' and command like '%/functions/v1/send-supper-reminders%'), 1,
  'the reminder job fires at 15:00, 16:00 and 17:00 UTC');
select ok(public.usage_page_patterns() @> array[
    '/g/[groupId]/supper-club',
    '/g/[groupId]/supper-club/rotations/new',
    '/g/[groupId]/supper-club/rotations/[rotationId]',
    '/g/[groupId]/supper-club/rotations/[rotationId]/edit',
    '/g/[groupId]/supper-club/rotations/[rotationId]/tables'],
  'usage counts accept the Supper club pages');

-- ── The switch ──────────────────────────────────────────────────────────────
insert into public.group_settings (org_id, group_id) values (pg_temp.id('org_a'), pg_temp.id('grp_o'));
select is((select supper_club_enabled from public.group_settings where group_id = pg_temp.id('grp_o')), false,
  'a group''s Supper club is off until a leader turns it on');
select is((select email_supper_club from public.profiles where id = pg_temp.id('n')), true,
  'Supper club email is on for a person until they turn it off');
select is(pg_temp.wrote('admin_a', format(
    'update public.profiles set email_supper_club = false where id = %L', pg_temp.id('n'))), '42501',
  'a church admin cannot turn it off for someone else');

-- ── Rotations ─────────────────────────────────────────────────────────────────
select is(pg_temp.wrote('n', format(
    'insert into public.supper_rotations (group_id, title, format, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on) '
    'values (%L, ''Supper Club'', ''same_table_one_host'', ''2031-01-04'', ''2031-04-30'', ''weeks'', 4, 6, ''2030-12-31'')',
    pg_temp.id('grp'))), '42501',
  'a member cannot add a rotation');
select pg_temp.keep('rotation', pg_temp.read_as('l', format(
    'insert into public.supper_rotations (group_id, title, format, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on) '
    'values (%L, ''Supper Club'', ''same_table_one_host'', ''2031-01-04'', ''2031-04-30'', ''weeks'', 4, 6, ''2030-12-31'') returning id',
    pg_temp.id('grp'))));
select isnt((select status from public.supper_rotations where id = pg_temp.id('rotation')), null, 'a leader adds a rotation');
select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotations (group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on) '
    'values (%L, ''Opened'', ''new_tables'', ''open'', ''2031-01-04'', ''2031-04-30'', ''weeks'', 4, 6, ''2030-12-31'')',
    pg_temp.id('grp'))), 'SC003',
  'a rotation starts as a draft');
select is(pg_temp.count_as('n', 'supper_rotations', format('id = %L', pg_temp.id('rotation'))), '0',
  'a member does not see a draft rotation');
select is(pg_temp.count_as('l', 'supper_rotations', format('id = %L', pg_temp.id('rotation'))), '1',
  'its leader does');

select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotation_dates (rotation_id, group_id, starts_at) values '
    '(%1$L, %2$L, ''2031-01-04 18:00-06''), (%1$L, %2$L, ''2031-02-01 18:00-06'')',
    pg_temp.id('rotation'), pg_temp.id('grp'))), '2',
  'a leader adds the rotation''s dates');
select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotation_dates (rotation_id, group_id, starts_at) values (%L, %L, ''2031-05-02 18:00-05'')',
    pg_temp.id('rotation'), pg_temp.id('grp'))), 'SC004',
  'a date outside the rotation is refused');
select pg_temp.keep('d1', (select id::text from public.supper_rotation_dates where rotation_id = pg_temp.id('rotation') order by starts_at limit 1));
select pg_temp.keep('d2', (select id::text from public.supper_rotation_dates where rotation_id = pg_temp.id('rotation') order by starts_at desc limit 1));
select is(pg_temp.read_as('l', format('select public.supper_rotation_dates_replace(%L, array[''2031-01-04 18:00-06'', ''2031-03-01 18:00-06'']::timestamptz[])',
    pg_temp.id('rotation'))), '2',
  'a leader proposes a draft rotation''s dates again');
select is((select string_agg(id::text, ',' order by starts_at) from public.supper_rotation_dates
    where rotation_id = pg_temp.id('rotation') and starts_at <> '2031-03-01 18:00-06'), current_setting('sc.d1'),
  'a date still proposed keeps its id, and a date no longer proposed goes');
select is(pg_temp.read_as('l', format('select public.supper_rotation_dates_replace(%L, array[''2031-01-04 18:00-06'', ''2031-05-02 18:00-05'']::timestamptz[])',
    pg_temp.id('rotation'))), 'SC004',
  'proposing a date outside the rotation is refused');
select is((select count(*)::int from public.supper_rotation_dates where rotation_id = pg_temp.id('rotation')), 2,
  'and keeps the dates it had');
select is(pg_temp.read_as('n', format('select public.supper_rotation_dates_replace(%L, array[''2031-01-04 18:00-06'']::timestamptz[])',
    pg_temp.id('rotation'))), 'SC001',
  'a member does not propose dates');
select pg_temp.read_as('l', format('select public.supper_rotation_dates_replace(%L, array[''2031-01-04 18:00-06'', ''2031-02-01 18:00-06'']::timestamptz[])',
    pg_temp.id('rotation')));
select pg_temp.keep('d2', (select id::text from public.supper_rotation_dates where rotation_id = pg_temp.id('rotation') order by starts_at desc limit 1));

select is(pg_temp.wrote('n', format('update public.supper_rotations set status = ''open'' where id = %L', pg_temp.id('rotation'))), '0',
  'a member cannot open sign-ups');
select is(pg_temp.wrote('l', format('update public.supper_rotations set status = ''open'' where id = %L', pg_temp.id('rotation'))), '1',
  'its leader opens sign-ups');
select is(pg_temp.count_as('n', 'supper_rotations', format('id = %L', pg_temp.id('rotation'))), '1',
  'a member of the group sees a rotation taking sign-ups');
select is(pg_temp.count_as('n', 'supper_rotation_dates', format('rotation_id = %L', pg_temp.id('rotation'))), '2',
  'and its dates');
select is(pg_temp.count_as('om', 'supper_rotations', 'true'), '0',
  'a member of another group in the church sees no rotation');
select is(pg_temp.count_as('admin_a', 'supper_rotations', 'true'), '0',
  'nor does a church admin outside the group');
select is(pg_temp.count_as('xb', 'supper_rotations', 'true'), '0',
  'nor anyone in another church');
select is(pg_temp.wrote('l', format('delete from public.supper_rotations where id = %L', pg_temp.id('rotation'))), '0',
  'a rotation taking sign-ups cannot be deleted');
select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotations (group_id, title, format, starts_on, ends_on, repeat_kind, repeat_week_of_month, weekday, signup_closes_on) '
    'values (%L, ''Second'', ''new_tables'', ''2031-01-04'', ''2031-04-30'', ''monthly_weekday'', 2, 6, ''2030-12-31'')',
    pg_temp.id('grp'))), '1',
  'a second rotation can be drafted');
select pg_temp.keep('rotation2', (select id::text from public.supper_rotations where group_id = pg_temp.id('grp') and title = 'Second'));
select is(pg_temp.wrote('l', format('update public.supper_rotations set status = ''open'' where id = %L', pg_temp.id('rotation2'))), '23505',
  'but only one rotation per group takes sign-ups or runs at a time');
select is(pg_temp.wrote('l', format('update public.supper_rotations set status = ''published'' where id = %L', pg_temp.id('rotation2'))), 'SC003',
  'only publishing tables publishes a rotation');
select is(pg_temp.wrote('l', format('delete from public.supper_rotations where id = %L', pg_temp.id('rotation2'))), '1',
  'a leader deletes a draft rotation');

-- ── Sign-ups ────────────────────────────────────────────────────────────────
select pg_temp.keep('ph', pg_temp.read_as('h', format(
  'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('h'))));
select pg_temp.keep('pg', pg_temp.read_as('g1', format(
  'select public.supper_party_create(%L, array[%L, %L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('g1'), pg_temp.id('g2'))));
select pg_temp.keep('ph2', pg_temp.read_as('h2', format(
  'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('h2'))));
select pg_temp.keep('pu', pg_temp.read_as('u', format(
  'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('u'))));
select is((select count(*)::int from public.supper_party_members where rotation_id = pg_temp.id('rotation')), 5,
  'members sign up alone and as a couple with another member of the group');
select is(pg_temp.read_as('g2', format(
    'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('g2'))), '23505',
  'a person is in one party per rotation');
select is(pg_temp.read_as('om', format(
    'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('om'))), 'SC001',
  'a member of another group cannot sign up');
select is(pg_temp.read_as('n', format(
    'select public.supper_party_create(%L, array[%L, %L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('n'), pg_temp.id('xb'))), 'SC002',
  'a partner from another church is refused');
select is(pg_temp.read_as('n', format(
    'select public.supper_party_create(%L, array[%L, %L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('n'), pg_temp.id('om'))), 'SC002',
  'a partner from another group is refused');
select is(pg_temp.read_as('n', format(
    'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('u'))), 'SC001',
  'a member signs up only a party they are in');
select pg_temp.keep('pn', pg_temp.read_as('l', format(
  'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('n'))));
select is((select count(*)::int from public.supper_party_members where party_id = pg_temp.id('pn')), 1,
  'a leader signs up a party for someone');
select is(pg_temp.wrote('l', format('delete from public.supper_parties where id = %L', pg_temp.id('pn'))), '1',
  'and removes it');
select is(pg_temp.wrote('g1', format(
    'insert into public.supper_party_members (party_id, profile_id, rotation_id, group_id) values (%L, %L, %L, %L)',
    pg_temp.id('pg'), pg_temp.id('n'), pg_temp.id('rotation'), pg_temp.id('grp'))), 'SC002',
  'a party is never more than two people');

select is(pg_temp.wrote('h', format('update public.supper_parties set can_host = true, seats = 6 where id = %L', pg_temp.id('ph'))), '1',
  'a member offers to host');
select is(pg_temp.wrote('h2', format('update public.supper_parties set can_host = true, seats = 6 where id = %L', pg_temp.id('ph2'))), '1',
  'and another');
select is(pg_temp.wrote('u', format('update public.supper_parties set seats = 9 where id = %L', pg_temp.id('ph'))), '0',
  'nobody edits another party');
select is(pg_temp.wrote('h', format(
    'insert into public.supper_party_addresses (party_id, rotation_id, group_id, address_line1, city) values (%L, %L, %L, ''1 Host Lane'', ''Springfield'')',
    pg_temp.id('ph'), pg_temp.id('rotation'), pg_temp.id('grp'))), '1',
  'a host gives their address');
select is(pg_temp.wrote('h2', format(
    'insert into public.supper_party_addresses (party_id, rotation_id, group_id, address_line1) values (%L, %L, %L, ''2 Other Lane'')',
    pg_temp.id('ph2'), pg_temp.id('rotation'), pg_temp.id('grp'))), '1',
  'so does the other host');
select is(pg_temp.wrote('g2', format(
    'insert into public.supper_party_notes (party_id, rotation_id, group_id, food_notes) values (%L, %L, %L, ''No nuts'')',
    pg_temp.id('pg'), pg_temp.id('rotation'), pg_temp.id('grp'))), '1',
  'either half of a couple gives the party''s food needs');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_party_notes (party_id, rotation_id, group_id, food_notes) values (%L, %L, %L, ''Vegan'')',
    pg_temp.id('pu'), pg_temp.id('rotation'), pg_temp.id('grp'))), '1',
  'a guest at the other table gives theirs');

-- The sign-up window: after the close date a member's changes are refused
-- and a leader's are not.
update public.supper_rotations set signup_closes_on = '2020-01-01' where id = pg_temp.id('rotation');
select is(pg_temp.wrote('g1', format('update public.supper_parties set kids_welcome = true where id = %L', pg_temp.id('pg'))), 'SC003',
  'a member cannot change their sign-up after sign-ups close');
select is(pg_temp.wrote('g1', format(
    'update public.supper_party_notes set food_notes = ''No nuts or shellfish'' where party_id = %L', pg_temp.id('pg'))), 'SC003',
  'nor their food needs');
select is(pg_temp.read_as('n', format(
    'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('n'))), 'SC003',
  'nor sign up');
select is(pg_temp.wrote('l', format('update public.supper_parties set kids_welcome = true where id = %L', pg_temp.id('pg'))), '1',
  'a leader still can');
update public.supper_rotations set signup_closes_on = '2030-12-31' where id = pg_temp.id('rotation');

-- ── Before publish ──────────────────────────────────────────────────────────
select is(pg_temp.count_as('g1', 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph'))), '0',
  'before publish a guest reads no host''s address');
select is(pg_temp.count_as('h', 'supper_party_notes', format('party_id = %L', pg_temp.id('pg'))), '0',
  'and a host reads no guest''s food needs');
select is(pg_temp.count_as('h', 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph'))), '1',
  'a host reads their own address');
select is(pg_temp.count_as('l', 'supper_party_addresses', 'true'), '2',
  'a leader reads every host''s address');
select is(pg_temp.count_as('g1', 'supper_parties', 'true'), '1',
  'a member sees only their own party before publish');

-- ── The draft and publish ───────────────────────────────────────────────────
create function pg_temp.draft(_tables jsonb) returns void language sql as $$
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('rotation'), pg_temp.id('grp'), jsonb_build_object('version', 1, 'seed', 1, 'tables', _tables))
  on conflict (rotation_id) do update set body = excluded.body;
$$;

create function pg_temp.one_host_table(_key text, _table text, _host text, _parties text[]) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'key', _key,
    'tableId', _table,
    'rotationDateId', null,
    'partyIds', to_jsonb(array(select pg_temp.id(p)::text from unnest(_parties) p)),
    'hosts', jsonb_build_array(
      jsonb_build_object('rotationDateId', pg_temp.id('d1'), 'partyId', pg_temp.id(_host)),
      jsonb_build_object('rotationDateId', pg_temp.id('d2'), 'partyId', pg_temp.id(_host))));
$$;

select is(pg_temp.wrote('g1', format(
    'insert into public.supper_drafts (rotation_id, group_id, body) values (%L, %L, ''{}'')', pg_temp.id('rotation'), pg_temp.id('grp'))), '42501',
  'a member cannot write a draft');

select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu', 'pg'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft seating a party at two tables is refused');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'ph2', array['ph', 'pg']),
  pg_temp.one_host_table('b', null, 'ph', array['ph2', 'pu'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft whose host is not at the table is refused');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'ph', array['ph', 'pg']) || jsonb_build_object('hosts', jsonb_build_array(
    jsonb_build_object('rotationDateId', pg_temp.id('d1'), 'partyId', pg_temp.id('ph')))),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft with a date nobody hosts is refused');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'pg', array['ph', 'pg']),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft whose host did not offer to host is refused');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'ph', array['ph', 'pg'])
    || jsonb_build_object('partyIds', jsonb_build_array(pg_temp.id('ph')::text, 'not-a-uuid')),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft naming a party by something other than an id is refused as a bad draft');

select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', null, 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu'])));
select is(pg_temp.read_as('g1', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC001',
  'a member cannot publish');
select is(pg_temp.count_as('g1', 'supper_tables', 'true'), '0',
  'members see no table before publish');
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), '5',
  'publishing names everyone seated');
select is((select status from public.supper_rotations where id = pg_temp.id('rotation')), 'published', 'the rotation is published');
select is((select count(*)::int from public.supper_drafts where rotation_id = pg_temp.id('rotation')), 0, 'and its draft is gone');
select is((select count(*)::int from public.suppers where rotation_id = pg_temp.id('rotation')), 4,
  'each table has a supper on each date');
select is((select count(*)::int from public.suppers where rotation_id = pg_temp.id('rotation') and host_party_id in (pg_temp.id('ph'), pg_temp.id('ph2'))), 4,
  'and one host, the table''s, for every supper');
select ok(not exists (select 1 from public.events e where e.group_id = pg_temp.id('grp')),
  'no supper is an event on the group calendar');

select pg_temp.keep('t1', (select table_id::text from public.supper_seats where party_id = pg_temp.id('ph')));
select pg_temp.keep('t2', (select table_id::text from public.supper_seats where party_id = pg_temp.id('ph2')));
select pg_temp.keep('t1d1', (select id::text from public.suppers where table_id = pg_temp.id('t1') and rotation_date_id = pg_temp.id('d1')));
select pg_temp.keep('t1d2', (select id::text from public.suppers where table_id = pg_temp.id('t1') and rotation_date_id = pg_temp.id('d2')));
select pg_temp.keep('t2d1', (select id::text from public.suppers where table_id = pg_temp.id('t2') and rotation_date_id = pg_temp.id('d1')));
select pg_temp.keep('t2d2', (select id::text from public.suppers where table_id = pg_temp.id('t2') and rotation_date_id = pg_temp.id('d2')));

select is(pg_temp.count_as('g1', 'supper_tables', 'true'), '1', 'a member sees only their own table');
select is(pg_temp.count_as('g1', 'suppers', 'true'), '2', 'and only its suppers');
select is(pg_temp.count_as('l', 'supper_tables', 'true'), '2', 'a leader sees every table');
select is(pg_temp.count_as('n', 'supper_tables', 'true'), '0', 'a member not signed up sees none');
select is(pg_temp.count_as('g1', 'supper_party_members', 'true'), '3', 'a guest sees who is at their table');
select is(pg_temp.wrote('l', format('update public.supper_rotations set status = ''open'' where id = %L', pg_temp.id('rotation'))), 'SC003',
  'a published rotation cannot go back to sign-ups');
select is(pg_temp.wrote('l', format('update public.supper_rotations set table_size_max = 10 where id = %L', pg_temp.id('rotation'))), 'SC003',
  'nor change its table size');

-- ── The host's address ──────────────────────────────────────────────────────
select is(pg_temp.count_as(who, 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph'))), '1',
  'after publish ' || what || ' reads the host''s address')
from (values ('h', 'the host'), ('l', 'a leader'), ('g1', 'a guest at the table'), ('g2', 'their partner')) v(who, what);
select is(pg_temp.count_as(who, 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph'))), '0',
  what || ' does not read the host''s address')
from (values
  ('u', 'a member at another table'),
  ('h2', 'the host of another table'),
  ('n', 'a member of the group not signed up'),
  ('om', 'a member of another group'),
  ('admin_a', 'a church admin outside the group'),
  ('xb', 'someone in another church')) v(who, what);

-- ── Food needs ──────────────────────────────────────────────────────────────
select is(pg_temp.count_as(who, 'supper_party_notes', format('party_id = %L', pg_temp.id('pg'))), '1',
  what || ' reads the party''s food needs')
from (values ('g1', 'the person'), ('g2', 'their partner'), ('l', 'a leader'), ('h', 'the host of their supper')) v(who, what);
select is(pg_temp.count_as(who, 'supper_party_notes', format('party_id = %L', pg_temp.id('pg'))), '0',
  what || ' does not read the party''s food needs')
from (values
  ('h2', 'the host of another table'),
  ('u', 'a member at another table'),
  ('n', 'a member of the group not signed up'),
  ('om', 'a member of another group'),
  ('admin_a', 'a church admin outside the group'),
  ('xb', 'someone in another church')) v(who, what);

-- ── Replies ─────────────────────────────────────────────────────────────────
select is(pg_temp.wrote('g1', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('t1d1'), pg_temp.id('g1'))), '1',
  'a person says they are going');
select is(pg_temp.wrote('g1', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'')', pg_temp.id('t1d1'), pg_temp.id('g2'))), '1',
  'and answers for their partner, who is not');
select is(pg_temp.read_as('h', format(
    'select count(*) filter (where status = ''going'') || ''/'' || count(*) filter (where status = ''not_going'') from public.supper_replies where supper_id = %L',
    pg_temp.id('t1d1'))), '1/1',
  'the host counts one going and one not');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('t1d1'), pg_temp.id('g1'))), 'SC001',
  'nobody answers for someone outside their party');
-- h and g1 shared a party in an earlier rotation and now sit at one table in
-- separate parties.
do $$
declare old_rotation uuid; old_party uuid;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Earlier', 'same_table_one_host', 'ended', '2029-01-06', '2029-04-30', 'weeks', 4, 6, '2028-12-31')
  returning id into old_rotation;
  insert into public.supper_parties (org_id, rotation_id, group_id) values (pg_temp.id('org_a'), old_rotation, pg_temp.id('grp'))
  returning id into old_party;
  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id) values
    (pg_temp.id('org_a'), old_party, pg_temp.id('h'), old_rotation, pg_temp.id('grp')),
    (pg_temp.id('org_a'), old_party, pg_temp.id('g1'), old_rotation, pg_temp.id('grp'));
end $$;
select is(pg_temp.wrote('h', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'')', pg_temp.id('t1d2'), pg_temp.id('g1'))), 'SC001',
  'a former partner now in another party at the same table cannot answer for them');
select is(pg_temp.wrote('h', format(
    'update public.supper_replies set status = ''not_going'' where supper_id = %L and profile_id = %L', pg_temp.id('t1d1'), pg_temp.id('g1'))), 'SC001',
  'nor change their reply');
select is(pg_temp.wrote('h', format(
    'delete from public.supper_replies where supper_id = %L and profile_id = %L', pg_temp.id('t1d1'), pg_temp.id('g1'))), 'SC001',
  'nor clear it');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('t1d1'), pg_temp.id('u'))), 'SC001',
  'nor replies to another table''s supper');
select is(pg_temp.count_as('u', 'supper_replies', format('supper_id = %L', pg_temp.id('t1d1'))), '0',
  'nor reads its replies');

-- ── A supper's length ───────────────────────────────────────────────────────
select is((select count(*)::int from public.suppers where rotation_id = pg_temp.id('rotation') and length_minutes = 180), 4,
  'every published supper lasts 3 hours to start');
select pg_temp.keep('t1d1_replies', (select count(*)::text from public.supper_replies where supper_id = pg_temp.id('t1d1')));
select pg_temp.keep('t1d1_starts', (select starts_at::text from public.suppers where id = pg_temp.id('t1d1')));
select is(pg_temp.wrote('h', format(
    'update public.suppers set length_minutes = 120 where id = %L', pg_temp.id('t1d1'))), '1',
  'a host changes how long their own table''s supper lasts');
select ok((select count(*)::text from public.supper_replies where supper_id = pg_temp.id('t1d1')) = current_setting('sc.t1d1_replies')
    and current_setting('sc.t1d1_replies')::int > 0,
  'and its replies stay');
select ok((select starts_at::text = current_setting('sc.t1d1_starts') and follows_rotation_date
    from public.suppers where id = pg_temp.id('t1d1')),
  'and it is not a move: its start stays and it still follows its date');
select is(pg_temp.wrote('h', format(
    'update public.suppers set length_minutes = 120 where id = %L', pg_temp.id('t2d1'))), '0',
  'a host cannot change another table''s supper''s length');
select is(pg_temp.wrote('g1', format(
    'update public.suppers set length_minutes = 120 where id = %L', pg_temp.id('t1d1'))), '0',
  'nor can a guest');
select is(pg_temp.wrote('l', format(
    'update public.suppers set length_minutes = 240 where id = %L', pg_temp.id('t2d1'))), '1',
  'a leader changes any supper''s length');
select is(pg_temp.wrote('l', format(
    'update public.suppers set length_minutes = 210 where id = %L', pg_temp.id('t2d2'))), '1',
  'including one on a later date');
select is(pg_temp.wrote('h', format(
    'update public.suppers set length_minutes = 165 where id = %L', pg_temp.id('t1d1'))), '23514',
  'a length other than 1½ to 4 hours in half hours is refused');
select is(pg_temp.wrote('l', format(
    'update public.suppers set length_minutes = 300 where id = %L', pg_temp.id('t2d1'))), '23514',
  'for a leader too');

-- ── Moving a supper ─────────────────────────────────────────────────────────
select is(pg_temp.wrote('h', format(
    'update public.suppers set starts_at = ''2031-01-05 17:00-06'' where id = %L', pg_temp.id('t1d1'))), '1',
  'a host moves their own table''s supper');
select is((select count(*)::int from public.supper_replies where supper_id = pg_temp.id('t1d1')), 0,
  'and its replies are cleared');
select is((select length_minutes from public.suppers where id = pg_temp.id('t1d1')), 120::smallint,
  'a moved supper keeps its length');
select is(pg_temp.wrote('h', format(
    'update public.suppers set starts_at = ''2031-01-05 17:00-06'' where id = %L', pg_temp.id('t2d1'))), '0',
  'a host cannot move another table''s supper');
select is(pg_temp.wrote('h', format(
    'update public.suppers set starts_at = ''2031-06-05 17:00-05'' where id = %L', pg_temp.id('t1d1'))), 'SC004',
  'nor move a supper outside the rotation');
select is(pg_temp.wrote('h', format(
    'update public.suppers set host_party_id = %L where id = %L', pg_temp.id('pg'), pg_temp.id('t1d1'))), '42501',
  'nor hand it to another party');
select is(pg_temp.wrote('g1', format(
    'update public.suppers set starts_at = ''2031-01-06 17:00-06'' where id = %L', pg_temp.id('t1d1'))), '0',
  'a guest cannot move a supper');
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2031-01-06 17:00-06'' where id = %L', pg_temp.id('t2d1'))), '1',
  'a leader moves any supper');

-- A leader moving a rotation date moves each table's supper on it, except one
-- its host already moved.
select is(pg_temp.wrote('h', format(
    'update public.suppers set starts_at = ''2031-02-02 18:00-06'' where id = %L', pg_temp.id('t1d2'))), '1',
  'a host moves the second supper');
select is(pg_temp.wrote('l', format(
    'update public.supper_rotation_dates set starts_at = ''2031-02-08 18:00-06'' where id = %L', pg_temp.id('d2'))), '1',
  'a leader moves the second date');
select is((select starts_at from public.suppers where id = pg_temp.id('t2d2')), '2031-02-08 18:00-06'::timestamptz,
  'the other table''s supper moves with it');
select is((select length_minutes from public.suppers where id = pg_temp.id('t2d2')), 210::smallint,
  'and keeps its length');
select is((select starts_at from public.suppers where id = pg_temp.id('t1d2')), '2031-02-02 18:00-06'::timestamptz,
  'the supper its host moved stays');
select is(pg_temp.wrote('l', format(
    'update public.supper_rotation_dates set starts_at = ''2031-02-02 18:00-06'' where id = %L', pg_temp.id('d2'))), '1',
  'a leader moves the date onto the moved supper''s time');
select is(pg_temp.wrote('l', format(
    'update public.supper_rotation_dates set starts_at = ''2031-02-08 18:00-06'' where id = %L', pg_temp.id('d2'))), '1',
  'and then away from it');
select is((select starts_at from public.suppers where id = pg_temp.id('t1d2')), '2031-02-02 18:00-06'::timestamptz,
  'a supper moved on its own stays even when its date passed through its time');

-- ── Changing published tables ───────────────────────────────────────────────
select pg_temp.keep('pn', pg_temp.read_as('n', format(
  'select public.supper_party_create(%L, array[%L]::uuid[])', pg_temp.id('rotation'), pg_temp.id('n'))));
select is((select status from public.supper_parties where id = pg_temp.id('pn')), 'waitlisted',
  'a sign-up after publish is waitlisted');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', current_setting('sc.t1'), 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', current_setting('sc.t2'), 'ph2', array['ph2', 'pu', 'pn'])));
select is(pg_temp.read_as('l', format(
    'select string_agg(profile_id::text, '','' order by profile_id::text) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))),
  (select string_agg(x::text, ',' order by x::text) from unnest(array[pg_temp.id('h2'), pg_temp.id('u'), pg_temp.id('n')]) x),
  'seating a waitlisted party names only the people at its table');
select is((select status from public.supper_parties where id = pg_temp.id('pn')), 'signed_up',
  'and the party is no longer waitlisted');
select is((select count(*)::int from public.suppers where rotation_id = pg_temp.id('rotation')), 4,
  'every supper stays');
select is((select starts_at from public.suppers where id = pg_temp.id('t1d2')), '2031-02-02 18:00-06'::timestamptz,
  'and keeps its moved time');

select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', current_setting('sc.t1'), 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', current_setting('sc.t1'), 'ph2', array['ph2', 'pu', 'pn'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a draft listing one published table twice is refused');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', current_setting('sc.t1'), 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', current_setting('sc.t2'), 'ph2', array['ph2', 'pu', 'pn'])
    || jsonb_build_object('partyIds', jsonb_build_array(
      pg_temp.id('ph2')::text, pg_temp.id('pu')::text, upper(pg_temp.id('pg')::text)))));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC002',
  'a party written in capitals at a second table is still seen twice');
delete from public.supper_drafts where rotation_id = pg_temp.id('rotation');

select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotation_dates (rotation_id, group_id, starts_at) values (%L, %L, ''2031-03-01 18:00-06'')',
    pg_temp.id('rotation'), pg_temp.id('grp'))), '1',
  'a leader adds a date after publishing');
select pg_temp.keep('d3', (select id::text from public.supper_rotation_dates where rotation_id = pg_temp.id('rotation') order by starts_at desc limit 1));
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', current_setting('sc.t1'), 'ph', array['ph', 'pg'])
    || jsonb_build_object('hosts', pg_temp.one_host_table('a', null, 'ph', array['ph']) -> 'hosts'
      || jsonb_build_array(jsonb_build_object('rotationDateId', pg_temp.id('d3'), 'partyId', pg_temp.id('ph')))),
  pg_temp.one_host_table('b', current_setting('sc.t2'), 'ph2', array['ph2', 'pu', 'pn'])
    || jsonb_build_object('hosts', pg_temp.one_host_table('b', null, 'ph2', array['ph2']) -> 'hosts'
      || jsonb_build_array(jsonb_build_object('rotationDateId', pg_temp.id('d3'), 'partyId', pg_temp.id('ph2'))))));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), '6',
  'publishing the tables again with the new date''s hosts names everyone, since every table has a new supper');
select is((select count(*)::int from public.suppers where rotation_date_id = pg_temp.id('d3') and host_party_id in (pg_temp.id('ph'), pg_temp.id('ph2'))), 2,
  'and gives each table a supper on the new date, at its own host''s');
delete from public.supper_rotation_dates where id = pg_temp.id('d3');

-- ── The reminder ────────────────────────────────────────────────────────────
-- Claims as the worker does, passing the start and host it read.
create function pg_temp.claim(_org uuid, _supper uuid, _date date) returns setof uuid language sql as $$
  select c.profile_id
  from public.suppers d,
       public.supper_reminder_claim(_org, _supper, _date, d.starts_at, d.host_party_id) c
  where d.id = _supper;
$$;
insert into public.group_settings (org_id, group_id, supper_club_enabled) values (pg_temp.id('org_a'), pg_temp.id('grp'), true);
select is(pg_temp.wrote('g1', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'')', pg_temp.id('t1d1'), pg_temp.id('g2'))), '1',
  'after the move the partner says not going again');
-- The host turns both Supper club choices off, so nothing may reach them.
update public.profiles set email_supper_club = false where id = pg_temp.id('h');
update public.notification_choices set push_supper_club = false where profile_id = pg_temp.id('h');
select is(
  (select string_agg(c::text, ',') from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-05') c),
  current_setting('sc.g1'),
  'the reminder goes to the table, leaving out who said not going and who turned the supper email and push off');
select is(
  (select count(*)::int from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-05')), 0,
  'a second claim sends nothing: a supper is reminded once');
update public.supper_reminder_sends set claimed_at = now() - interval '11 minutes'
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-01-05';
select is(
  (select count(*)::int from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-05')), 1,
  'a claim left unsent for ten minutes is taken again');
update public.supper_reminder_sends set claimed_at = now() - interval '11 minutes', sent_at = now()
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-01-05';
select is(
  (select count(*)::int from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-05')), 0,
  'but a sent reminder is never sent again, however old its claim');
update public.suppers set starts_at = '2031-01-12 17:00-06' where id = pg_temp.id('t1d1');
insert into public.supper_replies (org_id, supper_id, profile_id, status)
values (pg_temp.id('org_a'), pg_temp.id('t1d1'), pg_temp.id('g2'), 'not_going');
select is(
  (select count(*)::int
   from public.suppers d
   join public.organizations o on o.id = d.org_id,
   pg_temp.claim(d.org_id, d.id, (d.starts_at at time zone o.timezone)::date) c
   where d.id = pg_temp.id('t1d1')), 1,
  'a supper moved to a new date is reminded on it');
update public.supper_reminder_sends set claimed_at = null
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-01-12';
update public.supper_seats set left_at = now() where party_id = pg_temp.id('pg');
select is(
  (select count(*)::int from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-12')), 0,
  'a retried reminder leaves out someone no longer seated at the table');
update public.supper_seats set left_at = null where party_id = pg_temp.id('pg');
select is(
  (select count(*)::int from public.supper_reminder_claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-19',
    '2031-01-19 17:00-06', pg_temp.id('ph'))), 0,
  'a claim for a start the supper no longer has sends nothing');
select is((select count(*)::int from public.supper_reminder_passes where supper_id = pg_temp.id('t1d1') and supper_date = '2031-01-19'), 0,
  'and starts no pass');
select is(
  (select count(*)::int from public.supper_reminder_claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-19',
    (select starts_at from public.suppers where id = pg_temp.id('t1d1')), pg_temp.id('pg'))), 0,
  'nor does a claim for a host the supper no longer has');
select throws_ok(
  format('select * from public.supper_reminder_claim(%L, %L, ''2031-01-05'', now(), null)', pg_temp.id('org_b'), pg_temp.id('t1d1')),
  'SC010', null, 'a claim for another church''s supper is refused');
select ok(not has_function_privilege('authenticated', 'public.supper_reminder_passes_prune(uuid, date, integer)', 'execute')
  and not has_function_privilege('anon', 'public.supper_reminder_passes_prune(uuid, date, integer)', 'execute')
  and has_function_privilege('service_role', 'public.supper_reminder_passes_prune(uuid, date, integer)', 'execute'),
  'only the service key prunes the reminder record');
select is(public.supper_reminder_passes_prune(pg_temp.id('org_b'), '2031-01-06', 10), 0,
  'pruning another church deletes none of this church''s passes');
select is(public.supper_reminder_passes_prune(pg_temp.id('org_a'), '2031-01-06', 10), 1,
  'pruning deletes a pass before the cutoff');
select is((select count(*)::int from public.supper_reminder_sends where supper_id = pg_temp.id('t1d1')), 1,
  'its sends go with it and the later pass keeps its own');

-- What may reach each person: who, then email, push, and whether an earlier
-- firing may have pushed, as the worker reads them. Each case is a pass of its own.
create function pg_temp.reach(_date date) returns text language sql as $$
  select coalesce(string_agg(
      case c.profile_id when pg_temp.id('h') then 'h' when pg_temp.id('g1') then 'g1' when pg_temp.id('g2') then 'g2' else 'other' end
        || ':' || c.email_on::int || c.push_on::int || c.was_pushed::int,
      ',' order by c.profile_id = pg_temp.id('h')), '-')
  from public.suppers d,
       public.supper_reminder_claim(pg_temp.id('org_a'), d.id, _date, d.starts_at, d.host_party_id) c
  where d.id = pg_temp.id('t1d1');
$$;
update public.notification_choices set push_supper_club = true where profile_id = pg_temp.id('h');
select is(pg_temp.reach('2031-02-01'), 'g1:110,h:010',
  'someone with the supper email off and an account is claimed for the push alone, beside someone with both on');
select is((select email from public.supper_reminder_claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-02-02',
    (select starts_at from public.suppers where id = pg_temp.id('t1d1')), pg_temp.id('ph')) where profile_id = pg_temp.id('h')),
  'h@supper-club.example.test', 'the claim still returns their address, which the worker does not use');

-- A push went out for the host and its result never came back; the guest's was refused and cleared.
update public.supper_reminder_sends set pushed_at = now(), claimed_at = now() - interval '11 minutes'
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-01' and profile_id = pg_temp.id('h');
update public.supper_reminder_sends set claimed_at = null
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-01' and profile_id = pg_temp.id('g1');
select is(pg_temp.reach('2031-02-01'), 'g1:110,h:011',
  'a stale claim taken again says a push may have gone, and only for the person it was marked on');
select is((select count(*)::int from public.supper_reminder_sends
    where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-01' and pushed_at is not null), 1,
  'and taking it again keeps the mark');

-- A choice changed between two firings of one pass.
update public.supper_reminder_sends set claimed_at = null where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-01';
update public.notification_choices set push_supper_club = false where profile_id = pg_temp.id('g1');
update public.notification_choices set push_supper_club = false where profile_id = pg_temp.id('h');
select is(pg_temp.reach('2031-02-01'), 'g1:100',
  'a retried reminder reads the choices as they stand: Push turned off leaves the email, and both off leaves nothing');
update public.profiles set email_supper_club = false where id = pg_temp.id('g1');
select is(pg_temp.reach('2031-02-03'), '-', 'with both choices off for everyone at the table, a new pass claims nobody');
select is((select count(*)::int from public.supper_reminder_sends where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-03'), 0,
  'and writes no row for them');

-- Members without an account: one with an address, one with none.
alter table public.profiles disable trigger profiles_keep_has_login;
update public.profiles set has_login = false, email_supper_club = true where id = pg_temp.id('g1');
update public.profiles set has_login = false where id = pg_temp.id('h');
alter table public.profiles enable trigger profiles_keep_has_login;
update public.notification_choices set push_supper_club = true where profile_id in (pg_temp.id('g1'), pg_temp.id('h'));
select is(pg_temp.reach('2031-02-04'), 'g1:100',
  'a member without an account is claimed for the email only, and one with the email off is not claimed');
alter table public.profiles disable trigger profiles_keep_has_login;
update public.profiles set has_login = true where id in (pg_temp.id('g1'), pg_temp.id('h'));
alter table public.profiles enable trigger profiles_keep_has_login;
update public.profiles set email_supper_club = false where id = pg_temp.id('h');
update public.notification_choices set push_supper_club = false where profile_id = pg_temp.id('h');
-- Someone moved back to pending keeps their seat and has lost the group.
select is(pg_temp.reach('2031-02-05'), 'g1:110', 'a seated member with an account and both choices on is claimed');
update public.supper_reminder_sends set claimed_at = null where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-05';
select set_config('sc.g1_role', (select role from public.profiles where id = pg_temp.id('g1')), true);
update public.profiles set role = 'pending' where id = pg_temp.id('g1');
select is(pg_temp.reach('2031-02-05'), '-', 'a retried reminder leaves out someone made pending after the pass');
select is(pg_temp.reach('2031-02-06'), '-', 'a new pass claims no pending person, account and choices or not');
select is((select count(*)::int from public.supper_reminder_sends where supper_id = pg_temp.id('t1d1') and supper_date = '2031-02-06'), 0,
  'and writes no row for them');
update public.profiles set role = current_setting('sc.g1_role') where id = pg_temp.id('g1');
delete from public.supper_reminder_passes where supper_id = pg_temp.id('t1d1') and supper_date >= '2031-02-01';

update public.group_settings set supper_club_enabled = false where group_id = pg_temp.id('grp');
select is(
  (select count(*)::int
   from public.suppers d
   join public.organizations o on o.id = d.org_id,
   pg_temp.claim(d.org_id, d.id, (d.starts_at at time zone o.timezone)::date) c
   where d.id = pg_temp.id('t2d1')), 0,
  'with the Supper club off nobody is reminded');
update public.supper_reminder_sends set claimed_at = null
 where supper_id = pg_temp.id('t1d1') and supper_date = '2031-01-12';
select is(
  (select count(*)::int from pg_temp.claim(pg_temp.id('org_a'), pg_temp.id('t1d1'), '2031-01-12')), 0,
  'nor is a reminder an earlier run left unsent');
select is(pg_temp.count_as('u', 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph2'))), '1',
  'and turning it off keeps every row');

-- ── About hosting ───────────────────────────────────────────────────────────
create function pg_temp.about_hosting() returns text language sql stable as $$
  select supper_about_hosting from public.group_settings where group_id = pg_temp.id('grp');
$$;
create function pg_temp.set_about_hosting(_who text, _text text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.group_settings set supper_about_hosting = %L where group_id = %L', _text, pg_temp.id('grp')));
$$;
select is(pg_temp.set_about_hosting('l', repeat('é', 2000)), '1', 'a leader saves 2,000 characters about hosting');
select is(pg_temp.set_about_hosting('l', repeat('é', 2001)), '23514', 'the database refuses 2,001');
select is(char_length(pg_temp.about_hosting()), 2000, 'and keeps what was saved');
select is(pg_temp.set_about_hosting('l', E'The host makes the main dish.\n\nA simple meal is fine.'), '1', 'a leader changes the text');
select is(pg_temp.set_about_hosting('n', 'Mine now'), '0', 'a plain member cannot');
select is(pg_temp.read_as('n', format('select supper_about_hosting from public.group_settings where group_id = %L', pg_temp.id('grp'))),
  E'The host makes the main dish.\n\nA simple meal is fine.', 'every member reads it, its paragraphs as typed');
select is(pg_temp.count_as(who, 'group_settings', format('group_id = %L', pg_temp.id('grp'))), '0', who || ', outside the group, reads no row')
from unnest(array['om', 'admin_a', 'xb']) who;
-- An installed app that does not know the column saves only what it changed.
select is(pg_temp.wrote('l', format(
    'insert into public.group_settings (group_id, supper_club_enabled) values (%L, true)
       on conflict (group_id) do update set supper_club_enabled = excluded.supper_club_enabled', pg_temp.id('grp'))), '1',
  'a leader turns the Supper club back on without naming the text');
select is(pg_temp.about_hosting(), E'The host makes the main dish.\n\nA simple meal is fine.', 'and it is the same after off and on');
select is(pg_temp.wrote('l', format(
    'insert into public.supper_rotations (group_id, title, format, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
       values (%L, ''Next rotation'', ''new_tables'', ''2032-01-01'', ''2032-03-01'', ''weeks'', 2, 5, ''2031-12-20'')', pg_temp.id('grp'))), '1',
  'a leader adds a new rotation');
select is(pg_temp.about_hosting(), E'The host makes the main dish.\n\nA simple meal is fine.', 'and the text is the same');
delete from public.supper_rotations where group_id = pg_temp.id('grp') and title = 'Next rotation';
select is(pg_temp.set_about_hosting('l', null), '1', 'a leader clears it');
update public.group_settings set supper_club_enabled = false where group_id = pg_temp.id('grp');

update public.suppers set starts_at = now() - interval '1 day' where id = pg_temp.id('t2d2');
select is(pg_temp.wrote('h2', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('t2d2'), pg_temp.id('h2'))), 'SC003',
  'a supper that has passed takes no reply');
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2031-01-07 17:00-06'' where id = %L', pg_temp.id('t2d2'))), 'SC005',
  'nor moves to a later date: it has happened');
select pg_temp.draft(jsonb_build_array(
  pg_temp.one_host_table('a', current_setting('sc.t1'), 'ph', array['ph', 'pg']),
  pg_temp.one_host_table('b', null, 'ph2', array['ph2', 'pu', 'pn'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rotation'))), 'SC005',
  'publishing again cannot replace the table of a supper that has happened');
select is(pg_temp.count_as('l', 'suppers', format('id = %L', pg_temp.id('t2d2'))), '1',
  'and that supper stays');
delete from public.supper_drafts where rotation_id = pg_temp.id('rotation');
select is(pg_temp.wrote('l', format('delete from public.supper_rotation_dates where id = %L', pg_temp.id('d2'))), 'SC005',
  'nor can a leader delete the date of a supper that has happened');

-- ── Withdrawal and leaving ──────────────────────────────────────────────────
select is(pg_temp.wrote('u', format('update public.supper_parties set status = ''withdrawn'' where id = %L', pg_temp.id('pu'))), '1',
  'a party withdraws from a running rotation');
select isnt((select left_at from public.supper_seats where party_id = pg_temp.id('pu')), null,
  'its seat is kept as left');
select is(pg_temp.count_as('u', 'supper_party_addresses', format('party_id = %L', pg_temp.id('ph2'))), '0',
  'and it no longer reads its old host''s address');
select is(pg_temp.wrote('u', format('update public.supper_parties set status = ''signed_up'' where id = %L', pg_temp.id('pu'))), 'SC003',
  'nor can it take its seat back');

select pg_temp.keep('g2_future_replies', (
  select count(*)::text from public.supper_replies r join public.suppers d on d.id = r.supper_id
  where r.profile_id = pg_temp.id('g2') and d.starts_at > now()));
insert into public.supper_replies (org_id, supper_id, profile_id, status)
values (pg_temp.id('org_a'), pg_temp.id('t1d1'), pg_temp.id('g1'), 'going')
on conflict do nothing;
select pg_temp.keep('g1_replies', (select count(*)::text from public.supper_replies where profile_id = pg_temp.id('g1')));
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('g2');
select is((select count(*)::int from public.supper_party_members where party_id = pg_temp.id('pg')), 1,
  'leaving the group takes the person out of their party and leaves their partner in it');
select ok(current_setting('sc.g2_future_replies')::int > 0
  and (select count(*)::int from public.supper_replies r join public.suppers d on d.id = r.supper_id
       where r.profile_id = pg_temp.id('g2') and d.starts_at > now()) = 0,
  'and their replies to the party''s suppers still to come');
select ok(current_setting('sc.g1_replies')::int > 0
  and (select count(*)::text from public.supper_replies where profile_id = pg_temp.id('g1')) = current_setting('sc.g1_replies'),
  'while their partner''s replies stay');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('g1');
select is((select count(*)::int from public.supper_parties where id = pg_temp.id('pg')), 0,
  'a party left with nobody is deleted');

update public.supper_rotations set status = 'ended' where id = pg_temp.id('rotation');
select is(pg_temp.wrote('h', format(
    'update public.suppers set starts_at = ''2031-01-07 17:00-06'' where id = %L', pg_temp.id('t1d1'))), 'SC003',
  'an ended rotation''s suppers do not move');
select is(pg_temp.count_as('h', 'suppers', 'true'), '2',
  'and stay visible to the people at their table');

-- ── Tables that change each supper ──────────────────────────────────────────
-- Date one: h hosts u, h2 hosts n. Date two: u hosts n, h hosts h2. u hosts
-- only on date two, so h, at u's table on date one, never reads u's address.
do $$
declare s uuid; e1 uuid; e2 uuid;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Mixed', 'new_tables', 'open', '2031-06-01', '2031-08-31', 'weeks', 4, 6, '2031-05-31')
  returning id into s;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2031-06-07 18:00-05') returning id into e1;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2031-07-05 18:00-05') returning id into e2;
  perform pg_temp.keep('ns', s::text);
  perform pg_temp.keep('e1', e1::text);
  perform pg_temp.keep('e2', e2::text);
  perform pg_temp.keep('nh', pg_temp.party_of(s, array['h'], true));
  perform pg_temp.keep('nh2', pg_temp.party_of(s, array['h2'], true));
  perform pg_temp.keep('nu', pg_temp.party_of(s, array['u'], true));
  perform pg_temp.keep('nn', pg_temp.party_of(s, array['n'], false));
end $$;
insert into public.supper_party_addresses (org_id, party_id, rotation_id, group_id, address_line1)
values (pg_temp.id('org_a'), pg_temp.id('nu'), pg_temp.id('ns'), pg_temp.id('grp'), '3 Second Date Lane');
insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
values (pg_temp.id('org_a'), pg_temp.id('nh'), pg_temp.id('ns'), pg_temp.id('grp'), 'No dairy');

create function pg_temp.date_table(_key text, _date text, _host text, _parties text[], _host_date text default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'key', _key,
    'tableId', null,
    'rotationDateId', pg_temp.id(_date),
    'partyIds', to_jsonb(array(select pg_temp.id(p)::text from unnest(_parties) p)),
    'hosts', jsonb_build_array(jsonb_build_object(
      'rotationDateId', pg_temp.id(coalesce(_host_date, _date)), 'partyId', pg_temp.id(_host))));
$$;

create function pg_temp.new_tables_draft(_tables jsonb) returns void language sql as $$
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('ns'), pg_temp.id('grp'), jsonb_build_object('version', 1, 'seed', 1, 'tables', _tables))
  on conflict (rotation_id) do update set body = excluded.body;
$$;

select pg_temp.new_tables_draft(jsonb_build_array(
  pg_temp.date_table('a', 'e1', 'nh', array['nh', 'nu']),
  pg_temp.date_table('b', 'e1', 'nh2', array['nh2', 'nn', 'nu']),
  pg_temp.date_table('c', 'e2', 'nu', array['nu', 'nn']),
  pg_temp.date_table('d', 'e2', 'nh', array['nh', 'nh2'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('ns'))), 'SC002',
  'a draft seating a party at two tables on one date is refused');
select pg_temp.new_tables_draft(jsonb_build_array(
  pg_temp.date_table('a', 'e1', 'nh', array['nh', 'nu']),
  pg_temp.date_table('b', 'e1', 'nh2', array['nh2', 'nn'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('ns'))), 'SC002',
  'a draft that leaves a date with no tables is refused');
select pg_temp.new_tables_draft(jsonb_build_array(
  pg_temp.date_table('a', 'e1', 'nh', array['nh', 'nu'], 'e2'),
  pg_temp.date_table('b', 'e1', 'nh2', array['nh2', 'nn']),
  pg_temp.date_table('c', 'e2', 'nu', array['nu', 'nn']),
  pg_temp.date_table('d', 'e2', 'nh', array['nh', 'nh2'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('ns'))), 'SC002',
  'a host given for another date than their table''s is refused');
select pg_temp.new_tables_draft(jsonb_build_array(
  pg_temp.date_table('a', 'e1', 'nh', array['nh', 'nu']),
  pg_temp.date_table('b', 'e1', 'nh2', array['nh2', 'nn']),
  pg_temp.date_table('c', 'e2', 'nu', array['nu', 'nn']),
  pg_temp.date_table('d', 'e2', 'nh', array['nh', 'nh2'])));
select is(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('ns'))), '4',
  'tables that change each supper publish');
select is((select count(*)::int from public.suppers where rotation_id = pg_temp.id('ns')), 4,
  'with one supper per table, on that table''s own date');
select is(pg_temp.count_as('n', 'supper_party_addresses', format('party_id = %L', pg_temp.id('nu'))), '1',
  'a guest reads the address of the supper they are at');
select is(pg_temp.count_as('h', 'supper_party_addresses', format('party_id = %L', pg_temp.id('nu'))), '0',
  'a guest who shares a table with that host on another date does not');
select is(pg_temp.count_as('u', 'supper_party_notes', format('party_id = %L', pg_temp.id('nh'))), '0',
  'and a host does not read the food needs of a party seated with them only on a date they do not host');
select is(pg_temp.count_as('h', 'supper_party_notes', format('party_id = %L', pg_temp.id('nh'))), '1',
  'which that party itself still reads');

insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
values (pg_temp.id('org_a'), pg_temp.id('nn'), pg_temp.id('ns'), pg_temp.id('grp'), 'No gluten');
select is(pg_temp.count_as('h2', 'supper_party_notes', format('party_id = %L', pg_temp.id('nn'))), '1',
  'a host reads the food needs of a guest at their supper');
insert into public.supper_party_addresses (org_id, party_id, rotation_id, group_id, address_line1)
values (pg_temp.id('org_a'), pg_temp.id('nh2'), pg_temp.id('ns'), pg_temp.id('grp'), '5 Host Road');
select is(pg_temp.count_as('n', 'supper_party_addresses', format('party_id = %L', pg_temp.id('nh2'))), '1',
  'a guest reads their host''s address');
select is(pg_temp.wrote('h2', format('update public.supper_parties set status = ''withdrawn'' where id = %L', pg_temp.id('nh2'))), '1',
  'and withdraws');
select is(pg_temp.count_as('n', 'supper_party_addresses', format('party_id = %L', pg_temp.id('nh2'))), '0',
  'after which their guests no longer read their address');
select is(pg_temp.count_as('h2', 'supper_party_notes', format('party_id = %L', pg_temp.id('nn'))), '0',
  'after which they no longer read them');

select is(pg_temp.read_as('l', format('select public.supper_party_unavailable_dates_replace(%L, array[%L]::uuid[])',
    pg_temp.id('nu'), pg_temp.id('e1'))), '1',
  'a leader replaces the dates a party can''t host');
select is(pg_temp.read_as('l', format('select public.supper_party_unavailable_dates_replace(%L, array[%L]::uuid[])',
    pg_temp.id('nu'), gen_random_uuid())), '23503',
  'a replacement that fails');
select is((select count(*)::int from public.supper_party_unavailable_dates where party_id = pg_temp.id('nu')), 1,
  'keeps the dates it was replacing');
select is(pg_temp.read_as('l', format('select public.supper_rotation_dates_replace(%L, array[''2031-06-07 18:00-05'']::timestamptz[])',
    pg_temp.id('ns'))), 'SC003',
  'a published rotation''s dates are not replaced all at once');
select is((select count(*)::int from public.supper_rotation_dates where rotation_id = pg_temp.id('ns')), 2,
  'and keeps the dates it had');
select ok(not has_function_privilege('anon', 'public.supper_rotation_dates_replace(uuid, timestamptz[])', 'execute')
  and not has_function_privilege('anon', 'public.supper_party_unavailable_dates_replace(uuid, uuid[])', 'execute'),
  'anon replaces no dates');

-- ── Hosts taking turns, after a supper has been held ────────────────────────
-- One table: h (rh) hosts the first supper, h2 (rh2) the second. The first
-- is then held, and u (ru) is seated after it. A group runs one rotation at a
-- time, so the rotation above ends first.
update public.supper_rotations set status = 'ended' where id = pg_temp.id('ns');
do $$
declare s uuid; r1 uuid; r2 uuid;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Turns', 'same_table_rotating', 'open', '2031-09-01', '2031-11-30', 'weeks', 4, 6, '2031-08-31')
  returning id into s;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2031-09-06 18:00-05') returning id into r1;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2031-10-04 18:00-05') returning id into r2;
  perform pg_temp.keep('rs', s::text);
  perform pg_temp.keep('r1', r1::text);
  perform pg_temp.keep('r2', r2::text);
  perform pg_temp.keep('rh', pg_temp.party_of(s, array['h'], true));
  perform pg_temp.keep('rh2', pg_temp.party_of(s, array['h2'], true));
end $$;

create function pg_temp.turns_draft(_table text, _parties text[], _host1 text, _host2 text) returns void language sql as $$
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('rs'), pg_temp.id('grp'), jsonb_build_object('version', 1, 'seed', 1, 'tables', jsonb_build_array(
    jsonb_build_object(
      'key', 't', 'tableId', _table, 'rotationDateId', null,
      'partyIds', to_jsonb(array(select pg_temp.id(p)::text from unnest(_parties) p)),
      'hosts', jsonb_build_array(
        jsonb_build_object('rotationDateId', pg_temp.id('r1'), 'partyId', case when _host1 is null then null else pg_temp.id(_host1) end),
        jsonb_build_object('rotationDateId', pg_temp.id('r2'), 'partyId', pg_temp.id(_host2)))))))
  on conflict (rotation_id) do update set body = excluded.body;
$$;

select pg_temp.turns_draft(null, array['rh', 'rh2'], 'rh', 'rh2');
select ok(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rs'))) ~ '^[0-9]+$',
  'a table whose hosts take turns publishes');
select pg_temp.keep('rt', (select id::text from public.supper_tables where rotation_id = pg_temp.id('rs')));
select pg_temp.keep('rd1', (select id::text from public.suppers where rotation_id = pg_temp.id('rs') and rotation_date_id = pg_temp.id('r1')));
update public.suppers set starts_at = now() - interval '1 day' where id = pg_temp.id('rd1');

select pg_temp.keep('ru', pg_temp.party_of(pg_temp.id('rs'), array['u'], false));
insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
values (pg_temp.id('org_a'), pg_temp.id('ru'), pg_temp.id('rs'), pg_temp.id('grp'), 'No eggs');
select pg_temp.turns_draft(current_setting('sc.rt'), array['rh', 'rh2', 'ru'], 'rh', 'rh2');
select ok(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rs'))) ~ '^[0-9]+$',
  'a party seated after the first supper joins the table');
select is(pg_temp.count_as('h', 'supper_party_notes', format('party_id = %L', pg_temp.id('ru'))), '0',
  'the host of a supper held before a party was seated does not read its food needs');
select is(pg_temp.count_as('h2', 'supper_party_notes', format('party_id = %L', pg_temp.id('ru'))), '1',
  'the host of a supper still to come does');

-- Addresses follow attendance the same way. h and h2 were seated before the
-- held supper; u only after it, so h's one supper at the table is not u's.
insert into public.supper_party_addresses (org_id, party_id, rotation_id, group_id, address_line1)
values
  (pg_temp.id('org_a'), pg_temp.id('rh'), pg_temp.id('rs'), pg_temp.id('grp'), '3 Turns Lane'),
  (pg_temp.id('org_a'), pg_temp.id('rh2'), pg_temp.id('rs'), pg_temp.id('grp'), '4 Turns Lane');
update public.supper_seats set seated_at = now() - interval '2 days'
 where table_id = pg_temp.id('rt') and party_id in (pg_temp.id('rh'), pg_temp.id('rh2'));
select is(pg_temp.count_as('u', 'supper_party_addresses', format('party_id = %L', pg_temp.id('rh'))), '0',
  'a guest seated after a host''s only supper at the table does not read that host''s address');
select is(pg_temp.count_as('u', 'supper_party_addresses', format('party_id = %L', pg_temp.id('rh2'))), '1',
  'a guest seated late still reads the address of a supper still to come');
select is(pg_temp.count_as('h2', 'supper_party_addresses', format('party_id = %L', pg_temp.id('rh'))), '1',
  'a guest seated in time for the held supper reads its host''s address');
select is(pg_temp.count_as(who, 'supper_party_addresses', format('party_id = %L', pg_temp.id('rh'))), '1',
  what || ' reads the held supper''s host''s address')
from (values ('h', 'the host'), ('l', 'a leader')) v(who, what);
select is(pg_temp.count_as(who, 'supper_party_addresses', format('party_id in (%L, %L)', pg_temp.id('rh'), pg_temp.id('rh2'))), '0',
  what || ' reads neither host''s address')
from (values
  ('n', 'a member of the group at no table'),
  ('om', 'a member of another group'),
  ('admin_a', 'a church admin outside the group'),
  ('xb', 'someone in another church')) v(who, what);

select pg_temp.turns_draft(current_setting('sc.rt'), array['rh2', 'ru'], 'rh2', 'rh2');
select ok(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rs'))) ~ '^[0-9]+$',
  'a draft that moves a held supper''s host off the table publishes');
select is((select host_party_id from public.suppers where id = pg_temp.id('rd1')), pg_temp.id('rh'),
  'and the held supper keeps the host it had, whatever the draft names');
select isnt((select left_at from public.supper_seats where table_id = pg_temp.id('rt') and party_id = pg_temp.id('rh')), null,
  'whose seat is kept as left');
select pg_temp.turns_draft(current_setting('sc.rt'), array['rh', 'rh2', 'ru'], 'rh', 'rh2');
select ok(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rs'))) ~ '^[0-9]+$',
  'seating that host again publishes');
select is((select left_at from public.supper_seats where table_id = pg_temp.id('rt') and party_id = pg_temp.id('rh')), null,
  'and gives them their seat back');

select is(pg_temp.wrote('h', format('update public.supper_parties set status = ''withdrawn'' where id = %L', pg_temp.id('rh'))), '1',
  'the held supper''s host withdraws');
select pg_temp.turns_draft(current_setting('sc.rt'), array['rh2', 'ru'], null, 'rh2');
select ok(pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('rs'))) ~ '^[0-9]+$',
  'and the tables publish again without them');
select is((select host_party_id from public.suppers where id = pg_temp.id('rd1')), pg_temp.id('rh'),
  'with the held supper still theirs');

select throws_ok(
  format('insert into public.supper_contributions (org_id, supper_id, party_id, rotation_id, group_id, table_id, item) values (%L, %L, %L, %L, %L, %L, ''Bread'')',
    pg_temp.id('org_a'), pg_temp.id('t1d1'), pg_temp.id('ph'), pg_temp.id('ns'), pg_temp.id('grp'), pg_temp.id('t1')),
  '23503', null, 'a contribution carries its supper''s own rotation');

-- ── Held suppers, replies in flight and ended rotations ─────────────────────
-- The Turns rotation is running: h2 (rh2) and u (ru) share its table, rd1 has
-- been held and rd2 is still to come. Org B runs a rotation of its own, led
-- by xb with yb, a member, at its one table, to show that nothing refused or
-- locked in org A reaches it. Its rows are written directly, so nothing in
-- this transaction has locked them the way publishing locks a rotation.
select pg_temp.keep('rd2', (select id::text from public.suppers where rotation_id = pg_temp.id('rs') and rotation_date_id = pg_temp.id('r2')));
do $$
declare
  yb uuid := gen_random_uuid();
  s uuid; d uuid; p uuid; t uuid; supper uuid;
begin
  insert into public.access_requests (org_id, name, email, status)
  values (pg_temp.id('org_b'), 'yb', 'yb@supper-club.example.test', 'approved');
  insert into auth.users (id, email) values (yb, 'yb@supper-club.example.test');
  insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.id('org_b'), pg_temp.id('grp_b'), yb, 'member')
  on conflict do nothing;

  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_b'), pg_temp.id('grp_b'), 'Org B suppers', 'same_table_one_host', 'published', '2031-09-01', '2031-11-30', 'weeks', 4, 6, '2031-08-31')
  returning id into s;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_b'), s, pg_temp.id('grp_b'), '2031-09-06 18:00-05') returning id into d;
  insert into public.supper_parties (org_id, rotation_id, group_id, can_host, seats)
  values (pg_temp.id('org_b'), s, pg_temp.id('grp_b'), true, 6) returning id into p;
  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id)
  values (pg_temp.id('org_b'), p, yb, s, pg_temp.id('grp_b'));
  insert into public.supper_tables (org_id, rotation_id, group_id, position)
  values (pg_temp.id('org_b'), s, pg_temp.id('grp_b'), 1) returning id into t;
  insert into public.supper_seats (org_id, table_id, party_id, rotation_id, group_id)
  values (pg_temp.id('org_b'), t, p, s, pg_temp.id('grp_b'));
  insert into public.suppers (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
  values (pg_temp.id('org_b'), s, pg_temp.id('grp_b'), t, d, '2031-09-06 18:00-05', p) returning id into supper;
  insert into public.supper_replies (org_id, supper_id, profile_id, status)
  values (pg_temp.id('org_b'), supper, yb, 'going');

  perform pg_temp.keep('yb', yb::text);
  perform pg_temp.keep('bs', s::text);
  perform pg_temp.keep('bp', p::text);
  perform pg_temp.keep('bd', supper::text);
end $$;

-- A row's xmax changes when a statement locks it, unless this transaction
-- already holds a lock at least as strong, as it does on a rotation it has
-- published. So the lock is shown on org B's rows, and an unchanged xmax
-- there means no lock was taken. A write that changes nothing gives each row
-- a version to compare from.
create function pg_temp.xmax_of(_table text, _id uuid) returns text language plpgsql as $$
declare out text;
begin
  execute format('select xmax::text from public.%I where id = %L', _table, _id) into out;
  return out;
end $$;
create function pg_temp.mark_locks() returns void language plpgsql as $$
begin
  update public.supper_rotations set title = title where id in (pg_temp.id('rs'), pg_temp.id('bs'));
  update public.suppers set host_unavailable = host_unavailable where id in (pg_temp.id('rd2'), pg_temp.id('bd'));
  perform pg_temp.keep('x_rs', pg_temp.xmax_of('supper_rotations', pg_temp.id('rs')));
  perform pg_temp.keep('x_rd2', pg_temp.xmax_of('suppers', pg_temp.id('rd2')));
  perform pg_temp.keep('x_bs', pg_temp.xmax_of('supper_rotations', pg_temp.id('bs')));
  perform pg_temp.keep('x_bd', pg_temp.xmax_of('suppers', pg_temp.id('bd')));
end $$;
create function pg_temp.locked_since_mark(_key text, _table text) returns boolean language sql as $$
  select pg_temp.xmax_of(_table, pg_temp.id(_key)) <> current_setting('sc.x_' || _key);
$$;

-- The reply lock.
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""']
   from pg_proc p where p.oid = 'public.supper_reply_lock(uuid)'::regprocedure),
  'the reply lock runs as its owner with an empty search path');
select ok(not has_function_privilege('anon', 'public.supper_reply_lock(uuid)', 'execute')
  and not has_function_privilege('public', 'public.supper_reply_lock(uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.supper_reply_lock(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.supper_reply_lock(uuid)', 'execute'),
  'and only a signed-in person runs it');
select ok(
  (select p.prosrc ~ 'from public\.supper_rotations s\s+where [^;]*\sfor share;.*from public\.suppers d\s+where [^;]*\sfor share;'
     and position('for share' in p.prosrc) > position('from public.supper_rotations' in p.prosrc)
   from pg_proc p where p.oid = 'public.supper_reply_lock(uuid)'::regprocedure),
  'it locks the rotation row for share, and then the supper row');
select ok(
  (select position('public.supper_reply_lock(' in p.prosrc) between 1 and position('public.supper_seats' in p.prosrc)
     and p.prosrc !~ 'public\.supper_rotations'
   from pg_proc p where p.oid = 'public.supper_replies_guard()'::regprocedure),
  'a reply takes the lock before it reads the seats, and reads the rotation nowhere else');

select pg_temp.mark_locks();
select is(pg_temp.read_as(who, format('select public.supper_reply_lock(%L)', pg_temp.id('rd2'))), 'false',
  what || ' is told the supper takes no reply from them')
from (values
  ('n', 'a member of the group at no table'),
  ('om', 'a member of another group'),
  ('yb', 'someone in another church')) v(who, what);
select ok(not pg_temp.locked_since_mark('rd2', 'suppers'),
  'and none of them locked the supper');
select is(pg_temp.read_as(who, format('select public.supper_reply_lock(%L)', pg_temp.id('bd'))), 'false',
  what || ' is told another church''s supper takes no reply from them')
from (values ('u', 'a guest'), ('l', 'a leader')) v(who, what);
select is(pg_temp.read_as('xb', format('select public.supper_reply_lock(%L)', pg_temp.id('bd'))), 'false',
  'as is that church''s own leader, who is not at the table');
select is(pg_temp.wrote('n', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('rd2'), pg_temp.id('n'))), 'SC001',
  'someone not at the table still cannot reply');
select isnt(pg_temp.wrote('xb', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('rd2'), pg_temp.id('xb'))), '1',
  'nor can someone in another church');
select isnt(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('bd'), pg_temp.id('u'))), '1',
  'nor does a guest reply to another church''s supper');
select ok(not pg_temp.locked_since_mark('bs', 'supper_rotations') and not pg_temp.locked_since_mark('bd', 'suppers'),
  'and none of that locked the other church''s rotation or supper');

select is(pg_temp.read_as('u', format('select public.supper_reply_lock(%L)', pg_temp.id('rd2'))), 'true',
  'a guest at the table is told the supper is taking replies');
select ok(pg_temp.locked_since_mark('rd2', 'suppers'),
  'having locked the supper row, which row security lets a guest neither update nor lock');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('rd2'), pg_temp.id('u'))), '1',
  'a guest replies to a supper still to come');
select ok(not pg_temp.locked_since_mark('bs', 'supper_rotations') and not pg_temp.locked_since_mark('bd', 'suppers'),
  'which locks nothing of another church''s');
select is(pg_temp.wrote('yb', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'') '
    'on conflict (supper_id, profile_id) do update set status = excluded.status', pg_temp.id('bd'), pg_temp.id('yb'))), '1',
  'a guest in that church changes their reply');
select ok(pg_temp.locked_since_mark('bs', 'supper_rotations'),
  'and the reply locked its rotation row, which a guest cannot update either');
select ok(pg_temp.locked_since_mark('bd', 'suppers'),
  'and its supper row');
select is((select count(*)::int from public.supper_replies where supper_id = pg_temp.id('rd2')), 1,
  'so each supper has the one reply');

-- A reply that waited on a move runs after the move cleared the replies, and
-- is checked against the new start.
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2031-10-11 18:00-05'' where id = %L', pg_temp.id('rd2'))), '1',
  'a leader moves the supper');
select is((select count(*)::int from public.supper_replies where supper_id = pg_temp.id('rd2')), 0,
  'which clears its replies');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'') '
    'on conflict (supper_id, profile_id) do update set status = excluded.status', pg_temp.id('rd2'), pg_temp.id('u'))), '1',
  'a reply given after the move is kept for the new start');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'') '
    'on conflict (supper_id, profile_id) do update set status = excluded.status', pg_temp.id('rd2'), pg_temp.id('u'))), '1',
  'and can be changed');
select is(pg_temp.wrote('h2', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'')', pg_temp.id('rd1'), pg_temp.id('h2'))), 'SC003',
  'a supper that has happened takes no reply from someone at its table');

-- A held supper keeps its date, and says so.
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2031-09-13 18:00-05'' where id = %L', pg_temp.id('rd1'))), 'SC005',
  'a leader cannot move a supper that has happened');
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = now() - interval ''1 hour'' where id = %L', pg_temp.id('rd2'))), 'SC004',
  'a supper still to come cannot move into the past');
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2032-01-03 18:00-06'' where id = %L', pg_temp.id('rd2'))), 'SC004',
  'nor outside the rotation');
update public.suppers set follows_rotation_date = true where id = pg_temp.id('rd1');
select is(pg_temp.wrote('l', format(
    'update public.supper_rotation_dates set starts_at = ''2031-09-13 18:00-05'' where id = %L', pg_temp.id('r1'))), 'SC005',
  'moving a rotation date whose supper has happened is refused the same way');
select is((select starts_at from public.supper_rotation_dates where id = pg_temp.id('r1')), '2031-09-06 18:00-05'::timestamptz,
  'and the date stays');
select is(pg_temp.wrote('xb', format(
    'update public.suppers set starts_at = ''2031-10-18 18:00-05'' where id in (%L, %L)', pg_temp.id('rd1'), pg_temp.id('rd2'))), '0',
  'someone in another church moves neither supper');
select is((select starts_at from public.suppers where id = pg_temp.id('rd2')), '2031-10-11 18:00-05'::timestamptz,
  'the supper still to come is where its leader put it');
select is((select starts_at from public.suppers where id = pg_temp.id('bd')), '2031-09-06 18:00-05'::timestamptz,
  'and another church''s supper has not moved');
select is((select count(*)::int from public.supper_replies where supper_id = pg_temp.id('bd')), 1,
  'nor lost its reply');

-- now() is this transaction's start, so only the clock sees a start that passes afterwards.
-- Triggers are off for the two fixture writes: a move would clear the replies checked below.
set local session_replication_role = replica;
update public.suppers set starts_at = clock_timestamp() + interval '200 milliseconds' where id = pg_temp.id('rd2');
set local session_replication_role = origin;
do $$ begin perform pg_sleep(0.3); end $$;
select is(pg_temp.wrote('l', format(
    'update public.suppers set starts_at = ''2031-10-18 18:00-05'' where id = %L', pg_temp.id('rd2'))), 'SC005',
  'a supper that starts while its move waits keeps its date');
set local session_replication_role = replica;
update public.suppers set starts_at = '2031-10-11 18:00-05' where id = pg_temp.id('rd2');
set local session_replication_role = origin;

-- A running rotation's party members still change; an ended rotation's do not.
select is(pg_temp.wrote('l', format(
    'insert into public.supper_party_members (party_id, profile_id, rotation_id, group_id) values (%L, %L, %L, %L)',
    pg_temp.id('ru'), pg_temp.id('n'), pg_temp.id('rs'), pg_temp.id('grp'))), '1',
  'a leader adds a person to a party while the rotation runs');
select is(pg_temp.wrote('l', format(
    'delete from public.supper_party_members where party_id = %L and profile_id = %L', pg_temp.id('ru'), pg_temp.id('n'))), '1',
  'and takes them out again');

select is(pg_temp.wrote('l', format('update public.supper_rotations set status = ''ended'' where id = %L', pg_temp.id('rs'))), '1',
  'a leader ends the rotation');
select is(pg_temp.wrote('l', format(
    'insert into public.supper_party_members (party_id, profile_id, rotation_id, group_id) values (%L, %L, %L, %L)',
    pg_temp.id('ru'), pg_temp.id('n'), pg_temp.id('rs'), pg_temp.id('grp'))), 'SC003',
  'a leader cannot add a person to a party of an ended rotation');
select is(pg_temp.wrote('l', format(
    'delete from public.supper_party_members where party_id = %L and profile_id = %L', pg_temp.id('ru'), pg_temp.id('u'))), 'SC003',
  'nor take one out');
select is(pg_temp.wrote('u', format(
    'delete from public.supper_party_members where party_id = %L and profile_id = %L', pg_temp.id('ru'), pg_temp.id('u'))), 'SC003',
  'nor can a person leave their own party');
select is(pg_temp.wrote('xb', format(
    'delete from public.supper_party_members where rotation_id = %L', pg_temp.id('rs'))), '0',
  'someone in another church takes nobody out');
select isnt(pg_temp.wrote('xb', format(
    'insert into public.supper_party_members (party_id, profile_id, rotation_id, group_id) values (%L, %L, %L, %L)',
    pg_temp.id('ru'), pg_temp.id('xb'), pg_temp.id('rs'), pg_temp.id('grp'))), '1',
  'and puts nobody in');
select is(
  (select string_agg(profile_id::text, ',') from public.supper_party_members where party_id = pg_temp.id('ru')),
  current_setting('sc.u'),
  'the ended rotation''s party keeps exactly who it had');
select is(pg_temp.wrote('u', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''going'') '
    'on conflict (supper_id, profile_id) do update set status = excluded.status', pg_temp.id('rd2'), pg_temp.id('u'))), 'SC003',
  'an ended rotation''s supper takes no reply');
select is((select status from public.supper_replies where supper_id = pg_temp.id('rd2') and profile_id = pg_temp.id('u')), 'not_going',
  'and keeps the reply it had');

-- None of it reaches the other church, whose rotation still runs.
select is((select status from public.supper_rotations where id = pg_temp.id('bs')), 'published',
  'another church''s rotation is still running');
select is(pg_temp.wrote('xb', format(
    'insert into public.supper_party_members (party_id, profile_id, rotation_id, group_id) values (%L, %L, %L, %L)',
    pg_temp.id('bp'), pg_temp.id('xb'), pg_temp.id('bs'), pg_temp.id('grp_b'))), '1',
  'its leader still adds a person to a party');
select is(pg_temp.wrote('xb', format(
    'insert into public.supper_replies (supper_id, profile_id, status) values (%L, %L, ''not_going'') '
    'on conflict (supper_id, profile_id) do update set status = excluded.status', pg_temp.id('bd'), pg_temp.id('yb'))), '1',
  'and its people still reply');
select is(pg_temp.wrote('xb', format(
    'update public.suppers set starts_at = ''2031-09-13 18:00-05'' where id = %L', pg_temp.id('bd'))), '1',
  'and its leader still moves its supper');

delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('u');
select is((select count(*)::int from public.supper_party_members where rotation_id = pg_temp.id('rs') and profile_id = pg_temp.id('u')), 0,
  'leaving the group still takes a person out of an ended rotation''s party');

-- ── Publishing the draft the leader confirmed ───────────────────────────────
-- A rotation whose tables change each supper: h and h2 host, l and n are
-- guests.
do $$
declare s uuid; e1 uuid; e2 uuid;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Confirmed', 'new_tables', 'open', '2032-06-01', '2032-08-31', 'weeks', 4, 6, '2032-05-31')
  returning id into s;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2032-06-05 18:00-05') returning id into e1;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2032-07-03 18:00-05') returning id into e2;
  perform pg_temp.keep('cs', s::text);
  perform pg_temp.keep('ce1', e1::text);
  perform pg_temp.keep('ce2', e2::text);
  perform pg_temp.keep('ch', pg_temp.party_of(s, array['h'], true));
  perform pg_temp.keep('ch2', pg_temp.party_of(s, array['h2'], true));
  perform pg_temp.keep('cg', pg_temp.party_of(s, array['l'], false));
  perform pg_temp.keep('cn', pg_temp.party_of(s, array['n'], false));
end $$;

create function pg_temp.cs_table(_key text, _table uuid, _date text, _host text, _parties text[]) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'key', _key,
    'tableId', _table,
    'rotationDateId', pg_temp.id(_date),
    'partyIds', to_jsonb(array(select pg_temp.id(p)::text from unnest(_parties) p)),
    'hosts', jsonb_build_array(jsonb_build_object(
      'rotationDateId', pg_temp.id(_date), 'partyId', case when _host is null then null else pg_temp.id(_host) end)));
$$;

create function pg_temp.cs_body(_seed int, _tables jsonb) returns jsonb language sql as $$
  select jsonb_build_object('version', 1, 'seed', _seed, 'tables', _tables);
$$;

create function pg_temp.cs_save(_body jsonb) returns void language sql as $$
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('cs'), pg_temp.id('grp'), _body)
  on conflict (rotation_id) do update set body = excluded.body;
$$;

create function pg_temp.cs_publish(_draft jsonb) returns text language sql as $$
  select pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L, %L::jsonb)', pg_temp.id('cs'), _draft));
$$;

select pg_temp.cs_save(pg_temp.cs_body(1, jsonb_build_array(
  pg_temp.cs_table('a', null, 'ce1', 'ch', array['ch', 'cg']),
  pg_temp.cs_table('b', null, 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', null, 'ce2', 'ch', array['ch', 'cn']),
  pg_temp.cs_table('d', null, 'ce2', 'ch2', array['ch2', 'cg']))));
-- Another leader's save after this one confirmed: same tables, other seed.
select is(pg_temp.cs_publish(pg_temp.cs_body(2, jsonb_build_array(
  pg_temp.cs_table('a', null, 'ce1', 'ch', array['ch', 'cg']),
  pg_temp.cs_table('b', null, 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', null, 'ce2', 'ch', array['ch', 'cn']),
  pg_temp.cs_table('d', null, 'ce2', 'ch2', array['ch2', 'cg'])))), 'SC006',
  'publishing a draft other than the one saved is refused');
select is((select status from public.supper_rotations where id = pg_temp.id('cs')), 'open',
  'and the rotation is not published');
select is((select count(*)::int from public.supper_tables where rotation_id = pg_temp.id('cs')), 0,
  'nor are any of its tables');
select is((select count(*)::int from public.supper_seats s join public.supper_parties p on p.id = s.party_id
           where p.rotation_id = pg_temp.id('cs')), 0,
  'nor anyone seated');
select is((select count(*)::int from public.supper_drafts where rotation_id = pg_temp.id('cs')), 1,
  'and the saved draft stays');

-- The confirmed draft compares as JSON, so the order of its keys does not matter.
select is(pg_temp.cs_publish(
  (select jsonb_build_object('tables', body -> 'tables', 'seed', body -> 'seed', 'version', body -> 'version')
   from public.supper_drafts where rotation_id = pg_temp.id('cs'))), '4',
  'publishing the draft saved publishes it');
select is((select status from public.supper_rotations where id = pg_temp.id('cs')), 'published', 'the rotation is published');
select is(pg_temp.cs_publish(pg_temp.cs_body(1, '[]')), 'SC006',
  'naming a draft when none is saved is refused');

select pg_temp.keep('cta', (select table_id::text from public.suppers where rotation_date_id = pg_temp.id('ce1') and host_party_id = pg_temp.id('ch')));
select pg_temp.keep('ctb', (select table_id::text from public.suppers where rotation_date_id = pg_temp.id('ce1') and host_party_id = pg_temp.id('ch2')));
select pg_temp.keep('ctc', (select table_id::text from public.suppers where rotation_date_id = pg_temp.id('ce2') and host_party_id = pg_temp.id('ch')));
select pg_temp.keep('ctd', (select table_id::text from public.suppers where rotation_date_id = pg_temp.id('ce2') and host_party_id = pg_temp.id('ch2')));
select pg_temp.keep('csa', (select id::text from public.suppers where table_id = pg_temp.id('cta')));

-- Table a's supper happens, then everyone at it withdraws.
-- Moving a supper clears its replies, so the reply is written after.
update public.suppers set starts_at = now() - interval '1 day' where id = pg_temp.id('csa');
insert into public.supper_replies (org_id, supper_id, profile_id, status)
values (pg_temp.id('org_a'), pg_temp.id('csa'), pg_temp.id('l'), 'going');
select is(pg_temp.wrote('h', format('update public.supper_parties set status = ''withdrawn'' where id = %L', pg_temp.id('ch'))), '1',
  'the host of a supper that has happened withdraws');
select is(pg_temp.wrote('l', format('update public.supper_parties set status = ''withdrawn'' where id = %L', pg_temp.id('cg'))), '1',
  'and so does everyone else at that table');

select pg_temp.cs_save(pg_temp.cs_body(3, jsonb_build_array(
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', 'ch2', array['ch2', 'cn']))));
select is(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))), 'SC005',
  'changes that drop the emptied table of a supper that has happened are refused');

select pg_temp.cs_save(pg_temp.cs_body(3, jsonb_build_array(
  pg_temp.cs_table('a', pg_temp.id('cta'), 'ce1', null, array[]::text[]),
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('d', pg_temp.id('ctd'), 'ce2', null, array[]::text[]))));
select is(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))), 'SC002',
  'a table still to come with nobody at it is refused');
select pg_temp.cs_save(pg_temp.cs_body(3, jsonb_build_array(
  pg_temp.cs_table('a', pg_temp.id('cta'), 'ce1', null, array[]::text[]),
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('n', null, 'ce2', null, array[]::text[]))));
select is(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))), 'SC002',
  'and so is a new table with nobody at it');
select pg_temp.cs_save(pg_temp.cs_body(3, jsonb_build_array(
  pg_temp.cs_table('a', pg_temp.id('cta'), 'ce1', null, array[]::text[]),
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', null, array['ch2', 'cn']))));
select is(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))), 'SC002',
  'a table still to come with no host is refused');

select pg_temp.cs_save(pg_temp.cs_body(3, jsonb_build_array(
  pg_temp.cs_table('a', pg_temp.id('cta'), 'ce1', null, array[]::text[]),
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', 'ch2', array['ch2', 'cn']),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', 'ch2', array['ch2', 'cn']))));
select ok(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))) ~ '^[0-9]+$',
  'changes to suppers still to come publish with the emptied table of a supper that has happened');
select is((select count(*)::int from public.supper_tables where id = pg_temp.id('cta')), 1,
  'that table stays');
select is((select host_party_id from public.suppers where id = pg_temp.id('csa')), pg_temp.id('ch'),
  'with its supper and the host it had');
select is((select count(*)::int from public.supper_replies where supper_id = pg_temp.id('csa')), 1,
  'and the replies to it');
select is((select count(*)::int from public.supper_tables where id = pg_temp.id('ctd')), 0,
  'the table dropped from a supper still to come goes');
select is((select host_party_id from public.suppers where table_id = pg_temp.id('ctc')), pg_temp.id('ch2'),
  'and the new host takes the supper still to come');

-- Table b's supper happens, its host withdraws and its last guest moves to
-- another table that night.
select pg_temp.keep('csb', (select id::text from public.suppers where table_id = pg_temp.id('ctb')));
update public.suppers set starts_at = now() - interval '1 day' where id = pg_temp.id('csb');
insert into public.supper_contributions (org_id, supper_id, party_id, rotation_id, group_id, table_id, item)
values (pg_temp.id('org_a'), pg_temp.id('csb'), pg_temp.id('cn'), pg_temp.id('cs'), pg_temp.id('grp'), pg_temp.id('ctb'), 'Salad');
update public.supper_parties set status = 'withdrawn' where id = pg_temp.id('ch2');
update public.supper_parties set can_host = true, seats = 8 where id = pg_temp.id('cn');
select pg_temp.cs_save(pg_temp.cs_body(4, jsonb_build_array(
  pg_temp.cs_table('a', pg_temp.id('cta'), 'ce1', null, array['cn']),
  pg_temp.cs_table('b', pg_temp.id('ctb'), 'ce1', null, array[]::text[]),
  pg_temp.cs_table('c', pg_temp.id('ctc'), 'ce2', 'cn', array['cn']))));
select ok(pg_temp.cs_publish((select body from public.supper_drafts where rotation_id = pg_temp.id('cs'))) ~ '^[0-9]+$',
  'the last guest at the table of a supper that has happened moves off it');
select ok((select left_at is not null from public.supper_seats where table_id = pg_temp.id('ctb') and party_id = pg_temp.id('cn')),
  'their seat there is closed rather than deleted');
select is((select item from public.supper_contributions where supper_id = pg_temp.id('csb') and party_id = pg_temp.id('cn')), 'Salad',
  'and what they brought to that supper stays');

-- A table kept for the whole rotation, with one supper held and one to come:
-- a guest who moves keeps the held supper's history only.
update public.supper_rotations set status = 'ended' where id = pg_temp.id('cs');
do $$
declare s uuid; e1 uuid; e2 uuid;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind, repeat_weeks, weekday, signup_closes_on)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Moved guest', 'same_table_one_host', 'open', '2033-06-01', '2033-08-31', 'weeks', 4, 6, '2033-05-31')
  returning id into s;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2033-06-04 18:00-05') returning id into e1;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), s, pg_temp.id('grp'), '2033-07-02 18:00-05') returning id into e2;
  perform pg_temp.keep('mg', s::text);
  perform pg_temp.keep('me1', e1::text);
  perform pg_temp.keep('me2', e2::text);
  perform pg_temp.keep('mh', pg_temp.party_of(s, array['h'], true));
  perform pg_temp.keep('mh2', pg_temp.party_of(s, array['h2'], true));
  perform pg_temp.keep('ml', pg_temp.party_of(s, array['l'], false));
end $$;

create function pg_temp.mg_table(_table uuid, _host text, _parties text[]) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'key', _host, 'tableId', _table, 'rotationDateId', null,
    'partyIds', to_jsonb(array(select pg_temp.id(p)::text from unnest(_parties) p)),
    'hosts', jsonb_build_array(
      jsonb_build_object('rotationDateId', pg_temp.id('me1'), 'partyId', pg_temp.id(_host)),
      jsonb_build_object('rotationDateId', pg_temp.id('me2'), 'partyId', pg_temp.id(_host))));
$$;
create function pg_temp.mg_publish(_tables jsonb) returns text language sql as $$
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('mg'), pg_temp.id('grp'), pg_temp.cs_body(1, _tables))
  on conflict (rotation_id) do update set body = excluded.body;
  select pg_temp.read_as('l', format('select count(*) from public.supper_tables_publish(%L)', pg_temp.id('mg')));
$$;

select ok(pg_temp.mg_publish(jsonb_build_array(
  pg_temp.mg_table(null, 'mh', array['mh', 'ml']), pg_temp.mg_table(null, 'mh2', array['mh2']))) ~ '^[0-9]+$',
  'a rotation with one table for the whole of it publishes');
select pg_temp.keep('mta', (select table_id::text from public.supper_seats where party_id = pg_temp.id('mh')));
select pg_temp.keep('mtb', (select table_id::text from public.supper_seats where party_id = pg_temp.id('mh2')));
update public.suppers set starts_at = now() - interval '1 day'
 where table_id = pg_temp.id('mta') and rotation_date_id = pg_temp.id('me1');
insert into public.supper_contributions (org_id, supper_id, party_id, rotation_id, group_id, table_id, item)
select pg_temp.id('org_a'), d.id, pg_temp.id('ml'), pg_temp.id('mg'), pg_temp.id('grp'), d.table_id, 'Bread'
from public.suppers d where d.table_id = pg_temp.id('mta');

select ok(pg_temp.mg_publish(jsonb_build_array(
  pg_temp.mg_table(pg_temp.id('mta'), 'mh', array['mh']),
  pg_temp.mg_table(pg_temp.id('mtb'), 'mh2', array['mh2', 'ml']))) ~ '^[0-9]+$',
  'a guest moves to another table after the first supper');
select is(
  (select array_agg(d.rotation_date_id) from public.supper_contributions c join public.suppers d on d.id = c.supper_id
   where c.party_id = pg_temp.id('ml') and c.table_id = pg_temp.id('mta')),
  array[pg_temp.id('me1')],
  'keeping what they brought to it and dropping what they were to bring later');

-- The dinner club objects were dropped, not renamed, so a missed one would linger.
select is(
  (select count(*)::int from (
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname ~* 'dinner|season'
    union all
    select a.attname from pg_attribute a
    join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped and a.attname ~* 'dinner|season'
    union all
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname ~* 'dinner|season'
  ) leftover),
  0,
  'no table, column or function in public still has a dinner club name');
select is(
  (select array_agg(jobname order by jobname) from cron.job where jobname ~ '^send-(dinner|supper)-reminders'),
  array['send-supper-reminders-daily']::text[],
  'the reminder job runs as send-supper-reminders-daily');

select * from finish();
rollback;
