-- Two things a church admin gets a say in.
--
--   * organizations.invite_link_policy: what a group invite link does for
--     someone without an account. 'join' (every church's default) mails the
--     setup link at once. 'ask_admin' files a pending access request that names
--     the group, and a church admin's approval mails the link.
--     group_invite_redeem() decides, so no caller can skip it.
--
--   * role_changes: one row each time someone becomes or stops being a group
--     leader, gains or loses a permission, or joins or leaves a group's prayer
--     team, with who did it and when. Written only by the triggers below, which
--     sit on the tables that hold those grants, so every write path is covered:
--     the app, the service role, definer functions and cascades from leaving a
--     group. Church admins read it; nobody else can.

-- ── 1. The invite link setting ────────────────────────────────────────────
alter table public.organizations
  add column invite_link_policy text not null default 'join'
    constraint organizations_invite_link_policy_check
      check (invite_link_policy in ('join', 'ask_admin'));

comment on column public.organizations.invite_link_policy is
  'What a group invite link does for someone without an account: ''join'' emails the setup link at once, ''ask_admin'' waits for a church admin to approve the request. Enforced by group_invite_redeem().';

-- organizations takes column grants only, so a new column is unreadable and
-- unwritable until it is named here.
grant select (invite_link_policy) on public.organizations to authenticated;
grant update (invite_link_policy) on public.organizations to authenticated;

comment on table public.group_invite_uses is
  'One row per redemption of a group invite. Written only by group_invite_redeem() and group_invite_join(); profile_id is stamped by handle_new_user() when the person signs up. outcome is signup_sent when the setup link was mailed at once, requested when the redemption waits for an approval, joined when a member joined. The count per invite is what max_uses is compared against.';

-- The return type gains a column, which create or replace cannot do.
drop function public.group_invite_redeem(uuid, text, text, text, timestamptz);

create function public.group_invite_redeem(
  _token uuid,
  _name text,
  _email text,
  _signup_token text,
  _token_expires_at timestamptz
) returns table (org_id uuid, group_id uuid, group_name text, access_request_id uuid, outcome text)
  language plpgsql security definer set search_path = ''
as $$
declare
  _inv public.group_invites%rowtype;
  _org uuid;
  _group uuid;
  _gname text;
  _policy text;
  _name_norm text := btrim(coalesce(_name, ''));
  _email_norm text := lower(btrim(coalesce(_email, '')));
  _request uuid;
  _status text;
  _request_invite uuid;
  _counted boolean;
  _outcome text;
begin
  if auth.uid() is not null then
    raise exception 'invite redeem rejected: a signed-in caller takes the member path'
      using errcode = 'GI006';
  end if;
  if _name_norm = ''
     or _email_norm = '' or length(_email_norm) > 254 or position('@' in _email_norm) = 0
     or _signup_token is null or btrim(_signup_token) = ''
     or _token_expires_at is null then
    raise exception 'invite redeem rejected: name, email and a signup token are required'
      using errcode = 'GI002';
  end if;

  -- The token is the only thing that names the org: this lookup is
  -- unscoped and the row it returns anchors every read and write below.
  -- Locked so two first-time submissions on a one-use link serialise.
  select gi.* into _inv from public.group_invites gi where gi.token = _token for update;
  if not found
     or _inv.revoked_at is not null
     or (_inv.expires_at is not null and _inv.expires_at <= now()) then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;
  _org := _inv.org_id;
  _group := _inv.group_id;
  select g.name into _gname from public.groups g where g.id = _group and g.org_id = _org;
  if _gname is null then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;

  -- An address that already has an account anywhere cannot sign up again
  -- (auth emails are unique), and one approved or invited into another org
  -- would be ambiguous at signup (TN002): refuse now rather than mail a
  -- link that cannot work. Existence checks only; nothing is returned.
  if exists (select 1 from public.profiles p where lower(p.email) = _email_norm)
     or exists (
       select 1 from public.access_requests ar
       where lower(ar.email) = _email_norm and ar.status = 'approved' and ar.org_id <> _org)
     or exists (
       select 1 from public.family_invites fi
       where lower(fi.invite_email) = _email_norm and fi.accepted_at is null and fi.org_id <> _org) then
    raise exception 'invite redeem rejected: address cannot sign up through this link'
      using errcode = 'GI003';
  end if;

  if exists (
    select 1 from public.access_requests ar
    where ar.org_id = _org and lower(ar.email) = _email_norm and ar.status = 'denied') then
    raise exception 'invite redeem rejected: address was denied by an admin' using errcode = 'GI004';
  end if;

  -- A repeat submission by the same address counts as the same use, so a
  -- lost email never burns a one-use link.
  _counted := exists (
    select 1 from public.group_invite_uses u
    where u.invite_id = _inv.id and u.org_id = _org and u.email = _email_norm);
  if not _counted and _inv.max_uses is not null and (
       select count(*) from public.group_invite_uses u
       where u.invite_id = _inv.id and u.org_id = _org) >= _inv.max_uses then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;

  select o.invite_link_policy into _policy from public.organizations o where o.id = _org;

  -- Two first submissions of one address through different links lock
  -- different invite rows and find no request to lock, so both would insert.
  -- Keyed on the church and the address, the second waits and finds the first.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.access_requests:redeem:' || _org::text || ':' || _email_norm, 0));

  select ar.id, ar.status, ar.group_invite_id into _request, _status, _request_invite
  from public.access_requests ar
  where ar.org_id = _org and lower(ar.email) = _email_norm
  order by ar.created_at desc
  limit 1
  for update;

  -- A denial can land between the check above and this lock.
  if _status = 'denied' then
    raise exception 'invite redeem rejected: address was denied by an admin' using errcode = 'GI004';
  end if;

  if _policy = 'ask_admin' then
    if _request is null then
      insert into public.access_requests (org_id, name, email, status, group_id, group_invite_id)
      values (_org, _name_norm, _email_norm, 'pending', _group, _inv.id)
      returning id into _request;
      _request_invite := _inv.id;
      _outcome := 'requested';
    elsif _status = 'pending' or exists (
      select 1 from public.group_invites gi
      where gi.id = _request_invite and gi.org_id = _org and gi.revoked_at is not null) then
      -- The latest link wins, as it does when links admit at once. An approval
      -- made through a link since revoked admits nobody at signup, so it is
      -- no approval: the request waits again, on this link.
      update public.access_requests ar
        set status = 'pending',
            name = _name_norm,
            reviewed_by = null,
            reviewed_at = null,
            signup_token = null,
            token_expires_at = null,
            group_id = _group,
            group_invite_id = _inv.id
        where ar.id = _request and ar.org_id = _org;
      _request_invite := _inv.id;
      _outcome := 'requested';
    else
      -- Already approved, by a church admin or by a link before the setting
      -- changed. The setup link is sent again; the group is left as it was
      -- approved, so a link never moves someone into a group nobody approved.
      update public.access_requests ar
        set signup_token = _signup_token,
            token_expires_at = _token_expires_at
        where ar.id = _request and ar.org_id = _org;
      -- The caller's email and page name the group the approval is for,
      -- which may be another group or none.
      select ar.group_id, g.name into _group, _gname
      from public.access_requests ar
      left join public.groups g on g.id = ar.group_id and g.org_id = ar.org_id
      where ar.id = _request and ar.org_id = _org;
      _outcome := 'signup_sent';
    end if;
  else
    if _request is not null then
      -- The latest link wins, including over a request that named another group.
      update public.access_requests ar
        set status = 'approved',
            name = _name_norm,
            reviewed_by = _inv.created_by,
            reviewed_at = now(),
            signup_token = _signup_token,
            token_expires_at = _token_expires_at,
            group_id = _group,
            group_invite_id = _inv.id
        where ar.id = _request and ar.org_id = _org;
    else
      insert into public.access_requests
        (org_id, name, email, status, reviewed_by, reviewed_at, signup_token, token_expires_at,
         group_id, group_invite_id)
      values
        (_org, _name_norm, _email_norm, 'approved', _inv.created_by, now(), _signup_token, _token_expires_at,
         _group, _inv.id)
      returning id into _request;
    end if;
    _request_invite := _inv.id;
    _outcome := 'signup_sent';
  end if;

  -- A link spends a use only on a request that names it.
  if not _counted and _request_invite = _inv.id then
    insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, access_request_id)
    values (_org, _inv.id, _inv.group_id, _email_norm, _outcome, _request);
  end if;

  return query select _org, _group, _gname, _request, _outcome;
end;
$$;

revoke execute on function public.group_invite_redeem(uuid, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.group_invite_redeem(uuid, text, text, text, timestamptz)
  to service_role;

comment on function public.group_invite_redeem(uuid, text, text, text, timestamptz) is
  'New-person redemption of a group invite. Tenant anchor: the group_invites row the token selects (locked for update), never a parameter; the access_requests row and the use row carry its org_id, and the church''s invite_link_policy is read by that org_id. Under ''join'' the request is approved and outcome is signup_sent: the caller mails _signup_token. Under ''ask_admin'' the request is pending, holds no token and outcome is requested: the caller mails nothing; an address already approved keeps its group and gets signup_sent with that group''s id and name (both null when the approval names no group), unless the link it was approved through is revoked, when it waits again as requested. A repeat submission by the same address spends no second use. service_role only. GI001 dead link, GI002 bad input, GI003 address cannot sign up, GI004 denied by an admin, GI006 signed-in caller.';

-- ── 2. The role-change record ─────────────────────────────────────────────
create table public.role_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  -- Who it happened to.
  profile_id uuid not null,
  -- Who did it; null when no signed-in person or recorded giver can be named.
  actor_id uuid,
  change text not null
    constraint role_changes_change_check check (change in (
      'leader_added', 'leader_removed',
      'permission_added', 'permission_removed',
      'prayer_team_joined', 'prayer_team_left')),
  permission public.group_permission,
  -- The moment of the change, not the transaction's start: changes made in one
  -- transaction keep their order, and a long transaction cannot backdate one.
  created_at timestamptz not null default clock_timestamp(),
  constraint role_changes_permission_check
    check ((permission is not null) = (change in ('permission_added', 'permission_removed'))),
  constraint role_changes_group_id_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint role_changes_profile_id_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint role_changes_actor_id_fkey
    foreign key (actor_id, org_id) references public.profiles (id, org_id)
    on delete set null (actor_id)
);

create index role_changes_org_created_idx on public.role_changes (org_id, created_at desc, id desc);
create index role_changes_group_id_idx on public.role_changes (group_id);
create index role_changes_profile_id_idx on public.role_changes (profile_id);
create index role_changes_actor_id_idx on public.role_changes (actor_id);

comment on table public.role_changes is
  'One row each time someone becomes or stops being a group leader, gains or loses a permission, or joins or leaves a group''s prayer team. Written only by the role_change triggers on group_members, group_member_permissions, team_members, teams and group_settings; no client can write it. Church admins read it. Deleting the person or the group deletes its rows.';

alter table public.role_changes enable row level security;

create policy "org isolation" on public.role_changes
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Church admins can view role changes" on public.role_changes
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and (select public.is_admin()));

revoke all on public.role_changes from anon, authenticated;
grant select on public.role_changes to authenticated;

-- ── 3. Recording ──────────────────────────────────────────────────────────
-- Not SECURITY DEFINER and executable by no client role: it runs only inside
-- the definer triggers below, which hand it the changed row's own org_id.
create function public.role_change_record(
  _org_id uuid,
  _group_id uuid,
  _profile_id uuid,
  _change text,
  _permission public.group_permission,
  _recorded_actor uuid
) returns void
  language plpgsql
  set search_path = ''
as $$
declare
  _actor uuid;
begin
  -- A cascade from deleting the church, the group or the person is not a role
  -- change, and the parent this row would point at is already gone.
  if not exists (select 1 from public.organizations o where o.id = _org_id)
     or not exists (select 1 from public.groups g where g.id = _group_id and g.org_id = _org_id)
     or not exists (select 1 from public.profiles p where p.id = _profile_id and p.org_id = _org_id) then
    return;
  end if;

  -- The signed-in person, else the giver the changed row itself names (a
  -- service-role or signup write has no signed-in person).
  select p.id into _actor
  from public.profiles p
  where p.org_id = _org_id and p.id in (auth.uid(), _recorded_actor)
  order by (p.id = auth.uid()) desc
  limit 1;

  insert into public.role_changes (org_id, group_id, profile_id, actor_id, change, permission)
  values (_org_id, _group_id, _profile_id, _actor, _change, _permission);
end;
$$;

comment on function public.role_change_record(uuid, uuid, uuid, text, public.group_permission, uuid) is
  'Writes one role_changes row; called only by the role_change triggers, with the changed row''s own org_id. Skips a change whose church, group or person is already deleted. The actor is auth.uid() when that is a profile of the org, else _recorded_actor when that is, else null.';

revoke execute on function public.role_change_record(uuid, uuid, uuid, text, public.group_permission, uuid)
  from public, anon, authenticated;

create function public.role_change_on_group_member() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _same_seat boolean := tg_op = 'UPDATE'
    and new.group_id = old.group_id and new.profile_id = old.profile_id and new.org_id = old.org_id;
begin
  if tg_op <> 'INSERT' and old.role = 'leader'
     and (tg_op = 'DELETE' or new.role <> 'leader' or not _same_seat) then
    perform public.role_change_record(old.org_id, old.group_id, old.profile_id, 'leader_removed', null, null);
  end if;
  if tg_op <> 'DELETE' and new.role = 'leader'
     and (tg_op = 'INSERT' or old.role <> 'leader' or not _same_seat) then
    perform public.role_change_record(new.org_id, new.group_id, new.profile_id, 'leader_added', null,
      case when tg_op = 'INSERT' then new.added_by end);
  end if;
  return null;
end;
$$;

comment on function public.role_change_on_group_member() is
  'Trigger on group_members: records a leader being added or removed in role_changes. Tenant anchor: the changed row''s own org_id.';

revoke execute on function public.role_change_on_group_member() from public, anon, authenticated;

create trigger group_members_role_change
  after insert or update or delete on public.group_members
  for each row execute function public.role_change_on_group_member();

create function public.role_change_on_permission() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- Deleting the giver's account clears granted_by, which changes nobody's permissions.
  if tg_op = 'UPDATE'
     and new.group_id = old.group_id and new.profile_id = old.profile_id
     and new.permission = old.permission and new.org_id = old.org_id then
    return null;
  end if;
  if tg_op <> 'INSERT' then
    perform public.role_change_record(old.org_id, old.group_id, old.profile_id, 'permission_removed', old.permission, null);
  end if;
  if tg_op <> 'DELETE' then
    perform public.role_change_record(new.org_id, new.group_id, new.profile_id, 'permission_added', new.permission,
      case when tg_op = 'INSERT' then new.granted_by end);
  end if;
  return null;
end;
$$;

comment on function public.role_change_on_permission() is
  'Trigger on group_member_permissions: records a permission being given or taken in role_changes, including those a member loses by leaving the group. Tenant anchor: the changed row''s own org_id.';

revoke execute on function public.role_change_on_permission() from public, anon, authenticated;

-- UPDATE is revoked from clients; the trigger covers it so a privileged
-- rewrite of a row is still recorded.
create trigger group_member_permissions_role_change
  after insert or update or delete on public.group_member_permissions
  for each row execute function public.role_change_on_permission();

-- A team is a prayer team only while its group's settings name it, so four
-- writes change who is on one: a team_members row, the setting, deleting the
-- settings row, and deleting the team. Deleting the team is recorded before
-- the row goes (the two triggers after it find no team and record nothing),
-- so each person gets exactly one row whichever order the cascades run in.
--
-- A seat and a setting written in two open transactions cannot see each other,
-- and each would record nothing; a team deleted beside either would record a
-- departure twice. All three triggers first take an advisory lock on the
-- group, so the later one waits and then reads the earlier one's write. Each
-- takes it holding the rows it changes: Postgres locks a row before its BEFORE
-- triggers run, so the lock cannot come first, and one order avoids deadlocks.
create function public.role_change_on_team_member() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _group uuid;
  _same_seat boolean := tg_op = 'UPDATE'
    and new.team_id = old.team_id and new.profile_id = old.profile_id and new.org_id = old.org_id;
begin
  if _same_seat then
    return null;
  end if;
  -- In group id order, so two moves between the same groups cannot deadlock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || g.group_id::text, 0))
  from (
    select distinct t.group_id
    from public.teams t
    where (tg_op <> 'INSERT' and t.id = old.team_id and t.org_id = old.org_id)
       or (tg_op <> 'DELETE' and t.id = new.team_id and t.org_id = new.org_id)
    order by t.group_id
  ) g;
  if tg_op <> 'INSERT' then
    select gs.group_id into _group
    from public.teams t
    join public.group_settings gs
      on gs.group_id = t.group_id and gs.org_id = t.org_id and gs.prayer_team_id = t.id
    where t.id = old.team_id and t.org_id = old.org_id;
    if _group is not null then
      perform public.role_change_record(old.org_id, _group, old.profile_id, 'prayer_team_left', null, null);
    end if;
  end if;
  if tg_op <> 'DELETE' then
    _group := null;
    select gs.group_id into _group
    from public.teams t
    join public.group_settings gs
      on gs.group_id = t.group_id and gs.org_id = t.org_id and gs.prayer_team_id = t.id
    where t.id = new.team_id and t.org_id = new.org_id;
    if _group is not null then
      perform public.role_change_record(new.org_id, _group, new.profile_id, 'prayer_team_joined', null,
        case when tg_op = 'INSERT' then new.assigned_by end);
    end if;
  end if;
  return null;
end;
$$;

comment on function public.role_change_on_team_member() is
  'Trigger on team_members: records joining or leaving a team that is its group''s prayer team in role_changes. Tenant anchor: the changed row''s own org_id; the group comes from the teams row of that org.';

revoke execute on function public.role_change_on_team_member() from public, anon, authenticated;

create trigger team_members_role_change
  after insert or update or delete on public.team_members
  for each row execute function public.role_change_on_team_member();

create function public.role_change_on_prayer_team_setting() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _org uuid := case when tg_op = 'DELETE' then old.org_id else new.org_id end;
  _group uuid := case when tg_op = 'DELETE' then old.group_id else new.group_id end;
  _old uuid := case when tg_op <> 'INSERT' then old.prayer_team_id end;
  _new uuid := case when tg_op <> 'DELETE' then new.prayer_team_id end;
  -- updated_by names this write only when this write set it.
  _recorded uuid := case
    when tg_op = 'INSERT' then new.updated_by
    when tg_op = 'UPDATE' and new.updated_by is distinct from old.updated_by then new.updated_by
  end;
  _member record;
begin
  if _old is not distinct from _new then
    return null;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || _group::text, 0));
  -- Someone on both teams neither left nor joined.
  for _member in
    select tm.profile_id
    from public.team_members tm
    join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
    where tm.team_id = _old and tm.org_id = _org and t.group_id = _group
      and not exists (
        select 1 from public.team_members kept
        where kept.team_id = _new and kept.org_id = _org
          and kept.profile_id = tm.profile_id)
  loop
    perform public.role_change_record(_org, _group, _member.profile_id, 'prayer_team_left', null, _recorded);
  end loop;
  for _member in
    select tm.profile_id
    from public.team_members tm
    join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
    where tm.team_id = _new and tm.org_id = _org and t.group_id = _group
      and not exists (
        select 1 from public.team_members was
        join public.teams wt on wt.id = was.team_id and wt.org_id = was.org_id
        where was.team_id = _old and was.org_id = _org
          and was.profile_id = tm.profile_id)
  loop
    perform public.role_change_record(_org, _group, _member.profile_id, 'prayer_team_joined', null, _recorded);
  end loop;
  return null;
end;
$$;

comment on function public.role_change_on_prayer_team_setting() is
  'Trigger on group_settings: when a group names, switches or turns off its prayer team, or its settings row is deleted while the group remains, records each person who joined or left it in role_changes. Tenant anchor: the changed row''s own org_id; both teams are read within that org and group.';

revoke execute on function public.role_change_on_prayer_team_setting() from public, anon, authenticated;

create trigger group_settings_role_change
  after insert or delete or update of prayer_team_id on public.group_settings
  for each row execute function public.role_change_on_prayer_team_setting();

create function public.role_change_on_team_delete() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _member record;
begin
  -- The rows the cascades are about to change, in the order the other two
  -- triggers hold them, so an open seat or setting write finishes first.
  perform 1 from public.team_members tm
  where tm.team_id = old.id and tm.org_id = old.org_id
  order by tm.profile_id
  for update;
  perform 1 from public.group_settings gs
  where gs.group_id = old.group_id and gs.org_id = old.org_id
  for update;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || old.group_id::text, 0));
  if exists (
    select 1 from public.group_settings gs
    where gs.group_id = old.group_id and gs.org_id = old.org_id and gs.prayer_team_id = old.id
  ) then
    for _member in
      select tm.profile_id from public.team_members tm
      where tm.team_id = old.id and tm.org_id = old.org_id
    loop
      perform public.role_change_record(old.org_id, old.group_id, _member.profile_id, 'prayer_team_left', null, null);
    end loop;
  end if;
  return old;
end;
$$;

comment on function public.role_change_on_team_delete() is
  'Trigger on teams: deleting a group''s prayer team records each of its members leaving it in role_changes, before the cascade removes them. Tenant anchor: the deleted row''s own org_id.';

revoke execute on function public.role_change_on_team_delete() from public, anon, authenticated;

create trigger teams_role_change
  before delete on public.teams
  for each row execute function public.role_change_on_team_delete();

-- ── 4. Usage patterns ─────────────────────────────────────────────────────
-- The previous list plus the role changes page.
create or replace function public.usage_page_patterns() returns text[]
  language sql
  immutable
  set search_path = ''
as $$
  select array[
    '/',
    '/admin',
    '/admin/families',
    '/admin/groups',
    '/admin/groups/[id]',
    '/admin/invite',
    '/admin/members',
    '/admin/members/[id]',
    '/admin/members/invite',
    '/admin/requests',
    '/admin/settings',
    '/admin/settings/church-records',
    '/admin/settings/email',
    '/admin/settings/role-changes',
    '/admin/usage',
    '/calendar',
    '/dashboard',
    '/directory',
    '/directory/anniversaries',
    '/directory/birthdays',
    '/directory/families',
    '/directory/groups',
    '/find-a-group',
    '/forgot-password',
    '/g/[groupId]/about',
    '/g/[groupId]/about/edit',
    '/g/[groupId]/announcements',
    '/g/[groupId]/announcements/[id]/edit',
    '/g/[groupId]/announcements/new',
    '/g/[groupId]/calendar',
    '/g/[groupId]/calendar/[id]',
    '/g/[groupId]/calendar/[id]/edit',
    '/g/[groupId]/calendar/new',
    '/g/[groupId]/dashboard',
    '/g/[groupId]/directory',
    '/g/[groupId]/directory/anniversaries',
    '/g/[groupId]/directory/birthdays',
    '/g/[groupId]/directory/families',
    '/g/[groupId]/directory/groups',
    '/g/[groupId]/give',
    '/g/[groupId]/give/[fundId]/edit',
    '/g/[groupId]/give/new',
    '/g/[groupId]/lectures',
    '/g/[groupId]/lectures/[id]',
    '/g/[groupId]/lectures/[id]/edit',
    '/g/[groupId]/lectures/new',
    '/g/[groupId]/lectures/series',
    '/g/[groupId]/lectures/series/[id]',
    '/g/[groupId]/lectures/series/[id]/edit',
    '/g/[groupId]/lectures/series/new',
    '/g/[groupId]/prayer',
    '/g/[groupId]/serving',
    '/g/[groupId]/serving/[teamId]',
    '/g/[groupId]/settings',
    '/g/[groupId]/settings/permissions',
    '/g/[groupId]/settings/details',
    '/g/[groupId]/settings/invites',
    '/g/[groupId]/settings/labels',
    '/g/[groupId]/settings/privacy',
    '/g/[groupId]/settings/requests',
    '/g/[groupId]/settings/serving',
    '/g/[groupId]/settings/teams',
    '/g/[groupId]/supper-club',
    '/g/[groupId]/supper-club/rotations/[rotationId]',
    '/g/[groupId]/supper-club/rotations/[rotationId]/edit',
    '/g/[groupId]/supper-club/rotations/[rotationId]/tables',
    '/g/[groupId]/supper-club/rotations/new',
    '/household',
    '/join/[token]',
    '/join/family/[token]',
    '/link-account/[token]',
    '/login',
    '/platform',
    '/platform/organizations',
    '/platform/organizations/[id]',
    '/platform/usage',
    '/privacy',
    '/profile',
    '/profile/setup',
    '/serving/go',
    '/settings',
    '/setup-account',
    '/terms',
    '/update-password'
  ]::text[];
$$;
