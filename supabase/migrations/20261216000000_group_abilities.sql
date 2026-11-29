-- Leaders can give members parts of the job. An ability is one of a fixed
-- list, stored per person per group; a leader holds every ability without a
-- row. Role names ("Event planner", "Treasurer") are shortcuts in the app
-- that tick abilities: nothing here knows them.
--
--   members        add and remove members, requests to join, invite links, labels
--   calendar       events, calendars and their images
--   announcements  write, publish and delete announcements, and read drafts
--   lessons        lessons and series
--   teams          teams, their members (not the prayer team's), serving
--   supper_club    run Supper club
--   prayer         delete whole-group prayer requests and comments
--   giving         the group's funds and their payment methods
--
-- Leader-only, through policies this migration leaves alone: making or
-- removing leaders (the group_members UPDATE policy is the only path that
-- changes role), giving or taking abilities, group settings (which hold the
-- prayer team switch), the about page and class teachers.
--
-- A group can name one of its teams its prayer team. A request shared with it
-- is read, commented on and counted only by its poster and that team's
-- members: leaders and church admins included in the exclusion.

-- ── Abilities ─────────────────────────────────────────────────────────────

create type public.group_ability as enum (
  'members', 'calendar', 'announcements', 'lessons', 'teams', 'supper_club', 'prayer', 'giving'
);

comment on type public.group_ability is
  'A part of a leader''s job a leader can give a member of their group. The app reads this list from the generated types.';

create table public.group_member_abilities (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  group_id uuid not null,
  profile_id uuid not null,
  ability public.group_ability not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (group_id, profile_id, ability),
  constraint group_member_abilities_member_fkey
    foreign key (group_id, profile_id, org_id)
    references public.group_members (group_id, profile_id, org_id) on delete cascade
);

comment on table public.group_member_abilities is
  'An ability a leader gave one member of their group. Leaving the group removes it. Leaders hold every ability without a row here. Decide access only through has_group_ability().';

create index group_member_abilities_profile_idx on public.group_member_abilities (profile_id, org_id);

alter table public.group_member_abilities enable row level security;

revoke all on public.group_member_abilities from anon;
revoke update, truncate on public.group_member_abilities from authenticated;

-- Constraint: this is the only reader of group_member_abilities that decides
-- access. Every policy, definer function and app check asks it, so abilities a
-- team carries for its members are added here and nowhere else.
create function public.has_group_ability(_group_id uuid, _ability public.group_ability) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select public.is_group_leader(_group_id)
    or exists (
      select 1 from public.group_member_abilities a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.profile_id = auth.uid()
        and a.group_id = _group_id
        and a.ability = _ability
        and a.org_id = public.app_current_org_id()
        and p.role <> 'pending'
    );
$$;

comment on function public.has_group_ability(uuid, public.group_ability) is
  'True when the caller (auth.uid()) is a non-pending leader of the group or holds the ability in it. Caller and org resolved from auth.uid() only. The only reader of group_member_abilities that decides access: every policy, definer function and app check asks this, so abilities a team carries for its members are added here and nowhere else.';

revoke execute on function public.has_group_ability(uuid, public.group_ability) from public, anon;
grant execute on function public.has_group_ability(uuid, public.group_ability) to authenticated, service_role;

-- The app learns the caller's abilities only through this, so its checks go
-- through has_group_ability() too.
create function public.my_group_abilities(_org_id uuid)
  returns table (group_id uuid, ability public.group_ability)
  language sql stable security invoker
  set search_path = ''
as $$
  select gm.group_id, a.ability
  from public.group_members gm
  cross join unnest(enum_range(null::public.group_ability)) as a (ability)
  where gm.profile_id = auth.uid()
    and gm.org_id = _org_id
    and _org_id = public.app_current_org_id()
    and public.has_group_ability(gm.group_id, a.ability);
$$;

comment on function public.my_group_abilities(uuid) is
  'The caller''s abilities in each of their groups in _org_id, which must be their own org (otherwise no rows). Security invoker; every row is decided by has_group_ability().';

revoke execute on function public.my_group_abilities(uuid) from public, anon;
grant execute on function public.my_group_abilities(uuid) to authenticated;

create policy "org isolation" on public.group_member_abilities
  as restrictive to authenticated, anon
  using (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Group members and admins can view abilities" on public.group_member_abilities
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and ((select public.is_admin()) or public.is_group_member(group_id)));

-- Giving and taking abilities is leader-only, so these ask is_group_leader()
-- and not an ability.
create policy "Leaders can give abilities" on public.group_member_abilities
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and public.is_group_leader(group_id)
    and granted_by = (select auth.uid()));

create policy "Leaders can take abilities" on public.group_member_abilities
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and public.is_group_leader(group_id));

-- ── A group keeps a leader ────────────────────────────────────────────────

-- Applies to church admins and definer paths too. A cascade from deleting the
-- group, the person or the church is let through: the parent row is already
-- gone when this fires, and account deletion warns about the groups it leaves
-- without a leader.
create function public.group_members_keep_a_leader() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if old.role <> 'leader' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'leader' and new.group_id = old.group_id then
    return new;
  end if;
  if tg_op = 'DELETE' and (
    not exists (select 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id)
    or not exists (select 1 from public.profiles p where p.id = old.profile_id and p.org_id = old.org_id)
    or not exists (select 1 from public.organizations o where o.id = old.org_id)
  ) then
    return old;
  end if;

  -- Serialises two leaders demoting each other. NO KEY UPDATE leaves the
  -- KEY SHARE locks that member inserts take alone.
  perform 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id for no key update;

  if not exists (
    select 1 from public.group_members gm
    where gm.group_id = old.group_id
      and gm.org_id = old.org_id
      and gm.id <> old.id
      and gm.role = 'leader'
  ) then
    raise exception 'a group needs at least one leader' using errcode = 'GL001';
  end if;
  return coalesce(new, old);
end;
$$;

comment on function public.group_members_keep_a_leader() is
  'Trigger on group_members: refuses removing or demoting a group''s last leader (GL001), for everyone. Tenant anchor: the row''s own org_id. A cascade from deleting the group, the person or the church passes.';

revoke execute on function public.group_members_keep_a_leader() from public, anon, authenticated;

create trigger group_members_keep_a_leader
  before update or delete on public.group_members
  for each row execute function public.group_members_keep_a_leader();

-- ── Prayer team ───────────────────────────────────────────────────────────

alter table public.teams
  add constraint teams_id_group_org_unique unique (id, group_id, org_id);

alter table public.group_settings
  add column prayer_team_id uuid,
  add constraint group_settings_prayer_team_fkey
    foreign key (prayer_team_id, group_id, org_id)
    references public.teams (id, group_id, org_id) on delete set null (prayer_team_id);

comment on column public.group_settings.prayer_team_id is
  'The group''s prayer team; null means it is off. Deleting the team turns it off.';

-- A deleted team leaves its requests on audience = prayer_team with no team,
-- which keeps them poster-only rather than widening them to the group.
create type public.prayer_audience as enum ('group', 'prayer_team');

alter table public.prayer_requests
  add column audience public.prayer_audience not null default 'group',
  add column prayer_team_id uuid,
  add constraint prayer_requests_prayer_team_fkey
    foreign key (prayer_team_id, group_id, org_id)
    references public.teams (id, group_id, org_id) on delete set null (prayer_team_id),
  add constraint prayer_requests_audience_shape check (
    (audience = 'group' and prayer_team_id is null)
    or (audience = 'prayer_team' and not is_anonymous and author_id is not null)
  );

comment on column public.prayer_requests.audience is
  'group: the whole group reads it. prayer_team: only the poster and the members of prayer_team_id while it is the group''s prayer team; always named.';

grant select (audience, prayer_team_id) on public.prayer_requests to anon, authenticated;

create function public.is_prayer_team(_team_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.group_settings gs
    where gs.prayer_team_id = _team_id
      and gs.org_id = public.app_current_org_id()
  );
$$;

comment on function public.is_prayer_team(uuid) is
  'True when the team, in the caller''s own org, is its group''s prayer team. Org resolved from auth.uid().';

-- Team membership is the only way in: no leader or ability arm.
create function public.is_prayer_team_member(_group_id uuid, _team_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.group_settings gs
    join public.team_members tm on tm.team_id = gs.prayer_team_id and tm.org_id = gs.org_id
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where gs.group_id = _group_id
      and gs.prayer_team_id = _team_id
      and gs.org_id = public.app_current_org_id()
      and tm.profile_id = auth.uid()
      and p.role <> 'pending'
  );
$$;

comment on function public.is_prayer_team_member(uuid, uuid) is
  'True when _team_id is the group''s prayer team and the caller (auth.uid(), non-pending) is on it. Leaders and church admins get no arm. Org resolved from auth.uid().';

create function public.is_prayer_team_lead(_group_id uuid, _team_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.group_settings gs
    join public.team_members tm on tm.team_id = gs.prayer_team_id and tm.org_id = gs.org_id
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where gs.group_id = _group_id
      and gs.prayer_team_id = _team_id
      and gs.org_id = public.app_current_org_id()
      and tm.profile_id = auth.uid()
      and tm.is_leader
      and p.role <> 'pending'
  );
$$;

comment on function public.is_prayer_team_lead(uuid, uuid) is
  'True when _team_id is the group''s prayer team and the caller (auth.uid(), non-pending) is its lead. Org resolved from auth.uid().';

-- Writes stay on the service key, so this decides who the routes let delete a
-- request and its comments.
create function public.can_moderate_prayer_request(_request_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.prayer_requests r
    where r.id = _request_id
      and r.org_id = public.app_current_org_id()
      and public.is_group_member(r.group_id)
      and case r.audience
        when 'group' then public.has_group_ability(r.group_id, 'prayer')
        else public.is_prayer_team_lead(r.group_id, r.prayer_team_id)
      end
  );
$$;

comment on function public.can_moderate_prayer_request(uuid) is
  'True when the caller may delete the request and its comments (only its author edits it): the prayer ability on a whole-group request, the prayer team''s lead on a prayer-team request. Org resolved from auth.uid().';

create function public.can_change_team_members(_team_id uuid, _row_is_lead boolean) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and case when public.is_prayer_team(t.id)
        then public.is_group_leader(t.group_id)
             or (public.is_team_lead(t.id) and not _row_is_lead)
        else public.is_admin()
             or public.has_group_ability(t.group_id, 'teams')
             or (public.is_team_lead(t.id) and not _row_is_lead)
      end
  );
$$;

comment on function public.can_change_team_members(uuid, boolean) is
  'True when the caller may add, change or remove a team_members row on the team (_row_is_lead: the row is or becomes a lead). The prayer team''s roster is the group leader''s and, for non-leads, the team lead''s only. Org resolved from auth.uid().';

do $$
declare
  f text;
begin
  foreach f in array array[
    'is_prayer_team(uuid)',
    'is_prayer_team_member(uuid, uuid)',
    'is_prayer_team_lead(uuid, uuid)',
    'can_moderate_prayer_request(uuid)',
    'can_change_team_members(uuid, boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- ── Ability arms on existing policies ─────────────────────────────────────
-- Each policy keeps its command, roles and other arms; is_group_leader() is
-- replaced by has_group_ability() with the part of the job it guards.

drop policy "Addresses read by party, its guests and leaders" on public.supper_party_addresses;
CREATE POLICY "Addresses read by party, its guests and managers" ON "public"."supper_party_addresses" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club') OR ("party_id" = ANY (( SELECT "public"."supper_address_party_ids"() AS "supper_address_party_ids")::"uuid"[])))));

drop policy "Food notes read by party, its hosts and leaders" on public.supper_party_notes;
CREATE POLICY "Food notes read by party, its hosts and managers" ON "public"."supper_party_notes" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club') OR ("party_id" = ANY (( SELECT "public"."supper_food_note_party_ids"() AS "supper_food_note_party_ids")::"uuid"[])))));

drop policy "Group leaders and self-stewards can create funds" on public.giving_funds;
CREATE POLICY "Giving managers and self-stewards can create funds" ON "public"."giving_funds" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("public"."has_group_ability"("group_id", 'giving') OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND "public"."is_group_member"("group_id") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid"))))));

drop policy "Group leaders and stewards can delete funds" on public.giving_funds;
CREATE POLICY "Giving managers and stewards can delete funds" ON "public"."giving_funds" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'giving') OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id")))));

drop policy "Group leaders and stewards can update funds" on public.giving_funds;
CREATE POLICY "Giving managers and stewards can update funds" ON "public"."giving_funds" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'giving') OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ("public"."has_group_ability"("group_id", 'giving') OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid"))))));

drop policy "Group leaders can delete announcements" on public.announcements;
CREATE POLICY "Announcement managers can delete announcements" ON "public"."announcements" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'announcements')));

drop policy "Group leaders can delete events" on public.events;
CREATE POLICY "Calendar managers can delete events" ON "public"."events" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar')));

drop policy "Group leaders can delete lectures" on public.lectures;
CREATE POLICY "Lesson managers can delete lectures" ON "public"."lectures" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons')));

drop policy "Group leaders can delete series" on public.lecture_series;
CREATE POLICY "Lesson managers can delete series" ON "public"."lecture_series" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons')));

drop policy "Group leaders can delete serving settings" on public.serving_team_settings;
CREATE POLICY "Team managers can delete serving settings" ON "public"."serving_team_settings" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams'))))));

drop policy "Group leaders can insert announcements" on public.announcements;
CREATE POLICY "Announcement managers can insert announcements" ON "public"."announcements" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'announcements')));

drop policy "Group leaders can insert event calendars" on public.event_calendars;
CREATE POLICY "Calendar managers can insert event calendars" ON "public"."event_calendars" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar')));

drop policy "Group leaders can insert events" on public.events;
CREATE POLICY "Calendar managers can insert events" ON "public"."events" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar')));

drop policy "Group leaders can insert lectures" on public.lectures;
CREATE POLICY "Lesson managers can insert lectures" ON "public"."lectures" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons')));

drop policy "Group leaders can insert series" on public.lecture_series;
CREATE POLICY "Lesson managers can insert series" ON "public"."lecture_series" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons')));

drop policy "Group leaders can update announcements" on public.announcements;
CREATE POLICY "Announcement managers can update announcements" ON "public"."announcements" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'announcements'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'announcements')));

drop policy "Group leaders can update event calendars" on public.event_calendars;
CREATE POLICY "Calendar managers can update event calendars" ON "public"."event_calendars" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar')));

drop policy "Group leaders can update events" on public.events;
CREATE POLICY "Calendar managers can update events" ON "public"."events" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'calendar')));

drop policy "Group leaders can update lectures" on public.lectures;
-- A lesson's creator edits it without the lessons ability, but can't hand it
-- to someone else or delete it.
CREATE POLICY "Lesson managers and creators can update lectures" ON "public"."lectures" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'lessons') OR (("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'lessons') OR (("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id")))));

drop policy "Group leaders can update series" on public.lecture_series;
CREATE POLICY "Lesson managers can update series" ON "public"."lecture_series" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'lessons')));

drop policy "Group members can view giving funds" on public.giving_funds;
CREATE POLICY "Group members can view giving funds" ON "public"."giving_funds" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ((("steward_id" IS NOT NULL) AND (NOT "needs_review")) OR "public"."has_group_ability"("group_id", 'giving') OR ("steward_id" = ( SELECT "auth"."uid"() AS "uid")))));

drop policy "Group members can view published announcements" on public.announcements;
CREATE POLICY "Group members can view published announcements" ON "public"."announcements" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ("is_published" OR "public"."has_group_ability"("group_id", 'announcements'))));

drop policy "Host or leaders change a supper" on public.suppers;
CREATE POLICY "Host or managers change a supper" ON "public"."suppers" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[]))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])))));

drop policy "Host or leaders set contributions" on public.supper_contributions;
CREATE POLICY "Host or managers set contributions" ON "public"."supper_contributions" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE (("d"."id" = "supper_contributions"."supper_id") AND ("d"."host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE (("d"."id" = "supper_contributions"."supper_id") AND ("d"."host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[]))))))));

drop policy "Leaders add rotation dates" on public.supper_rotation_dates;
CREATE POLICY "Managers add rotation dates" ON "public"."supper_rotation_dates" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Leaders add rotations" on public.supper_rotations;
CREATE POLICY "Managers add rotations" ON "public"."supper_rotations" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Leaders and admins can create group invites" on public.group_invites;
CREATE POLICY "Member managers and admins can create group invites" ON "public"."group_invites" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("revoked_at" IS NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can delete group labels" on public.group_labels;
CREATE POLICY "Member managers and admins can delete group labels" ON "public"."group_labels" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can delete group member labels" on public.group_member_labels;
CREATE POLICY "Member managers and admins can delete group member labels" ON "public"."group_member_labels" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can insert group labels" on public.group_labels;
CREATE POLICY "Member managers and admins can insert group labels" ON "public"."group_labels" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can insert group member labels" on public.group_member_labels;
CREATE POLICY "Member managers and admins can insert group member labels" ON "public"."group_member_labels" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can insert teams" on public.teams;
CREATE POLICY "Team managers and admins can insert teams" ON "public"."teams" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'teams'))));

drop policy "Leaders and admins can revoke group invites" on public.group_invites;
CREATE POLICY "Member managers and admins can revoke group invites" ON "public"."group_invites" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("revoked_at" IS NOT NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can update group labels" on public.group_labels;
CREATE POLICY "Member managers and admins can update group labels" ON "public"."group_labels" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can update teams" on public.teams;
CREATE POLICY "Team managers and admins can update teams" ON "public"."teams" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'teams')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'teams'))));

drop policy "Leaders and admins can view group invite uses" on public.group_invite_uses;
CREATE POLICY "Member managers and admins can view group invite uses" ON "public"."group_invite_uses" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders and admins can view group invites" on public.group_invites;
CREATE POLICY "Member managers and admins can view group invites" ON "public"."group_invites" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Leaders delete draft rotations" on public.supper_rotations;
CREATE POLICY "Managers delete draft rotations" ON "public"."supper_rotations" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club') AND ("status" = 'draft'::"text")));

drop policy "Leaders delete rotation dates" on public.supper_rotation_dates;
CREATE POLICY "Managers delete rotation dates" ON "public"."supper_rotation_dates" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Leaders edit rotation dates" on public.supper_rotation_dates;
CREATE POLICY "Managers edit rotation dates" ON "public"."supper_rotation_dates" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Leaders edit rotations" on public.supper_rotations;
CREATE POLICY "Managers edit rotations" ON "public"."supper_rotations" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Leaders keep drafts" on public.supper_drafts;
CREATE POLICY "Managers keep drafts" ON "public"."supper_drafts" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club'))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_ability"("group_id", 'supper_club')));

drop policy "Members read rotation dates" on public.supper_rotation_dates;
CREATE POLICY "Members read rotation dates" ON "public"."supper_rotation_dates" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("public"."is_group_member"("group_id") AND (EXISTS ( SELECT 1
   FROM "public"."supper_rotations" "s"
  WHERE (("s"."id" = "supper_rotation_dates"."rotation_id") AND ("s"."status" <> 'draft'::"text"))))))));

drop policy "Members read rotations" on public.supper_rotations;
CREATE POLICY "Members read rotations" ON "public"."supper_rotations" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR (("status" <> 'draft'::"text") AND "public"."is_group_member"("group_id")))));

drop policy "Owners, attendees, team leads and group leaders can delete serv" on public.serving_signups;
CREATE POLICY "Owners, attendees, team leads and team managers delete signups" ON "public"."serving_signups" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("created_by" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_serving_signup_attendee"("id") OR "public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_signups"."team_id") AND ("t"."org_id" = "serving_signups"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams')))))));

drop policy "Parties read by party, tablemates and leaders" on public.supper_parties;
CREATE POLICY "Parties read by party, tablemates and managers" ON "public"."supper_parties" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club') OR ("id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));

drop policy "Party members read by party, tablemates and leaders" on public.supper_party_members;
CREATE POLICY "Party members read by party, tablemates and managers" ON "public"."supper_party_members" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club') OR ("party_id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));

drop policy "Party or leaders add a party member" on public.supper_party_members;
CREATE POLICY "Party or managers add a party member" ON "public"."supper_party_members" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders delete a party" on public.supper_parties;
CREATE POLICY "Party or managers delete a party" ON "public"."supper_parties" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders edit a party" on public.supper_parties;
CREATE POLICY "Party or managers edit a party" ON "public"."supper_parties" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders remove a party member" on public.supper_party_members;
CREATE POLICY "Party or managers remove a party member" ON "public"."supper_party_members" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders write an address" on public.supper_party_addresses;
CREATE POLICY "Party or managers write an address" ON "public"."supper_party_addresses" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders write food notes" on public.supper_party_notes;
CREATE POLICY "Party or managers write food notes" ON "public"."supper_party_notes" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Party or leaders write unavailable dates" on public.supper_party_unavailable_dates;
CREATE POLICY "Party or managers write unavailable dates" ON "public"."supper_party_unavailable_dates" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club')))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club'))));

drop policy "Requesters, leaders and admins can view join requests" on public.group_join_requests;
CREATE POLICY "Requesters, member managers and admins can view join requests" ON "public"."group_join_requests" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("profile_id" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_ability"("group_id", 'members'))));

drop policy "Seats read by their tables and leaders" on public.supper_seats;
CREATE POLICY "Seats read by their tables and managers" ON "public"."supper_seats" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("table_id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));

drop policy "Signup owners can remove attendees" on public.serving_signup_attendees;
CREATE POLICY "Signup owners can remove attendees" ON "public"."serving_signup_attendees" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."serving_signups" "s"
  WHERE (("s"."id" = "serving_signup_attendees"."signup_id") AND ("s"."org_id" = "serving_signup_attendees"."org_id") AND (("s"."created_by" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_team_lead"("s"."team_id") OR (EXISTS ( SELECT 1
           FROM "public"."teams" "t"
          WHERE (("t"."id" = "s"."team_id") AND ("t"."org_id" = "s"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams'))))))))));

drop policy "Suppers read by their tables and leaders" on public.suppers;
CREATE POLICY "Suppers read by their tables and managers" ON "public"."suppers" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("table_id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));

drop policy "Tables read by their parties and leaders" on public.supper_tables;
CREATE POLICY "Tables read by their parties and managers" ON "public"."supper_tables" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_ability"("group_id", 'supper_club') OR ("id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));

drop policy "Team leads and group leaders can insert serving settings" on public.serving_team_settings;
CREATE POLICY "Team leads and team managers can insert serving settings" ON "public"."serving_team_settings" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams')))))));

drop policy "Team leads and group leaders can log serving broadcasts" on public.serving_broadcasts;
CREATE POLICY "Team leads and team managers can log serving broadcasts" ON "public"."serving_broadcasts" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("sent_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_broadcasts"."team_id") AND ("t"."org_id" = "serving_broadcasts"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams')))))));

drop policy "Team leads and group leaders can update serving settings" on public.serving_team_settings;
CREATE POLICY "Team leads and team managers can update serving settings" ON "public"."serving_team_settings" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams'))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams')))))));

drop policy "Team leads and group leaders can view serving broadcasts" on public.serving_broadcasts;
CREATE POLICY "Team leads and team managers can view serving broadcasts" ON "public"."serving_broadcasts" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_broadcasts"."team_id") AND ("t"."org_id" = "serving_broadcasts"."org_id") AND "public"."has_group_ability"("t"."group_id", 'teams')))))));

drop policy "Unavailable dates read by party, tablemates and leaders" on public.supper_party_unavailable_dates;
CREATE POLICY "Unavailable dates read by party, tablemates and managers" ON "public"."supper_party_unavailable_dates" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_ability"("group_id", 'supper_club') OR ("party_id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));

-- The members ability adds and removes plain members only. Changing role stays
-- with the unchanged UPDATE policy (leaders and church admins), so it can't
-- make or unmake a leader, and abilities are leader-only to give.
drop policy "Leaders and admins can insert group members" on public.group_members;
create policy "Member managers and admins can insert group members" on public.group_members
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and ((select public.is_admin())
      or public.is_group_leader(group_id)
      or (role = 'member' and public.has_group_ability(group_id, 'members'))));

drop policy "Leaders and admins can delete group members" on public.group_members;
create policy "Member managers and admins can delete group members" on public.group_members
  for delete to authenticated
  using (org_id = (select public.app_request_org_id())
    and ((select public.is_admin())
      or public.is_group_leader(group_id)
      or (role = 'member' and public.has_group_ability(group_id, 'members'))));

-- Removing the prayer team turns it off, which is leader-only.
drop policy "Leaders and admins can delete teams" on public.teams;
create policy "Team managers and admins can delete teams" on public.teams
  for delete to authenticated
  using (org_id = (select public.app_request_org_id())
    and ((select public.is_admin())
      or public.is_group_leader(group_id)
      or (public.has_group_ability(group_id, 'teams') and not public.is_prayer_team(id))));

drop policy "Leaders, team leads and admins can insert team members" on public.team_members;
create policy "Team managers and team leads can insert team members" on public.team_members
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and public.can_change_team_members(team_id, is_leader));

-- A team lead never changes who leads, so an update counts as touching a lead.
drop policy "Leaders and admins can update team members" on public.team_members;
create policy "Team managers can update team members" on public.team_members
  for update to authenticated
  using (org_id = (select public.app_request_org_id())
    and public.can_change_team_members(team_id, true))
  with check (org_id = (select public.app_request_org_id())
    and public.can_change_team_members(team_id, true));

drop policy "Leaders, team leads and admins can delete team members" on public.team_members;
create policy "Team managers and team leads can delete team members" on public.team_members
  for delete to authenticated
  using (org_id = (select public.app_request_org_id())
    and public.can_change_team_members(team_id, is_leader));

drop policy "Group leaders can upload event images" on storage.objects;
drop policy "Group leaders can update event images" on storage.objects;
drop policy "Group leaders can delete event images" on storage.objects;

create policy "Calendar managers can upload event images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.has_group_ability(e.group_id, 'calendar')
    )
  );

create policy "Calendar managers can update event images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.has_group_ability(e.group_id, 'calendar')
    )
  );

create policy "Calendar managers can delete event images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'event-images'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'events'
    and exists (
      select 1 from public.events e
      where e.id::text = (storage.foldername(name))[3]
        and public.has_group_ability(e.group_id, 'calendar')
    )
  );

-- ── Ability arms in definer functions and triggers ────────────────────────

CREATE OR REPLACE FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.giving_funds f
    where f.id = _fund_id
      and f.org_id = public.app_current_org_id()
      and (
        public.has_group_ability(f.group_id, 'giving')
        or (public.giving_stewards_can_manage()
            and f.steward_id = auth.uid()
            and public.is_group_member(f.group_id))
      )
  );
$$;


CREATE OR REPLACE FUNCTION "public"."giving_fund_recipients_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  -- OLD reads as all nulls on INSERT, so a new fund checks both people.
  _moved boolean := new.group_id is distinct from old.group_id or new.org_id is distinct from old.org_id;
begin
  if tg_op = 'UPDATE' then
    if old.steward_id is not null and new.steward_id is null then
      new.needs_review := true;
      new.steward_role := null;
      if new.co_steward_id is distinct from old.steward_id and exists (
        select 1 from public.group_members gm
        join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
        where gm.group_id = new.group_id
          and gm.org_id = new.org_id
          and gm.profile_id = new.co_steward_id
          and p.role <> 'pending'
        for key share of gm
      ) then
        new.steward_id := new.co_steward_id;
      end if;
      new.co_steward_id := null;
    end if;

    -- The group the fund was flagged in, or managing giving in any other group and moving
    -- the fund there in the same write would clear it.
    if old.needs_review and not new.needs_review
       and not public.has_group_ability(old.group_id, 'giving') then
      raise exception 'giving_funds: only a giving manager of the group can confirm fund %', old.id
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Only a person this write names: someone moved back out of the group between
  -- writes is the triggers' to handle, not a reason to refuse an unrelated edit.
  if exists (
    select 1
    from unnest(array[
      case when _moved or new.steward_id is distinct from old.steward_id then new.steward_id end,
      case when _moved or new.co_steward_id is distinct from old.co_steward_id then new.co_steward_id end
    ]) as named (person)
    where named.person is not null
      and not exists (
        select 1 from public.group_members gm
        join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
        where gm.group_id = new.group_id
          and gm.org_id = new.org_id
          and gm.profile_id = named.person
          and p.role <> 'pending'
        for key share of gm)
  ) then
    raise exception 'giving_funds: a fund''s people must be members of its group'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") RETURNS TABLE("id" "uuid", "created_at" timestamp with time zone, "first_name" "text", "last_name" "text", "preferred_name" "text", "email" "text", "suffix" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select r.id, r.created_at, p.first_name, p.last_name, p.preferred_name,
    case when p.hide_email then null else p.email end,
    p.suffix
  from public.profiles me
  join public.group_join_requests r on r.org_id = me.org_id
  join public.profiles p on p.id = r.profile_id and p.org_id = r.org_id
  where me.id = auth.uid() and me.role <> 'pending'
    and r.group_id = _group_id
    and r.status = 'pending'
    and (public.is_admin() or public.has_group_ability(_group_id, 'members'))
  order by r.created_at;
$$;


CREATE OR REPLACE FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _req public.group_join_requests%rowtype;
  _next text;
  _n integer;
begin
  if _approve is null then
    raise exception 'review rejected: approve flag is required' using errcode = '22004';
  end if;
  if _actor is null then
    raise exception 'review rejected: no authenticated principal' using errcode = 'GJ002';
  end if;
  select p.org_id into _org from public.profiles p where p.id = _actor and p.role <> 'pending';
  if _org is null then
    raise exception 'review rejected: actor % is not an approved member', _actor using errcode = 'GJ002';
  end if;

  select r.* into _req from public.group_join_requests r
  where r.id = _request_id and r.org_id = _org and r.status = 'pending'
  for update;
  if not found or not (public.is_admin() or public.has_group_ability(_req.group_id, 'members')) then
    raise exception 'review rejected: no pending join request %', _request_id using errcode = 'GJ004';
  end if;

  if _approve then
    if not exists (
      select 1 from public.profiles p
      where p.id = _req.profile_id and p.org_id = _org and p.role <> 'pending'
    ) then
      raise exception 'review rejected: requester % is not an approved member of org %', _req.profile_id, _org
        using errcode = 'GJ002';
    end if;
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _req.group_id, _req.profile_id, 'member', _actor)
    on conflict (group_id, profile_id) do nothing;
  end if;

  _next := case when _approve then 'approved' else 'declined' end;
  update public.group_join_requests
    set status = _next, reviewed_by = _actor, reviewed_at = now()
    where id = _req.id and org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'review rejected: join request % was not stamped', _req.id using errcode = 'GJ004';
  end if;
  return _next;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) RETURNS TABLE("signup_id" "uuid", "signup_org_id" "uuid", "created" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _org uuid;
  _grp uuid;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving signup rejected: no authenticated principal'
      using errcode = 'SV002';
  end if;

  select t.org_id, t.group_id into _org, _grp
  from public.teams t
  where t.id = _group_id;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving signup rejected: group % does not resolve to the request org', _group_id
      using errcode = 'SV002';
  end if;

  -- The RLS INSERT policy's arms, re-implemented because SECURITY DEFINER
  -- bypasses the policy. Bare helper calls are correct here — the
  -- (select ...) InitPlan rule applies to policy expressions only.
  if not (
    public.is_team_lead(_group_id)
    or public.has_group_ability(_grp, 'teams')
    or exists (
      select 1 from public.team_members tm
      join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
      where tm.profile_id = _actor
        and tm.team_id = _group_id
        and tm.org_id = _org
        and p.role <> 'pending'
    )
  ) then
    raise exception 'serving signup rejected: actor % is not on team %', _actor, _group_id
      using errcode = 'SV004';
  end if;

  return query
  select * from public.serving_signup_apply(_group_id, _service_date, _actor, _attendee_ids);
end;
$$;


CREATE OR REPLACE FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select (
    select count(*)::integer
    from public.team_members tm
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where tm.team_id = t.id
      and tm.org_id = t.org_id
      and p.email <> ''
      and p.role <> 'pending'
      and p.email_announcements
  )
  from public.teams t
  where t.id = _team_id
    and t.org_id = public.app_request_org_id()
    and (public.is_team_lead(t.id) or public.has_group_ability(t.group_id, 'teams'));
$$;


CREATE OR REPLACE FUNCTION "public"."supper_parties_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.supper_parties := coalesce(new, old);
  _status text;
begin
  if current_user <> 'authenticated' then
    if tg_op = 'UPDATE' then
      new.updated_at := pg_catalog.now();
      return new;
    end if;
    return old;
  end if;

  select s.status into _status from public.supper_rotations s where s.id = _row.rotation_id;

  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      if new.status <> 'withdrawn' or _status not in ('open', 'published') then
        raise exception 'a party can only withdraw' using errcode = 'SC003';
      end if;
      new.withdrawn_at := pg_catalog.now();
    elsif public.has_group_ability(old.group_id, 'supper_club') then
      if _status = 'ended' then
        raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
      end if;
    elsif not public.supper_signup_window_open(old.rotation_id) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
    new.updated_at := pg_catalog.now();
    return new;
  end if;

  if public.has_group_ability(old.group_id, 'supper_club') then
    if _status not in ('draft', 'open') then
      raise exception 'a party at a published table withdraws instead' using errcode = 'SC003';
    end if;
  elsif not public.supper_signup_window_open(old.rotation_id) then
    raise exception 'sign-ups are closed' using errcode = 'SC003';
  end if;
  return old;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _ids uuid[];
  _leader boolean;
  _status text;
  _valid integer;
  _party uuid;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  -- Conflicts with publish's FOR UPDATE, so the status read is the one that commits.
  select * into _rotation from public.supper_rotations s where s.id = _rotation_id for share;
  if _rotation.id is null or _rotation.org_id is distinct from _org then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  _leader := public.has_group_ability(_rotation.group_id, 'supper_club');
  if not _leader and not public.is_group_member(_rotation.group_id) then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  _ids := array(select distinct x from unnest(_profile_ids) as x where x is not null);
  if cardinality(_ids) not between 1 and 2 or cardinality(_ids) <> cardinality(_profile_ids) then
    raise exception 'a party is one or two people' using errcode = 'SC002';
  end if;
  if not _leader and not (auth.uid() = any (_ids)) then
    raise exception 'sign up a party you are in' using errcode = 'SC001';
  end if;

  if _rotation.status = 'open' then
    if not _leader and not public.supper_signup_window_open(_rotation.id) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
    _status := 'signed_up';
  elsif _rotation.status = 'published' then
    _status := 'waitlisted';
  else
    raise exception 'the rotation is not taking sign-ups' using errcode = 'SC003';
  end if;

  select count(*) into _valid
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.org_id = _org
    and gm.group_id = _rotation.group_id
    and gm.profile_id = any (_ids)
    and p.role <> 'pending';
  if _valid <> cardinality(_ids) then
    raise exception 'everyone in a party is in the group' using errcode = 'SC002';
  end if;

  insert into public.supper_parties (org_id, rotation_id, group_id, status, created_by)
  values (_org, _rotation.id, _rotation.group_id, _status, auth.uid())
  returning id into _party;

  insert into public.supper_party_members (org_id, party_id, rotation_id, group_id, profile_id)
  select _org, _party, _rotation.id, _rotation.group_id, x
  from unnest(_ids) as x;

  return _party;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."supper_party_detail_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _rotation uuid := coalesce(new.rotation_id, old.rotation_id);
  _group uuid := coalesce(new.group_id, old.group_id);
begin
  if current_user = 'authenticated' then
    if public.has_group_ability(_group, 'supper_club') then
      if exists (select 1 from public.supper_rotations s where s.id = _rotation and s.status = 'ended') then
        raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
      end if;
    elsif not public.supper_signup_window_open(_rotation) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and (new.party_id is distinct from old.party_id or new.rotation_id is distinct from old.rotation_id) then
    raise exception 'a detail stays with its party' using errcode = 'SC002';
  end if;
  return new;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."supper_party_members_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.supper_party_members := coalesce(new, old);
  _party_status text;
  _count integer;
begin
  if current_user <> 'authenticated' then
    return _row;
  end if;

  if not public.has_group_ability(_row.group_id, 'supper_club') and not public.supper_signup_window_open(_row.rotation_id) then
    raise exception 'sign-ups are closed' using errcode = 'SC003';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  select p.status into _party_status
  from public.supper_parties p
  where p.id = new.party_id
  for update;

  if _party_status is distinct from 'signed_up' and _party_status is distinct from 'waitlisted' then
    raise exception 'the party has withdrawn' using errcode = 'SC003';
  end if;

  select count(*) into _count from public.supper_party_members m where m.party_id = new.party_id;
  if _count >= 2 then
    raise exception 'a party is one or two people' using errcode = 'SC002';
  end if;

  if exists (select 1 from public.profiles p where p.id = new.profile_id and p.role = 'pending') then
    raise exception 'the person is not approved yet' using errcode = 'SC002';
  end if;
  return new;
end;
$$;


CREATE OR REPLACE FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid") RETURNS TABLE("profile_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _body jsonb;
  _entry jsonb;
  _ord bigint;
  _table uuid;
  _party_ids uuid[];
  _host_dates uuid[];
  _kept uuid[] := '{}';
  _before jsonb;
  _after jsonb;
  _n integer;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  select * into _rotation from public.supper_rotations s where s.id = _rotation_id for update;
  if _rotation.id is null or _rotation.org_id is distinct from _org or not public.has_group_ability(_rotation.group_id, 'supper_club') then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;
  if _rotation.status not in ('open', 'published') then
    raise exception 'the rotation is not ready for tables' using errcode = 'SC003';
  end if;

  -- A withdrawal updates its party row, so it either lands before the checks
  -- below or waits for publish and then closes the seats it wrote.
  perform 1 from public.supper_parties p
   where p.rotation_id = _rotation.id and p.org_id = _org
   order by p.id
   for share;

  -- A date deleted after the checks below would leave the rotation published
  -- without its suppers and the draft gone, so a delete waits for publish.
  perform 1 from public.supper_rotation_dates sd
   where sd.rotation_id = _rotation.id and sd.org_id = _org
   order by sd.id
   for share;

  select d.body into _body from public.supper_drafts d
   where d.rotation_id = _rotation.id and d.org_id = _org
   for update;
  if _body is null or jsonb_typeof(_body -> 'tables') is distinct from 'array' then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;
  if jsonb_array_length(_body -> 'tables') = 0 then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;

  -- Postgres may evaluate OR arms in any order, so the lists are known to be
  -- arrays before any array-only function reads them.
  if exists (
    select 1 from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
  ) then
    raise exception 'a table has a malformed party or host list' using errcode = 'SC002';
  end if;

  -- Every table lists parties of this rotation that have not withdrawn. Ids
  -- are checked before anything below casts them.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_array_length(t -> 'partyIds') = 0
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
      or coalesce(t ->> 'tableId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or coalesce(t ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or exists (
        select 1 from jsonb_array_elements(t -> 'partyIds') pid
        where jsonb_typeof(pid) is distinct from 'string'
          or (pid #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      or exists (
        select 1 from jsonb_array_elements(t -> 'hosts') h
        where coalesce(h ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
          or coalesce(h ->> 'partyId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements_text(t -> 'partyIds') pid
    where not exists (
      select 1 from public.supper_parties p
      where p.id = pid::uuid and p.rotation_id = _rotation.id and p.org_id = _org
        and p.status in ('signed_up', 'waitlisted')
    )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;

  -- A table already published keeps its date.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
      and not exists (
        select 1 from public.supper_tables dt
        where dt.id = (t ->> 'tableId')::uuid and dt.rotation_id = _rotation.id and dt.org_id = _org
          and dt.rotation_date_id is not distinct from nullif(t ->> 'rotationDateId', '')::uuid
      )
  ) then
    raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
    group by (t ->> 'tableId')::uuid
    having count(*) > 1
  ) then
    raise exception 'a table is listed twice' using errcode = 'SC002';
  end if;

  if _rotation.format = 'new_tables' then
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where not exists (
        select 1 from public.supper_rotation_dates sd
        where sd.id = nullif(t ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
      )
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by nullif(t ->> 'rotationDateId', '')::uuid, pid::uuid
      having count(*) > 1
    ) or exists (
      select 1 from public.supper_rotation_dates sd
      where sd.rotation_id = _rotation.id and sd.org_id = _org
        and not exists (
          select 1 from jsonb_array_elements(_body -> 'tables') t
          where nullif(t ->> 'rotationDateId', '')::uuid = sd.id
        )
    ) then
      raise exception 'every date has tables, and each date''s tables seat each party once' using errcode = 'SC002';
    end if;
  else
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where nullif(t ->> 'rotationDateId', '') is not null
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by pid::uuid
      having count(*) > 1
    ) then
      raise exception 'each party sits at one table for the whole rotation' using errcode = 'SC002';
    end if;
  end if;

  if not exists (select 1 from public.supper_rotation_dates sd where sd.rotation_id = _rotation.id and sd.org_id = _org) then
    raise exception 'the rotation has no dates' using errcode = 'SC002';
  end if;

  -- Each table has exactly one host for each of its dates: every rotation date
  -- for a table kept for the whole rotation, its own date otherwise. The host is a party
  -- at the table that offered to host. A supper already held keeps the host
  -- it had, who may since have withdrawn, so the draft's entry for it is
  -- neither required nor checked.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    join public.supper_rotation_dates sd
      on sd.rotation_id = _rotation.id and sd.org_id = _org
     and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
    where (
      select count(*) from jsonb_array_elements(t -> 'hosts') h
      where nullif(h ->> 'rotationDateId', '')::uuid = sd.id and nullif(h ->> 'partyId', '') is not null
    ) <> 1
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid and d.rotation_date_id = sd.id
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
  ) or exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements(t -> 'hosts') h
    where nullif(h ->> 'partyId', '') is not null
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid
          and d.rotation_date_id = nullif(h ->> 'rotationDateId', '')::uuid
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
      and (
        not ((t -> 'partyIds') ? (h ->> 'partyId'))
        or not exists (
          select 1 from public.supper_parties p
          where p.id = (h ->> 'partyId')::uuid and p.rotation_id = _rotation.id and p.org_id = _org and p.can_host
        )
        or not exists (
          select 1 from public.supper_rotation_dates sd
          where sd.id = nullif(h ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
            and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
        )
      )
  ) then
    raise exception 'each supper needs one host from its table' using errcode = 'SC002';
  end if;

  -- A supper that has happened keeps its table: dropping the table would
  -- delete the supper and its replies. Its host is left as it was below.
  if exists (
    select 1 from public.suppers d
    where d.rotation_id = _rotation.id and d.org_id = _org and d.starts_at <= pg_catalog.now()
      and not exists (
        select 1 from jsonb_array_elements(_body -> 'tables') t
        where nullif(t ->> 'tableId', '')::uuid = d.table_id
      )
  ) then
    raise exception 'a supper that has happened keeps its table' using errcode = 'SC005';
  end if;

  _before := public.supper_seat_signatures(_rotation.id, _org);

  update public.supper_rotations
     set status = 'published', published_at = coalesce(published_at, pg_catalog.now())
   where id = _rotation.id and org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'the rotation could not be published' using errcode = 'SC003';
  end if;

  for _entry, _ord in
    select t, o from jsonb_array_elements(_body -> 'tables') with ordinality as x(t, o)
  loop
    _table := nullif(_entry ->> 'tableId', '')::uuid;
    if _table is null then
      insert into public.supper_tables (org_id, rotation_id, group_id, rotation_date_id, position)
      values (_org, _rotation.id, _rotation.group_id, nullif(_entry ->> 'rotationDateId', '')::uuid, _ord)
      returning id into _table;
    else
      update public.supper_tables set position = _ord
       where id = _table and rotation_id = _rotation.id and org_id = _org;
      get diagnostics _n = row_count;
      if _n <> 1 then
        raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
      end if;
    end if;
    _kept := _kept || _table;

    _party_ids := array(select x::uuid from jsonb_array_elements_text(_entry -> 'partyIds') as x);
    -- The host of a supper already held leaves rather than losing the seat,
    -- which would clear that supper's host.
    update public.supper_seats st
       set left_at = pg_catalog.now()
     where st.table_id = _table and st.org_id = _org and st.left_at is null
       and not (st.party_id = any (_party_ids))
       and exists (
         select 1 from public.suppers d
         where d.table_id = _table and d.org_id = _org and d.host_party_id = st.party_id
           and d.starts_at <= pg_catalog.now()
       );
    delete from public.supper_seats st
     where st.table_id = _table and st.org_id = _org and st.left_at is null
       and not (st.party_id = any (_party_ids));
    insert into public.supper_seats as ds (org_id, table_id, party_id, rotation_id, group_id)
    select _org, _table, x, _rotation.id, _rotation.group_id from unnest(_party_ids) as x
    on conflict (table_id, party_id) do update
      set left_at = null, seated_at = pg_catalog.now()
      where ds.left_at is not null;

    _host_dates := array(
      select (h ->> 'rotationDateId')::uuid from jsonb_array_elements(_entry -> 'hosts') h
      where nullif(h ->> 'partyId', '') is not null
    );
    insert into public.suppers as dn (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
    select _org, _rotation.id, _rotation.group_id, _table, sd.id, sd.starts_at, (h ->> 'partyId')::uuid
    from jsonb_array_elements(_entry -> 'hosts') h
    join public.supper_rotation_dates sd
      on sd.id = (h ->> 'rotationDateId')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
    where nullif(h ->> 'partyId', '') is not null
    on conflict (table_id, rotation_date_id) do update
      set host_party_id = excluded.host_party_id, host_unavailable = false
      where dn.host_party_id is distinct from excluded.host_party_id
        and dn.starts_at > pg_catalog.now();
    delete from public.suppers d
     where d.table_id = _table and d.org_id = _org
       and d.starts_at > pg_catalog.now()
       and not (d.rotation_date_id = any (_host_dates));
  end loop;

  delete from public.supper_tables dt
   where dt.rotation_id = _rotation.id and dt.org_id = _org
     and not (dt.id = any (_kept));

  -- Someone no longer at a supper's table has no reply to it. A supper that
  -- has happened keeps its replies, as it does on withdrawal.
  delete from public.supper_replies r
  using public.suppers d
  where r.supper_id = d.id
    and r.org_id = _org
    and d.org_id = _org
    and d.rotation_id = _rotation.id
    and d.starts_at > pg_catalog.now()
    and not exists (
      select 1
      from public.supper_seats st
      join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org
      where st.table_id = d.table_id and st.org_id = _org and st.left_at is null
        and pm.profile_id = r.profile_id
    );

  update public.supper_parties p
     set status = 'signed_up'
   where p.rotation_id = _rotation.id and p.org_id = _org and p.status = 'waitlisted'
     and exists (
       select 1 from public.supper_seats st
       where st.party_id = p.id and st.org_id = _org and st.left_at is null
     );

  delete from public.supper_drafts d where d.rotation_id = _rotation.id and d.org_id = _org;

  _after := public.supper_seat_signatures(_rotation.id, _org);

  return query
  select k.key::uuid
  from (
    select jsonb_object_keys(_before) as key
    union
    select jsonb_object_keys(_after)
  ) k
  where (_before ->> k.key) is distinct from (_after ->> k.key);
end;
$_$;

comment on function public.pending_group_join_requests(uuid) is
  'Pending requests for a group with each requester''s name and email (NULL when hide_email), for the review list. Tenant anchor: the caller''s own profiles row; rows only when the caller holds the members ability in the group (leaders hold it) or is an org admin, else empty.';

comment on function public.serving_signup_create(uuid, date, uuid[]) is
  'Authenticated serving signup entry point. Actor from auth.uid(); tenant anchor: the team''s org pinned against app_request_org_id(), fail-closed on NULL; the RLS INSERT-policy arms (non-pending team member, team lead, or the teams ability in the team''s group) are re-checked before delegating to serving_signup_apply().';

comment on function public.supper_party_create(uuid, uuid[]) is
  'Signs up a party of one or two people for a rotation. Actor from auth.uid(); tenant anchor: the rotation row''s org, pinned against app_request_org_id(). A member must be in the party; someone with the supper_club ability may sign up any member of the group. Raises SC001, SC002, SC003, or 23505 when someone is already in a party this rotation.';

comment on function public.supper_tables_publish(uuid) is
  'Publishes the rotation''s stored draft (supper_drafts) as its tables, seats and suppers in one transaction, and returns the people whose tables or hosts changed. Actor from auth.uid(), who must hold the supper_club ability in the group; tenant anchor: the rotation row''s org, pinned against app_request_org_id(). Raises SC001, SC002, SC003, or SC005 when the draft drops the table of a supper that has happened; a held supper keeps its host whatever the draft says.';

-- ── Prayer: who reads what ────────────────────────────────────────────────

-- Praying counts follow without a policy change: the prayer_responses read and
-- insert policies require the request to be readable under this policy, and
-- prayer_wall is security invoker.
-- The one statement of who may read a request; the read policy and the
-- definer below both call it. No search_path is set so the planner can inline
-- it into the policy, which is why every name is schema-qualified. The viewer
-- is a parameter so the policy can pass (select auth.uid()) and keep it an
-- InitPlan: a bare auth.uid() in an inlined body is evaluated once per row.
create function public.prayer_request_admits_reader(
  _group_id uuid, _audience public.prayer_audience, _author_id uuid, _prayer_team_id uuid,
  _viewer uuid
) returns boolean
  language sql stable
as $$
  select public.is_group_member(_group_id)
    and (_audience = 'group'::public.prayer_audience
      or _author_id = _viewer
      or public.is_prayer_team_member(_group_id, _prayer_team_id));
$$;

revoke execute on function public.prayer_request_admits_reader(uuid, public.prayer_audience, uuid, uuid, uuid) from public, anon;
grant execute on function public.prayer_request_admits_reader(uuid, public.prayer_audience, uuid, uuid, uuid) to authenticated;

comment on function public.prayer_request_admits_reader(uuid, public.prayer_audience, uuid, uuid, uuid) is
  'Whether the caller may read a prayer request with these columns (_viewer is the caller''s auth.uid(), so the author arm matches): a group member, and the request is whole-group, theirs, or for the group''s prayer team while they are on it. Leaders and church admins get no other arm. Security invoker; tenancy stays with the caller''s org predicate.';

drop policy "Group members can view prayer requests" on public.prayer_requests;
create policy "Group members can view prayer requests" on public.prayer_requests
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and public.prayer_request_admits_reader(group_id, audience, author_id, prayer_team_id,
      (select auth.uid())));

create or replace function public.prayer_request_visible_author(_request_id uuid) returns uuid
  language sql stable security definer
  set search_path = ''
as $$
  select r.author_id
  from public.prayer_requests r
  join public.profiles p on p.id = r.author_id and p.org_id = r.org_id
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and public.prayer_request_admits_reader(r.group_id, r.audience, r.author_id, r.prayer_team_id,
      auth.uid())
    and (
      r.author_id = auth.uid()
      or (
        not r.is_anonymous
        and (
          public.is_admin()
          or (p.family_id is not null and p.family_id = public.current_family_id())
          or (
            not p.is_unlisted
            and p.role in ('member', 'admin')
            and (public.org_directory_visible() or public.shares_group_with(p.id))
          )
        )
      )
    );
$$;

-- Comments the database can judge are read with the request client. A private
-- comment whose writer or asker is known only by hash can't be judged here, so
-- the prayer page reads those on the service key, limited to the requests this
-- policy already let it read in the same render.
grant select on public.prayer_comments to authenticated;

create policy "Readers of a request read its comments" on public.prayer_comments
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.prayer_requests r
      where r.id = prayer_comments.request_id and r.org_id = prayer_comments.org_id
    )
    and (not only_asker
      or writer_id = (select auth.uid())
      or public.prayer_request_visible_author(request_id) = (select auth.uid())));

comment on table public.prayer_comments is
  'Comments on prayer requests: text sealed by the server, a hidden-name writer stored only as a keyed hash. Clients read the comments on requests they can read (private ones only as their named writer or named asker) and write nothing; the server writes with the service key after reading the request as the signed-in person. Goes with its request and, when named, with its writer.';

-- Columns appended, so existing positions and grants stay.
create or replace view public.prayer_wall with (security_invoker = true) as
 select r.id,
    r.body,
    r.is_anonymous,
    r.is_answered,
    r.created_at,
    coalesce((a.author_id = (select auth.uid())), false) as mine,
    p.first_name,
    p.last_name,
    p.preferred_name,
    p.avatar_url,
    coalesce(pc.praying_count, 0) as praying_count,
    coalesce(pc.i_am_praying, false) as i_am_praying,
    r.org_id,
    r.group_id,
    r.body_ciphertext,
    r.author_hash,
    p.suffix,
    r.audience,
    r.prayer_team_id,
    r.updated_at,
    public.can_moderate_prayer_request(r.id) as can_moderate
   from public.prayer_requests r
     cross join lateral (select public.prayer_request_visible_author(r.id) as author_id offset 0) a
     left join public.profiles p on p.id = a.author_id and p.org_id = r.org_id
     left join lateral (
       select count(*)::integer as praying_count,
              bool_or(pr.profile_id = (select auth.uid())) as i_am_praying
       from public.prayer_responses pr
       where pr.request_id = r.id and pr.org_id = r.org_id
     ) pc on true
  where r.org_id = (select public.app_request_org_id());

-- ── Usage patterns ──────────────────────────────────────────────────────────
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
    '/g/[groupId]/settings/abilities',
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
