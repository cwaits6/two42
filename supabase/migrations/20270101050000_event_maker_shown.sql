-- ── Whether the person who made an event shows as a host ────────────────────
alter table public.events add column show_maker_as_host boolean not null default true;

comment on column public.events.show_maker_as_host is
  'Whether "Hosted by" names the person who made the event. Read from the event''s own row, never from the row of one date. Only the person who made the event changes it. It changes what the screens show and nothing about who can manage the event.';

create function public.events_maker_shown_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  -- The choice is the maker's own, so it never passes to another person.
  if tg_op = 'UPDATE' and new.created_by is distinct from old.created_by then
    new.show_maker_as_host := true;
    return new;
  end if;

  if current_user <> 'authenticated' then
    return new;
  end if;

  if new.series_id is not null
    or new.created_by is distinct from (select auth.uid())
    or (select auth.uid()) is null then
    raise exception 'only the person who made the event can choose whether they show as a host'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

comment on function public.events_maker_shown_guard() is
  'Trigger on events: only the person who made an event sets whether they show as a host, and only on the event''s own row, never on the row of one date. When the maker changes, the setting goes back to on. Runs as the caller.';

revoke execute on function public.events_maker_shown_guard() from public, anon;

create trigger events_maker_shown_guard_insert
  before insert on public.events
  for each row
  when (not new.show_maker_as_host)
  execute function public.events_maker_shown_guard();

create trigger events_maker_shown_guard_update
  before update on public.events
  for each row
  when (old.show_maker_as_host is distinct from new.show_maker_as_host
    or old.created_by is distinct from new.created_by)
  execute function public.events_maker_shown_guard();

-- ── Saving the setting with a change that tells people ──────────────────────
-- The same function as before, with the setting among the columns a change to
-- the whole event may carry. A change to one date still refuses it.
create or replace function public.event_act(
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
        'ask_childcare', 'ask_food_needs', 'spot_limit', 'reply_by', 'show_maker_as_host'];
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
