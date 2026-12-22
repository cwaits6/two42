-- Hosts read every answer to their event. Members read who is coming only while
-- the event lets the group see it, and never another household's Can't go.
-- Additive: an app version that knows none of this keeps working.

alter table public.events
  add column show_attendee_list boolean not null default true;

comment on column public.events.show_attendee_list is
  'Whether the group sees who answered Going or Maybe. Set on the row answers name: the one-time event or the series. Never read it from a date edited on its own, which always holds the default.';

-- ── The counts a member sees while the names are kept back ──────────────────
create function public.event_reply_counts(_event_id uuid, _date date)
  returns table (going integer, maybe integer)
  language sql stable security definer set search_path = ''
as $$
  select
    (count(r.id) filter (where r.status = 'yes'))::integer,
    (count(r.id) filter (where r.status = 'maybe'))::integer
  from public.events e
  left join public.rsvps r
    on r.event_id = e.id and r.org_id = e.org_id and r.occurrence_date = _date
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(e.group_id)
  group by e.id;
$$;

comment on function public.event_reply_counts(uuid, date) is
  'How many people answered Going and Maybe to one date of an event, for a non-pending member of its group; no row for anyone else. _event_id is the one-time event or the series. Never says how many answered Can''t go. Org resolved from auth.uid() only.';

-- ── The names on an event ───────────────────────────────────────────────────
-- "Hide me from the directory" keeps a person's details private, not that they
-- are in the group. The profiles policy releases whole rows, so it can't name a
-- hidden member; this gives the name and photo alone. A hidden member's
-- household is left out, so they read the same as someone who has none.
create function public.event_group_people(_event_id uuid)
  returns table (
    id uuid,
    first_name text,
    last_name text,
    preferred_name text,
    suffix text,
    avatar_url text,
    family_id uuid
  )
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url,
    case when p.is_unlisted then null else p.family_id end
  from public.events e
  join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(e.group_id)
    and p.role <> 'pending';
$$;

comment on function public.event_group_people(uuid) is
  'The name and photo of every non-pending member of an event''s group, people hidden from the directory included, for a non-pending member of that group; no rows for anyone else. family_id is null for a hidden person. Says nothing about who answered. Org resolved from auth.uid() only.';

-- ── The counts under a host's entries ───────────────────────────────────────
-- A host's list keeps a hidden person apart from their household, so a set
-- can't be handed over by household alone: that would say whose it is. The
-- childcare number is worked out here because a host can't read whether a
-- hidden person is a child.
create function public.event_attendee_counts(_event_id uuid, _occurrence_date date)
  returns table (
    family_id uuid,
    profile_id uuid,
    others_adults smallint,
    others_kids smallint,
    childcare_kids smallint
  )
  language sql stable security definer set search_path = ''
as $$
  with event as (
    select e.org_id, e.group_id, e.allow_others, e.ask_childcare
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.can_manage_event(e.id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.family_id, g.profile_id, g.is_child, p.is_unlisted, p.last_name, p.first_name,
      -- Who has a row in the caller's list: the group's people, and whoever
      -- else the profiles policy lets the caller read.
      (p.role <> 'pending' and exists (
        select 1 from public.group_members gm
        where gm.group_id = event.group_id and gm.org_id = event.org_id and gm.profile_id = p.id
      ))
      or public.is_admin()
      or p.family_id = public.current_family_id()
      or (not p.is_unlisted and p.role in ('member', 'admin')
          and (public.org_directory_visible() or public.shares_group_with(p.id))) as has_row
    from event
    cross join public.event_going_people(_event_id, _occurrence_date) g
    join public.profiles p on p.id = g.profile_id and p.org_id = event.org_id
  )
  select
    case when under.is_unlisted then null else c.family_id end,
    case when under.is_unlisted then under.profile_id else c.profile_id end,
    case when event.allow_others then c.others_adults else 0 end::smallint,
    case when event.allow_others then c.others_kids else 0 end::smallint,
    case when event.ask_childcare
      then least(c.childcare_kids, behind.kids + case when event.allow_others then c.others_kids else 0 end)
      else 0 end::smallint
  from event
  join public.event_answer_counts c
    on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
  cross join lateral (
    select count(*) filter (where g.is_child) as kids
    from going g
    where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
  ) behind
  cross join lateral (
    select g.profile_id, g.is_unlisted
    from going g
    where g.has_row
      and case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
    order by g.is_unlisted, g.last_name, g.first_name, g.profile_id
    limit 1
  ) under;
$$;

comment on function public.event_attendee_counts(uuid, date) is
  'The others coming and childcare of each household Going to one date, as they count now, for someone who can manage the event; no rows for anyone else, for an event that does not ask for head counts or for a date edited on its own. Each set comes once: under its household when someone of it who is not hidden has a row in the caller''s list, else under one hidden person''s profile_id with no household, and not at all when nobody of it has a row. Org resolved from auth.uid() only.';

revoke execute on function public.event_reply_counts(uuid, date) from public, anon;
revoke execute on function public.event_group_people(uuid) from public, anon;
revoke execute on function public.event_attendee_counts(uuid, date) from public, anon;
grant execute on function public.event_reply_counts(uuid, date) to authenticated;
grant execute on function public.event_group_people(uuid) to authenticated;
grant execute on function public.event_attendee_counts(uuid, date) to authenticated;

-- A set's own row names its household, a hidden person's included, so a host
-- reads other households' sets only through event_attendee_counts().
drop policy "Households read their own counts, hosts read all" on public.event_answer_counts;

create policy "Households read their own counts" on public.event_answer_counts
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = event_answer_counts.event_id
        and e.org_id = event_answer_counts.org_id
    )
    and (
      family_id = (select public.current_family_id())
      or profile_id = (select auth.uid())
    )
  );

-- ── Who reads an answer ─────────────────────────────────────────────────────
-- The cast makes any() read the household's ids as one array, not as a subquery
-- of arrays.
drop policy "Members can view rsvps on visible events" on public.rsvps;

create policy "Members read the answers they may see" on public.rsvps
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = rsvps.event_id
        and e.org_id = rsvps.org_id
        and (
          rsvps.user_id = (select auth.uid())
          or (rsvps.status in ('yes', 'maybe') and e.show_attendee_list)
          or rsvps.user_id = any ((select public.my_household_profile_ids(e.group_id))::uuid[])
          or (select public.can_manage_event(e.id))
        )
    )
  );
