-- An event that moves to another day: everything kept for a date goes with it,
-- whoever writes the row. For one date, and for daily, weekly and monthly
-- events; across a clock change; past the last date; there and back. A date
-- edited, cancelled or deleted on its own stays, and never mixes with a date
-- that moves onto its day.
--
-- The people are those of event_cancel_restore_suite.sql. day(n) is n days
-- after a day ten days from now, in the church's zone.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_dates_move_suite.sql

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
  house uuid;
  reyes uuid;
  grp uuid;
  grp_2 uuid;
begin
  org_a := public.provision_organization('Move Org A', 'lee@move.example.test');
  org_b := public.provision_organization('Move Org B', 'owner-b@move.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@move.example.test'), (owner_b, 'owner-b@move.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('mv.org_a', org_a::text, true);
  perform set_config('mv.org_b', org_b::text, true);
  perform set_config('mv.lee', lee::text, true);
  perform set_config('mv.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('mv.grp', grp::text, true);
  perform set_config('mv.grp_2', grp_2::text, true);

  foreach who in array array['henry', 'chloe', 'dana', 'ramon', 'sol', 'sid', 'pat', 'maker', 'cohost', 'otto',
                             'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@move.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@move.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('mv.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('mv.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  perform set_config('mv.house', house::text, true);
  perform set_config('mv.reyes', reyes::text, true);
  foreach who in array array['kit', 'kim', 'sam'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else house end, relationship = 'child' where id = person;
    perform set_config('mv.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('mv.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('mv.chloe')::uuid;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('mv.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('mv.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('mv.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('mv.' || _who))::text, true);
  perform set_config('request.headers', '{"x-two42-cancelled-events": "1"}', true);
  begin
    if _read then
      execute _sql into out;
    else
      execute _sql;
      get diagnostics n = row_count;
      out := n::text;
    end if;
  exception when others then
    get stacked diagnostics said = pg_exception_detail;
    out := sqlstate || case when sqlstate = 'SP001' then ':' || said else '' end;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;


create function pg_temp.wrote(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, false); $$;
create function pg_temp.read_as(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, true); $$;
create function pg_temp.day(_n int) returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date + 10 + _n;
$$;
create function pg_temp.at(_n int, _time time default '10:00') returns timestamptz language sql stable as $$
  select (pg_temp.day(_n) + _time) at time zone 'America/New_York';
$$;

-- From day(_from); _dates null repeats without an end, and _every null doesn't repeat.
create function pg_temp.event(_name text, _every text default 'daily', _dates int default 10, _limit int default null, _from int default 0)
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, location, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count,
                             spot_limit, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, 'Hall', pg_temp.at(_from), pg_temp.at(_from) + interval '1 hour', _every,
            case when _every is null then null when _dates is null then 'never' else 'count' end,
            case when _every is not null then _dates end, _limit, true, true, 5, true, true, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('mv.' || _name, made::text, true);
end $$;

-- As an installed app writes it: a plain update by the host.
create function pg_temp.moves(_event text, _by interval, _who text default 'lee') returns text language sql as $$
  select pg_temp.wrote(_who, format(
    'update public.events set start_time = ((start_time at time zone ''America/New_York'') + %1$L::interval) at time zone ''America/New_York'',
       end_time = ((end_time at time zone ''America/New_York'') + %1$L::interval) at time zone ''America/New_York'' where id = %2$L', _by, pg_temp.id(_event)));
$$;
create function pg_temp.answer(_who text, _status text, _event text, _day date) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), _day, _status));
$$;
create function pg_temp.answer(_who text, _status text, _event text, _n int) returns text language sql as $$
  select pg_temp.answer(_who, _status, _event, pg_temp.day(_n));
$$;
create function pg_temp.every(_who text, _status text, _event text) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L%s)',
    pg_temp.id(_event), array[pg_temp.id(_who)], case when _status is null then '' else format(', _status => %L', _status) end));
$$;
create function pg_temp.edits(_event text, _n int, _title text, _shows int default null) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, location, start_time, end_time, series_id, series_occurrence_date)
    values (%L, %L, %L, ''Barn'', %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), _title,
    pg_temp.at(coalesce(_shows, _n), '12:00'), pg_temp.at(coalesce(_shows, _n), '13:00'), pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.deletes(_event text, _n int) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled)
    values (%L, %L, ''gone'', %L, %L, %L, true)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(_n), pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.cancels(_event text, _day date) returns text language sql as $$
  select pg_temp.wrote('lee', format('select public.event_cancel(%L, %L)', pg_temp.id(_event), _day));
$$;
create function pg_temp.restores(_event text, _day date) returns text language sql as $$
  select pg_temp.wrote('lee', format('select public.event_restore(%L, %L)', pg_temp.id(_event), _day));
$$;
-- The key of the date that stayed on day(_n) when its event moved.
create function pg_temp.stayed(_event text, _n int) returns date language sql stable as $$
  select (d.series_occurrence_date at time zone 'America/New_York')::date from public.events d
  where d.series_id = pg_temp.id(_event) and d.series_home_date = pg_temp.day(_n);
$$;

-- Who answered under one key: "henry sid* | 1 sol; maybe: pat; no: dana". * is from every date.
create function pg_temp.who(_event text, _day date) returns text language sql stable as $$
  with rows as (
    select r.status, r.waiting_order, p.first_name || case when r.from_series then '*' else '' end as name
    from public.rsvps r join public.profiles p on p.id = r.user_id
    where r.event_id = pg_temp.id(_event) and r.occurrence_date = _day
  )
  select concat_ws(' | ',
      coalesce((select string_agg(name, ' ' order by name) from rows where status = 'yes' and waiting_order is null), ''),
      (select string_agg(w.place || ' ' || w.names, ' | ' order by w.place) from (
        select dense_rank() over (order by waiting_order) as place, string_agg(name, '+' order by name) as names
        from rows where waiting_order is not null group by waiting_order) w))
    || coalesce((select '; maybe: ' || string_agg(name, ' ' order by name) from rows where status = 'maybe'), '')
    || coalesce((select '; no: ' || string_agg(name, ' ' order by name) from rows where status = 'no'), '');
$$;
-- What shows on day(_n), each date with its own answers: "Edited: sol / daily: sid*". A cancelled one has "x " first.
create function pg_temp.shows(_event text, _n int) returns text language sql stable as $$
  select coalesce(string_agg(trim(trailing ' ' from case d.state when 'on' then '' else 'x ' end || coalesce(x.title, e.title) || ': ' || pg_temp.who(_event, d.occurrence_date)),
    ' / ' order by d.exception_id is null, d.starts_at, x.title), '')
  from public.events e
  cross join lateral public.event_coming_dates(e.id, now(), now() + interval '100 days') d
  left join public.events x on x.id = d.exception_id
  where e.id = pg_temp.id(_event) and (d.starts_at at time zone 'America/New_York')::date = pg_temp.day(_n);
$$;
create function pg_temp.week(_event text, _from int, _to int) returns text language sql stable as $$
  select string_agg(n || ' ' || pg_temp.shows(_event, n), ', ' order by n) from generate_series(_from, _to) n;
$$;
-- Everything said under the event, by day counted from day(_by), so two moments compare.
create function pg_temp.all_of(_event text, _by int default 0) returns text language sql stable as $$
  select concat_ws(E'\n',
    (select string_agg(concat_ws(' ', r.occurrence_date - pg_temp.day(_by), p.first_name, r.status, r.waiting_order, r.from_series, r.created_at, r.id), ', ' order by r.occurrence_date, r.id)
     from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', c.occurrence_date - pg_temp.day(_by), c.others_adults, c.others_kids, c.childcare_kids, c.series_childcare, c.id), ', ' order by c.occurrence_date, c.id)
     from public.event_answer_counts c where c.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', n.occurrence_date - pg_temp.day(_by), n.note, n.from_series, n.id), ', ' order by n.occurrence_date, n.id)
     from public.event_answer_notes n where n.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', a.occurrence_date - pg_temp.day(_by), a.answer, a.from_series, a.id), ', ' order by a.occurrence_date, a.id)
     from public.event_short_answers a where a.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', a.occurrence_date - pg_temp.day(_by), a.choice_id, a.id), ', ' order by a.occurrence_date, a.id)
     from public.event_choice_answers a where a.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', f.occurrence_date - pg_temp.day(_by), f.food_needs, f.id), ', ' order by f.occurrence_date, f.id)
     from public.event_answer_food_needs f where f.event_id = pg_temp.id(_event)),
    (select string_agg(concat_ws(' ', c.people, o.occurrence_date - pg_temp.day(_by), c.choice_id), ', ' order by o.occurrence_date, c.choice_id)
     from public.event_others_choices c join public.event_answer_counts o on o.id = c.counts_id where o.event_id = pg_temp.id(_event)));
$$;
create function pg_temp.totals(_event text, _n int) returns text language sql as $$
  select pg_temp.read_as('lee', format('select concat_ws(''/'', adults, kids, others, childcare_kids) from public.event_head_count_totals(%L, %L)', pg_temp.id(_event), pg_temp.day(_n)));
$$;
create function pg_temp.told() returns text language sql stable as $$
  select (select count(*) from public.event_spot_notices) || ' ' || (select count(*) from public.event_answer_tells);
$$;

-- ── An event with one date ──────────────────────────────────────────────────
select pg_temp.event('hike', null, null, 4);
insert into public.event_questions (id, org_id, event_id, kind, prompt, position)
  values ('00000000-0000-4000-8000-000000000a01', pg_temp.id('org_a'), pg_temp.id('hike'), 'choice', 'Which car?', 1),
         ('00000000-0000-4000-8000-000000000a02', pg_temp.id('org_a'), pg_temp.id('hike'), 'short_answer', 'Bringing?', 2);
insert into public.event_question_choices (id, org_id, question_id, label, position)
  values ('00000000-0000-4000-8000-000000000b01', pg_temp.id('org_a'), '00000000-0000-4000-8000-000000000a01', 'Van', 1),
         ('00000000-0000-4000-8000-000000000b02', pg_temp.id('org_a'), '00000000-0000-4000-8000-000000000a01', 'Own', 2);
select is(pg_temp.wrote('henry', format($q$select public.rsvp_answer_set(_event_id => %L, _occurrence_date => %L, _profile_ids => %L, _status => 'yes',
  _note => 'Running late', _short_answers => '[{"question_id": "00000000-0000-4000-8000-000000000a02", "answer": "Rope"}]',
  _people => '[{"profile_id": "%s", "food_needs": "No nuts", "choices": [{"question_id": "00000000-0000-4000-8000-000000000a01", "choice_id": "00000000-0000-4000-8000-000000000b01"}]}]',
  _others_adults => 1::smallint, _others_kids => 0::smallint, _childcare_kids => 1::smallint,
  _others_choices => '[{"question_id": "00000000-0000-4000-8000-000000000a01", "choice_id": "00000000-0000-4000-8000-000000000b02", "people": 1}]')$q$,
  pg_temp.id('hike'), pg_temp.day(0), array[pg_temp.id('henry'), pg_temp.id('kit')], pg_temp.id('henry'))), '1', 'Henry and Kit are Going, with everything an answer holds');
select pg_temp.answer('sol', 'yes', 'hike', 0), pg_temp.answer('n1', 'yes', 'hike', 0), pg_temp.answer('sid', 'maybe', 'hike', 0), pg_temp.answer('pat', 'no', 'hike', 0), pg_temp.answer('n2', 'yes', 'hike', 0);
-- One left the group and one is pending: their answers move too.
delete from public.group_members where profile_id = pg_temp.id('n1') and group_id = pg_temp.id('grp');
update public.profiles set role = 'pending' where id = pg_temp.id('sid');
select is(pg_temp.who('hike', pg_temp.day(0)), 'henry kit sol | 1 n1 | 2 n2; maybe: sid; no: pat', 'four spots are taken and two people wait');
select set_config('mv.before', pg_temp.all_of('hike'), true), set_config('mv.told', pg_temp.told(), true);
select isnt(current_setting('mv.before'), '', 'there is something to move');
select is(cardinality(string_to_array(current_setting('mv.before'), E'\n')), 7, 'in every table');
select is(pg_temp.totals('hike', 0), '3/1/1/1', 'and the counts of who is Going');

select is(pg_temp.moves('hike', '1 day', 'cohost'), '1', 'a co-host moves it a day');
select is(pg_temp.all_of('hike', 1), current_setting('mv.before'), 'everything moves with it, as it was');
select is(pg_temp.totals('hike', 1), '3/1/1/1', 'and the counts are the same');
select is(pg_temp.told(), current_setting('mv.told'), 'no host is told of answers and nobody of a spot');
select is(pg_temp.moves('hike', '3 hours'), '1', 'a new time on the same day');
select is(pg_temp.all_of('hike', 1), current_setting('mv.before'), 'moves nothing');
select is(pg_temp.answer('sol', 'no', 'hike', 1), '1', 'someone gives up a spot after the move');
select is(pg_temp.who('hike', pg_temp.day(1)), 'henry kit n2 | 1 n1; maybe: sid; no: pat sol', 'and the next who can moves in');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('n1'));
update public.profiles set role = 'member' where id = pg_temp.id('sid');

select pg_temp.event('back', null);
select pg_temp.answer('sol', 'yes', 'back', 0);
select is(pg_temp.wrote('lee', format('update public.events set start_time = %L, end_time = null, title = ''Earlier'' where id = %L', pg_temp.at(-3), pg_temp.id('back'))), '1', 'a move to an earlier day, in one save with other changes');
select is(pg_temp.who('back', pg_temp.day(-3)), 'sol', 'takes the answers along');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('back'), pg_temp.id('sol'), 'no', pg_temp.day(5)), (pg_temp.id('org_a'), pg_temp.id('back'), pg_temp.id('sid'), 'yes', pg_temp.day(5));
select is(pg_temp.moves('back', '8 days'), '1', 'onto a day that holds answers from a move before answers moved');
select is(pg_temp.who('back', pg_temp.day(5)), 'sol', 'only its own answers show there');
select is((select count(*) from public.rsvps where event_id = pg_temp.id('back')), 3::bigint, 'and the others are kept');

-- ── Repeating events ────────────────────────────────────────────────────────
select pg_temp.event('daily'), pg_temp.event('weekly', 'weekly', 6), pg_temp.event('old', 'weekly', null, null, -28);
select pg_temp.answer(w.who, 'yes', 'daily', w.n) from (values ('sol', 0), ('sid', 1), ('pat', 1), ('dana', 2), ('n1', 9)) w (who, n);
select pg_temp.answer('sid', 'maybe', 'weekly', 0), pg_temp.answer('sol', 'yes', 'weekly', 7), pg_temp.answer('dana', 'no', 'weekly', 35);
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('old'), pg_temp.id('sol'), 'yes', pg_temp.day(-28)), (pg_temp.id('org_a'), pg_temp.id('old'), pg_temp.id('sid'), 'yes', pg_temp.day(-14)), (pg_temp.id('org_a'), pg_temp.id('old'), pg_temp.id('pat'), 'yes', pg_temp.day(7));
select set_config('mv.daily_was', pg_temp.all_of('daily'), true), set_config('mv.weekly_was', pg_temp.all_of('weekly'), true), set_config('mv.old_was', pg_temp.all_of('old'), true);
select is(pg_temp.moves('daily', '1 day') || pg_temp.moves('weekly', '2 days') || pg_temp.moves('old', '-3 days'), '111', 'a daily event moves a day, weekly ones two days on and three back');
select is(pg_temp.all_of('daily', 1), current_setting('mv.daily_was'), 'each date''s answers move a day, none lost or mixed');
select is(pg_temp.all_of('weekly', 2), current_setting('mv.weekly_was'), 'each week''s answers are on the day it moved to');
select is(pg_temp.all_of('old', -3), current_setting('mv.old_was'), 'dates that have ended too');
select is(pg_temp.moves('daily', '-4 days'), '1', 'back over days that hold its own answers');
select is(pg_temp.all_of('daily', -3), current_setting('mv.daily_was'), 'still none lost or mixed');
select is(pg_temp.moves('weekly', '7 days'), '1', 'a weekly event moves a whole week');
select is(pg_temp.all_of('weekly', 9), current_setting('mv.weekly_was'), 'the first date''s answers are on the first date');

-- Monthly from the 31st, whose short months share a day, and across the clock change of 2 November 2031.
create function pg_temp.dated(_event text, _from timestamptz, _every text, _step int default 1) returns void language plpgsql as $$
begin
  perform pg_temp.event(_event, _every, 12);
  update public.events set start_time = _from, end_time = _from + interval '1 hour', recurrence_interval = _step where id = pg_temp.id(_event);
end $$;
-- Volatile, so it sees a move made earlier in the same statement.
create function pg_temp.on_days(_event text) returns text language sql volatile as $$
  select string_agg(to_char(r.occurrence_date, 'MM-DD') || ' ' || p.first_name, ', ' order by r.occurrence_date, p.first_name)
  from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = pg_temp.id(_event);
$$;
select pg_temp.dated('monthly', '2032-01-31 10:00-05', 'monthly'), pg_temp.dated('clocks', '2031-10-25 23:30-04', 'weekly'), pg_temp.dated('fortnight', '2031-10-20 10:00-04', 'weekly', 2), pg_temp.dated('yearly', '2032-02-29 10:00-05', 'yearly');
select pg_temp.answer('sol', 'yes', 'monthly', '2032-01-31'::date), pg_temp.answer('sid', 'yes', 'monthly', '2032-02-29'::date), pg_temp.answer('pat', 'yes', 'monthly', '2032-04-30'::date);
select is(pg_temp.moves('monthly', '-1 day') || pg_temp.on_days('monthly'), '101-30 sol, 02-29 sid, 04-30 pat', 'a monthly event from the 31st moves to the 30th: short months keep their last day');
select is(pg_temp.moves('monthly', '-15 days') || pg_temp.on_days('monthly'), '101-15 sol, 02-15 sid, 04-15 pat', 'then to the 15th');
select is(pg_temp.moves('monthly', '20 days') || pg_temp.on_days('monthly'), '102-04 sol, 03-04 sid, 05-04 pat', 'and into the next month');
select pg_temp.answer('sol', 'yes', 'clocks', '2031-10-25'::date), pg_temp.answer('sid', 'yes', 'clocks', '2031-11-01'::date), pg_temp.answer('pat', 'yes', 'clocks', '2031-11-08'::date);
select is(pg_temp.moves('clocks', '1 day') || pg_temp.on_days('clocks'), '110-26 sol, 11-02 sid, 11-09 pat', 'late in the evening on both sides of a clock change');
select is((select string_agg(to_char(f.starts_at at time zone 'America/New_York', 'HH24:MI'), ' ' order by d) from unnest(array['2031-10-26', '2031-11-02', '2031-11-09']::date[]) d cross join lateral public.event_date_facts(pg_temp.id('clocks'), d) f where f.is_held), '23:30 23:30 23:30', 'and each is a date of the event at its time');
select pg_temp.answer('sol', 'yes', 'fortnight', '2031-11-03'::date), pg_temp.answer('sid', 'yes', 'fortnight', '2031-11-17'::date);
select is(pg_temp.moves('fortnight', '7 days') || pg_temp.on_days('fortnight'), '111-10 sol, 11-24 sid', 'every other week moves to the weeks between');
select is(pg_temp.moves('fortnight', '2 hours') || pg_temp.on_days('fortnight'), '111-10 sol, 11-24 sid', 'a new time for every date leaves each answer on its date');
select is((select recurrence_interval from public.events where id = pg_temp.id('fortnight')), 2, 'and the event at every 2 weeks');
select is((select string_agg(to_char(d, 'MM-DD'), ' ' order by d) from generate_series('2031-10-27'::timestamp, '2031-12-08', '1 day') d where public.event_falls_on(pg_temp.id('fortnight'), d::date)),
  '10-27 11-10 11-24 12-08', 'on every other week from its new first date');
select is((select string_agg(to_char(f.starts_at at time zone 'America/New_York', 'HH24:MI'), ' ' order by d) from unnest(array['2031-10-27', '2031-11-10']::date[]) d cross join lateral public.event_date_facts(pg_temp.id('fortnight'), d) f where f.is_held),
  '12:00 12:00', 'at the new time on both sides of the clock change');
select pg_temp.answer('sol', 'yes', 'yearly', '2033-02-28'::date);
select is(pg_temp.moves('yearly', '1 day') || pg_temp.on_days('yearly'), '103-01 sol', 'a yearly event');

-- ── Past the last date ──────────────────────────────────────────────────────
select pg_temp.event('ends', 'daily', null, 1);
update public.events set recurrence_end_mode = 'until', recurrence_until = pg_temp.at(4) where id = pg_temp.id('ends');
select pg_temp.every('sid', 'yes', 'ends');
select pg_temp.answer('sol', 'yes', 'ends', 4), pg_temp.answer('pat', 'yes', 'ends', 3);
select set_config('mv.before', pg_temp.week('ends', 0, 5), true);
select is(current_setting('mv.before'), '0 ends: sid*, 1 ends: sid*, 2 ends: sid*, 3 ends: sid* | 1 pat, 4 ends: sid* | 1 sol, 5 ', 'the event ends on day 4');
select is(pg_temp.moves('ends', '1 day'), '1', 'it moves a day, and its end stays');
select is(pg_temp.week('ends', 0, 5), '0 , 1 ends: sid*, 2 ends: sid*, 3 ends: sid*, 4 ends: sid* | 1 pat, 5 ', 'the last date no longer shows');
select is(pg_temp.who('ends', pg_temp.day(5)), 'sid* | 1 sol', 'but its answers are kept');
select is(pg_temp.wrote('lee', format('update public.events set end_time = end_time + interval ''1 hour'' where id = %L', pg_temp.id('ends'))) || pg_temp.edits('ends', 1, 'Edited'), '11', 'also when the host changes something else');
select is(pg_temp.who('ends', pg_temp.day(5)), 'sid* | 1 sol', 'they stay');
delete from public.events where series_id = pg_temp.id('ends');
select is(pg_temp.moves('ends', '-1 day'), '1', 'it moves back');
select is(pg_temp.week('ends', 0, 5), current_setting('mv.before'), 'and every date is as it was');
select pg_temp.moves('ends', '1 day');
select is(pg_temp.every('sid', null, 'ends'), '0', 'someone clears their answer for every date meanwhile');
select pg_temp.moves('ends', '-1 day');
select is(pg_temp.week('ends', 3, 4), '3 ends: pat, 4 ends: sol', 'their old answer does not come back, and who waited has the spot');

-- ── A date edited on its own, with another moving onto its day ──────────────
-- Day 0 to 9; day 3 is changed on its own. Then every date moves by one day.
create function pg_temp.trio(_event text) returns void language plpgsql as $$
begin
  perform pg_temp.event(_event);
  perform pg_temp.every('pat', 'yes', _event);
  perform pg_temp.answer('sid', 'yes', _event, 2), pg_temp.answer('sol', 'yes', _event, 3), pg_temp.answer('dana', 'maybe', _event, 4);
end $$;
select pg_temp.trio('edit'), pg_temp.trio('cancel'), pg_temp.trio('delete');
select is(pg_temp.edits('edit', 3, 'Edited') || pg_temp.cancels('cancel', pg_temp.day(3)) || pg_temp.deletes('delete', 3), '111', 'day 3 is edited, cancelled or deleted on its own');
select set_config('mv.edit_was', pg_temp.week('edit', 0, 10), true), set_config('mv.cancel_was', pg_temp.week('cancel', 0, 10), true), set_config('mv.delete_was', pg_temp.week('delete', 0, 10), true);
select set_config('mv.edit_all', pg_temp.all_of('edit'), true);
select is(pg_temp.moves('edit', '1 day') || pg_temp.moves('cancel', '1 day') || pg_temp.moves('delete', '1 day'), '111', 'every date moves by a day');
select is(pg_temp.week('edit', 2, 5), '2 edit: pat*, 3 Edited: pat* sol / edit: pat* sid, 4 edit: pat*, 5 edit: pat*; maybe: dana', 'day 3 shows both dates, each with its own answers, and day 4 an added one with only every-date answers');
select is(pg_temp.week('cancel', 2, 5), '2 cancel: pat*, 3 x cancel: pat* sol / cancel: pat* sid, 4 cancel: pat*, 5 cancel: pat*; maybe: dana', 'the cancelled one still shows cancelled beside the moved one');
select is(pg_temp.week('delete', 2, 5), '2 delete: pat*, 3 delete: pat* sid, 4 delete: pat*, 5 delete: pat*; maybe: dana', 'the deleted one and its answers never show');
select is((select concat_ws(' ', d.title, d.location, d.start_time = pg_temp.at(3, '12:00'), (d.series_occurrence_date at time zone 'America/New_York')::date = (pg_temp.day(3) + interval '28 years')::date, d.series_slot) from public.events d where d.series_id = pg_temp.id('edit')),
  'Edited Barn t t 3', 'the edited one is as it was, under a key with the same month, day and weekday');

-- What is done to one of the two leaves the other alone.
savepoint two;
select is(pg_temp.answer('chloe', 'yes', 'edit', 3) || pg_temp.answer('henry', 'yes', 'edit', pg_temp.stayed('edit', 3)), '11', 'each takes new answers');
select is(pg_temp.shows('edit', 3), 'Edited: henry pat* sol / edit: chloe pat* sid', 'of its own');
select is(pg_temp.edits('edit', 3, 'Moved, then edited'), '1', 'the moved one is edited on its own');
select is(pg_temp.shows('edit', 3), 'Edited: henry pat* sol / Moved, then edited: chloe pat* sid', 'beside the other');
select is(pg_temp.moves('edit', '-1 day'), '1', 'and every date moves back');
select is(pg_temp.week('edit', 2, 4), '2 edit: pat*, 3 Edited: henry pat* sol / Moved, then edited: chloe pat* sid, 4 edit: pat*; maybe: dana', 'the first is in its place again, the second stays where it was edited');
select is(pg_temp.moves('edit', '1 day'), '1', 'there again');
select is(pg_temp.week('edit', 2, 4), '2 edit: pat*, 3 Edited: henry pat* sol / Moved, then edited: chloe pat* sid, 4 edit: pat*', 'and each is still its own');
rollback to savepoint two;
select is(pg_temp.cancels('edit', pg_temp.day(3)), '1', 'the moved one is cancelled');
select is(pg_temp.shows('edit', 3), 'x edit: pat* sid / Edited: pat* sol', 'and the edited one is on');
select is(pg_temp.answer('henry', 'yes', 'edit', 3) || pg_temp.answer('henry', 'yes', 'edit', pg_temp.stayed('edit', 3)), 'EC0011', 'only the cancelled one takes no answers');
select is(pg_temp.restores('edit', pg_temp.day(3)), '1', 'it is restored');
select is(pg_temp.cancels('edit', pg_temp.stayed('edit', 3)), '1', 'the edited one is cancelled');
select is(pg_temp.shows('edit', 3), 'x Edited: henry pat* sol / edit: pat* sid', 'and the moved one is on');
select is(pg_temp.wrote('lee', format('update public.events set is_cancelled = true where series_id = %L', pg_temp.id('edit'))), '1', 'the edited one is deleted');
select is(pg_temp.shows('edit', 3), 'edit: pat* sid', 'and only the moved one shows');
rollback to savepoint two;
select is(pg_temp.deletes('edit', 3), '1', 'the moved one is deleted');
select is(pg_temp.shows('edit', 3), 'Edited: pat* sol', 'and only the edited one shows');
rollback to savepoint two;
select is(pg_temp.restores('cancel', pg_temp.stayed('cancel', 3)), '1', 'the cancelled one is restored');
select is(pg_temp.shows('cancel', 3), 'cancel: pat* sol / cancel: pat* sid', 'and both are on');
select is(pg_temp.moves('cancel', '1 day'), '1', 'every date moves on');
select is(pg_temp.week('cancel', 3, 5), '3 cancel: pat* sol / cancel: pat*, 4 cancel: pat* sid, 5 cancel: pat*', 'the restored one stays on its day, and the added date moves without a second one');
select is(pg_temp.moves('cancel', '-2 days'), '1', 'and all the way back');
select is(pg_temp.week('cancel', 2, 4), '2 cancel: pat* sid, 3 cancel: pat* sol, 4 cancel: pat*; maybe: dana', 'it takes its place again');
rollback to savepoint two;

-- Back again.
select is(pg_temp.answer('chloe', 'yes', 'edit', 4) || pg_temp.answer('chloe', 'yes', 'cancel', 4) || pg_temp.answer('chloe', 'yes', 'delete', 4), '111', 'someone answers the added date');
select is(pg_temp.moves('edit', '-1 day') || pg_temp.moves('cancel', '-1 day') || pg_temp.moves('delete', '-1 day'), '111', 'every date moves back');
select is(pg_temp.week('edit', 0, 10), current_setting('mv.edit_was'), 'each day shows what it did, with the edited date once');
select is(pg_temp.week('cancel', 0, 10), current_setting('mv.cancel_was'), 'the cancelled date is not on again');
select is(pg_temp.week('delete', 0, 10), current_setting('mv.delete_was'), 'nor the deleted one');
select is((select count(*) from public.rsvps where event_id = pg_temp.id('edit') and user_id = pg_temp.id('chloe')), 1::bigint, 'what was answered on the added date is kept');
select is((select count(*) from public.events where series_id = pg_temp.id('edit') and series_home_date is null and series_slot is null and (series_occurrence_date at time zone 'America/New_York')::date = pg_temp.day(3)), 1::bigint, 'and the edited date has its own day again');
select is(pg_temp.moves('edit', '1 day'), '1', 'and there once more');
select is(pg_temp.week('edit', 2, 5), '2 edit: pat*, 3 Edited: pat* sol / edit: pat* sid, 4 edit: chloe pat*, 5 edit: pat*; maybe: dana', 'the added date has its answers again');
select is(pg_temp.moves('edit', '2 days'), '1', 'every date moves on, not back');
select is(pg_temp.week('edit', 3, 7), '3 Edited: pat* sol / edit: pat*, 4 edit: pat*, 5 edit: pat* sid, 6 edit: chloe pat*, 7 edit: pat*; maybe: dana', 'the added date moves with its answers, and there is no second one');
select is(pg_temp.moves('edit', '-3 days'), '1', 'back in one go');
select is(pg_temp.week('edit', 0, 10), current_setting('mv.edit_was'), 'to what it was');

-- Someone's answer for every date ends while the added date's answers are kept aside.
savepoint aside;
select is(pg_temp.every('pat', null, 'edit'), '0', 'Pat clears the answer for every date');
select pg_temp.moves('edit', '1 day');
select is(pg_temp.shows('edit', 4), 'edit: chloe', 'and is not on the added date when it shows again');
rollback to savepoint aside;

-- ── A date moved on its own ─────────────────────────────────────────────────
select pg_temp.trio('apart');
select is(pg_temp.edits('apart', 3, 'Later', 6), '1', 'day 3 shows on day 6');
select pg_temp.moves('apart', '1 day');
select is(pg_temp.week('apart', 2, 7), '2 apart: pat*, 3 apart: pat* sid, 4 apart: pat*, 5 apart: pat*; maybe: dana, 6 Later: pat* sol / apart: pat*, 7 apart: pat*', 'a date that moves onto day 3 shows there, with its own answers');
select is(pg_temp.moves('apart', '-1 day'), '1', 'and back');
select is(pg_temp.week('apart', 2, 6), '2 apart: pat* sid, 3 , 4 apart: pat*; maybe: dana, 5 apart: pat*, 6 Later: pat* sol / apart: pat*', 'as before');

-- A weekly event, whose other dates never land on the day that stayed.
select pg_temp.event('weeks', 'weekly', 4);
select pg_temp.answer('sol', 'yes', 'weeks', 7), pg_temp.answer('sid', 'yes', 'weeks', 14);
select pg_temp.edits('weeks', 7, 'Picnic');
select is(pg_temp.moves('weeks', '2 days'), '1', 'a weekly event moves two days');
select is(pg_temp.week('weeks', 7, 9) || ', ' || pg_temp.week('weeks', 16, 16), '7 Picnic: sol, 8 , 9 weeks:, 16 weeks: sid', 'the edited date stays, and its week gets a date with no answers');
select is(pg_temp.moves('weeks', '-2 days'), '1', 'back');
select is(pg_temp.week('weeks', 7, 9) || ', ' || pg_temp.week('weeks', 14, 14), '7 Picnic: sol, 8 , 9 , 14 weeks: sid', 'once');

-- Limits and the waiting list of the two stay apart.
select pg_temp.event('full', 'daily', 5, 1);
select pg_temp.answer('sid', 'yes', 'full', 0), pg_temp.answer('n1', 'yes', 'full', 0), pg_temp.answer('sol', 'yes', 'full', 1), pg_temp.answer('n2', 'yes', 'full', 1);
select pg_temp.edits('full', 1, 'Edited');
select set_config('mv.told', pg_temp.told(), true);
select pg_temp.moves('full', '1 day');
select is(pg_temp.shows('full', 1) || ' ' || (pg_temp.told() = current_setting('mv.told')), 'Edited: sol | 1 n2 / full: sid | 1 n1 true', 'each has its own spot and line, and nobody is told');
select is(pg_temp.answer('sid', 'no', 'full', 1), '1', 'one gives up a spot');
select is(pg_temp.shows('full', 1), 'Edited: sol | 1 n2 / full: n1; no: sid', 'which goes to the first in that line');

-- An exception row from a move before answers moved, on a day that was no date of its event.
select pg_temp.event('legacy', 'weekly', 4);
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Left', pg_temp.at(9), pg_temp.id('legacy'), pg_temp.at(9));
select pg_temp.answer('sol', 'yes', 'legacy', 9), pg_temp.answer('sid', 'yes', 'legacy', 7);
select pg_temp.moves('legacy', '2 days');
select is(pg_temp.shows('legacy', 9), 'Left: sol / legacy: sid', 'makes room for the date that comes to its day');

-- ── How it repeats changes ──────────────────────────────────────────────────
select pg_temp.event('rule', 'weekly', 4);
select pg_temp.answer('sol', 'yes', 'rule', 0), pg_temp.answer('sid', 'yes', 'rule', 7), pg_temp.answer('dana', 'yes', 'rule', 14);
select is(pg_temp.wrote('lee', format('update public.events set start_time = %L, recurrence_frequency = ''daily'' where id = %L', pg_temp.at(13), pg_temp.id('rule'))), '1', 'the first day and the rule change in one save');
select is(pg_temp.week('rule', 13, 16), '13 rule: sol, 14 rule: sid, 15 rule: dana, 16 rule:', 'dates still pair by their place');

-- ── The list of what's needed ───────────────────────────────────────────────
select pg_temp.event('list', 'weekly', 4);
select is(pg_temp.wrote('lee', format('select public.event_item_add(%L, %L, ''Coffee'', 2, true)', pg_temp.id('list'), pg_temp.day(0))), '1', 'an item on every date');
select is(pg_temp.wrote('lee', format('select public.event_item_add(%L, %L, ''Cake'', 1, false)', pg_temp.id('list'), pg_temp.day(7))), '1', 'and one on the second date only');
select is(pg_temp.wrote('lee', format('select public.event_item_change(%L, %L, ''Decaf'', 2, false)', (select id from public.event_items where event_id = pg_temp.id('list') and name = 'Coffee'), pg_temp.day(7))), '1', 'which has the first item on its own');
select is(pg_temp.wrote('sol', format('select public.event_item_sign_up(%L, %L)', (select id from public.event_items where event_id = pg_temp.id('list') and name = 'Coffee'), pg_temp.day(7))), '1', 'with a sign-up');
create function pg_temp.listed(_n int) returns text language sql as $$
  select pg_temp.read_as('sid', format($q$
    select string_agg(concat(i ->> 'name', ' ', i ->> 'taken'), ', ' order by i ->> 'name')
    from jsonb_array_elements(public.event_items_list(%L, %L) -> 'items') i$q$, pg_temp.id('list'), pg_temp.day(_n)));
$$;
select is(pg_temp.listed(0) || ' / ' || pg_temp.listed(7), 'Coffee 0 / Cake 0, Decaf 1', 'each date has its list');
select is(pg_temp.moves('list', '2 days'), '1', 'the event moves');
select is(pg_temp.listed(2) || ' / ' || pg_temp.listed(9), 'Coffee 0 / Cake 0, Decaf 1', 'and its items and sign-ups follow each date');

-- ── Reminders ───────────────────────────────────────────────────────────────
select pg_temp.event('remind');
select pg_temp.edits('remind', 1, 'Edited');
insert into public.event_reminder_passes (org_id, event_id, occurrence_date, kind)
  select pg_temp.id('org_a'), pg_temp.id('remind'), pg_temp.day(n), k from generate_series(0, 1) n, unnest(array['reminder', 'request']) k;
insert into public.event_reminder_sends (org_id, event_id, occurrence_date, kind, profile_id, message, sent_at)
  select p.org_id, p.event_id, p.occurrence_date, p.kind, pg_temp.id(who), case p.kind when 'reminder' then 'reminder' else 'request' end, now()
  from public.event_reminder_passes p, unnest(array['sol', 'sid']) who where p.event_id = pg_temp.id('remind');
insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, send_after, expires_at, event_id, event_date, event_message, event_about)
  select pg_temp.id('org_a'), pg_temp.id('sol'), '{}', 'move-' || n, now(), now() + interval '1 day', pg_temp.id('remind'), pg_temp.day(n), 'request', '{}' from generate_series(0, 1) n;
insert into public.event_answer_changes (org_id, event_id, occurrence_date, profile_id, save_id, changes) values
  (pg_temp.id('org_a'), pg_temp.id('remind'), pg_temp.day(1), pg_temp.id('sol'), gen_random_uuid(), '{}'),
  (pg_temp.id('org_a'), pg_temp.id('remind'), pg_temp.day(2), pg_temp.id('sol'), gen_random_uuid(), '{}'),
  (pg_temp.id('org_a'), pg_temp.id('remind'), null, pg_temp.id('sid'), gen_random_uuid(), jsonb_build_object(pg_temp.day(1), 'a', pg_temp.day(2), 'b'));
create function pg_temp.passes() returns text language sql stable as $$
  select string_agg(case when p.occurrence_date = pg_temp.stayed('remind', 1) then 'edited' else (p.occurrence_date - pg_temp.day(0))::text end || ' ' || p.kind || ' '
      || (select count(*) from public.event_reminder_sends s where s.event_id = p.event_id and s.occurrence_date = p.occurrence_date and s.kind = p.kind and s.sent_at is not null), ', ' order by p.occurrence_date, p.kind)
  from public.event_reminder_passes p where p.event_id = pg_temp.id('remind');
$$;
select is(pg_temp.moves('remind', '1 day'), '1', 'an event moves after its messages went');
select is(pg_temp.passes(), '1 request 1, edited reminder 2, edited request 2', 'the moved date gets its reminder again and asks again only who has not been sent it; the edited one gets nothing twice');
select is((select string_agg(case when q.event_date = pg_temp.stayed('remind', 1) then 'edited' else q.event_date::text end, ' ') from public.queued_emails q where q.event_id = pg_temp.id('remind')), 'edited', 'a waiting email that names the old day goes');
select is((select string_agg(coalesce(case when c.occurrence_date = pg_temp.stayed('remind', 1) then 'edited' else (c.occurrence_date - pg_temp.day(0))::text end, c.changes::text), ', ' order by c.id) from public.event_answer_changes c where c.event_id = pg_temp.id('remind')),
  'edited, 3, ' || jsonb_build_object(pg_temp.day(3), 'b', pg_temp.stayed('remind', 1), 'a')::text, 'hosts read of an answer under the day it is for now');
select is((select string_agg(f.starts_at::text, ' ') = string_agg(pg_temp.at(1, t)::text, ' ') from (values (pg_temp.day(1), '10:00'::time), (pg_temp.stayed('remind', 1), '12:00')) w (d, t) cross join lateral public.event_date_facts(pg_temp.id('remind'), w.d) f where f.is_held), true, 'each of the two dates on the day is due its own reminder');
-- A year of nights later, by the date's own day and not its key.
select is(public.event_reminder_passes_prune(pg_temp.id('org_a'), pg_temp.day(1), 100), 0, 'nothing is over yet');
select is(public.event_reminder_passes_prune(pg_temp.id('org_a'), pg_temp.day(2), 100), 3, 'the records of both dates go when their day is over');
select is(pg_temp.passes(), null, 'and none is left');
select is(public.event_answer_changes_prune(pg_temp.id('org_a'), pg_temp.day(2), 100), 1, 'and so does what hosts would read');

-- What a person took off their calendar.
select pg_temp.event('taken');
select pg_temp.cancels('taken', pg_temp.day(1));
select is(pg_temp.wrote('sol', format('select public.event_remove_from_calendar(%L, %L)', pg_temp.id('taken'), pg_temp.day(1))), '1', 'someone takes a cancelled date off their calendar');
select pg_temp.moves('taken', '1 day');
select is((select string_agg((occurrence_date = pg_temp.stayed('taken', 1))::text, ' ') from public.event_removals where event_id = pg_temp.id('taken')), 'true', 'it stays that date they removed');

-- ── Who may, and what else ──────────────────────────────────────────────────
select is(pg_temp.moves('daily', '1 day', 'sol'), '0', 'a member moves nothing');
select is(pg_temp.wrote('lee', format('update public.events set %s where series_id = %L', c, pg_temp.id('edit'))), '42501', 'nobody writes where a date stands: ' || c)
  from unnest(array['series_slot = 2, series_home_date = current_date', 'series_home_date = current_date', 'series_added_date = current_date']) c;
select is(pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, series_home_date) values (%L, %L, ''x'', %L, %L, %L, current_date)',
  pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(0), pg_temp.id('daily'), pg_temp.at(0))), '42501', 'or adds one');
select is(coalesce(current_setting('app.event_dates_move', true), ''), '', 'the mark a move sets is off after it');

insert into public.groups (org_id, name) values (pg_temp.id('org_b'), 'theirs') returning set_config('mv.grp_b', id::text, true);
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_b'), pg_temp.id('grp_b'), pg_temp.id('owner_b'));
insert into public.events (org_id, group_id, title, start_time) values (pg_temp.id('org_b'), pg_temp.id('grp_b'), 'theirs', pg_temp.at(0)) returning set_config('mv.theirs', id::text, true);
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_b'), pg_temp.id('theirs'), pg_temp.id('owner_b'), 'yes', pg_temp.day(0));
select set_config('mv.before', pg_temp.all_of('theirs'), true);
select pg_temp.moves('daily', '1 day');
select is(pg_temp.moves('theirs', '1 day') || (pg_temp.all_of('theirs') = current_setting('mv.before')), '0true', 'another church''s event is untouched');

select is((select string_agg(distinct has_function_privilege(r, f, 'execute')::text, ' ') from unnest(array['anon', 'authenticated']) r,
  unnest(array['public.events_move_dates()', 'public.event_dates_rekey(uuid,uuid,date[],date[])', 'public.event_key_is_before(uuid,uuid,date,date)', 'public.event_dated_tables()']) f), 'false', 'no client runs the pieces of a move');
-- Every table with this key is carried, or follows one that is.
select is((select string_agg(c.table_name::text, ' ' order by c.table_name) from information_schema.columns c
    where c.table_schema = 'public' and c.column_name = 'occurrence_date' and c.table_name <> all (public.event_dated_tables())
      and exists (select 1 from information_schema.tables t where t.table_schema = 'public' and t.table_name = c.table_name and t.table_type = 'BASE TABLE')),
  'event_answer_changes event_answer_food_needs event_choice_answers event_reminder_sends', 'no table with an event''s day is forgotten');

select * from finish();
rollback;
