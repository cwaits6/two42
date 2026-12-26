-- "What's needed" on an event: items to bring and jobs to do, with sign-ups by
-- a person in their own name or by a household, and a notice to a person a
-- host assigns. Additive: nothing an installed app version reads changes, and
-- an older app shows the event with no list.
--
-- No client role reads or writes these tables. Every read and write goes
-- through the functions below, so the number needed, who sees names, who acts
-- for a household and when a list can no longer change are each decided once.

-- ── The switch for items that members add ───────────────────────────────────
alter table public.events
  add column members_add_items boolean not null default false;

comment on column public.events.members_add_items is
  'Whether members of the group can add their own items to the event''s list. Set on the one-time event or the series, through event_members_add_items_set() only. Never read it from a date edited on its own, which always holds the default.';

-- ── The choice for a host's assignment ──────────────────────────────────────
alter table public.notification_choices
  add column push_item_assignments boolean not null default true,
  add column email_item_assignments boolean not null default true;

comment on column public.notification_choices.push_item_assignments is
  'Push for the notice that a host put the person down for an item or a job, on every phone of the person. Nothing mirrors it, and register_push_device() never writes it.';
comment on column public.notification_choices.email_item_assignments is
  'Email for the notice that a host put the person down for an item or a job, sent only when no push reached the person.';

grant update (push_item_assignments, email_item_assignments) on public.notification_choices to authenticated;

-- Someone with every event switch of a channel off starts with that channel
-- off here too. A function so the test can run it on rows set back; drop it
-- once a release has run on this migration.
create function private.notification_item_assignments_backfill() returns integer
  language plpgsql
  set search_path = ''
as $$
declare
  _n integer;
begin
  update public.notification_choices c
     set push_item_assignments = c.push_item_assignments and e.push_on,
         email_item_assignments = c.email_item_assignments and e.email_on
    from public.notification_choices x
   cross join lateral (
     select x.push_reminders or x.push_requests or x.push_changes or x.push_host_messages
              or x.push_answers or x.push_new_events as push_on,
            x.email_reminders or x.email_requests or x.email_changes or x.email_host_messages
              or x.email_answers or x.email_new_events as email_on
   ) e
   where x.profile_id = c.profile_id and x.org_id = c.org_id
     and not (e.push_on and e.email_on);
  get diagnostics _n = row_count;
  return _n;
end;
$$;

revoke all on function private.notification_item_assignments_backfill() from public;

select private.notification_item_assignments_backfill();

-- ── An item ─────────────────────────────────────────────────────────────────
create table public.event_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  event_id uuid not null,
  occurrence_date date,
  name text not null
    constraint event_items_name_check
      check (char_length(name) between 1 and 60 and name = btrim(name) and name !~ '[\n\r]'),
  needed smallint not null default 1
    constraint event_items_needed_check check (needed between 1 and 99),
  is_member_added boolean not null default false,
  added_by uuid,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  -- The clock, not the transaction's start: the list is in the order things were added.
  created_at timestamptz not null default clock_timestamp(),
  constraint event_items_place_key unique (id, org_id, event_id, group_id),
  constraint event_items_event_fkey
    foreign key (event_id, org_id, group_id) references public.events (id, org_id, group_id) on delete cascade,
  constraint event_items_added_by_fkey
    foreign key (added_by, org_id) references public.profiles (id, org_id) on delete set null (added_by),
  constraint event_items_member_added_one_date check (not is_member_added or occurrence_date is not null),
  constraint event_items_closed_is_every_date check (closed_at is null or occurrence_date is null)
);

create index event_items_org_id_idx on public.event_items (org_id);
create index event_items_event_idx on public.event_items (event_id, org_id, group_id);
create index event_items_added_by_idx on public.event_items (added_by, org_id);

comment on table public.event_items is
  'One line of an event''s list: a thing to bring or a job to do, and how many are needed. event_id is the one-time event or the series. Kept until the event is deleted. No client role reads or writes it; the event_item functions do.';
comment on column public.event_items.occurrence_date is
  'The one date the item is for, keyed like rsvps.occurrence_date. Null for an item on every date of a repeating event.';
comment on column public.event_items.is_member_added is
  'A member added it while the event let members add their own items. Always for one date.';
comment on column public.event_items.added_by is
  'Who added it. Null once that person is deleted; the item stays.';
comment on column public.event_items.opened_at is
  'For an every-date item: it is on each date that ends after this moment.';
comment on column public.event_items.closed_at is
  'For an every-date item: it is on no date that ends after this moment. Set when a host changes or deletes it for every date, on the row that keeps what the ended dates showed.';

alter table public.event_items enable row level security;
revoke all on public.event_items from anon, authenticated;

create policy "org isolation" on public.event_items
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── One date's own version of an every-date item ────────────────────────────
create table public.event_item_dates (
  item_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  event_id uuid not null,
  occurrence_date date not null,
  name text
    constraint event_item_dates_name_check
      check (char_length(name) between 1 and 60 and name = btrim(name) and name !~ '[\n\r]'),
  needed smallint
    constraint event_item_dates_needed_check check (needed between 1 and 99),
  is_removed boolean not null default false,
  primary key (item_id, occurrence_date),
  constraint event_item_dates_item_fkey
    foreign key (item_id, org_id, event_id, group_id)
    references public.event_items (id, org_id, event_id, group_id) on delete cascade,
  constraint event_item_dates_whole_check check (is_removed or (name is not null and needed is not null))
);

create index event_item_dates_org_id_idx on public.event_item_dates (org_id);
create index event_item_dates_item_idx on public.event_item_dates (item_id, org_id, event_id, group_id);
create index event_item_dates_event_idx on public.event_item_dates (event_id, occurrence_date);

comment on table public.event_item_dates is
  'An every-date item as one date has it, once a host changed or deleted it for that date only. A row here puts the item on its own on that date: a later change for every date does not reach it. No client role reads or writes it.';
comment on column public.event_item_dates.is_removed is
  'The item was deleted from this date only, and does not come back to it.';

alter table public.event_item_dates enable row level security;
revoke all on public.event_item_dates from anon, authenticated;

create policy "org isolation" on public.event_item_dates
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── A sign-up ───────────────────────────────────────────────────────────────
create table public.event_item_signups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  event_id uuid not null,
  item_id uuid not null,
  occurrence_date date not null,
  profile_id uuid,
  family_id uuid,
  note text
    constraint event_item_signups_note_check
      check (char_length(note) between 1 and 60 and note = btrim(note) and note !~ '[\n\r]'),
  signed_up_by uuid,
  assigned_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint event_item_signups_org_key unique (id, org_id),
  constraint event_item_signups_one_holder check ((family_id is null) <> (profile_id is null)),
  constraint event_item_signups_item_fkey
    foreign key (item_id, org_id, event_id, group_id)
    references public.event_items (id, org_id, event_id, group_id) on delete cascade,
  constraint event_item_signups_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint event_item_signups_family_fkey
    foreign key (family_id, org_id) references public.family_units (id, org_id) on delete cascade,
  constraint event_item_signups_signed_up_by_fkey
    foreign key (signed_up_by, org_id) references public.profiles (id, org_id) on delete set null (signed_up_by),
  constraint event_item_signups_assigned_by_fkey
    foreign key (assigned_by, org_id) references public.profiles (id, org_id) on delete set null (assigned_by)
);

create unique index event_item_signups_person_key
  on public.event_item_signups (item_id, occurrence_date, profile_id) where profile_id is not null;
create unique index event_item_signups_household_key
  on public.event_item_signups (item_id, occurrence_date, family_id) where family_id is not null;
create index event_item_signups_org_id_idx on public.event_item_signups (org_id);
create index event_item_signups_item_idx on public.event_item_signups (item_id, org_id, event_id, group_id);
create index event_item_signups_event_idx on public.event_item_signups (event_id, occurrence_date);
create index event_item_signups_profile_idx on public.event_item_signups (profile_id, org_id);
create index event_item_signups_family_idx on public.event_item_signups (family_id, org_id);
create index event_item_signups_signed_up_by_idx on public.event_item_signups (signed_up_by, org_id);
create index event_item_signups_assigned_by_idx on public.event_item_signups (assigned_by, org_id);

comment on table public.event_item_signups is
  'One person in their own name, or one household, on one item on one date. A household counts once toward the number needed. Deleted with the item, the person or the household. No client role reads or writes it.';
comment on column public.event_item_signups.signed_up_by is
  'Who made the sign-up: the person, someone of the household, or the host who assigned it. Null once that person is deleted.';
comment on column public.event_item_signups.assigned_by is
  'The host who assigned the person. Null for a sign-up someone took, and once that host is deleted.';

alter table public.event_item_signups enable row level security;
revoke all on public.event_item_signups from anon, authenticated;

create policy "org isolation" on public.event_item_signups
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── The notice owed to an assigned person ───────────────────────────────────
create table public.event_item_notices (
  signup_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  recipient_id uuid not null,
  host_id uuid,
  state text not null default 'due'
    constraint event_item_notices_state_check
      check (state in ('due', 'pushing', 'pushed', 'no_push', 'waiting', 'emailed', 'none')),
  claimed_at timestamptz,
  email_after timestamptz,
  created_at timestamptz not null default now(),
  constraint event_item_notices_signup_fkey
    foreign key (signup_id, org_id) references public.event_item_signups (id, org_id) on delete cascade,
  constraint event_item_notices_recipient_fkey
    foreign key (recipient_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint event_item_notices_host_fkey
    foreign key (host_id, org_id) references public.profiles (id, org_id) on delete set null (host_id)
);

create index event_item_notices_org_id_idx on public.event_item_notices (org_id, created_at);
create index event_item_notices_signup_idx on public.event_item_notices (signup_id, org_id);
create index event_item_notices_recipient_idx on public.event_item_notices (recipient_id, org_id);
create index event_item_notices_host_idx on public.event_item_notices (host_id, org_id);

comment on table public.event_item_notices is
  'One push or email owed to recipient_id because host_id assigned them to an item. Written by event_item_assign(), sent and settled by send-announcement-pushes on the service key, and gone with the sign-up. No client role reads or writes it.';
comment on column public.event_item_notices.state is
  'due: nothing tried yet. pushing: written just before a push goes, so a firing that stops there never pushes again. pushed and emailed: it went. no_push: a push reached nobody or its result is unknown, or an email may have gone, so only the email is left. waiting: the email waits for the daily limit, until email_after. none: the person''s switches and address leave nothing to send.';
comment on column public.event_item_notices.claimed_at is
  'Set while a firing is working on the row; a claim older than 10 minutes is taken again.';

alter table public.event_item_notices enable row level security;
revoke all on public.event_item_notices from anon, authenticated;

create policy "org isolation" on public.event_item_notices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── A moved event carries its list ──────────────────────────────────────────
create or replace function public.event_dated_tables() returns text[]
  language sql immutable set search_path = ''
as $$
  select array['rsvps', 'event_answer_counts', 'event_answer_notes', 'event_short_answers', 'event_removals',
    'event_spot_notices', 'event_reminder_passes', 'event_notices', 'event_notice_dates',
    'event_items', 'event_item_dates', 'event_item_signups'];
$$;

-- ── Internal helpers ────────────────────────────────────────────────────────
create function public.event_item_date_open(_event_id uuid, _date date) returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce((
    select s.state = 'on' and t.ends_at > pg_catalog.now()
    from public.event_date_state(_event_id, _date) s
    cross join public.event_date_times(_event_id, _date) t
  ), false);
$$;

-- Holds the event's row for share until the transaction ends, as an answer
-- does, so a cancel and a change to the list take turns. Taken before any lock
-- on an item or a sign-up: the writers of an event lock its row first.
create function public.event_item_event_hold(_event_id uuid) returns void
  language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = _event_id for share;
end;
$$;

create function public.event_item_date_ended(_event_id uuid, _date date) returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce((
    select t.ends_at <= pg_catalog.now()
    from public.event_date_times(_event_id, _date) t
  ), true);
$$;

create function public.event_items_on(_org_id uuid, _event_id uuid, _date date)
  returns table (
    item_id uuid,
    name text,
    needed integer,
    is_every_date boolean,
    is_own_date boolean,
    is_member_added boolean,
    added_by uuid,
    created_at timestamptz
  )
  language sql stable set search_path = ''
as $$
  select i.id, coalesce(d.name, i.name), coalesce(d.needed, i.needed)::integer,
    i.occurrence_date is null, d.item_id is not null, i.is_member_added, i.added_by, i.created_at
  from public.event_items i
  left join public.event_item_dates d
    on d.item_id = i.id and d.org_id = i.org_id and d.occurrence_date = _date
  -- offset 0: asked once, not once for each item.
  left join lateral (
    select t.ends_at from public.event_date_times(_event_id, _date) t offset 0
  ) t on true
  where i.org_id = _org_id and i.event_id = _event_id
    and not coalesce(d.is_removed, false)
    and (i.occurrence_date = _date
      or (i.occurrence_date is null
        and t.ends_at > i.opened_at
        and (i.closed_at is null or t.ends_at <= i.closed_at)));
$$;

-- The event a caller's list call is about, for a non-pending member of its
-- group only. Takes a date's own row and answers with its series.
create function public.event_item_place(_event_id uuid)
  returns table (
    org_id uuid,
    event_id uuid,
    group_id uuid,
    repeats boolean,
    members_add_items boolean,
    shows_names boolean
  )
  language sql stable security definer set search_path = ''
as $$
  select r.org_id, r.id, r.group_id, r.recurrence_frequency is not null, r.members_add_items, r.show_attendee_list
  from public.events e
  join public.events r on r.id = coalesce(e.series_id, e.id) and r.org_id = e.org_id
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(r.group_id);
$$;

-- Whether the caller can act for this household on an event of this group: by
-- the rule that says who answers an event for a household.
create function public.event_item_acts_for(_group_id uuid, _family_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select _family_id is not null
    and auth.uid() = any (public.my_household_profile_ids(_group_id))
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.org_id = public.app_request_org_id() and p.family_id = _family_id);
$$;

-- One line of at most 60 characters, or null when empty.
create function public.event_item_text(_text text, _required boolean) returns text
  language plpgsql immutable set search_path = ''
as $$
declare
  _clean text := nullif(pg_catalog.btrim(_text), '');
begin
  if (_clean is null and _required) or pg_catalog.char_length(_clean) > 60 or _clean ~ '[\n\r]' then
    raise exception 'event item rejected: text is empty, too long or more than one line' using errcode = '22023';
  end if;
  return _clean;
end;
$$;

-- Whether a member-added item has a sign-up other than its adder's own or
-- their household's.
create function public.event_item_has_other_signup(_item_id uuid, _org_id uuid, _adder uuid) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from public.event_item_signups s
    where s.item_id = _item_id and s.org_id = _org_id
      and s.profile_id is distinct from _adder
      and (s.family_id is null or s.family_id is distinct from (
        select p.family_id from public.profiles p where p.id = _adder and p.org_id = _org_id)));
$$;

-- What a household's sign-up is called: its name as stored, whether another
-- household in the group has the same name, the first names of its adults in
-- the group in the directory's order, and the first name of who signed it up.
-- A person hidden from the directory is never named.
create function public.event_item_household(_org_id uuid, _group_id uuid, _family_id uuid, _signer uuid)
  returns jsonb
  language sql stable set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', f.id,
    'name', f.family_name,
    'is_shared_name', exists (
      select 1
      from public.family_units o
      where o.org_id = _org_id and o.id <> f.id
        and pg_catalog.lower(pg_catalog.btrim(o.family_name)) = pg_catalog.lower(pg_catalog.btrim(f.family_name))
        and exists (
          select 1
          from public.profiles p
          join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
          where p.org_id = _org_id and p.family_id = o.id and gm.group_id = _group_id
            and p.role <> 'pending' and not p.is_unlisted)),
    'adults', coalesce((
      select pg_catalog.jsonb_agg(n.name order by n.rank, n.name, n.id)
      from (
        select p.id,
          coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), nullif(pg_catalog.btrim(p.first_name), '')) as name,
          coalesce(pg_catalog.array_position(array['primary', 'spouse', 'child', 'parent', 'sibling'], p.relationship), 10) as rank
        from public.profiles p
        join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
        where p.org_id = _org_id and p.family_id = f.id and gm.group_id = _group_id
          and p.relationship <> 'child' and p.role <> 'pending' and not p.is_unlisted
      ) n
      where n.name is not null), '[]'::jsonb),
    'signer', (
      select coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), nullif(pg_catalog.btrim(p.first_name), ''))
      from public.profiles p
      where p.id = _signer and p.org_id = _org_id and p.role <> 'pending' and not p.is_unlisted))
  from public.family_units f
  where f.id = _family_id and f.org_id = _org_id;
$$;

-- ── The number needed ───────────────────────────────────────────────────────
-- For every writer, the service role included. The item's row is held until
-- the transaction ends, so two sign-ups at once take turns. The lock is its
-- own statement: one that waits for it keeps the rows it read before the
-- wait, and would miss what the holder just saved for the date.
create function public.event_item_signups_admit() returns trigger
  language plpgsql set search_path = ''
as $$
declare
  _here record;
  _taken integer;
begin
  perform 1
  from public.event_items i
  where i.id = new.item_id and i.org_id = new.org_id
  for update;
  if not found then
    return new;
  end if;
  select coalesce(d.needed, i.needed) as needed,
         i.closed_at is not null or coalesce(d.is_removed, false) as is_gone
    into _here
  from public.event_items i
  left join public.event_item_dates d
    on d.item_id = i.id and d.org_id = i.org_id and d.occurrence_date = new.occurrence_date
  where i.id = new.item_id and i.org_id = new.org_id;
  if _here.is_gone then
    raise exception 'event item sign-up rejected: the item is not on this date' using errcode = '22023';
  end if;
  select count(*) into _taken
  from public.event_item_signups s
  where s.item_id = new.item_id and s.org_id = new.org_id and s.occurrence_date = new.occurrence_date;
  if _taken >= _here.needed then
    raise exception 'event item sign-up rejected: the item is full' using errcode = 'IT001';
  end if;
  return new;
end;
$$;

create trigger event_item_signups_admit
  before insert on public.event_item_signups
  for each row
  execute function public.event_item_signups_admit();

-- ── Reading the list ────────────────────────────────────────────────────────
create function public.event_items_list(_event_id uuid, _date date) returns jsonb
  language plpgsql stable security definer set search_path = ''
as $$
declare
  _place record;
  _me uuid := auth.uid();
  _family uuid;
  _is_host boolean;
  _sees boolean;
  _open boolean;
  _items jsonb;
  _signups jsonb;
begin
  select * into _place from public.event_item_place(_event_id);
  if not found then
    return null;
  end if;
  _is_host := public.can_manage_event(_place.event_id);
  _sees := _is_host or _place.shows_names;
  _open := public.event_item_date_open(_place.event_id, _date);
  select p.family_id into _family
  from public.profiles p
  where p.id = _me and p.org_id = _place.org_id;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', o.item_id,
      'name', o.name,
      'needed', o.needed,
      'taken', (
        select count(*) from public.event_item_signups s
        where s.item_id = o.item_id and s.org_id = _place.org_id and s.occurrence_date = _date),
      'is_every_date', o.is_every_date,
      'is_own_date', o.is_own_date,
      'is_member_added', o.is_member_added,
      'can_edit', _open and (_is_host or (
        o.is_member_added and o.added_by = _me
        and not public.event_item_has_other_signup(o.item_id, _place.org_id, _me)))
    ) order by o.created_at, o.item_id), '[]'::jsonb)
    into _items
  from public.event_items_on(_place.org_id, _place.event_id, _date) o;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id,
      'item_id', s.item_id,
      'profile_id', s.profile_id,
      'first_name', p.first_name,
      'last_name', p.last_name,
      'preferred_name', p.preferred_name,
      'suffix', p.suffix,
      'avatar_url', p.avatar_url,
      'household', case when s.family_id is not null
        then public.event_item_household(_place.org_id, _place.group_id, s.family_id, s.signed_up_by) end,
      'note', s.note,
      'is_mine', coalesce(s.profile_id = _me, false),
      'is_ours', coalesce(s.family_id = _family, false),
      'is_assigned', s.assigned_by is not null
    ) order by s.created_at, s.id), '[]'::jsonb)
    into _signups
  from public.event_item_signups s
  join public.event_items_on(_place.org_id, _place.event_id, _date) o on o.item_id = s.item_id
  left join public.profiles p on p.id = s.profile_id and p.org_id = s.org_id
  where s.org_id = _place.org_id and s.event_id = _place.event_id and s.occurrence_date = _date
    and (_sees or s.profile_id = _me or s.family_id = _family);

  return pg_catalog.jsonb_build_object(
    'can_change', _open,
    'is_host', _is_host,
    'repeats', _place.repeats,
    'members_add_items', _place.members_add_items,
    'sees_names', _sees,
    'my_household', case when _family is not null
      then public.event_item_household(_place.org_id, _place.group_id, _family, _me) end,
    'items', _items,
    'signups', _signups);
end;
$$;

create function public.event_item_assign_choices(_event_id uuid, _item_id uuid, _date date)
  returns table (
    id uuid,
    first_name text,
    last_name text,
    preferred_name text,
    suffix text,
    avatar_url text,
    has_login boolean
  )
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.has_login
  from public.event_item_place(_event_id) e
  join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where public.can_manage_event(e.event_id)
    and p.role <> 'pending'
    and not exists (
      select 1 from public.event_item_signups s
      where s.item_id = _item_id and s.org_id = e.org_id and s.occurrence_date = _date and s.profile_id = p.id);
$$;

-- ── Signing up ──────────────────────────────────────────────────────────────
create function public.event_item_sign_up(_item_id uuid, _date date, _for_household boolean default false, _note text default null)
  returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  _item public.event_items;
  _me uuid := auth.uid();
  _family uuid;
  _clean text := public.event_item_text(_note, false);
  _id uuid;
begin
  select i.* into _item
  from public.event_items i
  where i.id = _item_id and i.org_id = public.app_request_org_id();
  if not found or not public.is_group_member(_item.group_id) then
    raise exception 'event item sign-up rejected: not allowed' using errcode = '42501';
  end if;
  perform public.event_item_event_hold(_item.event_id);
  if not public.event_item_date_open(_item.event_id, _date) then
    raise exception 'event item sign-up rejected: the list cannot change now' using errcode = 'IT003';
  end if;
  if not exists (
    select 1 from public.event_items_on(_item.org_id, _item.event_id, _date) o where o.item_id = _item_id) then
    raise exception 'event item sign-up rejected: the item is not on this date' using errcode = '22023';
  end if;

  if _for_household then
    select p.family_id into _family from public.profiles p where p.id = _me and p.org_id = _item.org_id;
    if not public.event_item_acts_for(_item.group_id, _family) then
      raise exception 'event item sign-up rejected: not allowed' using errcode = '42501';
    end if;
  end if;

  -- A second tap changes nothing.
  select s.id into _id
  from public.event_item_signups s
  where s.item_id = _item_id and s.org_id = _item.org_id and s.occurrence_date = _date
    and case when _for_household then s.family_id = _family else s.profile_id = _me end;
  if found then
    return _id;
  end if;

  insert into public.event_item_signups
    (org_id, group_id, event_id, item_id, occurrence_date, profile_id, family_id, note, signed_up_by)
  values (_item.org_id, _item.group_id, _item.event_id, _item_id, _date,
    case when _for_household then null else _me end,
    case when _for_household then _family end, _clean, _me)
  returning id into _id;
  return _id;
end;
$$;

create function public.event_item_note_set(_signup_id uuid, _note text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _signup public.event_item_signups;
  _clean text := public.event_item_text(_note, false);
begin
  perform public.event_item_event_hold(s.event_id)
  from public.event_item_signups s
  where s.id = _signup_id and s.org_id = public.app_request_org_id();
  select s.* into _signup
  from public.event_item_signups s
  where s.id = _signup_id and s.org_id = public.app_request_org_id()
  for update;
  if not found or not public.is_group_member(_signup.group_id)
     or not (_signup.profile_id is not distinct from auth.uid()
             or public.event_item_acts_for(_signup.group_id, _signup.family_id)) then
    raise exception 'event item note rejected: not allowed' using errcode = '42501';
  end if;
  if not public.event_item_date_open(_signup.event_id, _signup.occurrence_date) then
    raise exception 'event item note rejected: the list cannot change now' using errcode = 'IT003';
  end if;
  update public.event_item_signups s
     set note = _clean
   where s.id = _signup_id and s.org_id = _signup.org_id;
end;
$$;

create function public.event_item_signup_remove(_signup_id uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _signup public.event_item_signups;
begin
  perform public.event_item_event_hold(s.event_id)
  from public.event_item_signups s
  where s.id = _signup_id and s.org_id = public.app_request_org_id();
  select s.* into _signup
  from public.event_item_signups s
  where s.id = _signup_id and s.org_id = public.app_request_org_id()
  for update;
  if not found then
    -- Gone already, or never the caller's church's: the same to the caller.
    return;
  end if;
  if not (public.can_manage_event(_signup.event_id)
          or (public.is_group_member(_signup.group_id)
              and (_signup.profile_id is not distinct from auth.uid()
                   or public.event_item_acts_for(_signup.group_id, _signup.family_id)))) then
    raise exception 'event item sign-up removal rejected: not allowed' using errcode = '42501';
  end if;
  if not public.event_item_date_open(_signup.event_id, _signup.occurrence_date) then
    raise exception 'event item sign-up removal rejected: the list cannot change now' using errcode = 'IT003';
  end if;
  delete from public.event_item_signups s
  where s.id = _signup_id and s.org_id = _signup.org_id;
end;
$$;

-- ── A host's tools ──────────────────────────────────────────────────────────
create function public.event_item_add(
  _event_id uuid, _date date, _name text, _needed integer default 1, _every_date boolean default false,
  _for_household boolean default false, _note text default null)
  returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  _place record;
  _is_host boolean;
  _clean text := public.event_item_text(_name, true);
  _id uuid;
begin
  select * into _place from public.event_item_place(_event_id);
  if not found then
    raise exception 'event item rejected: not allowed' using errcode = '42501';
  end if;
  _is_host := public.can_manage_event(_place.event_id);
  if not _is_host and not _place.members_add_items then
    raise exception 'event item rejected: not allowed' using errcode = '42501';
  end if;
  if _needed is null or _needed not between 1 and 99 or (not _is_host and _needed <> 1) then
    raise exception 'event item rejected: the number needed is out of range' using errcode = '22023';
  end if;
  perform public.event_item_event_hold(_place.event_id);
  if not public.event_item_date_open(_place.event_id, _date) then
    raise exception 'event item rejected: the list cannot change now' using errcode = 'IT003';
  end if;

  insert into public.event_items (org_id, group_id, event_id, occurrence_date, name, needed, is_member_added, added_by)
  values (_place.org_id, _place.group_id, _place.event_id,
    case when _is_host and _every_date and _place.repeats then null else _date end,
    _clean, _needed, not _is_host, auth.uid())
  returning id into _id;

  if not _is_host then
    perform public.event_item_sign_up(_id, _date, _for_household, _note);
  end if;
  return _id;
end;
$$;

-- The item a host's call is about, held until the transaction ends, with what
-- the date shows of it. Raises for anyone who may not change it.
create function public.event_item_held(_item_id uuid, _date date)
  returns table (
    item public.event_items,
    is_host boolean,
    name text,
    needed integer,
    is_own_date boolean
  )
  language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  _item public.event_items;
  _is_host boolean;
  _here record;
begin
  perform public.event_item_event_hold(i.event_id)
  from public.event_items i
  where i.id = _item_id and i.org_id = public.app_request_org_id();
  select i.* into _item
  from public.event_items i
  where i.id = _item_id and i.org_id = public.app_request_org_id()
  for update;
  if not found then
    raise exception 'event item change rejected: not allowed' using errcode = '42501';
  end if;
  _is_host := public.can_manage_event(_item.event_id);
  if not _is_host and not (
    public.is_group_member(_item.group_id)
    and _item.is_member_added and _item.added_by = auth.uid()
    and not public.event_item_has_other_signup(_item.id, _item.org_id, auth.uid())) then
    raise exception 'event item change rejected: not allowed' using errcode = '42501';
  end if;
  if not public.event_item_date_open(_item.event_id, _date) then
    raise exception 'event item change rejected: the list cannot change now' using errcode = 'IT003';
  end if;
  select o.name, o.needed, o.is_own_date into _here
  from public.event_items_on(_item.org_id, _item.event_id, _date) o
  where o.item_id = _item_id;
  if not found then
    raise exception 'event item change rejected: the item is not on this date' using errcode = '22023';
  end if;
  return query select _item, _is_host, _here.name, _here.needed, _here.is_own_date;
end;
$$;

-- Whether a date that the item was on has ended since the item was opened.
create function public.event_item_has_ended_date(_item public.event_items) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
      select 1
      from public.event_coming_dates(_item.event_id, _item.opened_at - interval '32 days', pg_catalog.now()) c
      cross join lateral public.event_date_times(_item.event_id, c.occurrence_date) t
      where t.ends_at > _item.opened_at and t.ends_at <= pg_catalog.now())
    or exists (
      select 1 from public.event_item_signups s
      where s.item_id = _item.id and s.org_id = _item.org_id
        and public.event_item_date_ended(_item.event_id, s.occurrence_date))
    or exists (
      select 1 from public.event_item_dates d
      where d.item_id = _item.id and d.org_id = _item.org_id
        and public.event_item_date_ended(_item.event_id, d.occurrence_date));
$$;

-- Leaves the dates that have ended with the item as it was: a closed row takes
-- their sign-ups and their own versions, and the live row starts over from now.
create function public.event_item_keep_ended(_item public.event_items) returns void
  language plpgsql set search_path = ''
as $$
declare
  _copy uuid;
begin
  insert into public.event_items
    (org_id, group_id, event_id, occurrence_date, name, needed, is_member_added, added_by, opened_at, closed_at, created_at)
  values (_item.org_id, _item.group_id, _item.event_id, null, _item.name, _item.needed, _item.is_member_added,
    _item.added_by, _item.opened_at, pg_catalog.now(), _item.created_at)
  returning id into _copy;
  update public.event_item_signups s
     set item_id = _copy
   where s.item_id = _item.id and s.org_id = _item.org_id
     and public.event_item_date_ended(_item.event_id, s.occurrence_date);
  update public.event_item_dates d
     set item_id = _copy
   where d.item_id = _item.id and d.org_id = _item.org_id
     and public.event_item_date_ended(_item.event_id, d.occurrence_date);
  update public.event_items i
     set opened_at = pg_catalog.now()
   where i.id = _item.id and i.org_id = _item.org_id;
end;
$$;

create function public.event_item_change(
  _item_id uuid, _date date, _name text, _needed integer, _every_date boolean default false)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _held record;
  _item public.event_items;
  _clean text := public.event_item_text(_name, true);
  _over record;
  _taken integer;
begin
  select * into _held from public.event_item_held(_item_id, _date);
  _item := _held.item;
  if _needed is null or _needed not between 1 and 99 then
    raise exception 'event item change rejected: the number needed is out of range' using errcode = '22023';
  end if;
  if not _held.is_host and _needed <> _held.needed then
    raise exception 'event item change rejected: not allowed' using errcode = '42501';
  end if;

  if _item.occurrence_date is null and _every_date and not _held.is_own_date then
    -- Each date it reaches: not ended, and not on its own.
    select s.occurrence_date, count(*)::integer as taken into _over
    from public.event_item_signups s
    where s.item_id = _item_id and s.org_id = _item.org_id
      and not public.event_item_date_ended(_item.event_id, s.occurrence_date)
      and not exists (
        select 1 from public.event_item_dates d
        where d.item_id = s.item_id and d.org_id = s.org_id and d.occurrence_date = s.occurrence_date)
    group by s.occurrence_date
    having count(*) > _needed
    order by s.occurrence_date
    limit 1;
    if found then
      raise exception 'event item change rejected: more sign-ups than the number needed'
        using errcode = 'IT002',
              detail = pg_catalog.jsonb_build_object('count', _over.taken, 'date', _over.occurrence_date)::text;
    end if;
    if public.event_item_has_ended_date(_item) then
      perform public.event_item_keep_ended(_item);
    end if;
    update public.event_items i
       set name = _clean, needed = _needed
     where i.id = _item_id and i.org_id = _item.org_id;
    return;
  end if;

  select count(*) into _taken
  from public.event_item_signups s
  where s.item_id = _item_id and s.org_id = _item.org_id and s.occurrence_date = _date;
  if _taken > _needed then
    raise exception 'event item change rejected: more sign-ups than the number needed'
      using errcode = 'IT002', detail = pg_catalog.jsonb_build_object('count', _taken, 'date', null)::text;
  end if;

  if _item.occurrence_date is not null then
    update public.event_items i
       set name = _clean, needed = _needed
     where i.id = _item_id and i.org_id = _item.org_id;
  else
    insert into public.event_item_dates (item_id, org_id, group_id, event_id, occurrence_date, name, needed)
    values (_item_id, _item.org_id, _item.group_id, _item.event_id, _date, _clean, _needed)
    on conflict (item_id, occurrence_date) do update set name = excluded.name, needed = excluded.needed;
  end if;
end;
$$;

create function public.event_item_delete(
  _item_id uuid, _date date, _every_date boolean default false, _seen integer default 0)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _held record;
  _item public.event_items;
begin
  select * into _held from public.event_item_held(_item_id, _date);
  _item := _held.item;
  -- The item is held, so nobody signs up between this count and the delete.
  if public.event_item_signup_count(_item_id, _date, _every_date) > coalesce(_seen, 0) then
    raise exception 'event item delete rejected: more sign-ups than were confirmed' using errcode = 'IT004';
  end if;

  if _item.occurrence_date is not null then
    delete from public.event_items i where i.id = _item_id and i.org_id = _item.org_id;
  elsif not _every_date then
    delete from public.event_item_signups s
    where s.item_id = _item_id and s.org_id = _item.org_id and s.occurrence_date = _date;
    insert into public.event_item_dates (item_id, org_id, group_id, event_id, occurrence_date, is_removed)
    values (_item_id, _item.org_id, _item.group_id, _item.event_id, _date, true)
    on conflict (item_id, occurrence_date) do update set is_removed = true, name = null, needed = null;
  elsif public.event_item_has_ended_date(_item) then
    delete from public.event_item_signups s
    where s.item_id = _item_id and s.org_id = _item.org_id
      and not public.event_item_date_ended(_item.event_id, s.occurrence_date);
    delete from public.event_item_dates d
    where d.item_id = _item_id and d.org_id = _item.org_id
      and not public.event_item_date_ended(_item.event_id, d.occurrence_date);
    update public.event_items i
       set closed_at = pg_catalog.now()
     where i.id = _item_id and i.org_id = _item.org_id;
  else
    delete from public.event_items i where i.id = _item_id and i.org_id = _item.org_id;
  end if;
end;
$$;

create function public.event_item_signup_count(_item_id uuid, _date date, _every_date boolean default false)
  returns integer
  language plpgsql stable security definer set search_path = ''
as $$
declare
  _item public.event_items;
begin
  select i.* into _item
  from public.event_items i
  where i.id = _item_id and i.org_id = public.app_request_org_id();
  if not found or not (
    public.can_manage_event(_item.event_id)
    or (public.is_group_member(_item.group_id) and _item.is_member_added and _item.added_by = auth.uid())) then
    raise exception 'event item count rejected: not allowed' using errcode = '42501';
  end if;
  return (
    select count(*)
    from public.event_item_signups s
    where s.item_id = _item_id and s.org_id = _item.org_id
      and case when _every_date and _item.occurrence_date is null
            then not public.event_item_date_ended(_item.event_id, s.occurrence_date)
            else s.occurrence_date = _date end);
end;
$$;

create function public.event_item_assign(_item_id uuid, _date date, _profile_id uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  _item public.event_items;
  _me uuid := auth.uid();
  _has_login boolean;
  _id uuid;
begin
  select i.* into _item
  from public.event_items i
  where i.id = _item_id and i.org_id = public.app_request_org_id();
  if not found or not public.can_manage_event(_item.event_id) then
    raise exception 'event item assignment rejected: not allowed' using errcode = '42501';
  end if;
  perform public.event_item_event_hold(_item.event_id);
  if not public.event_item_date_open(_item.event_id, _date) then
    raise exception 'event item assignment rejected: the list cannot change now' using errcode = 'IT003';
  end if;
  if not exists (
    select 1 from public.event_items_on(_item.org_id, _item.event_id, _date) o where o.item_id = _item_id) then
    raise exception 'event item assignment rejected: the item is not on this date' using errcode = '22023';
  end if;
  select p.has_login into _has_login
  from public.profiles p
  join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
  where p.id = _profile_id and p.org_id = _item.org_id and gm.group_id = _item.group_id and p.role <> 'pending';
  if not found then
    raise exception 'event item assignment rejected: the person is not a member of the group' using errcode = '22023';
  end if;

  -- A second try changes nothing and tells nobody again.
  select s.id into _id
  from public.event_item_signups s
  where s.item_id = _item_id and s.org_id = _item.org_id and s.occurrence_date = _date and s.profile_id = _profile_id;
  if found then
    return _id;
  end if;

  insert into public.event_item_signups
    (org_id, group_id, event_id, item_id, occurrence_date, profile_id, signed_up_by, assigned_by)
  values (_item.org_id, _item.group_id, _item.event_id, _item_id, _date, _profile_id, _me, _me)
  returning id into _id;
  if _has_login and _profile_id <> _me then
    insert into public.event_item_notices (signup_id, org_id, recipient_id, host_id)
    values (_id, _item.org_id, _profile_id, _me);
  end if;
  return _id;
end;
$$;

create function public.event_members_add_items_set(_event_id uuid, _on boolean) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _place record;
begin
  select * into _place from public.event_item_place(_event_id);
  if not found or not public.can_manage_event(_place.event_id) or _on is null then
    raise exception 'event item setting rejected: not allowed' using errcode = '42501';
  end if;
  update public.events e
     set members_add_items = _on
   where e.id = _place.event_id and e.org_id = _place.org_id and e.members_add_items is distinct from _on;
end;
$$;

-- ── When an answer, a membership or a date goes ─────────────────────────────
-- Dates that have ended keep their sign-ups in each of these.
create function public.event_item_signups_cant_go() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _family uuid;
  _group uuid;
begin
  -- An answer copied to a linked account is not a new one.
  if nullif(pg_catalog.current_setting('app.event_answer_copy', true), '') is not null then
    return null;
  end if;
  delete from public.event_item_signups s
  where s.org_id = new.org_id and s.event_id = new.event_id and s.occurrence_date = new.occurrence_date
    and s.profile_id = new.user_id;

  select p.family_id, e.group_id into _family, _group
  from public.profiles p
  join public.events e on e.id = new.event_id and e.org_id = p.org_id
  where p.id = new.user_id and p.org_id = new.org_id;
  if _family is null then
    return null;
  end if;
  -- The household's goes once nobody who can act for it is Going or Maybe.
  delete from public.event_item_signups s
  where s.org_id = new.org_id and s.event_id = new.event_id and s.occurrence_date = new.occurrence_date
    and s.family_id = _family
    and not exists (
      select 1
      from public.rsvps r
      join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
      join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id and gm.group_id = _group
      where r.org_id = new.org_id and r.event_id = new.event_id and r.occurrence_date = new.occurrence_date
        and r.status in ('yes', 'maybe')
        and p.family_id = _family and p.role <> 'pending')
    -- A date being filled from every-date answers gets them one person at a
    -- time, so a Going that has not reached the date yet counts too.
    and not exists (
      select 1
      from public.event_series_answers a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.org_id = new.org_id and a.event_id = new.event_id and a.group_id = _group
        and a.status = 'yes'
        and p.family_id = _family and p.role <> 'pending'
        and not exists (
          select 1 from public.rsvps r
          where r.org_id = a.org_id and r.event_id = a.event_id and r.user_id = a.profile_id
            and r.occurrence_date = new.occurrence_date));
  return null;
end;
$$;

create trigger rsvps_item_signups_on_insert
  after insert on public.rsvps
  for each row
  when (new.status = 'no' and not public.event_dates_moving())
  execute function public.event_item_signups_cant_go();

create trigger rsvps_item_signups_on_update
  after update of status on public.rsvps
  for each row
  when (new.status = 'no' and old.status <> 'no' and not public.event_dates_moving())
  execute function public.event_item_signups_cant_go();

-- A household's sign-ups in a group go once it has nobody left in the group,
-- pending or not.
create function public.event_item_signups_sweep_households(_org_id uuid, _group_id uuid, _family_id uuid)
  returns void
  language sql set search_path = ''
as $$
  delete from public.event_item_signups s
  where s.org_id = _org_id and s.family_id is not null
    and (_group_id is null or s.group_id = _group_id)
    and (_family_id is null or s.family_id = _family_id)
    and not public.event_item_date_ended(s.event_id, s.occurrence_date)
    and not exists (
      select 1
      from public.profiles p
      join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
      where p.org_id = _org_id and p.family_id = s.family_id and gm.group_id = s.group_id);
$$;

create function public.event_item_signups_left_group() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.group_id = new.group_id and old.profile_id = new.profile_id and old.org_id = new.org_id then
    return null;
  end if;
  delete from public.event_item_signups s
  where s.org_id = old.org_id and s.group_id = old.group_id and s.profile_id = old.profile_id
    and not public.event_item_date_ended(s.event_id, s.occurrence_date);
  perform public.event_item_signups_sweep_households(old.org_id, old.group_id, null);
  return null;
end;
$$;

create trigger group_members_item_signups
  after delete or update of group_id, profile_id, org_id on public.group_members
  for each row
  execute function public.event_item_signups_left_group();

create function public.event_item_signups_left_household() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_item_signups_sweep_households(old.org_id, null, old.family_id);
  return null;
end;
$$;

create trigger profiles_item_signups
  after update of family_id on public.profiles
  for each row
  when (old.family_id is not null and old.family_id is distinct from new.family_id)
  execute function public.event_item_signups_left_household();

-- A deleted date deletes its list. A cancelled one keeps it.
create function public.events_delete_date_items() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _day date;
begin
  select (coalesce(new.series_occurrence_date, new.start_time) at time zone o.timezone)::date into _day
  from public.organizations o
  where o.id = new.org_id;
  delete from public.event_item_signups s
  where s.org_id = new.org_id and s.event_id = new.series_id and s.occurrence_date = _day;
  delete from public.event_item_dates d
  where d.org_id = new.org_id and d.event_id = new.series_id and d.occurrence_date = _day;
  delete from public.event_items i
  where i.org_id = new.org_id and i.event_id = new.series_id and i.occurrence_date = _day;
  return null;
end;
$$;

create trigger events_delete_date_items_on_insert
  after insert on public.events
  for each row
  when (new.series_id is not null and new.is_cancelled and new.date_cancelled_at is null)
  execute function public.events_delete_date_items();

create trigger events_delete_date_items_on_update
  after update on public.events
  for each row
  when (new.series_id is not null and new.is_cancelled and new.date_cancelled_at is null
        and (not old.is_cancelled or old.date_cancelled_at is not null))
  execute function public.events_delete_date_items();

-- ── Sending the notice ──────────────────────────────────────────────────────
-- Run by send-announcement-pushes on the service key, which bypasses row
-- security, so each matches _org_id on every row it reads and writes.
create function public.event_item_notices_claim(_org_id uuid, _limit integer, _skip uuid[] default '{}')
  returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _open text[] := array['due', 'pushing', 'no_push', 'waiting'];
  _notices jsonb;
begin
  -- What should no longer go is dropped unsent: the date ended, was cancelled
  -- or deleted, or the person left the group or became pending.
  delete from public.event_item_notices n
  using public.event_item_signups s
  where n.org_id = _org_id and n.state = any (_open)
    and s.id = n.signup_id and s.org_id = _org_id
    and (not public.event_item_date_open(s.event_id, s.occurrence_date)
      or not exists (
        select 1
        from public.profiles p
        join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
        where p.id = n.recipient_id and p.org_id = _org_id and gm.group_id = s.group_id
          and p.has_login and p.role <> 'pending')
      -- One day of tries; an email that waits for the daily limit is not a try.
      or (n.state <> 'waiting' and n.created_at + interval '1 day' < pg_catalog.now()));

  with page as (
    select n.signup_id, n.state as was
    from public.event_item_notices n
    where n.org_id = _org_id
      and n.signup_id <> all (_skip)
      and (
        (n.state in ('due', 'no_push')
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        or (n.state = 'waiting' and n.email_after <= pg_catalog.now()
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        -- A firing stopped with the push under way: it may have gone.
        or (n.state = 'pushing' and n.claimed_at < pg_catalog.now() - interval '10 minutes'))
    order by n.created_at, n.signup_id
    limit _limit
    -- Two firings at once never take the same notice.
    for update of n skip locked
  ),
  claimed as (
    update public.event_item_notices n
       set claimed_at = pg_catalog.now(),
           state = case when n.state = 'pushing' then 'no_push' else n.state end
      from page g
     where n.org_id = _org_id and n.signup_id = g.signup_id
    returning n.signup_id, n.recipient_id, n.host_id, n.created_at, g.was
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'signup_id', c.signup_id,
      'recipient_id', p.id,
      'email', p.email,
      'first_name', p.first_name,
      'preferred_name', p.preferred_name,
      'push_on', coalesce(h.push_item_assignments, true),
      'email_on', coalesce(h.email_item_assignments, true),
      'can_push', c.was = 'due',
      'waited', c.was = 'waiting',
      'host_first_name', host.first_name,
      'host_last_name', host.last_name,
      'host_preferred_name', host.preferred_name,
      'item', coalesce(d.name, i.name),
      'event_id', s.event_id,
      'group_id', s.group_id,
      'occurrence_date', s.occurrence_date,
      'title', f.title,
      'location', nullif(pg_catalog.btrim(case when f.edited_id is not null then x.location else e.location end), ''),
      'starts_at', f.starts_at,
      'ends_at', t.ends_at,
      'date_event_id', f.edited_id,
      'repeats', e.recurrence_frequency is not null
    ) order by c.created_at, c.signup_id)
    into _notices
  from claimed c
  join public.event_item_signups s on s.id = c.signup_id and s.org_id = _org_id
  join public.event_items i on i.id = s.item_id and i.org_id = _org_id
  left join public.event_item_dates d
    on d.item_id = i.id and d.org_id = _org_id and d.occurrence_date = s.occurrence_date and not d.is_removed
  join public.events e on e.id = s.event_id and e.org_id = _org_id
  cross join lateral public.event_date_facts(s.event_id, s.occurrence_date) f
  cross join lateral public.event_date_times(s.event_id, s.occurrence_date) t
  left join public.events x on x.id = f.edited_id and x.org_id = _org_id
  join public.profiles p on p.id = c.recipient_id and p.org_id = _org_id
  left join public.profiles host on host.id = c.host_id and host.org_id = _org_id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id;

  return coalesce(_notices, '[]'::jsonb);
end;
$$;

create function public.event_item_notices_mark(
  _org_id uuid, _signup_ids uuid[], _state text, _email_after timestamptz default null)
  returns void
  language sql volatile security invoker set search_path = ''
as $$
  update public.event_item_notices n
     set state = _state,
         email_after = _email_after,
         claimed_at = case when _state = 'pushing' then pg_catalog.now() end
   where n.org_id = _org_id and n.signup_id = any (_signup_ids);
$$;

create function public.event_item_notices_prune(_org_id uuid) returns integer
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _n integer;
begin
  delete from public.event_item_notices n
  where n.org_id = _org_id and n.created_at < pg_catalog.now() - interval '35 days';
  get diagnostics _n = row_count;
  return _n;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.event_item_date_open(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_item_event_hold(uuid) from public, anon, authenticated;
revoke execute on function public.event_item_date_ended(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_items_on(uuid, uuid, date) from public, anon, authenticated;
revoke execute on function public.event_item_place(uuid) from public, anon, authenticated;
revoke execute on function public.event_item_acts_for(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_item_text(text, boolean) from public, anon, authenticated;
revoke execute on function public.event_item_has_other_signup(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_item_household(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_item_signups_admit() from public, anon, authenticated;
revoke execute on function public.event_item_held(uuid, date) from public, anon, authenticated;
revoke execute on function public.event_item_has_ended_date(public.event_items) from public, anon, authenticated;
revoke execute on function public.event_item_keep_ended(public.event_items) from public, anon, authenticated;
revoke execute on function public.event_item_signups_cant_go() from public, anon, authenticated;
revoke execute on function public.event_item_signups_sweep_households(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_item_signups_left_group() from public, anon, authenticated;
revoke execute on function public.event_item_signups_left_household() from public, anon, authenticated;
revoke execute on function public.events_delete_date_items() from public, anon, authenticated;
revoke execute on function public.event_item_notices_claim(uuid, integer, uuid[]) from public, anon, authenticated;
revoke execute on function public.event_item_notices_mark(uuid, uuid[], text, timestamptz) from public, anon, authenticated;
revoke execute on function public.event_item_notices_prune(uuid) from public, anon, authenticated;
grant execute on function public.event_item_notices_claim(uuid, integer, uuid[]) to service_role;
grant execute on function public.event_item_notices_mark(uuid, uuid[], text, timestamptz) to service_role;
grant execute on function public.event_item_notices_prune(uuid) to service_role;

revoke execute on function public.event_items_list(uuid, date) from public, anon;
revoke execute on function public.event_item_assign_choices(uuid, uuid, date) from public, anon;
revoke execute on function public.event_item_sign_up(uuid, date, boolean, text) from public, anon;
revoke execute on function public.event_item_note_set(uuid, text) from public, anon;
revoke execute on function public.event_item_signup_remove(uuid) from public, anon;
revoke execute on function public.event_item_add(uuid, date, text, integer, boolean, boolean, text) from public, anon;
revoke execute on function public.event_item_change(uuid, date, text, integer, boolean) from public, anon;
revoke execute on function public.event_item_delete(uuid, date, boolean, integer) from public, anon;
revoke execute on function public.event_item_signup_count(uuid, date, boolean) from public, anon;
revoke execute on function public.event_item_assign(uuid, date, uuid) from public, anon;
revoke execute on function public.event_members_add_items_set(uuid, boolean) from public, anon;
grant execute on function public.event_items_list(uuid, date) to authenticated;
grant execute on function public.event_item_assign_choices(uuid, uuid, date) to authenticated;
grant execute on function public.event_item_sign_up(uuid, date, boolean, text) to authenticated;
grant execute on function public.event_item_note_set(uuid, text) to authenticated;
grant execute on function public.event_item_signup_remove(uuid) to authenticated;
grant execute on function public.event_item_add(uuid, date, text, integer, boolean, boolean, text) to authenticated;
grant execute on function public.event_item_change(uuid, date, text, integer, boolean) to authenticated;
grant execute on function public.event_item_delete(uuid, date, boolean, integer) to authenticated;
grant execute on function public.event_item_signup_count(uuid, date, boolean) to authenticated;
grant execute on function public.event_item_assign(uuid, date, uuid) to authenticated;
grant execute on function public.event_members_add_items_set(uuid, boolean) to authenticated;

comment on function public.event_dated_tables() is
  'Internal: the tables keyed by event_id and occurrence_date that events_move_dates() carries along. A new table with that key belongs here.';
comment on function public.event_item_date_open(uuid, date) is
  'Internal: whether one date''s list can change: the date is on and has not ended. Granted to nobody.';
comment on function public.event_item_event_hold(uuid) is
  'Internal: holds an event''s row for share until the transaction ends, so event_cancel() and a change to the list take turns. Reads one row by the id its caller took from an org-scoped row. Granted to nobody.';
comment on function public.event_item_date_ended(uuid, date) is
  'Internal: whether one date has ended, by its own times when edited on its own. True for an event that is gone. Granted to nobody.';
comment on function public.event_items_on(uuid, uuid, date) is
  'Internal: the items one date shows, each as that date has it: its own items, and each every-date item whose span the date''s end falls in, unless deleted from that date. Tenant anchor: _org_id, matched on every row. Granted to nobody.';
comment on function public.event_item_place(uuid) is
  'Internal: the one-time event or series a list call is about, for a non-pending member of its group; no row for anyone else. Org resolved from auth.uid() only (app_request_org_id()). Granted to nobody.';
comment on function public.event_item_acts_for(uuid, uuid) is
  'Internal: whether the caller can act for a household on an event of a group: my_household_profile_ids() names them, and the household is their own profiles row''s. Org and household resolved from auth.uid() only (app_request_org_id()). Granted to nobody.';
comment on function public.event_item_text(text, boolean) is
  'Internal: an item''s name or a sign-up''s note, trimmed, null when empty. Raises 22023 when it is longer than 60 characters, more than one line, or empty and required.';
comment on function public.event_item_has_other_signup(uuid, uuid, uuid) is
  'Internal: whether an item has a sign-up that is neither its adder''s own nor their household''s. Tenant anchor: _org_id, matched on every row. Granted to nobody.';
comment on function public.event_item_household(uuid, uuid, uuid, uuid) is
  'Internal: what a household''s sign-up is called: family_name as stored, whether another household with a listed member in the group has the same name, the first names of its adults in the group in the directory''s order, and the first name of who signed it up. Leaves out anyone hidden from the directory or pending. Tenant anchor: _org_id, matched on every row. Granted to nobody.';
comment on function public.event_item_signups_admit() is
  'Trigger: refuses a sign-up on a date that already has the number needed, for every writer. Holds the item''s row until the transaction ends, so two at once take turns. Raises IT001. The item is matched on the new row''s own org_id.';
comment on function public.event_items_list(uuid, date) is
  'One date''s list for a non-pending member of the event''s group; null for anyone else. _event_id is the event, the series or a date''s own row. Each item comes with how many it needs and has. Sign-ups come with names and notes for a host and, while the event shows who is coming, for members; otherwise a member gets only their own and their household''s. Also says whether the list can change, whether members add items, and how the caller''s household is named. Caller from auth.uid(); org from app_request_org_id().';
comment on function public.event_item_assign_choices(uuid, uuid, date) is
  'The non-pending members of the event''s group a host can assign to an item, without anyone already on it in their own name on that date; no rows for anyone can_manage_event() refuses. Caller from auth.uid(); org from app_request_org_id().';
comment on function public.event_item_sign_up(uuid, date, boolean, text) is
  'Puts the caller, or with _for_household their household, on an item on one date, with an optional note. For a non-pending member of the event''s group; for a household, anyone who can answer the event for it. Changes no answer. A repeat returns the sign-up already there. Raises 42501 (not allowed), IT001 (full), IT003 (the date ended or is cancelled) or 22023. Tenant anchor: the event_items row found under app_request_org_id(); every row written carries its org_id.';
comment on function public.event_item_note_set(uuid, text) is
  'Changes the note of the caller''s own sign-up, or of their household''s for anyone who can answer the event for it. Never a host as host. Raises 42501, IT003 or 22023. Tenant anchor: the event_item_signups row found under app_request_org_id().';
comment on function public.event_item_signup_remove(uuid) is
  'Takes a sign-up off its item: the person on it, anyone who can answer the event for its household, or someone can_manage_event() allows. Does nothing for one that is gone. Raises 42501 or IT003. Tenant anchor: the event_item_signups row found under app_request_org_id().';
comment on function public.event_item_add(uuid, date, text, integer, boolean, boolean, text) is
  'Adds an item to one date, or with _every_date to every date of a repeating event. A host adds any item. A member adds one only while the event lets members add items: for this date, needing 1, with the member or their household signed up on it. Returns the item''s id. Raises 42501, IT003 or 22023. Tenant anchor: the events row found under app_request_org_id(); every row written carries its org_id.';
comment on function public.event_item_held(uuid, date) is
  'Internal: locks the item a change or delete is about and returns it with what the date shows, for someone can_manage_event() allows or the member who added it while nobody else is on it. Raises 42501, IT003 or 22023. Tenant anchor: the event_items row found under app_request_org_id(). Granted to nobody.';
comment on function public.event_item_has_ended_date(public.event_items) is
  'Internal: whether a date the every-date item was on has ended. Reads only rows of the item''s own org_id. Granted to nobody.';
comment on function public.event_item_keep_ended(public.event_items) is
  'Internal: moves what the ended dates hold of an every-date item to a closed copy, so a change for every date leaves them as they were. Writes only rows of the item''s own org_id. Granted to nobody.';
comment on function public.event_item_change(uuid, date, text, integer, boolean) is
  'Changes an item''s name and number needed: for one date, or with _every_date for each date of an every-date item that has not ended and is not on its own, cancelled dates included. Dates that have ended keep the item as it was. For someone can_manage_event() allows; the member who added an item can rename it while nobody else is on it. Raises 42501, IT003, 22023, or IT002 when a date would have more sign-ups than needed, with DETAIL {"count", "date"}: the first such date, or null for one date. Tenant anchor: the event_items row found under app_request_org_id().';
comment on function public.event_item_delete(uuid, date, boolean, integer) is
  'Deletes an item with its sign-ups: from one date, or with _every_date from each date of an every-date item that has not ended, a date where it is on its own included. Dates that have ended keep it. Deleted from one date, it does not come back to that date. _seen is how many sign-ups the caller was told it would remove. Same callers as event_item_change(). Raises 42501, IT003, 22023, or IT004 when it would remove more than _seen. Tenant anchor: the event_items row found under app_request_org_id().';
comment on function public.event_item_signup_count(uuid, date, boolean) is
  'How many sign-ups a delete would remove: on one date, or with _every_date on every date that has not ended. For someone can_manage_event() allows and the member who added the item. Raises 42501. Tenant anchor: the event_items row found under app_request_org_id().';
comment on function public.event_item_assign(uuid, date, uuid) is
  'A host puts a non-pending member of the event''s group on an item in that person''s own name, account or not. Owes the person one notice when they have an account and are not the caller. A repeat for someone already on it changes nothing and owes nothing. Raises 42501, IT001, IT003 or 22023. Tenant anchor: the event_items row found under app_request_org_id(); the person must be in that org and group.';
comment on function public.event_members_add_items_set(uuid, boolean) is
  'Turns "Let members add their own items" on or off for an event, for someone can_manage_event() allows. Raises 42501. Tenant anchor: the events row found under app_request_org_id().';
comment on function public.event_item_signups_cant_go() is
  'Trigger on rsvps, after an answer becomes Can''t go: deletes that person''s own sign-ups for the date, and their household''s once nobody who can act for it is Going or Maybe. SECURITY DEFINER because no client writes event_item_signups; every row is matched on the answer''s own org_id.';
comment on function public.event_item_signups_sweep_households(uuid, uuid, uuid) is
  'Internal: deletes, for dates that have not ended, the sign-ups of households with nobody left in the group. Tenant anchor: _org_id, matched on every row. Granted to nobody.';
comment on function public.event_item_signups_left_group() is
  'Trigger on group_members, after someone leaves a group: deletes their own sign-ups in it for dates that have not ended, and those of a household with nobody left in it. SECURITY DEFINER because no client writes event_item_signups; every row is matched on the membership''s own org_id.';
comment on function public.event_item_signups_left_household() is
  'Trigger on profiles, after someone leaves a household: deletes that household''s sign-ups, for dates that have not ended, in each group it has nobody left in. SECURITY DEFINER because no client writes event_item_signups; every row is matched on the profile''s own org_id.';
comment on function public.events_delete_date_items() is
  'Trigger on events, after one date is deleted by any app version: deletes that date''s sign-ups, its own versions of every-date items and its own items. SECURITY DEFINER because no client writes these tables; the event and org_id are the row''s own.';
comment on function public.event_item_notices_claim(uuid, integer, uuid[]) is
  'Hands a firing the next assignment notices of one church, with each person''s choices and the item, event and date as they are now. First drops those that should no longer go: the date ended, was cancelled or deleted, the person left the group, became pending or has no account, or a day of tries ran out. Tenant anchor: _org_id, matched on every row. service_role only.';
comment on function public.event_item_notices_mark(uuid, uuid[], text, timestamptz) is
  'Writes down what became of these assignment notices. Tenant anchor: the _org_id predicate. service_role only.';
comment on function public.event_item_notices_prune(uuid) is
  'Deletes one church''s assignment notices made over 35 days ago. Tenant anchor: the _org_id predicate. service_role only.';

-- ── Linking an account ──────────────────────────────────────────────────────
-- As before, and the account takes the items a host assigned the member.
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

  -- A copied membership is not a new join: it takes the member's date, or none.
  perform pg_catalog.set_config('app.member_since_copy', 'on', true);
  with added as (
    insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
    select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
    from public.group_members gm
    where gm.org_id = _org and gm.profile_id = _member
    on conflict on constraint group_members_group_profile_key do nothing
    returning id, group_id
  )
  insert into public.group_member_since
    (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by, changed_at)
  select a.id, a.group_id, _org, s.since_year, s.since_month, s.since_day, s.origin, s.changed_by, s.changed_at
  from added a
  join public.group_members mine
    on mine.org_id = _org and mine.profile_id = _member and mine.group_id = a.group_id
  join public.group_member_since s on s.group_member_id = mine.id and s.org_id = _org;
  perform pg_catalog.set_config('app.member_since_copy', '', true);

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

  -- A sign-up a host gave the member becomes the account's. Where both are on
  -- one item and date, the account's own stays and the member's goes with them.
  update public.event_item_signups s
     set profile_id = _account
   where s.org_id = _org and s.profile_id = _member
     and not exists (
       select 1 from public.event_item_signups own
       where own.org_id = _org and own.item_id = s.item_id
         and own.occurrence_date = s.occurrence_date and own.profile_id = _account);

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

  -- After the co-host rows, which make the account a host. Where it is not one,
  -- the event is left with no contact, as the delete below would leave it.
  update public.events e
     set contact_profile_id = case when public.event_contact_is_host(e.id, _account) then _account end
   where e.org_id = _org and e.contact_profile_id = _member;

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

comment on function public.member_without_account_link_confirm(text, uuid) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies with their food needs and choices, co-host places except on an event the account made, sign-ups on event items, and class teaching move to the account, keeping one row where both hold the same one, with the member''s Member since in each group the account was not already in, and the member without an account is deleted. An event whose contact on the day was the member keeps the account as its contact where the account is one of its hosts. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';
