-- The person adding an event can tell its group: each member gets one
-- invitation, a push or else an email, sent by send-announcement-pushes. Each
-- person also gets a Push and an Email choice for it. Additive: event_add() is
-- as it was, so an installed app version adds an event and tells nobody.

-- ── The choice for new events ───────────────────────────────────────────────
alter table public.notification_choices
  add column push_new_events boolean not null default true,
  add column email_new_events boolean not null default true;

comment on column public.notification_choices.push_new_events is
  'Push for the invitation to a new event, on every phone of the person. Nothing mirrors it, and register_push_device() never writes it.';
comment on column public.notification_choices.email_new_events is
  'Email for the invitation to a new event, sent only when no push reached the person.';

grant update (push_new_events, email_new_events) on public.notification_choices to authenticated;

-- Someone with every event switch of a channel off starts with that channel
-- off here too, which also covers the people the earlier backfill started off.
-- A function so the test can run it on rows set back; drop it once a release
-- has run on this migration.
create function private.notification_new_events_backfill() returns integer
  language plpgsql
  set search_path = ''
as $$
declare
  _n integer;
begin
  update public.notification_choices c
     set push_new_events = c.push_new_events and e.push_on,
         email_new_events = c.email_new_events and e.email_on
    from public.notification_choices x
   cross join lateral (
     select x.push_reminders or x.push_requests or x.push_changes or x.push_host_messages or x.push_answers as push_on,
            x.email_reminders or x.email_requests or x.email_changes or x.email_host_messages or x.email_answers as email_on
   ) e
   where x.profile_id = c.profile_id and x.org_id = c.org_id
     and not (e.push_on and e.email_on);
  get diagnostics _n = row_count;
  return _n;
end;
$$;

revoke all on function private.notification_new_events_backfill() from public;

select private.notification_new_events_backfill();

-- ── One invitation for one event ────────────────────────────────────────────
create table public.event_invitations (
  event_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  added_by uuid,
  created_at timestamptz not null default now(),
  listed_at timestamptz,
  finished_at timestamptz,
  constraint event_invitations_org_key unique (event_id, org_id),
  constraint event_invitations_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_invitations_added_by_fkey
    foreign key (added_by, org_id) references public.profiles (id, org_id) on delete set null (added_by)
);

create index event_invitations_org_id_idx on public.event_invitations (org_id);
create index event_invitations_added_by_idx on public.event_invitations (added_by, org_id);
create index event_invitations_open_idx on public.event_invitations (org_id, created_at) where finished_at is null;

comment on table public.event_invitations is
  'An event whose group is told about it once. Written only by events_start_invitation() when the event is added, and kept for as long as the event, so an event never gets a second. No client role reads or writes it.';
comment on column public.event_invitations.added_by is
  'Who added the event, and so gets no invitation. Null once that person is deleted.';
comment on column public.event_invitations.listed_at is
  'When the people were fixed, on the job''s first pass. Someone who joins the group later gets none.';
comment on column public.event_invitations.finished_at is
  'Set once nobody is left to send to.';

alter table public.event_invitations enable row level security;
revoke all on public.event_invitations from anon, authenticated;

create policy "org isolation" on public.event_invitations
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Who it goes to ──────────────────────────────────────────────────────────
create table public.event_invitation_people (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  profile_id uuid not null,
  state text not null default 'due'
    constraint event_invitation_people_state_check
      check (state in ('due', 'pushing', 'pushed', 'no_push', 'waiting', 'emailed', 'none', 'lapsed')),
  claimed_at timestamptz,
  email_after timestamptz,
  primary key (event_id, profile_id),
  constraint event_invitation_people_invitation_fkey
    foreign key (event_id, org_id) references public.event_invitations (event_id, org_id) on delete cascade,
  constraint event_invitation_people_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_invitation_people_org_id_idx on public.event_invitation_people (org_id);
create index event_invitation_people_event_idx on public.event_invitation_people (event_id, org_id);
create index event_invitation_people_profile_idx on public.event_invitation_people (profile_id, org_id);

comment on table public.event_invitation_people is
  'One person an invitation goes to, and what became of it. No client role reads or writes it, and no function tells a host or a church admin who is in it. Kept until the event or the person is deleted, and gone with either.';
comment on column public.event_invitation_people.state is
  'due: nothing tried yet. pushing: written just before a push goes, so a firing that stops there never pushes again. pushed and emailed: it went. no_push: a push reached nobody or its result is unknown, or an email may have gone, so only the email is left. waiting: the email waits for the daily limit, until email_after. none: the person''s switches and address leave nothing to send. lapsed: the event started, its first date was cancelled or deleted, the person left the group or became pending, or the one day of tries ran out.';
comment on column public.event_invitation_people.claimed_at is
  'Set while a firing is working on the row; a claim older than 10 minutes is taken again.';

alter table public.event_invitation_people enable row level security;
revoke all on public.event_invitation_people from anon, authenticated;

create policy "org isolation" on public.event_invitation_people
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Adding an event and telling its group ───────────────────────────────────
-- Only a new event's insert can start an invitation. event_add() updates on a
-- second save of the same id, and a date saved on its own or made by a restore
-- carries series_id, so none of those fires this.
create function public.events_start_invitation() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if nullif(pg_catalog.current_setting('app.event_tell_group', true), '') is distinct from new.id::text
     or auth.uid() is null
     or new.start_time <= pg_catalog.now()
     or new.is_cancelled or new.event_cancelled_at is not null then
    return null;
  end if;
  insert into public.event_invitations (event_id, org_id, added_by)
  values (new.id, new.org_id, auth.uid())
  on conflict (event_id) do nothing;
  return null;
end;
$$;

create trigger events_start_invitation
  after insert on public.events
  for each row
  when (new.series_id is null)
  execute function public.events_start_invitation();

create function public.event_add_and_tell(_event jsonb, _questions jsonb, _tell_group boolean) returns void
  language plpgsql security invoker set search_path = ''
as $$
begin
  if _tell_group then
    perform pg_catalog.set_config('app.event_tell_group', ((_event ->> 'id')::uuid)::text, true);
  end if;
  perform public.event_add(_event, _questions);
  perform pg_catalog.set_config('app.event_tell_group', '', true);
end;
$$;

-- ── Sending ─────────────────────────────────────────────────────────────────
-- Run by send-announcement-pushes on the service key, which bypasses row
-- security, so each matches _org_id on every row it reads and writes.
create function public.event_invitations_open(_org_id uuid) returns setof uuid
  language sql stable security invoker set search_path = ''
as $$
  select i.event_id
  from public.event_invitations i
  where i.org_id = _org_id and i.finished_at is null
  order by i.created_at, i.event_id;
$$;

create function public.event_invitation_claim(_org_id uuid, _event_id uuid, _limit integer, _skip_profiles uuid[] default '{}')
  returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _held public.event_invitations;
  _facts record;
  _asking boolean;
  _people jsonb;
begin
  -- Locked, so two firings at once take turns.
  select i.* into _held
  from public.event_invitations i
  where i.event_id = _event_id and i.org_id = _org_id
  for update;
  if not found then
    raise exception 'event invitation claim rejected: event % has no invitation in org %', _event_id, _org_id
      using errcode = 'ER001';
  end if;
  if _held.finished_at is not null then
    return null;
  end if;

  -- The first date, which may have a row of its own with its own time. One
  -- statement, so an edit committing meanwhile cannot pair the old day with the
  -- new event and read as a date that is not held.
  select e.group_id, e.recurrence_frequency, e.recurrence_interval, y.day,
      f.org_id, f.title, f.starts_at, f.is_held, f.rsvps_on, f.reply_by, f.edited_id,
      case when f.edited_id is not null then d.location else e.location end as location
    into _facts
  from public.events e
  join public.organizations o on o.id = e.org_id
  cross join lateral (select (e.start_time at time zone o.timezone)::date as day) y
  cross join lateral public.event_date_facts(e.id, y.day) f
  left join public.events d on d.id = f.edited_id and d.org_id = _org_id
  where e.id = _event_id and e.org_id = _org_id;

  if _facts.org_id is distinct from _org_id
     or not coalesce(_facts.is_held, false) or _facts.starts_at <= pg_catalog.now()
     or (_held.listed_at is null and _held.created_at + interval '1 day' < pg_catalog.now()) then
    update public.event_invitation_people x
       set state = 'lapsed', claimed_at = null
     where x.org_id = _org_id and x.event_id = _event_id
       and x.state in ('due', 'pushing', 'no_push', 'waiting');
    update public.event_invitations i
       set finished_at = pg_catalog.now()
     where i.event_id = _event_id and i.org_id = _org_id;
    return null;
  end if;

  if _held.listed_at is null then
    insert into public.event_invitation_people (org_id, event_id, profile_id)
    select _org_id, _event_id, p.id
    from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = _org_id
    where gm.org_id = _org_id and gm.group_id = _facts.group_id
      and p.has_login and p.role <> 'pending'
      and p.id is distinct from _held.added_by
    on conflict do nothing;
    update public.event_invitations i
       set listed_at = pg_catalog.now()
     where i.event_id = _event_id and i.org_id = _org_id;
  end if;

  -- Whoever left the group or became pending since the list was made.
  update public.event_invitation_people x
     set state = 'lapsed', claimed_at = null
   where x.org_id = _org_id and x.event_id = _event_id
     and x.state in ('due', 'pushing', 'no_push', 'waiting')
     and not exists (
       select 1
       from public.group_members gm
       join public.profiles p on p.id = gm.profile_id and p.org_id = _org_id
       where gm.org_id = _org_id and gm.group_id = _facts.group_id
         and gm.profile_id = x.profile_id and p.has_login and p.role <> 'pending');

  -- One day of tries; an email that waits for the daily limit is not a try.
  if _held.created_at + interval '1 day' < pg_catalog.now() then
    update public.event_invitation_people x
       set state = 'lapsed', claimed_at = null
     where x.org_id = _org_id and x.event_id = _event_id
       and x.state in ('due', 'pushing', 'no_push');
  end if;

  _asking := coalesce(_facts.rsvps_on, false)
    and (_facts.reply_by is null or _facts.reply_by > pg_catalog.now());
  with page as (
    select x.profile_id, x.state as was
    from public.event_invitation_people x
    where x.org_id = _org_id and x.event_id = _event_id
      and x.profile_id <> all (_skip_profiles)
      and (
        (x.state in ('due', 'no_push')
          and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes'))
        or (x.state = 'waiting' and x.email_after <= pg_catalog.now()
          and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes'))
        -- A firing stopped with the push under way: it may have gone.
        or (x.state = 'pushing' and x.claimed_at < pg_catalog.now() - interval '10 minutes'))
    order by x.profile_id
    limit _limit
  ),
  claimed as (
    update public.event_invitation_people x
       set claimed_at = pg_catalog.now(),
           state = case when x.state = 'pushing' then 'no_push' else x.state end
      from page g
     where x.org_id = _org_id and x.event_id = _event_id and x.profile_id = g.profile_id
    returning x.profile_id, g.was
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'profile_id', p.id,
      'email', p.email,
      'first_name', p.first_name,
      'preferred_name', p.preferred_name,
      'push_on', coalesce(h.push_new_events, true),
      'email_on', coalesce(h.email_new_events, true),
      'can_push', c.was = 'due',
      'waited', c.was = 'waiting',
      'about', case when _asking then coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', s.id, 'name', s.name) order by s.name, s.id)
        from (
          select k.id,
            coalesce(nullif(pg_catalog.btrim(k.preferred_name), ''), nullif(pg_catalog.btrim(k.first_name), '')) as name
          from public.profiles k
          join public.group_members gm
            on gm.org_id = _org_id and gm.group_id = _facts.group_id and gm.profile_id = k.id
          where k.org_id = _org_id and k.family_id = p.family_id
            and not k.has_login and k.role <> 'pending'
            and not exists (
              select 1 from public.rsvps r
              where r.org_id = _org_id and r.event_id = _event_id
                and r.occurrence_date = _facts.day and r.user_id = k.id)
            and not exists (
              select 1 from public.event_series_answers a
              where a.org_id = _org_id and a.event_id = _event_id and a.profile_id = k.id)
        ) s), '[]'::jsonb) else '[]'::jsonb end
    ) order by p.id)
    into _people
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id;

  if _people is null then
    if not exists (
      select 1 from public.event_invitation_people x
      where x.org_id = _org_id and x.event_id = _event_id
        and x.state in ('due', 'pushing', 'no_push', 'waiting')
    ) then
      update public.event_invitations i
         set finished_at = pg_catalog.now()
       where i.event_id = _event_id and i.org_id = _org_id;
    end if;
    return null;
  end if;

  return pg_catalog.jsonb_build_object(
    'event', pg_catalog.jsonb_build_object(
      'id', _event_id,
      'group_id', _facts.group_id,
      'group_name', (select g.name from public.groups g where g.id = _facts.group_id and g.org_id = _org_id),
      'title', _facts.title,
      'location', nullif(pg_catalog.btrim(_facts.location), ''),
      'starts_at', _facts.starts_at,
      'date_event_id', _facts.edited_id,
      'asks', _asking,
      'reply_by', case when _asking then _facts.reply_by end,
      'recurrence_frequency', _facts.recurrence_frequency,
      'recurrence_interval', _facts.recurrence_interval),
    'people', _people);
end;
$$;

create function public.event_invitation_mark(
  _org_id uuid, _event_id uuid, _profile_ids uuid[], _state text, _email_after timestamptz default null)
  returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
begin
  update public.event_invitation_people x
     set state = _state,
         email_after = _email_after,
         claimed_at = case when _state = 'pushing' then pg_catalog.now() end
   where x.org_id = _org_id and x.event_id = _event_id and x.profile_id = any (_profile_ids);
  -- A push whose receipt came back bad reopens a person after the last claim.
  if found and _state in ('due', 'pushing', 'no_push', 'waiting') then
    update public.event_invitations i
       set finished_at = null
     where i.event_id = _event_id and i.org_id = _org_id and i.finished_at is not null;
  end if;
end;
$$;

revoke execute on function public.events_start_invitation() from public, anon, authenticated;
revoke execute on function public.event_add_and_tell(jsonb, jsonb, boolean) from public, anon;
revoke execute on function public.event_invitations_open(uuid) from public, anon, authenticated;
revoke execute on function public.event_invitation_claim(uuid, uuid, integer, uuid[]) from public, anon, authenticated;
revoke execute on function public.event_invitation_mark(uuid, uuid, uuid[], text, timestamptz) from public, anon, authenticated;
grant execute on function public.event_add_and_tell(jsonb, jsonb, boolean) to authenticated;
grant execute on function public.event_invitations_open(uuid) to service_role;
grant execute on function public.event_invitation_claim(uuid, uuid, integer, uuid[]) to service_role;
grant execute on function public.event_invitation_mark(uuid, uuid, uuid[], text, timestamptz) to service_role;

comment on function public.events_start_invitation() is
  'Trigger: starts the one invitation of a new event, when event_add_and_tell() named this event in app.event_tell_group, the start is still to come and someone is signed in. It fires only on an insert the events policies already allowed, so only a person who can add the event causes one. SECURITY DEFINER because no client role may write event_invitations. Tenant anchor: the inserted events row''s own org_id, and auth.uid() for who added it.';
comment on function public.event_add_and_tell(jsonb, jsonb, boolean) is
  'event_add(), and with _tell_group the event''s group is told about it once. SECURITY INVOKER: the events policies decide who may add. A second call for the same event tells nobody again. Tenant anchor: the caller''s own row security.';
comment on function public.event_invitations_open(uuid) is
  'The events with an invitation still to send. Tenant anchor: the _org_id predicate. service_role only.';
comment on function public.event_invitation_claim(uuid, uuid, integer, uuid[]) is
  'Hands a firing the next people to invite, with their choices as they are now, the household members without an account each is told about, and the event''s first date as it is now. Fixes the list of people on its first call. Closes the invitation when the first date has started, was cancelled or was deleted. Null when nobody is due. Tenant anchor: the invitation row must carry _org_id, which every row read and written then matches; raises ER001 otherwise. service_role only.';
comment on function public.event_invitation_mark(uuid, uuid, uuid[], text, timestamptz) is
  'Writes down what became of an invitation for these people. Tenant anchor: the _org_id predicate. service_role only.';
