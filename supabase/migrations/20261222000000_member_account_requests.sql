-- A member without an account becomes a two42 account in one of two ways, and
-- both start from an explicit choice on that one member. Nothing here matches
-- people by name or by address.
--
--   invite  A leader enters the person's email. Setting up through the emailed
--           link gives the member's own auth user a sign-in, so the profile id
--           and everything attached to it stay as they are.
--   link    The person already has an account. A leader names it, the account
--           holder confirms, and only then the member's group, teams and
--           serving dates move to the account and the member is deleted.

-- ── The requests ────────────────────────────────────────────────────────────
-- Not access_requests: a row there admits a new auth user in handle_new_user()
-- and is counted as an invited person, which would make the second person this
-- exists to prevent. Only the hash of a link's token is stored.
create table public.member_account_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  kind text not null
    constraint member_account_requests_kind_check check (kind in ('invite', 'link')),
  member_id uuid not null,
  group_id uuid not null,
  account_id uuid,
  email text,
  token_hash text not null
    constraint member_account_requests_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  -- Set once the email carrying the token has left: a link request is not
  -- answerable, and an unsent request may be withdrawn, only before then.
  armed_at timestamptz,
  -- The setup request that holds an invite while it gives the member a
  -- sign-in. See member_account_invite_claim().
  claim_id uuid,
  claimed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint member_account_requests_token_hash_key unique (token_hash),
  constraint member_account_requests_target_check check (
    (kind = 'invite' and email is not null and account_id is null)
    or (kind = 'link' and account_id is not null and email is null and account_id <> member_id)
  ),
  constraint member_account_requests_member_id_fkey
    foreign key (member_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint member_account_requests_group_id_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint member_account_requests_account_id_fkey
    foreign key (account_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint member_account_requests_created_by_fkey
    foreign key (created_by, org_id) references public.profiles (id, org_id) on delete set null (created_by)
);

-- One open invite per member: a corrected address ends the earlier link. A
-- link request waits unarmed until its email has left, so one answerable link
-- per member, and a resend that fails leaves the delivered one working.
create unique index member_account_requests_one_open_invite_idx
  on public.member_account_requests (member_id) where kind = 'invite' and used_at is null;
create unique index member_account_requests_one_live_link_idx
  on public.member_account_requests (member_id) where kind = 'link' and used_at is null and armed_at is not null;
create index member_account_requests_org_id_idx on public.member_account_requests (org_id);
create index member_account_requests_member_id_idx on public.member_account_requests (member_id);
create index member_account_requests_group_id_idx on public.member_account_requests (group_id);
create index member_account_requests_account_id_idx on public.member_account_requests (account_id);
create index member_account_requests_created_by_idx on public.member_account_requests (created_by);

alter table public.member_account_requests enable row level security;

create policy "org isolation" on public.member_account_requests
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- No permissive policy and no grant: a client reaches these rows only through
-- the functions below.
revoke all on public.member_account_requests from anon, authenticated;

comment on table public.member_account_requests is
  'An invite to two42 sent to a member without an account, or a request that an existing account take that member over. Holds the sha-256 of the emailed token, never the token. Written and read only by the member_without_account_* and member_account_* functions and the org-filtered service client.';

-- ── Who may decide for every group ──────────────────────────────────────────
-- An invite or a link carries every group the member is in, so a leader of one
-- of them would otherwise decide for the others. A church admin may; anyone
-- else must lead, or hold Manage members in, each of those groups. Called only
-- from the SECURITY DEFINER functions below, with an org they already pinned.
create function public.member_without_account_caller_holds_all_groups(_org_id uuid, _profile_id uuid)
  returns boolean
  language sql stable set search_path = ''
as $$
  select public.is_admin()
      or not exists (
        select 1 from public.group_members gm
        where gm.org_id = _org_id
          and gm.profile_id = _profile_id
          and not (public.is_group_leader(gm.group_id)
                   or public.has_group_permission(gm.group_id, 'members')));
$$;

revoke execute on function public.member_without_account_caller_holds_all_groups(uuid, uuid) from public, anon, authenticated;

comment on function public.member_without_account_caller_holds_all_groups(uuid, uuid) is
  'True when the caller is a church admin, or leads or holds Manage members in every group the member is in within _org_id. Internal to the member_without_account_* functions, which pin _org_id first; no client role may call it.';

-- Which members without an account in a group the caller may invite or link,
-- so the group's member list offers those actions only where they will work.
create function public.member_without_account_convertible(_group_id uuid)
  returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select gm.profile_id
  from public.groups g
  join public.group_members gm on gm.group_id = g.id and gm.org_id = g.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where g.id = _group_id
    and g.org_id = (select public.app_request_org_id())
    and p.has_login = false
    and (public.is_admin()
         or public.is_group_leader(_group_id)
         or public.has_group_permission(_group_id, 'members'))
    and public.member_without_account_caller_holds_all_groups(g.org_id, gm.profile_id);
$$;

revoke execute on function public.member_without_account_convertible(uuid) from public, anon;
grant execute on function public.member_without_account_convertible(uuid) to authenticated;

comment on function public.member_without_account_convertible(uuid) is
  'The ids of the has_login = false members of a group whom the caller may invite to two42 or link to an account: the caller manages the group and every other group the member is in, or is a church admin. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL (no rows).';

-- ── Inviting the member ─────────────────────────────────────────────────────
-- SECURITY DEFINER, so the checks here are the whole permission: the org comes
-- from the groups row and is pinned to the request org, the caller must be a
-- church admin, a leader of the group or hold Manage members in it, and the
-- target must be a member without an account in that group.
--
-- The caller never chooses or learns the link's token: a new request is stored
-- under a hash nothing hashes to, and only member_account_invite_arm(), which
-- the server calls once the email has left, gives it one that works. Whoever
-- may invite could otherwise finish the setup themselves at an address they do
-- not own. The caller must also manage every other group the member is in.
create function public.member_without_account_invite(
  _group_id   uuid,
  _profile_id uuid,
  _email      text
) returns table (request_id uuid, request_org_id uuid, group_name text, first_name text, fresh boolean)
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _group_name text;
  _first text;
  _mail text := nullif(btrim(_email), '');
  _mail_norm text;
  _request uuid;
  _fresh boolean := false;
begin
  if auth.uid() is null then
    raise exception 'member invite rejected: no authenticated principal' using errcode = 'MA001';
  end if;

  select g.org_id, g.name into _org, _group_name
  from public.groups g
  where g.id = _group_id;

  -- One answer for an unknown group, another org's group and a caller without
  -- the permission, so the function does not say which groups exist.
  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin()
             or public.is_group_leader(_group_id)
             or public.has_group_permission(_group_id, 'members')) then
    raise exception 'member invite rejected: caller may not manage members of group %', _group_id
      using errcode = 'MA001';
  end if;

  if _mail is null or char_length(_mail) > 254
     or _mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'member invite rejected: an email address is required' using errcode = 'MA004';
  end if;
  _mail_norm := lower(_mail);

  -- The lock profiles_member_without_account_email takes, held from here so the
  -- address checks below and the write see every committed claim on it.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(_org::text));

  select p.first_name into _first
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id
    and gm.org_id = _org
    and gm.profile_id = _profile_id
    and p.has_login = false
  for update of p;
  if not found then
    raise exception 'member invite rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'MA002';
  end if;

  -- The same answer as a caller without the permission: it says nothing about
  -- the member's other groups.
  if not public.member_without_account_caller_holds_all_groups(_org, _profile_id) then
    raise exception 'member invite rejected: caller may not manage members of group %', _group_id
      using errcode = 'MA001';
  end if;

  -- The member's profile is locked above, the lock member_account_invite_claim()
  -- takes first, so a setup cannot start between this check and the write.
  if exists (
    select 1 from public.member_account_requests r
    where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null
      and r.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes') then
    raise exception 'member invite rejected: the member is setting up their account' using errcode = 'MA007';
  end if;

  -- An address with a sign-in in this church is that person's account: Link to
  -- account is the way to join the two.
  if exists (
    select 1 from public.profiles p
    where p.org_id = _org and lower(p.email) = _mail_norm and p.id <> _profile_id and p.has_login) then
    raise exception 'member invite rejected: that address already has an account' using errcode = 'MA003';
  end if;

  -- Elsewhere it cannot be invited or linked from here. One approved or
  -- invited in another church is refused for the reason group_invite_redeem()
  -- refuses it.
  if exists (select 1 from auth.users u where lower(u.email) = _mail_norm and u.id <> _profile_id)
     or exists (
       select 1 from public.profiles p
       where lower(p.email) = _mail_norm and p.id <> _profile_id and p.has_login)
     or exists (
       select 1 from public.access_requests ar
       where lower(ar.email) = _mail_norm and ar.status = 'approved' and ar.org_id <> _org)
     or exists (
       select 1 from public.family_invites fi
       where lower(fi.invite_email) = _mail_norm and fi.accepted_at is null and fi.org_id <> _org) then
    raise exception 'member invite rejected: that address cannot be invited from this church' using errcode = 'MA008';
  end if;

  if exists (
    select 1 from public.access_requests ar
    where ar.org_id = _org and lower(ar.email) = _mail_norm and ar.status = 'denied') then
    raise exception 'member invite rejected: address was denied by a church admin' using errcode = 'MA005';
  end if;

  -- The trigger on profiles.email checks these only when the address changes;
  -- a request or household invite written since the address was saved would
  -- otherwise be missed.
  if exists (
       select 1 from public.profiles p
       where p.org_id = _org and p.id <> _profile_id and lower(p.email) = _mail_norm)
     or exists (
       select 1 from public.access_requests ar
       where ar.org_id = _org and ar.status in ('pending', 'approved') and lower(ar.email) = _mail_norm)
     or exists (
       select 1 from public.family_invites fi
       where fi.org_id = _org and fi.accepted_at is null and lower(fi.invite_email) = _mail_norm) then
    raise exception 'member invite rejected: that email is already in use in this church' using errcode = 'MA006';
  end if;

  update public.profiles p
     set email = _mail
   where p.id = _profile_id
     and p.org_id = _org
     and p.has_login = false;

  -- A resend to the same address keeps the open request, so the link already
  -- sent works until the new email has left. A different address ends it.
  update public.member_account_requests r
     set group_id = _group_id
   where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null
     and lower(r.email) = _mail_norm
  returning r.id into _request;

  if _request is null then
    delete from public.member_account_requests r
    where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null;

    insert into public.member_account_requests
      (org_id, kind, member_id, group_id, email, token_hash, expires_at, created_by)
    values
      (_org, 'invite', _profile_id, _group_id, _mail,
       pg_catalog.replace(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, '-', ''),
       pg_catalog.now() + interval '14 days', auth.uid())
    returning id into _request;
    _fresh := true;
  end if;

  return query select _request, _org, _group_name, _first, _fresh;
end;
$$;

revoke execute on function public.member_without_account_invite(uuid, uuid, text) from public, anon;
grant execute on function public.member_without_account_invite(uuid, uuid, text) to authenticated;

comment on function public.member_without_account_invite(uuid, uuid, text) is
  'Saves the email of a member without an account and opens the request its setup link is checked against. The caller passes no token: a new request holds a hash nothing hashes to until member_account_invite_arm() sets the emailed link''s. An open request at the same address is kept (fresh = false), so its link works until a resend is delivered; one at another address is replaced. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin, or lead or hold Manage members in this group and every other group the member is in, and the target a has_login = false member of it. Raises MA001 (not allowed), MA002 (not such a member), MA003 (the address has an account in this church), MA004 (invalid values), MA005 (denied by a church admin), MA006 (in use in this church), MA007 (the member is setting up their account right now) or MA008 (the address has an account, or is approved or invited, in another church).';

-- ── Making an invite's link work ────────────────────────────────────────────
-- SECURITY INVOKER and service_role only: the invite route calls it once the
-- email has left, with the hash of the token it minted and mailed. An invite a
-- setup holds keeps its token until that setup ends.
create function public.member_account_invite_arm(_request_id uuid, _org_id uuid, _token_hash text)
  returns void
  language plpgsql set search_path = ''
as $$
begin
  if _token_hash is null or _token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'member invite arming rejected: invalid token hash' using errcode = 'MC002';
  end if;

  update public.member_account_requests r
     set token_hash = _token_hash,
         expires_at = pg_catalog.now() + interval '14 days',
         armed_at = pg_catalog.clock_timestamp(),
         claim_id = null,
         claimed_at = null
   where r.id = _request_id
     and r.org_id = _org_id
     and r.kind = 'invite'
     and r.used_at is null
     and (r.claimed_at is null or r.claimed_at <= pg_catalog.clock_timestamp() - interval '5 minutes');
  if not found then
    raise exception 'member invite arming rejected: no such open request' using errcode = 'MC002';
  end if;
end;
$$;

revoke execute on function public.member_account_invite_arm(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.member_account_invite_arm(uuid, uuid, text) to service_role;

comment on function public.member_account_invite_arm(uuid, uuid, text) is
  'Gives an open invite the hash of the token that was emailed, and 14 days from now. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row, which must carry the org id the caller resolved for the request that opened it. Raises MC002 for an invalid hash, when no open invite matches, or while a setup holds it.';

-- ── Asking an account to take the member over ───────────────────────────────
-- Leaders and church admins only: Manage members adds and removes people, and
-- joining two people is more than that. The account must be in the same org.
-- Nothing moves here; member_without_account_link_confirm() does that. The
-- request cannot be answered until member_account_link_arm() runs, once its
-- email has left, and only that ends an earlier request.
create function public.member_without_account_link_request(
  _group_id   uuid,
  _profile_id uuid,
  _account_id uuid,
  _token_hash text
) returns table (request_id uuid, request_org_id uuid, group_name text, member_name text, requester_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _group_name text;
  _member_name text;
  _requester_name text;
  _request uuid;
begin
  if auth.uid() is null then
    raise exception 'member link rejected: no authenticated principal' using errcode = 'ML002';
  end if;

  select g.org_id, g.name into _org, _group_name
  from public.groups g
  where g.id = _group_id;

  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin() or public.is_group_leader(_group_id)) then
    raise exception 'member link rejected: caller does not lead group %', _group_id
      using errcode = 'ML002';
  end if;

  if _token_hash is null or _token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'member link rejected: invalid values' using errcode = 'ML005';
  end if;

  select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name) into _member_name
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id
    and gm.org_id = _org
    and gm.profile_id = _profile_id
    and p.has_login = false
  for update of p;
  if not found then
    raise exception 'member link rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'ML003';
  end if;

  if not public.member_without_account_caller_holds_all_groups(_org, _profile_id) then
    raise exception 'member link rejected: caller does not lead group %', _group_id
      using errcode = 'ML002';
  end if;

  -- The org filter is the cross-church refusal: an account id from another
  -- church finds no row here.
  if not exists (
    select 1 from public.profiles a
    where a.id = _account_id
      and a.org_id = _org
      and a.has_login
      and a.role <> 'pending'
  ) then
    raise exception 'member link rejected: % is not an account in this church', _account_id
      using errcode = 'ML004';
  end if;

  select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name) into _requester_name
  from public.profiles p
  where p.id = auth.uid() and p.org_id = _org;

  insert into public.member_account_requests
    (org_id, kind, member_id, group_id, account_id, token_hash, expires_at, created_by)
  values
    (_org, 'link', _profile_id, _group_id, _account_id, _token_hash, pg_catalog.now() + interval '7 days', auth.uid())
  returning id into _request;

  return query select _request, _org, _group_name, _member_name, _requester_name;
end;
$$;

revoke execute on function public.member_without_account_link_request(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.member_without_account_link_request(uuid, uuid, uuid, text) to authenticated;

comment on function public.member_without_account_link_request(uuid, uuid, uuid, text) is
  'Opens the request an account holder confirms before a member without an account is joined to their account, unanswerable until member_account_link_arm() sets it live. Moves nothing. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin, or a leader of the group who also leads or holds Manage members in every other group the member is in; the target a has_login = false member of it, and the account a non-pending has_login profile in the same org. The link lasts 7 days. Raises ML002 (not allowed), ML003 (not such a member), ML004 (not an account in this church) or ML005 (invalid values).';

-- ── Making a link request answerable ────────────────────────────────────────
-- The link route calls it once the email has left. The earlier request for the
-- member ends only here, so a resend that fails leaves it working.
create function public.member_account_link_arm(_request_id uuid)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
begin
  -- The member is locked before the request, the order
  -- member_without_account_link_confirm() takes them in.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = public.app_request_org_id())
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and r.kind = 'link'
    and r.created_by = auth.uid()
    and r.used_at is null
    and r.armed_at is null
  for update;
  if not found
     or not (public.is_admin()
             or (public.is_group_leader(_row.group_id)
                 and public.member_without_account_caller_holds_all_groups(_row.org_id, _row.member_id))) then
    raise exception 'member link arming rejected: no such unsent request' using errcode = 'ML006';
  end if;

  delete from public.member_account_requests r
  where r.org_id = _row.org_id
    and r.member_id = _row.member_id
    and r.kind = 'link'
    and r.used_at is null
    and r.armed_at is not null;

  update public.member_account_requests r
     set armed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;

revoke execute on function public.member_account_link_arm(uuid) from public, anon;
grant execute on function public.member_account_link_arm(uuid) to authenticated;

comment on function public.member_account_link_arm(uuid) is
  'Makes a link request the caller opened answerable once its email has left, and ends the member''s earlier one. Actor from auth.uid(), who must have opened it and still be allowed to; tenant anchor: app_request_org_id(), fail-closed on NULL. Raises ML006 otherwise.';

-- ── Withdrawing a request whose email never left ────────────────────────────
-- Only an unarmed request: another send to the same address may have armed a
-- request this caller opened, and its link is in the person's inbox.
create function public.member_account_request_withdraw(_request_id uuid)
  returns void
  language sql security definer set search_path = ''
as $$
  delete from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and r.created_by = auth.uid()
    and r.used_at is null
    and r.armed_at is null;
$$;

revoke execute on function public.member_account_request_withdraw(uuid) from public, anon;
grant execute on function public.member_account_request_withdraw(uuid) to authenticated;

comment on function public.member_account_request_withdraw(uuid) is
  'Deletes an unarmed member_account_requests row the caller opened, so a request whose email never left does not stay open. Actor from auth.uid(); tenant anchor: app_request_org_id(), fail-closed on NULL. A row that is not the caller''s, is armed, is used, or is in another org is left alone.';

-- ── The account holder's answer ─────────────────────────────────────────────
-- The request row is the tenant anchor: it is found by the token's hash, and
-- every statement after it is filtered by that row's org_id. One answer for a
-- link that is unknown, used, expired or someone else's.
create function public.member_account_link_resolve(_token_hash text)
  returns public.member_account_requests
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
begin
  select r.* into _row
  from public.member_account_requests r
  where r.token_hash = _token_hash
  for update;

  if not found
     or auth.uid() is null
     or _row.kind <> 'link'
     or _row.armed_at is null
     or _row.used_at is not null
     -- The time after the lock was taken, not when the transaction began.
     or _row.expires_at <= pg_catalog.clock_timestamp()
     or _row.account_id is distinct from auth.uid()
     or _row.org_id is distinct from public.app_request_org_id() then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  return _row;
end;
$$;

revoke execute on function public.member_account_link_resolve(text) from public, anon, authenticated;

comment on function public.member_account_link_resolve(text) is
  'Locks and returns the open link request a token hash names, for the confirm and decline functions only. Raises ML001 unless the row is an armed, live link whose account is auth.uid() in app_request_org_id().';

-- What the account holder is shown before answering. The names are the only
-- thing it returns, and only to the account the request names.
create function public.member_without_account_link_preview(_token_hash text)
  returns table (member_name text, group_name text, requester_name text)
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
begin
  _row := public.member_account_link_resolve(_token_hash);
  return query
    select
      (select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)
         from public.profiles p where p.id = _row.member_id and p.org_id = _row.org_id),
      (select g.name from public.groups g where g.id = _row.group_id and g.org_id = _row.org_id),
      (select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)
         from public.profiles p where p.id = _row.created_by and p.org_id = _row.org_id);
end;
$$;

revoke execute on function public.member_without_account_link_preview(text) from public, anon;
grant execute on function public.member_without_account_link_preview(text) to authenticated;

comment on function public.member_without_account_link_preview(text) is
  'The member, the group and who asked, for the account holder deciding on a link request. Same anchor and the same ML001 answer as member_without_account_link_confirm(); returns nothing to anyone else.';

-- What moves and what does not, for a member without an account:
--   group_members             every group; where the account is already in the
--                             group its own row is kept. Labels come along.
--   team_members              every team; where both are on a team the
--                             account's row, and its is_leader, is kept.
--   serving_signup_attendees  every date; a date both are on keeps one.
--   serving_signups           created_by is repointed, because it cascades.
--   supper_party_members,     moved unless the account already has a party in
--   supper_replies            the rotation, or a reply for the supper.
--   class_teachers            moved unless the account already teaches there.
--   group_member_permissions  not moved: a permission is given to a person who
--                             can sign in, by a leader, on purpose.
--   reminder send logs, church records links, the household, the photo
--                             go with the member; the account keeps its own.
create function public.member_without_account_link_confirm(_token_hash text)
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

revoke execute on function public.member_without_account_link_confirm(text) from public, anon;
grant execute on function public.member_without_account_link_confirm(text) to authenticated;

comment on function public.member_without_account_link_confirm(text) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows and class teaching move to the account, keeping one row where both hold the same one, and the member without an account is deleted. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';

create function public.member_without_account_link_decline(_token_hash text)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
begin
  _row := public.member_account_link_resolve(_token_hash);
  delete from public.member_account_requests r
  where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;

revoke execute on function public.member_without_account_link_decline(text) from public, anon;
grant execute on function public.member_without_account_link_decline(text) to authenticated;

comment on function public.member_without_account_link_decline(text) is
  'The account holder refuses a link request: the request is deleted and nothing moves. Same anchor and the same ML001 answer as member_without_account_link_confirm().';

-- ── Finishing an invite ─────────────────────────────────────────────────────
-- The setup route holds the invite for one request while it gives the
-- member's auth user the address and a password, then finishes it:
--
--   claim     binds the request to the token that passed validation and to
--             the address the member still has. While held, nothing re-arms
--             the invite, changes the member's address or starts a second
--             setup, so the Auth write cannot restore a replaced address or
--             finish a replaced token.
--   complete  only under the claim it was given.
--   fence     before a failed setup takes the sign-in back: answers whether
--             the setup finished after all, and otherwise swaps the claim so
--             a completion still in flight cannot land after the ban.
--   release   ends the hold of a setup that did not finish, so the link can
--             be used again.
--
-- A hold lapses after five minutes, longer than the setup route may run, so a
-- request that died holding one does not block the link for long.
-- All four are service_role only.
create function public.member_account_invite_claim(_request_id uuid, _org_id uuid, _token_hash text)
  returns table (claim uuid, invite_email text, invite_group_id uuid)
  language plpgsql set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _claim uuid := pg_catalog.gen_random_uuid();
begin
  -- The member is locked before the request, the order
  -- member_without_account_invite() takes them in.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite')
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = _org_id
    and r.kind = 'invite'
    and r.token_hash = _token_hash
  for update;
  if not found or _row.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'member invite claim rejected: no such live invite' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    raise exception 'member invite claim rejected: the invite is used' using errcode = 'MC004';
  end if;
  if _row.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes' then
    raise exception 'member invite claim rejected: a setup holds the invite' using errcode = 'MC003';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = _row.member_id
      and p.org_id = _row.org_id
      and p.has_login = false
      and lower(p.email) = lower(_row.email)) then
    raise exception 'member invite claim rejected: the member is gone or has another address' using errcode = 'MC001';
  end if;

  update public.member_account_requests r
     set claim_id = _claim,
         claimed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;

  return query select _claim, _row.email, _row.group_id;
end;
$$;

revoke execute on function public.member_account_invite_claim(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.member_account_invite_claim(uuid, uuid, text) to service_role;

comment on function public.member_account_invite_claim(uuid, uuid, text) is
  'Holds an open invite for one setup request, bound to the token hash that request validated, and returns the claim, the address to give the auth user and the group. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row, which must carry the org id the caller read from that same row. Raises MC001 (unknown, replaced, expired, or the member is gone or has another address), MC003 (another setup holds it) or MC004 (already used).';

-- Stops an address change on a member without an account while a setup holds
-- their invite: the setup is writing the held address to their sign-in.
create function public.profiles_member_invite_claim_guard()
  returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from public.member_account_requests r
    where r.org_id = new.org_id
      and r.member_id = new.id
      and r.kind = 'invite'
      and r.used_at is null
      and r.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes') then
    raise exception 'member edit rejected: the member is setting up their account' using errcode = 'MA007';
  end if;
  return new;
end;
$$;
revoke execute on function public.profiles_member_invite_claim_guard() from public, anon, authenticated;
create trigger profiles_member_invite_claim_guard
  before update of email on public.profiles
  for each row when (not new.has_login and lower(new.email) is distinct from lower(old.email))
  execute function public.profiles_member_invite_claim_guard();

-- Safe to repeat under the same claim: a retry after a failure that committed
-- finds the request used and returns.
create function public.member_account_invite_complete(_request_id uuid, _org_id uuid, _claim uuid)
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

  -- Event and Supper club email were off only because the person could not
  -- sign in to turn them on.
  update public.profiles p
     set has_login = true,
         email_event_reminders = true,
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

revoke execute on function public.member_account_invite_complete(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.member_account_invite_complete(uuid, uuid, uuid) to service_role;

comment on function public.member_account_invite_complete(uuid, uuid, uuid) is
  'Marks a member without an account as an account once the setup route has given its auth user a sign-in, and uses up the invite, only under the claim member_account_invite_claim() gave that route. service_role only. Tenant anchor: the member_account_requests row, which must carry the org id the caller read from that same row; the profile is updated only in that org and only while its address is still the invited one. Raises MC001 otherwise. Repeating it under the same claim on a used request does nothing.';

create function public.member_account_invite_fence(_request_id uuid, _org_id uuid, _claim uuid)
  returns uuid
  language plpgsql set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _fence uuid := pg_catalog.gen_random_uuid();
begin
  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite'
  for update;
  if not found or _row.claim_id is distinct from _claim then
    raise exception 'member invite fence rejected: no such held request' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    return null;
  end if;

  update public.member_account_requests r
     set claim_id = _fence,
         claimed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;
  return _fence;
end;
$$;

revoke execute on function public.member_account_invite_fence(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.member_account_invite_fence(uuid, uuid, uuid) to service_role;

comment on function public.member_account_invite_fence(uuid, uuid, uuid) is
  'For a setup about to take back the sign-in it gave: returns NULL when the invite was used under that claim, which means the setup finished, and otherwise swaps the claim for a new one it returns, so no completion under the old claim can land afterwards. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row and the caller''s org id for it. Raises MC001 when the claim no longer holds the request.';

create function public.member_account_invite_release(_request_id uuid, _org_id uuid, _claim uuid)
  returns void
  language sql set search_path = ''
as $$
  update public.member_account_requests r
     set claim_id = null,
         claimed_at = null
   where r.id = _request_id
     and r.org_id = _org_id
     and r.kind = 'invite'
     and r.claim_id = _claim
     and r.used_at is null;
$$;

revoke execute on function public.member_account_invite_release(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.member_account_invite_release(uuid, uuid, uuid) to service_role;

comment on function public.member_account_invite_release(uuid, uuid, uuid) is
  'Ends a setup''s hold on an unused invite, so its link can be used again. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row and the caller''s org id for it. A request held under another claim, used, or in another org is left alone.';

-- ── Usage patterns ──────────────────────────────────────────────────────────
-- The previous list plus the page where an account holder answers a link request.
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
