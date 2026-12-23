-- A limit on spots for each date of an event, a waiting list for the Going
-- answers that do not fit, and a time after which nobody new can answer.
-- Everything is decided here, so a direct write and an installed app version
-- get the same rules as the web. A waiting answer keeps status 'yes'. Additive:
-- every save function keeps its signature.

-- ── Columns ─────────────────────────────────────────────────────────────────
alter table public.events
  add column spot_limit integer
    constraint events_spot_limit_check check (spot_limit is null or (spot_limit >= 1 and series_id is null)),
  add column reply_by timestamptz
    constraint events_reply_by_check check (
      reply_by is null
      or (series_id is null and recurrence_frequency is null and reply_by < start_time));

comment on column public.events.spot_limit is
  'Most people who can be Going to one date, others coming included; null for no limit. On the row answers name: a series'' own row, for each of its dates, never a date edited on its own.';
comment on column public.events.reply_by is
  'After this, a new Going or Maybe is refused and counts only go down. Only on an event that does not repeat.';

alter table public.rsvps
  add column waiting_order integer
    constraint rsvps_waiting_order_check check (waiting_order is null or (waiting_order >= 0 and status = 'yes')),
  add column from_series boolean not null default false;

comment on column public.rsvps.waiting_order is
  'Null for an answer that has its spot or is not Going. Otherwise where it stands on the date''s waiting list, lowest first; everyone on one answer shares a number. 0 means not placed yet, and exists only inside a statement. Written by the triggers only: what a writer sends is ignored.';
comment on column public.rsvps.from_series is
  'The answer was filled in from an answer for every date. Written by rsvps_admit() only: what a writer sends is ignored.';

create index rsvps_waiting_idx on public.rsvps (event_id, occurrence_date, waiting_order)
  where waiting_order is not null;

-- ── Who moved in, for the notice ────────────────────────────────────────────
create table public.event_spot_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date not null,
  profile_id uuid not null,
  recipient_id uuid not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  emailed_at timestamptz,
  attempted_at timestamptz,
  constraint event_spot_notices_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_spot_notices_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint event_spot_notices_recipient_fkey
    foreign key (recipient_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_spot_notices_org_idx on public.event_spot_notices (org_id, created_at);
create index event_spot_notices_event_idx on public.event_spot_notices (event_id, org_id);
create index event_spot_notices_profile_idx on public.event_spot_notices (profile_id, org_id);
create index event_spot_notices_recipient_idx on public.event_spot_notices (recipient_id, org_id);
-- Someone who moves in, leaves and moves in again before a firing is told once.
create unique index event_spot_notices_unsent_key
  on public.event_spot_notices (event_id, occurrence_date, profile_id, recipient_id)
  where attempted_at is null;

comment on table public.event_spot_notices is
  'One email and push owed to recipient_id because profile_id moved in from a date''s waiting list. Written by event_fill_spots(), sent and settled by send-announcement-pushes on the service key. No client role reads or writes it.';

alter table public.event_spot_notices enable row level security;
revoke all on table public.event_spot_notices from anon, authenticated;

create policy "org isolation" on public.event_spot_notices
  as restrictive for all to anon, authenticated
  using (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Locks ───────────────────────────────────────────────────────────────────
-- One order everywhere: profiles, then the events row, then the date. A host
-- changing the limit holds the events row first and then takes dates, so an
-- answer and a changed limit wait for each other and never both go ahead.
create function public.event_date_lock(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = _event_id for share;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.event_answer_counts:' || _event_id || ':' || _occurrence_date), 0);
end;
$$;

comment on function public.event_date_lock(uuid, date) is
  'Internal: holds the event''s row and one of its dates until the transaction ends, so one answer at a time is weighed against the free spots.';

-- One lock for each date: a second, narrower one would be a second order to get wrong.
create or replace function public.event_answer_counts_lock(_event_id uuid, _occurrence_date date, _holder uuid)
  returns void
  language sql volatile set search_path = ''
as $$
  select public.event_date_lock(_event_id, _occurrence_date);
$$;

comment on function public.event_answer_counts_lock(uuid, date, uuid) is
  'Internal: event_date_lock(). _holder is no longer read.';

create function public.event_answers_lock(_event_id uuid, _occurrence_date date, _profile_ids uuid[])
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

  perform public.event_date_lock(_event_id, _occurrence_date);
end;
$$;

comment on function public.event_answers_lock(uuid, date, uuid[]) is
  'Takes every lock a saved answer needs, in the one order, before it writes. SECURITY DEFINER because rsvp_set() runs as the caller, who may not lock an events row; it reads and writes nothing else. Tenant anchor: the events row, whose org must equal app_current_org_id() and whose group the caller must be an active member of, else 42501.';

-- ── What a date is held to ──────────────────────────────────────────────────
-- The same steps as expandOccurrences() in lib/recurrence.ts: whole intervals
-- from the start in the church's zone, a short month taking its last day.
create function public.event_falls_on(_event_id uuid, _day date)
  returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce(case
    when s.frequency is null then _day = s.first_at::date
    else s.steps >= 0
      and (s.first_at + pg_catalog.make_interval(
            days => case s.frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * s.steps,
            months => case s.frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * s.steps))::date = _day
      and pg_catalog.mod(s.steps, nullif(s.every, 0)) = 0
      and (s.end_mode is distinct from 'count' or s.steps / nullif(s.every, 0) < coalesce(s.dates, 1))
      and (s.end_mode is distinct from 'until' or s.until is null
           or (_day + s.first_at::time) at time zone s.timezone <= s.until)
    end, false)
  from (
    select e.start_time at time zone o.timezone as first_at, o.timezone,
      e.recurrence_frequency as frequency, e.recurrence_interval as every,
      e.recurrence_end_mode as end_mode, e.recurrence_count as dates, e.recurrence_until as until,
      case e.recurrence_frequency
        when 'daily' then _day - (e.start_time at time zone o.timezone)::date
        when 'weekly' then (_day - (e.start_time at time zone o.timezone)::date) / 7
        else ((extract(year from _day) * 12 + extract(month from _day))
              - (extract(year from e.start_time at time zone o.timezone) * 12
                 + extract(month from e.start_time at time zone o.timezone)))::integer
             / case e.recurrence_frequency when 'yearly' then 12 else 1 end
      end as steps
    from public.events e
    join public.organizations o on o.id = e.org_id
    where e.id = _event_id
  ) s;
$$;

comment on function public.event_falls_on(uuid, date) is
  'Internal: whether an event''s own start and repeat rule still put it on a day. Moving an event leaves the old days'' answers behind. Says nothing of a date edited on its own.';

create function public.event_date_facts(_event_id uuid, _occurrence_date date)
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
  language sql stable set search_path = ''
as $$
  select e.org_id, e.group_id, x.id, coalesce(x.title, e.title),
    e.spot_limit,
    e.ask_head_counts and e.allow_others,
    e.reply_by,
    coalesce(x.is_rsvp_enabled, e.is_rsvp_enabled) and (x.id is not null or public.event_falls_on(e.id, _occurrence_date)),
    case when x.id is not null then not x.is_cancelled else public.event_falls_on(e.id, _occurrence_date) end,
    case
      when x.id is not null then x.start_time
      when e.recurrence_frequency is null then e.start_time
      else (_occurrence_date + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
    end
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
  where e.id = _event_id and e.series_id is null;
$$;

comment on function public.event_date_facts(uuid, date) is
  'Internal: what one date of an event is held to. The limit, whether it asks for others and the reply-by time are the event''s own; whether it asks for RSVPs, its start and whether it is held at all are the date''s, when that date was edited on its own. A day the event no longer falls on is not held, and with a limit takes no new replies. No row for a date edited on its own named directly.';

-- ── Who counts ──────────────────────────────────────────────────────────────
create function public.event_yes_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean, waiting_order integer, from_series boolean, answered_at timestamptz)
  language sql stable set search_path = ''
as $$
  select p.id, p.family_id, p.relationship is not distinct from 'child', r.waiting_order, r.from_series, r.created_at
  from public.rsvps r
  join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
  where r.event_id = _event_id
    and r.occurrence_date = _occurrence_date
    and r.status = 'yes';
$$;

comment on function public.event_yes_people(uuid, date) is
  'Internal: everyone who answered Going to one date, with a spot or waiting. Not who counts: that is event_going_people().';

create or replace function public.event_going_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean)
  language sql stable set search_path = ''
as $$
  select y.profile_id, y.family_id, y.is_child
  from public.event_yes_people(_event_id, _occurrence_date) y
  where y.waiting_order is null;
$$;

comment on function public.event_going_people(uuid, date) is
  'Internal: the people who count on one date of an event, with their household and whether they are a child. Someone on the waiting list does not count. Read by every total.';

create function public.event_set_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean, waiting_order integer)
  language sql stable set search_path = ''
as $$
  select y.profile_id, y.family_id, y.is_child, y.waiting_order
  from (
    select p.*, bool_or(p.waiting_order is null) over (partition by coalesce(p.family_id, p.profile_id)) as has_spot
    from public.event_yes_people(_event_id, _occurrence_date) p
  ) y
  where y.waiting_order is null or not y.has_spot;
$$;

comment on function public.event_set_people(uuid, date) is
  'Internal: the people a household''s others coming and childcare stand on: those with a spot, or everyone waiting while none of them has one. So a household that only waits keeps what it saved.';

create function public.event_spots_taken(_event_id uuid, _occurrence_date date)
  returns integer
  language sql stable set search_path = ''
as $$
  with going as (
    select g.profile_id, g.family_id from public.event_going_people(_event_id, _occurrence_date) g
  )
  select ((select count(*) from going) + (
    select coalesce(sum(c.others_adults + c.others_kids), 0)
    from public.event_answer_counts c
    join public.events e on e.id = c.event_id and e.org_id = c.org_id
    where c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and e.ask_head_counts and e.allow_others
      and exists (
        select 1 from going g
        where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                   else g.family_id = c.family_id end)
  ))::integer;
$$;

comment on function public.event_spots_taken(uuid, date) is
  'Internal: the spots taken on one date: each person with one, and the others coming of each household that has one.';

create or replace function public.event_reply_counts(_event_id uuid, _date date)
  returns table (going integer, maybe integer)
  language sql stable security definer set search_path = ''
as $$
  select
    (count(r.id) filter (where r.status = 'yes' and r.waiting_order is null))::integer,
    (count(r.id) filter (where r.status = 'maybe'))::integer
  from public.events e
  left join public.rsvps r
    on r.event_id = e.id and r.org_id = e.org_id and r.occurrence_date = _date
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(e.group_id)
  group by e.id;
$$;

comment on function public.event_reply_counts(uuid, date) is
  'How many people are Going, the waiting list left out, and Maybe to one date of an event, for a non-pending member of its group; no row for anyone else. _event_id is the one-time event or the series. Never says how many answered Can''t go. Org resolved from auth.uid() only.';

-- ── Moving in from the list ─────────────────────────────────────────────────
create function public.event_can_move_in(_org_id uuid, _group_id uuid, _profile_id uuid)
  returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.group_members gm on gm.org_id = p.org_id and gm.profile_id = p.id
    where p.id = _profile_id and p.org_id = _org_id and p.role <> 'pending' and gm.group_id = _group_id);
$$;

comment on function public.event_can_move_in(uuid, uuid, uuid) is
  'Internal: whether the waiting list moves this person in: in the event''s group and not Pending. Anyone else is skipped and takes no spot.';

create function public.event_fill_spots(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _date record;
  _free integer;
  _next integer;
  _in uuid[];
begin
  if not exists (
    select 1 from public.rsvps r
    where r.event_id = _event_id and r.occurrence_date = _occurrence_date and r.waiting_order > 0
  ) then
    return;
  end if;
  perform public.event_date_lock(_event_id, _occurrence_date);

  select * into _date from public.event_date_facts(_event_id, _occurrence_date);
  if not found or not _date.rsvps_on or not _date.is_held or _date.starts_at <= pg_catalog.now() then
    return;
  end if;

  loop
    _free := _date.spot_limit - public.event_spots_taken(_event_id, _occurrence_date);

    -- From the front each time: once one person of a household has a spot, its
    -- next answer no longer needs room for the others coming.
    with everyone as (
      select y.profile_id, y.waiting_order, coalesce(y.family_id, y.profile_id) as home
      from public.event_yes_people(_event_id, _occurrence_date) y
    ),
    movable as (
      select w.profile_id, w.waiting_order, w.home
      from everyone w
      where w.waiting_order > 0 and public.event_can_move_in(_date.org_id, _date.group_id, w.profile_id)
    ),
    answers as (
      select m.waiting_order, pg_catalog.array_agg(m.profile_id) as people, pg_catalog.array_agg(distinct m.home) as homes
      from movable m
      group by m.waiting_order
    )
    select a.waiting_order, a.people into _next, _in
    from answers a
    where _free is null
       or pg_catalog.cardinality(a.people) + (
         select coalesce(sum(c.others_adults + c.others_kids), 0)
         from public.event_answer_counts c
         where _date.asks_others
           and c.org_id = _date.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
           and coalesce(c.family_id, c.profile_id) = any (a.homes)
           and not exists (
             select 1 from everyone held
             where held.home = coalesce(c.family_id, c.profile_id) and held.waiting_order is null)
       ) <= _free
    order by a.waiting_order
    limit 1;
    exit when not found;

    -- One statement for the whole answer, or its childcare would be lowered to
    -- the kids who moved first.
    update public.rsvps r
       set waiting_order = null
     where r.org_id = _date.org_id and r.event_id = _event_id and r.occurrence_date = _occurrence_date
       and r.waiting_order = _next and r.user_id = any (_in);
    exit when not found;

    insert into public.event_spot_notices (org_id, event_id, occurrence_date, profile_id, recipient_id)
    select _date.org_id, _event_id, _occurrence_date, moved.id, told.id
    from public.profiles moved
    join public.profiles told
      on told.org_id = moved.org_id
     and case when moved.has_login then told.id = moved.id else told.family_id = moved.family_id end
    where moved.org_id = _date.org_id and moved.id = any (_in)
      and told.has_login and public.event_can_move_in(_date.org_id, _date.group_id, told.id)
    on conflict (event_id, occurrence_date, profile_id, recipient_id) where attempted_at is null do nothing;
  end loop;
end;
$$;

comment on function public.event_fill_spots(uuid, date) is
  'Internal: moves answers in from one date''s waiting list, in order, each only as a whole, and writes the notices owed: to the person, or to their household when they have no account. An answer too big for the free spots stays in front. Skips people who left the group or are Pending; they keep their number. Does nothing while RSVPs are off, once the date starts, is cancelled or is one the event no longer falls on. SECURITY DEFINER because it writes other people''s answers. Tenant anchor: the events row''s own org_id, on every row it reads and writes. Called only by triggers.';

-- ── An answer comes in ──────────────────────────────────────────────────────
create function public.rsvps_admit()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _date record;
  _write text := coalesce(pg_catalog.current_setting('app.event_series_write', true), '');
  _copied_from uuid := nullif(pg_catalog.current_setting('app.event_answer_copy', true), '')::uuid;
  _was text;
  _source record;
begin
  -- An answer moved to another date or event is a new one there.
  if tg_op = 'UPDATE' and (old.event_id, old.occurrence_date, old.user_id) = (new.event_id, new.occurrence_date, new.user_id) then
    _was := old.status;
    -- Only event_place_answers() and event_fill_spots() write a number, from inside a trigger.
    if pg_catalog.pg_trigger_depth() > 1 and old.status = 'yes' and new.status = 'yes'
       and new.waiting_order is distinct from old.waiting_order then
      new.from_series := old.from_series;
      return new;
    end if;
  end if;

  perform public.event_date_lock(new.event_id, new.occurrence_date);

  new.from_series := new.status = 'yes'
    and (_write in ('series', 'convert')
         or (_write = 'keep' and tg_op = 'INSERT' and pg_catalog.pg_trigger_depth() > 1));

  -- Both save functions insert first and update on conflict. The update is the
  -- real write, and refusing here would refuse saving the same answer again.
  if tg_op = 'INSERT' and exists (
    select 1 from public.rsvps r
    where r.event_id = new.event_id and r.occurrence_date = new.occurrence_date and r.user_id = new.user_id
  ) then
    new.waiting_order := case when new.status = 'yes' then 0 end;
    return new;
  end if;

  -- member_without_account_link_confirm() copies the member's answers to their account.
  if tg_op = 'INSERT' and _copied_from is not null then
    select r.waiting_order, r.from_series into _source
    from public.rsvps r
    join public.member_account_requests q
      on q.org_id = r.org_id and q.member_id = r.user_id and q.account_id = new.user_id
    where r.org_id = new.org_id and r.user_id = _copied_from and r.event_id = new.event_id
      and r.occurrence_date = new.occurrence_date and r.status = new.status
    limit 1;
    if found then
      new.waiting_order := _source.waiting_order;
      new.from_series := _source.from_series;
      return new;
    end if;
  end if;

  if new.status = 'yes' and _was = 'yes' then
    new.waiting_order := old.waiting_order;
    -- For the rest of the transaction event_place_answers() still sees that this
    -- was the person's own answer, so nobody chosen with them joins it.
    if new.from_series and not old.from_series then
      perform pg_catalog.set_config('app.event_answers_converted',
        coalesce(pg_catalog.current_setting('app.event_answers_converted', true), '')
          || pg_catalog.format('%s %s %s;', new.event_id, new.occurrence_date, new.user_id), true);
    end if;
    return new;
  end if;

  select * into _date from public.event_date_facts(new.event_id, new.occurrence_date);

  if _date.reply_by <= pg_catalog.now()
     and new.status in ('yes', 'maybe')
     and _was is distinct from new.status and _was is distinct from 'yes'
     and (new.user_id = auth.uid() and public.can_manage_event(new.event_id)) is not true then
    raise exception 'replies are closed for this date' using errcode = 'RC001';
  end if;

  if _date.spot_limit is not null and not _date.is_held and new.status in ('yes', 'maybe') and _was is distinct from new.status then
    raise exception 'the event does not fall on this date' using errcode = 'RC003';
  end if;

  new.waiting_order := case
    when new.status <> 'yes' then null
    when _date.spot_limit is null or not _date.rsvps_on then null
    when _write = 'keep' and new.from_series then null
    else 0
  end;
  return new;
end;
$$;

comment on function public.rsvps_admit() is
  'Every answer passes here, on every write path. Overwrites waiting_order and from_series whatever the writer sent. An answer that stays Going keeps its spot or number; a new Going on a date with a limit gets 0, for event_place_answers(). Past the event''s reply_by raises RC001 for a new Going or Maybe, except a host''s own, and RC003 for a new or changed Going or Maybe on an event with a limit, for a date that is cancelled or the event no longer falls on. Reads app.event_series_write: series and convert mark an answer for every date, and keep, honoured only for an insert made inside a trigger, also skips the fit check. app.event_answer_copy skips both checks only when a member_account_requests row of the same org ties the two people. SECURITY DEFINER because it reads other people''s answers; everything is read for the row''s own event.';

create trigger rsvps_admit
  before insert or update on public.rsvps
  for each row execute function public.rsvps_admit();

-- Before the row goes, so an answer cleared and given again at the same moment
-- cannot pass as one that was there all along.
create function public.rsvps_lock_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_date_lock(old.event_id, old.occurrence_date);
  return old;
end;
$$;

comment on function public.rsvps_lock_date() is
  'Holds the date of an answer being deleted. SECURITY DEFINER because a member may not lock an events row. The event is the row''s own (org_id shared through the foreign key).';

create trigger rsvps_lock_date
  before delete on public.rsvps
  for each row execute function public.rsvps_lock_date();

create function public.event_place_answers(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _date record;
  _home record;
  _person uuid;
  _free integer;
  _last integer;
  _stored integer;
  _others integer;
  _sent integer := nullif(pg_catalog.current_setting('app.event_answer_others', true), '')::integer;
  _sender uuid := coalesce(public.current_family_id(), auth.uid());
  _converted text := coalesce(pg_catalog.current_setting('app.event_answers_converted', true), '');
  _has_spot boolean;
  _own_waits boolean;
  _join integer;
  _need integer;
  _in uuid[] := '{}';
  _waits uuid[] := '{}';
  _orders integer[] := '{}';
begin
  if not exists (
    select 1 from public.rsvps r
    where r.event_id = _event_id and r.occurrence_date = _occurrence_date and r.waiting_order = 0
  ) then
    return;
  end if;

  select * into _date from public.event_date_facts(_event_id, _occurrence_date);
  _free := _date.spot_limit - public.event_spots_taken(_event_id, _occurrence_date);
  select coalesce(max(r.waiting_order), 0) into _last
  from public.rsvps r
  where r.event_id = _event_id and r.occurrence_date = _occurrence_date;

  for _home in
    select coalesce(y.family_id, y.profile_id) as id, y.from_series,
           pg_catalog.array_agg(y.profile_id order by y.is_child, y.answered_at, y.profile_id) as people
    from public.event_yes_people(_event_id, _occurrence_date) y
    where y.waiting_order = 0
    group by 1, 2
    order by min(y.answered_at), 1, 2
  loop
    select coalesce(bool_or(y.waiting_order is null or y.profile_id = any (_in)), false),
           coalesce(bool_or(y.waiting_order > 0 and (not y.from_series or pg_catalog.strpos(
             _converted, pg_catalog.format('%s %s %s;', _event_id, _occurrence_date, y.profile_id)) > 0)), false),
           min(y.waiting_order) filter (where y.waiting_order > 0 and (y.from_series or not _home.from_series))
      into _has_spot, _own_waits, _join
    from public.event_yes_people(_event_id, _occurrence_date) y
    where coalesce(y.family_id, y.profile_id) = _home.id;

    _stored := 0;
    _others := 0;
    if _date.asks_others then
      select coalesce(sum(c.others_adults + c.others_kids), 0) into _stored
      from public.event_answer_counts c
      where c.org_id = _date.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
        and coalesce(c.family_id, c.profile_id) = _home.id;
      _others := case when _home.id = _sender then coalesce(_sent, _stored) else _stored end;
    end if;

    if _has_spot then
      -- A rise in others is weighed first: when it does not fit, nothing is saved.
      if _others > _stored and _others - _stored > _free then
        raise exception 'more others than spots left' using errcode = 'SP001', detail = greatest(_free, 0)::text;
      end if;
      -- Spots this save gives up go to the front of the list, when there is one.
      if _others > _stored or _last = 0 then
        _free := _free - (_others - _stored);
      end if;
    end if;

    if _has_spot or (_home.from_series and _own_waits) then
      -- Each person alone.
      foreach _person in array _home.people loop
        _need := 1 + case when _has_spot then 0 else _others end;
        if _need <= _free then
          _in := _in || _person;
          _free := _free - _need;
          _has_spot := true;
        else
          _last := _last + 1;
          _waits := _waits || _person;
          _orders := _orders || _last;
        end if;
      end loop;
    else
      _need := pg_catalog.cardinality(_home.people) + _others;
      -- An answer that waits because everyone on it is skipped takes no spots,
      -- so whoever joins it is weighed as if it were theirs alone.
      if _need <= _free and not exists (
        select 1 from public.event_yes_people(_event_id, _occurrence_date) y
        where y.waiting_order = _join and public.event_can_move_in(_date.org_id, _date.group_id, y.profile_id)
      ) then
        _in := _in || _home.people;
        _free := _free - _need;
      else
        if _join is null then
          _last := _last + 1;
          _join := _last;
        end if;
        _waits := _waits || _home.people;
        _orders := _orders || pg_catalog.array_fill(_join, array[pg_catalog.cardinality(_home.people)]);
      end if;
    end if;
  end loop;

  update public.rsvps r
     set waiting_order = placed.number
    from (
      select u.person, null::integer as number from pg_catalog.unnest(_in) as u (person)
      union all
      select u.person, u.number from unnest(_waits, _orders) as u (person, number)
    ) placed
   where r.org_id = _date.org_id and r.event_id = _event_id and r.occurrence_date = _occurrence_date
     and r.user_id = placed.person and r.waiting_order = 0;
end;
$$;

comment on function public.event_place_answers(uuid, date) is
  'Internal: gives each new Going on one date a spot or a number. A household with a spot keeps it, and each person it adds is weighed alone; one that waits is joined by whoever it adds, who has a spot instead when only skipped people wait there and there is room. Otherwise its people and their others fit together or wait together at the end. Answers for every date join only a waiting answer for every date, and are weighed one person at a time beside anyone''s own Going, so write one household''s rows for a date in one statement. Raises SP001, with the spots left as its detail, when a household with a spot adds more others than fit. SECURITY DEFINER because it writes other people''s answers. Tenant anchor: the events row''s own org_id. Called only by rsvps_place().';

create function public.rsvps_place()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_place_answers(new.event_id, new.occurrence_date);
  return null;
end;
$$;

comment on function public.rsvps_place() is
  'After a statement with a new Going, places everyone it left at 0: the first row''s call places them all. SECURITY DEFINER because event_place_answers() is granted to nobody. The event and org_id are the row''s own.';

create trigger rsvps_place
  after insert or update on public.rsvps
  for each row when (new.waiting_order = 0)
  execute function public.rsvps_place();

create function public.rsvps_free_spots()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_fill_spots(old.event_id, old.occurrence_date);
  return null;
end;
$$;

comment on function public.rsvps_free_spots() is
  'After an answer leaves Going, or the waiting list, by any path, moves in whoever now fits. SECURITY DEFINER because event_fill_spots() is granted to nobody. The event and org_id are the row''s own.';

create trigger rsvps_free_spots_on_update
  after update on public.rsvps
  for each row when (
    old.status = 'yes'
    and (new.status <> 'yes'
         or (old.event_id, old.occurrence_date, old.user_id) is distinct from (new.event_id, new.occurrence_date, new.user_id)))
  execute function public.rsvps_free_spots();

create trigger rsvps_free_spots_on_delete
  after delete on public.rsvps
  for each row when (old.status = 'yes')
  execute function public.rsvps_free_spots();

-- ── What else opens spots ───────────────────────────────────────────────────
create trigger event_answer_counts_free_spots_on_update
  after update on public.event_answer_counts
  for each row when (new.others_adults + new.others_kids < old.others_adults + old.others_kids)
  execute function public.rsvps_free_spots();

create trigger event_answer_counts_free_spots_on_delete
  after delete on public.event_answer_counts
  for each row when (old.others_adults + old.others_kids > 0)
  execute function public.rsvps_free_spots();

create function public.events_free_spots()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event public.events := case when tg_op = 'DELETE' then old else new end;
  _date date;
begin
  if _event.series_id is not null then
    select (coalesce(_event.series_occurrence_date, _event.start_time) at time zone o.timezone)::date into _date
    from public.organizations o
    where o.id = _event.org_id;
    perform public.event_fill_spots(_event.series_id, _date);
    return null;
  end if;
  for _date in
    select distinct r.occurrence_date
    from public.rsvps r
    where r.org_id = _event.org_id and r.event_id = _event.id and r.waiting_order > 0
    order by r.occurrence_date
  loop
    perform public.event_fill_spots(_event.id, _date);
  end loop;
  return null;
end;
$$;

comment on function public.events_free_spots() is
  'After a host changes a limit, what counts against it, whether RSVPs are asked for, when a date starts or how the event repeats, moves in whoever now fits: on every date with a waiting list for an event''s own row, on that one date for a date edited on its own. SECURITY DEFINER because event_fill_spots() is granted to nobody. The org is the events row''s own.';

create trigger events_free_spots_on_update
  after update on public.events
  for each row when (
    (old.spot_limit, old.is_rsvp_enabled, old.ask_head_counts, old.allow_others, old.start_time, old.is_cancelled,
     old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode, old.recurrence_count, old.recurrence_until)
    is distinct from
    (new.spot_limit, new.is_rsvp_enabled, new.ask_head_counts, new.allow_others, new.start_time, new.is_cancelled,
     new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode, new.recurrence_count, new.recurrence_until))
  execute function public.events_free_spots();

create trigger events_free_spots_on_insert
  after insert on public.events
  for each row when (new.series_id is not null)
  execute function public.events_free_spots();

create trigger events_free_spots_on_delete
  after delete on public.events
  for each row when (old.series_id is not null)
  execute function public.events_free_spots();

-- Someone skipped while Pending or out of the group would otherwise sit in
-- front of free spots until somebody else gave one up; someone who leaves makes
-- their answer smaller, so it may fit now.
create function public.event_fill_person_dates(_org_id uuid, _profile_id uuid, _group_id uuid)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _date record;
begin
  for _date in
    select r.event_id, r.occurrence_date
    from public.rsvps r
    join public.events e on e.id = r.event_id and e.org_id = r.org_id
    where r.org_id = _org_id and r.user_id = _profile_id and r.status = 'yes'
      and (_group_id is null or e.group_id = _group_id)
      and exists (
        select 1 from public.rsvps w
        where w.event_id = r.event_id and w.occurrence_date = r.occurrence_date and w.waiting_order > 0)
    order by r.event_id, r.occurrence_date
  loop
    perform public.event_fill_spots(_date.event_id, _date.occurrence_date);
  end loop;
end;
$$;

comment on function public.event_fill_person_dates(uuid, uuid, uuid) is
  'Internal: event_fill_spots() for each date with a waiting list that one person is Going to, in one group or in all of them. Called only by the triggers on profiles and group_members, which pass their own row''s org.';

create function public.profiles_free_spots()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_fill_person_dates(new.org_id, new.id, null);
  return null;
end;
$$;

comment on function public.profiles_free_spots() is
  'After someone becomes or stops being Pending, or changes household, moves in whoever now fits on the dates they are Going to. SECURITY DEFINER because event_fill_spots() is granted to nobody. The org is the profiles row''s own.';

-- The name sorts after profiles_settle_counts_on_update, which hands a person's
-- others to the household they joined: before it, those would count for nobody.
create trigger profiles_spots_on_update
  after update of role, family_id on public.profiles
  for each row when (
    (old.role = 'pending') is distinct from (new.role = 'pending') or old.family_id is distinct from new.family_id)
  execute function public.profiles_free_spots();

create function public.group_members_free_spots()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.event_fill_person_dates(old.org_id, old.profile_id, old.group_id);
  else
    perform public.event_fill_person_dates(new.org_id, new.profile_id, new.group_id);
  end if;
  return null;
end;
$$;

comment on function public.group_members_free_spots() is
  'After someone joins or leaves a group, moves in whoever now fits on its dates they are Going to. SECURITY DEFINER because event_fill_spots() is granted to nobody. The org is the group_members row''s own.';

create trigger group_members_spots
  after insert or delete on public.group_members
  for each row execute function public.group_members_free_spots();

-- ── The counts ──────────────────────────────────────────────────────────────
create or replace function public.event_answer_counts_check()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event record;
  _date record;
  _was_adults smallint := 0;
  _was_kids smallint := 0;
  _was_childcare smallint := 0;
  _going int;
  _going_kids int;
  _yes_kids int;
  _has_spot boolean;
  _free int;
  _others_rise boolean;
  _childcare_rise boolean;
begin
  if tg_op = 'UPDATE' then
    _was_adults := old.others_adults;
    _was_kids := old.others_kids;
    _was_childcare := old.childcare_kids;
  end if;
  _others_rise := new.others_adults > _was_adults or new.others_kids > _was_kids;
  _childcare_rise := new.childcare_kids > _was_childcare;
  perform public.event_date_lock(new.event_id, new.occurrence_date);

  select count(*), count(*) filter (where g.is_child), coalesce(bool_or(g.waiting_order is null), false)
    into _going, _going_kids, _has_spot
  from public.event_set_people(new.event_id, new.occurrence_date) g
  where case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
             else g.family_id = new.family_id end;

  -- A set lowered by a delete in progress may have no event row left to read.
  if tg_op = 'INSERT' or _others_rise or _childcare_rise then
    select e.series_id, e.ask_head_counts, e.allow_others, e.others_limit, e.ask_childcare into _event
    from public.events e
    where e.id = new.event_id and e.org_id = new.org_id;
    if _event.series_id is not null then
      raise exception 'counts name the series, not a date edited on its own' using errcode = '22023';
    end if;
    if (_others_rise or _childcare_rise) and _going = 0 then
      raise exception 'counts need someone who is going' using errcode = '22023';
    end if;
    if _others_rise and not (_event.ask_head_counts and _event.allow_others) then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    if _childcare_rise and not (_event.ask_head_counts and _event.ask_childcare) then
      raise exception 'this event does not ask about childcare' using errcode = '22023';
    end if;

    select * into _date from public.event_date_facts(new.event_id, new.occurrence_date);
    if (_others_rise or _childcare_rise)
       and _date.reply_by <= pg_catalog.now()
       and ((new.family_id = public.current_family_id() or new.profile_id = auth.uid())
            and public.can_manage_event(new.event_id)) is not true then
      raise exception 'replies are closed, so counts can only go down' using errcode = 'RC002';
    end if;

    if new.others_adults + new.others_kids > _event.others_limit
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    -- Every kid who answered Going, so an answer saves before its kids are known
    -- to have spots; the line below lowers it to those who count.
    select count(*) into _yes_kids
    from public.event_yes_people(new.event_id, new.occurrence_date) g
    where g.is_child
      and case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
               else g.family_id = new.family_id end;
    if _childcare_rise
       and new.childcare_kids > _yes_kids + (case when _event.allow_others then new.others_kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;

    if _has_spot and _date.spot_limit is not null and _date.rsvps_on
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      _free := _date.spot_limit - public.event_spots_taken(new.event_id, new.occurrence_date);
      if new.others_adults + new.others_kids - (_was_adults + _was_kids) > _free then
        raise exception 'more others than spots left' using errcode = 'SP001', detail = greatest(_free, 0)::text;
      end if;
    end if;
  end if;

  new.childcare_kids := least(new.childcare_kids, _going_kids + new.others_kids);
  return new;
end;
$$;

comment on function public.event_answer_counts_check() is
  'Every check on an event_answer_counts row, on every write path; a later check is added here, not in a second trigger. Raises HC001 for more others than others_limit, HC002 for more childcare than kids coming, SP001 (the spots left as its detail) for more others than fit beside a household that has a spot, RC002 for any rise past the event''s reply_by outside a host''s own household, 22023 for a count the event does not ask for, a set with nobody Going or a date edited on its own. Lowers childcare_kids to the kids who count when a write leaves it above them. Everything is read for the row''s own event_id and org_id.';

create or replace function public.event_answer_counts_settle(
  _org_id uuid, _event_id uuid, _occurrence_date date, _family_id uuid, _profile_id uuid)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _going int;
  _going_kids int;
begin
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family_id, _profile_id));

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_set_people(_event_id, _occurrence_date) g
  where case when _family_id is null then g.profile_id = _profile_id and g.family_id is null
             else g.family_id = _family_id end;

  if _going = 0 then
    delete from public.event_answer_counts c
    where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end;
  else
    update public.event_answer_counts c
       set childcare_kids = _going_kids + c.others_kids
     where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
       and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end
       and c.childcare_kids > _going_kids + c.others_kids;
  end if;
end;
$$;

comment on function public.event_answer_counts_settle(uuid, uuid, date, uuid, uuid) is
  'Internal: deletes one household''s or person''s counts for a date when nobody they cover is Going, else lowers childcare_kids to the kids who count. A household that only waits keeps its counts. Called only by the triggers on rsvps and profiles, which pass the org and household of their own rows.';

-- ── The counts under a host's entries ───────────────────────────────────────
drop function public.event_attendee_sets(uuid, date);
create function public.event_attendee_sets(_event_id uuid, _occurrence_date date)
  returns table (counts_id uuid, family_id uuid, profile_id uuid, going_kids int, waiting_order int)
  language sql stable set search_path = ''
as $$
  with event as (
    select e.org_id, e.group_id
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.can_manage_event(e.id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.family_id, g.profile_id, g.is_child, g.waiting_order, p.is_unlisted, p.last_name, p.first_name,
      -- Who has a row in the caller's list: the group's people, and whoever
      -- else the profiles policy lets the caller read.
      (p.role <> 'pending' and exists (
        select 1 from public.group_members gm
        where gm.group_id = event.group_id and gm.org_id = event.org_id and gm.profile_id = p.id
      ))
      or public.is_admin()
      or p.family_id = public.current_family_id()
      or (not p.is_unlisted and p.role in ('member', 'admin')
          and (public.org_directory_visible() or public.shares_group_with(p.id))) as has_row
    from event
    cross join public.event_set_people(_event_id, _occurrence_date) g
    join public.profiles p on p.id = g.profile_id and p.org_id = event.org_id
  )
  select
    c.id,
    case when under.is_unlisted then null else c.family_id end,
    case when under.is_unlisted then under.profile_id else c.profile_id end,
    behind.kids,
    under.waiting_order
  from event
  join public.event_answer_counts c
    on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
  cross join lateral (
    select (count(*) filter (where g.is_child))::int as kids
    from going g
    where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
  ) behind
  cross join lateral (
    select g.profile_id, g.is_unlisted, g.waiting_order
    from going g
    where g.has_row
      and case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
    order by g.waiting_order, g.is_unlisted, g.last_name, g.first_name, g.profile_id
    limit 1
  ) under;
$$;

comment on function public.event_attendee_sets(uuid, date) is
  'Internal: each household''s set for one date with the entry of the caller''s list it goes under, for someone who can manage the event: the household''s people with a spot, or while they all wait the first of its waiting answers. waiting_order is that answer''s number, null under people with a spot. Read by event_attendee_counts() and event_attendee_choices(), so the two always agree.';

-- Dropped and made again for one more output column, which released app versions do not read.
drop function public.event_attendee_counts(uuid, date);
create function public.event_attendee_counts(_event_id uuid, _occurrence_date date)
  returns table (
    family_id uuid,
    profile_id uuid,
    others_adults smallint,
    others_kids smallint,
    childcare_kids smallint,
    waiting_order int
  )
  language sql stable security definer set search_path = ''
as $$
  select
    s.family_id,
    s.profile_id,
    case when e.allow_others then c.others_adults else 0 end::smallint,
    case when e.allow_others then c.others_kids else 0 end::smallint,
    case when e.ask_childcare
      then least(c.childcare_kids, s.going_kids + case when e.allow_others then c.others_kids else 0 end)
      else 0 end::smallint,
    s.waiting_order
  from public.event_attendee_sets(_event_id, _occurrence_date) s
  join public.event_answer_counts c on c.id = s.counts_id
  join public.events e on e.id = c.event_id and e.org_id = c.org_id;
$$;

comment on function public.event_attendee_counts(uuid, date) is
  'The others coming and childcare of each household Going to one date, as they count now, for someone who can manage the event; no rows for anyone else, for an event that does not ask for head counts or for a date edited on its own. Each set comes once: under its household when someone of it who is not hidden has a row in the caller''s list, else under one hidden person''s profile_id with no household, and not at all when nobody of it has a row. waiting_order says which waiting answer it goes under, null for the household''s Going entry. Org resolved from auth.uid() only.';

-- ── Saving an answer ────────────────────────────────────────────────────────
create or replace function public.rsvp_set(_event_id uuid, _occurrence_date date, _status text default null)
  returns text
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _series uuid;
begin
  if _me is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;

  select e.series_id into _series from public.events e where e.id = _event_id;
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  -- Before the write: a move-in holds the date first, then the answers on it.
  perform public.event_answers_lock(_event_id, _occurrence_date, array[_me]);

  if _status is null then
    delete from public.rsvps r
    where r.user_id = _me and r.event_id = _event_id and r.occurrence_date = _occurrence_date;
    return null;
  end if;

  insert into public.rsvps (event_id, user_id, status, occurrence_date)
  values (_event_id, _me, _status, _occurrence_date)
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  return _status;
end;
$$;

comment on function public.rsvp_set(uuid, date, text) is
  'Sets the signed-in person''s reply to one date of an event, or clears it when _status is null or left out. SECURITY INVOKER: tenant anchor is auth.uid() under the rsvps policies and their restrictive org isolation; an event the caller cannot see raises 42501. Raises what rsvps_admit() raises.';

create or replace function public.rsvp_set_for(
  _event_id uuid,
  _occurrence_date date,
  _profile_ids uuid[],
  _status text default null,
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null
) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _group uuid;
  _series uuid;
  _family uuid;
  _counted boolean := num_nonnulls(_others_adults, _others_kids, _childcare_kids) > 0;
  _asks_others boolean;
  _asks_childcare boolean;
  _reply_by timestamptz;
  _held public.event_answer_counts;
begin
  if _me is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;
  if _counted and _status is distinct from 'yes' then
    raise exception 'only a Going answer has counts' using errcode = '22023';
  end if;

  select e.group_id, e.series_id, e.ask_head_counts and e.allow_others, e.ask_head_counts and e.ask_childcare
    into _group, _series, _asks_others, _asks_childcare
  from public.events e
  where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id);
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  perform public.event_answers_lock(_event_id, _occurrence_date, _profile_ids);

  -- After the lock, so a member linked while it waited is no longer offered.
  if (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_group)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;

  if _status is null then
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
    return;
  end if;

  _family := public.current_family_id();
  select c.* into _held
  from public.event_answer_counts c
  where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    and case when _family is null then c.profile_id = _me else c.family_id = _family end;

  -- Once replies are closed a host answers for themselves only: the others named
  -- keep their answers, and a host who is not named is held to everyone's rule.
  select e.reply_by into _reply_by from public.events e where e.id = _event_id and e.org_id = _org;
  if _reply_by <= pg_catalog.now() and _status in ('yes', 'maybe') and public.can_manage_event(_event_id) then
    if _me = any (_profile_ids) then
      _profile_ids := array[_me];
    elsif _others_adults > coalesce(_held.others_adults, 0)
       or _others_kids > coalesce(_held.others_kids, 0)
       or _childcare_kids > coalesce(_held.childcare_kids, 0) then
      raise exception 'replies are closed, so counts can only go down' using errcode = 'RC002';
    end if;
  end if;

  -- The fit check weighs the whole answer, and these are only stored below.
  if num_nonnulls(_others_adults, _others_kids) > 0 then
    perform pg_catalog.set_config('app.event_answer_others',
      (coalesce(_others_adults, _held.others_adults, 0) + coalesce(_others_kids, _held.others_kids, 0))::text, true);
  end if;

  -- distinct: one insert cannot update the same row twice.
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select distinct _org, _event_id, person, _status, _occurrence_date
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  perform pg_catalog.set_config('app.event_answer_others', '', true);

  if not _counted then
    return;
  end if;

  -- Only here is a number known to have been sent: the trigger cannot tell a
  -- lowered one from one it should lower itself, and would store fewer unasked.
  if _asks_childcare and _childcare_kids > (
    select count(*) from public.event_yes_people(_event_id, _occurrence_date) g
    where g.is_child and case when _family is null then g.profile_id = _me else g.family_id = _family end
  ) + (case when _asks_others then coalesce(_others_kids, (
    select c.others_kids from public.event_answer_counts c
    where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family is null then c.profile_id = _me else c.family_id = _family end
  ), 0) else 0 end) then
    raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
  end if;

  -- Not insert … on conflict: its insert check would read a lower or unchanged
  -- value as a rise from zero, and refuse it.
  update public.event_answer_counts c
     set others_adults = coalesce(_others_adults, c.others_adults),
         others_kids = coalesce(_others_kids, c.others_kids),
         childcare_kids = coalesce(_childcare_kids, c.childcare_kids)
   where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
     and case when _family is null then c.profile_id = _me else c.family_id = _family end;
  if not found then
    insert into public.event_answer_counts
      (org_id, event_id, occurrence_date, family_id, profile_id, others_adults, others_kids, childcare_kids)
    values
      (_org, _event_id, _occurrence_date, _family, case when _family is null then _me end,
       coalesce(_others_adults, 0), coalesce(_others_kids, 0), coalesce(_childcare_kids, 0));
  end if;
end;
$$;

comment on function public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint) is
  'Sets or clears (no _status) the reply of each named person to one date of an event, and on a Going reply the others coming and childcare of the caller''s own household, or of the caller when they have none; a count left out keeps its value. All of it is saved or none. Past the event''s reply_by, a host''s Going or Maybe is saved for the host alone, whoever else is named. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for no people, no date, counts on another answer or a date edited on its own, HC002 for a sent childcare number above the kids coming, and what rsvps_admit(), event_place_answers() and event_answer_counts_check() raise. The only path that writes another person''s rsvps row or any counts, except the move-in from the waiting list.';

create or replace function public.rsvp_answer_set(
  _event_id uuid,
  _occurrence_date date,
  _profile_ids uuid[],
  _status text,
  _note text default null,
  _short_answers jsonb default '[]',
  _people jsonb default '[]',
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null,
  _others_choices jsonb default null
) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _family uuid;
  _asks_food boolean;
  _asks_others boolean;
  _said text := nullif(pg_catalog.btrim(_note, E' \t\r\n'), '');
  _counts_id uuid;
  _others int;
  _choosers uuid[] := _profile_ids;
begin
  if _status is null then
    raise exception 'clearing a reply says nothing with it' using errcode = '22023';
  end if;
  if _others_choices is not null and _status <> 'yes' then
    raise exception 'only a Going answer has counts' using errcode = '22023';
  end if;

  perform public.rsvp_set_for(
    _event_id, _occurrence_date, _profile_ids, _status, _others_adults, _others_kids, _childcare_kids);

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(_people) p
    where ((p ->> 'profile_id')::uuid = any (_profile_ids)) is not true
  ) then
    raise exception 'an answer is only for the people it names' using errcode = '42501';
  end if;

  select e.ask_food_needs, e.ask_head_counts and e.allow_others into _asks_food, _asks_others
  from public.events e
  where e.id = _event_id and e.org_id = _org;

  -- Once replies are closed only the caller's own food needs and choices change.
  if exists (
    select 1 from public.events e
    where e.id = _event_id and e.org_id = _org and e.reply_by <= pg_catalog.now()
  ) then
    _people := (
      select coalesce(pg_catalog.jsonb_agg(p), '[]')
      from pg_catalog.jsonb_array_elements(_people) p
      where (p ->> 'profile_id')::uuid = _me);
    _choosers := array(select _me where _me = any (_profile_ids));
  end if;

  -- Holds off a host's change to what is asked until this is saved.
  perform 1 from public.event_questions q
  where q.org_id = _org and q.event_id = _event_id
  order by q.id
  for share;

  _family := public.current_family_id();
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family, _me));

  -- The writer's own words, as given.
  if _said is null then
    delete from public.event_answer_notes n
    where n.org_id = _org and n.event_id = _event_id
      and n.occurrence_date = _occurrence_date and n.profile_id = _me;
  else
    insert into public.event_answer_notes (org_id, event_id, occurrence_date, profile_id, note)
    values (_org, _event_id, _occurrence_date, _me, _said)
    on conflict (event_id, occurrence_date, profile_id) do update set note = excluded.note;
  end if;

  -- Only the questions sent: a form read before one was added never showed its answer.
  delete from public.event_short_answers a
  where a.org_id = _org and a.event_id = _event_id
    and a.occurrence_date = _occurrence_date and a.profile_id = _me
    and a.question_id in (
      select (given ->> 'question_id')::uuid from pg_catalog.jsonb_array_elements(_short_answers) given);
  insert into public.event_short_answers (org_id, event_id, question_id, occurrence_date, profile_id, answer)
  select distinct on (q.id) _org, _event_id, q.id, _occurrence_date, _me,
         pg_catalog.btrim(a ->> 'answer', E' \t\r\n')
  from pg_catalog.jsonb_array_elements(_short_answers) a
  join public.event_questions q
    on q.id = (a ->> 'question_id')::uuid and q.org_id = _org and q.event_id = _event_id
   and q.kind = 'short_answer'
  where pg_catalog.btrim(a ->> 'answer', E' \t\r\n') <> '';

  -- The caller's own food needs and choices as given; an empty one for anyone
  -- else keeps what is stored, since the form never shows it. No food_needs at
  -- all is a form that didn't ask, not a person who saved it empty.
  if _asks_food then
    insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
    select distinct on (given.person) _org, _event_id, _occurrence_date, given.person, given.food_needs
    from (
      select (p ->> 'profile_id')::uuid as person, p ? 'food_needs' as asked,
             nullif(pg_catalog.btrim(p ->> 'food_needs', E' \t\r\n'), '') as food_needs
      from pg_catalog.jsonb_array_elements(_people) p
    ) given
    where (given.person = _me and given.asked) or given.food_needs is not null
    on conflict (event_id, occurrence_date, profile_id) do update set food_needs = excluded.food_needs;
  end if;

  delete from public.event_choice_answers a
  where a.org_id = _org and a.event_id = _event_id
    and a.occurrence_date = _occurrence_date and a.profile_id = _me
    and a.question_id in (
      select (given ->> 'question_id')::uuid
      from pg_catalog.jsonb_array_elements(_people) p
      cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
      where (p ->> 'profile_id')::uuid = _me);
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select distinct on (c.question_id, (p ->> 'profile_id')::uuid)
         _org, _event_id, c.question_id, c.id, _occurrence_date, (p ->> 'profile_id')::uuid
  from pg_catalog.jsonb_array_elements(_people) p
  cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
  join public.event_question_choices c
    on c.id = (given ->> 'choice_id')::uuid and c.question_id = (given ->> 'question_id')::uuid and c.org_id = _org
  join public.event_questions q
    on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
  on conflict (question_id, occurrence_date, profile_id) do update set choice_id = excluded.choice_id;

  if _status = 'yes' and exists (
    select 1
    from public.event_questions q
    where q.org_id = _org and q.event_id = _event_id and q.is_required
      and case q.kind
        when 'short_answer' then not exists (
          select 1 from public.event_short_answers a
          where a.question_id = q.id and a.occurrence_date = _occurrence_date and a.profile_id = _me)
        else exists (
          select 1 from pg_catalog.unnest(_choosers) as person
          where not exists (
            select 1 from public.event_choice_answers a
            where a.question_id = q.id and a.occurrence_date = _occurrence_date and a.profile_id = person))
        end
  ) then
    raise exception 'a required question has no answer' using errcode = 'EA001';
  end if;

  -- Left alone when neither is sent: that form doesn't ask for others.
  if num_nonnulls(_others_adults, _others_kids, _others_choices) = 0 then
    return;
  end if;
  if not _asks_others then
    if pg_catalog.jsonb_array_length(coalesce(_others_choices, '[]')) > 0 then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    return;
  end if;

  select c.id, c.others_adults + c.others_kids into _counts_id, _others
  from public.event_answer_counts c
  where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    and case when _family is null then c.profile_id = _me else c.family_id = _family end;
  _others := coalesce(_others, 0);

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(_others_choices) given
    join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
    join public.event_questions q on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id
    group by q.id
    having sum((given ->> 'people')::int) > _others
  ) then
    raise exception 'more choices than others coming' using errcode = 'EA003';
  end if;

  if _others_choices is not null and _counts_id is not null then
    delete from public.event_others_choices o
    where o.org_id = _org and o.counts_id = _counts_id
      and o.question_id in (
        select c.question_id
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org);
    insert into public.event_others_choices (org_id, counts_id, question_id, choice_id, people)
    select _org, _counts_id, q.id, c.id, (given ->> 'people')::smallint
    from pg_catalog.jsonb_array_elements(_others_choices) given
    join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
    join public.event_questions q
      on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
    where (given ->> 'people')::int <> 0;
  end if;

  -- The triggers keep the stored choices from passing the stored others.
  if exists (
    select 1 from public.event_questions q
    where q.org_id = _org and q.event_id = _event_id and q.kind = 'choice' and q.is_required
      and _others > (
        select coalesce(sum(o.people), 0) from public.event_others_choices o
        where o.org_id = _org and o.counts_id = _counts_id and o.question_id = q.id)
  ) then
    raise exception 'others coming have no choice' using errcode = 'EA002';
  end if;
end;
$$;

comment on function public.rsvp_answer_set(uuid, date, uuid[], text, text, jsonb, jsonb, smallint, smallint, smallint, jsonb) is
  'Saves an answer through rsvp_set_for(), which makes every check on the caller, the event and the people named, and with it what is said to the hosts: the caller''s own note and short answers as given, named or not; the caller''s own food needs and choices as given when named; anyone else''s only when filled in, and not at all past the event''s reply_by; and the others'' choices when sent. Only the questions sent are replaced: one sent with an empty answer, a null choice_id or no people is emptied, and one left out keeps what is stored. All of it or none. Tenant anchor: the caller''s own profiles row; every row read or written carries that org_id. Raises EA001 for Going without a required answer, EA002 for too few others'' choices on a required question, EA003 for too many on any, 42501 for values for someone not named, 22023 for no status, and what rsvp_set_for() raises. An answer to a question or choice deleted since is dropped. The only path that writes any of these answer tables.';

-- ── Linking a member without an account ─────────────────────────────────────
-- As before, and an event reply that moves keeps its spot or its number.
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

-- ── What a member reads ─────────────────────────────────────────────────────
create function public.event_spots(_event_ids uuid[], _from date, _to date)
  returns table (event_id uuid, occurrence_date date, taken integer, waiting integer)
  language sql stable security definer set search_path = ''
as $$
  select e.id, d.day, public.event_spots_taken(e.id, d.day), d.waiting
  from public.events e
  cross join lateral (
    select r.occurrence_date as day,
           count(distinct r.waiting_order)::integer as waiting
    from public.rsvps r
    where r.org_id = e.org_id and r.event_id = e.id
      and r.occurrence_date between _from and _to and r.status = 'yes'
    group by r.occurrence_date
  ) d
  where e.id = any (_event_ids)
    and e.org_id = public.app_request_org_id()
    and e.series_id is null
    and e.spot_limit is not null
    and public.is_group_member(e.group_id);
$$;

comment on function public.event_spots(uuid[], date, date) is
  'The spots taken and the answers waiting on each date of these events in a range of days, for a non-pending member of their group; no row for an event without a limit, for a date nobody is Going to, or for anyone else. SECURITY DEFINER because a member may not read who holds the spots; it returns the numbers only. Org resolved from auth.uid() only.';

create function public.my_waiting_positions(_event_ids uuid[])
  returns table (event_id uuid, occurrence_date date, profile_id uuid, first_name text, "position" integer, from_series boolean)
  language sql stable security definer set search_path = ''
as $$
  select w.event_id, w.occurrence_date, w.user_id, coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), p.first_name),
         w.place::integer, w.from_series
  from public.events e
  cross join lateral (
    select r.event_id, r.occurrence_date, r.user_id, r.from_series,
           dense_rank() over (partition by r.occurrence_date order by r.waiting_order) as place
    from public.rsvps r
    where r.org_id = e.org_id and r.event_id = e.id and r.waiting_order > 0
  ) w
  join public.profiles p on p.id = w.user_id and p.org_id = e.org_id
  where e.id = any (_event_ids)
    and e.org_id = public.app_request_org_id()
    and e.series_id is null
    and w.user_id = any (public.my_household_profile_ids(e.group_id));
$$;

comment on function public.my_waiting_positions(uuid[]) is
  'Where the caller and the people of their household stand on the waiting lists of these events, counting every answer in front, someone the list skips included. Whose the other answers are is never said. SECURITY DEFINER because a member may not read those answers. Tenant anchor: the events row, whose org must equal app_request_org_id(), and my_household_profile_ids() of its group, empty for anyone who is not an active member.';

-- ── The notices ─────────────────────────────────────────────────────────────
create function public.event_spot_notices_claim(_org_id uuid)
  returns table (
    notice_id uuid,
    event_id uuid,
    occurrence_date date,
    edited_id uuid,
    group_id uuid,
    title text,
    starts_at timestamptz,
    about_recipient boolean,
    moved_first_name text,
    moved_preferred_name text,
    recipient_id uuid,
    email text,
    first_name text,
    preferred_name text
  )
  language plpgsql volatile security invoker set search_path = ''
as $$
begin
  delete from public.event_spot_notices n
  where n.org_id = _org_id and n.attempted_at < pg_catalog.now() - interval '35 days';

  -- What is no longer true, or no longer theirs to hear, is dropped unsent.
  delete from public.event_spot_notices n
  where n.org_id = _org_id and n.attempted_at is null
    and not exists (
      select 1
      from public.event_date_facts(n.event_id, n.occurrence_date) f
      join public.rsvps r
        on r.org_id = _org_id and r.event_id = n.event_id and r.occurrence_date = n.occurrence_date
       and r.user_id = n.profile_id and r.status = 'yes' and r.waiting_order is null
      where f.org_id = _org_id and f.is_held and f.starts_at > pg_catalog.now()
        and public.event_can_move_in(_org_id, f.group_id, n.recipient_id)
    );

  return query
  with claimed as (
    update public.event_spot_notices n
       set claimed_at = pg_catalog.now()
     where n.org_id = _org_id
       and n.attempted_at is null
       -- Its email is in the queue. Past a day the email's key no longer stops a second copy.
       and (n.emailed_at is null or n.created_at > pg_catalog.now() - interval '20 hours')
       and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes')
       -- The API returns at most 1000 rows; the rest wait for the next firing.
       and n.id in (
         select o.id from public.event_spot_notices o
         where o.org_id = _org_id and o.attempted_at is null
           and (o.emailed_at is null or o.created_at > pg_catalog.now() - interval '20 hours')
           and (o.claimed_at is null or o.claimed_at < pg_catalog.now() - interval '10 minutes')
         order by o.created_at, o.id
         limit 500)
    returning n.id, n.event_id, n.occurrence_date, n.profile_id, n.recipient_id, n.created_at
  )
  select c.id, c.event_id, c.occurrence_date, f.edited_id, f.group_id, f.title, f.starts_at,
         c.profile_id = c.recipient_id, moved.first_name, moved.preferred_name,
         c.recipient_id, told.email, told.first_name, told.preferred_name
  from claimed c
  cross join lateral public.event_date_facts(c.event_id, c.occurrence_date) f
  join public.profiles moved on moved.id = c.profile_id and moved.org_id = _org_id
  join public.profiles told on told.id = c.recipient_id and told.org_id = _org_id
  order by c.created_at, c.id;
end;
$$;

comment on function public.event_spot_notices_claim(uuid) is
  'Claims one church''s unsent moved-in notices, at most 500, and returns what each says and to whom; one claimed over 10 minutes ago and never attempted is claimed again, until 20 hours after the move-in once its email is queued. Drops a notice once its date starts, is cancelled or is one the event no longer falls on, the person no longer has the spot, or the recipient left the group or is Pending, and those attempted over 35 days ago. Tenant anchor: _org_id, matched on every row and against the event''s own org. service_role only.';

create or replace function public.event_reminder_claim(
  _org_id uuid,
  _event_id uuid,
  _occurrence_date date,
  _reply_event_id uuid
) returns table (profile_id uuid, email text, first_name text, preferred_name text)
  language plpgsql security invoker set search_path = ''
as $$
declare
  _event_org uuid;
  _group uuid;
begin
  select e.org_id, e.group_id into _event_org, _group
  from public.events e
  where e.id = _event_id;

  if _event_org is null or _event_org is distinct from _org_id then
    raise exception 'event reminder claim rejected: event % is not in org %', _event_id, _org_id
      using errcode = 'ER001';
  end if;

  if _reply_event_id is not null and not exists (
    select 1 from public.events e
    where e.id = _reply_event_id and e.org_id = _org_id and e.series_id = _event_id
  ) then
    raise exception 'event reminder claim rejected: % is not a date of event %', _reply_event_id, _event_id
      using errcode = 'ER001';
  end if;

  insert into public.event_reminder_passes (org_id, event_id, occurrence_date)
  values (_org_id, _event_id, _occurrence_date)
  on conflict do nothing;

  if found then
    insert into public.event_reminder_sends (org_id, event_id, occurrence_date, profile_id)
    select _org_id, _event_id, _occurrence_date, p.id
    from public.profiles p
    join public.rsvps r
      on r.org_id = _org_id
     and r.event_id = _event_id
     and r.occurrence_date = _occurrence_date
     and r.user_id = p.id
     and r.status in ('yes', 'maybe')
     and r.waiting_order is null
    where p.org_id = _org_id
      and p.email is not null
      and p.role <> 'pending'
      and p.email_event_reminders
      and exists (
        select 1 from public.group_members gm
        where gm.org_id = _org_id and gm.group_id = _group and gm.profile_id = p.id
      );
  end if;

  return query
  with claimed as (
    update public.event_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.event_id = _event_id
       and x.occurrence_date = _occurrence_date
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.profile_id
  )
  select c.profile_id, p.email, p.first_name, p.preferred_name
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  where p.email is not null
    and p.email_event_reminders;
end;
$$;

-- ── Who can call what ───────────────────────────────────────────────────────
revoke execute on function
  public.event_date_lock(uuid, date),
  public.event_answer_counts_lock(uuid, date, uuid),
  public.event_falls_on(uuid, date),
  public.event_date_facts(uuid, date),
  public.event_can_move_in(uuid, uuid, uuid),
  public.event_yes_people(uuid, date),
  public.event_going_people(uuid, date),
  public.event_set_people(uuid, date),
  public.event_spots_taken(uuid, date),
  public.event_fill_spots(uuid, date),
  public.event_fill_person_dates(uuid, uuid, uuid),
  public.event_place_answers(uuid, date),
  public.event_attendee_sets(uuid, date),
  public.rsvps_admit(),
  public.rsvps_lock_date(),
  public.rsvps_place(),
  public.rsvps_free_spots(),
  public.events_free_spots(),
  public.profiles_free_spots(),
  public.group_members_free_spots(),
  public.event_spot_notices_claim(uuid)
  from public, anon, authenticated;
grant execute on function public.event_spot_notices_claim(uuid) to service_role;

revoke execute on function
  public.event_answers_lock(uuid, date, uuid[]),
  public.event_attendee_counts(uuid, date),
  public.event_spots(uuid[], date, date),
  public.my_waiting_positions(uuid[])
  from public, anon;
grant execute on function
  public.event_answers_lock(uuid, date, uuid[]),
  public.event_attendee_counts(uuid, date),
  public.event_spots(uuid[], date, date),
  public.my_waiting_positions(uuid[])
  to authenticated;
