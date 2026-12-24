-- A host can cancel an event, or one date of a repeating event, and restore it
-- until it starts. Deleting stays what it was. is_cancelled alone still means a
-- deleted date: every row stored so far, and what installed app versions write.
-- A date cancelled on its own is that same exception row with date_cancelled_at
-- set, so everything that knows only is_cancelled treats it as not held. An
-- event cancelled as a whole has event_cancelled_at on its own row and on each
-- of its exception rows. Additive.

-- ── The marks ───────────────────────────────────────────────────────────────
alter table public.events
  add column date_cancelled_at timestamptz,
  add column cancel_placeholder boolean not null default false,
  add column cancel_hidden boolean not null default false,
  add column event_cancelled_at timestamptz,
  add column event_cancel_shown_until timestamptz,
  add constraint events_date_cancelled_is_cancelled check (date_cancelled_at is null or is_cancelled),
  add constraint events_cancel_marks_need_cancel
    check (date_cancelled_at is not null or not (cancel_placeholder or cancel_hidden)),
  add constraint events_cancel_shown_until_needs_cancel
    check (event_cancelled_at is not null or event_cancel_shown_until is null);

comment on column public.events.is_cancelled is
  'With no date_cancelled_at: this date of a repeating event is deleted, and nothing brings it back. With one: the date is cancelled and a host can restore it until it starts.';
comment on column public.events.date_cancelled_at is
  'When this one date was cancelled on its own, or passed while its whole event was cancelled. Written by event_cancel() and event_restore() only.';
comment on column public.events.cancel_placeholder is
  'The row exists only because its date was cancelled: the date was never edited on its own, so the row follows its event''s details and goes when the date is restored.';
comment on column public.events.cancel_hidden is
  'The date passed, more than four weeks after its whole event was cancelled. It stays off every calendar; its page still says it is cancelled.';
comment on column public.events.event_cancelled_at is
  'When the whole event was cancelled, on its own row and on each exception row. A date that started by then is not cancelled. Requests from app versions that do not know this mark do not see the row: app_reads_cancelled_events().';
comment on column public.events.event_cancel_shown_until is
  'The last start time shown as Cancelled after a repeating event was cancelled as a whole: four weeks later at the same clock time in the church''s zone. Null for an event with one date, which has no limit.';

create index events_event_cancelled_idx on public.events (group_id, org_id) where event_cancelled_at is not null;
create index events_date_cancelled_idx on public.events (group_id, org_id, start_time) where date_cancelled_at is not null;

-- ── What a person took off their own calendar ───────────────────────────────
create table public.event_removals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  event_id uuid not null,
  occurrence_date date,
  profile_id uuid not null,
  created_at timestamptz not null default now(),
  constraint event_removals_once unique nulls not distinct (event_id, occurrence_date, profile_id),
  constraint event_removals_event_fkey
    foreign key (event_id, org_id, group_id)
    references public.events (id, org_id, group_id) on delete cascade,
  constraint event_removals_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_removals_org_id_idx on public.event_removals (org_id);
create index event_removals_profile_idx on public.event_removals (profile_id, org_id);

comment on table public.event_removals is
  'A cancelled event, or one cancelled date of it, that a person took off their own calendar, Home and subscribed calendars. event_id is the event''s own row, never a date edited on its own; no occurrence_date means the whole event. Private to that person: hosts and church admins cannot read it. Written by event_remove_from_calendar() and ended by event_restore() only.';

alter table public.event_removals enable row level security;
revoke all on table public.event_removals from anon, authenticated;
grant select on table public.event_removals to authenticated;

create policy "org isolation" on public.event_removals
  as restrictive for all to anon, authenticated
  using (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People read what they removed" on public.event_removals
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and profile_id = (select auth.uid()));

-- ── App versions that don't know the marks ──────────────────────────────────
-- They ignore the mark on an event's own row and would show it as on. They send
-- no version, so the clients that know it say so, and silence hides the row.
create function public.app_reads_cancelled_events() returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce(
    nullif(pg_catalog.current_setting('request.headers', true), '')::json ->> 'x-two42-cancelled-events', '') = '1';
$$;

comment on function public.app_reads_cancelled_events() is
  'Whether this request comes from a client that shows a cancelled event as cancelled. Not an access rule: anyone can send the header, and the group rule still decides who reads an event. Can go, with its policy, once no supported app version is older than the header.';

revoke execute on function public.app_reads_cancelled_events() from public;
grant execute on function public.app_reads_cancelled_events() to anon, authenticated, service_role;

create policy "Older apps don't see cancelled events" on public.events
  as restrictive for select to anon, authenticated
  using (event_cancelled_at is null or (select public.app_reads_cancelled_events()));

-- ── What a date is ──────────────────────────────────────────────────────────
-- As before, and a date cancelled with its whole event is not held.
create or replace function public.event_date_facts(_event_id uuid, _occurrence_date date)
  returns table (
    org_id uuid,
    group_id uuid,
    edited_id uuid,
    title text,
    spot_limit integer,
    asks_others boolean,
    reply_by timestamptz,
    rsvps_on boolean,
    is_held boolean,
    starts_at timestamptz
  )
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select e.org_id, e.group_id, x.id, coalesce(x.title, e.title),
      e.spot_limit,
      e.ask_head_counts and e.allow_others,
      e.reply_by,
      coalesce(x.is_rsvp_enabled, e.is_rsvp_enabled) and (x.id is not null or f.falls_on),
      case when x.id is not null then not x.is_cancelled else f.falls_on end
        and (e.event_cancelled_at is null or s.starts_at <= e.event_cancelled_at),
      s.starts_at
    from public.events e
    join public.organizations o on o.id = e.org_id
    left join lateral (
      select d.id, d.title, d.is_rsvp_enabled, d.is_cancelled, d.start_time
      from public.events d
      where d.series_id = e.id and d.org_id = e.org_id
        and (coalesce(d.series_occurrence_date, d.start_time) at time zone o.timezone)::date = _occurrence_date
      order by d.is_cancelled, d.created_at, d.id
      limit 1
    ) x on true
    -- offset 0: asked once, not once for each place it is read.
    cross join lateral (
      select x.id is null and public.event_falls_on(e.id, _occurrence_date) as falls_on offset 0
    ) f
    cross join lateral (
      select case
        when x.id is not null then x.start_time
        when e.recurrence_frequency is null then e.start_time
        else (_occurrence_date + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
      end as starts_at
    ) s
    where e.id = _event_id and e.series_id is null;
end;
$$;

create function public.event_date_state(_event_id uuid, _occurrence_date date)
  returns table (state text, starts_at timestamptz, exception_id uuid)
  language sql stable set search_path = ''
as $$
  select case
      when x.id is not null and x.is_cancelled and x.date_cancelled_at is null then 'deleted'
      when x.id is null and not public.event_falls_on(e.id, _occurrence_date) then 'none'
      when e.event_cancelled_at < s.starts_at then 'event_cancelled'
      when x.date_cancelled_at is not null then 'date_cancelled'
      else 'on'
    end, s.starts_at, x.id
  from public.events e
  join public.organizations o on o.id = e.org_id
  left join lateral (
    select d.id, d.is_cancelled, d.date_cancelled_at, d.start_time
    from public.events d
    where d.series_id = e.id and d.org_id = e.org_id
      and (coalesce(d.series_occurrence_date, d.start_time) at time zone o.timezone)::date = _occurrence_date
    order by d.is_cancelled, d.date_cancelled_at nulls last, d.created_at, d.id
    limit 1
  ) x on true
  cross join lateral (
    select case
      when x.id is not null then x.start_time
      when e.recurrence_frequency is null then e.start_time
      else (_occurrence_date + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
    end as starts_at
  ) s
  where e.id = _event_id and e.series_id is null;
$$;

comment on function public.event_date_state(uuid, date) is
  'Internal: what one date of an event is: on, date_cancelled, event_cancelled, deleted, or none for a day the event does not fall on; when it starts; and its exception row. A date that started before its whole event was cancelled is on.';

create function public.event_date_is_cancelled(_event_id uuid, _occurrence_date date)
  returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce((
    select s.state in ('date_cancelled', 'event_cancelled')
      -- A day the event does not fall on takes no answers either while all of it is cancelled.
      or (s.state in ('none', 'deleted') and e.event_cancelled_at is not null)
    from public.events e
    cross join lateral public.event_date_state(e.id, _occurrence_date) s
    where e.id = _event_id
  ), false);
$$;

comment on function public.event_date_is_cancelled(uuid, date) is
  'Internal: whether a date takes no answers because it, or its whole event, is cancelled. False for an event that is gone, so a delete in progress is never refused.';

create function public.event_coming_dates(_event_id uuid, _after timestamptz, _until timestamptz)
  returns table (occurrence_date date, starts_at timestamptz, state text, exception_id uuid)
  language sql stable set search_path = ''
as $$
  with series as (
    select e.id, e.org_id, o.timezone, e.start_time at time zone o.timezone as first_at,
      e.recurrence_frequency as frequency, greatest(e.recurrence_interval, 1) as every,
      case when e.recurrence_end_mode = 'count' then coalesce(e.recurrence_count, 1) end as dates,
      least(_until, case when e.recurrence_end_mode = 'until' then e.recurrence_until end) as last_at,
      extract(epoch from _after - e.start_time) as elapsed,
      86400 * greatest(e.recurrence_interval, 1) * case e.recurrence_frequency
        when 'daily' then 1 when 'weekly' then 7 when 'monthly' then 30.44 else 365.25 end as step
    from public.events e
    join public.organizations o on o.id = e.org_id
    where e.id = _event_id and e.series_id is null
  ),
  days as (
    select d.day
    from series s
    cross join lateral (
      select (s.first_at + pg_catalog.make_interval(
          days => case s.frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * s.every * n,
          months => case s.frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * s.every * n))::date as day
      from pg_catalog.generate_series(
        greatest(0, pg_catalog.floor(s.elapsed / s.step)::integer - 1),
        least(
          coalesce(s.dates - 1, 2147483646),
          greatest(0, pg_catalog.floor(s.elapsed / s.step)::integer - 1) + 1499)) n
    ) d
    where s.frequency is not null and d.day <= (s.last_at at time zone s.timezone)::date
    union
    select s.first_at::date from series s where s.frequency is null
    union
    select (coalesce(d.series_occurrence_date, d.start_time) at time zone s.timezone)::date
    from series s
    join public.events d on d.series_id = s.id and d.org_id = s.org_id
  )
  select days.day, t.starts_at, t.state, t.exception_id
  from days
  cross join lateral public.event_date_state(_event_id, days.day) t
  where t.state not in ('deleted', 'none') and t.starts_at > _after and t.starts_at <= _until;
$$;

comment on function public.event_coming_dates(uuid, timestamptz, timestamptz) is
  'Internal: the dates of an event that start after one moment and by another, cancelled ones included and deleted ones left out, at most 1500 of its series. A date edited on its own counts at its own time.';

-- Finds the first without listing the rest: a church's cancelled events are read on each visit to its calendar.
create function public.event_next_date(_event_id uuid, _after timestamptz)
  returns table (occurrence_date date, starts_at timestamptz)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
declare
  _days integer;
begin
  foreach _days in array array[45, 800, 40000] loop
    return query
      select d.occurrence_date, d.starts_at
      from public.event_coming_dates(_event_id, _after, _after + pg_catalog.make_interval(days => _days)) d
      order by d.starts_at, d.occurrence_date
      limit 1;
    if found then
      return;
    end if;
  end loop;
end;
$$;

comment on function public.event_next_date(uuid, timestamptz) is
  'Internal: the first date of an event that starts after a moment. A cancelled date counts, a deleted one does not.';

create function public.event_date_is_on(_org_id uuid, _event_id uuid, _occurrence_date date)
  returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce((
    select f.is_held
    from public.event_date_facts(_event_id, _occurrence_date) f
    where f.org_id = _org_id
  ), false);
$$;

comment on function public.event_date_is_on(uuid, uuid, date) is
  'Whether a date of an event is held: neither cancelled nor deleted, and still a day of the event. For the check just before a reminder or a request to answer goes. _event_id is the event''s own row. Tenant anchor: _org_id, which the event must be in. service_role only.';

-- ── What a client may not write ─────────────────────────────────────────────
create function public.event_refuse_edit(_can_restore boolean) returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if _can_restore then
    raise exception 'the event is cancelled; restore it before you edit it' using errcode = 'EC002';
  end if;
  raise exception 'the event has started and can no longer change' using errcode = 'EC003';
end;
$$;

comment on function public.event_refuse_edit(boolean) is
  'Internal: refuses an edit of a cancelled event or date: EC002 while it can still be restored, EC003 after.';

-- "This date only" writes is_cancelled. A cancelled row has it already, so only
-- naming the column tells a delete from an edit.
create function public.events_delete_cancelled_date() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.date_cancelled_at := null;
  return new;
end;
$$;

comment on function public.events_delete_cancelled_date() is
  'Trigger on events: a client that marks a cancelled date deleted deletes it. The policies on events decide who may.';

create function public.events_refuse_cancelled() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _root record;
  _held record;
begin
  if tg_op = 'DELETE' then
    -- Deleting the row of one date would bring the date back.
    if old.series_id is not null and num_nonnulls(old.date_cancelled_at, old.event_cancelled_at) > 0 then
      perform public.event_refuse_edit(old.start_time > pg_catalog.clock_timestamp());
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if new.is_cancelled and new.date_cancelled_at is null and new.series_id is not null then
      new.cancel_placeholder := false;
      new.cancel_hidden := false;
      new.event_cancelled_at := old.event_cancelled_at;
      new.event_cancel_shown_until := old.event_cancel_shown_until;
      return new;
    end if;
    if (new.date_cancelled_at, new.cancel_placeholder, new.cancel_hidden, new.event_cancelled_at, new.event_cancel_shown_until)
       is distinct from
       (old.date_cancelled_at, old.cancel_placeholder, old.cancel_hidden, old.event_cancelled_at, old.event_cancel_shown_until) then
      raise exception 'only event_cancel() and event_restore() cancel or restore' using errcode = '42501';
    end if;
    if old.event_cancelled_at is not null then
      perform public.event_refuse_edit(exists (
        select 1 from public.event_next_date(coalesce(old.series_id, old.id), pg_catalog.clock_timestamp())));
    elsif old.date_cancelled_at is not null then
      perform public.event_refuse_edit(old.start_time > pg_catalog.clock_timestamp());
    end if;
    return new;
  end if;

  if num_nonnulls(new.date_cancelled_at, new.event_cancelled_at, new.event_cancel_shown_until) > 0
     or new.cancel_placeholder or new.cancel_hidden then
    raise exception 'only event_cancel() and event_restore() cancel or restore' using errcode = '42501';
  end if;
  if new.series_id is null then
    return new;
  end if;

  -- Waits out a cancel of the same event.
  select e.id, e.event_cancelled_at, e.event_cancel_shown_until, o.timezone into _root
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.id = new.series_id and e.org_id = new.org_id
  for share of e;
  if not found then
    return new;
  end if;

  if _root.event_cancelled_at is not null then
    if not new.is_cancelled then
      perform public.event_refuse_edit(exists (
        select 1 from public.event_next_date(_root.id, pg_catalog.clock_timestamp())));
    end if;
    new.event_cancelled_at := _root.event_cancelled_at;
    new.event_cancel_shown_until := _root.event_cancel_shown_until;
  end if;

  for _held in
    select d.id, d.start_time
    from public.events d
    where d.series_id = _root.id and d.org_id = new.org_id and d.date_cancelled_at is not null
      and (coalesce(d.series_occurrence_date, d.start_time) at time zone _root.timezone)::date
        = (coalesce(new.series_occurrence_date, new.start_time) at time zone _root.timezone)::date
  loop
    if not new.is_cancelled then
      perform public.event_refuse_edit(_held.start_time > pg_catalog.clock_timestamp());
    end if;
    -- A form open before the cancel deletes the date: the cancelled row is deleted with it.
    update public.events d
       set date_cancelled_at = null, cancel_placeholder = false, cancel_hidden = false
     where d.id = _held.id and d.org_id = new.org_id;
  end loop;
  return new;
end;
$$;

comment on function public.events_refuse_cancelled() is
  'Trigger on events for writes by a client: only a restore makes a cancelled event or date on again. Refuses its edit, a new exception row for its day, and any date edit while the whole event is cancelled (EC002 while it can be restored, EC003 after), and a direct write of the cancel marks (42501). Deleting it stays allowed, by the policies on events, which still refuse a co-host. SECURITY DEFINER because the event''s own row may be hidden from an older app; the event and org_id are the row''s own.';

create trigger events_a_delete_cancelled_date
  before update of is_cancelled on public.events
  for each row when (new.is_cancelled and old.date_cancelled_at is not null
    and current_user in ('authenticated', 'anon', 'service_role'))
  execute function public.events_delete_cancelled_date();
create trigger events_b_refuse_cancelled
  before insert or update or delete on public.events
  for each row when (current_user in ('authenticated', 'anon', 'service_role'))
  execute function public.events_refuse_cancelled();

create function public.event_questions_refuse_cancelled() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  _event uuid;
  _cancelled timestamptz;
begin
  _event := case tg_table_name
    when 'event_questions' then (_row ->> 'event_id')::uuid
    else (select q.event_id from public.event_questions q where q.id = (_row ->> 'question_id')::uuid)
  end;
  select e.event_cancelled_at into _cancelled
  from public.events e
  where e.id = _event and e.org_id = (_row ->> 'org_id')::uuid
  for share;
  if _cancelled is not null then
    perform public.event_refuse_edit(exists (
      select 1 from public.event_next_date(_event, pg_catalog.clock_timestamp())));
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

comment on function public.event_questions_refuse_cancelled() is
  'Trigger on event_questions and event_question_choices for writes by a client: what a cancelled event asks does not change (EC002, or EC003 once nothing of it is to come). SECURITY DEFINER because a host may not lock an events row. The event and org_id are the row''s own.';

create trigger event_questions_a_refuse_cancelled
  before insert or update or delete on public.event_questions
  for each row when (current_user in ('authenticated', 'anon', 'service_role'))
  execute function public.event_questions_refuse_cancelled();
create trigger event_question_choices_a_refuse_cancelled
  before insert or update or delete on public.event_question_choices
  for each row when (current_user in ('authenticated', 'anon', 'service_role'))
  execute function public.event_questions_refuse_cancelled();

create function public.events_cancelled_dates_follow() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  update public.events d
     set title = new.title, description = new.description, location = new.location, calendar_id = new.calendar_id,
         is_rsvp_enabled = new.is_rsvp_enabled, start_time = day.starts_at,
         end_time = day.starts_at + (new.end_time - new.start_time)
    from public.organizations o
    cross join lateral (
      select ((d2.day + (new.start_time at time zone o.timezone)::time) at time zone o.timezone) as starts_at, d2.id
      from (
        select x.id, (x.series_occurrence_date at time zone o.timezone)::date as day
        from public.events x
        where x.series_id = new.id and x.org_id = new.org_id and x.cancel_placeholder
          and x.start_time > pg_catalog.now()
      ) d2
    ) day
   where o.id = new.org_id and d.id = day.id and d.org_id = new.org_id;
  return null;
end;
$$;

comment on function public.events_cancelled_dates_follow() is
  'After an edit of every date, gives the coming dates that are cancelled and were never edited on their own the event''s new details, on their own days. SECURITY DEFINER because those rows refuse a client''s edit. The org is the events row''s own.';

create trigger events_cancelled_dates_follow
  after update on public.events
  for each row when (
    old.series_id is null and new.recurrence_frequency is not null
    and (old.title, old.description, old.location, old.calendar_id, old.is_rsvp_enabled, old.start_time, old.end_time)
      is distinct from
      (new.title, new.description, new.location, new.calendar_id, new.is_rsvp_enabled, new.start_time, new.end_time))
  execute function public.events_cancelled_dates_follow();

-- ── No answers while cancelled ──────────────────────────────────────────────
create function public.event_refuse_answer(_event_id uuid, _occurrence_date date) returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if public.event_date_is_cancelled(_event_id, _occurrence_date) then
    raise exception 'the event is cancelled and takes no answers' using errcode = 'EC001';
  end if;
end;
$$;

comment on function public.event_refuse_answer(uuid, date) is
  'Internal: raises EC001 for a date that is cancelled. Call it after the date''s lock.';

create function public.rsvps_refuse_cancelled() returns trigger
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
  perform public.event_date_lock(new.event_id, new.occurrence_date);
  perform public.event_refuse_answer(new.event_id, new.occurrence_date);
  return new;
end;
$$;

comment on function public.rsvps_refuse_cancelled() is
  'Trigger on rsvps for writes by a client, so a direct write and an installed app version cannot add, change or clear an answer on a cancelled date (EC001). A deleted account, a member linked to an account and the functions here write as the owner, and pass. SECURITY DEFINER because a member may not lock an events row. The event is the row''s own.';

-- The name sorts before rsvps_admit, whose "replies are closed" would answer first.
create trigger rsvps_a_refuse_cancelled
  before insert or update or delete on public.rsvps
  for each row when (current_user in ('authenticated', 'anon', 'service_role'))
  execute function public.rsvps_refuse_cancelled();

-- Every save of one date takes its locks here first: rsvp_set(), rsvp_set_for()
-- and, through that, rsvp_answer_set().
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
  perform public.event_date_lock(_event_id, _occurrence_date);
  perform public.event_refuse_answer(_event_id, _occurrence_date);
end;
$$;

comment on function public.event_answers_lock(uuid, date, uuid[]) is
  'Takes every lock a saved answer needs, in the one order, before it writes, then refuses a cancelled date (EC001). SECURITY DEFINER because rsvp_set() runs as the caller, who may not lock an events row; it reads and writes nothing else. Tenant anchor: the events row, whose org must equal app_current_org_id() and whose group the caller must be an active member of, else 42501.';

-- ── Answers for every date ──────────────────────────────────────────────────
-- A cancelled date keeps what it had until it is restored, so what ends or
-- changes meanwhile leaves it alone.
create or replace function public.event_series_answers_ended()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event_id uuid;
  _dates date[];
  _date date;
  _home uuid;
begin
  for _event_id in select distinct g.event_id from gone g order by 1 loop
    _dates := array(
      select d.day
      from (
        select distinct r.occurrence_date as day
        from public.rsvps r
        join gone g on g.org_id = r.org_id and g.event_id = r.event_id and g.profile_id = r.user_id
        where r.event_id = _event_id
      ) d
      cross join lateral public.event_date_times(_event_id, d.day) t
      where t.ends_at > pg_catalog.now() and not public.event_date_is_cancelled(_event_id, d.day)
      order by 1);
    foreach _date in array _dates loop
      perform public.event_date_lock(_event_id, _date);
    end loop;
    -- One statement for everyone, so nobody moves in only to be taken off next.
    delete from public.rsvps r
    using gone g
    where g.event_id = _event_id and r.org_id = g.org_id and r.event_id = g.event_id and r.user_id = g.profile_id
      and r.from_series and r.occurrence_date = any (_dates);
    for _home in
      select distinct coalesce(p.family_id, p.id)
      from gone g
      join public.profiles p on p.id = g.profile_id and p.org_id = g.org_id
      where g.event_id = _event_id
    loop
      perform public.event_series_counts_settle(_event_id, _home);
    end loop;
  end loop;
  return null;
end;
$$;

comment on function public.event_series_answers_ended() is
  'After answers for every date end, by a clear or because the person left the group, deletes the rows they filled on dates that have not ended, which frees spots, and settles the household''s counts. Dates that have ended or are cancelled, and answers given for one date, stay; event_series_thaw() catches up a cancelled date when it is restored. SECURITY DEFINER because it writes rows of other people. The org, event and person are the deleted rows'' own.';

create or replace function public.event_series_words_ended()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _done record;
begin
  for _done in
    select distinct g.org_id, g.event_id, g.writer_id from gone g
    where not exists (
      select 1 from public.event_series_written_for w
      where w.org_id = g.org_id and w.event_id = g.event_id and w.writer_id = g.writer_id)
    order by g.event_id, g.writer_id
  loop
    delete from public.event_series_notes n
    where n.org_id = _done.org_id and n.event_id = _done.event_id and n.profile_id = _done.writer_id;
    delete from public.event_series_short_answers a
    where a.org_id = _done.org_id and a.event_id = _done.event_id and a.profile_id = _done.writer_id;
    delete from public.event_answer_notes n
    where n.org_id = _done.org_id and n.event_id = _done.event_id and n.profile_id = _done.writer_id and n.from_series
      and (select t.ends_at from public.event_date_times(n.event_id, n.occurrence_date) t) > pg_catalog.now()
      and not public.event_date_is_cancelled(n.event_id, n.occurrence_date);
    delete from public.event_short_answers a
    where a.org_id = _done.org_id and a.event_id = _done.event_id and a.profile_id = _done.writer_id and a.from_series
      and (select t.ends_at from public.event_date_times(a.event_id, a.occurrence_date) t) > pg_catalog.now()
      and not public.event_date_is_cancelled(a.event_id, a.occurrence_date);
  end loop;
  return null;
end;
$$;

comment on function public.event_series_words_ended() is
  'After the last person a writer''s words for every date were for is gone, or the writer left the group, deletes those words and their copies on dates that have not ended and are not cancelled. SECURITY DEFINER because it writes tables no member can. The org, event and writer are the deleted rows'' own.';

create or replace function public.events_fill_every_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event public.events := case when tg_op = 'DELETE' then old else new end;
  _root uuid := coalesce(_event.series_id, _event.id);
  _dates date[];
  _date date;
begin
  if not exists (select 1 from public.event_series_answers a where a.event_id = _root and a.org_id = _event.org_id) then
    return null;
  end if;
  -- No date is held now, which is not the event leaving its days.
  -- event_restore() fills them again.
  if exists (select 1 from public.events e where e.id = _root and e.org_id = _event.org_id and e.event_cancelled_at is not null) then
    return null;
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
    cross join lateral public.event_date_facts(_root, d.day) f
    cross join lateral public.event_date_times(_root, d.day) t
    where f.edited_id is null and not f.is_held and t.ends_at > pg_catalog.now()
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

create or replace function public.rsvp_set_every_date(
  _event_id uuid,
  _profile_ids uuid[],
  _status text default null,
  _saves_words boolean default false,
  _note text default null,
  _short_answers jsonb default '[]',
  _people jsonb default '[]',
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null,
  _others_choices jsonb default null
) returns table (occurrence_date date, starts_at timestamptz, spots_left integer)
  language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _event public.events;
  _family uuid;
  _home uuid;
  _counted boolean := num_nonnulls(_others_adults, _others_kids, _childcare_kids) > 0;
  _asks_others boolean;
  _said text := nullif(pg_catalog.btrim(_note, E' \t\r\n'), '');
  _held public.event_series_counts;
  _adults integer;
  _kids integer;
  _childcare integer;
  _dates date[];
  _paused date[];
  _refused date[];
begin
  if _me is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;
  if _status not in ('yes', 'no') then
    raise exception 'every date takes Going or Can''t go' using errcode = '22023';
  end if;
  if (_counted or _others_choices is not null or _saves_words) and _status is distinct from 'yes' then
    raise exception 'only a Going answer says more' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.events e where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id)
  ) then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;

  -- Profiles, then the memberships, so nobody named is linked to an account or
  -- leaves the group until this is saved; then the event, then its dates.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids || _me)
  order by p.has_login, p.id
  for key share;
  perform 1
  from public.group_members gm
  join public.events e on e.group_id = gm.group_id and e.org_id = gm.org_id
  where e.id = _event_id and gm.org_id = _org and gm.profile_id = any (_profile_ids || _me)
  order by gm.profile_id
  for key share of gm;
  perform public.event_series_lock(_event_id);

  select e.* into _event from public.events e where e.id = _event_id and e.org_id = _org;
  if not found or (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_event.group_id)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;
  if _event.series_id is not null or _event.recurrence_frequency is null then
    raise exception 'only a repeating event has every date' using errcode = '22023';
  end if;

  if _event.event_cancelled_at is not null then
    raise exception 'the event is cancelled and takes no answers' using errcode = 'EC001';
  end if;
  perform public.event_answer_save_start(_event_id, null, _profile_ids);

  if _status is null then
    delete from public.event_series_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = any (_profile_ids);
    perform public.event_answer_save_end();
    return;
  end if;
  if not _event.is_rsvp_enabled then
    raise exception 'this event does not ask for replies' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(_people) p
    where ((p ->> 'profile_id')::uuid = any (_profile_ids)) is not true
  ) then
    raise exception 'an answer is only for the people it names' using errcode = '42501';
  end if;

  _asks_others := _event.ask_head_counts and _event.allow_others;
  _family := public.current_family_id();
  _home := coalesce(_family, _me);
  -- Holds off a host's change to what is asked until this is saved.
  perform 1 from public.event_questions q
  where q.org_id = _org and q.event_id = _event_id
  order by q.id
  for share;

  insert into public.event_series_answers as held (org_id, event_id, group_id, profile_id, status)
  select distinct _org, _event_id, _event.group_id, person, _status
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, profile_id) do update
    set status = excluded.status,
        created_at = case when held.status = excluded.status then held.created_at else excluded.created_at end;

  if _status = 'no' then
    delete from public.event_series_food_needs f
    where f.org_id = _org and f.event_id = _event_id and f.profile_id = any (_profile_ids);
    delete from public.event_series_choice_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = any (_profile_ids);
    delete from public.event_series_written_for w
    where w.org_id = _org and w.event_id = _event_id and w.profile_id = any (_profile_ids);
    perform public.event_series_counts_settle(_event_id, _home);
  end if;

  if _saves_words then
    delete from public.event_series_notes n
    where n.org_id = _org and n.event_id = _event_id and n.profile_id = _me;
    insert into public.event_series_notes (org_id, event_id, profile_id, note)
    select _org, _event_id, _me, _said where _said is not null;
    -- Only the questions sent: a form read before one was added never showed its answer.
    delete from public.event_series_short_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me
      and a.question_id in (
        select (given ->> 'question_id')::uuid from pg_catalog.jsonb_array_elements(_short_answers) given);
    insert into public.event_series_short_answers (org_id, event_id, question_id, profile_id, answer)
    select distinct on (q.id) _org, _event_id, q.id, _me, pg_catalog.btrim(a ->> 'answer', E' \t\r\n')
    from pg_catalog.jsonb_array_elements(_short_answers) a
    join public.event_questions q
      on q.id = (a ->> 'question_id')::uuid and q.org_id = _org and q.event_id = _event_id and q.kind = 'short_answer'
    where pg_catalog.btrim(a ->> 'answer', E' \t\r\n') <> '';

    if exists (select 1 from public.event_series_notes n where n.org_id = _org and n.event_id = _event_id and n.profile_id = _me)
       or exists (select 1 from public.event_series_short_answers a where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me) then
      insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
      select distinct _org, _event_id, _event.group_id, _me, person from pg_catalog.unnest(_profile_ids) as person
      on conflict do nothing;
    else
      delete from public.event_series_written_for w
      where w.org_id = _org and w.event_id = _event_id and w.writer_id = _me;
    end if;
  end if;

  -- As rsvp_answer_set(): the caller's own as given, anyone else's only when filled in.
  if _event.ask_food_needs then
    insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
    select distinct on (given.person) _org, _event_id, given.person, given.food_needs
    from (
      select (p ->> 'profile_id')::uuid as person, p ? 'food_needs' as asked,
             nullif(pg_catalog.btrim(p ->> 'food_needs', E' \t\r\n'), '') as food_needs
      from pg_catalog.jsonb_array_elements(_people) p
    ) given
    where _status = 'yes' and ((given.person = _me and given.asked) or given.food_needs is not null)
    on conflict (event_id, profile_id) do update set food_needs = excluded.food_needs;
  end if;
  if _status = 'yes' then
    delete from public.event_series_choice_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me
      and a.question_id in (
        select (given ->> 'question_id')::uuid
        from pg_catalog.jsonb_array_elements(_people) p
        cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
        where (p ->> 'profile_id')::uuid = _me);
    insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
    select distinct on (c.question_id, (p ->> 'profile_id')::uuid)
           _org, _event_id, c.question_id, c.id, (p ->> 'profile_id')::uuid
    from pg_catalog.jsonb_array_elements(_people) p
    cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
    join public.event_question_choices c
      on c.id = (given ->> 'choice_id')::uuid and c.question_id = (given ->> 'question_id')::uuid and c.org_id = _org
    join public.event_questions q
      on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
    on conflict (question_id, profile_id) do update set choice_id = excluded.choice_id;

    if exists (
      select 1
      from public.event_questions q
      where q.org_id = _org and q.event_id = _event_id and q.is_required
        and case q.kind
          when 'short_answer' then not exists (
            select 1 from public.event_series_short_answers a where a.question_id = q.id and a.profile_id = _me)
          else exists (
            select 1 from pg_catalog.unnest(_profile_ids) as person
            where not exists (
              select 1 from public.event_series_choice_answers a where a.question_id = q.id and a.profile_id = person))
          end
    ) then
      raise exception 'a required question has no answer' using errcode = 'EA001';
    end if;
  end if;

  if _counted then
    select c.* into _held
    from public.event_series_counts c
    where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home;
    _adults := coalesce(_others_adults, _held.others_adults, 0);
    _kids := coalesce(_others_kids, _held.others_kids, 0);
    _childcare := coalesce(_childcare_kids, _held.childcare_kids, 0);
    if not _asks_others and (_adults > coalesce(_held.others_adults, 0) or _kids > coalesce(_held.others_kids, 0)) then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    if not (_event.ask_head_counts and _event.ask_childcare) and _childcare > coalesce(_held.childcare_kids, 0) then
      raise exception 'this event does not ask about childcare' using errcode = '22023';
    end if;
    if _adults + _kids > _event.others_limit and _adults + _kids > coalesce(_held.others_adults + _held.others_kids, 0) then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    if _childcare_kids > (
      select count(*) from public.event_series_yes_people(_event_id) y
      where y.is_child and coalesce(y.family_id, y.profile_id) = _home
    ) + (case when _asks_others then _kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;
    if _held.id is null then
      insert into public.event_series_counts (org_id, event_id, family_id, profile_id, others_adults, others_kids, childcare_kids)
      values (_org, _event_id, _family, case when _family is null then _me end, _adults, _kids, _childcare);
    else
      update public.event_series_counts c
         set others_adults = _adults, others_kids = _kids, childcare_kids = _childcare
       where c.id = _held.id and c.org_id = _org;
      -- Others who no longer come have no choice.
      delete from public.event_series_others_choices o
      where o.org_id = _org and o.counts_id = _held.id and o.question_id in (
        select s.question_id from public.event_series_others_choices s
        where s.org_id = _org and s.counts_id = _held.id
        group by s.question_id having sum(s.people) > _adults + _kids);
    end if;
    -- So a set lowered above, or one whose others went down alone, never keeps more childcare than kids.
    perform public.event_series_counts_settle(_event_id, _home);
  end if;

  if num_nonnulls(_others_adults, _others_kids, _others_choices) > 0 then
    if not _asks_others then
      if pg_catalog.jsonb_array_length(coalesce(_others_choices, '[]')) > 0 then
        raise exception 'this event does not ask for others coming' using errcode = '22023';
      end if;
    else
      select c.* into _held
      from public.event_series_counts c
      where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home;
      _kids := coalesce(_held.others_adults + _held.others_kids, 0);
      if exists (
        select 1
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
        join public.event_questions q on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id
        group by q.id
        having sum((given ->> 'people')::int) > _kids
      ) then
        raise exception 'more choices than others coming' using errcode = 'EA003';
      end if;
      if _others_choices is not null and _held.id is not null then
        delete from public.event_series_others_choices o
        where o.org_id = _org and o.counts_id = _held.id
          and o.question_id in (
            select c.question_id
            from pg_catalog.jsonb_array_elements(_others_choices) given
            join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org);
        insert into public.event_series_others_choices (org_id, counts_id, question_id, choice_id, people)
        select _org, _held.id, q.id, c.id, (given ->> 'people')::smallint
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
        join public.event_questions q
          on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
        where (given ->> 'people')::int <> 0;
      end if;
      if exists (
        select 1 from public.event_questions q
        where q.org_id = _org and q.event_id = _event_id and q.kind = 'choice' and q.is_required
          and _kids > (
            select coalesce(sum(o.people), 0) from public.event_series_others_choices o
            where o.org_id = _org and o.counts_id = _held.id and o.question_id = q.id)
      ) then
        raise exception 'others coming have no choice' using errcode = 'EA002';
      end if;
    end if;
  end if;

  _dates := array(select d.occurrence_date from public.event_open_dates(_event_id) d order by 1);
  -- Coming dates that take no replies now, or lie past the window, where the
  -- household already said something.
  _paused := array(
    select d.day
    from (
      select distinct r.occurrence_date as day
      from public.rsvps r
      join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
      where r.org_id = _org and r.event_id = _event_id and coalesce(p.family_id, p.id) = _home
        and r.occurrence_date <> all (_dates)
    ) d
    cross join lateral public.event_date_times(_event_id, d.day) t
    where t.ends_at > pg_catalog.now() and not public.event_date_is_cancelled(_event_id, d.day)
    order by 1);
  if _paused <> '{}' then
    perform public.event_date_lock(_event_id, d.day)
    from (select u.day from pg_catalog.unnest(_dates || _paused) as u (day) order by 1) d;
  end if;
  -- The caller's own choice sent empty leaves the dates too.
  delete from public.event_choice_answers a
  where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me and a.occurrence_date = any (_dates || _paused)
    and _status = 'yes' and _me = any (_profile_ids)
    and a.question_id in (
      select (given ->> 'question_id')::uuid
      from pg_catalog.jsonb_array_elements(_people) p
      cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
      where (p ->> 'profile_id')::uuid = _me);
  _refused := public.event_series_apply(
    _event_id, _dates,
    array(select distinct person from pg_catalog.unnest(_profile_ids) as person),
    'replace', case when _saves_words then _me end);

  -- There a Going keeps its spot or number, with what is said now. Any other
  -- answer goes, and so do counts with nobody named Going: the date is filled,
  -- in the order people answered, when its turn comes.
  delete from public.rsvps r
  where r.org_id = _org and r.event_id = _event_id and r.user_id = any (_profile_ids)
    and r.occurrence_date = any (_paused) and (_status = 'no' or r.status <> 'yes');
  if _status = 'yes' and _paused <> '{}' then
    _refused := _refused || public.event_series_apply(
      _event_id, _paused,
      array(select distinct person from pg_catalog.unnest(_profile_ids) as person),
      'paused', case when _saves_words then _me end);
    delete from public.event_answer_counts c
    where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home
      and c.occurrence_date = any (_paused)
      and not exists (
        select 1 from public.rsvps r
        join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
        where r.org_id = _org and r.event_id = _event_id and r.occurrence_date = c.occurrence_date
          and coalesce(p.family_id, p.id) = _home and r.status = 'yes');
  end if;

  perform public.event_answer_save_end();

  return query
  select d.day, t.starts_at, greatest(_event.spot_limit - public.event_spots_taken(_event_id, d.day), 0)
  from pg_catalog.unnest(_refused) as d (day)
  cross join lateral public.event_date_times(_event_id, d.day) t
  -- A cancelled date, or a day the event left, is not one to name.
  where (select f.is_held from public.event_date_facts(_event_id, d.day) f)
  order by d.day;
end;
$$;

comment on function public.rsvp_set_every_date(uuid, uuid[], text, boolean, text, jsonb, jsonb, smallint, smallint, smallint, jsonb) is
  'Sets or clears (no _status) the answer of each named person for every date of a repeating event, with what a Going answer says, and writes it onto every date that has not ended and is not cancelled. All of it or none. _saves_words false leaves the caller''s note and short answers alone; true saves them as given, named or not. Counts left out keep their value. Returns each date that kept the household''s earlier others coming because the new number does not fit, with the spots left there. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of, and every row read or written carries that org_id. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for nobody named, an event that does not repeat or ask for replies, or more said than Going takes, EC001 while the whole event is cancelled, and HC001, HC002, EA001, EA002 and EA003 as rsvp_answer_set() does. The only client path that writes an answer for every date.';

create function public.event_series_thaw(_event_id uuid, _dates date[])
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  delete from public.rsvps r
  where r.event_id = _event_id and r.occurrence_date = any (_dates) and r.from_series
    and not exists (
      select 1 from public.event_series_answers a
      where a.org_id = r.org_id and a.event_id = r.event_id and a.profile_id = r.user_id and a.status = r.status);
  delete from public.event_answer_notes n
  where n.event_id = _event_id and n.occurrence_date = any (_dates) and n.from_series
    and not exists (
      select 1 from public.event_series_notes s
      where s.org_id = n.org_id and s.event_id = n.event_id and s.profile_id = n.profile_id);
  delete from public.event_short_answers n
  where n.event_id = _event_id and n.occurrence_date = any (_dates) and n.from_series
    and not exists (
      select 1 from public.event_series_short_answers s
      where s.org_id = n.org_id and s.question_id = n.question_id and s.profile_id = n.profile_id);
  delete from public.event_answer_food_needs f
  using public.rsvps r
  where f.event_id = _event_id and f.occurrence_date = any (_dates)
    and r.org_id = f.org_id and r.event_id = f.event_id and r.occurrence_date = f.occurrence_date
    and r.user_id = f.profile_id and r.from_series
    and not exists (
      select 1 from public.event_series_food_needs s
      where s.org_id = f.org_id and s.event_id = f.event_id and s.profile_id = f.profile_id);
  delete from public.event_choice_answers c
  using public.rsvps r
  where c.event_id = _event_id and c.occurrence_date = any (_dates)
    and r.org_id = c.org_id and r.event_id = c.event_id and r.occurrence_date = c.occurrence_date
    and r.user_id = c.profile_id and r.from_series
    and not exists (
      select 1 from public.event_series_choice_answers s
      where s.org_id = c.org_id and s.question_id = c.question_id and s.profile_id = c.profile_id);
end;
$$;

comment on function public.event_series_thaw(uuid, date[]) is
  'Internal: just before cancelled dates are restored, drops what was copied onto them from answers for every date that have since ended or changed. The dates are filled again once they are on, after those already waiting. Answers given for the date itself stay. SECURITY DEFINER because it writes rows of other people. Tenant anchor: its callers, which match the event to an org first; every row it compares shares the org_id. Granted to nobody.';

-- ── Cancel, restore, remove ─────────────────────────────────────────────────
create function public.event_four_weeks_after(_from timestamptz, _zone text) returns timestamptz
  language sql immutable set search_path = ''
as $$
  select ((_from at time zone _zone) + interval '28 days') at time zone _zone;
$$;

comment on function public.event_four_weeks_after(timestamptz, text) is
  'Internal: 28 days later at the same clock time in a zone, across a clock change too. How long the dates of an event cancelled as a whole show Cancelled.';

create function public.event_cancel(_event_id uuid, _occurrence_date date default null)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _root public.events;
  _zone text;
  _now timestamptz;
  _state record;
  _done integer;
begin
  if auth.uid() is null or _org is null or not public.can_manage_event(_event_id) then
    raise exception 'only a host can cancel an event' using errcode = '42501';
  end if;
  -- Every answer holds this row for share before it takes a date, so nothing
  -- else of the event moves until this is done.
  select e.* into _root from public.events e where e.id = _event_id and e.org_id = _org for update;
  if not found or not public.can_manage_event(_event_id) then
    raise exception 'only a host can cancel an event' using errcode = '42501';
  end if;
  if _root.series_id is not null then
    raise exception 'a cancel names the event, not a date edited on its own' using errcode = '22023';
  end if;
  select o.timezone into _zone from public.organizations o where o.id = _org;
  _now := pg_catalog.clock_timestamp();

  -- Cancelled already: the first cancel's four weeks stand.
  if _root.event_cancelled_at is not null then
    return;
  end if;

  if _occurrence_date is null or _root.recurrence_frequency is null then
    if not exists (select 1 from public.event_next_date(_event_id, _now)) then
      raise exception 'the event has started and can no longer change' using errcode = 'EC003';
    end if;
    update public.events e
       set event_cancelled_at = _now,
           event_cancel_shown_until = case when _root.recurrence_frequency is not null
             then public.event_four_weeks_after(_now, _zone) end
     where e.org_id = _org and (e.id = _event_id or e.series_id = _event_id);
    return;
  end if;

  -- Deleting a date takes only that date's row, so the row is locked before it is read.
  perform 1
  from public.events e
  where e.org_id = _org and e.series_id = _event_id
    and (coalesce(e.series_occurrence_date, e.start_time) at time zone _zone)::date = _occurrence_date
  for update;
  select * into _state from public.event_date_state(_event_id, _occurrence_date);
  if _state.state = 'date_cancelled' then
    return;
  end if;
  if _state.state <> 'on' then
    raise exception 'the event has no such date' using errcode = '22023';
  end if;
  if _state.starts_at <= _now then
    raise exception 'the event has started and can no longer change' using errcode = 'EC003';
  end if;

  if _state.exception_id is not null then
    update public.events e set is_cancelled = true, date_cancelled_at = _now
    where e.id = _state.exception_id and e.org_id = _org;
  else
    -- created_by is the maker's, so the row doesn't tell who cancelled.
    insert into public.events (
      org_id, group_id, series_id, series_occurrence_date, title, description, location, calendar_id, created_by,
      is_rsvp_enabled, start_time, end_time, is_cancelled, date_cancelled_at, cancel_placeholder)
    values (
      _org, _root.group_id, _event_id, _state.starts_at, _root.title, _root.description, _root.location,
      _root.calendar_id, _root.created_by, _root.is_rsvp_enabled, _state.starts_at,
      _state.starts_at + (_root.end_time - _root.start_time), true, _now, true);
  end if;
  get diagnostics _done = row_count;
  if _done <> 1 then
    raise exception 'the date was not cancelled' using errcode = 'P0002';
  end if;
end;
$$;

comment on function public.event_cancel(uuid, date) is
  'Cancels one date of a repeating event, or with no date the event: its one date, or every date still to come. Writes no answer and no notice. Does nothing when it is cancelled already. Raises 42501 for anyone can_manage_event() refuses, EC003 once the date has started or nothing is to come, by the date''s own time, and 22023 for a day the event does not have, a deleted date or a one-date row''s id. Tenant anchor: the caller''s own org (app_current_org_id()), which the event row must be in; every row written carries it.';

create function public.event_restore(_event_id uuid, _occurrence_date date default null)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _root public.events;
  _zone text;
  _now timestamptz;
  _state record;
  _held public.events;
  _dates date[];
  _people uuid[];
  _done integer;
begin
  if auth.uid() is null or _org is null or not public.can_manage_event(_event_id) then
    raise exception 'only a host can restore an event' using errcode = '42501';
  end if;
  select e.* into _root from public.events e where e.id = _event_id and e.org_id = _org for update;
  if not found or not public.can_manage_event(_event_id) then
    raise exception 'only a host can restore an event' using errcode = '42501';
  end if;
  if _root.series_id is not null then
    raise exception 'a restore names the event, not a date edited on its own' using errcode = '22023';
  end if;
  select o.timezone into _zone from public.organizations o where o.id = _org;
  _now := pg_catalog.clock_timestamp();

  if _occurrence_date is null or _root.recurrence_frequency is null then
    if _root.event_cancelled_at is null then
      return;
    end if;
    if not exists (select 1 from public.event_next_date(_event_id, _now)) then
      raise exception 'the event has started and can no longer change' using errcode = 'EC003';
    end if;

    -- What started meanwhile was not held, and must not look as if it was.
    update public.events e
       set is_cancelled = true, date_cancelled_at = coalesce(e.date_cancelled_at, _root.event_cancelled_at),
           cancel_hidden = coalesce(e.start_time > _root.event_cancel_shown_until, false)
     where e.org_id = _org and e.series_id = _event_id
       and e.start_time > _root.event_cancelled_at and e.start_time <= _now
       and (not e.is_cancelled or e.date_cancelled_at is not null);
    insert into public.events (
      org_id, group_id, series_id, series_occurrence_date, title, description, location, calendar_id, created_by,
      is_rsvp_enabled, start_time, end_time, is_cancelled, date_cancelled_at, cancel_placeholder, cancel_hidden)
    select _org, _root.group_id, _event_id, d.starts_at, _root.title, _root.description, _root.location,
           _root.calendar_id, _root.created_by, _root.is_rsvp_enabled, d.starts_at,
           d.starts_at + (_root.end_time - _root.start_time), true, _root.event_cancelled_at, true,
           coalesce(d.starts_at > _root.event_cancel_shown_until, false)
    from public.event_coming_dates(_event_id, _root.event_cancelled_at, _now) d
    where d.exception_id is null and _root.recurrence_frequency is not null;

    _dates := array(
      select d.day
      from (
        select distinct r.occurrence_date as day
        from public.rsvps r
        where r.org_id = _org and r.event_id = _event_id and r.from_series
      ) d
      cross join lateral public.event_date_state(_event_id, d.day) s
      left join public.events x on x.id = s.exception_id and x.org_id = _org
      where s.state = 'event_cancelled' and s.starts_at > _now and x.date_cancelled_at is null
      order by 1);
    perform public.event_series_thaw(_event_id, _dates);

    -- The triggers on the event's own row then move in who waited, and after
    -- them fill the dates from the answers for every date.
    update public.events e
       set event_cancelled_at = null, event_cancel_shown_until = null
     where e.org_id = _org and (e.id = _event_id or e.series_id = _event_id);
    get diagnostics _done = row_count;
    if _done = 0 then
      raise exception 'the event was not restored' using errcode = 'P0002';
    end if;

    delete from public.event_removals x
    where x.org_id = _org and x.event_id = _event_id and x.occurrence_date is null;
    return;
  end if;

  if _root.event_cancelled_at is not null then
    raise exception 'the whole event is cancelled; restore it first' using errcode = 'EC002';
  end if;
  -- Deleting a date takes only that date's row, so the row is locked before it is read.
  perform 1
  from public.events e
  where e.org_id = _org and e.series_id = _event_id
    and (coalesce(e.series_occurrence_date, e.start_time) at time zone _zone)::date = _occurrence_date
  for update;
  select * into _state from public.event_date_state(_event_id, _occurrence_date);
  if _state.state = 'on' then
    return;
  end if;
  if _state.state <> 'date_cancelled' then
    raise exception 'the event has no such cancelled date' using errcode = '22023';
  end if;
  if _state.starts_at <= _now then
    raise exception 'the event has started and can no longer change' using errcode = 'EC003';
  end if;

  perform public.event_series_thaw(_event_id, array[_occurrence_date]);
  select e.* into _held from public.events e where e.id = _state.exception_id and e.org_id = _org;
  -- The triggers on events then move in who waited, and after them fill the
  -- date from the answers for every date.
  if _held.cancel_placeholder and public.event_falls_on(_event_id, _occurrence_date) then
    delete from public.events e where e.id = _held.id and e.org_id = _org;
  else
    update public.events e
       set is_cancelled = false, date_cancelled_at = null, cancel_placeholder = false, cancel_hidden = false
     where e.id = _held.id and e.org_id = _org;
  end if;
  get diagnostics _done = row_count;
  if _done <> 1 then
    raise exception 'the date was not restored' using errcode = 'P0002';
  end if;

  -- Someone still Going to every date may have changed what they say with it.
  _people := array(
    select r.user_id
    from public.rsvps r
    join public.event_series_answers a
      on a.org_id = r.org_id and a.event_id = r.event_id and a.profile_id = r.user_id and a.status = 'yes'
    where r.org_id = _org and r.event_id = _event_id and r.occurrence_date = _occurrence_date
      and r.from_series and r.status = 'yes');
  if _people <> '{}' and (select t.is_open from public.event_date_times(_event_id, _occurrence_date) t) then
    perform public.event_series_hold(_event_id, _people);
    perform public.event_series_apply(_event_id, array[_occurrence_date], _people, 'clear');
  end if;

  delete from public.event_removals x
  where x.org_id = _org and x.event_id = _event_id and x.occurrence_date = _occurrence_date;
end;
$$;

comment on function public.event_restore(uuid, date) is
  'Puts a cancelled event, or one cancelled date of a repeating event, back with the answers it had, and ends every removal of what came back. Restoring the event marks each date that started meanwhile cancelled for good, and leaves dates that were deleted or cancelled on their own as they are. Waiting answers move in first, then answers for every date fill what they lack. Does nothing when it is on already. Raises 42501 for anyone can_manage_event() refuses, EC003 once the date has started or nothing is to come, EC002 for one date while the whole event is cancelled, and 22023 for a deleted date or a day the event does not have. Writes no notice but the one a move-in from the waiting list owes. Tenant anchor: the caller''s own org (app_current_org_id()), which the event row must be in; every row written carries it.';

-- Moving in from a waiting list only counts from inside a trigger (rsvps_admit()).
create trigger events_free_spots_on_restore
  after update on public.events
  for each row when (old.event_cancelled_at is not null and new.event_cancelled_at is null and new.series_id is null)
  execute function public.events_free_spots();
-- The name sorts after events_free_spots_*: someone already waiting is before anyone new.
create trigger events_z_fill_every_date_on_restore
  after update on public.events
  for each row when (old.event_cancelled_at is not null and new.event_cancelled_at is null
    and new.series_id is null and new.recurrence_frequency is not null)
  execute function public.events_fill_every_date();

create function public.event_remove_from_calendar(_event_id uuid, _occurrence_date date default null)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _root public.events;
  _state text;
begin
  select e.* into _root
  from public.events e
  where e.id = _event_id and e.org_id = _org and e.series_id is null and public.is_group_member(e.group_id)
  for share;
  if _me is null or not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _occurrence_date is not null and _root.recurrence_frequency is not null then
    select s.state into _state from public.event_date_state(_event_id, _occurrence_date) s;
  end if;
  if _root.event_cancelled_at is not null and _state is distinct from 'on' then
    _occurrence_date := null;
  elsif _state is distinct from 'date_cancelled' then
    raise exception 'only a cancelled event comes off a calendar' using errcode = '22023';
  end if;

  insert into public.event_removals (org_id, group_id, event_id, occurrence_date, profile_id)
  values (_org, _root.group_id, _event_id, _occurrence_date, _me)
  on conflict on constraint event_removals_once do nothing;
end;
$$;

comment on function public.event_remove_from_calendar(uuid, date) is
  'Takes a cancelled event, or one date cancelled on its own, off the caller''s own calendar, Home and subscribed calendars. While the whole event is cancelled every cancelled date of it goes, whichever is named. Raises 42501 outside the event''s group and 22023 for an event or date that is on or deleted. Tenant anchor: the caller''s own org and auth.uid(); it writes only the caller''s row. SECURITY DEFINER because nobody may write event_removals directly.';

create function public.cancelled_events(_group_id uuid default null)
  returns table (event_id uuid, occurrence_date date, group_id uuid, title text, starts_at timestamptz, is_every_date boolean)
  language sql stable security definer set search_path = ''
as $$
  select c.*
  from (
    select e.id as event_id,
      case when e.recurrence_frequency is not null then n.occurrence_date end as occurrence_date,
      e.group_id, e.title, n.starts_at, e.recurrence_frequency is not null as is_every_date
    from public.events e
    cross join lateral public.event_next_date(e.id, pg_catalog.now()) n
    where e.org_id = public.app_current_org_id() and e.series_id is null and e.event_cancelled_at is not null
      and (_group_id is null or e.group_id = _group_id)
      and public.can_manage_event(e.id)
    union all
    select root.id, (d.series_occurrence_date at time zone o.timezone)::date, d.group_id, d.title, d.start_time, false
    from public.events d
    join public.events root on root.id = d.series_id and root.org_id = d.org_id and root.event_cancelled_at is null
    join public.organizations o on o.id = d.org_id
    where d.org_id = public.app_current_org_id() and d.date_cancelled_at is not null
      and d.start_time > pg_catalog.now()
      and (_group_id is null or d.group_id = _group_id)
      and public.can_manage_event(root.id)
  ) c
  order by c.starts_at, c.title, c.event_id;
$$;

comment on function public.cancelled_events(uuid) is
  'The cancelled events and dates the caller can still restore, in one group or all of theirs, soonest first. An event cancelled as a whole comes once, at its next date, for as long as it has one to come; a date cancelled on its own then counts as one, and is not listed beside it. Never says who removed what. Tenant anchor: app_current_org_id(); can_manage_event() decides each row.';

-- ── Reminders and requests to answer ────────────────────────────────────────
-- As in 20261231210000_requests_to_answer.sql, with a cancelled date told from
-- one that is deleted or gone.
create or replace function public.event_notice_claim(
  _org_id uuid,
  _event_id uuid,
  _occurrence_date date,
  _edited_id uuid,
  _remind boolean,
  _ask boolean,
  _after uuid,
  _limit integer
) returns table (
  profile_id uuid,
  message text,
  email text,
  first_name text,
  preferred_name text,
  about jsonb,
  was_pushed boolean,
  push_reminders boolean,
  email_reminders boolean,
  push_requests boolean,
  email_requests boolean
)
  language plpgsql security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  _facts record;
  _kind text := case when _remind then 'reminder' else 'request' end;
  _asking boolean;
  _new boolean;
begin
  select f.* into _facts from public.event_date_facts(_event_id, _occurrence_date) f;

  if _facts.org_id is null or _facts.org_id is distinct from _org_id then
    raise exception 'event notice claim rejected: event % is not in org %', _event_id, _org_id
      using errcode = 'ER001';
  end if;
  if _edited_id is not null and not exists (
    select 1 from public.events e
    where e.id = _edited_id and e.org_id = _org_id and e.series_id = _event_id
  ) then
    raise exception 'event notice claim rejected: % is not a date of event %', _edited_id, _event_id
      using errcode = 'ER001';
  end if;

  if not (_remind or _ask) or _facts.starts_at <= pg_catalog.now() then
    return;
  end if;
  -- A firing that meets a cancelled date uses up what is due, so a restore after
  -- it sends nothing late. A list made before the cancel keeps who is unsent.
  if public.event_date_is_cancelled(_event_id, _occurrence_date) then
    insert into public.event_reminder_passes (org_id, event_id, occurrence_date, kind)
    select _org_id, _event_id, _occurrence_date, due.kind
    from (values ('reminder', _remind), ('request', _ask)) as due (kind, is_due)
    where due.is_due
    on conflict do nothing;
    return;
  end if;
  if not _facts.is_held then
    return;
  end if;
  _asking := _ask and _facts.rsvps_on
    and (_facts.reply_by is null or _facts.reply_by > pg_catalog.now());
  if not _remind and not _asking then
    return;
  end if;

  insert into public.event_reminder_passes (org_id, event_id, occurrence_date, kind)
  values (_org_id, _event_id, _occurrence_date, _kind)
  on conflict do nothing;

  _new := found;
  if _new and _remind then
    insert into public.event_reminder_sends (org_id, event_id, occurrence_date, kind, profile_id, message)
    select _org_id, _event_id, _occurrence_date, _kind, p.id, 'reminder'
    from public.profiles p
    join public.group_members gm
      on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = p.id
    join public.rsvps r
      on r.org_id = _org_id and r.event_id = _event_id and r.occurrence_date = _occurrence_date
     and r.user_id = p.id and r.status in ('yes', 'maybe') and r.waiting_order is null
    where p.org_id = _org_id and p.has_login and p.role <> 'pending';
  end if;

  -- The request list goes by its own pass: RSVPs may be turned on after the reminder list was made.
  if _asking and _remind then
    insert into public.event_reminder_passes (org_id, event_id, occurrence_date, kind)
    values (_org_id, _event_id, _occurrence_date, 'request')
    on conflict do nothing;
    _new := found;
  end if;

  if _asking and _new then
    with silent as (
      select p.id, p.has_login, p.family_id
      from public.profiles p
      join public.group_members gm
        on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = p.id
      where p.org_id = _org_id and p.role <> 'pending'
        and not exists (
          select 1 from public.rsvps r
          where r.org_id = _org_id and r.event_id = _event_id
            and r.occurrence_date = _occurrence_date and r.user_id = p.id)
        and not exists (
          select 1 from public.event_series_answers a
          where a.org_id = _org_id and a.event_id = _event_id and a.profile_id = p.id)
    ),
    listed as (
      select s.id, case when s.has_login then 'request' else 'subject' end as message
      from silent s
      where s.has_login or s.family_id is not null
      union all
      -- The people of the group each household of someone without an account can be told through.
      select p.id, 'household'
      from public.profiles p
      join public.group_members gm
        on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = p.id
      where p.org_id = _org_id and p.has_login and p.role <> 'pending'
        and p.family_id in (select s.family_id from silent s where not s.has_login)
        and p.id not in (select s.id from silent s)
    )
    insert into public.event_reminder_sends (org_id, event_id, occurrence_date, kind, profile_id, message)
    select _org_id, _event_id, _occurrence_date, _kind, l.id, l.message
    from listed l
    on conflict do nothing;
  end if;

  -- The list may have been made by an earlier call, so whether to ask is read again.
  _asking := _ask and _facts.rsvps_on
    and (_facts.reply_by is null or _facts.reply_by > pg_catalog.now());

  return query
  with open as materialized (
    select x.profile_id, x.message, p.family_id
    from public.event_reminder_sends x
    join public.profiles p on p.id = x.profile_id and p.org_id = _org_id
    join public.group_members gm
      on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = p.id
    where x.org_id = _org_id and x.event_id = _event_id
      and x.occurrence_date = _occurrence_date and x.kind = _kind
      and x.message <> 'subject'
      and p.role <> 'pending'
      and (_after is null or x.profile_id > _after)
      and x.sent_at is null
      and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
  ),
  silent as materialized (
    select s.id, s.family_id,
      coalesce(nullif(pg_catalog.btrim(s.preferred_name), ''), nullif(pg_catalog.btrim(s.first_name), '')) as name
    from public.event_reminder_sends x
    join public.profiles s on s.id = x.profile_id and s.org_id = _org_id
    join public.group_members gm
      on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = s.id
    where _asking
      and x.org_id = _org_id and x.event_id = _event_id
      and x.occurrence_date = _occurrence_date and x.kind = _kind
      and x.message = 'subject'
      and not s.has_login and s.role <> 'pending' and s.family_id is not null
      and not exists (
        select 1 from public.rsvps r
        where r.org_id = _org_id and r.event_id = _event_id
          and r.occurrence_date = _occurrence_date and r.user_id = s.id)
      and not exists (
        select 1 from public.event_series_answers a
        where a.org_id = _org_id and a.event_id = _event_id and a.profile_id = s.id)
  ),
  named as (
    select s.family_id, pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object('id', s.id, 'name', s.name) order by s.name, s.id) as people
    from silent s
    group by s.family_id
  ),
  fitting as (
    select o.profile_id, coalesce(n.people, '[]'::jsonb) as people,
      case
        when o.message = 'reminder' and exists (
          select 1 from public.rsvps r
          where r.org_id = _org_id and r.event_id = _event_id
            and r.occurrence_date = _occurrence_date and r.user_id = o.profile_id
            and r.status in ('yes', 'maybe') and r.waiting_order is null) then 'reminder'
        when o.message = 'request' and _asking
          and not exists (
            select 1 from public.rsvps r
            where r.org_id = _org_id and r.event_id = _event_id
              and r.occurrence_date = _occurrence_date and r.user_id = o.profile_id)
          and not exists (
            select 1 from public.event_series_answers a
            where a.org_id = _org_id and a.event_id = _event_id and a.profile_id = o.profile_id) then 'request'
        when n.people is not null then 'household'
      end as message
    from open o
    left join named n on n.family_id = o.family_id
  ),
  page as (
    select f.profile_id, f.message, f.people
    from fitting f
    where f.message is not null
    order by f.profile_id
    limit _limit
  ),
  claimed as (
    update public.event_reminder_sends x
       set claimed_at = pg_catalog.now()
      from page g
     where x.org_id = _org_id and x.event_id = _event_id
       and x.occurrence_date = _occurrence_date and x.kind = _kind
       and x.profile_id = g.profile_id
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.profile_id, x.pushed_at, g.message, g.people
  )
  select c.profile_id, c.message, p.email, p.first_name, p.preferred_name, c.people,
    c.pushed_at is not null,
    coalesce(h.push_reminders, true), coalesce(h.email_reminders, false),
    coalesce(h.push_requests, true), coalesce(h.email_requests, false)
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
  order by c.profile_id;
end;
$$;


comment on function public.event_notice_claim(uuid, uuid, date, uuid, boolean, boolean, uuid, integer) is
  'Fixes who one date of an event sends its reminder and its request to answer to, when that list does not exist yet, then claims at most _limit people past _after who still fit, with what to send, the household members without an account to name, and their choices. For a cancelled date it returns nobody and records what was due as handled. Tenant anchor: the event''s own org_id, compared with _org_id; a mismatch raises ER001. service_role only.';

-- As in 20261231220000_event_answer_notices.sql, but an email about a cancelled date is kept, and
-- queued_emails_due() leaves it out until the date is on again.
create or replace function public.queued_event_emails_prune(_org_id uuid) returns integer
  language sql security invoker set search_path = ''
as $$
  with gone as (
    delete from public.queued_emails q
    where q.org_id = _org_id
      and q.event_id is not null
      and not exists (
        select 1
        from public.event_date_facts(q.event_id, q.event_date) f
        cross join lateral public.event_date_state(q.event_id, q.event_date) d
        join public.events e on e.id = q.event_id and e.org_id = _org_id
        join public.profiles p on p.id = q.profile_id and p.org_id = _org_id
        join public.group_members gm
          on gm.org_id = _org_id and gm.group_id = f.group_id and gm.profile_id = p.id
        left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
        left join public.rsvps own
          on own.org_id = _org_id and own.event_id = q.event_id
         and own.occurrence_date = q.event_date and own.user_id = p.id
        where f.org_id = _org_id
          and (f.is_held or d.state in ('date_cancelled', 'event_cancelled'))
          and f.starts_at > pg_catalog.now()
          and e.reminder_days_before > 0
          and p.role <> 'pending'
          and not exists (
            select 1 from public.group_settings s
            where s.org_id = _org_id and s.group_id = f.group_id and not s.event_reminders_enabled)
          and case q.event_message
                when 'reminder' then coalesce(h.email_reminders, false)
                  and own.status in ('yes', 'maybe') and own.waiting_order is null
                when 'request' then coalesce(h.email_requests, false) and own.status is null
                  and not exists (
                    select 1 from public.event_series_answers a
                    where a.org_id = _org_id and a.event_id = q.event_id and a.profile_id = p.id)
                else coalesce(h.email_requests, false)
              end
          and ((q.event_message = 'reminder' and coalesce(pg_catalog.cardinality(q.event_about), 0) = 0)
               or (f.rsvps_on and (f.reply_by is null or f.reply_by > pg_catalog.now())))
          and not exists (
            select 1
            from pg_catalog.unnest(q.event_about) as named(id)
            where not exists (
              select 1
              from public.profiles s
              join public.group_members sm
                on sm.org_id = _org_id and sm.group_id = f.group_id and sm.profile_id = s.id
              where s.id = named.id and s.org_id = _org_id
                and not s.has_login and s.role <> 'pending' and s.family_id = p.family_id
                and not exists (
                  select 1 from public.rsvps r
                  where r.org_id = _org_id and r.event_id = q.event_id
                    and r.occurrence_date = q.event_date and r.user_id = s.id)
                and not exists (
                  select 1 from public.event_series_answers a
                  where a.org_id = _org_id and a.event_id = q.event_id and a.profile_id = s.id)))
      )
    returning 1
  )
  select count(*)::integer + public.event_answer_emails_prune(_org_id) from gone;
$$;

comment on function public.queued_event_emails_prune(uuid) is
  'Deletes one church''s held-back event emails that should no longer go: the date is deleted or gone, the time to answer has passed, the person left or turned the email off, or an answer changed. One for a cancelled date stays, for a restore. Emails to hosts about answers go with event_answer_emails_prune(). Returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';

comment on column public.queued_emails.event_id is
  'The event an event reminder or a request to answer is about, on the series for any of its dates; null for any other email. queued_event_emails_prune() checks these rows again before they go, and queued_emails_due() leaves them out while their date is cancelled.';

create function public.queued_emails_due(_org_id uuid, _now timestamptz, _stale_before timestamptz, _limit integer)
  returns table (id uuid)
  language sql stable set search_path = ''
as $$
  select q.id
  from public.queued_emails q
  where q.org_id = _org_id
    and q.send_after <= _now
    and (q.claimed_at is null or q.claimed_at < _stale_before)
    and (q.event_id is null or public.event_date_is_on(q.org_id, q.event_id, q.event_date))
  order by q.created_at
  limit _limit;
$$;

comment on function public.queued_emails_due(uuid, timestamptz, timestamptz, integer) is
  'One church''s queued emails that may go now, oldest first: past send_after, claimed by nobody or by a firing that stopped, and not about a date that is cancelled. Tenant anchor: _org_id, matched on every row. service_role only.';

-- ── What hosts are told about answers ───────────────────────────────────────
-- As before, and an event cancelled as a whole has nothing to tell of every
-- date. One cancelled date is left out already, because it is not held.
create or replace function public.event_answer_holds(
  _org_id uuid, _host_id uuid, _mode text, _event_id uuid, _profile_id uuid, _date date) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.profiles h on h.id = _host_id and h.org_id = e.org_id and h.has_login and h.role <> 'pending'
    join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id and gm.profile_id = _profile_id
    join public.profiles p on p.id = gm.profile_id and p.org_id = e.org_id and p.role <> 'pending'
    left join public.event_answer_choices c on c.event_id = e.id and c.org_id = e.org_id and c.profile_id = h.id
    where e.id = _event_id and e.org_id = _org_id
      and coalesce(c.choice, 'daily') = _mode
      and public.event_chat_host(e.id, h.id)
      and case when _date is null then e.is_rsvp_enabled and e.event_cancelled_at is null else exists (
        select 1
        from public.event_date_facts(e.id, _date) f
        cross join lateral public.event_date_times(e.id, _date) t
        where f.is_held and f.rsvps_on and t.ends_at > pg_catalog.now()) end);
$$;

-- ── Who can call what ───────────────────────────────────────────────────────
revoke execute on function
  public.event_date_state(uuid, date),
  public.event_date_is_cancelled(uuid, date),
  public.event_coming_dates(uuid, timestamptz, timestamptz),
  public.event_next_date(uuid, timestamptz),
  public.event_date_is_on(uuid, uuid, date),
  public.event_refuse_edit(boolean),
  public.events_delete_cancelled_date(),
  public.events_refuse_cancelled(),
  public.event_questions_refuse_cancelled(),
  public.events_cancelled_dates_follow(),
  public.event_refuse_answer(uuid, date),
  public.rsvps_refuse_cancelled(),
  public.event_series_thaw(uuid, date[]),
  public.event_four_weeks_after(timestamptz, text),
  public.queued_emails_due(uuid, timestamptz, timestamptz, integer)
  from public, anon, authenticated;

grant execute on function
  public.event_date_state(uuid, date),
  public.event_date_is_cancelled(uuid, date),
  public.event_date_is_on(uuid, uuid, date),
  public.queued_emails_due(uuid, timestamptz, timestamptz, integer)
  to service_role;

revoke execute on function
  public.event_cancel(uuid, date),
  public.event_restore(uuid, date),
  public.event_remove_from_calendar(uuid, date),
  public.cancelled_events(uuid)
  from public, anon;
grant execute on function
  public.event_cancel(uuid, date),
  public.event_restore(uuid, date),
  public.event_remove_from_calendar(uuid, date),
  public.cancelled_events(uuid)
  to authenticated;
