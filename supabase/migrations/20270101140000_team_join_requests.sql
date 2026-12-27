-- A member can ask to join a team, and the people who can add to that team
-- answer. Also narrows who reads a team's serving dates to the people on the
-- team, the group's leaders and the people who manage teams; everyone still
-- reads a date they are on themselves.
--
-- Additive: no table, column or function goes or changes its meaning. Two read
-- policies get narrower. An installed app version reads both tables with
-- queries that take an empty answer, so a person who may not see a team's dates
-- finds a team with sign-ups off, and no error.

-- ── The team's switch ───────────────────────────────────────────────────────
alter table public.teams
  add column join_requests_open boolean not null default false;

comment on column public.teams.join_requests_open is
  'Whether members of the group who are not on the team can ask to join it. Set through team_requests_set(); teams_guard_join_requests() refuses anyone else, since the update policy on teams also admits a church admin.';

create function public.teams_guard_join_requests() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  -- A job on the service key has no caller to check.
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if not new.join_requests_open then
      return new;
    end if;
  elsif new.join_requests_open is not distinct from old.join_requests_open then
    return new;
  end if;
  if new.org_id is distinct from public.app_current_org_id()
    or not (public.is_team_lead(new.id) or public.has_group_permission(new.group_id, 'teams')) then
    raise exception 'only a team lead or someone who manages teams sets whether people can ask to join'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger teams_guard_join_requests
  before insert or update of join_requests_open on public.teams
  for each row execute function public.teams_guard_join_requests();

create function public.team_requests_set(_team_id uuid, _on boolean) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _group uuid;
begin
  if _on is null then
    raise exception 'say on or off' using errcode = '22004';
  end if;
  select p.org_id into _org
  from public.profiles p
  where p.id = auth.uid() and p.role <> 'pending';
  select t.group_id into _group
  from public.teams t
  where t.id = _team_id and t.org_id = _org
  for update;
  if not found or not (public.is_team_lead(_team_id) or public.has_group_permission(_group, 'teams')) then
    raise exception 'only a team lead or someone who manages teams sets whether people can ask to join'
      using errcode = '42501';
  end if;

  update public.teams t set join_requests_open = _on where t.id = _team_id and t.org_id = _org;
end;
$$;

-- ── The person's two choices ────────────────────────────────────────────────
alter table public.notification_choices
  add column push_team_requests boolean not null default true,
  add column email_team_requests boolean not null default true;

comment on column public.notification_choices.push_team_requests is
  'Push for the three notices about a request to join a team: someone asked, the person''s own request was approved, or it was declined. On every phone of the person. Nothing mirrors it, and register_push_device() never writes it.';
comment on column public.notification_choices.email_team_requests is
  'Email for the notice that the person''s request to join a team was approved, sent only when no push reached the person. The other two notices never go by email.';

grant update (push_team_requests, email_team_requests) on public.notification_choices to authenticated;

-- ── A request ───────────────────────────────────────────────────────────────
create table public.team_join_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  team_id uuid not null,
  profile_id uuid not null,
  status text not null default 'pending'
    constraint team_join_requests_status_check check (status in ('pending', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid,
  constraint team_join_requests_id_org_unique unique (id, org_id),
  constraint team_join_requests_answered_check check ((status = 'pending') = (answered_at is null)),
  constraint team_join_requests_team_fkey
    foreign key (team_id, org_id) references public.teams (id, org_id) on delete cascade,
  constraint team_join_requests_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint team_join_requests_answered_by_fkey
    foreign key (answered_by, org_id) references public.profiles (id, org_id) on delete set null (answered_by)
);

create unique index team_join_requests_waiting_key
  on public.team_join_requests (team_id, profile_id) where status = 'pending';
create index team_join_requests_org_id_idx on public.team_join_requests (org_id);
create index team_join_requests_team_idx on public.team_join_requests (team_id, org_id);
create index team_join_requests_profile_idx on public.team_join_requests (profile_id, org_id);
create index team_join_requests_answered_by_idx on public.team_join_requests (answered_by, org_id);

comment on table public.team_join_requests is
  'One person''s request to join one team. Waiting until someone who can add to the team answers, or the person is added another way; a cancelled request is deleted. An answered one is kept until the team, its group or the person is deleted. Written only by the functions and triggers of this file.';
comment on column public.team_join_requests.status is
  'pending while it waits, then approved or declined. A person has at most one pending request for a team.';
comment on column public.team_join_requests.answered_at is
  'When it was approved or declined; null while it waits.';
comment on column public.team_join_requests.answered_by is
  'Who answered. Null while it waits, when a job added the person, and once that person''s account is deleted. No client role reads it.';

alter table public.team_join_requests enable row level security;

create policy "org isolation" on public.team_join_requests
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Who can answer ──────────────────────────────────────────────────────────
-- The one rule the functions, the read policy and the send job all ask. The
-- church is the team row's own, so the job can ask it with no caller.
create function public.team_request_approvers(_team_id uuid) returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select p.id
  from public.teams t
  join public.group_members gm on gm.group_id = t.group_id and gm.org_id = t.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  cross join lateral (
    select exists (
             select 1 from public.team_permissions tp
             where tp.team_id = t.id and tp.org_id = t.org_id) as gives_permissions,
           exists (
             select 1 from public.group_settings gs
             where gs.prayer_team_id = t.id and gs.org_id = t.org_id) as is_prayer_team
  ) k
  where t.id = _team_id
    and p.role <> 'pending'
    and (
      gm.role = 'leader'
      or (not k.gives_permissions and exists (
            select 1 from public.team_members tm
            where tm.team_id = t.id and tm.org_id = t.org_id and tm.profile_id = p.id and tm.is_leader))
      or (not k.gives_permissions and not k.is_prayer_team and (
            exists (
              select 1 from public.group_member_permissions a
              where a.group_id = t.group_id and a.org_id = t.org_id
                and a.profile_id = p.id and a.permission = 'teams')
            or exists (
              select 1 from public.team_permissions tp
              join public.team_members tm on tm.team_id = tp.team_id and tm.org_id = tp.org_id
              where tp.group_id = t.group_id and tp.org_id = t.org_id
                and tp.permission = 'teams' and tm.profile_id = p.id)))
    );
$$;

create function public.can_answer_team_requests(_team_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.teams t
    join public.team_request_approvers(t.id) a on a = auth.uid()
    where t.id = _team_id and t.org_id = public.app_current_org_id()
  );
$$;

create function public.team_requests_readable(_team_id uuid, _profile_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select public.can_answer_team_requests(_team_id)
    and exists (
      select 1 from public.profiles p
      where p.id = _profile_id and p.org_id = public.app_current_org_id() and p.role <> 'pending'
    );
$$;

create policy "Askers read their own requests, approvers read waiting ones" on public.team_join_requests
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and (
      profile_id = (select auth.uid())
      or (status = 'pending' and public.team_requests_readable(team_id, profile_id))
    )
  );

revoke all on public.team_join_requests from anon, authenticated;
-- Not answered_by: nobody reads who answered.
grant select (id, org_id, team_id, profile_id, status, created_at, answered_at)
  on public.team_join_requests to authenticated;

-- ── The notice owed for a request ───────────────────────────────────────────
create table public.team_join_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  request_id uuid not null,
  kind text not null
    constraint team_join_notices_kind_check check (kind in ('asked', 'approved', 'declined')),
  recipient_id uuid not null,
  state text not null default 'due'
    constraint team_join_notices_state_check
      check (state in ('due', 'pushing', 'pushed', 'no_push', 'waiting', 'emailed', 'none')),
  claimed_at timestamptz,
  email_after timestamptz,
  created_at timestamptz not null default now(),
  constraint team_join_notices_once_key unique (request_id, kind, recipient_id),
  constraint team_join_notices_request_fkey
    foreign key (request_id, org_id) references public.team_join_requests (id, org_id) on delete cascade,
  constraint team_join_notices_recipient_fkey
    foreign key (recipient_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index team_join_notices_org_id_idx on public.team_join_notices (org_id, created_at);
create index team_join_notices_request_idx on public.team_join_notices (request_id, org_id);
create index team_join_notices_recipient_idx on public.team_join_notices (recipient_id, org_id);

comment on table public.team_join_notices is
  'One push, or for an approval one push or email, owed to recipient_id about a request to join a team. asked: to each person who could answer when the request was made. approved and declined: to the person who asked. Written by the functions and triggers of this file, sent and settled by send-announcement-pushes on the service key, and gone with the request. No client role reads or writes it.';
comment on column public.team_join_notices.state is
  'due: nothing tried yet. pushing: written just before a push goes, so a firing that stops there never pushes again. pushed and emailed: it went. no_push: a push reached nobody or its result is unknown, so only the email is left, and only an approval has one. waiting: the email waits for the daily limit, until email_after. none: nothing is left to send.';
comment on column public.team_join_notices.claimed_at is
  'Set while a firing is working on the row; a claim older than 10 minutes is taken again.';

alter table public.team_join_notices enable row level security;
revoke all on public.team_join_notices from anon, authenticated;

create policy "org isolation" on public.team_join_notices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Ask, cancel, answer ─────────────────────────────────────────────────────
-- Each takes the team row, then the person's seat in the group, then the
-- request, the order a seat on the team is given in, so none waits on another
-- in a circle.
create function public.team_join_request_ask(_team_id uuid) returns timestamptz
  language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid;
  _group uuid;
  _open boolean;
  _id uuid;
  _asked timestamptz;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _me and p.role <> 'pending';
  -- Held until the end: the team cannot move or stop taking requests meanwhile.
  select t.group_id, t.join_requests_open into _group, _open
  from public.teams t
  where t.id = _team_id and t.org_id = _org
  for share;
  if not found then
    raise exception 'no such team' using errcode = 'TJ001';
  end if;
  -- Held against a seat on the team being given at this moment: that waits,
  -- then finds this request and approves it.
  perform 1 from public.group_members gm
  where gm.group_id = _group and gm.org_id = _org and gm.profile_id = _me
  for update;
  if not found then
    raise exception 'no such team' using errcode = 'TJ001';
  end if;
  if exists (
    select 1 from public.team_members tm
    where tm.team_id = _team_id and tm.org_id = _org and tm.profile_id = _me) then
    raise exception 'already on the team' using errcode = 'TJ003';
  end if;
  if not _open then
    raise exception 'the team is not taking requests' using errcode = 'TJ002';
  end if;

  insert into public.team_join_requests (org_id, team_id, profile_id)
  values (_org, _team_id, _me)
  on conflict (team_id, profile_id) where status = 'pending' do nothing
  returning id, created_at into _id, _asked;
  -- A second ask leaves the first as it is and tells nobody again.
  if _id is null then
    select r.created_at into _asked
    from public.team_join_requests r
    where r.team_id = _team_id and r.org_id = _org and r.profile_id = _me and r.status = 'pending';
    return _asked;
  end if;

  insert into public.team_join_notices (org_id, request_id, kind, recipient_id)
  select _org, _id, 'asked', p.id
  from public.team_request_approvers(_team_id) a
  join public.profiles p on p.id = a and p.org_id = _org and p.has_login
  where a <> _me;
  return _asked;
end;
$$;

create function public.team_join_request_cancel(_team_id uuid, _asked_at timestamptz) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
  _n integer;
begin
  delete from public.team_join_requests r
  where r.team_id = _team_id and r.org_id = _org and r.profile_id = _me and r.status = 'pending'
    and r.created_at = _asked_at;
  get diagnostics _n = row_count;
  -- Only the request the caller saw: an older answered one must not turn a
  -- repeated cancel into a refusal.
  if _n = 0 and exists (
    select 1 from public.team_join_requests r
    where r.team_id = _team_id and r.org_id = _org and r.profile_id = _me
      and r.created_at = _asked_at) then
    raise exception 'the request was already answered' using errcode = 'TJ005';
  end if;
end;
$$;

create function public.team_join_request_answer(_request_id uuid, _approve boolean) returns text
  language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid;
  _team uuid;
  _group uuid;
  _asker uuid;
begin
  if _approve is null then
    raise exception 'say approve or decline' using errcode = '22004';
  end if;
  select p.org_id into _org
  from public.profiles p
  where p.id = _me and p.role <> 'pending';

  select r.team_id, r.profile_id into _team, _asker
  from public.team_join_requests r
  where r.id = _request_id and r.org_id = _org and r.status = 'pending';
  if not found then
    raise exception 'the request is not waiting' using errcode = 'TJ004';
  end if;
  select t.group_id into _group
  from public.teams t
  where t.id = _team and t.org_id = _org
  for share;
  -- The lock a seat on the team takes, so a permission given to the team
  -- meanwhile is seen by the check below.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('public.team_permissions:team:' || _team::text, 0));
  perform 1 from public.group_members gm
  where gm.group_id = _group and gm.org_id = _org and gm.profile_id = _asker
  for key share;
  -- The first answer counts: a second one waits here, then finds nothing waiting.
  perform 1 from public.team_join_requests r
  where r.id = _request_id and r.org_id = _org and r.status = 'pending'
  for update;
  if not found
    or not public.can_answer_team_requests(_team)
    or not exists (
      select 1 from public.profiles p
      where p.id = _asker and p.org_id = _org and p.role <> 'pending') then
    raise exception 'the request is not waiting' using errcode = 'TJ004';
  end if;

  if _approve then
    -- team_join_requests_on_seat() marks the request and owes the notice.
    insert into public.team_members (org_id, team_id, profile_id, is_leader, assigned_by)
    values (_org, _team, _asker, false, _me)
    on conflict (profile_id, team_id) do nothing;
    update public.team_join_requests r
       set status = 'approved', answered_at = pg_catalog.now(), answered_by = _me
     where r.id = _request_id and r.org_id = _org and r.status = 'pending';
    return 'approved';
  end if;

  update public.team_join_requests r
     set status = 'declined', answered_at = pg_catalog.now(), answered_by = _me
   where r.id = _request_id and r.org_id = _org;
  if _asker <> _me then
    insert into public.team_join_notices (org_id, request_id, kind, recipient_id)
    values (_org, _request_id, 'declined', _asker)
    on conflict (request_id, kind, recipient_id) do nothing;
  end if;
  return 'declined';
end;
$$;

-- ── What ends a request without an answer ───────────────────────────────────
-- A seat on the team, however it is given, approves the request that waits.
create function public.team_join_requests_on_seat() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _id uuid;
begin
  if tg_op = 'UPDATE'
    and (old.team_id, old.profile_id, old.org_id) is not distinct from (new.team_id, new.profile_id, new.org_id) then
    return null;
  end if;
  update public.team_join_requests r
     set status = 'approved',
         answered_at = pg_catalog.now(),
         answered_by = (select p.id from public.profiles p where p.id = _me and p.org_id = new.org_id)
   where r.team_id = new.team_id and r.org_id = new.org_id
     and r.profile_id = new.profile_id and r.status = 'pending'
  returning r.id into _id;
  if _id is not null and _me is distinct from new.profile_id then
    insert into public.team_join_notices (org_id, request_id, kind, recipient_id)
    values (new.org_id, _id, 'approved', new.profile_id)
    on conflict (request_id, kind, recipient_id) do nothing;
  end if;
  return null;
end;
$$;

create trigger team_members_answer_join_request
  after insert or update of team_id, profile_id, org_id on public.team_members
  for each row execute function public.team_join_requests_on_seat();

create function public.team_join_requests_left_group() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
    and (old.group_id, old.profile_id, old.org_id) is not distinct from (new.group_id, new.profile_id, new.org_id) then
    return null;
  end if;
  delete from public.team_join_requests r
  using public.teams t
  where t.id = r.team_id and t.org_id = r.org_id
    and t.group_id = old.group_id
    and r.org_id = old.org_id
    and r.profile_id = old.profile_id
    and r.status = 'pending';
  return null;
end;
$$;

create trigger group_members_drop_team_requests
  after delete or update of group_id, profile_id, org_id on public.group_members
  for each row execute function public.team_join_requests_left_group();

create function public.team_join_requests_team_moved() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.team_join_requests r
  where r.team_id = new.id and r.org_id = new.org_id and r.status = 'pending';
  return null;
end;
$$;

create trigger teams_drop_requests_on_move
  after update of group_id on public.teams
  for each row
  when (old.group_id is distinct from new.group_id)
  execute function public.team_join_requests_team_moved();

-- ── Who sees a team's serving dates ─────────────────────────────────────────
create function public.sees_team_dates(_team_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and (
        public.has_group_permission(t.group_id, 'teams')
        or exists (
          select 1 from public.team_members tm
          join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
          where tm.team_id = t.id and tm.org_id = t.org_id
            and tm.profile_id = auth.uid() and p.role <> 'pending')
      )
  );
$$;

-- The settings row goes with the dates: an installed app version builds its
-- list of dates from that row, so hiding only the sign-ups would show every
-- date as open.
drop policy "Group members can view serving settings" on public.serving_team_settings;
create policy "Team members and team managers can view serving settings" on public.serving_team_settings
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and public.sees_team_dates(team_id)
  );

drop policy "Group members can view serving signups" on public.serving_signups;
create policy "Team members, team managers and people on a date view signups" on public.serving_signups
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and (
      public.sees_team_dates(team_id)
      -- A date of the person's own, while they are in the team's group.
      or (public.is_serving_signup_attendee(id) and exists (
            select 1 from public.teams t
            where t.id = serving_signups.team_id and t.org_id = serving_signups.org_id
              and public.is_group_member(t.group_id)))
    )
  );

-- ── What a person can do with each team of a group ──────────────────────────
-- Both the web and the app read this, so there is one rule. The settings row
-- can no longer tell a client whether sign-ups are on.
create function public.serving_team_access(_group_id uuid)
  returns table (
    team_id uuid,
    signups_on boolean,
    sees_dates boolean,
    can_answer boolean,
    on_team boolean,
    request_asked_at timestamptz,
    can_open boolean
  )
  language sql stable security definer set search_path = ''
as $$
  select t.id,
         f.signups_on,
         f.sees_dates,
         f.can_answer,
         f.on_team,
         f.asked_at,
         -- A team with something to read opens for the whole group too; that
         -- arm goes here.
         f.signups_on or f.on_team or f.edits or t.join_requests_open or f.asked_at is not null
  from public.teams t
  cross join lateral (
    select coalesce((
             select s.enabled from public.serving_team_settings s
             where s.team_id = t.id and s.org_id = t.org_id), false) as signups_on,
           public.sees_team_dates(t.id) as sees_dates,
           public.can_answer_team_requests(t.id) as can_answer,
           exists (
             select 1 from public.team_members tm
             where tm.team_id = t.id and tm.org_id = t.org_id and tm.profile_id = auth.uid()) as on_team,
           public.is_team_lead(t.id) or public.has_group_permission(t.group_id, 'teams') as edits,
           (select r.created_at from public.team_join_requests r
             where r.team_id = t.id and r.org_id = t.org_id
               and r.profile_id = auth.uid() and r.status = 'pending') as asked_at
  ) f
  where t.group_id = _group_id
    and t.org_id = public.app_current_org_id()
    and public.is_group_member(_group_id);
$$;

create function public.serving_menu_groups() returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select gm.group_id
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.profile_id = auth.uid()
    and gm.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    and (
      public.has_group_permission(gm.group_id, 'teams')
      or exists (
        select 1 from public.teams t
        where t.group_id = gm.group_id and t.org_id = gm.org_id
          and (
            t.join_requests_open
            or exists (
              select 1 from public.team_members tm
              where tm.team_id = t.id and tm.org_id = t.org_id and tm.profile_id = gm.profile_id)
            or exists (
              select 1 from public.team_join_requests r
              where r.team_id = t.id and r.org_id = t.org_id
                and r.profile_id = gm.profile_id and r.status = 'pending')
          ))
    );
$$;

-- ── The requests that wait on a team, for the people who answer ─────────────
create function public.team_join_requests_waiting(_group_id uuid)
  returns table (
    request_id uuid,
    team_id uuid,
    profile_id uuid,
    asked_at timestamptz
  )
  language sql stable security definer set search_path = ''
as $$
  select r.id, r.team_id, r.profile_id, r.created_at
  from public.team_join_requests r
  join public.teams t on t.id = r.team_id and t.org_id = r.org_id
  join public.profiles p on p.id = r.profile_id and p.org_id = r.org_id
  where t.group_id = _group_id
    and r.org_id = public.app_current_org_id()
    and r.status = 'pending'
    and p.role <> 'pending'
    and public.can_answer_team_requests(t.id)
  order by r.created_at, r.id;
$$;

-- ── Sending the notice ──────────────────────────────────────────────────────
-- Run by send-announcement-pushes on the service key, which bypasses row
-- security, so each matches _org_id on every row it reads and writes.
create function public.team_join_notices_claim(_org_id uuid, _limit integer, _skip uuid[] default '{}')
  returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _open text[] := array['due', 'pushing', 'no_push', 'waiting'];
  _notices jsonb;
begin
  -- What should no longer go is dropped unsent.
  delete from public.team_join_notices n
  using public.team_join_requests r
  where n.org_id = _org_id and n.state = any (_open)
    and r.id = n.request_id and r.org_id = _org_id
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = n.recipient_id and p.org_id = _org_id and p.has_login and p.role <> 'pending')
      or (n.kind = 'asked' and (
            r.status <> 'pending'
            or n.recipient_id not in (select a from public.team_request_approvers(r.team_id) a)
            -- A pending asker's request is hidden until they are approved.
            or not exists (
              select 1 from public.profiles p
              where p.id = r.profile_id and p.org_id = _org_id and p.role <> 'pending')))
      or (n.kind = 'approved' and not exists (
            select 1 from public.team_members tm
            where tm.team_id = r.team_id and tm.org_id = _org_id and tm.profile_id = n.recipient_id))
      or (n.kind = 'declined' and not exists (
            select 1 from public.teams t
            join public.group_members gm on gm.group_id = t.group_id and gm.org_id = t.org_id
            where t.id = r.team_id and t.org_id = _org_id and gm.profile_id = n.recipient_id))
      -- One day of tries; an email that waits for the daily limit is not a try.
      or (n.state <> 'waiting' and n.created_at + interval '1 day' < pg_catalog.now()));

  with page as (
    select n.id, n.state as was
    from public.team_join_notices n
    where n.org_id = _org_id
      and n.id <> all (_skip)
      and (
        (n.state in ('due', 'no_push')
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        or (n.state = 'waiting' and n.email_after <= pg_catalog.now()
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        -- A firing stopped with the push under way: it may have gone.
        or (n.state = 'pushing' and n.claimed_at < pg_catalog.now() - interval '10 minutes'))
    order by n.created_at, n.id
    limit _limit
    -- Two firings at once never take the same notice.
    for update of n skip locked
  ),
  claimed as (
    update public.team_join_notices n
       set claimed_at = pg_catalog.now(),
           state = case when n.state = 'pushing' then 'no_push' else n.state end
      from page g
     where n.org_id = _org_id and n.id = g.id
    returning n.id, n.request_id, n.kind, n.recipient_id, n.created_at, g.was
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id,
      'kind', c.kind,
      'recipient_id', p.id,
      'email', p.email,
      'push_on', coalesce(h.push_team_requests, true),
      'email_on', c.kind = 'approved' and coalesce(h.email_team_requests, true),
      'can_push', c.was = 'due',
      'waited', c.was = 'waiting',
      'team_id', t.id,
      'team_name', t.name,
      'group_id', g.id,
      'group_name', g.name,
      'asker_first_name', asker.first_name,
      'asker_last_name', asker.last_name,
      'asker_preferred_name', asker.preferred_name
    ) order by c.created_at, c.id)
    into _notices
  from claimed c
  join public.team_join_requests r on r.id = c.request_id and r.org_id = _org_id
  join public.teams t on t.id = r.team_id and t.org_id = _org_id
  join public.groups g on g.id = t.group_id and g.org_id = _org_id
  join public.profiles p on p.id = c.recipient_id and p.org_id = _org_id
  join public.profiles asker on asker.id = r.profile_id and asker.org_id = _org_id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id;

  return coalesce(_notices, '[]'::jsonb);
end;
$$;

create function public.team_join_notices_mark(
  _org_id uuid, _ids uuid[], _state text, _email_after timestamptz default null)
  returns void
  language sql volatile security invoker set search_path = ''
as $$
  update public.team_join_notices n
     set state = _state,
         email_after = _email_after,
         claimed_at = case when _state = 'pushing' then pg_catalog.now() end
   where n.org_id = _org_id and n.id = any (_ids);
$$;

create function public.team_join_notices_prune(_org_id uuid) returns integer
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _n integer;
begin
  delete from public.team_join_notices n
  where n.org_id = _org_id and n.created_at < pg_catalog.now() - interval '35 days';
  get diagnostics _n = row_count;
  return _n;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.teams_guard_join_requests() from public, anon, authenticated;
revoke execute on function public.team_join_requests_on_seat() from public, anon, authenticated;
revoke execute on function public.team_join_requests_left_group() from public, anon, authenticated;
revoke execute on function public.team_join_requests_team_moved() from public, anon, authenticated;
revoke execute on function public.team_request_approvers(uuid) from public, anon, authenticated;
grant execute on function public.team_request_approvers(uuid) to service_role;
revoke execute on function public.team_join_notices_claim(uuid, integer, uuid[]) from public, anon, authenticated;
revoke execute on function public.team_join_notices_mark(uuid, uuid[], text, timestamptz) from public, anon, authenticated;
revoke execute on function public.team_join_notices_prune(uuid) from public, anon, authenticated;
grant execute on function public.team_join_notices_claim(uuid, integer, uuid[]) to service_role;
grant execute on function public.team_join_notices_mark(uuid, uuid[], text, timestamptz) to service_role;
grant execute on function public.team_join_notices_prune(uuid) to service_role;

revoke execute on function public.team_requests_set(uuid, boolean) from public, anon;
revoke execute on function public.can_answer_team_requests(uuid) from public, anon;
revoke execute on function public.team_requests_readable(uuid, uuid) from public, anon;
revoke execute on function public.team_join_request_ask(uuid) from public, anon;
revoke execute on function public.team_join_request_cancel(uuid, timestamptz) from public, anon;
revoke execute on function public.team_join_request_answer(uuid, boolean) from public, anon;
revoke execute on function public.sees_team_dates(uuid) from public, anon;
revoke execute on function public.serving_team_access(uuid) from public, anon;
revoke execute on function public.serving_menu_groups() from public, anon;
revoke execute on function public.team_join_requests_waiting(uuid) from public, anon;
grant execute on function public.team_requests_set(uuid, boolean) to authenticated;
grant execute on function public.can_answer_team_requests(uuid) to authenticated;
grant execute on function public.team_requests_readable(uuid, uuid) to authenticated;
grant execute on function public.team_join_request_ask(uuid) to authenticated;
grant execute on function public.team_join_request_cancel(uuid, timestamptz) to authenticated;
grant execute on function public.team_join_request_answer(uuid, boolean) to authenticated;
grant execute on function public.sees_team_dates(uuid) to authenticated;
grant execute on function public.serving_team_access(uuid) to authenticated;
grant execute on function public.serving_menu_groups() to authenticated;
grant execute on function public.team_join_requests_waiting(uuid) to authenticated;

-- ── What each function is for ───────────────────────────────────────────────
comment on function public.teams_guard_join_requests() is
  'Trigger on teams: only a lead of the team or someone with the teams permission in its group (leaders included) turns join_requests_open on or off (42501). A church admin gets nothing from that role. A caller with no auth.uid(), a job on the service key, passes.';
comment on function public.team_requests_set(uuid, boolean) is
  'Turns "People can ask to join" on or off for a team. For a lead of the team or someone with the teams permission in its group, leaders included (42501, also for a team of another church). Tenant anchor: auth.uid()''s own profile; the team must be in that org.';
comment on function public.team_request_approvers(uuid) is
  'The people who can approve or decline a request to join the team, none of them pending: the leaders of its group; its leads, unless the team gives permissions; and the people with the teams permission, unless the team gives permissions or is the group''s prayer team. Never a church admin by that role. Tenant anchor: the teams row, with every row matched on its org_id. Not for clients: the functions here and the send job ask it.';
comment on function public.can_answer_team_requests(uuid) is
  'True when the caller (auth.uid()) can approve or decline a request to join the team, by team_request_approvers(). False for a team of another church.';
comment on function public.team_requests_readable(uuid, uuid) is
  'The read policy''s rule for a waiting request: the caller can answer for the team, and the person who asked is in the caller''s org and not pending.';
comment on function public.team_join_request_ask(uuid) is
  'The caller asks to join a team. They are an approved member of the team''s group (TJ001, also for a team of another church), not on the team (TJ003), and the team takes requests (TJ002). Asking twice leaves one request and tells nobody again. Returns when the waiting request was made. Owes a notice to each person who can answer, except the caller. Tenant anchor: auth.uid()''s own profile; the team and every row written carry that org_id.';
comment on function public.team_join_request_cancel(uuid, timestamptz) is
  'Deletes the caller''s own waiting request for a team that was made at _asked_at, the one the caller''s screen shows, with the notices it owes; a newer request stays. TJ005 when that request was answered; cancelling again is no error. Tenant anchor: auth.uid()''s own profile.';
comment on function public.team_join_request_answer(uuid, boolean) is
  'Approves or declines a waiting request, and returns which. The caller is one of team_request_approvers() at that moment; a request that is gone, answered, of another church, not theirs to answer, or whose asker is pending is TJ004. Approving seats the person as a member, never a lead, and the trigger on team_members marks the request. Declining owes the asker a notice unless they declined it themselves. Tenant anchor: auth.uid()''s own profile; the request is read by id and that org.';
comment on function public.team_join_requests_on_seat() is
  'Trigger on team_members, after a seat is given or moved to another team or person by any path: approves that person''s waiting request for the team, with who gave the seat, and owes them the approved notice unless they seated themselves. SECURITY DEFINER because no client writes team_join_requests; every row is matched on the seat''s own org_id.';
comment on function public.team_join_requests_left_group() is
  'Trigger on group_members, after someone leaves a group: deletes their waiting requests for its teams. Answered ones stay. SECURITY DEFINER because no client writes team_join_requests; every row is matched on the membership''s own org_id.';
comment on function public.team_join_requests_team_moved() is
  'Trigger on teams, after a team moves to another group: deletes its waiting requests. SECURITY DEFINER because no client writes team_join_requests; every row is matched on the team''s own org_id.';
comment on function public.sees_team_dates(uuid) is
  'True when the caller (auth.uid()) may see the team''s serving dates: they are on the team and not pending, or hold the teams permission in its group (leaders included). Nothing for a church admin by that role, and nothing depends on whether sign-ups are on. Org resolved from auth.uid().';
comment on function public.serving_team_access(uuid) is
  'One row for each team of a group the caller is an approved member of: whether sign-ups are on, whether the caller sees its dates, can answer its requests, is on it, when their own waiting request was made, and whether they can open its page. The page opens when sign-ups are on, the caller is on the team or can edit it, the team takes requests, or their own request waits. Org resolved from auth.uid(); no rows for anyone else.';
comment on function public.serving_menu_groups() is
  'The caller''s groups whose menu shows Serving: they hold the teams permission there (leaders included), are on one of its teams, one of its teams takes requests, or a request of theirs waits. Org and caller resolved from auth.uid().';
comment on function public.team_join_requests_waiting(uuid) is
  'The waiting requests of a group''s teams that the caller can answer, oldest first, without those of a pending person. Org and caller resolved from auth.uid(); the group is only a filter.';
comment on function public.team_join_notices_claim(uuid, integer, uuid[]) is
  'Hands a firing the next notices about requests to join a team in one church, with each person''s choices and the team as it is now. First drops those that should no longer go: the recipient is pending or has no account; for asked, the request no longer waits, its asker is pending, or the recipient can no longer answer; for approved, the person is off the team again; for declined, the person left the group; or a day of tries ran out. Tenant anchor: _org_id, matched on every row. service_role only.';
comment on function public.team_join_notices_mark(uuid, uuid[], text, timestamptz) is
  'Writes down what became of these notices. Tenant anchor: the _org_id predicate. service_role only.';
comment on function public.team_join_notices_prune(uuid) is
  'Deletes one church''s notices about requests to join a team made over 35 days ago. Tenant anchor: the _org_id predicate. service_role only.';
