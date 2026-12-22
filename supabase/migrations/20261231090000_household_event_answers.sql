-- One person answers an event for the people of their household who are in the
-- event's group. Additive: rsvp_set() and every rsvps policy stay as they are,
-- so a direct write still reaches only the caller's own reply.

-- ── Who a member can answer for ─────────────────────────────────────────────
-- The caller and the people of their household with a profile, accounts or not,
-- who are non-pending members of the group. A person listed in a household
-- without a profile has no id to answer with, so never appears.
create function public.my_household_profile_ids(_group_id uuid)
  returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(p.id), '{}')
  from public.profiles p
  join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
  where gm.group_id = _group_id
    and p.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    -- A caller with no household compares with null, which matches nobody.
    and (p.id = auth.uid() or p.family_id = public.current_family_id())
    and public.is_group_member(_group_id);
$$;

revoke execute on function public.my_household_profile_ids(uuid) from public, anon;
grant execute on function public.my_household_profile_ids(uuid) to authenticated;

comment on function public.my_household_profile_ids(uuid) is
  'The profile ids the caller can answer an event of this group for: their own and those of their household who are non-pending members of the group. Empty for anyone who is not an active member of the group. Household and org come from auth.uid()''s own profiles row (app_current_org_id()), never from the caller.';

-- ── Saving one answer for several people ────────────────────────────────────
-- Sets or clears the reply of each named person to one date of an event: no
-- _status clears it. All of them are written or none, and the caller's own
-- reply is left alone when they are not named.
--
-- SECURITY DEFINER, because the rsvps policies allow only the caller's own
-- row. The checks here replace them: the org is the caller's own, the event
-- must be one they can see, which is what the events read policy asks, and
-- every person must be on my_household_profile_ids() for the event's group.
create function public.rsvp_set_for(
  _event_id uuid,
  _occurrence_date date,
  _profile_ids uuid[],
  _status text default null
) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _group uuid;
  _series uuid;
begin
  if auth.uid() is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;

  select e.group_id, e.series_id into _group, _series
  from public.events e
  where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id);
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  -- Waits out a member_without_account_link_confirm() of anyone named, which
  -- would otherwise delete a reply saved after it copied theirs. Members without
  -- an account are locked first, the order that function locks in.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids)
  order by p.has_login, p.id
  for key share;

  -- After the lock, so a member linked while it waited is no longer offered.
  if (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_group)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;

  if _status is null then
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
    return;
  end if;

  -- distinct: one insert cannot update the same row twice.
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select distinct _org, _event_id, person, _status, _occurrence_date
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
end;
$$;

revoke execute on function public.rsvp_set_for(uuid, date, uuid[], text) from public, anon;
grant execute on function public.rsvp_set_for(uuid, date, uuid[], text) to authenticated;

comment on function public.rsvp_set_for(uuid, date, uuid[], text) is
  'Sets or clears (no _status) the reply of each named person to one date of an event, all or none. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for no people, no date or a date edited on its own. The only path that writes another person''s rsvps row.';

-- ── Linking a member without an account ─────────────────────────────────────
-- Such a member can now hold event replies, and confirming a link deletes the
-- member, so their replies move to the account with everything else.
-- What moves and what does not, for a member without an account:
--   group_members             every group; where the account is already in the
--                             group its own row is kept. Labels come along.
--   team_members              every team; where both are on a team the
--                             account's row, and its is_leader, is kept.
--   serving_signup_attendees  every date; a date both are on keeps one.
--   serving_signups           created_by is repointed, because it cascades.
--   supper_party_members,     moved unless the account already has a party in
--   supper_replies            the rotation, or a reply for the supper.
--   rsvps                     every event reply; where both answered one date
--                             the account's reply is kept.
--   class_teachers            moved unless the account already teaches there.
--   group_member_permissions  not moved: a permission is given to a person who
--                             can sign in, by a leader, on purpose.
--   reminder send logs, church records links, the household, the photo
--                             go with the member; the account keeps its own.
create or replace function public.member_without_account_link_confirm(_token_hash text)
  returns table (request_group_id uuid, photo_keys text[])
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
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

  insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
  select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
  from public.group_members gm
  where gm.org_id = _org and gm.profile_id = _member
  on conflict on constraint group_members_group_profile_key do nothing;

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

  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select _org, r.event_id, _account, r.status, r.occurrence_date
  from public.rsvps r
  where r.org_id = _org and r.user_id = _member
  on conflict (event_id, user_id, occurrence_date) do nothing;

  insert into public.class_teachers (org_id, group_id, profile_id, title, bio, sort_order, created_at)
  select _org, t.group_id, _account, t.title, t.bio, t.sort_order, t.created_at
  from public.class_teachers t
  where t.org_id = _org and t.profile_id = _member
  on conflict on constraint class_teachers_group_id_profile_id_key do nothing;

  select coalesce(array_agg(o.name), '{}') into _keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name like _org || '/profiles/' || _member || '/%';

  -- The profile, what is left on it, and this request go by cascade.
  delete from auth.users u where u.id = _member;

  return query select _row.group_id, _keys;
end;
$$;

comment on function public.member_without_account_link_confirm(text) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies and class teaching move to the account, keeping one row where both hold the same one, and the member without an account is deleted. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';
