-- Members who have not answered an event date are asked to, each kind of event
-- notice has a Push and an Email choice of the person's own, and the job pushes
-- first and emails only the people a push did not reach. Additive: installed
-- app versions keep reading and writing the switches they know, and the
-- triggers below keep both sides equal.

-- ── What each person wants, and how ─────────────────────────────────────────
-- A table of its own rather than columns on profiles, because the people of a
-- group can read each other's profile rows.
create table public.notification_choices (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid primary key,
  push_reminders boolean not null default true,
  email_reminders boolean not null default false,
  push_requests boolean not null default true,
  email_requests boolean not null default false,
  push_changes boolean not null default true,
  email_changes boolean not null default true,
  push_host_messages boolean not null default true,
  email_host_messages boolean not null default true,
  push_answers boolean not null default true,
  email_answers boolean not null default false,
  push_announcements boolean not null default true,
  constraint notification_choices_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index notification_choices_org_id_idx on public.notification_choices (org_id);

comment on table public.notification_choices is
  'One person''s Push and Email choice for each kind of notice, for every phone of theirs. Made with the profile and gone with it. Only the person reads and changes it. The email choices for announcements, serving and Supper club are columns on profiles.';

alter table public.notification_choices enable row level security;

create policy "org isolation" on public.notification_choices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People read their own choices" on public.notification_choices
  for select to authenticated
  using (profile_id = (select auth.uid()));

create policy "People change their own choices" on public.notification_choices
  for update to authenticated
  using      (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

revoke all on public.notification_choices from anon, authenticated;
grant select on public.notification_choices to authenticated;
grant update (
  push_reminders, email_reminders, push_requests, email_requests, push_changes, email_changes,
  push_host_messages, email_host_messages, push_answers, email_answers, push_announcements
) on public.notification_choices to authenticated;

-- ── Choices people made before ──────────────────────────────────────────────
-- Someone who turned an old switch off starts with every event switch of that
-- channel off; everyone else gets the starting values. A person without an
-- account had email_event_reminders turned off for them, which is not a choice.
-- A function so the test can run it on rows set back to the old state; drop it
-- once a release has run on this migration.
create function private.notification_choices_backfill() returns integer
  language plpgsql
  set search_path = ''
as $$
declare
  _n integer;
begin
  insert into public.notification_choices (
    org_id, profile_id,
    push_reminders, push_requests, push_changes, push_host_messages, push_answers,
    email_reminders, email_requests, email_changes, email_host_messages, email_answers,
    push_announcements
  )
  select p.org_id, p.id,
    d.events, d.events, d.events, d.events, d.events,
    false, false, e.on_before, e.on_before, false,
    d.announcements
  from public.profiles p
  cross join lateral (
    select p.email_event_reminders or not p.has_login as on_before
  ) e
  cross join lateral (
    select coalesce(bool_and(v.event_reminders), true) as events,
           coalesce(bool_and(v.announcements), true) as announcements
    from public.push_devices v
    where v.profile_id = p.id and v.org_id = p.org_id
  ) d
  on conflict (profile_id) do nothing;
  get diagnostics _n = row_count;

  update public.profiles p
     set email_event_reminders = c.email_reminders
    from public.notification_choices c
   where c.profile_id = p.id and c.org_id = p.org_id
     and p.email_event_reminders is distinct from c.email_reminders;

  update public.push_devices v
     set event_reminders = c.push_reminders,
         announcements = c.push_announcements
    from public.notification_choices c
   where c.profile_id = v.profile_id and c.org_id = v.org_id
     and (v.event_reminders, v.announcements) is distinct from (c.push_reminders, c.push_announcements);

  return _n;
end;
$$;

revoke all on function private.notification_choices_backfill() from public;

select private.notification_choices_backfill();

alter table public.profiles alter column email_event_reminders set default false;

-- ── Old switches and new choices, kept equal ────────────────────────────────
-- Each write is skipped when both sides already agree, which is what ends the
-- round trip between a table and its mirror.
create function public.notification_choices_start() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.notification_choices (org_id, profile_id, email_reminders)
  values (new.org_id, new.id, new.email_event_reminders)
  on conflict (profile_id) do nothing;
  return null;
end;
$$;

create trigger profiles_start_notification_choices
  after insert on public.profiles
  for each row execute function public.notification_choices_start();

create function public.notification_choices_from_profile() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  update public.notification_choices c
     set email_reminders = new.email_event_reminders
   where c.profile_id = new.id and c.org_id = new.org_id
     and c.email_reminders is distinct from new.email_event_reminders;
  return null;
end;
$$;

create trigger profiles_mirror_event_reminders
  after update of email_event_reminders on public.profiles
  for each row
  when (old.email_event_reminders is distinct from new.email_event_reminders)
  execute function public.notification_choices_from_profile();

-- A save to a phone or a profile locks its own row and then, through the
-- triggers, the person's choices; a save to the choices goes the other way
-- round. Taking the choices first, before any row is locked, keeps one order.
create function public.notification_choices_lock() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform 1
  from public.notification_choices c
  where c.profile_id = (select auth.uid()) and c.org_id = (select public.app_request_org_id())
  for update;
  return null;
end;
$$;

create trigger profiles_lock_notification_choices
  before update of email_event_reminders on public.profiles
  for each statement execute function public.notification_choices_lock();

create trigger push_devices_lock_choices
  before update of event_reminders, announcements on public.push_devices
  for each statement execute function public.notification_choices_lock();

-- A phone that moves to another person takes that person's choices in
-- register_push_device(), so only a change under the same owner is a choice.
create function public.notification_choices_from_phone() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.event_reminders is distinct from old.event_reminders then
    update public.notification_choices c
       set push_reminders = new.event_reminders
     where c.profile_id = new.profile_id and c.org_id = new.org_id
       and c.push_reminders is distinct from new.event_reminders;
  end if;
  if new.announcements is distinct from old.announcements then
    update public.notification_choices c
       set push_announcements = new.announcements
     where c.profile_id = new.profile_id and c.org_id = new.org_id
       and c.push_announcements is distinct from new.announcements;
  end if;
  return null;
end;
$$;

create trigger push_devices_mirror_choices
  after update of event_reminders, announcements on public.push_devices
  for each row
  when (old.profile_id = new.profile_id
        and (old.event_reminders, old.announcements) is distinct from (new.event_reminders, new.announcements))
  execute function public.notification_choices_from_phone();

create function public.notification_choices_mirror() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.email_reminders is distinct from old.email_reminders then
    update public.profiles p
       set email_event_reminders = new.email_reminders
     where p.id = new.profile_id and p.org_id = new.org_id
       and p.email_event_reminders is distinct from new.email_reminders;
  end if;
  if (new.push_reminders, new.push_announcements) is distinct from (old.push_reminders, old.push_announcements) then
    update public.push_devices v
       set event_reminders = new.push_reminders,
           announcements = new.push_announcements
     where v.profile_id = new.profile_id and v.org_id = new.org_id
       and (v.event_reminders, v.announcements) is distinct from (new.push_reminders, new.push_announcements);
  end if;
  return null;
end;
$$;

create trigger notification_choices_mirror
  after update on public.notification_choices
  for each row execute function public.notification_choices_mirror();

revoke execute on function public.notification_choices_lock() from public, anon, authenticated;
revoke execute on function public.notification_choices_start() from public, anon, authenticated;
revoke execute on function public.notification_choices_from_profile() from public, anon, authenticated;
revoke execute on function public.notification_choices_from_phone() from public, anon, authenticated;
revoke execute on function public.notification_choices_mirror() from public, anon, authenticated;

comment on function public.notification_choices_lock() is
  'Trigger: locks the caller''s own notification choices before a statement that writes the old switches. Tenant anchor: auth.uid() and app_request_org_id(); it locks nothing without a signed-in caller.';
comment on function public.notification_choices_start() is
  'Trigger: gives a new profile its row of notification choices. SECURITY DEFINER because no client may insert one. Tenant anchor: the new profiles row''s own id and org_id.';
comment on function public.notification_choices_from_profile() is
  'Trigger: copies profiles.email_event_reminders, which installed app versions write, to the person''s Email choice for reminders. SECURITY DEFINER so it runs whoever wrote the row; profiles_own_event_reminders() already limits that to the person. Tenant anchor: the changed profiles row''s own id and org_id.';
comment on function public.notification_choices_from_phone() is
  'Trigger: copies the two switches installed app versions write on a phone to the person''s Push choices. Tenant anchor: the changed push_devices row''s own profile_id and org_id.';
comment on function public.notification_choices_mirror() is
  'Trigger: copies a person''s choices to the columns installed app versions read, on their profile and on each phone of theirs. SECURITY DEFINER because the profiles policies do not cover every column a trigger writes. Tenant anchor: the changed notification_choices row''s own profile_id and org_id.';

comment on column public.profiles.email_event_reminders is
  'Deprecated: use notification_choices.email_reminders, which this mirrors. Remove once no supported app version reads or writes it.';
comment on column public.push_devices.event_reminders is
  'Deprecated: use notification_choices.push_reminders, which this mirrors on every phone of the person. Remove once no supported app version reads or writes it.';
comment on column public.push_devices.announcements is
  'Deprecated: use notification_choices.push_announcements, which this mirrors on every phone of the person. Remove once no supported app version reads or writes it.';

-- ── A phone with notifications off ──────────────────────────────────────────
-- Paused rather than deleted, because deleting would lose the phone's own
-- choice for messages.
alter table public.push_devices
  add column is_paused boolean not null default false;

comment on column public.push_devices.is_paused is
  'True while the phone''s own setting blocks notifications, so nothing is pushed to it. The app sets it when it opens with notifications off; register_push_device() clears it.';

grant update (is_paused) on public.push_devices to authenticated;

create or replace function public.register_push_device(p_token text, p_platform text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _profile uuid := auth.uid();
  _org uuid;
  _reminders boolean;
  _announcements boolean;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  -- Locked, so a choice changed at the same moment waits and then reaches this phone too.
  select c.push_reminders, c.push_announcements into _reminders, _announcements
  from public.notification_choices c
  where c.profile_id = _profile and c.org_id = _org
  for update;

  insert into public.push_devices (org_id, profile_id, expo_push_token, platform, event_reminders, announcements)
  values (_org, _profile, p_token, p_platform, coalesce(_reminders, true), coalesce(_announcements, true))
  on conflict (expo_push_token) do update
    set org_id = excluded.org_id,
        profile_id = excluded.profile_id,
        platform = excluded.platform,
        last_seen_at = now(),
        is_paused = false,
        event_reminders = excluded.event_reminders,
        announcements = excluded.announcements,
        messages = case when push_devices.profile_id = excluded.profile_id
                        then push_devices.messages else true end,
        created_at = case when push_devices.profile_id = excluded.profile_id
                          then push_devices.created_at else now() end;
end;
$$;

-- As in 20261222000000_member_account_requests.sql, without turning event
-- reminder emails on: a new account keeps the starting values.
create or replace function public.member_account_invite_complete(_request_id uuid, _org_id uuid, _claim uuid)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
begin
  -- The member is locked before the request, the order
  -- member_without_account_invite() takes them in, so the two cannot wait on
  -- each other.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite')
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite'
  for update;
  if not found or _row.claim_id is distinct from _claim then
    raise exception 'member invite completion rejected: no such held request' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    return;
  end if;
  if _row.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'member invite completion rejected: the request has expired' using errcode = 'MC001';
  end if;

  -- Supper club email was off only because the person could not sign in to
  -- turn it on.
  update public.profiles p
     set has_login = true,
         email_supper_club = true
   where p.id = _row.member_id
     and p.org_id = _row.org_id
     and p.has_login = false
     and lower(p.email) = lower(_row.email);
  if not found then
    raise exception 'member invite completion rejected: the member is gone or has another address'
      using errcode = 'MC001';
  end if;

  update public.member_account_requests r
     set used_at = pg_catalog.now()
   where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;

-- ── The sent record, for two messages a date ────────────────────────────────
-- kind is which list the row belongs to. With no reply-by date one 'reminder'
-- list holds everyone, and an empty 'request' pass beside it says the date's
-- requests are handled.
alter table public.event_reminder_sends
  drop constraint event_reminder_sends_pass_fkey,
  drop constraint event_reminder_sends_pkey;
alter table public.event_reminder_passes
  drop constraint event_reminder_passes_event_id_occurrence_date_org_id_key,
  drop constraint event_reminder_passes_pkey;

alter table public.event_reminder_passes
  add column kind text not null default 'reminder'
    constraint event_reminder_passes_kind_check check (kind in ('reminder', 'request')),
  add primary key (event_id, occurrence_date, kind),
  add constraint event_reminder_passes_org_key unique (event_id, occurrence_date, kind, org_id);

alter table public.event_reminder_sends
  add column kind text not null default 'reminder'
    constraint event_reminder_sends_kind_check check (kind in ('reminder', 'request')),
  add column message text not null default 'reminder'
    constraint event_reminder_sends_message_check check (message in ('reminder', 'request', 'household', 'subject')),
  add column pushed_at timestamptz,
  add primary key (event_id, occurrence_date, kind, profile_id),
  add constraint event_reminder_sends_pass_fkey
    foreign key (event_id, occurrence_date, kind, org_id)
    references public.event_reminder_passes (event_id, occurrence_date, kind, org_id) on delete cascade;

comment on table public.event_reminder_passes is
  'One list of people for one event date: kind ''reminder'' or ''request''. Its existence means that message is handled for the date. Read and written by the service key only; deleted with the event, and by the nightly job after its retention.';
comment on table public.event_reminder_sends is
  'One person in a pass, fixed when it starts. Read and written by the service key only; goes with its pass and with the person.';
comment on column public.event_reminder_sends.message is
  'What the person was listed for: an event reminder, a request to answer, or household, told only about someone else. subject is a person without an account who has not answered: never sent anything, but named to their household while they are listed.';
comment on column public.event_reminder_sends.claimed_at is 'Set while a firing is working on the row.';
comment on column public.event_reminder_sends.sent_at is
  'When the row was settled: a push or an email was taken, or there was no way to reach the person.';
comment on column public.event_reminder_sends.pushed_at is
  'Set just before the push goes out and cleared when Expo refuses it, so a push whose result is unknown is never sent again.';

-- ── The claim ───────────────────────────────────────────────────────────────
-- Who a date's messages go to, a page at a time in profile order. The first
-- call for a list fixes who is on it; every call checks again that the date is
-- held, that the person is still in the group, and that their answer still
-- fits, so a retry sends nothing stale. A person whose own message no longer
-- fits is still told about their household.
--
-- _remind and _ask say which messages are due at this firing. Both means one
-- message a person: the one that fits their answer when the list is made.
--
-- SECURITY INVOKER on the service key, which bypasses row security: the org
-- comes from the event's own row and is only compared with _org_id.
create function public.event_notice_claim(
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

  if not (_remind or _ask) or not _facts.is_held or _facts.starts_at <= pg_catalog.now() then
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

revoke execute on function public.event_notice_claim(uuid, uuid, date, uuid, boolean, boolean, uuid, integer) from public, anon, authenticated;
grant execute on function public.event_notice_claim(uuid, uuid, date, uuid, boolean, boolean, uuid, integer) to service_role;

comment on function public.event_notice_claim(uuid, uuid, date, uuid, boolean, boolean, uuid, integer) is
  'Fixes who one date of an event sends its reminder and its request to answer to, when that list does not exist yet, then claims at most _limit people past _after who still fit, with what to send, the household members without an account to name, and their choices. Tenant anchor: the event''s own org_id, compared with _org_id; a mismatch raises ER001. service_role only.';

-- A job still running the code from before this migration must not make a list
-- by the old rules, so its claim now finds nobody.
create or replace function public.event_reminder_claim(
  _org_id uuid,
  _event_id uuid,
  _occurrence_date date,
  _reply_event_id uuid
) returns table (profile_id uuid, email text, first_name text, preferred_name text)
  language sql security invoker set search_path = ''
as $$
  select p.id, p.email, p.first_name, p.preferred_name
  from public.profiles p
  where p.org_id = _org_id and false;
$$;

comment on function public.event_reminder_claim(uuid, uuid, date, uuid) is
  'Deprecated: replaced by event_notice_claim(). Returns nobody and records nothing. service_role only.';

-- ── Emails the daily limit held back ────────────────────────────────────────
alter table public.queued_emails
  add column event_id uuid,
  add column event_date date,
  add column event_message text
    constraint queued_emails_event_message_check check (event_message in ('reminder', 'request', 'household')),
  add column event_about uuid[],
  add constraint queued_emails_event_whole check (
    (event_id is null) = (event_date is null) and (event_id is null) = (event_message is null)),
  add constraint queued_emails_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade;

create index queued_emails_event_id_idx on public.queued_emails (event_id, org_id)
  where event_id is not null;

comment on column public.queued_emails.event_id is
  'The event an event reminder or a request to answer is about, on the series for any of its dates; null for any other email. queued_event_emails_prune() checks these rows again before they go.';
comment on column public.queued_emails.event_about is
  'The people without an account the email names.';

-- A held-back email is checked again before it goes, by the rules of the
-- claim. One that names someone who has since answered is dropped whole.
create function public.queued_event_emails_prune(_org_id uuid) returns integer
  language sql security invoker set search_path = ''
as $$
  with gone as (
    delete from public.queued_emails q
    where q.org_id = _org_id
      and q.event_id is not null
      and not exists (
        select 1
        from public.event_date_facts(q.event_id, q.event_date) f
        join public.events e on e.id = q.event_id and e.org_id = _org_id
        join public.profiles p on p.id = q.profile_id and p.org_id = _org_id
        join public.group_members gm
          on gm.org_id = _org_id and gm.group_id = f.group_id and gm.profile_id = p.id
        left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
        left join public.rsvps own
          on own.org_id = _org_id and own.event_id = q.event_id
         and own.occurrence_date = q.event_date and own.user_id = p.id
        where f.org_id = _org_id
          and f.is_held and f.starts_at > pg_catalog.now()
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
  select count(*)::integer from gone;
$$;

revoke execute on function public.queued_event_emails_prune(uuid) from public, anon, authenticated;
grant execute on function public.queued_event_emails_prune(uuid) to service_role;

comment on function public.queued_event_emails_prune(uuid) is
  'Deletes one church''s held-back event emails that should no longer go: the date is off, the time to answer has passed, the person left or turned the email off, or an answer changed. Returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';
