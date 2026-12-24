-- When an event moves to another day, everything kept for a date moves with it,
-- whoever writes the row: the web, the app, or an installed app version. The
-- dates of a repeating event are paired by their place in the series: the first
-- with the first, the second with the second. A date edited, cancelled or
-- deleted on its own does not move. It gives up its day in the series, so the
-- date that moves onto that day is an ordinary date of the series, and every
-- reader that matches a date by series_occurrence_date tells the two apart.
-- Additive.

-- ── What a date that stayed remembers ───────────────────────────────────────
alter table public.events
  add column series_slot integer,
  add column series_home_date date,
  add column series_added_date date,
  add constraint events_series_place_needs_series check (
    series_id is not null or num_nonnulls(series_slot, series_home_date, series_added_date) = 0),
  add constraint events_series_slot_needs_home check (series_slot is null or series_home_date is not null);

comment on column public.events.series_slot is
  'A date that stayed when its event moved: its place in the series, counted from 0, which an added date holds now. Null while the date stands in its place, or when it had none.';
comment on column public.events.series_home_date is
  'A date that stayed when its event moved: the day it had in the series. Its series_occurrence_date is then a stand-in key, that day many years on, so another date can hold the day itself. Null while the date stands in its place.';
comment on column public.events.series_added_date is
  'A date back in its place after its event moved there and back: the key under which the answers of its added date are kept. They show again if the event moves away again.';
comment on column public.events.series_occurrence_date is
  'For a date edited, cancelled or deleted on its own: the date of the series it stands for, which keys its answers. After its event moved and it stayed, a stand-in key: series_home_date has the day.';

create function public.events_refuse_series_place() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  raise exception 'only a move of the whole event sets the place of a date that stayed' using errcode = '42501';
end;
$$;

comment on function public.events_refuse_series_place() is
  'Trigger on events: refuses a client''s own write of what events_move_dates() keeps.';

create trigger events_b_refuse_series_place_on_insert
  before insert on public.events
  for each row when (
    current_user in ('authenticated', 'anon', 'service_role')
    and num_nonnulls(new.series_slot, new.series_home_date, new.series_added_date) > 0)
  execute function public.events_refuse_series_place();
create trigger events_b_refuse_series_place_on_update
  before update on public.events
  for each row when (
    current_user in ('authenticated', 'anon', 'service_role')
    and (old.series_slot, old.series_home_date, old.series_added_date)
      is distinct from (new.series_slot, new.series_home_date, new.series_added_date))
  execute function public.events_refuse_series_place();

-- ── Places in a series ──────────────────────────────────────────────────────
-- The arithmetic of event_falls_on(), without where the series ends: a date
-- past the last one still has its place, so its answers can come back.
create function public.event_day_of_slot(_first date, _frequency text, _every integer, _slot integer)
  returns date
  language sql immutable set search_path = ''
as $$
  select case
    when _frequency is null then case when _slot = 0 then _first end
    else (_first + pg_catalog.make_interval(
      days => case _frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * greatest(coalesce(_every, 1), 1) * _slot,
      months => case _frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * greatest(coalesce(_every, 1), 1) * _slot))::date
  end;
$$;

comment on function public.event_day_of_slot(date, text, integer, integer) is
  'Internal: the day of one place in a series, counted from 0, also past where the series ends. Null for a place the rule does not have.';

create function public.event_slot_of_day(_first date, _frequency text, _every integer, _day date)
  returns integer
  language sql immutable set search_path = ''
as $$
  select s.slot
  from (
    select case
      when _frequency is null then 0
      when _frequency = 'daily' then _day - _first
      when _frequency = 'weekly' then (_day - _first) / 7
      else ((extract(year from _day) * 12 + extract(month from _day))
            - (extract(year from _first) * 12 + extract(month from _first)))::integer
           / case _frequency when 'yearly' then 12 else 1 end
    end / greatest(coalesce(_every, 1), 1) as slot
  ) s
  where s.slot >= 0 and public.event_day_of_slot(_first, _frequency, _every, s.slot) = _day;
$$;

comment on function public.event_slot_of_day(date, text, integer, date) is
  'Internal: the place in a series that a day has, counted from 0, also past where the series ends. Null for a day the rule does not fall on.';

create function public.event_dated_tables() returns text[]
  language sql immutable set search_path = ''
as $$
  select array['rsvps', 'event_answer_counts', 'event_answer_notes', 'event_short_answers', 'event_removals',
    'event_spot_notices', 'event_reminder_passes'];
$$;

comment on function public.event_dated_tables() is
  'Internal: the tables keyed by event_id and occurrence_date that events_move_dates() carries along. A new table with that key belongs here.';

-- ── What a move must not set off ────────────────────────────────────────────
-- These follow their answer, or their reminder run, to its new key.
alter table public.event_answer_food_needs
  drop constraint event_answer_food_needs_answer_fkey,
  add constraint event_answer_food_needs_answer_fkey
    foreign key (event_id, profile_id, occurrence_date, org_id)
    references public.rsvps (event_id, user_id, occurrence_date, org_id) on update cascade on delete cascade;
alter table public.event_choice_answers
  drop constraint event_choice_answers_answer_fkey,
  add constraint event_choice_answers_answer_fkey
    foreign key (event_id, profile_id, occurrence_date, org_id)
    references public.rsvps (event_id, user_id, occurrence_date, org_id) on update cascade on delete cascade;
alter table public.event_reminder_sends
  drop constraint event_reminder_sends_pass_fkey,
  add constraint event_reminder_sends_pass_fkey
    foreign key (event_id, occurrence_date, kind, org_id)
    references public.event_reminder_passes (event_id, occurrence_date, kind, org_id) on update cascade on delete cascade;

create function public.event_dates_moving() returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce(pg_catalog.current_setting('app.event_dates_move', true), '') = 'on';
$$;

comment on function public.event_dates_moving() is
  'Whether events_move_dates() is writing: an answer that changes its day with its event is not a new one, frees no spot and tells nobody.';

-- Triggers run as whoever writes the row, so every role that writes one asks this.
revoke execute on function public.event_dates_moving() from public;
grant execute on function public.event_dates_moving() to anon, authenticated, service_role;

drop trigger rsvps_admit on public.rsvps;
create trigger rsvps_admit
  before insert or update on public.rsvps
  for each row when (not public.event_dates_moving())
  execute function public.rsvps_admit();

drop trigger rsvps_free_spots_on_update on public.rsvps;
create trigger rsvps_free_spots_on_update
  after update on public.rsvps
  for each row when (
    old.status = 'yes'
    and (new.status <> 'yes'
         or (old.event_id, old.occurrence_date, old.user_id) is distinct from (new.event_id, new.occurrence_date, new.user_id))
    and not public.event_dates_moving())
  execute function public.rsvps_free_spots();

drop trigger rsvps_settle_counts_on_update on public.rsvps;
create trigger rsvps_settle_counts_on_update
  after update on public.rsvps
  for each row when (old.status = 'yes' and old.* is distinct from new.* and not public.event_dates_moving())
  execute function public.rsvps_settle_counts();

drop trigger rsvps_tell_event_chat on public.rsvps;
create trigger rsvps_tell_event_chat
  after insert or delete or update of status, waiting_order, event_id, occurrence_date, user_id on public.rsvps
  for each row when (not public.event_dates_moving())
  execute function public.event_chat_people_changed();

drop trigger event_answer_counts_check on public.event_answer_counts;
create trigger event_answer_counts_check
  before insert or update on public.event_answer_counts
  for each row when (not public.event_dates_moving())
  execute function public.event_answer_counts_check();

drop trigger event_answer_notes_mark on public.event_answer_notes;
create trigger event_answer_notes_mark
  before insert or update on public.event_answer_notes
  for each row when (not public.event_dates_moving())
  execute function public.event_words_mark();

drop trigger event_short_answers_mark on public.event_short_answers;
create trigger event_short_answers_mark
  before insert or update on public.event_short_answers
  for each row when (not public.event_dates_moving())
  execute function public.event_words_mark();

-- A move opens no spot, so start_time is no longer here.
drop trigger events_free_spots_on_update on public.events;
create trigger events_free_spots_on_update
  after update on public.events
  for each row when (
    (old.spot_limit, old.is_rsvp_enabled, old.ask_head_counts, old.allow_others, old.is_cancelled,
     old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode, old.recurrence_count, old.recurrence_until)
    is distinct from
    (new.spot_limit, new.is_rsvp_enabled, new.ask_head_counts, new.allow_others, new.is_cancelled,
     new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode, new.recurrence_count, new.recurrence_until))
  execute function public.events_free_spots();

drop trigger events_z_fill_every_date_on_update on public.events;
create trigger events_z_fill_every_date_on_update
  after update on public.events
  for each row when (
    (old.is_rsvp_enabled, old.start_time, old.end_time, old.is_cancelled, old.series_occurrence_date,
     old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode, old.recurrence_count, old.recurrence_until)
    is distinct from
    (new.is_rsvp_enabled, new.start_time, new.end_time, new.is_cancelled, new.series_occurrence_date,
     new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode, new.recurrence_count, new.recurrence_until)
    and not public.event_dates_moving())
  execute function public.events_fill_every_date();

-- ── The move ────────────────────────────────────────────────────────────────
create function public.event_spare_day(_day date, _years integer, _taken date[])
  returns date
  language sql immutable set search_path = ''
as $$
  select d.day
  from pg_catalog.generate_series(1, 200) n
  cross join lateral (select (_day + pg_catalog.make_interval(years => _years * n))::date as day) d
  where d.day <> all (_taken)
  order by n
  limit 1;
$$;

comment on function public.event_spare_day(date, integer, date[]) is
  'Internal: a key nothing of the event uses, whole steps of _years from a day. 28 years on has the same month, day and weekday, so an app version that prints the key prints the day.';

create function public.event_dates_rekey(_org_id uuid, _event_id uuid, _from date[], _to date[])
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _table text;
  _held date[];
  _only text;
  _n integer;
begin
  foreach _table in array public.event_dated_tables() loop
    _only := case _table when 'event_spot_notices' then ' and attempted_at is null' else '' end;
    execute format('select array(select distinct occurrence_date from public.%I
      where org_id = $1 and event_id = $2 and occurrence_date is not null%s)', _table, _only)
      into _held using _org_id, _event_id;
    if _held = '{}' then
      continue;
    end if;
    -- One date at a time in the order given: each key is free by the time a date takes it.
    for _n in 1 .. pg_catalog.cardinality(_from) loop
      continue when _from[_n] <> all (_held);
      execute format('update public.%I set occurrence_date = $3
        where org_id = $1 and event_id = $2 and occurrence_date = $4%s', _table, _only)
        using _org_id, _event_id, _to[_n], _from[_n];
      _held := pg_catalog.array_append(pg_catalog.array_remove(_held, _from[_n]), _to[_n]);
    end loop;
  end loop;
end;
$$;

comment on function public.event_dates_rekey(uuid, uuid, date[], date[]) is
  'Internal: gives what is kept under one day of an event another key, day by day in the order given. Tenant anchor: _org_id, the events row''s own, passed by events_move_dates(). Granted to nobody.';

create function public.events_move_dates() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _zone text := (select o.timezone from public.organizations o where o.id = new.org_id);
  _was date := (old.start_time at time zone _zone)::date;
  _now date := (new.start_time at time zone _zone)::date;
  _new_rule boolean := (old.recurrence_frequency, greatest(coalesce(old.recurrence_interval, 1), 1))
    is distinct from (new.recurrence_frequency, greatest(coalesce(new.recurrence_interval, 1), 1));
  _table text;
  _some date[];
  -- Every day something is kept under, and those among them of a date with its own row.
  _days date[] := '{}';
  _own date[];
  _taken date[];
  _x record;
  _slot integer;
  _day date;
  _target date;
  _spare date;
  _added date;
  -- The dates that move with the event.
  _moved_from date[] := '{}';
  _moved_to date[] := '{}';
  -- Out of the way first, then the moves, then into the days they left.
  _out_from date[] := '{}';
  _out_to date[] := '{}';
  _back_from date[] := '{}';
  _back_to date[] := '{}';
  _from date[];
  _to date[];
  _thaw date[] := '{}';
begin
  if _was = _now then
    if _new_rule then
      update public.events d set series_slot = null
      where d.org_id = new.org_id and d.series_id = new.id and d.series_slot is not null;
    end if;
    return null;
  end if;

  perform pg_catalog.set_config('app.event_dates_move', 'on', true);

  foreach _table in array public.event_dated_tables() loop
    execute format('select array(select distinct occurrence_date from public.%I
      where org_id = $1 and event_id = $2 and occurrence_date is not null)', _table)
      into _some using new.org_id, new.id;
    _days := _days || _some;
  end loop;
  _days := _days || array(
    select c.occurrence_date from public.event_answer_changes c
    where c.org_id = new.org_id and c.event_id = new.id and c.occurrence_date is not null
    union
    select k.key::date from public.event_answer_changes c cross join lateral pg_catalog.jsonb_object_keys(c.changes) as k (key)
    where c.org_id = new.org_id and c.event_id = new.id and c.occurrence_date is null
    union
    select q.event_date from public.queued_emails q
    where q.org_id = new.org_id and q.event_id = new.id and q.event_date is not null);
  _own := array(
    select distinct (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::date
    from public.events d where d.org_id = new.org_id and d.series_id = new.id);
  _days := array(select distinct u.day from pg_catalog.unnest(_days) as u (day) order by 1);

  -- What moves with the event. A date past the last one has a place too.
  for _day in
    select u.day from pg_catalog.unnest(_days) as u (day)
    where u.day <> all (_own)
      and not exists (
        select 1 from public.events d
        where d.org_id = new.org_id and d.series_id = new.id and d.series_added_date = u.day)
    order by case when _now > _was then -(u.day - _was) else u.day - _was end
  loop
    _target := public.event_day_of_slot(_now, new.recurrence_frequency, new.recurrence_interval,
      public.event_slot_of_day(_was, old.recurrence_frequency, old.recurrence_interval, _day));
    if _target is not null and _target <> _day then
      _moved_from := _moved_from || _day;
      _moved_to := _moved_to || _target;
    end if;
  end loop;
  _taken := _days || _own || _moved_to;

  for _x in
    select k.day, d.series_home_date as home, d.series_slot as slot, max(d.series_added_date) as added,
           pg_catalog.array_agg(d.id) as ids
    from public.events d
    cross join lateral (select (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::date as day) k
    where d.org_id = new.org_id and d.series_id = new.id
    group by 1, 2, 3
    order by 1
  loop
    if _x.home is not null then
      -- One that stayed takes the place of its added date once that falls on its day again.
      continue when public.event_day_of_slot(_now, new.recurrence_frequency, new.recurrence_interval, _x.slot) is distinct from _x.home;
      _day := public.event_day_of_slot(_was, old.recurrence_frequency, old.recurrence_interval, _x.slot);
      _added := null;
      if _day = any (_moved_from) then
        _added := public.event_spare_day(_x.home, -28, _taken);
        _taken := _taken || _added;
        _out_from := _out_from || _day;
        _out_to := _out_to || _added;
        select coalesce(pg_catalog.array_agg(m.was order by m.n), '{}'), coalesce(pg_catalog.array_agg(m.now order by m.n), '{}')
          into _moved_from, _moved_to
        from unnest(_moved_from, _moved_to) with ordinality as m (was, now, n)
        where m.was <> _day;
      end if;
      _back_from := _back_from || _x.day;
      _back_to := _back_to || _x.home;
      update public.events d
         set series_occurrence_date = (_x.home + (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::time) at time zone _zone,
             series_slot = null, series_home_date = null, series_added_date = coalesce(_added, d.series_added_date)
       where d.org_id = new.org_id and d.id = any (_x.ids);
      continue;
    end if;

    _slot := public.event_slot_of_day(_was, old.recurrence_frequency, old.recurrence_interval, _x.day);
    _target := public.event_day_of_slot(_now, new.recurrence_frequency, new.recurrence_interval, _slot);
    continue when _target = _x.day;
    -- With no place of its own it only has to make room for a date that comes to its day.
    continue when _target is null
      and public.event_slot_of_day(_now, new.recurrence_frequency, new.recurrence_interval, _x.day) is null;
    _spare := public.event_spare_day(_x.day, 28, _taken);
    _taken := _taken || _spare;
    _out_from := _out_from || _x.day;
    _out_to := _out_to || _spare;
    if _x.added is not null and _target is not null then
      _back_from := _back_from || _x.added;
      _back_to := _back_to || _target;
      _thaw := _thaw || _target;
    end if;
    update public.events d
       set series_occurrence_date = (_spare + (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::time) at time zone _zone,
           series_home_date = _x.day, series_slot = case when _target is not null then _slot end,
           series_added_date = case when _target is null then d.series_added_date end,
           -- It keeps the details it has now, so a restore no longer deletes the row.
           cancel_placeholder = false
     where d.org_id = new.org_id and d.id = any (_x.ids);
  end loop;

  -- A date whose answers came back from being kept aside, taken by another date with its own row, stays aside.
  select coalesce(pg_catalog.array_agg(b.was order by b.n), '{}'), coalesce(pg_catalog.array_agg(b.now order by b.n), '{}')
    into _back_from, _back_to
  from (
    select b.*, pg_catalog.row_number() over (partition by b.now order by (b.was = any (_own)) desc, b.n) as turn
    from unnest(_back_from, _back_to) with ordinality as b (was, now, n)
  ) b
  where b.turn = 1;

  -- What is left on a day that is no date of the event, and that a date moves to.
  foreach _day in array array(
    select u.day from pg_catalog.unnest(_days) as u (day)
    where u.day = any (_moved_to || _back_to)
      and u.day <> all (_moved_from || _out_from || _back_from))
  loop
    _spare := public.event_spare_day(_day, -28, _taken);
    _taken := _taken || _spare;
    _out_from := _out_from || _day;
    _out_to := _out_to || _spare;
  end loop;

  -- A date that shows again after it was past the last one may hold answers for every date that have ended since.
  _thaw := _thaw || array(
    select m.now
    from unnest(_moved_from, _moved_to) as m (was, now)
    where (old.recurrence_end_mode = 'count'
             and public.event_slot_of_day(_was, old.recurrence_frequency, old.recurrence_interval, m.was) >= coalesce(old.recurrence_count, 1))
       or (old.recurrence_end_mode = 'until'
             and (m.was + (old.start_time at time zone _zone)::time) at time zone _zone > old.recurrence_until));

  -- A reminder that waits names the old day. Its request goes again; a reminder is due for the new day.
  with gone as (
    delete from public.queued_emails q
    where q.org_id = new.org_id and q.event_id = new.id and q.event_date = any (_moved_from || _out_from || _back_from)
      and q.event_date <> all (_own) and q.claimed_at is null
    returning q.event_date, q.profile_id
  )
  update public.event_reminder_sends x
     set sent_at = null, claimed_at = null
    from gone g
   where x.org_id = new.org_id and x.event_id = new.id and x.occurrence_date = g.event_date
     and x.profile_id = g.profile_id and x.kind = 'request';
  delete from public.event_reminder_passes p
  where p.org_id = new.org_id and p.event_id = new.id and p.kind = 'reminder'
    and p.occurrence_date = any (_moved_from || _out_from || _back_from) and p.occurrence_date <> all (_own);

  if _new_rule then
    -- Days of two rules can swap places, so the moves go by keys of their own.
    _from := _out_from || _moved_from || array(select (u.day + interval '1000 years')::date from pg_catalog.unnest(_moved_from) with ordinality as u (day, n) order by u.n)
      || _back_from;
    _to := _out_to || array(select (u.day + interval '1000 years')::date from pg_catalog.unnest(_moved_from) with ordinality as u (day, n) order by u.n)
      || _moved_to || _back_to;
  else
    _from := _out_from || _moved_from || _back_from;
    _to := _out_to || _moved_to || _back_to;
  end if;
  perform public.event_dates_rekey(new.org_id, new.id, _from, _to);

  _from := _out_from || _moved_from || _back_from;
  _to := _out_to || _moved_to || _back_to;
  update public.event_answer_changes c
     set occurrence_date = m.now
    from unnest(_from, _to) as m (was, now)
   where c.org_id = new.org_id and c.event_id = new.id and c.occurrence_date = m.was;
  update public.event_answer_changes c
     set changes = (
       select coalesce(pg_catalog.jsonb_object_agg(coalesce(m.now::text, k.key), k.value), '{}')
       from pg_catalog.jsonb_each(c.changes) k
       left join unnest(_from, _to) as m (was, now) on m.was = k.key::date)
   where c.org_id = new.org_id and c.event_id = new.id and c.occurrence_date is null;
  update public.queued_emails q
     set event_date = m.now
    from unnest(_from, _to) as m (was, now)
   where q.org_id = new.org_id and q.event_id = new.id and q.event_date = m.was and q.claimed_at is null;

  perform pg_catalog.set_config('app.event_dates_move', '', true);

  if _thaw <> '{}' then
    perform pg_catalog.set_config('app.event_series_write', 'moved', true);
    perform public.event_series_thaw(new.id, _thaw);
    perform pg_catalog.set_config('app.event_series_write', '', true);
    -- The limit may have gone up while they did not show.
    foreach _day in array _thaw loop
      perform public.event_fill_spots(new.id, _day);
    end loop;
  end if;
  return null;
end;
$$;

comment on function public.events_move_dates() is
  'Trigger on events, after an event''s first day or repeat rule changes: gives everything kept for each of its dates the day that date moves to, as it was, and takes a date edited, cancelled or deleted on its own out of the way or back to its place. No answer counts as new, no spot opens and nobody is told. SECURITY DEFINER because it writes rows of other people. The event and org_id are the row''s own, on every row it reads and writes.';

-- The name sorts before every trigger on events that reads answers by their day.
create trigger events_a_move_dates
  after update on public.events
  for each row when (
    old.series_id is null and new.series_id is null
    and (old.start_time, old.recurrence_frequency, old.recurrence_interval)
      is distinct from (new.start_time, new.recurrence_frequency, new.recurrence_interval))
  execute function public.events_move_dates();

-- ── No answer for a day that a move took away ──────────────────────────────
create function public.event_answer_date_lock(_event_id uuid, _occurrence_date date) returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  -- Read before the lock, which waits out a move that is being saved.
  _fell boolean := exists (
    select 1 from public.event_date_state(_event_id, _occurrence_date) s where s.state <> 'none');
begin
  perform public.event_date_lock(_event_id, _occurrence_date);
  if _fell and not exists (
    select 1 from public.event_date_state(_event_id, _occurrence_date) s where s.state <> 'none')
  then
    raise exception 'the event does not fall on this date' using errcode = 'RC003';
  end if;
end;
$$;

comment on function public.event_answer_date_lock(uuid, date) is
  'Internal: event_date_lock() for a saved answer. Raises RC003 when the day stopped being one of the event''s while it waited, so the answer is not stored where the move no longer carries it.';

revoke execute on function public.event_answer_date_lock(uuid, date) from public, anon, authenticated, service_role;

create or replace function public.rsvps_refuse_cancelled() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    perform public.event_series_hold(old.event_id, array[old.user_id]);
    perform public.event_date_lock(old.event_id, old.occurrence_date);
    perform public.event_refuse_answer(old.event_id, old.occurrence_date);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  perform public.event_answer_date_lock(new.event_id, new.occurrence_date);
  perform public.event_refuse_answer(new.event_id, new.occurrence_date);
  return new;
end;
$$;

create or replace function public.event_answers_lock(_event_id uuid, _occurrence_date date, _profile_ids uuid[])
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
begin
  if not exists (
    select 1 from public.events e
    where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id)
  ) then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;

  -- Waits out a member_without_account_link_confirm() of anyone named, which
  -- would otherwise delete a reply saved after it copied theirs. Members without
  -- an account are locked first, the order that function locks in.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids)
  order by p.has_login, p.id
  for key share;

  perform public.event_series_hold(_event_id, _profile_ids);
  perform public.event_answer_date_lock(_event_id, _occurrence_date);
  perform public.event_refuse_answer(_event_id, _occurrence_date);
end;
$$;

-- ── What reads the keys ─────────────────────────────────────────────────────
-- As before, but a date past the last one keeps its filled answers, so they
-- show again if the event moves back. A change of how it repeats still ends them.
create or replace function public.events_fill_every_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event public.events := case when tg_op = 'DELETE' then old else new end;
  _root uuid := coalesce(_event.series_id, _event.id);
  _new_rule boolean := false;
  _dates date[];
  _date date;
begin
  if not exists (select 1 from public.event_series_answers a where a.event_id = _root and a.org_id = _event.org_id) then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    _new_rule := (old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode, old.recurrence_count, old.recurrence_until)
      is distinct from (new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode, new.recurrence_count, new.recurrence_until);
  end if;

  -- With one date left there is no every-date choice to change it with, so
  -- what it was filled with becomes each person's own.
  if _event.series_id is null and _event.recurrence_frequency is null then
    update public.rsvps r set status = r.status where r.org_id = _event.org_id and r.event_id = _root and r.from_series;
    update public.event_answer_notes n set note = n.note where n.org_id = _event.org_id and n.event_id = _root and n.from_series;
    update public.event_short_answers a set answer = a.answer where a.org_id = _event.org_id and a.event_id = _root and a.from_series;
    delete from public.event_series_answers a where a.org_id = _event.org_id and a.event_id = _root;
    return null;
  end if;

  _dates := array(
    select d.day
    from (
      select distinct r.occurrence_date as day
      from public.rsvps r
      where r.org_id = _event.org_id and r.event_id = _root and r.from_series
    ) d
    join public.events e on e.id = _root and e.org_id = _event.org_id
    join public.organizations o on o.id = e.org_id
    cross join lateral public.event_date_facts(_root, d.day) f
    cross join lateral public.event_date_times(_root, d.day) t
    where f.edited_id is null and not f.is_held and t.ends_at > pg_catalog.now()
      and (_new_rule or public.event_slot_of_day(
        (e.start_time at time zone o.timezone)::date, e.recurrence_frequency, e.recurrence_interval, d.day) is null)
    order by 1);
  foreach _date in array _dates loop
    perform public.event_date_lock(_root, _date);
  end loop;
  perform pg_catalog.set_config('app.event_series_write', 'moved', true);
  delete from public.rsvps r
  where r.org_id = _event.org_id and r.event_id = _root and r.from_series and r.occurrence_date = any (_dates);
  perform pg_catalog.set_config('app.event_series_write', '', true);

  perform public.event_series_fill(_root);
  return null;
end;
$$;

comment on function public.events_fill_every_date() is
  'After an event''s dates change, or a date is edited, deleted or asks for RSVPs again, takes answers for every date off the coming days that are no date of it and gives them to the dates it gained. A date that only moved past the last one keeps its answers. SECURITY DEFINER because it writes rows of other people. The org is the events row''s own.';

create function public.event_key_is_before(_org_id uuid, _event_id uuid, _key date, _before date)
  returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce(
    (select max(d.start_time at time zone o.timezone)::date
     from public.events d
     join public.organizations o on o.id = d.org_id
     where d.org_id = _org_id and d.series_id = _event_id and d.series_home_date is not null
       and (d.series_occurrence_date at time zone o.timezone)::date = _key),
    _key) < _before;
$$;

comment on function public.event_key_is_before(uuid, uuid, date, date) is
  'Internal: whether the date kept under a key is before a day. A date that stayed when its event moved is judged by its own day, because its key is years on. Tenant anchor: _org_id.';

create or replace function public.event_reminder_passes_prune(_org_id uuid, _before date, _limit integer)
  returns integer
  language sql set search_path = ''
as $$
  with doomed as (
    select p.event_id, p.occurrence_date
    from public.event_reminder_passes p
    where p.org_id = _org_id
      and (p.occurrence_date < _before
           or (p.occurrence_date > _before + 7300 and public.event_key_is_before(_org_id, p.event_id, p.occurrence_date, _before)))
    order by p.occurrence_date
    limit _limit
  ),
  gone as (
    delete from public.event_reminder_passes p
    using doomed d
    where p.org_id = _org_id and p.event_id = d.event_id and p.occurrence_date = d.occurrence_date
    returning 1
  )
  select count(*)::integer from gone;
$$;

create or replace function public.event_answer_changes_prune(_org_id uuid, _before date, _limit integer)
  returns integer
  language sql set search_path = ''
as $$
  with over as materialized (
    select v.event_id
    from (
      select distinct c.event_id from public.event_answer_changes c
      where c.org_id = _org_id and c.occurrence_date is null
    ) v
    where public.event_last_date(v.event_id) < _before
  ),
  doomed as (
    select c.id
    from public.event_answer_changes c
    where c.org_id = _org_id
      and (c.occurrence_date < _before
           or (c.occurrence_date > _before + 7300 and public.event_key_is_before(_org_id, c.event_id, c.occurrence_date, _before))
           or (c.occurrence_date is null and c.event_id in (select o.event_id from over o)))
    order by c.id
    limit _limit
  ),
  gone as (
    delete from public.event_answer_changes c
    using doomed d
    where c.org_id = _org_id and c.id = d.id
    returning 1
  )
  select count(*)::integer from gone;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'event_day_of_slot(date, text, integer, integer)', 'event_slot_of_day(date, text, integer, date)',
    'event_dated_tables()', 'event_spare_day(date, integer, date[])', 'event_dates_rekey(uuid, uuid, date[], date[])',
    'events_move_dates()', 'events_refuse_series_place()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
revoke execute on function public.event_key_is_before(uuid, uuid, date, date) from public, anon, authenticated;
grant execute on function public.event_key_is_before(uuid, uuid, date, date) to service_role;
