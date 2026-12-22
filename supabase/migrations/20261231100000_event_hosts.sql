-- An event has hosts: the person who made it and any co-hosts. A co-host edits
-- one event and uses its host tools without the calendar permission, but can't
-- delete it or change who else hosts it.
--
-- Everything is decided on the event's root row: the event itself, or the
-- series a one-date row belongs to. A one-date row's created_by is whoever
-- edited that date, so it never makes anyone a host.

-- ── Co-hosts ────────────────────────────────────────────────────────────────

create table public.event_hosts (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  group_id uuid not null,
  profile_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id),
  constraint event_hosts_event_fkey
    foreign key (event_id, org_id, group_id)
    references public.events (id, org_id, group_id) on delete cascade,
  constraint event_hosts_member_fkey
    foreign key (group_id, profile_id, org_id)
    references public.group_members (group_id, profile_id, org_id) on delete cascade,
  constraint event_hosts_profile_fkey
    foreign key (profile_id, org_id)
    references public.profiles (id, org_id) on delete cascade
);

comment on table public.event_hosts is
  'The co-hosts of an event, on its root row, so they co-host every date of a repeating event. The person who made it is events.created_by and has no row here. Leaving the group removes the row. Decide access only through can_manage_event() and can_delete_event().';

create index event_hosts_profile_idx on public.event_hosts (profile_id, org_id);
create index event_hosts_member_idx on public.event_hosts (group_id, profile_id, org_id);

alter table public.event_hosts enable row level security;

revoke all on public.event_hosts from anon;
revoke update, truncate on public.event_hosts from authenticated;

-- ── Who can change an event ─────────────────────────────────────────────────

create function public.can_delete_event(_event_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.events root on root.id = coalesce(e.series_id, e.id) and root.org_id = e.org_id
    where e.id = _event_id
      and e.org_id = public.app_current_org_id()
      and (
        public.has_group_permission(root.group_id, 'calendar')
        or (root.created_by = auth.uid() and public.is_group_member(root.group_id))
      )
  );
$$;

comment on function public.can_delete_event(uuid) is
  'True when the caller (auth.uid()) can delete the event or one of its dates, and add or remove its co-hosts: Manage calendar in its group, or the person who made it while they are in the group. Caller and org resolved from auth.uid() only.';

create function public.can_manage_event(_event_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select public.can_delete_event(_event_id)
    or exists (
      select 1
      from public.events e
      join public.event_hosts h on h.event_id = coalesce(e.series_id, e.id) and h.org_id = e.org_id
      where e.id = _event_id
        and e.org_id = public.app_current_org_id()
        and h.profile_id = auth.uid()
        and public.is_group_member(h.group_id)
    );
$$;

comment on function public.can_manage_event(uuid) is
  'True when the caller (auth.uid()) can edit the event and use its host tools: everyone can_delete_event() allows, and its co-hosts. Every host tool asks this. Caller and org resolved from auth.uid() only.';

-- An events policy can't read events itself: that recurses.
create function public.event_is_root(_event_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.events
    where id = _event_id and org_id = public.app_current_org_id() and series_id is null
  );
$$;

comment on function public.event_is_root(uuid) is
  'True when the event is in the caller''s church and is not one date of a repeating event. Org resolved from auth.uid() only.';

revoke execute on function public.event_is_root(uuid) from public, anon;
revoke execute on function public.can_delete_event(uuid) from public, anon;
revoke execute on function public.can_manage_event(uuid) from public, anon;
grant execute on function public.event_is_root(uuid) to authenticated;
grant execute on function public.can_delete_event(uuid) to authenticated;
grant execute on function public.can_manage_event(uuid) to authenticated;

create policy "org isolation" on public.event_hosts
  as restrictive for all to authenticated, anon
  using (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Group members can view event hosts" on public.event_hosts
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and public.is_group_member(group_id));

create policy "Event owners can add co-hosts" on public.event_hosts
  for insert to authenticated
  with check (
    org_id = (select public.app_request_org_id())
    and public.can_delete_event(event_id)
    and exists (
      select 1 from public.events e
      where e.id = event_hosts.event_id
        and e.org_id = event_hosts.org_id
        and e.series_id is null
        and e.created_by is distinct from event_hosts.profile_id
    )
  );

create policy "Event owners can remove co-hosts" on public.event_hosts
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_delete_event(event_id));

-- ── Events ──────────────────────────────────────────────────────────────────

drop policy "Calendar managers can insert events" on public.events;
drop policy "Calendar managers can update events" on public.events;
drop policy "Calendar managers can delete events" on public.events;

-- The series named by a host's one-date row must itself be a root. Without
-- that, a co-host could hang rows off a date they edited.
create policy "Calendar managers and hosts can insert events" on public.events
  for insert to authenticated
  with check (
    org_id = (select public.app_request_org_id())
    and (
      public.has_group_permission(group_id, 'calendar')
      or (
        series_id is not null
        and series_occurrence_date is not null
        and recurrence_frequency is null
        and public.event_is_root(series_id)
        and public.can_manage_event(series_id)
        and (not is_cancelled or public.can_delete_event(series_id))
      )
    )
  );

-- Cancelling a one-date row deletes that date, so restoring one takes the same check.
create policy "Calendar managers and hosts can update events" on public.events
  for update to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and (
      public.has_group_permission(group_id, 'calendar')
      or (public.can_manage_event(id) and (not is_cancelled or public.can_delete_event(id)))
    )
  )
  with check (
    org_id = (select public.app_request_org_id())
    and (
      public.has_group_permission(group_id, 'calendar')
      or (public.can_manage_event(id) and (not is_cancelled or public.can_delete_event(id)))
    )
  );

create policy "Calendar managers and makers can delete events" on public.events
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_delete_event(id));

-- A policy can't compare a row with what it was, so without this a co-host
-- could name themselves the maker and then delete the event. Runs as the
-- caller: current_user is 'authenticated' for a signed-in client and the
-- owner inside delete_person() and foreign-key actions. Both groups are
-- checked because can_manage_event() still reads the old row during the write.
create function public.events_identity_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  if (new.created_by is distinct from old.created_by
      or new.group_id is distinct from old.group_id
      or new.org_id is distinct from old.org_id
      or new.series_id is distinct from old.series_id
      or new.series_occurrence_date is distinct from old.series_occurrence_date)
    and not (public.has_group_permission(old.group_id, 'calendar')
      and public.has_group_permission(new.group_id, 'calendar')) then
    raise exception 'only someone with the calendar permission can change whose event this is'
      using errcode = '42501';
  end if;

  if (new.recurrence_frequency is distinct from old.recurrence_frequency
      or new.recurrence_interval is distinct from old.recurrence_interval
      or new.recurrence_end_mode is distinct from old.recurrence_end_mode
      or new.recurrence_count is distinct from old.recurrence_count
      or new.recurrence_until is distinct from old.recurrence_until)
    and not public.can_delete_event(old.id) then
    raise exception 'a co-host cannot change how an event repeats' using errcode = '42501';
  end if;

  return new;
end;
$$;

comment on function public.events_identity_guard() is
  'Trigger on events: keeps a host without the calendar permission from changing who made the event, its group or its series, and a co-host from changing how it repeats, which would delete dates. Runs as the caller.';

revoke execute on function public.events_identity_guard() from public, anon;

create trigger events_identity_guard
  before update on public.events
  for each row
  when (
    (old.created_by, old.group_id, old.org_id, old.series_id, old.series_occurrence_date,
     old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode,
     old.recurrence_count, old.recurrence_until)
    is distinct from
    (new.created_by, new.group_id, new.org_id, new.series_id, new.series_occurrence_date,
     new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode,
     new.recurrence_count, new.recurrence_until)
  )
  execute function public.events_identity_guard();

-- ── Event images ────────────────────────────────────────────────────────────

drop policy "Calendar managers can upload event images" on storage.objects;
drop policy "Calendar managers can update event images" on storage.objects;
drop policy "Calendar managers can delete event images" on storage.objects;

create policy "Event hosts can upload event images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.can_manage_event(e.id)
    )
  );

create policy "Event hosts can update event images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.can_manage_event(e.id)
    )
  );

create policy "Event hosts can delete event images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.can_manage_event(e.id)
    )
  );
