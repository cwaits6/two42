-- A leader can add a member who does not use two42, and a leader or a team's
-- lead can put that team's members on its serving dates.
--
-- A member without an account is an auth user no sign-in route can produce a
-- session for, plus a profile with has_login = false. Because the person is an
-- ordinary member profile, group_members, team_members and
-- serving_signup_attendees take them unchanged.

-- ── The flag ────────────────────────────────────────────────────────────────
alter table public.profiles
  add column has_login boolean not null default true;

comment on column public.profiles.has_login is
  'False for a member a leader added who has no way to sign in. Set only by handle_new_user(); no client can change it.';

-- SELECT on profiles is granted per column, and ADD COLUMN grants nothing.
grant select (has_login) on public.profiles to anon, authenticated;

-- UPDATE on profiles is a table grant, so the column is kept by a trigger.
-- Not even a church admin flips it: giving someone a sign-in is more than
-- this one value.
create function public.profiles_keep_has_login()
  returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'has_login cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger profiles_keep_has_login
  before update of has_login on public.profiles
  for each row when (old.has_login is distinct from new.has_login)
  execute function public.profiles_keep_has_login();

-- ── An address that is someone else's ──────────────────────────────────────
-- An address someone in the church already has, or was invited at, belongs to
-- that person: giving it to a member without an account would make them a
-- second time. A trigger, so the church admin's Edit member form, which
-- updates profiles directly, is held to it as well as the leader's function.
-- The lock makes two edits in one church take turns, so the second sees the
-- first's address.
create function public.profiles_member_without_account_email()
  returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(new.org_id::text));

  if exists (
      select 1 from public.profiles p
      where p.org_id = new.org_id and p.id <> new.id and lower(p.email) = lower(new.email)
    )
    or exists (
      select 1 from public.access_requests ar
      where ar.org_id = new.org_id and ar.status in ('pending', 'approved') and lower(ar.email) = lower(new.email)
    )
    or exists (
      select 1 from public.family_invites fi
      where fi.org_id = new.org_id and fi.accepted_at is null and lower(fi.invite_email) = lower(new.email)
    ) then
    raise exception 'member edit rejected: that email is already in use in this church' using errcode = 'NA003';
  end if;
  return new;
end;
$$;
revoke execute on function public.profiles_member_without_account_email() from public, anon, authenticated;
create trigger profiles_member_without_account_email
  before update of email on public.profiles
  for each row when (
    not new.has_login
    and new.email is not null
    and lower(new.email) is distinct from lower(old.email)
  )
  execute function public.profiles_member_without_account_email();

-- An access request or household invite claims its address too, and the check
-- above cannot see one another transaction has not committed. Taking the same
-- lock here makes that check wait until the request or invite is committed.
create function public.member_without_account_email_lock()
  returns trigger language plpgsql set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(new.org_id::text));
  return new;
end;
$$;
revoke execute on function public.member_without_account_email_lock() from public, anon, authenticated;
create trigger access_requests_member_without_account_email_lock
  before insert or update of email, status on public.access_requests
  for each row execute function public.member_without_account_email_lock();
create trigger family_invites_member_without_account_email_lock
  before insert or update of invite_email on public.family_invites
  for each row execute function public.member_without_account_email_lock();

-- ── Who is about to be added ────────────────────────────────────────────────
-- The admin API writes app_metadata only after the row is in auth.users, so
-- handle_new_user() cannot be told anything through it. The leader instead
-- writes one row here first, under the policy below, and the server then
-- creates the auth user with that row's id. Only the service-role admin API
-- can choose a new user's id, so a matching row is proof the server is
-- creating this person for that group; a sign-up request can never match one.
-- handle_new_user() deletes the row as it uses it.
create table public.member_without_account_adds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  first_name text not null
    constraint member_without_account_adds_first_name_check
      check (char_length(first_name) between 1 and 100 and first_name = btrim(first_name)),
  last_name text not null
    constraint member_without_account_adds_last_name_check
      check (char_length(last_name) between 1 and 100 and last_name = btrim(last_name)),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  constraint member_without_account_adds_group_id_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint member_without_account_adds_created_by_fkey
    foreign key (created_by, org_id) references public.profiles (id, org_id) on delete cascade
);

create index member_without_account_adds_group_id_idx on public.member_without_account_adds (group_id);
create index member_without_account_adds_created_by_idx on public.member_without_account_adds (created_by);
create index member_without_account_adds_org_id_idx on public.member_without_account_adds (org_id);

alter table public.member_without_account_adds enable row level security;

create policy "org isolation" on public.member_without_account_adds
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- The same people the group_members insert policy lets add a plain member.
create policy "Member managers and admins start adding a member without an account"
  on public.member_without_account_adds
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and created_by = (select auth.uid())
    and ((select public.is_admin())
      or public.is_group_leader(group_id)
      or public.has_group_permission(group_id, 'members')));

-- Whoever started an add can see and withdraw it, which is how the server
-- clears one whose account could not be created.
create policy "Whoever started an add reads it" on public.member_without_account_adds
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and created_by = (select auth.uid()));
create policy "Whoever started an add withdraws it" on public.member_without_account_adds
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and created_by = (select auth.uid()));

revoke all on public.member_without_account_adds from anon, authenticated;
grant select, insert, delete on public.member_without_account_adds to authenticated;

comment on table public.member_without_account_adds is
  'One row while a leader is adding a member without an account: written by the leader under RLS, then matched by id and deleted by handle_new_user() when the server creates the auth user. Normally empty.';

-- ── Creating the profile ────────────────────────────────────────────────────
-- One new branch at the top; everything after it is the previous definition
-- unchanged. The branch is taken only for an auth user whose id is a row of
-- member_without_account_adds, and takes the org, the group and the name from
-- that row. The address must be a placeholder on a domain that can never
-- receive mail; its random part is not the person's id, so nobody who can see
-- the profile can name the auth user's address.
create or replace function public.handle_new_user() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _full_name text := new.raw_user_meta_data->>'full_name';
  _first text;
  _last text;
  _org_ids uuid[];
  _org_id uuid;
  _hint_org_id uuid;
  _role text;
  _request_id uuid;
  _invite_group_id uuid;
  _invite_id uuid;
  _voucher uuid;
begin
  -- Deleting is the claim: a withdrawal that commits first leaves nothing to
  -- use, and one that comes later waits on this row and finds it gone.
  delete from public.member_without_account_adds a
  where a.id = new.id
  returning a.org_id, a.group_id, a.first_name, a.last_name, a.created_by
    into _org_id, _invite_group_id, _first, _last, _voucher;

  if found then
    if new.email is null or new.email !~ '^no-login-[0-9a-f-]{36}@no-login\.invalid$' then
      raise exception 'signup rejected: a member without an account takes only its placeholder address'
        using errcode = 'TN001';
    end if;

    -- The profile starts with no address: the one on the auth user is the
    -- placeholder. Event and Supper club email start off, because only the
    -- person can turn those switches and this person cannot sign in.
    insert into public.profiles (
      id, first_name, last_name, email, role, relationship, org_id,
      has_login, email_event_reminders, email_supper_club
    )
    values (new.id, _first, _last, null, 'member', 'primary', _org_id, false, false, false);

    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org_id, _invite_group_id, new.id, 'member', _voucher);

    return new;
  end if;

  -- An approval issued from an invite link that has been revoked admits
  -- nobody. Every link the reads below can use is share-locked until this
  -- signup commits, so a concurrent revoke waits for it or is seen by it:
  -- never both. Links, then requests, then links again: the same order as
  -- group_invite_redeem(), which locks its link before the request. The
  -- request lock stops a redemption swapping in another link mid-signup, and
  -- the second link lock covers a swap that committed between the first two.
  perform 1
  from public.group_invites gi
  join public.access_requests ar
    on ar.group_invite_id = gi.id and ar.org_id = gi.org_id
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share of gi;
  perform 1
  from public.access_requests ar
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share;
  perform 1
  from public.group_invites gi
  join public.access_requests ar
    on ar.group_invite_id = gi.id and ar.org_id = gi.org_id
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share of gi;

  -- Email matches are case-insensitive: GoTrue lowercases auth emails while
  -- access_requests / family_invites store them as typed, so an exact
  -- comparison would raise TN001 for anyone whose request was entered with
  -- capitals — locking them out of signup entirely.
  select coalesce(array_agg(distinct org_id), '{}') into _org_ids
  from (
    select ar.org_id from public.access_requests ar
    where lower(ar.email) = lower(new.email) and ar.status = 'approved'
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
    union
    select org_id from public.family_invites
    where lower(invite_email) = lower(new.email) and accepted_at is null
  ) matches;

  -- Server-set: the org the caller is creating the account for. It narrows
  -- within the resolved set and never widens it; an org outside the set means
  -- the approval the caller relied on is gone (a link revoked mid-request), so
  -- the signup is refused rather than landing in another org. (jsonb ->> on a
  -- missing key is NULL; a malformed value should fail the signup loudly
  -- rather than be ignored, so no exception handling around the cast.)
  _hint_org_id := nullif(new.raw_app_meta_data ->> 'org_id', '')::uuid;
  if _hint_org_id is not null then
    if not (_hint_org_id = any (_org_ids)) then
      raise exception 'signup rejected: no approved access request or invite for % in the org it was created for', new.email
        using errcode = 'TN001';
    end if;
    _org_ids := array[_hint_org_id];
  end if;

  if coalesce(array_length(_org_ids, 1), 0) = 0 then
    raise exception 'signup rejected: no approved access request or invite for %', new.email
      using errcode = 'TN001';
  elsif array_length(_org_ids, 1) > 1 then
    raise exception 'signup ambiguous: % matches approved invitations in multiple organizations', new.email
      using errcode = 'TN002';
  end if;

  _org_id := _org_ids[1];

  -- Approval logic: an approved access request grants its
  -- approved_role, with NULL preserving the previous behavior ('member').
  -- The order by makes a non-NULL approved_role win deterministically if an
  -- org somehow holds two approved requests for the same email. _role stays
  -- NULL — hence 'pending' — when the match came only from family_invites
  -- (the family claim flow promotes it), preserving today's semantics.
  select coalesce(ar.approved_role, 'member') into _role
  from public.access_requests ar
  where lower(ar.email) = lower(new.email)
    and ar.status = 'approved'
    and ar.org_id = _org_id
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
  order by ar.approved_role is null, ar.created_at desc
  limit 1;
  _role := coalesce(_role, 'pending');

  if _full_name is not null and btrim(_full_name) <> '' then
    if position(' ' in btrim(_full_name)) = 0 then
      _first := btrim(_full_name);
      _last := null;
    else
      _first := btrim(substring(btrim(_full_name) from 1 for (length(btrim(_full_name)) - position(' ' in reverse(btrim(_full_name))))));
      _last := btrim(substring(btrim(_full_name) from (length(btrim(_full_name)) - position(' ' in reverse(btrim(_full_name))) + 2)));
    end if;
  end if;

  insert into public.profiles (id, first_name, last_name, email, role, relationship, org_id)
  values (new.id, _first, _last, new.email, _role, 'primary', _org_id);

  -- The approved request that admits this person may name a group — an
  -- invite link. Its composite FK pins that group to _org_id.
  select ar.id, ar.group_id, ar.group_invite_id
    into _request_id, _invite_group_id, _invite_id
  from public.access_requests ar
  where lower(ar.email) = lower(new.email)
    and ar.status = 'approved'
    and ar.org_id = _org_id
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
  order by ar.group_id is null, ar.created_at desc
  limit 1;

  if _role <> 'pending' and _invite_group_id is not null then
    select gi.created_by into _voucher
    from public.group_invites gi
    where gi.id = _invite_id and gi.org_id = _org_id;
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org_id, _invite_group_id, new.id, 'member', _voucher)
    on conflict (group_id, profile_id) do nothing;
    update public.group_invite_uses
      set profile_id = new.id
      where access_request_id = _request_id and org_id = _org_id;
  -- One-group orgs: enrol on signup, mirroring group_model_backfill(). With
  -- zero or several groups there is no right answer, so nobody is enrolled.
  -- A family-invite signup lands as 'pending' and is promoted later by the
  -- claim route, which does not enrol.
  elsif _role <> 'pending'
     and (select count(*) from public.groups g where g.org_id = _org_id) = 1 then
    insert into public.group_members (org_id, group_id, profile_id, role)
    select _org_id, g.id, new.id, 'member'
    from public.groups g
    where g.org_id = _org_id
      -- Never into the group of a link this person's approval was revoked from.
      and not exists (
        select 1
        from public.access_requests ar
        join public.group_invites gi
          on gi.id = ar.group_invite_id and gi.org_id = ar.org_id
        where lower(ar.email) = lower(new.email)
          and ar.status = 'approved'
          and ar.org_id = _org_id
          and gi.group_id = g.id
          and gi.revoked_at is not null
      )
    on conflict (group_id, profile_id) do nothing;
  end if;

  return new;
end;
$$;

-- ── The directory view ──────────────────────────────────────────────────────
-- Appended last, so existing columns keep their positions and grants.
create or replace view public.profiles_directory
  with (security_invoker = true)
as
select
  p.id,
  p.first_name,
  p.last_name,
  p.preferred_name,
  p.avatar_url,
  p.role,
  p.relationship,
  p.bio,
  p.family_id,
  p.created_at,
  public.profile_directory_email(p.id) as email,
  p.phone_mobile,
  p.phone_home,
  p.phone_work,
  p.address_line1,
  p.address_line2,
  p.city,
  p.state,
  p.postal_code,
  p.birth_month,
  p.birth_day,
  p.birth_year,
  p.anniversary,
  p.occupation,
  p.employer,
  coalesce(
    jsonb_agg(jsonb_build_object('id', mg.id, 'name', mg.name, 'color', mg.color, 'icon', mg.icon) order by mg.display_order)
      filter (where mg.id is not null),
    '[]'::jsonb
  ) as groups,
  p.org_id,
  p.suffix,
  p.gender,
  p.has_login
from public.profiles p
left join public.team_members pg on p.id = pg.profile_id and pg.org_id = p.org_id
left join public.teams mg on pg.team_id = mg.id and mg.org_id = p.org_id
where p.is_unlisted = false
  and p.role = any (array['member'::text, 'admin'::text])
  and p.org_id = (select public.app_request_org_id())
group by p.id;

-- ── Editing a member without an account ─────────────────────────────────────
-- The profiles UPDATE policy lets a person, their household and a church admin
-- edit a profile; a group's leader is none of those for this person. SECURITY
-- DEFINER, so the checks here replace that policy: the org comes from the
-- groups row and is pinned to the request org, the caller must be a church
-- admin or hold Manage members in that group (the people who can add one),
-- and the target must be a member without an account in that group.
create function public.group_member_without_account_update(
  _group_id   uuid,
  _profile_id uuid,
  _first_name text,
  _last_name  text,
  _email      text,
  _phone      text
) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _first text := nullif(btrim(_first_name), '');
  _last text := nullif(btrim(_last_name), '');
  _mail text := nullif(btrim(_email), '');
  _tel text := nullif(btrim(_phone), '');
begin
  if auth.uid() is null then
    raise exception 'member edit rejected: no authenticated principal' using errcode = 'NA001';
  end if;

  select g.org_id into _org
  from public.groups g
  where g.id = _group_id;

  -- One answer for an unknown group, another org's group and a caller without
  -- the permission, so the function does not say which groups exist.
  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin() or public.has_group_permission(_group_id, 'members')) then
    raise exception 'member edit rejected: caller may not manage members of group %', _group_id
      using errcode = 'NA001';
  end if;

  if not exists (
    select 1
    from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where gm.group_id = _group_id
      and gm.org_id = _org
      and gm.profile_id = _profile_id
      and p.has_login = false
  ) then
    raise exception 'member edit rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'NA002';
  end if;

  if _first is null or _last is null
     or char_length(_first) > 100 or char_length(_last) > 100
     or char_length(_mail) > 254 or char_length(_tel) > 40
     or (_mail is not null and _mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'member edit rejected: a first and last name are required, and an email must be an address'
      using errcode = 'NA004';
  end if;

  -- The address is checked by profiles_member_without_account_email.
  update public.profiles p
     set first_name = _first,
         last_name = _last,
         email = _mail,
         phone_mobile = _tel
   where p.id = _profile_id
     and p.org_id = _org
     and p.has_login = false;
end;
$$;

revoke execute on function public.group_member_without_account_update(uuid, uuid, text, text, text, text) from public, anon;
grant execute on function public.group_member_without_account_update(uuid, uuid, text, text, text, text) to authenticated;

comment on function public.group_member_without_account_update(uuid, uuid, text, text, text, text) is
  'Sets the name, email and mobile phone of a member without an account. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin or hold Manage members in the group and the target must be a has_login = false member of it. Raises NA001 (not allowed), NA002 (not such a member), NA003 (email in use) or NA004 (invalid values).';

-- ── Dates a leader filled ───────────────────────────────────────────────────
-- Null on a date the person took themselves. created_by stays the first person
-- on the date, never the leader: it cascades on delete and it is what the
-- person's own Cancel and Change are decided by.
alter table public.serving_signups
  add column assigned_by uuid,
  add constraint serving_signups_assigned_by_fkey
    foreign key (assigned_by, org_id) references public.profiles (id, org_id)
    on delete set null (assigned_by);

comment on column public.serving_signups.assigned_by is
  'The leader or team lead who put the person on the date; null when the person signed up themselves.';

create index serving_signups_assigned_by_idx on public.serving_signups (assigned_by);

-- Puts team members on an open date. SECURITY DEFINER, and neither table has
-- an INSERT policy, so the checks here are the whole permission: the org comes
-- from the teams row and is pinned to the request org, the actor must be
-- allowed to change the team's roster, and every attendee must be a
-- non-pending person on that team in that org. The date rule is the one
-- serving_signup_apply() holds.
create function public.serving_signup_assign(
  _team_id      uuid,
  _service_date date,
  _attendee_ids uuid[]
) returns table (signup_id uuid, signup_org_id uuid)
  language plpgsql security definer set search_path = ''
as $$
declare
  _actor uuid;
  _org uuid;
  _total bigint;
  _known bigint;
  _on_team bigint;
  _enabled boolean;
  _schedule text;
  _window_weeks integer;
  _date_from date;
  _date_to date;
  _zone text;
  _today date;
  _first date;
  _signup_id uuid;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving assign rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select t.org_id into _org
  from public.teams t
  where t.id = _team_id;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving assign rejected: team % does not resolve to the request org', _team_id
      using errcode = 'SV002';
  end if;

  if not public.can_change_team_members(_team_id, false) then
    raise exception 'serving assign rejected: actor % may not fill dates of team %', _actor, _team_id
      using errcode = 'SV004';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving assign rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  -- count(*) over the DISTINCT subquery so a NULL element still counts on the
  -- total side and fails the comparison.
  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _known
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org and p.role <> 'pending';

  if _known <> _total then
    raise exception 'serving assign rejected: an attendee is not a member of the team''s org'
      using errcode = 'SV002';
  end if;

  select count(*) into _on_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.team_members tm on tm.profile_id = ids.pid
  where tm.team_id = _team_id and tm.org_id = _org;

  if _on_team <> _total then
    raise exception 'serving assign rejected: an attendee is not on team %', _team_id
      using errcode = 'SV004';
  end if;

  select sts.enabled, sts.schedule, sts.window_weeks, sts.date_from, sts.date_to, o.timezone
    into _enabled, _schedule, _window_weeks, _date_from, _date_to, _zone
  from public.serving_team_settings sts
  join public.organizations o on o.id = sts.org_id
  where sts.team_id = _team_id
    and sts.org_id = _org;

  if not coalesce(_enabled, false) then
    raise exception 'serving signups not enabled for team %', _team_id
      using errcode = 'SV003';
  end if;

  _today := (pg_catalog.now() at time zone _zone)::date;
  _first := _today + (7 - extract(dow from _today)::integer) % 7;

  if _service_date is null
     or extract(dow from _service_date) <> 0
     or _service_date < _today
     or (_schedule = 'set' and (_service_date < _date_from or _service_date > _date_to))
     or (_schedule <> 'set' and _service_date >= _first + _window_weeks * 7) then
    raise exception 'serving assign rejected: % is not one of the dates of team %', _service_date, _team_id
      using errcode = 'SV006';
  end if;

  -- unique (team_id, service_date) is the race guard: a date someone holds is
  -- never taken over here, whoever holds it.
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by, assigned_by)
  values (_org, _team_id, _service_date, null, _attendee_ids[1], _actor)
  on conflict (team_id, service_date) do nothing
  returning id into _signup_id;

  if _signup_id is null then
    raise exception 'serving slot already taken for team % on %', _team_id, _service_date
      using errcode = 'SV001';
  end if;

  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, _signup_id, ids.pid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  return query select _signup_id, _org;
end;
$$;

revoke execute on function public.serving_signup_assign(uuid, date, uuid[]) from public, anon;
grant execute on function public.serving_signup_assign(uuid, date, uuid[]) to authenticated, service_role;

comment on function public.serving_signup_assign(uuid, date, uuid[]) is
  'A leader or team lead puts team members on an open date. Actor from auth.uid(); tenant anchor: the teams row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must pass can_change_team_members(team, false) and every attendee must be a non-pending person on the team in that org. Raises SV001 (date taken), SV002, SV003 (sign-ups off), SV004 (actor not allowed, or an attendee off the team) or SV006 (not one of the team''s dates).';

-- Changes who is on a date a leader filled. A date the person took themselves
-- is theirs to change, through serving_signup_change().
create function public.serving_signup_reassign(_signup_id uuid, _attendee_ids uuid[])
  returns table (added integer, removed integer)
  language plpgsql security definer set search_path = ''
as $$
declare
  _actor uuid;
  _org uuid;
  _team uuid;
  _assigned_by uuid;
  _service_date date;
  _total bigint;
  _known bigint;
  _on_team bigint;
  _enabled boolean;
  _schedule text;
  _window_weeks integer;
  _date_from date;
  _date_to date;
  _zone text;
  _today date;
  _first date;
  _added integer;
  _removed integer;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving reassign rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select s.org_id, s.team_id, s.assigned_by, s.service_date into _org, _team, _assigned_by, _service_date
  from public.serving_signups s
  where s.id = _signup_id
  for update;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving reassign rejected: signup % does not resolve to the request org', _signup_id
      using errcode = 'SV002';
  end if;

  if not public.can_change_team_members(_team, false) then
    raise exception 'serving reassign rejected: actor % may not fill dates of team %', _actor, _team
      using errcode = 'SV004';
  end if;

  if _assigned_by is null then
    raise exception 'serving reassign rejected: signup % was not filled by a leader', _signup_id
      using errcode = 'SV005';
  end if;

  select sts.enabled, sts.schedule, sts.window_weeks, sts.date_from, sts.date_to, o.timezone
    into _enabled, _schedule, _window_weeks, _date_from, _date_to, _zone
  from public.serving_team_settings sts
  join public.organizations o on o.id = sts.org_id
  where sts.team_id = _team
    and sts.org_id = _org;

  if not coalesce(_enabled, false) then
    raise exception 'serving signups not enabled for team %', _team
      using errcode = 'SV003';
  end if;

  _today := (pg_catalog.now() at time zone _zone)::date;
  _first := _today + (7 - extract(dow from _today)::integer) % 7;

  -- Who served on a date that has passed is a record, not a plan, and
  -- changing it would email someone about a Sunday that is over.
  if _service_date < _today then
    raise exception 'serving reassign rejected: signup % is for a date that has passed', _signup_id
      using errcode = 'SV006';
  end if;

  -- A schedule shortened since the date was filled no longer offers it.
  if (_schedule = 'set' and (_service_date < _date_from or _service_date > _date_to))
     or (_schedule <> 'set' and _service_date >= _first + _window_weeks * 7) then
    raise exception 'serving reassign rejected: % is not one of the dates of team %', _service_date, _team
      using errcode = 'SV006';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving reassign rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _known
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org and p.role <> 'pending';

  if _known <> _total then
    raise exception 'serving reassign rejected: an attendee is not a member of the team''s org'
      using errcode = 'SV002';
  end if;

  select count(*) into _on_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.team_members tm on tm.profile_id = ids.pid
  where tm.team_id = _team and tm.org_id = _org;

  if _on_team <> _total then
    raise exception 'serving reassign rejected: an attendee is not on team %', _team
      using errcode = 'SV004';
  end if;

  with gone as (
    delete from public.serving_signup_attendees a
    where a.signup_id = _signup_id
      and a.org_id = _org
      and a.profile_id <> all (_attendee_ids)
    returning 1
  )
  select count(*) into _removed from gone;

  with came as (
    insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select _org, _signup_id, ids.pid
    from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
    on conflict on constraint serving_signup_attendees_pkey do nothing
    returning 1
  )
  select count(*) into _added from came;

  update public.serving_signups s
     set created_by = _attendee_ids[1],
         assigned_by = case when _added > 0 then _actor else s.assigned_by end,
         family_id = null
   where s.id = _signup_id and s.org_id = _org;

  return query select _added, _removed;
end;
$$;

revoke execute on function public.serving_signup_reassign(uuid, uuid[]) from public, anon;
grant execute on function public.serving_signup_reassign(uuid, uuid[]) to authenticated, service_role;

comment on function public.serving_signup_reassign(uuid, uuid[]) is
  'Replaces who is serving on a date a leader filled. Actor from auth.uid(); tenant anchor: the signup row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must pass can_change_team_members(team, false), the date must carry assigned_by, and every attendee must be a non-pending person on the team in that org. Raises SV002, SV003 (sign-ups off), SV004 (actor not allowed, or an attendee off the team), SV005 (the person signed up themselves) or SV006 (the date has passed or is no longer one of the team''s dates).';

-- ── Changing who is serving, one change at a time ───────────────────────────
-- The previous definition with the signup row locked before the involvement
-- check, so a member's change waits for a leader's reassignment of the same
-- date to commit and is then judged against who is on it now.
create or replace function public.serving_signup_change(_signup_id uuid, _attendee_ids uuid[])
  returns table (added integer, removed integer)
  language plpgsql security definer set search_path = ''
as $$
declare
  _actor uuid;
  _org uuid;
  _team uuid;
  _family uuid;
  _actor_family uuid;
  _actor_relationship text;
  _created_by uuid;
  _involved boolean;
  _total bigint;
  _valid bigint;
  _off_team bigint;
  _added integer;
  _removed integer;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving change rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select s.org_id, s.team_id, s.family_id, s.created_by into _org, _team, _family, _created_by
  from public.serving_signups s
  where s.id = _signup_id
  for update;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving change rejected: signup % does not resolve to the request org', _signup_id
      using errcode = 'SV002';
  end if;

  select p.family_id, p.relationship into _actor_family, _actor_relationship
  from public.profiles p
  where p.id = _actor and p.org_id = _org;

  _involved := _created_by = _actor or exists (
    select 1 from public.serving_signup_attendees a
    where a.signup_id = _signup_id and a.org_id = _org and a.profile_id = _actor
  );
  if not _involved then
    raise exception 'serving change rejected: actor % is not on signup %', _actor, _signup_id
      using errcode = 'SV005';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving change rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  -- The household rule from the actor's side: the actor, or the actor's
  -- spouse when the actor is the primary or spouse of a household. count(*) over the DISTINCT subquery so a NULL element
  -- still counts on the total side and fails the comparison.
  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _valid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org
    and (
      p.id = _actor
      or (
        _actor_family is not null
        and _actor_relationship in ('primary', 'spouse')
        and p.family_id = _actor_family
        and p.relationship in ('primary', 'spouse')
      )
    );

  if _valid <> _total then
    raise exception 'serving change rejected: attendee outside actor %''s household', _actor
      using errcode = 'SV002';
  end if;

  -- Being on the team is the one rule for who can serve: the actor's own
  -- standing was checked when the date was taken, and anyone else put on
  -- it has to hold a team_members row for the signup's team.
  select count(*) into _off_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  where ids.pid is distinct from _actor
    and not exists (
      select 1 from public.team_members tm
      where tm.team_id = _team and tm.org_id = _org and tm.profile_id = ids.pid
    );

  if _off_team > 0 then
    raise exception 'serving change rejected: an attendee is not on team %', _team
      using errcode = 'SV004';
  end if;

  with gone as (
    delete from public.serving_signup_attendees a
    where a.signup_id = _signup_id
      and a.org_id = _org
      and a.profile_id <> all (_attendee_ids)
    returning 1
  )
  select count(*) into _removed from gone;

  with came as (
    insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select _org, _signup_id, ids.pid
    from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
    on conflict on constraint serving_signup_attendees_pkey do nothing
    returning 1
  )
  select count(*) into _added from came;

  -- The household label on the schedule follows the people now on the date.
  update public.serving_signups s
     set family_id = case when _total > 1 then _actor_family else null end
   where s.id = _signup_id and s.org_id = _org;

  return query select _added, _removed;
end;
$$;

revoke execute on function public.serving_signup_change(uuid, uuid[]) from public, anon;
grant execute on function public.serving_signup_change(uuid, uuid[]) to authenticated, service_role;

comment on function public.serving_signup_change(uuid, uuid[]) is
  'Replaces who is serving on one date. Actor from auth.uid(); tenant anchor: the signup row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must have tapped Sign up or be listed on the date, and every new attendee must be the actor or the actor''s spouse, on the team. Raises SV002, SV004 or SV005.';
