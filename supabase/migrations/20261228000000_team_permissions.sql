-- A leader can give a team permissions. Everyone on the team holds them while
-- they are on it, on top of their own: a person's permissions are their own
-- ticks plus every permission of every team they are on. Nothing here takes a
-- permission away, and no policy changes: has_group_permission() learns to
-- count teams, and every policy already asks it.
--
-- A team that carries permissions is a way to hand them out, so its roster and
-- its permissions are the group leader's alone. Manage teams, a team lead and a
-- church admin who does not lead the group cannot change either, and cannot
-- move the team to another group.
--
-- Giving or taking a team's permission, and joining or leaving a team that
-- carries any, are written to role_changes by triggers.

-- ── 1. The table ──────────────────────────────────────────────────────────
create table public.team_permissions (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  team_id uuid not null,
  group_id uuid not null,
  permission public.group_permission not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (team_id, permission),
  -- Carries the team's group, so a permission cannot outlive a move to another
  -- group: the update of teams.group_id is refused while a row points at it.
  constraint team_permissions_team_fkey
    foreign key (team_id, group_id, org_id)
    references public.teams (id, group_id, org_id) on delete cascade
);

comment on table public.team_permissions is
  'A permission a leader gave a team of their group: everyone on the team holds it while they are on it. Only a group leader writes it. Deleting the team removes it. Decide access only through has_group_permission().';

create index team_permissions_group_idx on public.team_permissions (group_id, permission);
create index team_permissions_org_id_idx on public.team_permissions (org_id);

alter table public.team_permissions enable row level security;

revoke all on public.team_permissions from anon;
revoke update, truncate on public.team_permissions from authenticated;

create policy "org isolation" on public.team_permissions
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Group members and admins can view team permissions" on public.team_permissions
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and ((select public.is_admin()) or public.is_group_member(group_id)));

-- Leader-only, like giving a person a permission: these ask is_group_leader()
-- and not a permission, so Manage teams cannot give a team permissions.
create policy "Leaders can give team permissions" on public.team_permissions
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and public.is_group_leader(group_id)
    and granted_by = (select auth.uid()));

create policy "Leaders can take team permissions" on public.team_permissions
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and public.is_group_leader(group_id));

-- ── 2. Access ─────────────────────────────────────────────────────────────
-- A seat on a team needs membership of the team's group (a trigger on
-- team_members), and leaving the group removes the seat, so the team arm needs
-- no join to group_members.
create or replace function public.has_group_permission(_group_id uuid, _permission public.group_permission) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select public.is_group_leader(_group_id)
    or exists (
      select 1 from public.group_member_permissions a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.profile_id = auth.uid()
        and a.group_id = _group_id
        and a.permission = _permission
        and a.org_id = public.app_current_org_id()
        and p.role <> 'pending'
    )
    or exists (
      select 1 from public.team_permissions tp
      join public.team_members tm on tm.team_id = tp.team_id and tm.org_id = tp.org_id
      join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
      where tm.profile_id = auth.uid()
        and tp.group_id = _group_id
        and tp.permission = _permission
        and tp.org_id = public.app_current_org_id()
        and p.role <> 'pending'
    );
$$;

comment on function public.has_group_permission(uuid, public.group_permission) is
  'True when the caller (auth.uid()) is a non-pending leader of the group, holds the permission in it, or is on a team of the group that carries it. Caller and org resolved from auth.uid() only. The only reader of group_member_permissions and team_permissions that decides access: every policy, definer function and app check asks this.';

-- The team arm trusts a seat to mean group membership, so the seat check holds
-- the membership row: a removal running beside it waits for the seat to commit,
-- and its cleanup then removes the seat.
create or replace function public.team_member_requires_group_membership() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _group uuid;
begin
  -- A missing team is the FK's to refuse; a team with no group predates the
  -- group model and has nothing to check against. The lock waits out a move to
  -- another group, whose prune cannot see this seat, and reads where it landed.
  select t.group_id into _group
  from public.teams t
  where t.id = new.team_id and t.org_id = new.org_id
  for share of t;
  if _group is null then
    return new;
  end if;
  -- Shared with other seats, exclusive against a permission being given to
  -- the team: the insert policy runs after this, so it sees a permission
  -- committed while this waited.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('public.team_permissions:team:' || new.team_id::text, 0));
  perform 1 from public.group_members gm
  where gm.group_id = _group
    and gm.org_id = new.org_id
    and gm.profile_id = new.profile_id
  for key share of gm;
  if not found then
    raise exception 'team_members: profile % is not a member of the group that owns team %',
      new.profile_id, new.team_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.team_member_requires_group_membership() from public, anon, authenticated;

comment on table public.group_member_permissions is
  'A permission a leader gave one member of their group. Leaving the group removes it. Leaders hold every permission without a row here, and a team can carry permissions for its members (team_permissions). Decide access only through has_group_permission().';

-- Volatile so it reads what is committed when it runs, not when the statement
-- began: a seat waits out a permission being given to its team, and must then
-- be judged against that permission.
create or replace function public.can_change_team_members(_team_id uuid, _row_is_lead boolean) returns boolean
  language sql volatile security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and case
        when exists (
          select 1 from public.team_permissions tp
          where tp.team_id = t.id and tp.org_id = t.org_id
        ) then public.is_group_leader(t.group_id)
        when public.is_prayer_team(t.id)
        then public.is_group_leader(t.group_id)
             or (public.is_team_lead(t.id) and not _row_is_lead)
        else public.is_admin()
             or public.has_group_permission(t.group_id, 'teams')
             or (public.is_team_lead(t.id) and not _row_is_lead)
      end
  );
$$;

comment on function public.can_change_team_members(uuid, boolean) is
  'True when the caller may add, change or remove a team_members row on the team (_row_is_lead: the row is or becomes a lead). The roster of a team that carries permissions is the group leader''s only: no Manage teams, team lead or church admin arm, since a seat on it hands out its permissions. The prayer team''s roster is the group leader''s and, for non-leads, the team lead''s only. Org resolved from auth.uid().';

-- Giving a team a permission waits for any seat being written on it, and holds
-- off new ones until it commits, so no seat is allowed under the rules of a
-- team without permissions and then lands on one that has them.
create function public.team_permissions_hold_team() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.team_permissions:team:' || new.team_id::text, 0));
  return new;
end;
$$;

comment on function public.team_permissions_hold_team() is
  'Trigger on team_permissions: takes the team''s advisory lock before a permission is given, the lock team_member_requires_group_membership() takes shared for a seat. Reads and writes no table.';

revoke execute on function public.team_permissions_hold_team() from public, anon, authenticated;

create trigger team_permissions_hold_team
  before insert on public.team_permissions
  for each row execute function public.team_permissions_hold_team();

-- The teams delete policy lets Manage teams delete a team. Deleting one that
-- carries permissions takes them from its members, so that is refused here
-- without rewriting the policy.
create function public.teams_permission_team_guard() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- The service role, and a cascade from deleting the group or the church, pass.
  if auth.uid() is null
     or not exists (
       select 1 from public.team_permissions tp
       where tp.team_id = old.id and tp.org_id = old.org_id)
     or not exists (select 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id)
     or not exists (select 1 from public.organizations o where o.id = old.org_id) then
    return old;
  end if;
  if old.org_id = public.app_current_org_id()
     and (public.is_group_leader(old.group_id) or public.is_admin()) then
    return old;
  end if;
  raise exception 'only a group leader or a church admin deletes a team that carries permissions'
    using errcode = 'TP001';
end;
$$;

comment on function public.teams_permission_team_guard() is
  'Trigger on teams: refuses deleting a team that carries permissions (TP001) unless the caller leads its group or is a church admin. Tenant anchor: the deleted row''s own org_id, which must be the caller''s. The service role and a cascade from deleting the group or the church pass.';

revoke execute on function public.teams_permission_team_guard() from public, anon, authenticated;

-- Named to fire before teams_role_change, so a refused delete records nothing.
create trigger teams_permission_team_guard
  before delete on public.teams
  for each row execute function public.teams_permission_team_guard();

-- ── 3. The role-change record learns teams ────────────────────────────────
-- The record keeps the team's name, so a blank one would read as no team.
update public.teams set name = 'Team' where btrim(name) = '';
alter table public.teams
  add constraint teams_name_not_blank check (btrim(name) <> '');

alter table public.role_changes
  -- History, not a reference: no FK, because the audit insert of a seat
  -- removal would wait on the team row a team deletion holds while it waits on
  -- that seat.
  add column team_id uuid,
  -- The name at the time, so the record still reads after the team is deleted.
  add column team_name text,
  alter column profile_id drop not null,
  drop constraint role_changes_change_check,
  drop constraint role_changes_permission_check,
  add constraint role_changes_change_check check (change in (
    'leader_added', 'leader_removed',
    'permission_added', 'permission_removed',
    'prayer_team_joined', 'prayer_team_left',
    'team_permission_added', 'team_permission_removed',
    'team_joined', 'team_left')),
  add constraint role_changes_permission_check
    check ((permission is not null) = (change in (
      'permission_added', 'permission_removed',
      'team_permission_added', 'team_permission_removed'))),
  -- A team being given or losing a permission happens to the team, not a person.
  add constraint role_changes_profile_check
    check ((profile_id is null) = (change in ('team_permission_added', 'team_permission_removed'))),
  add constraint role_changes_team_name_check
    check ((team_name is not null) = (change in (
      'team_permission_added', 'team_permission_removed', 'team_joined', 'team_left')));

comment on table public.role_changes is
  'One row each time someone becomes or stops being a group leader, gains or loses a permission, joins or leaves a group''s prayer team, or starts or stops getting permissions from a team (team_joined, team_left), and each time a team is given or loses a permission (team_permission_added, team_permission_removed: no person, the team''s name kept). Written only by the role_change triggers on group_members, group_member_permissions, team_permissions, team_members, teams and group_settings; no client can write it. Church admins read it. Deleting the person or the group deletes its rows.';

-- Not SECURITY DEFINER and executable by no client role, like
-- role_change_record(): it runs only inside the definer triggers below.
create function public.role_change_record_team(
  _org_id uuid,
  _group_id uuid,
  _team_id uuid,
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
  _team_name text;
begin
  -- A cascade from deleting the church, the group, the team or the person is
  -- not a change of its own: deleting the team is recorded before it goes.
  select t.name into _team_name
  from public.teams t
  where t.id = _team_id and t.org_id = _org_id and t.group_id = _group_id;
  if _team_name is null
     or not exists (select 1 from public.organizations o where o.id = _org_id)
     or not exists (select 1 from public.groups g where g.id = _group_id and g.org_id = _org_id)
     or (_profile_id is not null and not exists (
       select 1 from public.profiles p where p.id = _profile_id and p.org_id = _org_id)) then
    return;
  end if;

  select p.id into _actor
  from public.profiles p
  where p.org_id = _org_id and p.id in (auth.uid(), _recorded_actor)
  order by (p.id = auth.uid()) desc
  limit 1;

  insert into public.role_changes (org_id, group_id, team_id, team_name, profile_id, actor_id, change, permission)
  values (_org_id, _group_id, _team_id, _team_name, _profile_id, _actor, _change, _permission);
end;
$$;

comment on function public.role_change_record_team(uuid, uuid, uuid, uuid, text, public.group_permission, uuid) is
  'Writes one role_changes row about a team; called only by the role_change triggers, with the changed row''s own org_id. _profile_id is null for a permission given to or taken from the team. Skips a change whose church, group, team or person is already deleted. The actor is auth.uid() when that is a profile of the org, else _recorded_actor when that is, else null.';

revoke execute on function public.role_change_record_team(uuid, uuid, uuid, uuid, text, public.group_permission, uuid)
  from public, anon, authenticated;

-- Statement-level, because whether a permission is the team's first or last
-- can only be told once every row of the statement is in place. It takes the
-- group lock the seat, setting and team-delete triggers take, holding the rows
-- it changed and nothing else, so a seat written beside a team's first
-- permission is recorded by whichever of the two comes second.
create function public.role_change_on_team_permission() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _removed public.team_permissions[] := '{}';
  _added public.team_permissions[] := '{}';
  _team record;
  _row public.team_permissions;
  _member record;
begin
  if tg_op = 'INSERT' then
    select coalesce(array_agg(
      (n.org_id, n.team_id, n.group_id, n.permission, n.granted_by, n.granted_at)::public.team_permissions), '{}')
    into _added from changed_new n;
  elsif tg_op = 'DELETE' then
    select coalesce(array_agg(
      (o.org_id, o.team_id, o.group_id, o.permission, o.granted_by, o.granted_at)::public.team_permissions), '{}')
    into _removed from changed_old o;
  else
    -- Deleting the giver's account clears granted_by, which changes no team's permissions.
    select coalesce(array_agg(
      (o.org_id, o.team_id, o.group_id, o.permission, o.granted_by, o.granted_at)::public.team_permissions), '{}')
    into _removed from changed_old o
    where not exists (
      select 1 from changed_new n
      where n.team_id = o.team_id and n.permission = o.permission
        and n.group_id = o.group_id and n.org_id = o.org_id);
    select coalesce(array_agg(
      (n.org_id, n.team_id, n.group_id, n.permission, null, n.granted_at)::public.team_permissions), '{}')
    into _added from changed_new n
    where not exists (
      select 1 from changed_old o
      where o.team_id = n.team_id and o.permission = n.permission
        and o.group_id = n.group_id and o.org_id = n.org_id);
  end if;
  if cardinality(_removed) = 0 and cardinality(_added) = 0 then
    return null;
  end if;

  -- In group id order, like the seat trigger.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || g.group_id::text, 0))
  from (
    select distinct c.group_id from unnest(_removed || _added) c order by c.group_id
  ) g;

  for _team in
    select c.org_id, c.team_id, c.group_id,
      not exists (
        select 1 from public.team_permissions k
        where k.team_id = c.team_id and k.org_id = c.org_id
      ) as was_last
    from unnest(_removed) c
    group by c.org_id, c.team_id, c.group_id
    order by c.team_id
  loop
    foreach _row in array _removed loop
      if _row.team_id = _team.team_id and _row.org_id = _team.org_id then
        perform public.role_change_record_team(
          _row.org_id, _row.group_id, _row.team_id, null, 'team_permission_removed', _row.permission, null);
      end if;
    end loop;
    if _team.was_last then
      for _member in
        select tm.profile_id from public.team_members tm
        where tm.team_id = _team.team_id and tm.org_id = _team.org_id
        order by tm.profile_id
      loop
        perform public.role_change_record_team(
          _team.org_id, _team.group_id, _team.team_id, _member.profile_id, 'team_left', null, null);
      end loop;
    end if;
  end loop;

  for _team in
    select c.org_id, c.team_id, c.group_id,
      (array_agg(c.granted_by order by c.permission))[1] as granted_by,
      -- Every permission the team holds came with this statement.
      not exists (
        select 1 from public.team_permissions k
        where k.team_id = c.team_id and k.org_id = c.org_id
          and not exists (
            select 1 from unnest(_added) a
            where a.team_id = k.team_id and a.org_id = k.org_id and a.permission = k.permission)
      ) and not exists (
        select 1 from unnest(_removed) r
        where r.team_id = c.team_id and r.org_id = c.org_id
      ) as is_first
    from unnest(_added) c
    group by c.org_id, c.team_id, c.group_id
    order by c.team_id
  loop
    foreach _row in array _added loop
      if _row.team_id = _team.team_id and _row.org_id = _team.org_id then
        perform public.role_change_record_team(
          _row.org_id, _row.group_id, _row.team_id, null, 'team_permission_added', _row.permission, _row.granted_by);
      end if;
    end loop;
    if _team.is_first then
      for _member in
        select tm.profile_id from public.team_members tm
        where tm.team_id = _team.team_id and tm.org_id = _team.org_id
        order by tm.profile_id
      loop
        perform public.role_change_record_team(
          _team.org_id, _team.group_id, _team.team_id, _member.profile_id, 'team_joined', null, _team.granted_by);
      end loop;
    end if;
  end loop;
  return null;
end;
$$;

comment on function public.role_change_on_team_permission() is
  'Statement trigger on team_permissions: records each permission a team is given or loses in role_changes, and, when a team gets its first permission or loses its last, each of its members starting or stopping to get permissions from it. Tenant anchor: the changed rows'' own org_id; members are read within that org and team.';

revoke execute on function public.role_change_on_team_permission() from public, anon, authenticated;

create trigger team_permissions_role_change_insert
  after insert on public.team_permissions
  referencing new table as changed_new
  for each statement execute function public.role_change_on_team_permission();

create trigger team_permissions_role_change_delete
  after delete on public.team_permissions
  referencing old table as changed_old
  for each statement execute function public.role_change_on_team_permission();

-- UPDATE is revoked from clients; the trigger covers it so a privileged
-- rewrite of a row is still recorded.
create trigger team_permissions_role_change_update
  after update on public.team_permissions
  referencing old table as changed_old new table as changed_new
  for each statement execute function public.role_change_on_team_permission();

create or replace function public.role_change_on_team_member() returns trigger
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
    _group := null;
    select t.group_id into _group
    from public.teams t
    where t.id = old.team_id and t.org_id = old.org_id
      and exists (
        select 1 from public.team_permissions tp
        where tp.team_id = t.id and tp.org_id = t.org_id);
    if _group is not null then
      perform public.role_change_record_team(old.org_id, _group, old.team_id, old.profile_id, 'team_left', null, null);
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
    _group := null;
    select t.group_id into _group
    from public.teams t
    where t.id = new.team_id and t.org_id = new.org_id
      and exists (
        select 1 from public.team_permissions tp
        where tp.team_id = t.id and tp.org_id = t.org_id);
    if _group is not null then
      perform public.role_change_record_team(new.org_id, _group, new.team_id, new.profile_id, 'team_joined', null,
        case when tg_op = 'INSERT' then new.assigned_by end);
    end if;
  end if;
  return null;
end;
$$;

comment on function public.role_change_on_team_member() is
  'Trigger on team_members: records joining or leaving a team that is its group''s prayer team, and joining or leaving a team that carries permissions, in role_changes. Tenant anchor: the changed row''s own org_id; the group comes from the teams row of that org.';

create or replace function public.role_change_on_team_delete() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _member record;
  _permission record;
  _carries boolean;
begin
  -- The rows the cascades are about to change, in the order the other
  -- triggers hold them, so an open seat, setting or team-permission write
  -- finishes first. Rows before the group lock, always.
  perform 1 from public.team_members tm
  where tm.team_id = old.id and tm.org_id = old.org_id
  order by tm.profile_id
  for update;
  perform 1 from public.group_settings gs
  where gs.group_id = old.group_id and gs.org_id = old.org_id
  for update;
  perform 1 from public.team_permissions tp
  where tp.team_id = old.id and tp.org_id = old.org_id
  order by tp.permission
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
  _carries := exists (
    select 1 from public.team_permissions tp
    where tp.team_id = old.id and tp.org_id = old.org_id);
  if _carries then
    for _member in
      select tm.profile_id from public.team_members tm
      where tm.team_id = old.id and tm.org_id = old.org_id
      order by tm.profile_id
    loop
      perform public.role_change_record_team(old.org_id, old.group_id, old.id, _member.profile_id, 'team_left', null, null);
    end loop;
    for _permission in
      select tp.permission from public.team_permissions tp
      where tp.team_id = old.id and tp.org_id = old.org_id
      order by tp.permission
    loop
      perform public.role_change_record_team(
        old.org_id, old.group_id, old.id, null, 'team_permission_removed', _permission.permission, null);
    end loop;
  end if;
  return old;
end;
$$;

comment on function public.role_change_on_team_delete() is
  'Trigger on teams: deleting a group''s prayer team, or a team that carries permissions, records each of its members leaving it and each permission it loses in role_changes, before the cascades remove them. Tenant anchor: the deleted row''s own org_id.';
