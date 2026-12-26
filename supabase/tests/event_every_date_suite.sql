-- Answers for every date of a repeating event: which dates they fill, what
-- wins on one date, what clearing, changing and leaving the group take away,
-- the household, the writer's words, counts and childcare, spots and the
-- waiting list, who reads what, and what no client can write.
--
-- House is Henry, Chloe and their kids Kit and Kim, who have no account. Reyes
-- is Dana, Ramon and their kid Sam, who has none either. Everyone else has no
-- household: Lee leads the group, Pat has Manage calendar, Maker made each event
-- and Cohost co-hosts it, Otto is in another group, and n1 to n9 fill dates.
--
-- day(n) is a date of a weekly event: day(0) is 3 days from now where the
-- church is, and a negative one has passed.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_every_date_suite.sql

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
  org_a := public.provision_organization('Every Org A', 'lee@every.example.test');
  org_b := public.provision_organization('Every Org B', 'owner-b@every.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@every.example.test'), (owner_b, 'owner-b@every.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('ed.org_a', org_a::text, true);
  perform set_config('ed.org_b', org_b::text, true);
  perform set_config('ed.lee', lee::text, true);
  perform set_config('ed.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('ed.grp', grp::text, true);
  perform set_config('ed.grp_2', grp_2::text, true);

  foreach who in array array['henry', 'chloe', 'dana', 'ramon', 'sol', 'sid', 'pat', 'maker', 'cohost', 'otto',
                             'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@every.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@every.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('ed.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('ed.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  perform set_config('ed.house', house::text, true);
  perform set_config('ed.reyes', reyes::text, true);
  foreach who in array array['kit', 'kim', 'sam'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else house end, relationship = 'child' where id = person;
    perform set_config('ed.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('ed.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('ed.chloe')::uuid;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('ed.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('ed.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('ed.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ed.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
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
create function pg_temp.ids(_names text[]) returns uuid[] language sql stable as $$
  select array_agg(pg_temp.id(n)) from unnest(_names) n;
$$;
create function pg_temp.day(_n int) returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date + 3 + 7 * _n;
$$;
create function pg_temp.at(_n int) returns timestamptz language sql stable as $$
  select (pg_temp.day(_n) + time '10:00') at time zone 'America/New_York';
$$;

-- A weekly event from day(_from), with _dates dates, or no end when null. It
-- asks for head counts with up to 5 others and childcare unless _asks is false.
create function pg_temp.event(_name text, _limit int default null, _dates int default 4, _asks boolean default true, _from int default 0)
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count,
                             spot_limit, ask_head_counts, allow_others, others_limit, ask_childcare, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, pg_temp.at(_from), pg_temp.at(_from) + interval '1 hour', 'weekly',
            case when _dates is null then 'never' else 'count' end, _dates, _limit, _asks, _asks, 5, _asks, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('ed.' || _name, made::text, true);
end $$;

-- The every-date save. _counts is others adults, others kids, childcare. The
-- dates it refused, as "0:1": day(0) has 1 spot left.
create function pg_temp.every(_who text, _for text[], _status text, _event text, _counts int[] default null, _more text default '')
  returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select coalesce(string_agg(((occurrence_date - pg_temp.day(0)) / 7) || '':'' || spots_left, '' '' order by occurrence_date), '''')
     from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L', pg_temp.id(_event), pg_temp.ids(_for))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L, _others_kids => %L, _childcare_kids => %L', _counts[1], _counts[2], _counts[3]), '')
    || _more || ')'), 'null');
$$;
create function pg_temp.said(_note text) returns text language sql as $$
  select format(', _saves_words => true, _note => %L', _note);
$$;

-- One date, through the household save and through the one every app version makes.
create function pg_temp.save(_who text, _for text[], _status text, _event text, _n int, _counts int[] default null)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L',
      pg_temp.id(_event), pg_temp.day(_n), pg_temp.ids(_for))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L, _others_kids => %L, _childcare_kids => %L', _counts[1], _counts[2], _counts[3]), '') || ')');
$$;
create function pg_temp.answer(_who text, _status text, _event text, _n int) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), pg_temp.day(_n), _status));
$$;
create function pg_temp.crowd(_event text, _count int, _n int) returns void language sql as $$
  select pg_temp.answer('n' || n, 'yes', _event, _n) from generate_series(1, _count) n;
$$;
-- One date edited on its own so that it has just ended.
create function pg_temp.ends(_event text, _n int) returns void language sql as $$
  insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), _event || ' ended', now() - interval '2 hours', now() - interval '1 hour',
          pg_temp.id(_event), pg_temp.at(_n));
$$;

-- "chloe* henry | 1 kit* | 2 sid; no: sol": who has a spot, who waits with
-- their number, and who can't go; n1 to n9 left out; * is from every date.
create function pg_temp.state(_event text, _n int) returns text language sql stable as $$
  with rows as (
    select r.status, r.waiting_order, p.first_name || case when r.from_series then '*' else '' end as name, p.first_name
    from public.rsvps r join public.profiles p on p.id = r.user_id
    where r.event_id = pg_temp.id(_event) and r.occurrence_date = pg_temp.day(_n)
  )
  select concat_ws(' | ',
      coalesce((select string_agg(name, ' ' order by name) from rows where status = 'yes' and waiting_order is null and first_name !~ '^n\d'), ''),
      (select string_agg(w.place || ' ' || w.names, ' | ' order by w.place) from (
        select dense_rank() over (order by waiting_order) as place, string_agg(name, '+' order by name) as names
        from rows where waiting_order is not null group by waiting_order) w))
    || coalesce((select '; maybe: ' || string_agg(name, ' ' order by name) from rows where status = 'maybe' and first_name !~ '^n\d'), '')
    || coalesce((select '; no: ' || string_agg(name, ' ' order by name) from rows where status = 'no' and first_name !~ '^n\d'), '');
$$;
create function pg_temp.states(_event text, _from int default 0, _to int default 3) returns text language sql stable as $$
  select string_agg(pg_temp.state(_event, n), ' / ' order by n) from generate_series(_from, _to) n;
$$;
-- "1/0/1": the others adults, others kids and childcare saved for one date, or for every date.
create function pg_temp.sets(_event text, _n int) returns text language sql stable as $$
  select coalesce(string_agg(concat_ws('/', c.others_adults, c.others_kids, c.childcare_kids), ', ' order by c.id), '')
  from public.event_answer_counts c where c.event_id = pg_temp.id(_event) and c.occurrence_date = pg_temp.day(_n);
$$;
create function pg_temp.every_sets(_event text) returns text language sql stable as $$
  select coalesce(string_agg(concat_ws('/', c.others_adults, c.others_kids, c.childcare_kids), ', '), '')
  from public.event_series_counts c where c.event_id = pg_temp.id(_event);
$$;
-- "henry: hello*": every note on one date.
create function pg_temp.notes(_event text, _n int) returns text language sql stable as $$
  select coalesce(string_agg(p.first_name || ': ' || n.note || case when n.from_series then '*' else '' end, ', ' order by p.first_name), '')
  from public.event_answer_notes n join public.profiles p on p.id = n.profile_id
  where n.event_id = pg_temp.id(_event) and n.occurrence_date = pg_temp.day(_n);
$$;
-- "chloe yes, henry no": what the household answered for every date, as one of them reads it.
create function pg_temp.household(_who text, _event text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select string_agg(first_name || '' '' || status, '', '' order by first_name) from public.my_household_every_date(array[%L::uuid])', pg_temp.id(_event))), '');
$$;
create function pg_temp.notices(_event text) returns text language sql stable as $$
  select coalesce(string_agg(m.first_name || '>' || t.first_name, ', ' order by m.first_name, t.first_name), '')
  from public.event_spot_notices n
  join public.profiles m on m.id = n.profile_id
  join public.profiles t on t.id = n.recipient_id
  where n.event_id = pg_temp.id(_event) and n.attempted_at is null;
$$;
-- "going/adults/kids/childcare" of one date, as a host reads it.
create function pg_temp.totals(_event text, _n int) returns text language sql as $$
  select pg_temp.read_as('lee', format($q$
    select concat_ws('/', (select going from public.event_reply_counts(%1$L, %2$L)), t.adults, t.kids, t.childcare_kids)
    from public.event_head_count_totals(%1$L, %2$L) t$q$, pg_temp.id(_event), pg_temp.day(_n)));
$$;
-- One date edited on its own to take no replies, and asking again.
create function pg_temp.pauses(_event text, _n int) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_rsvp_enabled)
    values (%L, %L, ''paused'', %L, %L, %L, %L, false)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(_n), pg_temp.at(_n) + interval '1 hour', pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.asks_again(_event text) returns text language sql as $$
  select pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = true where series_id = %L', pg_temp.id(_event)));
$$;
-- One transaction has one now(), so the order they first saved in is set here.
create function pg_temp.saved_in_order(_event text, _names text[]) returns void language sql as $$
  update public.event_series_answers a set created_at = now() - interval '1 hour' + n.place * interval '1 minute'
  from unnest(_names) with ordinality as n (name, place)
  where a.event_id = pg_temp.id(_event) and a.profile_id = pg_temp.id(n.name);
$$;
create function pg_temp.limit_to(_event text, _limit int) returns text language sql as $$
  select pg_temp.wrote('lee', format('update public.events set spot_limit = %L where id = %L', _limit, pg_temp.id(_event)));
$$;

-- ── Which dates an event has ────────────────────────────────────────────────
-- lib/recurrence.test.ts holds expandOccurrences() to the same days.
create function pg_temp.days_of(_start timestamptz, _frequency text, _every int, _end text, _count int, _until timestamptz)
  returns text language plpgsql as $$
declare out text;
begin
  update public.events set start_time = _start, end_time = _start + interval '1 hour', recurrence_frequency = _frequency,
    recurrence_interval = _every, recurrence_end_mode = _end, recurrence_count = _count, recurrence_until = _until
  where id = pg_temp.id('rule');
  select count(*) || ': ' || string_agg(to_char(occurrence_date, 'YYYY-MM-DD'), ' ' order by occurrence_date)
           filter (where rn <= 4) into out
  from (select d.*, row_number() over (order by occurrence_date) as rn from public.event_open_dates(pg_temp.id('rule')) d) x;
  return coalesce(out, '');
end $$;
create function pg_temp.first_days(_step interval, _n int) returns text language sql stable as $$
  select string_agg(to_char((pg_temp.day(0) + n * _step)::date, 'YYYY-MM-DD'), ' ' order by n) from generate_series(0, _n - 1) n;
$$;
select pg_temp.event('rule');
select is(pg_temp.days_of(pg_temp.at(0), 'weekly', 1, 'count', 3, null), '3: ' || pg_temp.first_days('7 days', 3), 'a weekly event with 3 dates');
select is(pg_temp.days_of(pg_temp.at(0), 'daily', 2, 'until', null, pg_temp.at(0) + interval '6 days'), '4: ' || pg_temp.first_days('2 days', 4),
  'every other day until the 4th, the last instant included');
select is(split_part(pg_temp.days_of(pg_temp.at(0), 'daily', 1, 'never', null, null), ':', 1), '500', 'a daily event that never ends has 500 dates ahead');
select is(split_part(pg_temp.days_of(pg_temp.at(-5), 'daily', 1, 'never', null, null), ':', 2), ' ' || (
    select string_agg(to_char(d, 'YYYY-MM-DD'), ' ' order by d) from (
      select (now() at time zone 'America/New_York')::date + n as d from generate_series(0, 5) n
      where ((now() at time zone 'America/New_York')::date + n + time '11:00') at time zone 'America/New_York' > now() limit 4) x),
  'one that started weeks ago starts with the first that has not ended');
select is(split_part(pg_temp.days_of(pg_temp.at(0), 'yearly', 1, 'never', null, null), ':', 1), '2', 'a yearly one has the dates within 2 years');
select is(pg_temp.days_of('2024-01-31 10:00-05', 'monthly', 1, 'never', null, null), (
    select count(*) || ': ' || string_agg(to_char(d, 'YYYY-MM-DD'), ' ' order by d) filter (where rn <= 4)
    from (select d, row_number() over (order by d) as rn
          from (select (timestamp '2024-01-31' + n * interval '1 month')::date as d from generate_series(0, 200) n) all_days
          where (d + time '11:00') at time zone 'America/New_York' > now()
            and (d + time '10:00') at time zone 'America/New_York' <= now() + interval '730 days') x),
  'on the 31st, a short month has its last day');
select is(pg_temp.days_of('2020-01-01 10:00-05', 'weekly', 1, 'count', 5, null), '', 'one whose dates have all ended has none');
select pg_temp.days_of(pg_temp.at(0), 'daily', 1, 'never', null, null);
select is((select string_agg(distinct to_char(starts_at at time zone 'America/New_York', 'HH24:MI'), ' ')
           from public.event_open_dates(pg_temp.id('rule'))), '10:00',
  'the hour stays the same across both clock changes');

-- The first four dates of an event for each How often and each number from 1 to
-- 12: the church's days, then the instants. One first date is a week before
-- the autumn clock change, the other on the 31st of a leap year's January.
-- lib/recurrence.test.ts reads this table and holds the web's dates and the
-- reminder job's to it, so a row changed here changes what all three must give.
create temp table repeat_cases (first_at timestamp, frequency text, every int, days date[], starts timestamptz[]) on commit drop;
insert into repeat_cases values
-- repeat cases: begin
  ('2026-10-25 10:00', 'daily', 1, '{2026-10-25,2026-10-26,2026-10-27,2026-10-28}', '{2026-10-25T14:00:00Z,2026-10-26T14:00:00Z,2026-10-27T14:00:00Z,2026-10-28T14:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 2, '{2026-10-25,2026-10-27,2026-10-29,2026-10-31}', '{2026-10-25T14:00:00Z,2026-10-27T14:00:00Z,2026-10-29T14:00:00Z,2026-10-31T14:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 3, '{2026-10-25,2026-10-28,2026-10-31,2026-11-03}', '{2026-10-25T14:00:00Z,2026-10-28T14:00:00Z,2026-10-31T14:00:00Z,2026-11-03T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 4, '{2026-10-25,2026-10-29,2026-11-02,2026-11-06}', '{2026-10-25T14:00:00Z,2026-10-29T14:00:00Z,2026-11-02T15:00:00Z,2026-11-06T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 5, '{2026-10-25,2026-10-30,2026-11-04,2026-11-09}', '{2026-10-25T14:00:00Z,2026-10-30T14:00:00Z,2026-11-04T15:00:00Z,2026-11-09T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 6, '{2026-10-25,2026-10-31,2026-11-06,2026-11-12}', '{2026-10-25T14:00:00Z,2026-10-31T14:00:00Z,2026-11-06T15:00:00Z,2026-11-12T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 7, '{2026-10-25,2026-11-01,2026-11-08,2026-11-15}', '{2026-10-25T14:00:00Z,2026-11-01T15:00:00Z,2026-11-08T15:00:00Z,2026-11-15T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 8, '{2026-10-25,2026-11-02,2026-11-10,2026-11-18}', '{2026-10-25T14:00:00Z,2026-11-02T15:00:00Z,2026-11-10T15:00:00Z,2026-11-18T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 9, '{2026-10-25,2026-11-03,2026-11-12,2026-11-21}', '{2026-10-25T14:00:00Z,2026-11-03T15:00:00Z,2026-11-12T15:00:00Z,2026-11-21T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 10, '{2026-10-25,2026-11-04,2026-11-14,2026-11-24}', '{2026-10-25T14:00:00Z,2026-11-04T15:00:00Z,2026-11-14T15:00:00Z,2026-11-24T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 11, '{2026-10-25,2026-11-05,2026-11-16,2026-11-27}', '{2026-10-25T14:00:00Z,2026-11-05T15:00:00Z,2026-11-16T15:00:00Z,2026-11-27T15:00:00Z}'),
  ('2026-10-25 10:00', 'daily', 12, '{2026-10-25,2026-11-06,2026-11-18,2026-11-30}', '{2026-10-25T14:00:00Z,2026-11-06T15:00:00Z,2026-11-18T15:00:00Z,2026-11-30T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 1, '{2026-10-25,2026-11-01,2026-11-08,2026-11-15}', '{2026-10-25T14:00:00Z,2026-11-01T15:00:00Z,2026-11-08T15:00:00Z,2026-11-15T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 2, '{2026-10-25,2026-11-08,2026-11-22,2026-12-06}', '{2026-10-25T14:00:00Z,2026-11-08T15:00:00Z,2026-11-22T15:00:00Z,2026-12-06T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 3, '{2026-10-25,2026-11-15,2026-12-06,2026-12-27}', '{2026-10-25T14:00:00Z,2026-11-15T15:00:00Z,2026-12-06T15:00:00Z,2026-12-27T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 4, '{2026-10-25,2026-11-22,2026-12-20,2027-01-17}', '{2026-10-25T14:00:00Z,2026-11-22T15:00:00Z,2026-12-20T15:00:00Z,2027-01-17T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 5, '{2026-10-25,2026-11-29,2027-01-03,2027-02-07}', '{2026-10-25T14:00:00Z,2026-11-29T15:00:00Z,2027-01-03T15:00:00Z,2027-02-07T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 6, '{2026-10-25,2026-12-06,2027-01-17,2027-02-28}', '{2026-10-25T14:00:00Z,2026-12-06T15:00:00Z,2027-01-17T15:00:00Z,2027-02-28T15:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 7, '{2026-10-25,2026-12-13,2027-01-31,2027-03-21}', '{2026-10-25T14:00:00Z,2026-12-13T15:00:00Z,2027-01-31T15:00:00Z,2027-03-21T14:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 8, '{2026-10-25,2026-12-20,2027-02-14,2027-04-11}', '{2026-10-25T14:00:00Z,2026-12-20T15:00:00Z,2027-02-14T15:00:00Z,2027-04-11T14:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 9, '{2026-10-25,2026-12-27,2027-02-28,2027-05-02}', '{2026-10-25T14:00:00Z,2026-12-27T15:00:00Z,2027-02-28T15:00:00Z,2027-05-02T14:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 10, '{2026-10-25,2027-01-03,2027-03-14,2027-05-23}', '{2026-10-25T14:00:00Z,2027-01-03T15:00:00Z,2027-03-14T14:00:00Z,2027-05-23T14:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 11, '{2026-10-25,2027-01-10,2027-03-28,2027-06-13}', '{2026-10-25T14:00:00Z,2027-01-10T15:00:00Z,2027-03-28T14:00:00Z,2027-06-13T14:00:00Z}'),
  ('2026-10-25 10:00', 'weekly', 12, '{2026-10-25,2027-01-17,2027-04-11,2027-07-04}', '{2026-10-25T14:00:00Z,2027-01-17T15:00:00Z,2027-04-11T14:00:00Z,2027-07-04T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 1, '{2026-10-25,2026-11-25,2026-12-25,2027-01-25}', '{2026-10-25T14:00:00Z,2026-11-25T15:00:00Z,2026-12-25T15:00:00Z,2027-01-25T15:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 2, '{2026-10-25,2026-12-25,2027-02-25,2027-04-25}', '{2026-10-25T14:00:00Z,2026-12-25T15:00:00Z,2027-02-25T15:00:00Z,2027-04-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 3, '{2026-10-25,2027-01-25,2027-04-25,2027-07-25}', '{2026-10-25T14:00:00Z,2027-01-25T15:00:00Z,2027-04-25T14:00:00Z,2027-07-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 4, '{2026-10-25,2027-02-25,2027-06-25,2027-10-25}', '{2026-10-25T14:00:00Z,2027-02-25T15:00:00Z,2027-06-25T14:00:00Z,2027-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 5, '{2026-10-25,2027-03-25,2027-08-25,2028-01-25}', '{2026-10-25T14:00:00Z,2027-03-25T14:00:00Z,2027-08-25T14:00:00Z,2028-01-25T15:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 6, '{2026-10-25,2027-04-25,2027-10-25,2028-04-25}', '{2026-10-25T14:00:00Z,2027-04-25T14:00:00Z,2027-10-25T14:00:00Z,2028-04-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 7, '{2026-10-25,2027-05-25,2027-12-25,2028-07-25}', '{2026-10-25T14:00:00Z,2027-05-25T14:00:00Z,2027-12-25T15:00:00Z,2028-07-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 8, '{2026-10-25,2027-06-25,2028-02-25,2028-10-25}', '{2026-10-25T14:00:00Z,2027-06-25T14:00:00Z,2028-02-25T15:00:00Z,2028-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 9, '{2026-10-25,2027-07-25,2028-04-25,2029-01-25}', '{2026-10-25T14:00:00Z,2027-07-25T14:00:00Z,2028-04-25T14:00:00Z,2029-01-25T15:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 10, '{2026-10-25,2027-08-25,2028-06-25,2029-04-25}', '{2026-10-25T14:00:00Z,2027-08-25T14:00:00Z,2028-06-25T14:00:00Z,2029-04-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 11, '{2026-10-25,2027-09-25,2028-08-25,2029-07-25}', '{2026-10-25T14:00:00Z,2027-09-25T14:00:00Z,2028-08-25T14:00:00Z,2029-07-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'monthly', 12, '{2026-10-25,2027-10-25,2028-10-25,2029-10-25}', '{2026-10-25T14:00:00Z,2027-10-25T14:00:00Z,2028-10-25T14:00:00Z,2029-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 1, '{2026-10-25,2027-10-25,2028-10-25,2029-10-25}', '{2026-10-25T14:00:00Z,2027-10-25T14:00:00Z,2028-10-25T14:00:00Z,2029-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 2, '{2026-10-25,2028-10-25,2030-10-25,2032-10-25}', '{2026-10-25T14:00:00Z,2028-10-25T14:00:00Z,2030-10-25T14:00:00Z,2032-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 3, '{2026-10-25,2029-10-25,2032-10-25,2035-10-25}', '{2026-10-25T14:00:00Z,2029-10-25T14:00:00Z,2032-10-25T14:00:00Z,2035-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 4, '{2026-10-25,2030-10-25,2034-10-25,2038-10-25}', '{2026-10-25T14:00:00Z,2030-10-25T14:00:00Z,2034-10-25T14:00:00Z,2038-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 5, '{2026-10-25,2031-10-25,2036-10-25,2041-10-25}', '{2026-10-25T14:00:00Z,2031-10-25T14:00:00Z,2036-10-25T14:00:00Z,2041-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 6, '{2026-10-25,2032-10-25,2038-10-25,2044-10-25}', '{2026-10-25T14:00:00Z,2032-10-25T14:00:00Z,2038-10-25T14:00:00Z,2044-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 7, '{2026-10-25,2033-10-25,2040-10-25,2047-10-25}', '{2026-10-25T14:00:00Z,2033-10-25T14:00:00Z,2040-10-25T14:00:00Z,2047-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 8, '{2026-10-25,2034-10-25,2042-10-25,2050-10-25}', '{2026-10-25T14:00:00Z,2034-10-25T14:00:00Z,2042-10-25T14:00:00Z,2050-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 9, '{2026-10-25,2035-10-25,2044-10-25,2053-10-25}', '{2026-10-25T14:00:00Z,2035-10-25T14:00:00Z,2044-10-25T14:00:00Z,2053-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 10, '{2026-10-25,2036-10-25,2046-10-25,2056-10-25}', '{2026-10-25T14:00:00Z,2036-10-25T14:00:00Z,2046-10-25T14:00:00Z,2056-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 11, '{2026-10-25,2037-10-25,2048-10-25,2059-10-25}', '{2026-10-25T14:00:00Z,2037-10-25T14:00:00Z,2048-10-25T14:00:00Z,2059-10-25T14:00:00Z}'),
  ('2026-10-25 10:00', 'yearly', 12, '{2026-10-25,2038-10-25,2050-10-25,2062-10-25}', '{2026-10-25T14:00:00Z,2038-10-25T14:00:00Z,2050-10-25T14:00:00Z,2062-10-25T14:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 1, '{2024-01-31,2024-02-01,2024-02-02,2024-02-03}', '{2024-01-31T23:00:00Z,2024-02-01T23:00:00Z,2024-02-02T23:00:00Z,2024-02-03T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 2, '{2024-01-31,2024-02-02,2024-02-04,2024-02-06}', '{2024-01-31T23:00:00Z,2024-02-02T23:00:00Z,2024-02-04T23:00:00Z,2024-02-06T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 3, '{2024-01-31,2024-02-03,2024-02-06,2024-02-09}', '{2024-01-31T23:00:00Z,2024-02-03T23:00:00Z,2024-02-06T23:00:00Z,2024-02-09T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 4, '{2024-01-31,2024-02-04,2024-02-08,2024-02-12}', '{2024-01-31T23:00:00Z,2024-02-04T23:00:00Z,2024-02-08T23:00:00Z,2024-02-12T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 5, '{2024-01-31,2024-02-05,2024-02-10,2024-02-15}', '{2024-01-31T23:00:00Z,2024-02-05T23:00:00Z,2024-02-10T23:00:00Z,2024-02-15T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 6, '{2024-01-31,2024-02-06,2024-02-12,2024-02-18}', '{2024-01-31T23:00:00Z,2024-02-06T23:00:00Z,2024-02-12T23:00:00Z,2024-02-18T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 7, '{2024-01-31,2024-02-07,2024-02-14,2024-02-21}', '{2024-01-31T23:00:00Z,2024-02-07T23:00:00Z,2024-02-14T23:00:00Z,2024-02-21T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 8, '{2024-01-31,2024-02-08,2024-02-16,2024-02-24}', '{2024-01-31T23:00:00Z,2024-02-08T23:00:00Z,2024-02-16T23:00:00Z,2024-02-24T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 9, '{2024-01-31,2024-02-09,2024-02-18,2024-02-27}', '{2024-01-31T23:00:00Z,2024-02-09T23:00:00Z,2024-02-18T23:00:00Z,2024-02-27T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 10, '{2024-01-31,2024-02-10,2024-02-20,2024-03-01}', '{2024-01-31T23:00:00Z,2024-02-10T23:00:00Z,2024-02-20T23:00:00Z,2024-03-01T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 11, '{2024-01-31,2024-02-11,2024-02-22,2024-03-04}', '{2024-01-31T23:00:00Z,2024-02-11T23:00:00Z,2024-02-22T23:00:00Z,2024-03-04T23:00:00Z}'),
  ('2024-01-31 18:00', 'daily', 12, '{2024-01-31,2024-02-12,2024-02-24,2024-03-07}', '{2024-01-31T23:00:00Z,2024-02-12T23:00:00Z,2024-02-24T23:00:00Z,2024-03-07T23:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 1, '{2024-01-31,2024-02-07,2024-02-14,2024-02-21}', '{2024-01-31T23:00:00Z,2024-02-07T23:00:00Z,2024-02-14T23:00:00Z,2024-02-21T23:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 2, '{2024-01-31,2024-02-14,2024-02-28,2024-03-13}', '{2024-01-31T23:00:00Z,2024-02-14T23:00:00Z,2024-02-28T23:00:00Z,2024-03-13T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 3, '{2024-01-31,2024-02-21,2024-03-13,2024-04-03}', '{2024-01-31T23:00:00Z,2024-02-21T23:00:00Z,2024-03-13T22:00:00Z,2024-04-03T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 4, '{2024-01-31,2024-02-28,2024-03-27,2024-04-24}', '{2024-01-31T23:00:00Z,2024-02-28T23:00:00Z,2024-03-27T22:00:00Z,2024-04-24T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 5, '{2024-01-31,2024-03-06,2024-04-10,2024-05-15}', '{2024-01-31T23:00:00Z,2024-03-06T23:00:00Z,2024-04-10T22:00:00Z,2024-05-15T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 6, '{2024-01-31,2024-03-13,2024-04-24,2024-06-05}', '{2024-01-31T23:00:00Z,2024-03-13T22:00:00Z,2024-04-24T22:00:00Z,2024-06-05T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 7, '{2024-01-31,2024-03-20,2024-05-08,2024-06-26}', '{2024-01-31T23:00:00Z,2024-03-20T22:00:00Z,2024-05-08T22:00:00Z,2024-06-26T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 8, '{2024-01-31,2024-03-27,2024-05-22,2024-07-17}', '{2024-01-31T23:00:00Z,2024-03-27T22:00:00Z,2024-05-22T22:00:00Z,2024-07-17T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 9, '{2024-01-31,2024-04-03,2024-06-05,2024-08-07}', '{2024-01-31T23:00:00Z,2024-04-03T22:00:00Z,2024-06-05T22:00:00Z,2024-08-07T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 10, '{2024-01-31,2024-04-10,2024-06-19,2024-08-28}', '{2024-01-31T23:00:00Z,2024-04-10T22:00:00Z,2024-06-19T22:00:00Z,2024-08-28T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 11, '{2024-01-31,2024-04-17,2024-07-03,2024-09-18}', '{2024-01-31T23:00:00Z,2024-04-17T22:00:00Z,2024-07-03T22:00:00Z,2024-09-18T22:00:00Z}'),
  ('2024-01-31 18:00', 'weekly', 12, '{2024-01-31,2024-04-24,2024-07-17,2024-10-09}', '{2024-01-31T23:00:00Z,2024-04-24T22:00:00Z,2024-07-17T22:00:00Z,2024-10-09T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 1, '{2024-01-31,2024-02-29,2024-03-31,2024-04-30}', '{2024-01-31T23:00:00Z,2024-02-29T23:00:00Z,2024-03-31T22:00:00Z,2024-04-30T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 2, '{2024-01-31,2024-03-31,2024-05-31,2024-07-31}', '{2024-01-31T23:00:00Z,2024-03-31T22:00:00Z,2024-05-31T22:00:00Z,2024-07-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 3, '{2024-01-31,2024-04-30,2024-07-31,2024-10-31}', '{2024-01-31T23:00:00Z,2024-04-30T22:00:00Z,2024-07-31T22:00:00Z,2024-10-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 4, '{2024-01-31,2024-05-31,2024-09-30,2025-01-31}', '{2024-01-31T23:00:00Z,2024-05-31T22:00:00Z,2024-09-30T22:00:00Z,2025-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 5, '{2024-01-31,2024-06-30,2024-11-30,2025-04-30}', '{2024-01-31T23:00:00Z,2024-06-30T22:00:00Z,2024-11-30T23:00:00Z,2025-04-30T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 6, '{2024-01-31,2024-07-31,2025-01-31,2025-07-31}', '{2024-01-31T23:00:00Z,2024-07-31T22:00:00Z,2025-01-31T23:00:00Z,2025-07-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 7, '{2024-01-31,2024-08-31,2025-03-31,2025-10-31}', '{2024-01-31T23:00:00Z,2024-08-31T22:00:00Z,2025-03-31T22:00:00Z,2025-10-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 8, '{2024-01-31,2024-09-30,2025-05-31,2026-01-31}', '{2024-01-31T23:00:00Z,2024-09-30T22:00:00Z,2025-05-31T22:00:00Z,2026-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 9, '{2024-01-31,2024-10-31,2025-07-31,2026-04-30}', '{2024-01-31T23:00:00Z,2024-10-31T22:00:00Z,2025-07-31T22:00:00Z,2026-04-30T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 10, '{2024-01-31,2024-11-30,2025-09-30,2026-07-31}', '{2024-01-31T23:00:00Z,2024-11-30T23:00:00Z,2025-09-30T22:00:00Z,2026-07-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 11, '{2024-01-31,2024-12-31,2025-11-30,2026-10-31}', '{2024-01-31T23:00:00Z,2024-12-31T23:00:00Z,2025-11-30T23:00:00Z,2026-10-31T22:00:00Z}'),
  ('2024-01-31 18:00', 'monthly', 12, '{2024-01-31,2025-01-31,2026-01-31,2027-01-31}', '{2024-01-31T23:00:00Z,2025-01-31T23:00:00Z,2026-01-31T23:00:00Z,2027-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 1, '{2024-01-31,2025-01-31,2026-01-31,2027-01-31}', '{2024-01-31T23:00:00Z,2025-01-31T23:00:00Z,2026-01-31T23:00:00Z,2027-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 2, '{2024-01-31,2026-01-31,2028-01-31,2030-01-31}', '{2024-01-31T23:00:00Z,2026-01-31T23:00:00Z,2028-01-31T23:00:00Z,2030-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 3, '{2024-01-31,2027-01-31,2030-01-31,2033-01-31}', '{2024-01-31T23:00:00Z,2027-01-31T23:00:00Z,2030-01-31T23:00:00Z,2033-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 4, '{2024-01-31,2028-01-31,2032-01-31,2036-01-31}', '{2024-01-31T23:00:00Z,2028-01-31T23:00:00Z,2032-01-31T23:00:00Z,2036-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 5, '{2024-01-31,2029-01-31,2034-01-31,2039-01-31}', '{2024-01-31T23:00:00Z,2029-01-31T23:00:00Z,2034-01-31T23:00:00Z,2039-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 6, '{2024-01-31,2030-01-31,2036-01-31,2042-01-31}', '{2024-01-31T23:00:00Z,2030-01-31T23:00:00Z,2036-01-31T23:00:00Z,2042-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 7, '{2024-01-31,2031-01-31,2038-01-31,2045-01-31}', '{2024-01-31T23:00:00Z,2031-01-31T23:00:00Z,2038-01-31T23:00:00Z,2045-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 8, '{2024-01-31,2032-01-31,2040-01-31,2048-01-31}', '{2024-01-31T23:00:00Z,2032-01-31T23:00:00Z,2040-01-31T23:00:00Z,2048-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 9, '{2024-01-31,2033-01-31,2042-01-31,2051-01-31}', '{2024-01-31T23:00:00Z,2033-01-31T23:00:00Z,2042-01-31T23:00:00Z,2051-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 10, '{2024-01-31,2034-01-31,2044-01-31,2054-01-31}', '{2024-01-31T23:00:00Z,2034-01-31T23:00:00Z,2044-01-31T23:00:00Z,2054-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 11, '{2024-01-31,2035-01-31,2046-01-31,2057-01-31}', '{2024-01-31T23:00:00Z,2035-01-31T23:00:00Z,2046-01-31T23:00:00Z,2057-01-31T23:00:00Z}'),
  ('2024-01-31 18:00', 'yearly', 12, '{2024-01-31,2036-01-31,2048-01-31,2060-01-31}', '{2024-01-31T23:00:00Z,2036-01-31T23:00:00Z,2048-01-31T23:00:00Z,2060-01-31T23:00:00Z}')
-- repeat cases: end
;
select is((select count(*)::int from repeat_cases), 96, 'the table has each How often at 1 to 12, from two first dates');
create function pg_temp.case_name(c repeat_cases) returns text language sql immutable as $$
  select to_char(c.first_at, 'YYYY-MM-DD') || ' ' || c.frequency || ' ' || c.every;
$$;
select is((select string_agg(pg_temp.case_name(c), ', ') from repeat_cases c
           where (select array_agg(public.event_day_of_slot(c.first_at::date, c.frequency, c.every, n) order by n) from generate_series(0, 3) n) is distinct from c.days),
  null, 'each place in a series is on the table''s day');
select is((select string_agg(pg_temp.case_name(c), ', ') from repeat_cases c
           where (select array_agg(public.event_schedule_day(c.first_at, c.frequency, c.every, n) order by n) from generate_series(0, 3) n) is distinct from c.days),
  null, 'and so is each position in a schedule');
select is((select string_agg(pg_temp.case_name(c), ', ') from repeat_cases c
           where (select array_agg(d::date order by d) from generate_series(c.days[1]::timestamp, c.days[4]::timestamp, interval '1 day') d
                  where public.event_slot_of_day(c.first_at::date, c.frequency, c.every, d::date) is not null) is distinct from c.days
              or (select array_agg(public.event_slot_of_day(c.first_at::date, c.frequency, c.every, day) order by day) from unnest(c.days) day) <> array[0, 1, 2, 3]),
  null, 'no day between two of them has a place');
-- The cases the event's own dates disagree with the table on.
create function pg_temp.wrong_dates() returns text language plpgsql as $$
declare c repeat_cases; out text;
begin
  for c in select * from repeat_cases loop
    update public.events set start_time = c.first_at at time zone 'America/New_York',
      end_time = c.first_at at time zone 'America/New_York' + interval '1 hour', recurrence_frequency = c.frequency,
      recurrence_interval = c.every, recurrence_end_mode = 'count', recurrence_count = 4, recurrence_until = null
    where id = pg_temp.id('rule');
    if (select array_agg((select t.starts_at from public.event_date_times(pg_temp.id('rule'), day) t) order by day) from unnest(c.days) day)
         is distinct from c.starts
       or (select array_agg(d::date order by d) from generate_series(c.days[1]::timestamp, c.days[4]::timestamp + interval '40 days', interval '1 day') d
           where public.event_falls_on(pg_temp.id('rule'), d::date)) is distinct from c.days then
      out := concat_ws(', ', out, pg_temp.case_name(c));
    end if;
  end loop;
  return out;
end $$;
select is(pg_temp.wrong_dates(), null, 'an event has exactly those days, each at the same hour where the church is');

select is(pg_temp.days_of(pg_temp.at(0), 'weekly', 2, 'count', 4, null), '4: ' || pg_temp.first_days('14 days', 4),
  'every 2 weeks, 4 times, has 4 dates, the last 6 weeks after the first');
select is(pg_temp.days_of(pg_temp.at(0), 'monthly', 3, 'count', 4, null), '4: ' || pg_temp.first_days('3 months', 4),
  'every 3 months has one date in every third month');
select pg_temp.days_of(pg_temp.at(0), 'weekly', 1, 'count', 4, null);
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled) values
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'cancelled', pg_temp.at(1), pg_temp.id('rule'), pg_temp.at(1), true);
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date) values
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'moved', pg_temp.at(2) + interval '1 day', pg_temp.id('rule'), pg_temp.at(2));
select is((select string_agg((occurrence_date - pg_temp.day(0))::text || case when starts_at = pg_temp.at(2) + interval '1 day' then ' moved' else '' end, ', ' order by occurrence_date)
           from public.event_open_dates(pg_temp.id('rule'))), '0, 14 moved, 21', 'a cancelled date is left out, and a moved one keeps the day it stood on');

-- ── One person ──────────────────────────────────────────────────────────────
select pg_temp.event('one', null, 4, false);
select is(pg_temp.answer('sol', 'maybe', 'one', 1), '1', 'someone answered Maybe to one date');
select is(pg_temp.every('sol', array['sol'], 'yes', 'one'), '', 'they choose Going to every date');
select is(pg_temp.states('one'), 'sol* / sol* / sol* / sol*', 'every date shows it, the one with a Maybe too');
select is(pg_temp.read_as('sid', format('select count(*)::text from public.rsvps where event_id = %L', pg_temp.id('one'))), '4', 'and the group reads it in Who''s coming');
select is((select going from public.event_reply_counts(pg_temp.id('one'), pg_temp.day(0))), null, 'no count without a signed-in member');
select is(pg_temp.read_as('sid', format('select going::text from public.event_reply_counts(%L, %L)', pg_temp.id('one'), pg_temp.day(3))), '1', 'and it is in the count');
select is(pg_temp.answer('sol', 'no', 'one', 2), '1', 'they change one date');
select is(pg_temp.states('one'), 'sol* / sol* / ; no: sol / sol*', 'and only that date changes');
select is(pg_temp.answer('sol', null, 'one', 0), '1', 'clearing a date filled from every date');
select is(pg_temp.state('one', 0), 'sol*', 'changes nothing');
select is(pg_temp.answer('sol', null, 'one', 2), '1', 'clearing the one they changed');
select is(pg_temp.state('one', 2), 'sol*', 'puts it back');
select is(pg_temp.answer('sol', 'no', 'one', 2), '1', 'changed again');
select is(pg_temp.save('sol', array['sol'], null, 'one', 2), '1', 'and cleared through the household save');
select is(pg_temp.state('one', 2), 'sol*', 'it goes back too');
select is(pg_temp.answer('sol', 'no', 'one', 2), '1', 'and again');
select is(pg_temp.wrote('sol', format('delete from public.rsvps where event_id = %L and occurrence_date = %L', pg_temp.id('one'), pg_temp.day(2))), '0', 'and deleted directly');
select is(pg_temp.state('one', 2), 'sol*', 'it goes back as well');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 6 where id = %L', pg_temp.id('one'))), '1', 'the event gains 2 dates');
select is(pg_temp.states('one', 3, 6), 'sol* / sol* / sol* / ', 'and they show the answer');
select is(pg_temp.answer('sol', 'no', 'one', 2), '1', 'with one date changed');
select is(pg_temp.every('sol', array['sol'], null, 'one'), '', 'they clear the answer for every date');
select is(pg_temp.states('one', 0, 5), ' /  / ; no: sol /  /  / ', 'only the date they changed keeps an answer');
select is(pg_temp.answer('sol', null, 'one', 2), '1', 'cleared now');
select is(pg_temp.state('one', 2), '', 'it is gone');
select is(pg_temp.every('sol', array['sol'], 'yes', 'one'), '', 'Going to every date again');
select is(pg_temp.answer('sol', 'maybe', 'one', 1), '1', 'one date changed');
select is(pg_temp.every('sol', array['sol'], 'no', 'one'), '', 'then Can''t go to every date');
select is(pg_temp.states('one', 0, 5), '; no: sol* / ; no: sol* / ; no: sol* / ; no: sol* / ; no: sol* / ; no: sol*', 'shows on all of them');
select is(pg_temp.answer('sol', 'yes', 'one', 1), '1', 'one date changed to Going');
select is(pg_temp.answer('sol', null, 'one', 1), '1', 'and cleared');
select is(pg_temp.state('one', 1), '; no: sol*', 'is Can''t go again');

-- ── An event set to every 2 weeks ───────────────────────────────────────────
select pg_temp.event('fortnight', null, 3, false);
update public.events set recurrence_interval = 2 where id = pg_temp.id('fortnight');
select is(pg_temp.every('sol', array['sol'], 'yes', 'fortnight'), '', 'Going to every date of an event set to every 2 weeks');
select is(pg_temp.states('fortnight', 0, 5), 'sol* /  / sol* /  / sol* / ', 'shows on its 3 dates and on no week it skips');
select is(pg_temp.answer('sid', 'yes', 'fortnight', 2), '1', 'an answer for its second date saves');
select is(pg_temp.state('fortnight', 2), 'sid sol*', 'on that date');
select pg_temp.event('fortnight_spots', 5, 3, false);
update public.events set recurrence_interval = 2 where id = pg_temp.id('fortnight_spots');
select is(pg_temp.answer('sid', 'yes', 'fortnight_spots', 1), 'RC003', 'with a spot limit, an answer for a week it skips is refused');
select is(pg_temp.save('sid', array['sid'], 'yes', 'fortnight_spots', 1), 'RC003', 'through the household save too');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('fortnight_spots') and occurrence_date = pg_temp.day(1)), 0, 'and nothing is saved for it');
select is(pg_temp.answer('sid', 'yes', 'fortnight_spots', 2), '1', 'an answer for its second date takes a spot');

-- ── Reminders ───────────────────────────────────────────────────────────────
select pg_temp.event('remind', 1, 2, false);
select is(pg_temp.every('sid', array['sid'], 'yes', 'remind'), '', 'one person is Going to every date');
select is(pg_temp.every('sol', array['sol'], 'yes', 'remind'), '', 'one waits on every date');
select is(pg_temp.every('pat', array['pat'], 'no', 'remind'), '', 'and one can''t go');
set local role service_role;
select is((select string_agg(first_name, ' ') from public.event_notice_claim(pg_temp.id('org_a'), pg_temp.id('remind'), pg_temp.day(1), null, true, false, null, 100)), 'sid',
  'only the one Going with a spot is reminded');
reset role;

-- ── Dates that have ended ───────────────────────────────────────────────────
select pg_temp.event('past', null, 4);
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'past', array[1, 0, 1], pg_temp.said('first')), '', 'Going to every date with a note and counts');
select pg_temp.ends('past', 0);
select is(pg_temp.state('past', 0) || ', ' || pg_temp.notes('past', 0) || ', ' || pg_temp.sets('past', 0), 'henry* kit*, henry: first*, 1/0/1', 'one date ends');
create function pg_temp.ended() returns text language sql stable as $$
  select pg_temp.state('past', 0) || ', ' || pg_temp.notes('past', 0) || ', ' || pg_temp.sets('past', 0);
$$;
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'past', array[2, 0, 0], pg_temp.said('second')), '', 'the spouse is added, with new counts and a new note');
select is(pg_temp.ended(), 'henry* kit*, henry: first*, 1/0/1', 'the ended date keeps what it had');
select is(pg_temp.state('past', 1) || ', ' || pg_temp.notes('past', 1) || ', ' || pg_temp.sets('past', 1), 'chloe* henry* kit*, henry: second*, 2/0/0', 'the next one has the new ones');
select is(pg_temp.every('henry', array['henry', 'chloe', 'kit'], 'no', 'past'), '', 'then nobody can go');
select is(pg_temp.ended() || ' / ' || pg_temp.state('past', 1) || pg_temp.notes('past', 1) || pg_temp.sets('past', 1), 'henry* kit*, henry: first*, 1/0/1 / ; no: chloe* henry* kit*', 'it still does');
select is(pg_temp.every('henry', array['henry', 'chloe', 'kit'], null, 'past'), '', 'then the answers are cleared');
select is(pg_temp.ended() || ' / ' || pg_temp.state('past', 1), 'henry* kit*, henry: first*, 1/0/1 / ', 'and still does');
select is(pg_temp.answer('sol', 'maybe', 'past', 0), '1', 'an answer from before');
select is(pg_temp.every('sol', array['sol'], 'yes', 'past'), '', 'stays as it was');
select is(pg_temp.state('past', 0), 'henry* kit*; maybe: sol', 'on a date that ended');

-- ── The household ───────────────────────────────────────────────────────────
select pg_temp.event('homes', null, 3);
select is(pg_temp.answer('chloe', 'maybe', 'homes', 1), '1', 'the spouse answered one date Maybe');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'homes'), '', 'both Going to every date');
select is(pg_temp.states('homes', 0, 2), 'chloe* henry* / chloe* henry* / chloe* henry*', 'shows both on each date');
select is(pg_temp.totals('homes', 1), '2/2/0/0', 'and counts 2');
select is(pg_temp.household('henry', 'homes') || ' / ' || pg_temp.household('chloe', 'homes'), 'chloe yes, henry yes / chloe yes, henry yes', 'each reads both');
select is(pg_temp.answer('chloe', 'no', 'homes', 2), '1', 'the spouse changes one date');
select is(pg_temp.states('homes', 0, 2), 'chloe* henry* / chloe* henry* / henry*; no: chloe', 'and only theirs changes');
select is(pg_temp.every('henry', array['henry'], null, 'homes'), '', 'the member clears their own');
select is(pg_temp.states('homes', 0, 2) || ', ' || pg_temp.household('henry', 'homes'), 'chloe* / chloe* / ; no: chloe, chloe yes', 'the spouse stays');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'homes'), '', 'both again');
select is(pg_temp.answer('chloe', 'no', 'homes', 2), '1', 'with the spouse out on one date');
select is(pg_temp.every('henry', array['henry', 'chloe'], null, 'homes'), '', 'and clears both');
select is(pg_temp.states('homes', 0, 2), ' /  / ; no: chloe', 'the spouse''s own Can''t go stays');

-- ── What the writer says ────────────────────────────────────────────────────
select pg_temp.event('words', null, 3);
update public.events set ask_food_needs = true where id = pg_temp.id('words');
with asked as (
  insert into public.event_questions (org_id, event_id, kind, prompt, position, is_required) values
    (pg_temp.id('org_a'), pg_temp.id('words'), 'choice', 'Meal', 1, true),
    (pg_temp.id('org_a'), pg_temp.id('words'), 'short_answer', 'Song', 2, false) returning id, kind
), chosen as (
  insert into public.event_question_choices (org_id, question_id, label, position)
    select pg_temp.id('org_a'), id, l.label, l.n from asked, (values ('Soup', 1), ('Bread', 2)) l (label, n) where kind = 'choice' returning id, label
)
select set_config('ed.meal', (select id from asked where kind = 'choice')::text, true),
       set_config('ed.song', (select id from asked where kind = 'short_answer')::text, true),
       set_config('ed.soup', (select id from chosen where label = 'Soup')::text, true),
       set_config('ed.bread', (select id from chosen where label = 'Bread')::text, true);
-- A form for people with a note, a song, and food needs and a meal for each; others eat _others_meal.
create function pg_temp.form(_note text, _song text, _people jsonb, _others_meal int default null) returns text language sql as $$
  select format(', _saves_words => true, _note => %L, _short_answers => %L, _people => %L', _note,
      jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('song'), 'answer', _song)),
      (select jsonb_agg(jsonb_build_object('profile_id', pg_temp.id(p.key), 'food_needs', p.value ->> 0,
         'choices', jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('meal'), 'choice_id', nullif(p.value ->> 1, '')::text)))) from jsonb_each(_people) p))
    || coalesce(format(', _others_choices => %L', jsonb_build_array(jsonb_build_object('choice_id', pg_temp.id('soup'), 'people', _others_meal))), '');
$$;
-- What one date holds: "note | song | food needs | meals | others' meals".
create function pg_temp.told(_n int) returns text language sql stable as $$
  select concat_ws(' | ', pg_temp.notes('words', _n),
    (select string_agg(p.first_name || ' ' || a.answer || case when a.from_series then '*' else '' end, ', ' order by p.first_name) from public.event_short_answers a join public.profiles p on p.id = a.profile_id
      where a.event_id = pg_temp.id('words') and a.occurrence_date = pg_temp.day(_n)),
    (select string_agg(p.first_name || ' ' || coalesce(f.food_needs, '-'), ', ' order by p.first_name) from public.event_answer_food_needs f join public.profiles p on p.id = f.profile_id
      where f.event_id = pg_temp.id('words') and f.occurrence_date = pg_temp.day(_n)),
    (select string_agg(p.first_name || ' ' || c.label, ', ' order by p.first_name) from public.event_choice_answers a join public.profiles p on p.id = a.profile_id
       join public.event_question_choices c on c.id = a.choice_id where a.event_id = pg_temp.id('words') and a.occurrence_date = pg_temp.day(_n)),
    (select string_agg(o.people || ' ' || c.label, ', ') from public.event_others_choices o join public.event_answer_counts s on s.id = o.counts_id
       join public.event_question_choices c on c.id = o.choice_id where s.event_id = pg_temp.id('words') and s.occurrence_date = pg_temp.day(_n)));
$$;
select is(pg_temp.every('henry', array['henry'], 'yes', 'words'), 'EA001', 'a required question left out is refused');
select is(pg_temp.states('words', 0, 2) || (select count(*) from public.event_series_answers where event_id = pg_temp.id('words')), ' /  / 0', 'and nothing is saved');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'words', array[1, 0, 0],
    pg_temp.form('Hi', 'Hymn', jsonb_build_object('henry', jsonb_build_array('No nuts', pg_temp.id('soup')), 'kit', jsonb_build_array('No milk', pg_temp.id('bread'))))), 'EA002',
  'so is an other with no meal');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'words', array[1, 0, 0],
    pg_temp.form('Hi', 'Hymn', jsonb_build_object('henry', jsonb_build_array('No nuts', pg_temp.id('soup')), 'kit', jsonb_build_array('No milk', pg_temp.id('bread'))), 2)), 'EA003',
  'and more meals than others');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'words', array[1, 0, 0],
    pg_temp.form('Hi', 'Hymn', jsonb_build_object('henry', jsonb_build_array('No nuts', pg_temp.id('soup')), 'kit', jsonb_build_array('No milk', pg_temp.id('bread'))), 1)), '',
  'with all of it, it saves');
select is(pg_temp.told(0), 'henry: Hi* | henry Hymn* | henry No nuts, kit No milk | henry Soup, kit Bread | 1 Soup', 'and a date holds all of it');
select is(pg_temp.told(2), pg_temp.told(0), 'as does every other');
select is(pg_temp.read_as('lee', format('select sum(people)::text from public.event_choice_totals(%L, %L)', pg_temp.id('words'), pg_temp.day(1))), '3', 'the choice counts take in the other');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4 where id = %L', pg_temp.id('words'))), '1', 'a date is added');
select is(pg_temp.told(3) || ', ' || pg_temp.sets('words', 3), pg_temp.told(0) || ', 1/0/0', 'and holds the same');
select is(pg_temp.wrote('lee', format('update public.event_questions set is_required = true where id = %L', pg_temp.id('song'))), 'EQ001', 'the questions are locked as answered');
select is(pg_temp.wrote('henry', format(
    'select public.rsvp_answer_set(%L, %L, %L, ''yes'', ''Late'', ''[]'', %L)', pg_temp.id('words'), pg_temp.day(1), array[pg_temp.id('henry')],
    jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('henry'), 'food_needs', 'None')))), '1', 'one date gets another note and food needs');
select is(pg_temp.state('words', 1) || ', ' || pg_temp.told(1), 'henry kit*, henry: Late | henry Hymn* | henry None, kit No milk | henry Soup, kit Bread | 1 Soup',
  'that date alone, the other person''s staying');
select is(pg_temp.told(2), pg_temp.told(0), 'and no other');
select is(pg_temp.answer('henry', null, 'words', 1), '1', 'cleared there');
select is(pg_temp.state('words', 1) || ', ' || pg_temp.told(1), 'henry* kit*, ' || pg_temp.told(0), 'it is back to what every date has');
-- What an app sends for a form with the other person's fields, and the member's own food needs, left empty.
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'words', array[1, 0, 0],
    pg_temp.form('Hi', 'Hymn', jsonb_build_object('henry', jsonb_build_array('', pg_temp.id('soup')), 'kit', jsonb_build_array('', '')), 1)), '',
  'saved again with the other person''s fields empty');
select is(pg_temp.told(0), 'henry: Hi* | henry Hymn* | henry -, kit No milk | henry Soup, kit Bread | 1 Soup', 'a date keeps what they had, and the member''s own is cleared');
select is((select string_agg(p.first_name || ' ' || coalesce(f.food_needs, '-'), ', ' order by p.first_name) from public.event_series_food_needs f join public.profiles p on p.id = f.profile_id where f.event_id = pg_temp.id('words'))
    || ' | ' || (select string_agg(p.first_name || ' ' || c.label, ', ' order by p.first_name) from public.event_series_choice_answers a join public.profiles p on p.id = a.profile_id join public.event_question_choices c on c.id = a.choice_id where a.event_id = pg_temp.id('words')),
  'henry -, kit No milk | henry Soup, kit Bread', 'as does the answer for every date');
select is(pg_temp.every('henry', array['henry', 'kit'], 'no', 'words'), '', 'neither can go');
select is(pg_temp.told(0) || pg_temp.sets('words', 0) || pg_temp.every_sets('words')
    || (select count(*) from public.event_series_notes where event_id = pg_temp.id('words'))
    || (select count(*) from public.event_series_food_needs where event_id = pg_temp.id('words')), '00', 'and nothing said stays');

select pg_temp.event('note', null, 3, false);
select is(pg_temp.wrote('henry', format('select public.rsvp_answer_set(%L, %L, %L, ''no'', ''Away'')', pg_temp.id('note'), pg_temp.day(1), array[pg_temp.id('henry')])), '1',
  'the member has an answer and a note of their own on one date');
select is(pg_temp.every('henry', array['chloe'], 'yes', 'note', null, pg_temp.said('For Chloe')), '', 'and answers every date for only their spouse');
select is(pg_temp.states('note', 0, 2), 'chloe* / chloe*; no: henry / chloe*', 'their own answer stays');
select is(pg_temp.notes('note', 0) || ' / ' || pg_temp.notes('note', 1), 'henry: For Chloe* / henry: For Chloe*', 'and the new note is on every date');
select is(pg_temp.household('henry', 'note'), 'chloe yes', 'the member has no answer for every date');
select is(pg_temp.read_as('chloe', format('select count(*)::text from public.event_answer_notes where event_id = %L', pg_temp.id('note')))
    || pg_temp.read_as('chloe', format('select count(*)::text from public.event_series_notes where event_id = %L', pg_temp.id('note'))), '00', 'the spouse can''t read it');
select is(pg_temp.read_as('henry', format('select count(*)::text from public.event_answer_notes where event_id = %L', pg_temp.id('note')))
    || pg_temp.read_as('henry', format('select note from public.event_series_notes where event_id = %L', pg_temp.id('note'))), '3For Chloe', 'the member can');
select is(pg_temp.read_as('cohost', format('select count(*)::text from public.event_answer_notes where event_id = %L', pg_temp.id('note'))), '3', 'and a host');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4 where id = %L', pg_temp.id('note'))), '1', 'a later date');
select is(pg_temp.notes('note', 3), 'henry: For Chloe*', 'has it too');
select is(pg_temp.every('chloe', array['chloe'], 'yes', 'note', null, pg_temp.said('Mine')), '', 'the spouse saves a note of their own');
select is(pg_temp.notes('note', 0), 'chloe: Mine*, henry: For Chloe*', 'and hosts have both');
select pg_temp.ends('note', 0);
select is(pg_temp.every('henry', array['chloe'], null, 'note'), '', 'the spouse''s answer is cleared');
select is(pg_temp.notes('note', 1) || pg_temp.notes('note', 2), '', 'both notes leave the coming dates');
select is(pg_temp.notes('note', 0), 'chloe: Mine*, henry: For Chloe*', 'and stay where it ended');

select pg_temp.event('shared', null, 3, false);
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'shared', null, pg_temp.said('Both')), '', 'a note for two');
select is(pg_temp.every('henry', array['henry'], null, 'shared'), '', 'the writer clears only their own answer');
select is(pg_temp.state('shared', 0) || ', ' || pg_temp.notes('shared', 0), 'chloe*, henry: Both*', 'the note stays beside the other''s');
select is(pg_temp.every('henry', array['chloe'], 'yes', 'shared'), '', 'one tap');
select is(pg_temp.notes('shared', 0), 'henry: Both*', 'changes no note');
select is(pg_temp.wrote('henry', format('select public.rsvp_answer_set(%L, %L, %L, ''yes'')', pg_temp.id('shared'), pg_temp.day(1), array[pg_temp.id('chloe')])), '1', 'saved empty for one date');
select is(pg_temp.notes('shared', 1) || pg_temp.notes('shared', 2), 'henry: Both*', 'it is off for that date only');
select is(pg_temp.save('henry', array['chloe'], null, 'shared', 1), '1', 'that date cleared');
select is(pg_temp.state('shared', 1) || ', ' || pg_temp.notes('shared', 1), 'chloe*, henry: Both*', 'it is back');
select is(pg_temp.every('henry', array['chloe'], 'yes', 'shared', null, pg_temp.said(' ')), '', 'the form saved empty');
select is(pg_temp.notes('shared', 0) || (select count(*) from public.event_series_written_for where event_id = pg_temp.id('shared')), '0', 'deletes it');

-- ── Counts and childcare ────────────────────────────────────────────────────
select pg_temp.event('counts', null, 3);
select is(pg_temp.save('henry', array['henry'], 'yes', 'counts', 1, array[1, 0, 0]), '1', 'one date has 1 other');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'counts', array[1, 1, 3]), 'HC002', 'childcare for more kids than are coming is refused');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'counts', array[4, 2, 0]), 'HC001', 'and more others than the event allows');
select is(pg_temp.state('counts', 0) || pg_temp.every_sets('counts'), '', 'with nothing saved');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'counts', array[1, 1, 2]), '', 'childcare for the 2 that are');
select is(pg_temp.totals('counts', 0) || ' ' || pg_temp.totals('counts', 1), '2/2/2/2 2/2/2/2', 'every date''s totals have them, the one with counts too');
select is(pg_temp.save('henry', array['henry', 'kit'], 'yes', 'counts', 1, array[1, 0, 0]), '1', 'one date gets fewer');
select is(pg_temp.sets('counts', 0) || ' ' || pg_temp.sets('counts', 1), '1/1/2 1/0/0', 'and no other date');
select is(pg_temp.save('henry', array['henry', 'kit'], null, 'counts', 1), '1', 'cleared there');
select is(pg_temp.sets('counts', 1), '1/1/2', 'it has the counts for every date again');
select is(pg_temp.save('henry', array['henry', 'kit'], 'yes', 'counts', 1, array[1, 0, 0]), '1', 'fewer again');
select is(pg_temp.save('henry', array['kit'], null, 'counts', 1), '1', 'and only the kid''s cleared');
select is(pg_temp.state('counts', 1) || ' ' || pg_temp.sets('counts', 1), 'henry kit* 1/0/0', 'the counts stay with the Going of their own');
select is(pg_temp.save('henry', array['henry'], null, 'counts', 1), '1', 'then that');
select is(pg_temp.sets('counts', 1), '1/1/2', 'and they go back');
select is(pg_temp.wrote('lee', format('update public.events set allow_others = false, others_limit = 1 where id = %L', pg_temp.id('counts'))), '1', 'the host stops asking for others');
select is(pg_temp.limit_to('counts', 1), '1', 'and sets a limit');
select is(pg_temp.states('counts', 0, 2), 'henry* kit* / henry* kit* / henry* kit*', 'everyone keeps their spot');
select is(pg_temp.answer('henry', 'no', 'counts', 0), '1', 'one date can change');
select is(pg_temp.answer('henry', null, 'counts', 0), '1', 'and be cleared');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4 where id = %L', pg_temp.id('counts'))), '1', 'a date can be added');
select is(pg_temp.sets('counts', 3), '1/1/2', 'the saved counts going with it');
select is(pg_temp.every('henry', array['kit'], null, 'counts'), '', 'the kid''s answer is cleared');
select is(pg_temp.every_sets('counts') || ' ' || pg_temp.sets('counts', 1), '1/1/1 1/1/1', 'childcare drops to the kid still coming, and the others stay');
select is(pg_temp.every('henry', array['henry'], 'no', 'counts'), '', 'the last one can''t go');
select is(pg_temp.every_sets('counts') || pg_temp.sets('counts', 1), '', 'and no counts are left');

-- ── Full dates ──────────────────────────────────────────────────────────────
select pg_temp.event('full', 3, 3, false);
select pg_temp.crowd('full', 3, 1);
select is(pg_temp.every('dana', array['dana', 'ramon'], 'yes', 'full'), '', 'two people go to every date, and one is full');
select is(pg_temp.states('full', 0, 2), 'dana* ramon* /  | 1 dana*+ramon* / dana* ramon*', 'they wait there together');
select is(pg_temp.read_as('dana', format('select string_agg(first_name || "position" || from_series, '' '' order by first_name) from public.my_waiting_positions(array[%L::uuid])', pg_temp.id('full'))),
  'dana1true ramon1true', 'and read their number, and where it came from');
select is(pg_temp.answer('dana', null, 'full', 1), '1', 'clearing there');
select is(pg_temp.answer('n1', 'no', 'full', 1), '1', 'or one spot opening');
select is(pg_temp.state('full', 1), ' | 1 dana*+ramon*', 'moves nobody');
select is(pg_temp.answer('n2', 'no', 'full', 1), '1', 'a second spot');
select is(pg_temp.state('full', 1) || ', ' || pg_temp.notices('full'), 'dana* ramon*, dana>dana, ramon>ramon', 'lets in both, and both are told');
select is(pg_temp.answer('sol', 'yes', 'full', 1), '1', 'someone behind them');
select is(pg_temp.every('dana', array['dana', 'ramon'], null, 'full'), '', 'they clear it');
select is(pg_temp.states('full', 0, 2), ' / sol / ', 'their spots go to the next');
select is(pg_temp.every('dana', array['dana', 'ramon', 'sam'], 'yes', 'full'), '', 'choosing it again');
select is(pg_temp.state('full', 1), 'sol | 1 dana*+ramon*+sam*', 'is a new answer, and waits');
select is(pg_temp.notices('full') !~ 'sam', true, 'with nobody told');

select pg_temp.event('beside', 10, 2);
select pg_temp.crowd('beside', 8, 0);
select is(pg_temp.answer('henry', 'yes', 'beside', 0), '1', '1 spot left on a date the member is Going to');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'beside'), '', 'they choose their spouse too');
select is(pg_temp.state('beside', 0), 'chloe* henry*', 'and both are Going');
select is(pg_temp.every('henry', array['henry', 'chloe', 'kit'], 'yes', 'beside', array[0, 0, 1]), '', 'then a kid, with childcare');
select is(pg_temp.state('beside', 0), 'chloe* henry* | 1 kit*', 'who waits, and they keep their spots');
select is(pg_temp.totals('beside', 0) || ' ' || pg_temp.sets('beside', 0) || ' ' || pg_temp.totals('beside', 1), '10/10/0/0 0/0/0 3/2/1/1', 'childcare counts the kid only where they have a spot');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'beside', 0, array[0, 0, 0]), '1', 'a change there that leaves childcare as it was');
select is(pg_temp.answer('n1', 'no', 'beside', 0), '1', 'a spot opens');
select is(pg_temp.state('beside', 0) || ' ' || pg_temp.sets('beside', 0), 'chloe henry kit 0/0/1', 'the kid moves in and is counted');
select is(pg_temp.notices('beside'), 'kit>chloe, kit>henry', 'and their household is told, not the kid');

select pg_temp.event('asked', 10, 2);
select pg_temp.crowd('asked', 8, 0);
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'asked', array[0, 0, 1]), '', 'a parent and kid fill a date');
select is(pg_temp.save('henry', array['henry', 'kit', 'kim'], 'yes', 'asked', 0, array[0, 0, 2]), '1', 'and add a second kid there, with childcare');
select is(pg_temp.state('asked', 0) || ' ' || pg_temp.sets('asked', 0), 'henry kit | 1 kim 0/0/1', 'who waits, and the saved childcare is 1');
select is(pg_temp.answer('n1', 'no', 'asked', 0), '1', 'when a spot opens');
select is(pg_temp.sets('asked', 0), '0/0/1', 'it stays what the household saved');

select pg_temp.event('waits', 1, 2);
select pg_temp.crowd('waits', 1, 0);
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'waits', array[0, 0, 1]), '', 'a parent and kid wait with childcare');
select is(pg_temp.state('waits', 0) || ' ' || pg_temp.sets('waits', 0) || ' ' || pg_temp.totals('waits', 0), ' | 1 henry*+kit* 0/0/1 1/1/0/0', 'saved, and in no total');
select is(pg_temp.save('henry', array['kit'], 'no', 'waits', 0), '1', 'the kid can''t go');
select is(pg_temp.sets('waits', 0), '0/0/0', 'and the saved childcare drops');
select is(pg_temp.save('henry', array['kit'], null, 'waits', 0), '1', 'cleared');
select is(pg_temp.state('waits', 0) || ' ' || pg_temp.sets('waits', 0), ' | 1 henry* | 2 kit* 0/0/1', 'the kid is a new answer behind the parent');
select is(pg_temp.limit_to('waits', 4), '1', 'the limit goes up');
select is(pg_temp.state('waits', 0) || ' ' || pg_temp.totals('waits', 0), 'henry* kit* 3/2/1/1', 'and they are in, and counted');

-- ── Someone of the household already on the list ────────────────────────────
select pg_temp.event('line', 2, 2, false);
select pg_temp.crowd('line', 2, 0);
select is(pg_temp.answer('sol', 'yes', 'line', 0), '1', 'one waits');
select is(pg_temp.answer('dana', 'yes', 'line', 0), '1', 'then the member, on their own answer');
select is(pg_temp.every('dana', array['dana'], 'yes', 'line'), '', 'who goes to every date');
select is(pg_temp.state('line', 0), ' | 1 sol | 2 dana*', 'and keeps their number');
select is(pg_temp.every('dana', array['dana', 'ramon'], 'yes', 'line'), '', 'with their spouse');
select is(pg_temp.state('line', 0), ' | 1 sol | 2 dana* | 3 ramon*', 'who is an answer of their own');
select is(pg_temp.answer('dana', 'yes', 'line', 0), '1', 'tapping Going there');
select is(pg_temp.state('line', 0), ' | 1 sol | 2 dana | 3 ramon*', 'keeps the number');
select is(pg_temp.answer('sol', 'no', 'line', 0), '1', 'the one in front leaves');
select is(pg_temp.answer('n1', 'no', 'line', 0), '1', 'and a spot opens');
select is(pg_temp.state('line', 0) || ', ' || pg_temp.notices('line'), 'dana | 1 ramon*; no: sol, dana>dana', 'the member moves in alone');
select is(pg_temp.answer('n2', 'no', 'line', 0), '1', 'the next spot');
select is(pg_temp.state('line', 0) || ', ' || pg_temp.notices('line'), 'dana ramon*; no: sol, dana>dana, ramon>ramon', 'is the spouse''s');
select pg_temp.crowd('line', 2, 1);
select is(pg_temp.every('dana', array['dana', 'ramon'], null, 'line'), '', 'cleared');
select pg_temp.crowd('line', 2, 1);
select is(pg_temp.answer('dana', 'yes', 'line', 1), '1', 'the member waits on their own answer');
select is(pg_temp.every('dana', array['ramon', 'sam'], 'yes', 'line'), '', 'and answers every date for the others only');
select is(pg_temp.state('line', 1), ' | 1 dana | 2 ramon* | 3 sam*', 'who each wait alone behind them');
select is(pg_temp.answer('ramon', 'no', 'line', 1), '1', 'Can''t go leaves the list');
select is(pg_temp.state('line', 1), ' | 1 dana | 2 sam*; no: ramon', 'at once');
select is(pg_temp.answer('ramon', null, 'line', 1), '1', 'and cleared');
select is(pg_temp.state('line', 1), ' | 1 dana | 2 sam* | 3 ramon*', 'is on it again, at the end');
select is(pg_temp.answer('n1', 'no', 'line', 1), '1', 'a spot opens');
select is(pg_temp.answer('ramon', 'no', 'line', 1), '1', 'Can''t go once more');
select is(pg_temp.save('dana', array['sam'], 'no', 'line', 1), '1', 'for both');
select is(pg_temp.answer('n2', 'no', 'line', 1), '1', 'with one spot free');
select is(pg_temp.answer('ramon', null, 'line', 1), '1', 'cleared');
select is(pg_temp.state('line', 1), 'dana ramon*; no: sam', 'it has the spot');

-- ── Others coming that don't fit ────────────────────────────────────────────
select pg_temp.event('rise', 10, 3);
select pg_temp.crowd('rise', 7, 0);
select pg_temp.crowd('rise', 8, 1);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'rise', 0, array[0, 0, 0]), '1', 'a household holds 2 spots with 1 left');
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'rise', 1, array[0, 0, 0]), '1', 'and 2 with none left');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'rise', array[2, 0, 0]), '0:1 1:0', 'Going to every date with 2 others names both dates and the spots left');
select is(pg_temp.sets('rise', 0) || ' ' || pg_temp.sets('rise', 1) || ' ' || pg_temp.sets('rise', 2), '0/0/0 0/0/0 2/0/0', 'they keep what they had, and the other date has 2');
select is(pg_temp.states('rise', 0, 2), 'chloe* henry* / chloe* henry* / chloe* henry*', 'and every date is filled');
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'rise', 1, array[1, 0, 0]), 'SP001:0', 'one more other there is refused');
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'rise', 0, array[2, 0, 0]), 'SP001:1', 'as are 2 where 1 fits');
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'rise', 0, array[1, 0, 0]), '1', '1 fits');
select is(pg_temp.save('chloe', array['chloe'], null, 'rise', 0), '1', 'and cleared, 2 still do not');
select is(pg_temp.state('rise', 0) || ' ' || pg_temp.sets('rise', 0), 'chloe* henry* 1/0/0', 'so the date keeps what it has');

-- What a date refused stays refused when the dates are filled again.
select pg_temp.event('refused', 10, 3);
select pg_temp.crowd('refused', 9, 0);
select is(pg_temp.answer('henry', 'yes', 'refused', 0), '1', 'one person has the last spot, with no counts');
select is(pg_temp.every('henry', array['henry'], 'yes', 'refused', array[2, 0, 0]), '0:0', 'and goes to every date with 2 others');
select pg_temp.answer('n' || n, null, 'refused', 0) from generate_series(1, 5) n;
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4 where id = %L', pg_temp.id('refused'))), '1', '5 spots open, and a later date is added');
select is(pg_temp.state('refused', 0) || pg_temp.sets('refused', 0) || ', ' || pg_temp.sets('refused', 3), 'henry*, 2/0/0', 'the date that refused them still has none, and the added one has 2');

-- A fill refuses others without failing the host's change: the people who
-- answered earlier take the free spots first.
select pg_temp.event('back_on', 3, 3);
select is(pg_temp.answer('henry', 'yes', 'back_on', 1), '1', 'someone is Going to one date');
select is(pg_temp.pauses('back_on', 1), '1', 'which stops taking replies');
select is(pg_temp.every('sid', array['sid'], 'yes', 'back_on') || pg_temp.every('sol', array['sol'], 'yes', 'back_on')
  || pg_temp.every('chloe', array['chloe'], 'yes', 'back_on', array[1, 0, 0]), '', 'two others, then their spouse with 1 other, go to every date');
select pg_temp.saved_in_order('back_on', array['sid', 'sol', 'chloe']);
select is(pg_temp.asks_again('back_on'), '1', 'the host turns RSVPs back on');
select is(pg_temp.state('back_on', 1) || ', ' || pg_temp.sets('back_on', 1), 'henry sid* sol* | 1 chloe*, ', 'the date is filled in order, with no others');

select pg_temp.event('restored', 3, 3);
select is(pg_temp.answer('henry', 'yes', 'restored', 1), '1', 'the same');
select is(pg_temp.pauses('restored', 1), '1', 'on a date');
update public.events set is_rsvp_enabled = true, is_cancelled = true where series_id = pg_temp.id('restored');
select is(pg_temp.every('sid', array['sid'], 'yes', 'restored') || pg_temp.every('sol', array['sol'], 'yes', 'restored')
  || pg_temp.every('chloe', array['chloe'], 'yes', 'restored', array[1, 0, 0]), '', 'that is cancelled');
select pg_temp.saved_in_order('restored', array['sid', 'sol', 'chloe']);
select is(pg_temp.wrote('lee', format('delete from public.events where series_id = %L', pg_temp.id('restored'))), '1', 'the host restores it');
select is(pg_temp.state('restored', 1) || ', ' || pg_temp.sets('restored', 1), 'henry sid* sol* | 1 chloe*, ', 'and it is filled the same way');

select pg_temp.event('there_and_back', 3, 3);
select is(pg_temp.every('sid', array['sid'], 'yes', 'there_and_back') || pg_temp.every('sol', array['sol'], 'yes', 'there_and_back'), '', 'two people go to every date');
select is(pg_temp.answer('henry', 'yes', 'there_and_back', 1), '1', 'one to a single date');
select is(pg_temp.every('chloe', array['chloe'], 'yes', 'there_and_back', array[1, 0, 0]), '1:0', 'whose spouse''s other does not fit there');
select pg_temp.saved_in_order('there_and_back', array['sid', 'sol', 'chloe']);
create function pg_temp.moves_by(_event text, _by interval) returns text language sql as $$
  select pg_temp.wrote('lee', format('update public.events set start_time = start_time + %1$L::interval, end_time = end_time + %1$L::interval where id = %2$L', _by, pg_temp.id(_event)));
$$;
select is(pg_temp.moves_by('there_and_back', '1 day') || pg_temp.moves_by('there_and_back', '-1 day'), '11', 'the host moves the event a day, and back');
select is(pg_temp.states('there_and_back', 0, 1) || ', ' || pg_temp.sets('there_and_back', 1), 'sid* sol* | 1 chloe* / henry sid* sol* | 1 chloe*, ', 'and every date is filled');

-- A household with a spot that gains only a Can't go has its others weighed too, in its turn.
select pg_temp.event('nobody_new', 4, 2);
select is(pg_temp.answer('henry', 'yes', 'nobody_new', 1), '1', 'someone is Going to one date');
select is(pg_temp.pauses('nobody_new', 1), '1', 'which stops taking replies');
select is(pg_temp.every('sid', array['sid'], 'yes', 'nobody_new', array[1, 0, 0]) || pg_temp.every('chloe', array['chloe'], 'no', 'nobody_new'), '', 'one goes with 1 other, and the spouse can''t');
insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status) values (pg_temp.id('org_a'), pg_temp.id('nobody_new'), pg_temp.id('grp'), pg_temp.id('henry'), 'yes');
insert into public.event_series_counts (org_id, event_id, family_id, others_adults) values (pg_temp.id('org_a'), pg_temp.id('nobody_new'), pg_temp.id('house'), 2);
select pg_temp.saved_in_order('nobody_new', array['sid']);
select is(pg_temp.asks_again('nobody_new'), '1', 'RSVPs come back on');
select is(pg_temp.state('nobody_new', 1) || ', ' || pg_temp.sets('nobody_new', 1), 'henry sid*; no: chloe*, 1/0/0', 'and 2 more others are not let past the limit');

-- ── A limit set later, and dates added under it ─────────────────────────────
select pg_temp.event('later', null, 2);
select pg_temp.every('n' || n, array['n' || n], 'yes', 'later') from generate_series(1, 6) n;
select is(pg_temp.every('dana', array['dana'], 'yes', 'later', array[1, 0, 0]), '', '8 people are Going to every date');
-- One transaction has one now(), so the order they answered in is set here.
update public.event_series_answers a set created_at = now() - interval '1 hour' + interval '1 minute' * case p.first_name when 'dana' then 9 else substr(p.first_name, 2)::int end
  from public.profiles p where p.id = a.profile_id and a.event_id = pg_temp.id('later');
select is(pg_temp.every('n1', array['n1'], 'yes', 'later'), '', 'the first saves Going again');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 5, recurrence_count = 3 where id = %L', pg_temp.id('later'))), '1', 'one save sets a limit of 5 and adds a date');
select is(pg_temp.totals('later', 0) || ' ' || pg_temp.totals('later', 1), '7/8/0/0 7/8/0/0', 'all 8 stay on the dates it had');
select is((select string_agg(p.first_name || coalesce(r.waiting_order::text, ''), ' ' order by p.first_name)
           from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = pg_temp.id('later') and r.occurrence_date = pg_temp.day(2)),
  'dana2 n1 n2 n3 n4 n5 n61', 'the added one is given in the order they answered');
select is(pg_temp.every('n1', array['n1'], null, 'later'), '', 'the first clears theirs');
select is(pg_temp.every('n1', array['n1'], 'yes', 'later'), '', 'and answers again');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4 where id = %L', pg_temp.id('later'))), '1', 'another date');
select is((select string_agg(p.first_name || coalesce(r.waiting_order::text, ''), ' ' order by p.first_name)
           from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = pg_temp.id('later') and r.occurrence_date = pg_temp.day(3)),
  'dana1 n12 n2 n3 n4 n5 n6', 'has them last');
-- A spouse who answers later comes after whoever answered in between.
select pg_temp.event('between', null, 1);
select is(pg_temp.every('henry', array['henry'], 'yes', 'between') || pg_temp.every('sol', array['sol'], 'yes', 'between') || pg_temp.every('chloe', array['chloe'], 'yes', 'between'), '', 'one of a household, someone else, then the spouse');
select pg_temp.saved_in_order('between', array['henry', 'sol', 'chloe']);
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 2, recurrence_count = 2 where id = %L', pg_temp.id('between'))), '1', 'one save sets a limit of 2 and adds a date');
select is(pg_temp.state('between', 1), 'henry* sol* | 1 chloe*', 'where the spouse waits');
create function pg_temp.everything(_event text) returns text language sql stable as $$
  select md5(concat((select string_agg(r::text, ',' order by r.id) from public.rsvps r where r.event_id = pg_temp.id(_event)),
    (select string_agg(c::text, ',' order by c.id) from public.event_answer_counts c where c.event_id = pg_temp.id(_event)),
    (select string_agg(n::text, ',' order by n.id) from public.event_answer_notes n where n.event_id = pg_temp.id(_event))));
$$;
select set_config('ed.before', pg_temp.everything('later'), true);
select private.event_series_fill_all();
select is(pg_temp.everything('later'), current_setting('ed.before'), 'filling again changes nothing');

select pg_temp.event('fill', 3, 2);
select is(pg_temp.every('henry', array['henry'], 'yes', 'fill', array[2, 0, 0]), '', 'the member brings 2 others to every date');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 3, is_rsvp_enabled = false where id = %L', pg_temp.id('fill'))), '1', 'a date is added while RSVPs are off');
select is(pg_temp.state('fill', 2), '', 'and stays empty');
update public.events set is_rsvp_enabled = true, spot_limit = null where id = pg_temp.id('fill');
select is(pg_temp.state('fill', 2) || ' ' || pg_temp.sets('fill', 2), 'henry* 2/0/0', 'until it asks again');
-- A date the household already has a spot on through an answer of its own.
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('fill'), pg_temp.id('chloe'), 'yes', pg_temp.day(3));
select pg_temp.crowd('fill', 1, 3);
select is(pg_temp.wrote('lee', format('update public.events set recurrence_count = 4, spot_limit = 3 where id = %L', pg_temp.id('fill'))), '1', 'an added day where the spouse has a spot and 1 is left');
select is(pg_temp.state('fill', 3) || pg_temp.sets('fill', 3), 'chloe henry*', 'gets no others');

-- The nightly job, for an event that never ends.
select pg_temp.event('nightly', null, null, false, -200);
select is(pg_temp.every('sol', array['sol'], 'yes', 'nightly'), '', 'an event with no end');
select is((select count(*) from public.rsvps where event_id = pg_temp.id('nightly')), (select count(*) from public.event_open_dates(pg_temp.id('nightly'))), 'is filled for 2 years');
-- As if the last weeks had not come into the window yet.
set local session_replication_role = replica;
delete from public.rsvps where event_id = pg_temp.id('nightly') and occurrence_date > pg_temp.day(90);
set local session_replication_role = origin;
select private.event_series_fill_all();
select is((select count(*) from public.rsvps where event_id = pg_temp.id('nightly') and from_series), (select count(*) from public.event_open_dates(pg_temp.id('nightly'))), 'and the job fills what came into it');
select is((select schedule || ' ' || command from cron.job where jobname = 'fill-every-date-answers-nightly'), '0 8 * * * select private.event_series_fill_all()', 'each night');

-- ── A host changes the dates ────────────────────────────────────────────────
select pg_temp.event('moves', null, 3, false);
select is(pg_temp.every('sol', array['sol'], 'yes', 'moves'), '', 'Going to every date');
select is(pg_temp.answer('sid', 'yes', 'moves', 1), '1', 'and someone to one');
select is(pg_temp.wrote('lee', format('update public.events set start_time = start_time + interval ''1 day'', end_time = end_time + interval ''1 day'' where id = %L', pg_temp.id('moves'))), '1', 'every date moves a day');
select is((select string_agg((r.occurrence_date - pg_temp.day(0)) || ' ' || p.first_name, ', ' order by r.occurrence_date, p.first_name) from public.rsvps r join public.profiles p on p.id = r.user_id where r.event_id = pg_temp.id('moves')),
  '1 sol, 8 sid, 8 sol, 15 sol', 'the answers for every date move along, and so does the other');
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_rsvp_enabled) values
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'edited', pg_temp.at(5), pg_temp.id('moves'), pg_temp.at(0) + interval '1 day', true);
select is(pg_temp.answer('sol', 'no', 'moves', 1), '1', 'a day it no longer falls on');
update public.events set recurrence_frequency = null, recurrence_end_mode = null, recurrence_count = null where id = pg_temp.id('moves');
select is((select count(*) from public.event_series_answers where event_id = pg_temp.id('moves')) || ' ' || (select string_agg(r.status || r.from_series, ' ') from public.rsvps r where r.event_id = pg_temp.id('moves') and r.user_id = pg_temp.id('sol') and r.occurrence_date = pg_temp.day(0) + 1),
  '0 yesfalse', 'an event that stops repeating leaves each person their own answer');

-- A date that takes no replies while the answers for every date change.
select pg_temp.event('paused', null, 3);
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'paused', array[1, 0, 0], pg_temp.said('Old')), '', 'two of a household with 1 other');
select is(pg_temp.answer('sol', 'maybe', 'paused', 1), '1', 'someone says Maybe to one date');
insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_rsvp_enabled) values
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'paused', pg_temp.at(1), pg_temp.at(1) + interval '1 hour', pg_temp.id('paused'), pg_temp.at(1), false);
select is(pg_temp.every('henry', array['henry'], 'yes', 'paused', array[2, 0, 0], pg_temp.said('New')), '', 'one saves again with 2 while that date takes no replies');
select is(pg_temp.every('sol', array['sol'], 'yes', 'paused'), '', 'and the other is Going to every date');
update public.events set is_rsvp_enabled = true where series_id = pg_temp.id('paused');
select is(pg_temp.state('paused', 1), 'chloe* henry* sol*', 'when it takes replies again, the old Maybe is gone');
select is(pg_temp.sets('paused', 1) || ' ' || pg_temp.notes('paused', 1), '2/0/0 henry: New*', 'and it has the others and the note saved last');
select is(pg_temp.sets('paused', 0) || ' ' || pg_temp.notes('paused', 0), pg_temp.sets('paused', 1) || ' ' || pg_temp.notes('paused', 1), 'as every other date does');

select pg_temp.event('paused_kept', null, 3);
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'paused_kept', array[1, 0, 0]), '', 'two of a household with 1 other');
select is(pg_temp.answer('chloe', 'no', 'paused_kept', 1), '1', 'one can''t go to one date');
select is(pg_temp.pauses('paused_kept', 1), '1', 'which then takes no replies');
select is(pg_temp.every('chloe', array['chloe'], 'yes', 'paused_kept'), '', 'and they are Going to every date again');
select is(pg_temp.sets('paused_kept', 1), '1/0/0', 'the others stay with the one still Going there');

-- A Going there keeps its spot, from every date or not.
select pg_temp.event('held', 2, 3);
select is(pg_temp.every('dana', array['dana'], 'yes', 'held', array[0, 0, 0], pg_temp.said('Old')) || pg_temp.every('sol', array['sol'], 'yes', 'held') || pg_temp.every('sid', array['sid'], 'yes', 'held'), '', 'two have the spots on every date, and one waits');
select is(pg_temp.answer('dana', 'yes', 'held', 2) || pg_temp.pauses('held', 1) || pg_temp.pauses('held', 2), '111', 'two dates stop taking replies, one with an answer of its own');
select is(pg_temp.every('dana', array['dana', 'ramon'], 'yes', 'held', null, pg_temp.said('New')), '', 'the first saves again, with their spouse');
select is(pg_temp.states('held', 1, 2), 'dana* sol* | 1 sid* / dana* sol* | 1 sid*', 'nobody new is added to a date that takes no replies');
select is(pg_temp.asks_again('held'), '2', 'they take replies again');
select is(pg_temp.states('held', 0, 2), 'dana* sol* | 1 sid* | 2 ramon* / dana* sol* | 1 sid* | 2 ramon* / dana* sol* | 1 sid* | 2 ramon*', 'the spots are where they were, and the spouse waits');
select is(pg_temp.notes('held', 1) || ' ' || pg_temp.notes('held', 2) || pg_temp.notices('held'), 'dana: New* dana: New*', 'with the note saved last, and nobody told of a spot');
update public.events set is_rsvp_enabled = false where series_id = pg_temp.id('held');
select is(pg_temp.every('sid', array['sid'], 'yes', 'held', array[1, 0, 0]), '', 'the one who waits saves again with 1 other');
select is(pg_temp.every('sol', array['sol'], 'yes', 'held', array[2, 0, 0]), '0:0 1:0 2:0', 'and one with a spot with 2, which fit nowhere');
select is(pg_temp.asks_again('held'), '2', 'once more');
select is(pg_temp.states('held', 1, 2), 'dana* sol* | 1 sid* | 2 ramon* / dana* sol* | 1 sid* | 2 ramon*', 'every spot and number stays');
select is((select string_agg(coalesce(p.first_name, 'reyes') || c.others_adults, ' ' order by coalesce(p.first_name, 'reyes')) from public.event_answer_counts c left join public.profiles p on p.id = c.profile_id
           where c.event_id = pg_temp.id('held') and c.occurrence_date = pg_temp.day(1)), 'reyes0 sid1', 'and only the one who waits brings more');
update public.events set is_rsvp_enabled = false where series_id = pg_temp.id('held');
select is(pg_temp.every('sol', array['sol'], 'no', 'held'), '', 'Can''t go to every date');
select is(pg_temp.asks_again('held'), '2', 'while they take no replies');
select is(pg_temp.state('held', 1), 'dana* ramon* | 1 sid*; no: sol*', 'gives up the spot there too, to the first who fits');

-- A whole group's answers move within one request, which gets 8 seconds. This
-- allows more for a slow runner; one household at a time took far longer.
do $$
declare person uuid; ev text;
begin
  for n in 1..40 loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status) values (pg_temp.id('org_a'), 'many' || n, 'many' || n || '@every.example.test', 'approved');
    insert into auth.users (id, email) values (person, 'many' || n || '@every.example.test');
    update public.profiles set family_id = null, first_name = 'many' || n where id = person;
    insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), person);
  end loop;
  foreach ev in array array['many', 'many_full'] loop
    perform pg_temp.event(ev, case ev when 'many_full' then 30 end);
    insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
      select p.org_id, pg_temp.id(ev), pg_temp.id('grp'), p.id, 'yes', now() + substr(p.first_name, 5)::int * interval '1 second'
      from public.profiles p where p.org_id = pg_temp.id('org_a') and p.first_name ~ '^many';
    insert into public.event_series_counts (org_id, event_id, profile_id, others_adults, others_kids, childcare_kids)
      select a.org_id, a.event_id, a.profile_id, 1, 0, 0 from public.event_series_answers a where a.event_id = pg_temp.id(ev);
    perform public.event_series_fill(pg_temp.id(ev));
  end loop;
end $$;
analyze public.rsvps, public.profiles, public.event_answer_counts, public.event_series_answers, public.event_series_counts;
create function pg_temp.moved(_event text) returns text language sql as $$
  select pg_temp.wrote('lee', format(
    'update public.events set start_time = start_time + interval ''1 day'', end_time = end_time + interval ''1 day'', recurrence_end_mode = ''never'', recurrence_count = null where id = %L', pg_temp.id(_event)));
$$;
create function pg_temp.many(_event text) returns text language sql stable as $$
  select concat_ws(' ', count(*), count(*) filter (where r.waiting_order is null), count(distinct r.occurrence_date) = (select count(*) from public.event_open_dates(pg_temp.id(_event))),
    (select sum(c.others_adults) from public.event_answer_counts c where c.event_id = pg_temp.id(_event) and c.occurrence_date = pg_temp.day(3) + 1))
  from public.rsvps r where r.event_id = pg_temp.id(_event) and r.occurrence_date in (select occurrence_date from public.event_open_dates(pg_temp.id(_event)));
$$;
set local statement_timeout = '20s';
select is(pg_temp.moved('many'), '1', '40 people''s answers for every date move to another day, for 2 years');
select is(pg_temp.moved('many_full'), '1', 'and with a spot limit');
set local statement_timeout = 0;
select is(pg_temp.many('many'), (select concat_ws(' ', 40 * count(*), 40 * count(*), true, 40) from public.event_open_dates(pg_temp.id('many'))), 'everyone is on every date with their other');
select is(pg_temp.many('many_full'), (select concat_ws(' ', 40 * count(*), 15 * count(*), true, 40) from public.event_open_dates(pg_temp.id('many_full'))), 'or 15 with a spot and the rest waiting');
select is((select string_agg(substr(p.first_name, 5), ' ' order by substr(p.first_name, 5)::int) from public.rsvps r join public.profiles p on p.id = r.user_id
           where r.event_id = pg_temp.id('many_full') and r.occurrence_date = pg_temp.day(3) + 1 and r.waiting_order is null),
  (select string_agg(n::text, ' ' order by n) from generate_series(1, 15) n), 'the first who answered');

-- ── What is refused ─────────────────────────────────────────────────────────
select pg_temp.event('refuse', null, 2);
create function pg_temp.nothing_saved() returns text language sql stable as $$
  select (select count(*) from public.event_series_answers where event_id = pg_temp.id('refuse'))
    || '/' || (select count(*) from public.rsvps where event_id = pg_temp.id('refuse'));
$$;
select is(pg_temp.every('henry', array['henry', 'sol'], 'yes', 'refuse'), '42501', 'someone outside the household');
select is(pg_temp.every('otto', array['otto'], 'yes', 'refuse'), '42501', 'someone outside the group');
select is(pg_temp.every('owner_b', array['owner_b'], 'yes', 'refuse'), '42501', 'another church');
update public.profiles set role = 'pending' where id = pg_temp.id('chloe');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'refuse'), '42501', 'someone Pending');
select is(pg_temp.every('chloe', array['chloe'], 'yes', 'refuse'), '42501', 'or by them');
update public.profiles set role = 'member' where id = pg_temp.id('chloe');
delete from public.group_members where profile_id = pg_temp.id('chloe') and group_id = pg_temp.id('grp');
select is(pg_temp.every('henry', array['henry', 'chloe'], 'yes', 'refuse'), '42501', 'a household member not in the group');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('chloe'));
select is(pg_temp.every('henry', array['henry'], 'maybe', 'refuse'), '22023', 'Maybe');
select is(pg_temp.every('henry', '{}', 'yes', 'refuse'), '22023', 'nobody');
select is(pg_temp.every('henry', array['henry'], 'no', 'refuse', array[1, 0, 0]), '22023', 'counts with Can''t go');
select is(pg_temp.every('henry', array['henry'], 'yes', 'refuse', null, format(', _people => %L', jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('chloe'), 'food_needs', 'x')))), '42501', 'food needs for someone not named');
select is(pg_temp.nothing_saved(), '0/0', 'and none of them saves anything');
insert into public.events (org_id, group_id, title, start_time) values (pg_temp.id('org_a'), pg_temp.id('grp'), 'once', pg_temp.at(0)) returning set_config('ed.once', id::text, true);
select is(pg_temp.every('henry', array['henry'], 'yes', 'once'), '22023', 'an event with one date has no every date');
select is((select string_agg(pg_temp.wrote('henry', q), ' ') from unnest(array[
    format('insert into public.event_series_answers (event_id, group_id, profile_id, status) values (%L, %L, %L, ''yes'')', pg_temp.id('refuse'), pg_temp.id('grp'), pg_temp.id('chloe')),
    format('insert into public.event_series_answers (event_id, group_id, profile_id, status) values (%L, %L, %L, ''yes'')', pg_temp.id('refuse'), pg_temp.id('grp'), pg_temp.id('henry')),
    'update public.event_series_answers set status = ''no''', 'delete from public.event_series_answers',
    format('insert into public.event_series_notes (event_id, profile_id, note) values (%L, %L, ''x'')', pg_temp.id('refuse'), pg_temp.id('henry')),
    format('select public.event_series_apply(%L, ''{}'', ''{}'', ''replace'')', pg_temp.id('refuse')),
    format('select public.event_series_restore(%L, %L, ''{}'')', pg_temp.id('refuse'), pg_temp.day(0)),
    format('select public.event_series_fill(%L)', pg_temp.id('refuse'))]) q),
  '42501 42501 42501 42501 42501 42501 42501 42501', 'no member writes any of it directly');
select is(pg_temp.wrote('sol', format('insert into public.rsvps (event_id, user_id, status, occurrence_date, from_series) values (%L, %L, ''yes'', %L, true)', pg_temp.id('refuse'), pg_temp.id('sol'), pg_temp.day(0))), '1',
  'a direct answer sent with the mark');
select is(pg_temp.state('refuse', 0), 'sol', 'does not get it');

-- ── Who reads it ────────────────────────────────────────────────────────────
select pg_temp.event('reads', null, 2);
update public.events set show_attendee_list = false where id = pg_temp.id('reads');
select is(pg_temp.every('chloe', array['chloe'], 'no', 'reads'), '', 'the names are hidden, and the spouse can''t go');
select is(pg_temp.every('dana', array['dana'], 'yes', 'reads', array[1, 0, 0]), '', 'and someone else is Going');
create function pg_temp.reads(_who text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format('select string_agg(status, '' '' order by status) from public.event_series_answers where event_id = %L', pg_temp.id('reads'))), '-');
$$;
select is(pg_temp.household('henry', 'reads'), 'chloe no', 'the household still reads it');
select is(pg_temp.reads('henry') || ', ' || pg_temp.reads('sol') || ', ' || pg_temp.reads('ramon') || ', ' || pg_temp.reads('cohost'), 'no, -, yes, no yes', 'nobody else but a host does');
update public.events set show_attendee_list = true where id = pg_temp.id('reads');
select is(pg_temp.reads('henry') || ', ' || pg_temp.reads('sol') || ', ' || pg_temp.reads('pat'), 'no yes, yes, no yes', 'with the names shown the group reads Going, never a Can''t go');
select is(pg_temp.reads('otto') || pg_temp.reads('owner_b') || pg_temp.household('sol', 'reads') || pg_temp.household('otto', 'reads') || pg_temp.household('owner_b', 'reads'), '--', 'and outside the group or church, nobody');
select is(pg_temp.read_as('ramon', format('select others_adults::text from public.event_series_counts where event_id = %L', pg_temp.id('reads')))
  || coalesce(pg_temp.read_as('henry', format('select others_adults::text from public.event_series_counts where event_id = %L', pg_temp.id('reads'))), '-'), '1-', 'the counts are the household''s');
select is(pg_temp.every('dana', array['dana'], 'yes', 'reads', null, format(', _saves_words => true, _note => ''x'', _people => %L', jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('dana'), 'food_needs', 'Fish')))), '', 'a note');
select is(pg_temp.read_as('ramon', format('select (select count(*) from public.event_series_notes) || ''/'' || (select count(*) from public.event_series_food_needs) || ''/'' || (select count(*) from public.event_series_written_for)')), '0/0/0',
  'what someone said is not the household''s to read');

-- ── Leaving the group ───────────────────────────────────────────────────────
select pg_temp.event('leaves', 2, 4);
select is(pg_temp.every('dana', array['dana', 'ramon'], 'yes', 'leaves', array[0, 0, 0], pg_temp.said('Us')), '', 'two people hold both spots');
select is(pg_temp.answer('sol', 'yes', 'leaves', 1), '1', 'someone waits on one date');
select is(pg_temp.every('sid', array['sid'], 'yes', 'leaves'), '', 'and someone on every date');
select is(pg_temp.answer('ramon', 'yes', 'leaves', 2), '1', 'one of the two gives one date an answer of its own');
select pg_temp.ends('leaves', 0);
select is(pg_temp.wrote('lee', format('delete from public.group_members where group_id = %L and profile_id = %L', pg_temp.id('grp'), pg_temp.id('ramon'))), '1', 'and is removed from the group');
select is(pg_temp.states('leaves'), 'dana* ramon* | 1 sid* / dana* sol | 1 sid* / dana* ramon | 1 sid* / dana* sid*', 'their spots go to the next, but for that date and the one that ended');
select is(pg_temp.notices('leaves'), 'sid>sid, sol>sol', 'who are told');
select is(pg_temp.notes('leaves', 1), 'dana: Us*', 'the note stays for the one still Going');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('ramon'));
select is(pg_temp.household('ramon', 'leaves'), 'dana yes', 'back in the group, they have no answer for every date');
select is(pg_temp.wrote('lee', format('delete from public.group_members where group_id = %L and profile_id = %L', pg_temp.id('grp'), pg_temp.id('sid'))), '1', 'someone who waits is removed');
select is(pg_temp.states('leaves'), 'dana* ramon* | 1 sid* / dana* sol / dana* ramon / dana*', 'and is off every list to come');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sid'));

select pg_temp.event('writer', null, 3);
update public.events set is_rsvp_enabled = true where id = pg_temp.id('writer');
select is(pg_temp.every('dana', array['ramon', 'sam'], 'yes', 'writer', array[1, 0, 1], pg_temp.said('Theirs')), '', 'a note for two others, with counts');
select pg_temp.ends('writer', 0);
update public.events set is_rsvp_enabled = false where id = pg_temp.id('writer');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id in (pg_temp.id('dana'), pg_temp.id('sam'));
select is(pg_temp.state('writer', 1) || ', ' || pg_temp.notes('writer', 0) || ', ' || pg_temp.notes('writer', 1) || ', ' || pg_temp.sets('writer', 1) || ', ' || pg_temp.every_sets('writer'),
  'ramon*, dana: Theirs*, , 1/0/0, 1/0/0', 'with RSVPs off, the writer and the kid leave: the note and the childcare go, the other stays with their other');
insert into public.group_members (org_id, group_id, profile_id) select pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id(w) from unnest(array['dana', 'sam']) w;
select pg_temp.event('no_more', null, 3);
select is(pg_temp.every('pat', array['pat'], 'no', 'no_more'), '', 'someone can''t go to any date');
select pg_temp.ends('no_more', 0);
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('pat');
select is(pg_temp.states('no_more', 0, 2), '; no: pat* /  / ', 'after they leave only the ended date says so');

-- ── A household changes ─────────────────────────────────────────────────────
select pg_temp.event('split', null, 2);
select is(pg_temp.every('henry', array['henry', 'chloe', 'kit'], 'yes', 'split', array[0, 0, 1], pg_temp.said('All')), '', 'three of a household');
update public.profiles set family_id = null where id in (pg_temp.id('chloe'), pg_temp.id('kit'));
select is(pg_temp.every_sets('split') || ' ' || pg_temp.sets('split', 0) || ' ' || (select string_agg(p.first_name, ' ') from public.event_series_written_for w join public.profiles p on p.id = w.profile_id where w.event_id = pg_temp.id('split')), '0/0/0 0/0/0 henry',
  'two move out: childcare and the words stay with who is left');
select is(pg_temp.state('split', 1), 'chloe* henry* kit*', 'and each is still Going');
update public.profiles set family_id = pg_temp.id('house') where id in (pg_temp.id('chloe'), pg_temp.id('kit'));
select is(pg_temp.every('sol', array['sol'], 'yes', 'split', array[2, 0, 0]), '', 'someone with no household');
update public.profiles set family_id = pg_temp.id('reyes') where id = pg_temp.id('sol');
select is((select count(*) from public.event_series_counts where event_id = pg_temp.id('split') and family_id = pg_temp.id('reyes')), 1::bigint, 'takes their counts into one');
update public.profiles set role = 'pending' where id = pg_temp.id('sol');
select is((select count(*) from public.event_series_answers where event_id = pg_temp.id('split') and profile_id = pg_temp.id('sol')) || pg_temp.state('split', 0), '1chloe* henry* kit* sol*', 'moved back to Pending, an answer stays');

-- ── Deleting ────────────────────────────────────────────────────────────────
select is(pg_temp.wrote('lee', format('delete from public.events where id = %L', pg_temp.id('leaves'))), '1', 'an event with answers for every date is deleted');
delete from auth.users where id = pg_temp.id('henry');
select is(pg_temp.state('split', 0) || ' ' || pg_temp.notes('split', 0), 'chloe* kit* sol* ', 'an account');
delete from public.groups where id = pg_temp.id('grp');
select is((select count(*) from public.event_series_answers where org_id = pg_temp.id('org_a')), 0::bigint, 'and the group, and nothing is left');

select * from finish();
rollback;
