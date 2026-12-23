-- Head counts on event answers: what rsvp_set_for() saves with a Going reply
-- and what event_answer_counts_check() refuses, when a household's counts
-- drop or go, who reads them, and what event_head_count_totals() adds up.
--
-- Henry and Chloe are a household with two kids who have no account, Kit and
-- Kim. Sol and Sid are in the group with no household. Lee leads the group,
-- Pat has Manage calendar, and Otto leads another group. Sid hosts for a while.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_head_counts_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  lee uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  who text;
  person uuid;
  home uuid;
  grp uuid;
  grp_2 uuid;
  weekly uuid;
  made uuid;
begin
  org_a := public.provision_organization('Head Counts Org A', 'lee@head-counts.example.test');
  org_b := public.provision_organization('Head Counts Org B', 'owner-b@head-counts.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@head-counts.example.test'), (owner_b, 'owner-b@head-counts.example.test');
  perform set_config('hc.org_a', org_a::text, true);
  perform set_config('hc.lee', lee::text, true);
  perform set_config('hc.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('hc.grp', grp::text, true);

  foreach who in array array['henry', 'chloe', 'sol', 'sid', 'pat', 'otto'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@head-counts.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@head-counts.example.test');
    update public.profiles set family_id = null where id = person;
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person,
              case when who = 'otto' then 'leader' else 'member' end);
    perform set_config('hc.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('hc.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into home;
  perform set_config('hc.home', home::text, true);
  foreach who in array array['kit', 'kim'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = home, relationship = 'child' where id = person;
    perform set_config('hc.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = home, relationship = 'primary' where id = current_setting('hc.henry')::uuid;
  update public.profiles set family_id = home, relationship = 'spouse' where id = current_setting('hc.chloe')::uuid;

  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode,
                             ask_head_counts, allow_others, others_limit, ask_childcare)
    values (org_a, grp, 'Weekly', '2031-11-02 10:00-05', 'weekly', 'never', true, true, 3, true) returning id into weekly;
  perform set_config('hc.weekly', weekly::text, true);
  insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date)
    values (org_a, grp, 'Weekly, moved', '2031-11-14 10:00-05', weekly, '2031-11-16 10:00-05') returning id into made;
  perform set_config('hc.moved', made::text, true);
  insert into public.events (org_id, group_id, title, start_time)
    values (org_a, grp, 'Asks nothing', '2031-11-02 10:00-05') returning id into made;
  perform set_config('hc.plain', made::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('hc.' || _name)::uuid;
$$;

-- One statement as a signed-in person: the rows it wrote, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('hc.' || _who))::text, true);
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

-- One statement as the database owner, past row security.
create function pg_temp.owner_wrote(_sql text) returns text language plpgsql as $$
declare n bigint;
begin
  execute _sql;
  get diagnostics n = row_count;
  return n::text;
exception when others then
  return sqlstate;
end $$;

create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('hc.' || _who))::text, true);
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

-- A save as the app makes it. _counts is others adults, others kids, childcare; a null is left out.
create function pg_temp.save(_who text, _for text[], _status text, _counts int[] default null,
                             _date date default '2031-11-02', _event text default 'weekly')
  returns text language plpgsql as $$
begin
  return pg_temp.wrote(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L',
      pg_temp.id(_event), _date, (select array_agg(pg_temp.id(w)) from unnest(_for) w))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L', _counts[1]), '')
    || coalesce(format(', _others_kids => %L', _counts[2]), '')
    || coalesce(format(', _childcare_kids => %L', _counts[3]), '') || ')');
end $$;

-- "adults/kids/others/childcare" as someone reads them; null when there is no row.
create function pg_temp.totals(_who text, _date date default '2031-11-02', _event text default 'weekly')
  returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select concat_ws(''/'', adults, kids, others, coalesce(childcare_kids::text, ''-'')) from public.event_head_count_totals(%L, %L)',
    pg_temp.id(_event), _date));
$$;

-- Every stored set on a date, as postgres: "household:adults/kids/childcare" or "own:…".
create function pg_temp.sets(_date date default '2031-11-02') returns text language sql stable as $$
  select coalesce(string_agg(case when c.family_id is null then 'own' else 'household' end || ':'
    || concat_ws('/', c.others_adults, c.others_kids, c.childcare_kids), ', ' order by c.family_id nulls last), '')
  from public.event_answer_counts c
  where c.occurrence_date = _date and c.org_id = pg_temp.id('org_a');
$$;

create function pg_temp.readable(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select count(*)::text from public.event_answer_counts');
$$;

-- How many households' counts someone is handed as a host.
create function pg_temp.handed(_who text, _event text default 'weekly', _date date default '2031-11-02')
  returns text language sql as $$
  select pg_temp.read_as(_who, format('select count(*)::text from public.event_attendee_counts(%L, %L)', pg_temp.id(_event), _date));
$$;

-- ── Totals before and after answers ─────────────────────────────────────────
select is(pg_temp.totals('sol'), '0/0/0/-', 'with nobody going a member reads zeros and no childcare number');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', array[1, 0, 1]), '1',
  'one save answers for three people with one other adult and childcare');
select is(pg_temp.sets(), 'household:1/0/1', 'as one set for the household');
select is(pg_temp.totals('sol'), '3/1/1/-', 'any member reads 3 adults, 1 kid and 1 other');
select is(pg_temp.totals('lee'), '3/1/1/1', 'a leader reads the childcare number too');
select is(pg_temp.totals('pat'), '3/1/1/1', 'and so does a member with Manage calendar');
select is(pg_temp.save('chloe', array['chloe'], 'yes', array[1, 2, 1]), '1', 'the spouse changes the others coming');
select is(pg_temp.sets(), 'household:1/2/1', 'on the household''s one set');
select is(pg_temp.totals('henry'), '3/3/3/-', 'and the totals count it once');
select is(pg_temp.save('henry', array['kit'], 'no'), '1', 'the kid changes to Can''t go');
select is(pg_temp.totals('henry'), '3/2/3/-', 'two adults with 1 adult and 2 kids coming read 3 adults, 2 kids, 3 others');
select is(pg_temp.save('sid', array['sid'], 'maybe'), '1', 'someone answers Maybe');
select is(pg_temp.wrote('pat', format('select public.rsvp_set(%L, ''2031-11-02'', ''no'')', pg_temp.id('weekly'))), '1',
  'and someone Can''t go');
select is(pg_temp.totals('henry'), '3/2/3/-', 'neither adds to the totals');
select is(pg_temp.totals('henry', '2031-11-09'), '0/0/0/-', 'and another date counts none of it');

-- ── A person with no household ──────────────────────────────────────────────
select is(pg_temp.save('sol', array['sol'], 'yes', array[0, 1, 1]), '1', 'a person with no household brings a kid');
select is(pg_temp.sets(), 'household:1/2/1, own:0/1/1', 'on a set of their own');
select is(pg_temp.totals('lee'), '4/3/4/2', 'which the totals add');

-- ── Who reads the sets ──────────────────────────────────────────────────────
select is(pg_temp.readable('henry'), '1', 'a member reads their household''s set only');
select is(pg_temp.readable('chloe'), '1', 'and their spouse the same one');
select is(pg_temp.readable('sol'), '1', 'a person with no household reads their own');
select is(pg_temp.readable('sid'), '0', 'someone with no set reads none');
select is(pg_temp.readable('lee'), '0', 'a leader reads no other household''s row');
select is(pg_temp.handed('lee'), '2', 'and is handed every household''s counts');
select is(pg_temp.readable('pat'), '0', 'a member with Manage calendar reads none either');
select is(pg_temp.handed('pat'), '2', 'and is handed the same');
select is(pg_temp.readable('otto'), '0', 'a leader of another group reads none');
select is(pg_temp.readable('owner_b'), '0', 'and another church''s admin reads none');

-- ── The event's own hosts ───────────────────────────────────────────────────
do $$
declare
  made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, ask_head_counts, allow_others, others_limit, ask_childcare)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Someone else''s', '2031-12-07 10:00-05', true, true, 3, true) returning id into made;
  perform set_config('hc.other', made::text, true);
end $$;
select is(pg_temp.save('henry', array['henry', 'kit'], 'yes', array[0, 0, 1], '2031-12-07', 'other'), '1', 'another event has a set too');
select is(pg_temp.totals('sid'), regexp_replace(pg_temp.totals('lee'), '[^/]+$', '-'), 'before hosting, no childcare number');
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('weekly'), pg_temp.id('grp'), pg_temp.id('sid'));
select is(pg_temp.handed('sid'), '2', 'a co-host with no permission is handed every household''s counts on their event');
select is(pg_temp.handed('sid', 'other', '2031-12-07'), '0', 'and none on another');
select is(pg_temp.readable('sid'), '0', 'but reads no household''s row');
select is(pg_temp.totals('sid'), pg_temp.totals('lee'), 'and its childcare number, as a leader does');
select is(pg_temp.totals('sid', '2031-12-07', 'other'), '1/1/0/-', 'but not another event''s');
select is(pg_temp.totals('lee', '2031-12-07', 'other'), '1/1/0/1', 'which a leader reads');
select is(pg_temp.wrote('sid', format('update public.events set others_limit = 4 where id = %L', pg_temp.id('weekly'))), '1',
  'a co-host can change what their event asks');
select is(pg_temp.wrote('lee', format('update public.events set others_limit = 3 where id = %L', pg_temp.id('weekly'))), '1', 'put back');
delete from public.event_hosts where event_id = pg_temp.id('weekly');
select is(pg_temp.handed('sid'), '0', 'no longer a co-host, they are handed none');
update public.events set created_by = pg_temp.id('sid') where id = pg_temp.id('weekly');
select is(pg_temp.handed('sid'), '2', 'the person who made the event is handed every household''s counts on it');
select is(pg_temp.readable('sid'), '0', 'and reads no household''s row');
select is(pg_temp.totals('sid'), pg_temp.totals('lee'), 'and its childcare number');
update public.events set created_by = null where id = pg_temp.id('weekly');
delete from public.events where id = pg_temp.id('other');
select is(pg_temp.totals('otto'), null, 'another group''s leader gets no totals');
select is(pg_temp.totals('owner_b'), null, 'and another church''s admin gets none');

-- ── Nobody writes a set directly ────────────────────────────────────────────
select is(pg_temp.wrote('sid', format(
    'insert into public.event_answer_counts (event_id, occurrence_date, profile_id, others_adults) values (%L, ''2031-11-02'', %L, 1)',
    pg_temp.id('weekly'), pg_temp.id('sid'))), '42501', 'a member''s direct insert is refused');
select is(pg_temp.wrote('henry', 'update public.event_answer_counts set others_adults = 0'), '42501',
  'and a direct update of their own set');
select is(pg_temp.wrote('lee', 'delete from public.event_answer_counts'), '42501', 'and a leader''s direct delete');
select is(pg_temp.save('sid', array['sid'], 'maybe', array[1, 0, 0]), '22023', 'only a Going answer takes counts');
select is(pg_temp.save('sid', array['henry'], 'yes', array[0, 0, 0]), '42501', 'and only from the household it is for');
select is(pg_temp.sets(), 'household:1/2/1, own:0/1/1', 'no refusal changed a set');

-- ── The limit ───────────────────────────────────────────────────────────────
update public.events set others_limit = 2 where id = pg_temp.id('weekly');
select is(pg_temp.save('sol', array['sol'], 'yes', array[2, 1, 0]), 'HC001', 'three others on a limit of 2 are refused');
select is(pg_temp.save('sid', array['sid'], 'yes', array[3, 0, 0]), 'HC001', 'and on a first save');
select is((select status from public.rsvps where event_id = pg_temp.id('weekly') and user_id = pg_temp.id('sid')), 'maybe',
  'which leaves their answer as it was');
select is(pg_temp.owner_wrote(format('update public.event_answer_counts set others_adults = 2 where profile_id = %L', pg_temp.id('sol'))),
  'HC001', 'a direct update past row security is refused too');
select is(pg_temp.owner_wrote(format(
    'insert into public.event_answer_counts (org_id, event_id, occurrence_date, profile_id, others_adults) values (%L, %L, ''2031-11-02'', %L, 3)',
    pg_temp.id('org_a'), pg_temp.id('weekly'), pg_temp.id('pat'))), '22023', 'and an insert for someone who is not going');
select is(pg_temp.save('henry', array['henry'], 'yes', array[1, 2, 1]), '1', 'a set saved above a limit lowered since saves unchanged');
select is(pg_temp.save('henry', array['henry'], 'yes', array[2, 2, 1]), 'HC001', 'but cannot rise');
select is(pg_temp.save('henry', array['henry'], 'yes', array[1, 1, 1]), '1', 'and can go down');
select is(pg_temp.sets(), 'household:1/1/1, own:0/1/1', 'to what was saved');

-- ── Childcare ───────────────────────────────────────────────────────────────
select is(pg_temp.save('henry', array['kit'], 'yes', array[0, 0, 2]), 'HC002', 'childcare for 2 with one kid coming is refused');
select is((select status from public.rsvps where event_id = pg_temp.id('weekly') and user_id = pg_temp.id('kit')), 'no',
  'and the kid''s answer is not saved either');
select is(pg_temp.save('henry', array['kit', 'kim'], 'yes', array[0, 0, 2]), '1', 'with two kids going it saves');
select is(pg_temp.save('chloe', array['kim'], 'no'), '1', 'one kid changes to Can''t go');
select is(pg_temp.sets(), 'household:0/0/1, own:0/1/1', 'and childcare drops to 1');
select is(pg_temp.save('henry', array['kim'], 'yes', array[null, null, 2]::int[]), '1', 'a count left out');
select is(pg_temp.sets(), 'household:0/0/2, own:0/1/1', 'keeps its value');
select is(pg_temp.save('henry', array['kim'], 'no'), '1', 'with one kid going again');
select is(pg_temp.save('henry', array['henry'], 'yes', array[0, 2, 3]), '1', 'childcare can cover the other kids');
select is(pg_temp.save('henry', array['henry'], 'yes', array[0, 0, 2]), 'HC002',
  'lowering both numbers still refuses childcare above the kids left');
select is(pg_temp.save('henry', array['henry'], 'yes', array[0, 0, null]::int[]), '1', 'childcare left out');
select is(pg_temp.sets(), 'household:0/0/1, own:0/1/1', 'is lowered to the kids coming');
select is(pg_temp.save('henry', array['kim'], 'yes'), '1', 'and both kids go again');

-- ── Settings turned off ─────────────────────────────────────────────────────
select is(pg_temp.save('henry', array['henry'], 'yes', array[1, 1, 2]), '1', 'a set with others and childcare');
update public.events set ask_childcare = false where id = pg_temp.id('weekly');
select is(pg_temp.totals('lee'), '4/4/3/-', 'with childcare off a leader reads no childcare number');
select is(pg_temp.save('sol', array['sol'], 'yes', array[null, null, 1]::int[]), '1', 'an unchanged childcare count still saves');
select is(pg_temp.save('henry', array['henry'], 'yes', array[null, null, 3]::int[]), '22023', 'a rise is refused');
update public.events set ask_childcare = true, allow_others = false where id = pg_temp.id('weekly');
select is(pg_temp.totals('lee'), '3/2/0/2', 'with others off no total counts them, and childcare counts only kids the totals show');
select is(pg_temp.save('sol', array['sol'], 'yes', array[1, 1, null]::int[]), '22023', 'and others cannot rise');
select is(pg_temp.save('henry', array['kim'], 'no'), '1', 'a kid''s Can''t go still saves');
select is(pg_temp.sets(), 'household:1/1/2, own:0/1/1', 'and leaves the stored counts');
select is(pg_temp.totals('lee'), '3/1/0/1', 'which the total still caps at the kids it shows');
update public.events set ask_head_counts = false where id = pg_temp.id('weekly');
select is(pg_temp.totals('lee'), null, 'with head counts off there are no totals');
update public.events set ask_head_counts = true, allow_others = true where id = pg_temp.id('weekly');
select is(pg_temp.totals('lee'), '4/3/3/3', 'turned on again, everything stored counts again');
select is(pg_temp.totals('lee', '2031-11-02', 'plain'), null, 'an event that asks for nothing has no totals');
select is(pg_temp.save('sol', array['sol'], 'yes', array[1, 0, 0], '2031-11-02', 'plain'), '22023', 'and takes no counts');
select is(pg_temp.save('sol', array['sol'], 'yes', null, '2031-11-02', 'plain'), '1', 'but takes the answer');

-- ── When the counts go ──────────────────────────────────────────────────────
select is(pg_temp.save('henry', array['kit', 'chloe'], 'maybe'), '1', 'all but one of the household leave Going');
select is(pg_temp.sets(), 'household:1/1/1, own:0/1/1', 'their counts stay, childcare lowered to the kid still coming');
select is(pg_temp.wrote('henry', format('select public.rsvp_set(%L, ''2031-11-02'', ''yes'')', pg_temp.id('weekly'))), '1',
  'the answer released app versions save');
select is(pg_temp.sets(), 'household:1/1/1, own:0/1/1', 'leaves the counts alone');
select is(pg_temp.wrote('henry', format('select public.rsvp_set(%L, ''2031-11-02'', ''no'')', pg_temp.id('weekly'))), '1',
  'and the last one Can''t go');
select is(pg_temp.sets(), 'own:0/1/1', 'clears them');
select is(pg_temp.totals('lee'), '1/1/1/1', 'and the totals drop');
select is(pg_temp.wrote('sol', format('update public.rsvps set status = ''maybe'' where user_id = %L and event_id = %L',
    pg_temp.id('sol'), pg_temp.id('weekly'))), '1', 'a direct write of one''s own answer');
select is(pg_temp.sets(), '', 'clears a set of their own');
select is(pg_temp.save('sol', array['sol'], 'yes', array[1, 0, 0]), '1', 'saved again');
select is(pg_temp.save('sol', array['sol'], null), '1', 'and the answer cleared');
select is(pg_temp.sets(), '', 'takes the counts with it');

-- ── A date edited on its own ────────────────────────────────────────────────
select is(pg_temp.save('henry', array['henry'], 'yes', array[1, 0, 0], '2031-11-16'), '1',
  'counts for a moved date are saved on the series and the series day');
select is(pg_temp.totals('sol', '2031-11-16'), '2/0/1/-', 'where its totals read them');
select is(pg_temp.totals('lee', '2031-11-16', 'moved'), null, 'the moved row itself has no totals');
select is(pg_temp.save('henry', array['henry'], 'yes', array[1, 0, 0], '2031-11-16', 'moved'), '22023', 'and takes no counts');
select is(pg_temp.owner_wrote(format(
    'insert into public.event_answer_counts (org_id, event_id, occurrence_date, family_id) values (%L, %L, ''2031-11-16'', %L)',
    pg_temp.id('org_a'), pg_temp.id('moved'), pg_temp.id('home'))), '22023', 'even written directly');

-- ── Households changing under a set ─────────────────────────────────────────
select is(pg_temp.save('sol', array['sol'], 'yes', array[0, 1, 1]), '1', 'a person with no household is going with a kid');
update public.profiles set family_id = pg_temp.id('home') where id = pg_temp.id('sol');
select is(pg_temp.sets(), 'household:0/1/1', 'joining a household hands it their set');
update public.profiles set family_id = null where id = pg_temp.id('sol');
select is(pg_temp.sets(), '', 'and leaving takes it away when nobody else there is going');
select is(pg_temp.save('sol', array['sol'], 'yes', array[2, 0, 0]), '1', 'going on their own again');
select is(pg_temp.save('henry', array['henry', 'kit', 'kim'], 'yes', array[1, 0, 2]), '1', 'as the household is');
update public.profiles set family_id = pg_temp.id('home') where id = pg_temp.id('sol');
select is(pg_temp.sets(), 'household:1/0/2', 'a household with a set keeps its own');
select is(pg_temp.totals('lee'), '3/2/1/2', 'and it counts once');
update public.profiles set relationship = 'other' where id = pg_temp.id('kim');
select is(pg_temp.sets(), 'household:1/0/1', 'a kid who becomes an adult lowers childcare');
select is(pg_temp.totals('lee'), '4/1/1/1', 'and counts as an adult');
delete from auth.users where id = pg_temp.id('kit');
select is(pg_temp.sets(), 'household:1/0/0', 'deleting the last kid lowers it again');
select is(pg_temp.owner_wrote(format('delete from public.family_units where id = %L', pg_temp.id('home'))), '1',
  'a household can be deleted');
select is(pg_temp.sets(), '', 'and its counts go with it');
select is(pg_temp.save('sid', array['sid'], 'yes', array[1, 0, 0]), '1', 'a last set');
select is(pg_temp.owner_wrote(format('delete from public.events where id = %L', pg_temp.id('weekly'))), '1', 'an event can be deleted');
select is((select count(*)::int from public.event_answer_counts where org_id = pg_temp.id('org_a')), 0, 'and every set on it goes');

-- ── Who can run what ────────────────────────────────────────────────────────
select is((select count(*)::int from pg_proc where proname = 'rsvp_set_for' and pronamespace = 'public'::regnamespace), 1,
  'there is one rsvp_set_for() for the API to choose');
select ok(not has_function_privilege('anon', 'public.event_head_count_totals(uuid, date)', 'execute'), 'anon cannot read totals');
select is((select string_agg(p.proname, ',') from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('event_going_people', 'event_answer_counts_lock', 'event_answer_counts_settle',
                        'event_answer_counts_check', 'rsvps_settle_counts', 'profiles_settle_counts')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  null, 'and nobody signed in or out can run the internal steps');
select ok(not has_table_privilege('anon', 'public.event_answer_counts', 'select'), 'anon cannot read the sets');

select * from finish();
rollback;
