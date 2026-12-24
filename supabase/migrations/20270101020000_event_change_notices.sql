-- Tells the people of an event when a host changes, cancels, restores or
-- deletes it. event_act() does the host's action and records who to tell in one
-- transaction, so an action that fails tells nobody, and the people are chosen
-- from the answers as they were. The web app then sends, on the service key.
-- Additive.

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.event_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  event_id uuid,
  author_id uuid,
  request_id uuid not null,
  action text not null,
  scope text not null,
  occurrence_date date,
  from_slot integer,
  note text,
  facts jsonb not null default '{}',
  opened_xid bigint not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  missed boolean not null default false,
  constraint event_notices_id_org_unique unique (id, org_id),
  constraint event_notices_request_unique unique (org_id, author_id, request_id),
  constraint event_notices_action_check check (action in ('change', 'cancel', 'restore', 'delete')),
  constraint event_notices_scope_check check (scope in ('event', 'date', 'series')),
  constraint event_notices_delete_has_no_event check ((action = 'delete') = (event_id is null)),
  constraint event_notices_date_check check (occurrence_date is null or scope = 'date'),
  constraint event_notices_note_check check (note is null or char_length(note) between 1 and 500),
  constraint event_notices_group_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint event_notices_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_notices_author_fkey
    foreign key (author_id, org_id) references public.profiles (id, org_id) on delete set null (author_id)
);

create index event_notices_group_idx on public.event_notices (group_id, org_id);
create index event_notices_event_idx on public.event_notices (event_id, org_id);
create index event_notices_author_idx on public.event_notices (author_id, org_id);

comment on table public.event_notices is
  'One time a host chose to tell people that an event changed, was cancelled, is back on or was deleted, with the host''s note. The note stays as long as the event; what the messages said is cleared once they are sent. No client role reads or writes it: event_notes() gives a note to the people who were told.';
comment on column public.event_notices.scope is
  'event: an event with one date. date: the one date of a repeating event kept under occurrence_date. series: every date.';
comment on column public.event_notices.from_slot is
  'For a whole repeating event: the place in the series of the first date it was about. Dates with a row of their own at the time are in event_notice_dates.';
comment on column public.event_notices.opened_xid is
  'The transaction that made it, so event_notice_close() finishes only what the same call opened.';
comment on column public.event_notices.missed is
  'Whether someone who should have been told was not, as far as was known when the host was answered.';

create table public.event_notice_dates (
  notice_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date not null,
  is_about boolean not null,
  primary key (notice_id, occurrence_date),
  constraint event_notice_dates_notice_fkey
    foreign key (notice_id, org_id) references public.event_notices (id, org_id) on delete cascade,
  constraint event_notice_dates_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade
);

create index event_notice_dates_org_idx on public.event_notice_dates (org_id);
create index event_notice_dates_notice_idx on public.event_notice_dates (notice_id, org_id);
create index event_notice_dates_event_idx on public.event_notice_dates (event_id, org_id);

comment on table public.event_notice_dates is
  'For a notice about a whole repeating event: whether it was about each date that had a row of its own then. No client role reads or writes it.';

create table public.event_notice_readers (
  notice_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid not null,
  is_own boolean not null,
  about uuid[] not null default '{}',
  waiting uuid[] not null default '{}',
  facts jsonb not null default '{}',
  push text not null default 'none',
  email text not null default 'none',
  primary key (notice_id, profile_id),
  constraint event_notice_readers_push_check check (push in ('none', 'unsure', 'reached', 'refused')),
  constraint event_notice_readers_email_check check (email in ('none', 'sent', 'queued', 'failed')),
  constraint event_notice_readers_notice_fkey
    foreign key (notice_id, org_id) references public.event_notices (id, org_id) on delete cascade,
  constraint event_notice_readers_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_notice_readers_org_idx on public.event_notice_readers (org_id);
create index event_notice_readers_notice_idx on public.event_notice_readers (notice_id, org_id);
create index event_notice_readers_profile_idx on public.event_notice_readers (profile_id, org_id);

comment on table public.event_notice_readers is
  'Who one notice is for, and how it reached them. Told means a push reached them or may have, or an email was sent or waits for the daily limit. No client role reads or writes it, so no member, leader or church admin can see who was told.';
comment on column public.event_notice_readers.about is
  'The people of their household without an account it is for. Cleared once it is sent.';

do $$
declare t text;
begin
  foreach t in array array['event_notices', 'event_notice_dates', 'event_notice_readers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('create policy "org isolation" on public.%I as restrictive for all to anon, authenticated
      using (org_id = (select public.app_request_org_id()))
      with check (org_id = (select public.app_request_org_id()))', t);
  end loop;
end $$;

-- A note follows its date when the event moves to another day.
create or replace function public.event_dated_tables() returns text[]
  language sql immutable set search_path = ''
as $$
  select array['rsvps', 'event_answer_counts', 'event_answer_notes', 'event_short_answers', 'event_removals',
    'event_spot_notices', 'event_reminder_passes', 'event_notices', 'event_notice_dates'];
$$;

-- ── Who to tell ─────────────────────────────────────────────────────────────
-- _dates: [{key, starts, ends, place, was_starts, was_ends, was_place}]. A date
-- with no starts no longer shows; its people are told without a date.
create function public.event_notice_pick(_notice_id uuid, _event_id uuid, _dates jsonb)
  returns integer
  language plpgsql volatile set search_path = ''
as $$
declare
  _notice public.event_notices;
  _others integer;
begin
  select n.* into _notice from public.event_notices n where n.id = _notice_id;

  select count(distinct r.user_id) into _others
  from pg_catalog.jsonb_to_recordset(_dates) as d (key date)
  join public.rsvps r
    on r.org_id = _notice.org_id and r.event_id = _event_id and r.occurrence_date = d.key and r.status in ('yes', 'maybe')
  join public.profiles p on p.id = r.user_id and p.org_id = _notice.org_id and p.role <> 'pending'
  join public.group_members gm
    on gm.org_id = _notice.org_id and gm.group_id = _notice.group_id and gm.profile_id = p.id
  where p.id <> _notice.author_id;
  if _others = 0 then
    return 0;
  end if;

  with dates as (
    select d.*
    from pg_catalog.jsonb_to_recordset(_dates) as d (key date, starts timestamptz, ends timestamptz, place text,
      was_starts timestamptz, was_ends timestamptz, was_place text)
  ),
  members as materialized (
    select p.id, p.family_id, p.has_login
    from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = _notice.org_id
    where gm.org_id = _notice.org_id and gm.group_id = _notice.group_id and p.role <> 'pending'
      and p.id <> _notice.author_id
  ),
  said as (
    select m.id, m.family_id, m.has_login, d.*
    from dates d
    join public.rsvps r
      on r.org_id = _notice.org_id and r.event_id = _event_id and r.occurrence_date = d.key and r.status in ('yes', 'maybe')
    join members m on m.id = r.user_id
  ),
  told as (
    select s.id as reader_id, null::uuid as about_id, s.* from said s where s.has_login
    union all
    -- Someone without an account is told through each of their household who has one.
    select h.id, s.id, s.*
    from said s
    join members h on h.family_id = s.family_id and h.has_login
    where not s.has_login
  ),
  people as (
    select t.reader_id, pg_catalog.bool_or(t.about_id is null) as is_own,
           coalesce(pg_catalog.array_agg(distinct t.about_id) filter (where t.about_id is not null), '{}') as about
    from told t
    group by t.reader_id
  ),
  first_date as (
    select distinct on (t.reader_id) t.reader_id, pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'key', t.key, 'starts', t.starts, 'ends', t.ends, 'place', t.place,
      'was_starts', t.was_starts, 'was_ends', t.was_ends, 'was_place', t.was_place)) as facts
    from told t
    order by t.reader_id, t.starts nulls last, t.was_starts, t.key
  )
  insert into public.event_notice_readers (notice_id, org_id, profile_id, is_own, about, facts)
  select _notice_id, _notice.org_id, p.reader_id, p.is_own, p.about, f.facts
  from people p
  join first_date f using (reader_id);
  return _others;
end;
$$;

comment on function public.event_notice_pick(uuid, uuid, jsonb) is
  'Internal: records who one notice is for, from who is Going, Maybe or waiting for the dates given, and answers how many people other than the host that is. In the event''s group and not pending; someone without an account through their household. The church, the group and the host are the notice''s own. Granted to nobody.';

-- The coming dates one cancel, restore or delete is about, that someone may have answered.
create function public.event_notice_state_dates(_event_id uuid, _key date, _state text)
  returns jsonb
  language sql stable set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'key', k.day, 'starts', s.starts_at,
      'ends', case when x.id is not null then x.end_time else s.starts_at + (e.end_time - e.start_time) end,
      'place', nullif(pg_catalog.btrim(case when x.id is not null then x.location else e.location end), ''))), '[]')
  from public.events e
  cross join lateral (
    select _key as day where _key is not null
    union
    select distinct r.occurrence_date from public.rsvps r
    where _key is null and r.org_id = e.org_id and r.event_id = e.id and r.status in ('yes', 'maybe')
  ) k
  cross join lateral public.event_date_state(e.id, k.day) s
  left join public.events x on x.id = s.exception_id and x.org_id = e.org_id
  where e.id = _event_id and s.state = _state and s.starts_at > pg_catalog.now()
    -- A whole event's restore leaves out a date that was cancelled on its own.
    and (_state <> 'event_cancelled' or x.date_cancelled_at is null);
$$;

comment on function public.event_notice_state_dates(uuid, date, text) is
  'Internal: the dates still to come in one state, as event_notice_pick() takes them; all that someone answered when no date is given. Granted to nobody.';

create function public.event_has_date_on(_event_id uuid) returns boolean
  language plpgsql stable set search_path = ''
as $$
declare
  _days integer;
begin
  foreach _days in array array[45, 800, 40000] loop
    if exists (
      select 1 from public.event_coming_dates(_event_id, pg_catalog.now(), pg_catalog.now() + pg_catalog.make_interval(days => _days)) d
      where d.state = 'on') then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

comment on function public.event_has_date_on(uuid) is
  'Internal: whether an event has a date still to come that is not cancelled. Granted to nobody.';

-- The place in a series of its first date after an instant.
create function public.event_slot_after(_first timestamp, _frequency text, _every integer, _after timestamp)
  returns integer
  language sql immutable set search_path = ''
as $$
  select s.slot
  from pg_catalog.generate_series(
    greatest(0, case _frequency
      when 'daily' then _after::date - _first::date
      when 'weekly' then (_after::date - _first::date) / 7
      else ((extract(year from _after) * 12 + extract(month from _after))
            - (extract(year from _first) * 12 + extract(month from _first)))::integer
           / case _frequency when 'yearly' then 12 else 1 end
    end / greatest(coalesce(_every, 1), 1) - 1),
    greatest(0, case _frequency
      when 'daily' then _after::date - _first::date
      when 'weekly' then (_after::date - _first::date) / 7
      else ((extract(year from _after) * 12 + extract(month from _after))
            - (extract(year from _first) * 12 + extract(month from _first)))::integer
           / case _frequency when 'yearly' then 12 else 1 end
    end / greatest(coalesce(_every, 1), 1) + 2)) as s (slot)
  where public.event_day_of_slot(_first::date, _frequency, _every, s.slot) + _first::time > _after
  order by s.slot
  limit 1;
$$;

comment on function public.event_slot_after(timestamp, text, integer, timestamp) is
  'Internal: the place in a series, counted from 0, of its first date after a moment, both in the church''s zone; also past where the series ends.';

-- ── The action ──────────────────────────────────────────────────────────────
create function public.event_notice_open(_action text, _event_id uuid, _occurrence_date date, _note text, _request_id uuid)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
  _text text := nullif(pg_catalog.btrim(_note, E' \t\r\n'), '');
  _target public.events;
  _root public.events;
  _row public.events;
  _zone text;
  _scope text;
  _key date;
  _state text;
  _starts timestamptz;
  _held_on uuid;
  _id uuid;
  _others integer := 0;
  _coming boolean := false;
  _dates jsonb;
begin
  if _me is null or _org is null then
    raise exception 'only a host can tell people about an event' using errcode = '42501';
  end if;
  if _request_id is null or _action is null or _action not in ('change', 'cancel', 'restore', 'delete')
     or pg_catalog.char_length(_text) > 500 then
    raise exception 'the notice is not valid' using errcode = '22023';
  end if;

  -- A second tap waits for the first here, and then finds what it did.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('event_act:' || _me || ':' || _request_id, 0));
  select n.id into _id from public.event_notices n
  where n.org_id = _org and n.author_id = _me and n.request_id = _request_id;
  if found then
    return pg_catalog.jsonb_build_object('notice_id', _id, 'is_new', false);
  end if;

  select e.* into _target from public.events e where e.id = _event_id and e.org_id = _org;
  if not found or not public.can_manage_event(_event_id) or (_action = 'delete' and not public.can_delete_event(_event_id)) then
    raise exception 'only a host can tell people about an event' using errcode = '42501';
  end if;
  -- As in event_cancel(): every answer holds this row for share, so nothing of the event moves until this is done.
  select e.* into _root from public.events e
  where e.id = coalesce(_target.series_id, _target.id) and e.org_id = _org for update;
  if not found or not public.can_manage_event(_root.id) or (_action = 'delete' and not public.can_delete_event(_root.id)) then
    raise exception 'only a host can tell people about an event' using errcode = '42501';
  end if;
  select o.timezone into _zone from public.organizations o where o.id = _org;

  if _target.series_id is not null then
    -- Read again, now that nothing else can change it.
    select e.* into _row from public.events e where e.id = _event_id and e.org_id = _org and e.series_id = _root.id;
    if not found then
      raise exception 'the event has no such date' using errcode = '22023';
    end if;
    _scope := 'date';
    _key := (coalesce(_row.series_occurrence_date, _row.start_time) at time zone _zone)::date;
  elsif _root.recurrence_frequency is null then
    _scope := 'event';
  elsif _occurrence_date is not null then
    _scope := 'date';
    _key := _occurrence_date;
  else
    _scope := 'series';
  end if;

  if _scope = 'date' then
    select s.state, s.starts_at, s.exception_id into _state, _starts, _held_on from public.event_date_state(_root.id, _key) s;
    if _state is null or _state in ('none', 'deleted') then
      raise exception 'the event has no such date' using errcode = '22023';
    end if;
    if _row.id is null and _held_on is not null then
      select e.* into _row from public.events e where e.id = _held_on and e.org_id = _org;
    end if;
    -- A co-host's write of a cancelled date matches no row and would not say why.
    if _action = 'change' and _state <> 'on' then
      perform public.event_refuse_edit(_starts > pg_catalog.now());
    end if;
  elsif _action = 'change' and _root.event_cancelled_at is not null then
    perform public.event_refuse_edit(exists (select 1 from public.event_next_date(_root.id, pg_catalog.now())));
  end if;

  insert into public.event_notices (org_id, group_id, event_id, author_id, request_id, action, scope, occurrence_date, note, opened_xid)
  values (_org, _root.group_id, case when _action <> 'delete' then _root.id end, _me, _request_id, _action, _scope, _key, _text,
    pg_catalog.pg_current_xact_id()::text::bigint)
  returning id into _id;

  if _action <> 'change' then
    -- Chosen now, as a delete erases the answers. The restore of one date chooses after it: a cancelled date
    -- keeps the answers it had, and those for every date come in only once it is on again.
    _dates := public.event_notice_state_dates(_root.id,
      case _scope when 'event' then (_root.start_time at time zone _zone)::date else _key end,
      case when _action <> 'restore' then 'on' when _scope = 'date' then 'date_cancelled' else 'event_cancelled' end);
    if _action <> 'restore' or _scope <> 'date' then
      _others := public.event_notice_pick(_id, _root.id, _dates);
    end if;
    _coming := case when _scope = 'series' then public.event_has_date_on(_root.id) else _dates <> '[]' end;
  end if;

  update public.event_notices n
     set facts = pg_catalog.jsonb_build_object(
       'title', case when _scope = 'date' then coalesce(_row.title, _root.title) else _root.title end,
       'others', _others, 'coming', _coming,
       'root_id', _root.id, 'row_id', _row.id,
       'start', case when _row.id is not null then _row.start_time when _scope = 'date' then _starts else _root.start_time end,
       'end', case when _row.id is not null then _row.end_time
                   when _scope = 'date' then _starts + (_root.end_time - _root.start_time) else _root.end_time end,
       'place', nullif(pg_catalog.btrim(case when _row.id is not null then _row.location else _root.location end), ''),
       'every', _root.recurrence_interval, 'frequency', _root.recurrence_frequency,
       'end_mode', _root.recurrence_end_mode, 'count', _root.recurrence_count, 'until', _root.recurrence_until,
       'dates', case when _scope = 'series' and _action <> 'change' then (
         select coalesce(pg_catalog.jsonb_agg((coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::date), '[]')
         from public.events d
         where d.org_id = _org and d.series_id = _root.id and d.start_time > pg_catalog.now()
           and not d.is_cancelled) end,
       'away', case when _scope = 'series' and _action = 'change' then (
         select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', d.id, 'slot', d.series_slot)), '[]')
         from public.events d
         where d.org_id = _org and d.series_id = _root.id and d.series_slot is not null) end)
   where n.id = _id;

  return pg_catalog.jsonb_build_object('notice_id', _id, 'is_new', true, 'org_id', _org, 'root_id', _root.id,
    'group_id', _root.group_id, 'calendar_id', _root.calendar_id, 'title', _root.title, 'scope', _scope, 'key', _key,
    'row_id', _row.id, 'starts', _starts, 'length', extract(epoch from _root.end_time - _root.start_time));
end;
$$;

comment on function public.event_notice_open(text, uuid, date, text, uuid) is
  'First step of event_act(): checks that the caller may do this action, locks the event, and records the action, the note, what the event was and, except for a change, whom to tell. A request seen before is answered with its notice and changes nothing. Alone it tells nobody. SECURITY DEFINER because it reads other people''s answers and no client reads or writes these tables; the church and the group are the events row''s own, checked against the caller''s.';

create function public.event_notice_close(_notice_id uuid, _tells boolean default true)
  returns text
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _notice public.event_notices;
  _root public.events;
  _was jsonb;
  _zone text;
  _now timestamptz := pg_catalog.now();
  _first timestamp;
  _was_first timestamp;
  _was_length interval;
  _row public.events;
  _title text;
  _start timestamptz;
  _end timestamptz;
  _place text;
  _moved boolean := false;
  _dates jsonb := '[]';
  _others integer;
  _told integer;
begin
  select n.* into _notice from public.event_notices n
  where n.id = _notice_id and n.org_id = public.app_current_org_id() and n.author_id = auth.uid()
    and n.opened_xid = pg_catalog.pg_current_xact_id()::text::bigint
    and n.sent_at is null;
  if not found then
    raise exception 'the notice was not opened here' using errcode = '42501';
  end if;
  if not _tells then
    delete from public.event_notice_readers r where r.org_id = _notice.org_id and r.notice_id = _notice_id;
    update public.event_notices n set note = null, facts = '{}', sent_at = _now where n.id = _notice_id;
    return 'nobody';
  end if;
  _was := _notice.facts;
  _title := _was ->> 'title';
  _others := (_was ->> 'others')::integer;
  select o.timezone into _zone from public.organizations o where o.id = _notice.org_id;
  -- Gone after a delete of the whole event.
  select e.* into _root from public.events e where e.id = (_was ->> 'root_id')::uuid and e.org_id = _notice.org_id;

  if _notice.action = 'change' then
    if _notice.scope = 'date' then
      select x.* into _row
      from public.event_date_state(_root.id, _notice.occurrence_date) s
      join public.events x on x.id = s.exception_id and x.org_id = _notice.org_id;
    else
      _row := _root;
    end if;
    _title := _row.title;
    _start := _row.start_time;
    _end := _row.end_time;
    _place := nullif(pg_catalog.btrim(_row.location), '');
    _moved := (_start at time zone _zone)::date <> ((_was ->> 'start')::timestamptz at time zone _zone)::date;

    if (_start, _end, _place) is not distinct from
       ((_was ->> 'start')::timestamptz, (_was ->> 'end')::timestamptz, _was ->> 'place') then
      _dates := '[]';
    elsif _notice.scope <> 'series' then
      if _start > _now then
        _dates := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'key', coalesce(_notice.occurrence_date, (_start at time zone _zone)::date),
          'starts', _start, 'ends', _end, 'place', _place,
          'was_starts', _was -> 'start', 'was_ends', _was -> 'end', 'was_place', _was -> 'place'));
      end if;
    else
      _first := _start at time zone _zone;
      _was_first := (_was ->> 'start')::timestamptz at time zone _zone;
      _was_length := (_was ->> 'end')::timestamptz - (_was ->> 'start')::timestamptz;
      with answered as (
        select distinct r.occurrence_date as key
        from public.rsvps r
        where r.org_id = _notice.org_id and r.event_id = _root.id and r.status in ('yes', 'maybe')
      ),
      own as (
        select (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::date as key
        from public.events d where d.org_id = _notice.org_id and d.series_id = _root.id
      ),
      placed as (
        select a.key, public.event_slot_of_day(_first::date, _root.recurrence_frequency, _root.recurrence_interval, a.key) as slot,
               public.event_falls_on(_root.id, a.key) as shows
        from answered a
        where a.key not in (select o.key from own o)
        union all
        -- What was answered on an added date that the date that stayed takes the place of now.
        select d.series_added_date, (w.away ->> 'slot')::integer, false
        from pg_catalog.jsonb_array_elements(_was -> 'away') as w (away)
        join public.events d on d.id = (w.away ->> 'id')::uuid and d.org_id = _notice.org_id
        join answered a on a.key = d.series_added_date
        where d.series_slot is null
      ),
      timed as (
        select p.key, p.shows, p.slot, (p.key + _first::time) at time zone _zone as starts,
               (public.event_day_of_slot(_was_first::date, _was ->> 'frequency', (_was ->> 'every')::integer, p.slot)
                 + _was_first::time) at time zone _zone as was_starts
        from placed p
        where p.slot is not null
      )
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'key', t.key,
          'starts', case when t.shows then t.starts end,
          'ends', case when t.shows then t.starts + (_end - _start) end,
          'place', _place,
          'was_starts', t.was_starts, 'was_ends', t.was_starts + _was_length, 'was_place', _was -> 'place')), '[]')
        into _dates
      from timed t
      where case when t.shows then t.starts > _now
                 -- Only a date that showed before, and was still to come.
                 else t.was_starts > _now
                   and (_was ->> 'end_mode' is distinct from 'count' or t.slot < coalesce((_was ->> 'count')::integer, 1))
                   and (_was ->> 'end_mode' is distinct from 'until' or _was ->> 'until' is null
                        or t.was_starts <= (_was ->> 'until')::timestamptz) end;
    end if;
    _others := public.event_notice_pick(_notice_id, _root.id, _dates);
  elsif _notice.action = 'restore' and _notice.scope = 'date' and (_was ->> 'coming')::boolean then
    _others := public.event_notice_pick(_notice_id, _root.id,
      public.event_notice_state_dates(_root.id, _notice.occurrence_date, 'on'));
  end if;

  select count(*) into _told from public.event_notice_readers r where r.org_id = _notice.org_id and r.notice_id = _notice_id;
  if _told = 0 then
    -- Kept a day without its words, so a repeat of the request does not act again.
    update public.event_notices n set note = null, facts = '{}', sent_at = _now where n.id = _notice_id;
    return case when _others > 0 then 'ask'
                when _notice.action = 'delete' and not (_was ->> 'coming')::boolean then 'none'
                else 'nobody' end;
  end if;

  if _notice.action <> 'delete' then
    update public.event_notice_readers r
       set facts = r.facts || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'event_id', case when d.shows and x.id is not null then x.id else _root.id end,
             'occurrence', case when d.shows and x.id is null and _root.recurrence_frequency is not null then r.facts -> 'starts' end,
             'asks', _notice.action <> 'cancel' and d.shows and coalesce(f.rsvps_on, false))),
           waiting = case when _notice.action <> 'cancel' and d.shows and f.rsvps_on then array(
             select w.user_id from public.rsvps w
             where w.org_id = _notice.org_id and w.event_id = _root.id and w.occurrence_date = d.key
               and w.status = 'yes' and w.waiting_order is not null
               and (w.user_id = any (r.about) or (r.is_own and w.user_id = r.profile_id))) else '{}' end
      from public.event_notice_readers me
      cross join lateral (select (me.facts ->> 'key')::date as key, me.facts ? 'starts' as shows) d
      left join lateral public.event_date_facts(_root.id, d.key) f on true
      left join lateral public.event_date_state(_root.id, d.key) s on true
      -- A date held only by its cancel opens as a date of its event.
      left join public.events x on x.id = s.exception_id and x.org_id = _notice.org_id and not x.cancel_placeholder
     where r.org_id = _notice.org_id and r.notice_id = _notice_id
       and me.org_id = _notice.org_id and me.notice_id = _notice_id and me.profile_id = r.profile_id;
  end if;

  if _notice.scope = 'series' and _notice.action <> 'delete' then
    insert into public.event_notice_dates (notice_id, org_id, event_id, occurrence_date, is_about)
    select distinct _notice_id, _notice.org_id, _root.id, k.key, coalesce(_was -> 'dates' ? k.key::text, false)
    from public.events d
    cross join lateral (select (coalesce(d.series_occurrence_date, d.start_time) at time zone _zone)::date as key) k
    where d.org_id = _notice.org_id and d.series_id = _root.id;
  end if;

  update public.event_notices n
     set facts = pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('title', _title, 'moved', _moved,
           'place', _place, 'was_place', case when _notice.action = 'change' then _was -> 'place' end)),
         from_slot = case when _notice.scope = 'series' and _notice.action <> 'delete' then
           public.event_slot_after(_root.start_time at time zone _zone, _root.recurrence_frequency, _root.recurrence_interval, _now at time zone _zone) end
   where n.id = _notice_id;
  return 'ask';
end;
$$;

comment on function public.event_notice_close(uuid, boolean) is
  'Last step of event_act(): after a change, works out what changed for each date and whom to tell, and after the restore of one date whom to tell; then records what each reader''s message says. Answers ask (there is someone to tell), nobody, or none (a delete of what has started or is already cancelled). Without _tells it records nobody and drops the note. Works only on a notice the caller opened in the same transaction. SECURITY DEFINER because it reads other people''s answers and no client reads or writes these tables; the church is the notice''s own, checked against the caller''s.';

create function public.event_act(
  _action text, _event_id uuid, _occurrence_date date default null, _change jsonb default null, _note text default null, _request_id uuid default null,
  _tells boolean default true)
  returns table (notice_id uuid, is_new boolean, asks text)
  language plpgsql volatile set search_path = ''
as $$
#variable_conflict use_column
declare
  _of jsonb := public.event_notice_open(_action, _event_id, _occurrence_date, _note, _request_id);
  _id uuid := (_of ->> 'notice_id')::uuid;
  _root uuid := (_of ->> 'root_id')::uuid;
  _org uuid := (_of ->> 'org_id')::uuid;
  _row uuid := (_of ->> 'row_id')::uuid;
  _one_date boolean := _of ->> 'scope' = 'date';
  _starts timestamptz := (_of ->> 'starts')::timestamptz;
  _allowed text[] := array['title', 'description', 'location', 'start_time', 'end_time', 'is_rsvp_enabled'];
  _columns text;
  _done integer := 1;
begin
  if not (_of ->> 'is_new')::boolean then
    return query select _id, false, null::text;
    return;
  end if;

  if _action = 'cancel' then
    perform public.event_cancel(_root, (_of ->> 'key')::date);
  elsif _action = 'restore' then
    perform public.event_restore(_root, (_of ->> 'key')::date);
  elsif _action = 'delete' and not _one_date then
    delete from public.events e where e.id = _root and e.org_id = _org;
    get diagnostics _done = row_count;
  elsif _action = 'delete' and _row is not null then
    -- Deleting the row would bring the date back.
    update public.events e set is_cancelled = true where e.id = _row and e.org_id = _org;
    get diagnostics _done = row_count;
  elsif _action = 'delete' then
    insert into public.events (org_id, group_id, calendar_id, created_by, series_id, series_occurrence_date, title, start_time, end_time, is_cancelled)
    values (_org, (_of ->> 'group_id')::uuid, (_of ->> 'calendar_id')::uuid, auth.uid(), _root, _starts, _of ->> 'title',
      _starts, _starts + pg_catalog.make_interval(secs => (_of ->> 'length')::double precision), true);
    get diagnostics _done = row_count;
  else
    if not _one_date then
      _allowed := _allowed || array['show_attendee_list', 'chat_enabled', 'meeting_url', 'meeting_id', 'meeting_passcode',
        'meeting_show_on_dashboard', 'meeting_lead_minutes', 'calendar_meeting_details', 'calendar_event_notes',
        'calendar_event_location', 'reminder_days_before', 'ask_head_counts', 'allow_others', 'others_limit',
        'ask_childcare', 'ask_food_needs', 'spot_limit', 'reply_by'];
    end if;
    if pg_catalog.jsonb_typeof(_change) is distinct from 'object' then
      raise exception 'the change is not valid' using errcode = '22023';
    end if;
    select pg_catalog.string_agg(pg_catalog.format('%I', k), ', ') into _columns
    from pg_catalog.jsonb_object_keys(_change) k where k = any (_allowed);
    if _columns is null or exists (select 1 from pg_catalog.jsonb_object_keys(_change) k where k <> all (_allowed)) then
      raise exception 'the change is not valid' using errcode = '22023';
    end if;
    if _one_date and _row is null then
      insert into public.events (org_id, group_id, calendar_id, created_by, series_id, series_occurrence_date,
        title, description, location, start_time, end_time, is_rsvp_enabled)
      select _org, (_of ->> 'group_id')::uuid, (_of ->> 'calendar_id')::uuid, auth.uid(), _root, _starts,
        c.title, c.description, c.location, c.start_time, c.end_time, coalesce(c.is_rsvp_enabled, true)
      from public.events r
      -- What the change leaves out is as the event has it now.
      cross join lateral pg_catalog.jsonb_populate_record(null::public.events, pg_catalog.jsonb_build_object(
        'title', r.title, 'description', r.description, 'location', r.location, 'start_time', _starts,
        'end_time', _starts + (r.end_time - r.start_time), 'is_rsvp_enabled', r.is_rsvp_enabled) || _change) c
      where r.id = _root and r.org_id = _org;
    else
      -- Only the columns sent; the others keep what they are.
      execute pg_catalog.format(
        'update public.events set (%1$s) = (select %1$s from pg_catalog.jsonb_populate_record(null::public.events, $1)) where id = $2 and org_id = $3',
        _columns) using _change, coalesce(_row, _root), _org;
    end if;
    get diagnostics _done = row_count;
  end if;
  if _done <> 1 then
    raise exception 'the event was not saved' using errcode = 'P0002';
  end if;

  return query select _id, true, public.event_notice_close(_id, _tells);
end;
$$;

comment on function public.event_act(text, uuid, date, jsonb, text, uuid, boolean) is
  'Changes, cancels, restores or deletes an event, or one date of it, and records whom to tell, all or nothing. The writes run as the caller, under the same policies and triggers as any other save, so it opens nothing they could not do. A change takes a fixed list of columns; the church, the group and the series are the event''s own. The web app calls it as the signed-in host and then sends. With _tells false it tells nobody: how both apps save one date quietly, since a date that has a row already is changed and never added twice.';

create function public.event_tell_check(
  _action text, _event_id uuid, _occurrence_date date default null, _change jsonb default null)
  returns text
  language plpgsql volatile set search_path = ''
as $$
declare
  _asks text;
begin
  begin
    select a.asks into _asks
    from public.event_act(_action, _event_id, _occurrence_date, _change, null, pg_catalog.gen_random_uuid()) a;
    raise exception 'undone' using errcode = 'TC000';
  exception when sqlstate 'TC000' then
    null;
  end;
  return _asks;
end;
$$;

comment on function public.event_tell_check(text, uuid, date, jsonb) is
  'Whether to offer the host to tell people: does what event_act() would do and undoes all of it, so the question and the send never go by different rules. ask, nobody, or none. Looks at answers alone, never at who can be reached.';

-- ── What a person reads ─────────────────────────────────────────────────────
create function public.event_notes(_event_id uuid, _occurrence_date date default null, _whole boolean default false)
  returns table (id uuid, note text, told_at timestamptz, first_name text, last_name text, preferred_name text, suffix text)
  language sql stable security definer set search_path = ''
as $$
  with event as (
    select e.id, e.org_id, e.group_id, e.recurrence_frequency, e.recurrence_interval,
           (e.start_time at time zone o.timezone)::date as first_day, o.timezone
    from public.events e
    join public.organizations o on o.id = e.org_id
    where e.id = _event_id and e.series_id is null and e.org_id = public.app_current_org_id()
      and public.is_group_member(e.group_id)
  ),
  slot as (
    select coalesce(
      (select max(d.series_slot) from public.events d
       where d.org_id = event.org_id and d.series_id = event.id and d.series_home_date is not null
         and (d.series_occurrence_date at time zone event.timezone)::date = _occurrence_date),
      public.event_slot_of_day(event.first_day, event.recurrence_frequency, event.recurrence_interval, _occurrence_date)) as slot
    from event
  )
  select n.id, n.note, coalesce(n.sent_at, n.created_at), p.first_name, p.last_name, p.preferred_name, p.suffix
  from event
  cross join slot
  join public.event_notices n on n.org_id = event.org_id and n.event_id = event.id and n.note is not null
  join public.event_notice_readers r
    on r.org_id = n.org_id and r.notice_id = n.id and r.profile_id = auth.uid()
   and (r.push in ('reached', 'unsure') or r.email in ('sent', 'queued'))
  left join public.event_notice_dates d
    on d.org_id = n.org_id and d.notice_id = n.id and d.occurrence_date = _occurrence_date
  left join public.profiles p on p.id = n.author_id and p.org_id = n.org_id
  where case n.scope
    when 'event' then true
    when 'date' then n.occurrence_date = _occurrence_date
    else _whole or coalesce(d.is_about, slot.slot >= n.from_slot, false)
  end
  order by n.created_at desc, n.id;
$$;

comment on function public.event_notes(uuid, date, boolean) is
  'The hosts'' notes the caller was told of, newest first, for one date of an event, or with _whole those about the whole event. Nobody else gets them: not the host who wrote one, not a leader or church admin, and not a person who left the group or is pending. SECURITY DEFINER because no client reads the tables; the caller is auth.uid(), and the church and the group are the events row''s own, checked against the caller''s.';

create function public.my_event_notes()
  returns table (group_id uuid, event_title text, action text, occurrence_date date, note text, told_at timestamptz)
  language sql stable security definer set search_path = ''
as $$
  select n.group_id, e.title, n.action,
    -- A date that stayed when its event moved has a stand-in key.
    coalesce((select max(d.series_home_date) from public.events d
              where d.org_id = n.org_id and d.series_id = n.event_id and d.series_home_date is not null
                and (d.series_occurrence_date at time zone o.timezone)::date = n.occurrence_date),
             n.occurrence_date),
    n.note, n.created_at
  from public.event_notices n
  join public.events e on e.id = n.event_id and e.org_id = n.org_id
  join public.organizations o on o.id = n.org_id
  where n.author_id = auth.uid() and n.org_id = public.app_current_org_id()
    and n.note is not null and public.is_group_member(n.group_id)
  order by n.created_at, n.id;
$$;

comment on function public.my_event_notes() is
  'The notes the caller wrote for events of the groups they are in now, for Download my data. SECURITY DEFINER because no client reads the table; the caller is auth.uid() and the church is theirs.';

-- ── The send ────────────────────────────────────────────────────────────────
create function public.event_notice_outbox(_org_id uuid, _notice_id uuid)
  returns jsonb
  language sql stable set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'action', n.action, 'scope', n.scope, 'group_id', n.group_id, 'note', n.note, 'facts', n.facts, 'timezone', o.timezone,
    'author', (select pg_catalog.jsonb_build_object('first_name', a.first_name, 'last_name', a.last_name,
                        'preferred_name', a.preferred_name, 'suffix', a.suffix)
               from public.profiles a where a.id = n.author_id and a.org_id = _org_id),
    'readers', (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'profile_id', r.profile_id, 'email', p.email, 'first_name', p.first_name, 'preferred_name', p.preferred_name,
        'push_on', coalesce(h.push_changes, true), 'email_on', coalesce(h.email_changes, true),
        'is_own', r.is_own, 'is_waiting', r.profile_id = any (r.waiting), 'facts', r.facts,
        'about', (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'name', coalesce(nullif(pg_catalog.btrim(s.preferred_name), ''), nullif(pg_catalog.btrim(s.first_name), '')),
              'is_waiting', s.id = any (r.waiting)) order by s.first_name, s.id), '[]')
          from public.profiles s where s.id = any (r.about) and s.org_id = _org_id)
        ) order by r.profile_id), '[]')
      from public.event_notice_readers r
      join public.profiles p on p.id = r.profile_id and p.org_id = _org_id
      left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
      where r.org_id = _org_id and r.notice_id = n.id))
  from public.event_notices n
  join public.organizations o on o.id = n.org_id
  where n.org_id = _org_id and n.id = _notice_id and n.sent_at is null;
$$;

comment on function public.event_notice_outbox(uuid, uuid) is
  'What the send of one notice needs: its words and each reader with their address and switches. Null once it is sent. Tenant anchor: _org_id, the signed-in host''s own, on every row it reads. For the service key only.';

create function public.event_notice_mark(_org_id uuid, _notice_id uuid, _profile_ids uuid[], _push text default null, _email text default null)
  returns integer
  language sql volatile set search_path = ''
as $$
  with marked as (
    update public.event_notice_readers r
       set push = coalesce(_push, r.push), email = coalesce(_email, r.email)
     where r.org_id = _org_id and r.notice_id = _notice_id and r.profile_id = any (_profile_ids)
    returning 1
  )
  select count(*)::integer from marked;
$$;

comment on function public.event_notice_mark(uuid, uuid, uuid[], text, text) is
  'Records how a notice reached some of its readers. Tenant anchor: _org_id. For the service key only.';

create function public.event_notice_finish(_org_id uuid, _notice_id uuid, _missed boolean)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _keeps boolean;
begin
  update public.event_notices n
     set sent_at = pg_catalog.now(), missed = _missed, facts = '{}',
         note = case when n.event_id is not null then n.note end
   where n.org_id = _org_id and n.id = _notice_id and n.sent_at is null
  returning n.note is not null into _keeps;
  if _keeps then
    update public.event_notice_readers r set about = '{}', waiting = '{}', facts = '{}'
    where r.org_id = _org_id and r.notice_id = _notice_id;
  elsif _keeps is not null then
    delete from public.event_notice_readers r where r.org_id = _org_id and r.notice_id = _notice_id;
  end if;
end;
$$;

comment on function public.event_notice_finish(uuid, uuid, boolean) is
  'After a send: keeps whether someone was missed for a repeat of the request, clears what the messages said and whom they named, and keeps readers only where there is a note on an event page to show them. Tenant anchor: _org_id. For the service key only.';

create function public.event_notice_result(_request_id uuid)
  returns table (is_sent boolean, missed boolean)
  language sql stable security definer set search_path = ''
as $$
  select n.sent_at is not null, n.missed
  from public.event_notices n
  where n.org_id = public.app_current_org_id() and n.author_id = auth.uid() and n.request_id = _request_id;
$$;

comment on function public.event_notice_result(uuid) is
  'For a host whose request was repeated: whether the first one has finished sending, and whether someone was missed. Nothing of who or why. SECURITY DEFINER because no client reads the table; the row is the caller''s own.';

create function public.event_notices_prune(_org_id uuid, _before timestamptz, _limit integer)
  returns integer
  language sql volatile set search_path = ''
as $$
  -- A send that was cut off keeps its note, but not what its messages said.
  with cut_off as (
    update public.event_notice_readers r set about = '{}', waiting = '{}', facts = '{}'
    from public.event_notices n
    where n.org_id = _org_id and n.created_at < _before and n.sent_at is null and n.note is not null and n.event_id is not null
      and r.org_id = _org_id and r.notice_id = n.id and r.facts <> '{}'
  ),
  doomed as (
    select n.id from public.event_notices n
    where n.org_id = _org_id and n.created_at < _before and (n.note is null or n.event_id is null)
    order by n.created_at
    limit _limit
  ),
  gone as (
    delete from public.event_notices n using doomed d
    where n.org_id = _org_id and n.id = d.id
    returning 1
  )
  select count(*)::integer from gone;
$$;

comment on function public.event_notices_prune(uuid, timestamptz, integer) is
  'For clean-up-expired-data: deletes notices that hold no note for an event page, kept only so a repeated request does not act twice. Tenant anchor: _org_id. For the service key only.';

-- ── A deleted date takes its notes with it ──────────────────────────────────
create function public.events_delete_date_notes() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.event_notices n
  using public.organizations o
  where o.id = new.org_id and n.org_id = new.org_id and n.event_id = new.series_id and n.scope = 'date'
    and n.occurrence_date = (coalesce(new.series_occurrence_date, new.start_time) at time zone o.timezone)::date;
  return null;
end;
$$;

comment on function public.events_delete_date_notes() is
  'Trigger on events, after one date is deleted by any app version: deletes the hosts'' notes about that date. SECURITY DEFINER because no client writes event_notices; the event and org_id are the row''s own.';

create trigger events_delete_date_notes_on_insert
  after insert on public.events
  for each row when (new.series_id is not null and new.is_cancelled and new.date_cancelled_at is null)
  execute function public.events_delete_date_notes();
create trigger events_delete_date_notes_on_update
  after update on public.events
  for each row when (
    new.series_id is not null and new.is_cancelled and new.date_cancelled_at is null
    and (not old.is_cancelled or old.date_cancelled_at is not null))
  execute function public.events_delete_date_notes();

do $$
declare f text;
begin
  foreach f in array array[
    'event_notice_pick(uuid, uuid, jsonb)', 'event_notice_state_dates(uuid, date, text)', 'event_has_date_on(uuid)',
    'event_slot_after(timestamp, text, integer, timestamp)', 'events_delete_date_notes()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
  foreach f in array array[
    'event_notice_open(text, uuid, date, text, uuid)', 'event_notice_close(uuid, boolean)',
    'event_act(text, uuid, date, jsonb, text, uuid, boolean)', 'event_tell_check(text, uuid, date, jsonb)',
    'event_notes(uuid, date, boolean)', 'my_event_notes()', 'event_notice_result(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, service_role', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array[
    'event_notice_outbox(uuid, uuid)', 'event_notice_mark(uuid, uuid, uuid[], text, text)',
    'event_notice_finish(uuid, uuid, boolean)', 'event_notices_prune(uuid, timestamptz, integer)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
