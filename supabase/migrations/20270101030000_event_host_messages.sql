-- A host writes to the people of one event date: everyone, or the people with
-- one answer. The message and who it was sent to are stored, so its readers can
-- read it whole on the event page and hosts can see what was sent. Additive:
-- installed app versions read and write the same rows as before.
--
-- A message about a date of a repeating event holds the date's position in the
-- event, 0 for the first, and not its day. Moving every date then keeps each
-- message on its date, whoever moves it and with whatever app version.

-- ── What was sent ───────────────────────────────────────────────────────────
create table public.event_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  date_event_id uuid,
  step integer constraint event_messages_step_check check (step >= 0),
  lost_on date,
  sent_for date not null,
  ends_at timestamptz not null,
  sender_id uuid,
  request_id uuid not null,
  choice text not null
    constraint event_messages_choice_check check (choice in ('everyone', 'going', 'maybe', 'no', 'no_reply')),
  body text not null
    constraint event_messages_body_check check (btrim(body, E' \t\r\n') <> '' and char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  people integer,
  waiting integer,
  missed integer,
  constraint event_messages_place_check check ((step is null) = (lost_on is not null)),
  constraint event_messages_finished_check check (
    (finished_at is null and num_nonnulls(people, waiting, missed) = 0)
    or (finished_at is not null and num_nulls(people, waiting, missed) = 0)),
  constraint event_messages_org_key unique (id, org_id),
  constraint event_messages_request_key unique (event_id, sender_id, request_id),
  constraint event_messages_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_messages_date_event_fkey
    foreign key (date_event_id, org_id) references public.events (id, org_id) on delete set null (date_event_id),
  constraint event_messages_sender_fkey
    foreign key (sender_id, org_id) references public.profiles (id, org_id) on delete set null (sender_id)
);

create index event_messages_org_id_idx on public.event_messages (org_id);
create index event_messages_event_idx on public.event_messages (event_id, org_id);
create index event_messages_date_event_idx on public.event_messages (date_event_id, org_id);
create index event_messages_sender_idx on public.event_messages (sender_id, org_id);

comment on table public.event_messages is
  'One message a host sent about one event date. No client role reads or writes it: hosts read it through event_messages_sent(), and the people it was sent to through event_messages_received(). Kept as long as the event.';
comment on column public.event_messages.event_id is
  'The event, on the series for any date of a repeating one.';
comment on column public.event_messages.date_event_id is
  'The row of a date that was edited, cancelled or deleted on its own; the message stays with that row. Null for a date with none.';
comment on column public.event_messages.step is
  'The date''s position in the repeating event, 0 for the first and for an event that does not repeat. Null when a change to how the event repeats removed the date.';
comment on column public.event_messages.lost_on is
  'The day a removed date had, so a later change that brings the day back finds its messages again.';
comment on column public.event_messages.sent_for is
  'The date''s day when the message was sent, for the sender''s and the readers'' own data download.';
comment on column public.event_messages.ends_at is
  'When the date ended as it was at the send. An email that waits for the daily limit is no use after it.';
comment on column public.event_messages.request_id is
  'Made by the form, so a double tap or a retry finds the message already sent.';
comment on column public.event_messages.people is
  'How many people got it, fixed at the end of the send. waiting is how many of them get it by an email that waits for the daily limit, and missed how many the send failed for.';

alter table public.event_messages enable row level security;
revoke all on public.event_messages from anon, authenticated;

create policy "org isolation" on public.event_messages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Who it was sent to ──────────────────────────────────────────────────────
create table public.event_message_readers (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  message_id uuid not null,
  reader_id uuid not null,
  is_own boolean not null,
  about uuid[] not null default '{}',
  state text not null default 'due'
    constraint event_message_readers_state_check
      check (state in ('due', 'pushing', 'pushed', 'unconfirmed', 'emailed', 'queued', 'failed')),
  primary key (message_id, reader_id),
  constraint event_message_readers_message_fkey
    foreign key (message_id, org_id) references public.event_messages (id, org_id) on delete cascade,
  constraint event_message_readers_reader_fkey
    foreign key (reader_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_message_readers_org_id_idx on public.event_message_readers (org_id);
create index event_message_readers_message_idx on public.event_message_readers (message_id, org_id);
create index event_message_readers_reader_idx on public.event_message_readers (reader_id, org_id);

comment on table public.event_message_readers is
  'One person a host''s message was sent to. Used only to show them the message and for their own data download: no client role reads it, and no function tells a host or a church admin who is in it. Goes with the message and with the person.';
comment on column public.event_message_readers.is_own is
  'The person is in the choice themselves. False for one told only about someone in their household.';
comment on column public.event_message_readers.about is
  'The people of their household without an account whom the message is about.';
comment on column public.event_message_readers.state is
  'pushing is set just before a push or an email goes out, so a send that stops there is never repeated and counts as unconfirmed. failed means nothing reached them; they cannot read the message.';

alter table public.event_message_readers enable row level security;
revoke all on public.event_message_readers from anon, authenticated;

create policy "org isolation" on public.event_message_readers
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── A date's position in a repeating event ──────────────────────────────────
-- The calendar arithmetic of event_falls_on(), without where the event ends.
create function public.event_schedule_step(_first_at timestamp, _frequency text, _every integer, _day date)
  returns integer
  language sql immutable set search_path = ''
as $$
  select case
    when _frequency is null then case when _day = _first_at::date then 0 end
    when s.steps >= 0 and pg_catalog.mod(s.steps, greatest(_every, 1)) = 0
      and (_first_at + pg_catalog.make_interval(
            days => case _frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * s.steps,
            months => case _frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * s.steps))::date = _day
      then s.steps / greatest(_every, 1)
    end
  from (
    select case _frequency
      when 'daily' then _day - _first_at::date
      when 'weekly' then (_day - _first_at::date) / 7
      else ((extract(year from _day) * 12 + extract(month from _day))
            - (extract(year from _first_at) * 12 + extract(month from _first_at)))::integer
           / case _frequency when 'yearly' then 12 else 1 end
    end as steps
  ) s;
$$;

create function public.event_schedule_day(_first_at timestamp, _frequency text, _every integer, _step integer)
  returns date
  language sql immutable set search_path = ''
as $$
  select case
    when _step = 0 then _first_at::date
    when _frequency is not null then (_first_at + pg_catalog.make_interval(
      days => case _frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * greatest(_every, 1) * _step,
      months => case _frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * greatest(_every, 1) * _step))::date
  end;
$$;

create function public.event_step_of(_event_id uuid, _day date) returns integer
  language sql stable set search_path = ''
as $$
  select public.event_schedule_step(e.start_time at time zone o.timezone, e.recurrence_frequency, e.recurrence_interval, _day)
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.id = _event_id;
$$;

create function public.event_step_day(_event_id uuid, _step integer) returns date
  language sql stable set search_path = ''
as $$
  select public.event_schedule_day(e.start_time at time zone o.timezone, e.recurrence_frequency, e.recurrence_interval, _step)
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.id = _event_id;
$$;

comment on function public.event_schedule_step(timestamp, text, integer, date) is
  'Internal: the position of a day in a schedule, 0 for its first date; null when the schedule does not fall on the day. It does not look at where the event ends.';
comment on function public.event_schedule_day(timestamp, text, integer, integer) is
  'Internal: the day of a position in a schedule; null for any but the first of one that does not repeat.';
comment on function public.event_step_of(uuid, date) is
  'Internal: event_schedule_step() for an event as it is now, on its church''s calendar.';
comment on function public.event_step_day(uuid, integer) is
  'Internal: event_schedule_day() for an event as it is now, on its church''s calendar.';

-- The row keeps the day it had when it was made, which stops telling its
-- position once the whole event moves.
alter table public.events add column series_step integer;

comment on column public.events.series_step is
  'For a date with its own row, its position in the repeating event when that row was made, 0 for the first. Kept by triggers; a value a client sends is ignored.';

update public.events x
   set series_step = public.event_step_of(x.series_id,
     coalesce(x.series_home_date, (coalesce(x.series_occurrence_date, x.start_time) at time zone o.timezone)::date))
  from public.organizations o
 where o.id = x.org_id and x.series_id is not null;

create function public.events_keep_series_step() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.series_id is null then
    new.series_step := null;
  elsif tg_op = 'UPDATE' and public.event_dates_moving() then
    -- A move of every date gives a date that stayed a stand-in key, not a new position.
    new.series_step := old.series_step;
  elsif tg_op = 'INSERT'
     or (new.series_id, new.series_occurrence_date) is distinct from (old.series_id, old.series_occurrence_date) then
    select public.event_step_of(e.id, (coalesce(new.series_occurrence_date, new.start_time) at time zone o.timezone)::date)
      into new.series_step
    from public.events e
    join public.organizations o on o.id = e.org_id
    where e.id = new.series_id and e.org_id = new.org_id;
  elsif pg_catalog.pg_trigger_depth() = 1 then
    -- Deeper is events_message_steps(), the one writer of a new position.
    new.series_step := old.series_step;
  end if;
  return new;
end;
$$;

comment on function public.events_keep_series_step() is
  'Trigger: gives the row of one date its position in the repeating event when it is made, and keeps it whatever a client sends. SECURITY DEFINER so it reads the series whoever writes. Tenant anchor: the changed events row''s own org_id.';

create trigger events_keep_series_step
  before insert or update on public.events
  for each row execute function public.events_keep_series_step();

create function public.events_message_dates() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- The row kept its day while the other dates may have moved, so its
    -- messages take that day's position. Nothing matches when the series goes too.
    update public.event_messages m
       set date_event_id = null, step = n.step, lost_on = case when n.step is null then n.day end
      from (
        select d.day, public.event_step_of(old.series_id, d.day) as step
        from (
          select coalesce(old.series_home_date, (coalesce(old.series_occurrence_date, old.start_time) at time zone o.timezone)::date) as day
          from public.events e
          join public.organizations o on o.id = e.org_id
          where e.id = old.series_id and e.org_id = old.org_id
        ) d
      ) n
     where m.org_id = old.org_id and m.date_event_id = old.id;
    return old;
  end if;
  update public.event_messages m
     set date_event_id = new.id
   where m.org_id = new.org_id and m.event_id = new.series_id
     and m.date_event_id is null and m.step = new.series_step;
  return null;
end;
$$;

comment on function public.events_message_dates() is
  'Trigger: when a date gets a row of its own, because it was edited, cancelled or deleted on its own, its messages stay with that row. When the row goes, as a restore may do, they stay on its day. SECURITY DEFINER because no client role writes event_messages. Tenant anchor: the changed events row''s own org_id.';

create trigger events_message_dates
  after insert on public.events
  for each row when (new.series_id is not null and new.series_step is not null)
  execute function public.events_message_dates();

create trigger events_message_dates_gone
  before delete on public.events
  for each row when (old.series_id is not null)
  execute function public.events_message_dates();

create function public.events_message_steps() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _zone text := (select o.timezone from public.organizations o where o.id = new.org_id);
begin
  -- The first date stays the first; any other stays on its day.
  update public.event_messages m
     set step = n.step, lost_on = case when n.step is null then n.day end
    from (
      select k.id, k.day,
        public.event_schedule_step(new.start_time at time zone _zone, new.recurrence_frequency, new.recurrence_interval, k.day) as step
      from (
        select s.id, coalesce(s.lost_on, public.event_schedule_day(
          old.start_time at time zone _zone, old.recurrence_frequency, old.recurrence_interval, s.step)) as day
        from public.event_messages s
        where s.org_id = new.org_id and s.event_id = new.id and s.step is distinct from 0
      ) k
    ) n
   where m.id = n.id and m.org_id = new.org_id;

  update public.events x
     set series_step = public.event_schedule_step(
       new.start_time at time zone _zone, new.recurrence_frequency, new.recurrence_interval,
       coalesce(
         x.series_home_date,
         public.event_schedule_day(old.start_time at time zone _zone, old.recurrence_frequency, old.recurrence_interval, x.series_step),
         (coalesce(x.series_occurrence_date, x.start_time) at time zone _zone)::date))
   where x.org_id = new.org_id and x.series_id = new.id and x.series_step is distinct from 0;
  return null;
end;
$$;

comment on function public.events_message_steps() is
  'Trigger: when how an event repeats changes, gives each message, and each date with its own row, the position its day has now. A day the event no longer falls on keeps its messages, shown nowhere, until it does again. SECURITY DEFINER because no client role writes event_messages. Tenant anchor: the changed events row''s own org_id.';

create trigger events_message_steps
  after update on public.events
  for each row when (
    new.series_id is null
    and (old.recurrence_frequency is distinct from new.recurrence_frequency
      or old.recurrence_interval is distinct from new.recurrence_interval))
  execute function public.events_message_steps();

-- ── The date a message is about ─────────────────────────────────────────────
create function public.event_message_target(_event_id uuid, _date date)
  returns table (
    org_id uuid, group_id uuid, event_id uuid, date_event_id uuid, step integer, day date,
    starts_at timestamptz, ends_at timestamptz, rsvps_on boolean, title text, spot_limit integer)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select e.org_id, e.group_id, r.id, case when e.series_id is not null then e.id end,
      case when e.series_id is not null then e.series_step else public.event_step_of(e.id, d.day) end,
      d.day, t.starts_at,
      -- With no end, the 2 hours of DEFAULT_EVENT_DURATION_MS in lib/meetings.ts.
      t.starts_at + coalesce(e.end_time - e.start_time, interval '2 hours'),
      e.is_rsvp_enabled, e.title, r.spot_limit
    from public.events e
    join public.organizations o on o.id = e.org_id
    join public.events r on r.id = coalesce(e.series_id, e.id) and r.org_id = e.org_id
    cross join lateral (
      select case
        when e.series_id is not null then (coalesce(e.series_occurrence_date, e.start_time) at time zone o.timezone)::date
        when e.recurrence_frequency is null then (e.start_time at time zone o.timezone)::date
        else _date
      end as day
    ) d
    cross join lateral (
      select case
        when e.series_id is null and e.recurrence_frequency is not null
          then (d.day + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
        else e.start_time
      end as starts_at
    ) t
    -- A date cancelled on its own is opened by its event and day, though a row holds it.
    where e.id = coalesce((
        select c.id
        from public.events c
        join public.organizations z on z.id = c.org_id
        where c.series_id = _event_id and c.date_cancelled_at is not null
          and (coalesce(c.series_occurrence_date, c.start_time) at time zone z.timezone)::date = _date
        order by c.created_at, c.id
        limit 1), _event_id)
      and (not e.is_cancelled or e.date_cancelled_at is not null)
      and (e.series_id is not null or e.recurrence_frequency is null or (
        public.event_falls_on(e.id, d.day)
        and not exists (
          select 1 from public.events x
          where x.org_id = e.org_id and x.series_id = e.id
            and (coalesce(x.series_occurrence_date, x.start_time) at time zone o.timezone)::date = d.day)));
end;
$$;

comment on function public.event_message_target(uuid, date) is
  'Internal: the one date a page shows, as messages know it. A date with its own row is named by that row, whatever _date says; an event that does not repeat has one date. A date cancelled on its own is found by its row and by the event and its day. No row for a day of a repeating event that the row of an edited date covers, that it does not fall on, or that was deleted. Every row carries the event''s own org_id.';

create function public.event_message_page(_event_id uuid, _date date) returns uuid
  language sql stable set search_path = ''
as $$
  select coalesce((
    select x.id
    from public.events e
    join public.organizations o on o.id = e.org_id
    join public.events x on x.org_id = e.org_id and x.series_id = e.id
    where e.id = _event_id and e.recurrence_frequency is not null and not e.is_cancelled and not x.is_cancelled
      and (coalesce(x.series_occurrence_date, x.start_time) at time zone o.timezone)::date = _date
    order by x.created_at, x.id
    limit 1), _event_id);
$$;

comment on function public.event_message_page(uuid, date) is
  'Internal: the event whose page shows a date, as the event page redirects: the date''s own row when it was edited, else the event asked for. For counting and sending, where a form may still name the repeating event for a date another host has edited since. A date cancelled on its own needs none of this: event_message_target() finds it. Never for reading messages.';

create function public.event_messages_about(_event_id uuid, _date date)
  returns setof public.event_messages
  language sql stable set search_path = ''
as $$
  select m.*
  from public.event_message_target(_event_id, _date) t
  join public.event_messages m
    on m.org_id = t.org_id and m.event_id = t.event_id
   and case when t.date_event_id is not null then m.date_event_id = t.date_event_id
            else m.date_event_id is null and m.step = t.step end;
$$;

comment on function public.event_messages_about(uuid, date) is
  'Internal: the messages of the one date event_message_target() finds, in its org.';

-- ── Who gets it ─────────────────────────────────────────────────────────────
create function public.event_message_people(
  _org_id uuid, _group_id uuid, _event_id uuid, _day date, _is_over boolean, _spot_limit integer, _choice text)
  returns table (profile_id uuid, family_id uuid, has_login boolean)
  language sql stable set search_path = ''
as $$
  select p.id, p.family_id, p.has_login
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = _org_id and p.role <> 'pending'
  left join public.rsvps r
    on r.org_id = _org_id and r.event_id = _event_id and r.occurrence_date = _day and r.user_id = p.id
  -- An answer for every date covers one it has not filled yet, but not one that ended without it.
  left join public.event_series_answers a
    on not _is_over and a.org_id = _org_id and a.event_id = _event_id and a.profile_id = p.id
  where gm.org_id = _org_id and gm.group_id = _group_id
    and case _choice
      when 'everyone' then true
      -- With a limit, only the date's own answer says whether someone has a spot.
      when 'going' then case when r.status is null then a.status = 'yes' and _spot_limit is null
                             else r.status = 'yes' and r.waiting_order is null end
      when 'maybe' then r.status = 'maybe'
      when 'no' then coalesce(r.status, a.status) = 'no'
      when 'no_reply' then r.status is null and a.status is null
    end;
$$;

comment on function public.event_message_people(uuid, uuid, uuid, date, boolean, integer, text) is
  'Internal: the people of the group, Pending left out, who are in one choice for one date. Someone on the waiting list is in everyone only. Tenant anchor: _org_id, which its caller read from the events row, on every row.';

create function public.event_message_reach(_org_id uuid, _profile_id uuid)
  returns table (can_push boolean, can_email boolean)
  language sql stable set search_path = ''
as $$
  select
    coalesce(c.push_host_messages, true) and exists (
      select 1 from public.push_devices d
      where d.org_id = _org_id and d.profile_id = p.id and not d.is_paused),
    coalesce(c.email_host_messages, true) and pg_catalog.btrim(coalesce(p.email, '')) <> ''
  from public.profiles p
  left join public.notification_choices c on c.profile_id = p.id and c.org_id = _org_id
  where p.id = _profile_id and p.org_id = _org_id;
$$;

comment on function public.event_message_reach(uuid, uuid) is
  'Internal: how a host''s message can reach someone now, by their switches for messages from hosts: a phone with notifications on, and an email address. Tenant anchor: the _org_id predicate on every row.';

create function public.event_message_audience(_event_id uuid, _date date, _choice text, _sender_id uuid)
  returns table (reader_id uuid, is_own boolean, about uuid[], can_reach boolean)
  language sql stable set search_path = ''
as $$
  with target as materialized (
    select t.* from public.event_message_target(_event_id, _date) t
  ),
  chosen as materialized (
    select p.* from target t
    cross join lateral public.event_message_people(
      t.org_id, t.group_id, t.event_id, t.day, t.ends_at <= pg_catalog.now(), t.spot_limit, _choice) p
    where p.profile_id <> _sender_id
  ),
  -- Whoever can be told about a person without an account, the sender left out.
  kin as materialized (
    select p.id, p.family_id
    from target t
    join public.group_members gm on gm.org_id = t.org_id and gm.group_id = t.group_id
    join public.profiles p on p.id = gm.profile_id and p.org_id = t.org_id
    where p.has_login and p.role <> 'pending' and p.id <> _sender_id
      and p.family_id in (select c.family_id from chosen c where not c.has_login)
  ),
  readers as materialized (
    select x.id, bool_or(x.is_own) as is_own,
      coalesce(pg_catalog.array_agg(x.about order by x.about) filter (where x.about is not null), '{}') as about
    from (
      select c.profile_id as id, true as is_own, null::uuid as about from chosen c where c.has_login
      union all
      select k.id, false, c.profile_id
      from chosen c join kin k on k.family_id = c.family_id
      where not c.has_login
    ) x
    group by x.id
  ),
  reached as materialized (
    select r.id, r.is_own, r.about, h.can_push or h.can_email as can_reach
    from readers r
    cross join target t
    cross join lateral public.event_message_reach(t.org_id, r.id) h
  )
  select r.id, r.is_own, r.about, r.can_reach from reached r
  union all
  select null, true, array[c.profile_id], false
  from chosen c
  cross join target t
  where not c.has_login
    and not exists (select 1 from reached r where r.can_reach and c.profile_id = any (r.about))
    -- The sender knows about their own household.
    and (c.family_id is null or c.family_id is distinct from (
      select s.family_id from public.profiles s
      where s.id = _sender_id and s.org_id = t.org_id));
$$;

comment on function public.event_message_audience(uuid, date, text, uuid) is
  'Internal: one row for each person a message to one choice would go to, and one with no reader for each person without an account whom nobody can be told about. The sender is never in it. The people who get the message are the rows that can be reached; the ones who can''t be are the is_own rows that cannot. The count and the send both read it, so they never differ. Tenant anchor: the events row''s own org_id, on every row, a household''s included.';

-- ── What a host does ────────────────────────────────────────────────────────
create function public.event_message_count(_event_id uuid, _date date, _choice text)
  returns table (people integer, unreachable integer)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  _page uuid := public.event_message_page(_event_id, _date);
begin
  if public.can_manage_event(_event_id) is not true then
    raise exception 'only a host can send a message about an event' using errcode = '42501';
  end if;
  if _choice is null or _choice not in ('everyone', 'going', 'maybe', 'no', 'no_reply') then
    raise exception 'unknown choice' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.event_message_target(_page, _date) t
    where t.org_id = public.app_current_org_id() and t.rsvps_on
  ) then
    raise exception 'this date takes no messages' using errcode = '22023';
  end if;
  return query
    select (count(*) filter (where a.can_reach))::integer,
           (count(*) filter (where a.is_own and not a.can_reach))::integer
    from public.event_message_audience(_page, _date, _choice, auth.uid()) a;
end;
$$;

comment on function public.event_message_count(uuid, date, text) is
  'How many people a message to one choice would reach now, and how many in the choice cannot be reached. Two numbers and never who, because a host must not learn who is in a hidden person''s household. SECURITY DEFINER because it reads switches, phones and addresses no host may. can_manage_event() decides, else 42501. Tenant anchor: auth.uid(), and the events row, whose org_id must equal app_current_org_id(). 22023 for an unknown choice, or a date that is gone or takes no RSVPs.';

create function public.event_message_start(
  _event_id uuid, _date date, _choice text, _body text, _request_id uuid)
  returns table (
    message_id uuid, org_id uuid, is_new boolean, people integer, unreachable integer,
    group_id uuid, open_event_id uuid, occurrence timestamptz, title text,
    starts_at timestamptz, ends_at timestamptz, reply_to text,
    first_name text, last_name text, preferred_name text, suffix text)
  language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
  _root uuid;
  _page uuid;
  _target record;
  _found jsonb;
  _people integer;
  _unreachable integer;
  _id uuid;
  _held public.event_messages;
begin
  if public.can_manage_event(_event_id) is not true then
    raise exception 'only a host can send a message about an event' using errcode = '42501';
  end if;
  if _choice is null or _choice not in ('everyone', 'going', 'maybe', 'no', 'no_reply') then
    raise exception 'unknown choice' using errcode = '22023';
  end if;
  if _request_id is null or _body is null
     or pg_catalog.btrim(_body, E' \t\r\n') = '' or pg_catalog.char_length(_body) > 1000 then
    raise exception 'a message has 1 to 1,000 characters' using errcode = '22023';
  end if;
  select coalesce(e.series_id, e.id) into _root
  from public.events e where e.id = _event_id and e.org_id = _org;
  -- A row for one of its dates takes a key share lock on the event, and so waits
  -- until this message is there to be tied to it. Two sends of one request wait too.
  perform 1 from public.events e where e.id = _root and e.org_id = _org for update;
  _page := public.event_message_page(_event_id, _date);

  select m.* into _held
  from public.event_messages m
  where m.org_id = _org and m.event_id = _root and m.sender_id = _me and m.request_id = _request_id;
  if found then
    if (_held.choice, _held.body) is distinct from (_choice, _body) then
      raise exception 'this request already sent another message' using errcode = '22023';
    end if;
    message_id := _held.id;
    org_id := _org;
    is_new := false;
    return next;
    return;
  end if;

  select t.* into _target
  from public.event_message_target(_page, _date) t
  where t.org_id = _org and t.rsvps_on;
  if not found then
    raise exception 'this date takes no messages' using errcode = '22023';
  end if;
  if pg_catalog.btrim(coalesce(public.get_own_email(), '')) = '' then
    raise exception 'a message needs an address for replies' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(a)) filter (where a.can_reach),
         (count(*) filter (where a.can_reach))::integer,
         (count(*) filter (where a.is_own and not a.can_reach))::integer
    into _found, _people, _unreachable
  from public.event_message_audience(_page, _date, _choice, _me) a;
  if _people = 0 then
    org_id := _org;
    is_new := false;
    people := 0;
    unreachable := _unreachable;
    return next;
    return;
  end if;

  insert into public.event_messages as m (
    org_id, event_id, date_event_id, step, lost_on, sent_for, ends_at, sender_id, request_id, choice, body)
  values (
    _org, _target.event_id, _target.date_event_id, _target.step,
    case when _target.step is null then _target.day end,
    (_target.starts_at at time zone (select o.timezone from public.organizations o where o.id = _org))::date,
    _target.ends_at, _me, _request_id, _choice, _body)
  returning m.id into _id;

  insert into public.event_message_readers (org_id, message_id, reader_id, is_own, about)
  select _org, _id, r.reader_id, r.is_own, r.about
  from pg_catalog.jsonb_to_recordset(_found) as r (reader_id uuid, is_own boolean, about uuid[])
  join public.profiles p on p.id = r.reader_id and p.org_id = _org;

  return query
    select _id, _org, true, _people, _unreachable,
      _target.group_id, coalesce(own.id, _target.event_id),
      case when own.id is null and e.recurrence_frequency is not null then _target.starts_at end,
      _target.title, _target.starts_at, _target.ends_at, public.get_own_email(),
      s.first_name, s.last_name, s.preferred_name, s.suffix
    from public.events e
    join public.profiles s on s.id = _me and s.org_id = _org
    -- The row of a date that was only cancelled goes when it is restored, so a link names the event and the day.
    left join public.events own on own.id = _target.date_event_id and own.org_id = _org and not own.cancel_placeholder
    where e.id = _target.event_id and e.org_id = _org;
end;
$$;

comment on function public.event_message_start(uuid, date, text, text, uuid) is
  'Stores a host''s message and, at this moment, who it goes to, and hands the web route what it needs to send it. With nobody to reach it stores nothing and answers the two numbers of event_message_count() with no message_id. A second call with the same _request_id answers the stored message with is_new false. A date that got a row of its own since the form opened is found by event_message_page(). It never says who gets the message. SECURITY DEFINER because no client role writes these tables. can_manage_event() decides, else 42501. Tenant anchor: auth.uid() and app_current_org_id(), on every row read and written. 22023 for a date that is gone or takes no RSVPs, a host with no address, or a message that is empty or too long.';

create function public.event_messages_sent(_event_id uuid, _date date)
  returns table (
    id uuid, body text, choice text, people integer, sent_at timestamptz,
    first_name text, last_name text, preferred_name text, suffix text)
  language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if public.can_manage_event(_event_id) is not true then
    raise exception 'only a host reads the messages sent about an event' using errcode = '42501';
  end if;
  return query
    select m.id, m.body, m.choice, coalesce(m.people, l.people), m.created_at,
      s.first_name, s.last_name, s.preferred_name, s.suffix
    from public.event_messages_about(_event_id, _date) m
    left join public.profiles s on s.id = m.sender_id and s.org_id = m.org_id
    -- A send that was cut off: counted from what it did, by the rules of event_message_finish().
    cross join lateral (
      select (count(*) filter (where r.state in ('pushed', 'emailed', 'queued')))::integer as people,
             bool_or(r.state in ('pushing', 'pushed', 'emailed', 'queued', 'unconfirmed')) as is_sent
      from public.event_message_readers r
      where r.message_id = m.id and r.org_id = m.org_id and m.finished_at is null
    ) l
    where m.org_id = public.app_current_org_id()
      and (m.finished_at is not null or (l.is_sent and m.created_at < pg_catalog.now() - interval '2 minutes'))
    order by m.created_at desc, m.id;
end;
$$;

comment on function public.event_messages_sent(uuid, date) is
  'The messages sent about one date, newest first, for any host of the event: the text, the choice, how many people got it, who sent it and when. Never who got it. A send still running is left out. SECURITY DEFINER because no client role reads the table. can_manage_event() decides, else 42501. Tenant anchor: the message''s org_id must equal app_current_org_id().';

-- ── What a reader does ──────────────────────────────────────────────────────
create function public.event_messages_received(_event_id uuid, _date date)
  returns table (
    id uuid, body text, sent_at timestamptz,
    first_name text, last_name text, preferred_name text, suffix text,
    is_own boolean, about_names text[])
  language sql stable security definer set search_path = ''
as $$
  select m.id, m.body, m.created_at,
    s.first_name, s.last_name, s.preferred_name, s.suffix, r.is_own,
    array(
      select coalesce(nullif(pg_catalog.btrim(k.preferred_name), ''), nullif(pg_catalog.btrim(k.first_name), ''))
      from public.profiles k
      where k.id = any (r.about) and k.id <> me.id and k.org_id = m.org_id and k.family_id = me.family_id
      order by 1, k.id)
  from public.event_messages_about(_event_id, _date) m
  join public.event_message_readers r
    on r.message_id = m.id and r.org_id = m.org_id and r.reader_id = auth.uid()
   and r.state in ('pushing', 'pushed', 'unconfirmed', 'emailed', 'queued')
  join public.profiles me on me.id = r.reader_id and me.org_id = m.org_id
  join public.events e on e.id = m.event_id and e.org_id = m.org_id
  left join public.profiles s on s.id = m.sender_id and s.org_id = m.org_id
  where m.org_id = public.app_current_org_id()
    and public.is_group_member(e.group_id)
    and not public.can_manage_event(e.id)
  order by m.created_at desc, m.id;
$$;

comment on function public.event_messages_received(uuid, date) is
  'The messages about one date that were sent to the caller, newest first, with who sent each and the first names of the people it is about who are in the caller''s household now. Nothing about the choice, the number or any other reader. Empty for a host, who reads them all in event_messages_sent(), and for anyone who is not an active member of the group. SECURITY DEFINER because no client role reads the tables. Tenant anchor: auth.uid(), and the message''s org_id must equal app_current_org_id().';

create function public.event_message_place(_message_id uuid)
  returns table (event_id uuid, occurrence timestamptz)
  language sql stable security definer set search_path = ''
as $$
  select
    case
      when x.id is not null then case when not x.is_deleted then case when x.cancel_placeholder then e.id else x.id end end
      when e.recurrence_frequency is null then case when m.step = 0 then e.id end
      when public.event_falls_on(e.id, d.day) then e.id
    end,
    case
      when x.id is not null then case when x.cancel_placeholder then x.start_time end
      when e.recurrence_frequency is not null and public.event_falls_on(e.id, d.day)
        then (d.day + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
    end
  from public.event_messages m
  join public.events e on e.id = m.event_id and e.org_id = m.org_id
  join public.organizations o on o.id = m.org_id
  cross join lateral (select public.event_step_day(e.id, m.step) as day) d
  -- The message's own row, else the one that holds its day now.
  left join lateral (
    select y.id, y.start_time, y.cancel_placeholder, y.is_cancelled and y.date_cancelled_at is null as is_deleted
    from public.events y
    where y.org_id = m.org_id and (y.id = m.date_event_id or (
      m.date_event_id is null and e.recurrence_frequency is not null and y.series_id = e.id
      and (coalesce(y.series_occurrence_date, y.start_time) at time zone o.timezone)::date = d.day))
    order by y.is_cancelled, y.date_cancelled_at nulls last, y.created_at, y.id
    limit 1
  ) x on true
  where m.id = _message_id
    and m.org_id = public.app_current_org_id()
    and public.is_group_member(e.group_id)
    and (public.can_manage_event(e.id) or exists (
      select 1 from public.event_message_readers r
      where r.message_id = m.id and r.org_id = m.org_id and r.reader_id = auth.uid()
        and r.state in ('pushing', 'pushed', 'unconfirmed', 'emailed', 'queued')));
$$;

comment on function public.event_message_place(uuid) is
  'Where the date a message is about is now, for its link: the event to open and, for a date of a repeating event that was never edited on its own, when it starts. A cancelled date still opens. A moved date hidden behind one that stayed opens the one that stayed. One row of nulls when the date was deleted; no row for anyone but the message''s readers and the event''s hosts. SECURITY DEFINER because no client role reads the tables. Tenant anchor: auth.uid(), and the message''s org_id must equal app_current_org_id().';

-- ── Sending ─────────────────────────────────────────────────────────────────
-- Run by the web route on the service key, which bypasses row security, so each
-- matches _org_id on every row it reads and writes.
create function public.event_message_outbox(_org_id uuid, _message_id uuid)
  returns table (
    reader_id uuid, email text, first_name text, preferred_name text,
    can_push boolean, can_email boolean, is_own boolean, about_names text[])
  language sql stable security invoker set search_path = ''
as $$
  select p.id, p.email, p.first_name, p.preferred_name, h.can_push, h.can_email, r.is_own,
    array(
      select coalesce(nullif(pg_catalog.btrim(k.preferred_name), ''), nullif(pg_catalog.btrim(k.first_name), ''))
      from public.profiles k
      where k.id = any (r.about) and k.org_id = _org_id and k.family_id = p.family_id
      order by 1, k.id)
  from public.event_message_readers r
  join public.profiles p on p.id = r.reader_id and p.org_id = _org_id
  cross join lateral public.event_message_reach(_org_id, p.id) h
  where r.org_id = _org_id and r.message_id = _message_id and r.state = 'due'
  order by p.id;
$$;

comment on function public.event_message_outbox(uuid, uuid) is
  'Who a message still has to go to, with their address, how it can reach them, and the names of the household members it is about. Tenant anchor: the _org_id predicate on every row. service_role only.';

create function public.event_message_mark(_org_id uuid, _message_id uuid, _reader_ids uuid[], _state text)
  returns void
  language sql volatile security invoker set search_path = ''
as $$
  update public.event_message_readers r
     set state = _state
   where r.org_id = _org_id and r.message_id = _message_id and r.reader_id = any (_reader_ids);
$$;

comment on function public.event_message_mark(uuid, uuid, uuid[], text) is
  'Writes down what became of a message for these people. Tenant anchor: the _org_id predicate. service_role only.';

create function public.event_message_finish(_org_id uuid, _message_id uuid)
  returns table (is_sent boolean, people integer, waiting integer, missed integer)
  language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  _held public.event_messages;
  _unconfirmed integer;
begin
  select m.* into _held
  from public.event_messages m
  where m.id = _message_id and m.org_id = _org_id
  for update;
  if not found then
    return;
  end if;
  if _held.finished_at is not null then
    return query select true, _held.people, _held.waiting, _held.missed;
    return;
  end if;

  update public.event_message_readers r
     set state = case r.state when 'pushing' then 'unconfirmed' else 'failed' end
   where r.org_id = _org_id and r.message_id = _message_id and r.state in ('pushing', 'due');
  select count(*) filter (where r.state in ('pushed', 'emailed', 'queued')),
         count(*) filter (where r.state = 'queued'),
         count(*) filter (where r.state in ('failed', 'unconfirmed')),
         count(*) filter (where r.state = 'unconfirmed')
    into people, waiting, missed, _unconfirmed
  from public.event_message_readers r
  where r.org_id = _org_id and r.message_id = _message_id;

  is_sent := people > 0 or _unconfirmed > 0;
  if not is_sent then
    delete from public.event_messages m where m.id = _message_id and m.org_id = _org_id;
  else
    update public.event_messages m
       set finished_at = pg_catalog.now(), people = event_message_finish.people,
           waiting = event_message_finish.waiting, missed = event_message_finish.missed
     where m.id = _message_id and m.org_id = _org_id;
  end if;
  return next;
end;
$$;

comment on function public.event_message_finish(uuid, uuid) is
  'Ends a send and fixes its numbers: who got it, how many of them by an email that waits, and who did not. Someone still marked pushing counts as unconfirmed, and someone never handled as failed. A message that reached nobody, with no push left in doubt, is deleted, because its send failed, and is_sent is false. A finished message answers its stored numbers, and a missing one nothing. Tenant anchor: the _org_id predicate on every row. service_role only.';

-- ── Linking an account ──────────────────────────────────────────────────────
-- As before, and messages about the member are now about the account.
create or replace function public.member_without_account_link_confirm(_token_hash text, _household_id uuid default null)
  returns table (request_group_id uuid, photo_keys text[])
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
  _moved_events uuid[];
  _moved_dates date[];
  _moved_series uuid[];
begin
  -- The member is locked before the request, the order
  -- member_without_account_link_request() takes them in, so the two cannot
  -- wait on each other.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r where r.token_hash = _token_hash)
  for update;

  _row := public.member_account_link_resolve(_token_hash);
  _org := _row.org_id;
  _member := _row.member_id;
  _account := _row.account_id;

  -- Both people are checked again here: either may have changed since the request was made.
  perform 1 from public.profiles p
  where p.id = _member and p.org_id = _org and p.has_login = false
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from public.profiles p
  where p.id = _account and p.org_id = _org and p.has_login and p.role <> 'pending'
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from auth.users u where u.id = _member for update;

  insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
  select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
  from public.group_members gm
  where gm.org_id = _org and gm.profile_id = _member
  on conflict on constraint group_members_group_profile_key do nothing;

  insert into public.group_member_labels (org_id, group_id, group_member_id, label_id, applied_at, applied_by)
  select _org, l.group_id, theirs.id, l.label_id, l.applied_at, l.applied_by
  from public.group_members mine
  join public.group_member_labels l
    on l.group_member_id = mine.id and l.group_id = mine.group_id and l.org_id = mine.org_id
  join public.group_members theirs
    on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id and theirs.profile_id = _account
  where mine.org_id = _org and mine.profile_id = _member
  on conflict on constraint group_member_labels_pkey do nothing;

  insert into public.team_members (org_id, team_id, profile_id, is_leader, assigned_by, assigned_at)
  select _org, tm.team_id, _account, tm.is_leader, tm.assigned_by, tm.assigned_at
  from public.team_members tm
  where tm.org_id = _org and tm.profile_id = _member
  on conflict on constraint team_members_pkey do nothing;

  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, a.signup_id, _account
  from public.serving_signup_attendees a
  where a.org_id = _org and a.profile_id = _member
  on conflict on constraint serving_signup_attendees_pkey do nothing;

  update public.serving_signups s
     set created_by = _account
   where s.org_id = _org and s.created_by = _member;

  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id, created_at)
  select _org, m.party_id, _account, m.rotation_id, m.group_id, m.created_at
  from public.supper_party_members m
  where m.org_id = _org
    and m.profile_id = _member
    and not exists (
      select 1 from public.supper_party_members own
      where own.org_id = _org and own.rotation_id = m.rotation_id and own.profile_id = _account
    );

  insert into public.supper_replies (org_id, supper_id, profile_id, status)
  select _org, r.supper_id, _account, r.status
  from public.supper_replies r
  where r.org_id = _org and r.profile_id = _member
  on conflict on constraint supper_replies_pkey do nothing;

  -- Before the dates they filled, which are marked as coming from them.
  with moved as (
    insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
    select _org, a.event_id, a.group_id, _account, a.status, a.created_at
    from public.event_series_answers a
    where a.org_id = _org and a.profile_id = _member
    on conflict (event_id, profile_id) do nothing
    returning event_id
  )
  select coalesce(array_agg(m.event_id), '{}') into _moved_series from moved m;
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
  select _org, f.event_id, _account, f.food_needs
  from public.event_series_food_needs f
  where f.org_id = _org and f.profile_id = _member and f.event_id = any (_moved_series);
  insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, _account
  from public.event_series_choice_answers a
  where a.org_id = _org and a.profile_id = _member and a.event_id = any (_moved_series);

  -- The account takes the member's spot or number, and is not a late answer.
  perform pg_catalog.set_config('app.event_answer_copy', _member::text, true);
  with moved as (
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select _org, r.event_id, _account, r.status, r.occurrence_date
    from public.rsvps r
    where r.org_id = _org and r.user_id = _member
    order by r.event_id, r.occurrence_date
    on conflict (event_id, user_id, occurrence_date) do nothing
    returning event_id, occurrence_date
  )
  select coalesce(array_agg(m.event_id), '{}'), coalesce(array_agg(m.occurrence_date), '{}')
    into _moved_events, _moved_dates
  from moved m;
  perform pg_catalog.set_config('app.event_answer_copy', '', true);

  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
  select _org, f.event_id, f.occurrence_date, _account, f.food_needs
  from public.event_answer_food_needs f
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where f.org_id = _org and f.profile_id = _member;

  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, a.occurrence_date, _account
  from public.event_choice_answers a
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where a.org_id = _org and a.profile_id = _member;

  -- created_at orders the hosts, so the account takes the member's place. The
  -- person who made an event has no row here; the policy that says so doesn't
  -- apply to this function.
  insert into public.event_hosts (org_id, event_id, group_id, profile_id, created_at)
  select _org, h.event_id, h.group_id, _account, h.created_at
  from public.event_hosts h
  join public.events e on e.id = h.event_id and e.org_id = _org
  where h.org_id = _org and h.profile_id = _member
    and e.created_by is distinct from _account
  on conflict on constraint event_hosts_pkey do nothing;

  insert into public.class_teachers (org_id, group_id, profile_id, title, bio, sort_order, created_at)
  select _org, t.group_id, _account, t.title, t.bio, t.sort_order, t.created_at
  from public.class_teachers t
  where t.org_id = _org and t.profile_id = _member
  on conflict on constraint class_teachers_group_id_profile_id_key do nothing;

  -- _household_id is the household the account holder was shown. It is only
  -- compared with the member's own, so it can never choose one.
  update public.profiles p
     set family_id = m.family_id,
         relationship = m.relationship
    from public.profiles m
   where p.id = _account and p.org_id = _org and p.family_id is null
     and m.id = _member and m.org_id = _org and m.family_id = _household_id;

  -- Once the account's household is known: words stay in one household.
  insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
  select _org, w.event_id, w.group_id, w.writer_id, _account
  from public.event_series_written_for w
  join public.profiles writer on writer.id = w.writer_id and writer.org_id = _org
  join public.profiles account on account.id = _account and account.org_id = _org
  where w.org_id = _org and w.profile_id = _member and w.event_id = any (_moved_series)
    and writer.family_id = account.family_id
  on conflict do nothing;

  -- A host's message about the member still names them to their household.
  update public.event_message_readers r
     set about = pg_catalog.array_replace(r.about, _member, _account)
   where r.org_id = _org and _member = any (r.about);

  -- Before the delete, whose foreign key would clear the tie and list the
  -- person a second time.
  update public.family_members fm
     set claimed_profile_id = _account
   where fm.org_id = _org and fm.claimed_profile_id = _member;

  select coalesce(array_agg(o.name), '{}') into _keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name like _org || '/profiles/' || _member || '/%';

  -- The profile, what is left on it, and this request go by cascade.
  delete from auth.users u where u.id = _member;

  return query select _row.group_id, _keys;
end;
$$;

-- ── Who may call what ───────────────────────────────────────────────────────
revoke execute on function public.event_schedule_step(timestamp, text, integer, date) from public, anon, authenticated;
revoke execute on function public.event_schedule_day(timestamp, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.event_step_of(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_step_day(uuid, integer) from public, anon, authenticated;
revoke execute on function public.events_keep_series_step() from public, anon, authenticated;
revoke execute on function public.events_message_dates() from public, anon, authenticated;
revoke execute on function public.events_message_steps() from public, anon, authenticated;
revoke execute on function public.event_message_target(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_message_page(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_messages_about(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_message_people(uuid, uuid, uuid, date, boolean, integer, text) from public, anon, authenticated;
revoke execute on function public.event_message_reach(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_message_audience(uuid, date, text, uuid) from public, anon, authenticated;
revoke execute on function public.event_message_outbox(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_message_mark(uuid, uuid, uuid[], text) from public, anon, authenticated;
revoke execute on function public.event_message_finish(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_message_count(uuid, date, text) from public, anon;
revoke execute on function public.event_message_start(uuid, date, text, text, uuid) from public, anon;
revoke execute on function public.event_messages_sent(uuid, date) from public, anon;
revoke execute on function public.event_messages_received(uuid, date) from public, anon;
revoke execute on function public.event_message_place(uuid) from public, anon;
grant execute on function public.event_message_count(uuid, date, text) to authenticated;
grant execute on function public.event_message_start(uuid, date, text, text, uuid) to authenticated;
grant execute on function public.event_messages_sent(uuid, date) to authenticated;
grant execute on function public.event_messages_received(uuid, date) to authenticated;
grant execute on function public.event_message_place(uuid) to authenticated;
grant execute on function public.event_message_outbox(uuid, uuid) to service_role;
grant execute on function public.event_message_mark(uuid, uuid, uuid[], text) to service_role;
grant execute on function public.event_message_finish(uuid, uuid) to service_role;
grant execute on function public.event_message_reach(uuid, uuid) to service_role;
