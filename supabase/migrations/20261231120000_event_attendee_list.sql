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

revoke execute on function public.event_reply_counts(uuid, date) from public, anon;
revoke execute on function public.event_group_people(uuid) from public, anon;
grant execute on function public.event_reply_counts(uuid, date) to authenticated;
grant execute on function public.event_group_people(uuid) to authenticated;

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
