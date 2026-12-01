-- Revoking an invite link stops the account setup links issued from it, at
-- the point the account is created. The setup route checks the revoke before
-- it creates the account, but a revoke can land between that check and the
-- insert into auth.users. handle_new_user() now ignores an approved access
-- request whose invite link is revoked, and takes a share lock on those links
-- so the revoke's update waits for a signup already under way to commit.
--
-- A person whose only approval came from a revoked link is refused with TN001,
-- the same answer as no approval at all. Someone also approved another way in
-- the same org (an approval, or a household invite) is admitted through that
-- and is not enrolled in the revoked link's group, including by the one-group
-- fallback. A caller that names an org in app_metadata.org_id is now refused
-- when that org is not among the person's approvals, where before the hint was
-- ignored: otherwise a revoke could move a signup into another org that also
-- approved the same email.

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
