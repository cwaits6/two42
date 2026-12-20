-- An invite link can ask before letting people in.
--
--   * group_invites.requires_approval: off for every existing link and by
--     default for new ones, so links keep doing what they did. The group's
--     member managers (leaders hold the permission) and church admins turn it
--     on or off on a live link, under the same rule that lets them revoke it.
--   * group_invite_join(): through a gated link a signed-in member files a
--     pending group_join_requests row naming the link, private group or not.
--     review_group_join_request() decides it, and refuses one whose link has
--     since been revoked; the Requests list leaves such a request out, and
--     join_group_apply() drops the revoked link when the member asks again.
--   * group_invite_redeem(): through a gated link someone new to two42 gets an
--     access_requests row in the new status awaiting_leader, holding no signup
--     token. Installed phone apps read and decline the church admin queue as
--     status = 'pending', so a status they never query keeps these rows out of
--     it, and /api/admin/approve (status = 'pending') cannot skip the leader.
--   * review_group_access_request(): a member manager of the row's group
--     approves or declines it. Under the church's 'join' setting approval
--     stores the signup token the caller mails; under 'ask_admin' it moves the
--     row to 'pending', naming the group, for a church admin to approve.
--     Declining writes leader_declined, never 'denied', which would refuse the
--     address church-wide.
--
-- SECURITY DEFINER bypasses RLS: the new functions take the org from the
-- caller's own profile, read the request row by id AND that org, and check
-- the caller's permission in the row's own group. Nothing is decided from a
-- parameter. supabase/tests/group_invites_suite.sql pins it.

-- ── 1. The setting ─────────────────────────────────────────────────────────
alter table public.group_invites
  add column requires_approval boolean not null default false;

comment on column public.group_invites.requires_approval is
  'When true, people who use the link wait for a leader or member manager of the group to approve them instead of joining or being mailed a setup link. Read by group_invite_redeem() and group_invite_join() at each use, so a change affects only later uses.';

grant update (requires_approval) on public.group_invites to authenticated;

-- The revoke policy only admits a row that ends up revoked; this one lets the
-- same people change a live link's setting.
create policy "Member managers and admins can change invite approval" on public.group_invites
  for update to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and revoked_at is null
    and ((select public.is_admin()) or public.has_group_permission(group_id, 'members'))
  )
  with check (
    org_id = (select public.app_request_org_id())
    and revoked_at is null
    and ((select public.is_admin()) or public.has_group_permission(group_id, 'members'))
  );

-- Permissive policies are checked independently for the old row (USING) and
-- the new one (WITH CHECK), so the two update policies together would let a
-- revoked link be cleared back to live, or its setting changed. This keeps
-- revoking one-way; revoking again (a retry) only moves revoked_at.
create function public.group_invites_revoke_is_final() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if old.revoked_at is not null
     and (new.revoked_at is null or new.requires_approval is distinct from old.requires_approval) then
    raise exception 'a revoked invite link stays revoked' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.group_invites_revoke_is_final() from public, anon, authenticated;

create trigger group_invites_revoke_is_final
  before update of revoked_at, requires_approval on public.group_invites
  for each row execute function public.group_invites_revoke_is_final();

-- ── 2. A member's request names the link it came through ──────────────────
alter table public.group_join_requests
  add column group_invite_id uuid,
  add constraint group_join_requests_group_invite_id_fkey
    foreign key (group_invite_id, group_id, org_id)
    references public.group_invites (id, group_id, org_id)
    on delete set null (group_invite_id);
create index group_join_requests_group_invite_id_idx on public.group_join_requests (group_invite_id);

comment on column public.group_join_requests.group_invite_id is
  'The invite link that asked before letting this member in; null for a request filed from Find a group.';

-- ── 3. access_requests: waiting for a leader ──────────────────────────────
alter table public.access_requests
  drop constraint access_requests_status_check,
  add constraint access_requests_status_check
    check (status in ('pending', 'approved', 'denied', 'awaiting_leader', 'leader_declined')),
  add column group_approved_by uuid references auth.users (id) on delete set null,
  add column group_approved_at timestamptz;

comment on column public.access_requests.status is
  'pending waits for a church admin; approved holds (or held) a setup link; denied refuses the address in this church. awaiting_leader waits for a leader of group_id, through a link that asks first; leader_declined is a leader''s no, which refuses nothing beyond that request.';
comment on column public.access_requests.group_approved_by is
  'The leader or member manager who approved this request into group_id before a church admin''s review; null when no leader was asked.';
comment on column public.access_requests.group_approved_at is
  'When group_approved_by approved the request.';

comment on table public.group_invite_uses is
  'One row per redemption of a group invite. Written only by group_invite_redeem() and group_invite_join(); profile_id is stamped by handle_new_user() when the person signs up. outcome is signup_sent when the setup link was mailed at once, requested when the redemption waits for an approval (a church admin''s, or a leader''s through a link that asks first), joined when a member joined. The count per invite is what max_uses is compared against.';

-- ── 4. The new-person path ────────────────────────────────────────────────
create or replace function public.group_invite_redeem(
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
  _leader_approved boolean;
  _counted boolean;
  _outcome text;
  _use_outcome text;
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

  select ar.id, ar.status, ar.group_invite_id, ar.group_approved_at is not null
    into _request, _status, _request_invite, _leader_approved
  from public.access_requests ar
  where ar.org_id = _org and lower(ar.email) = _email_norm
  order by ar.created_at desc
  limit 1
  for update;

  -- A denial can land between the check above and this lock.
  if _status = 'denied' then
    raise exception 'invite redeem rejected: address was denied by an admin' using errcode = 'GI004';
  end if;

  if _inv.requires_approval then
    if _status = 'approved' and not exists (
      select 1 from public.group_invites gi
      where gi.id = _request_invite and gi.org_id = _org and gi.revoked_at is not null) then
      -- Already approved: the setup link is sent again for the group it was
      -- approved into, so this link moves nobody past its leaders.
      update public.access_requests ar
        set signup_token = _signup_token,
            token_expires_at = _token_expires_at
        where ar.id = _request and ar.org_id = _org;
      select ar.group_id, g.name into _group, _gname
      from public.access_requests ar
      left join public.groups g on g.id = ar.group_id and g.org_id = ar.org_id
      where ar.id = _request and ar.org_id = _org;
      _outcome := 'signup_sent';
      _use_outcome := 'signup_sent';
    elsif _status = 'pending' and _leader_approved and _request_invite = _inv.id then
      -- This link's leaders already approved; a church admin is next.
      update public.access_requests ar set name = _name_norm
        where ar.id = _request and ar.org_id = _org;
      _outcome := 'requested';
      _use_outcome := 'requested';
    else
      if _request is not null then
        update public.access_requests ar
          set status = 'awaiting_leader',
              name = _name_norm,
              reviewed_by = null,
              reviewed_at = null,
              signup_token = null,
              token_expires_at = null,
              group_approved_by = null,
              group_approved_at = null,
              group_id = _group,
              group_invite_id = _inv.id
          where ar.id = _request and ar.org_id = _org;
      else
        insert into public.access_requests (org_id, name, email, status, group_id, group_invite_id)
        values (_org, _name_norm, _email_norm, 'awaiting_leader', _group, _inv.id)
        returning id into _request;
      end if;
      _request_invite := _inv.id;
      _outcome := 'awaiting_leader';
      _use_outcome := 'requested';
    end if;
  elsif _status = 'awaiting_leader' and _request_invite = _inv.id then
    -- The same person on the same link, which has since stopped asking first:
    -- the request they already made still waits for its leaders. Someone new
    -- through the now-open link is let in by the branches below.
    update public.access_requests ar set name = _name_norm
      where ar.id = _request and ar.org_id = _org;
    _outcome := 'awaiting_leader';
    _use_outcome := 'requested';
  elsif _policy = 'ask_admin' then
    if _request is null then
      insert into public.access_requests (org_id, name, email, status, group_id, group_invite_id)
      values (_org, _name_norm, _email_norm, 'pending', _group, _inv.id)
      returning id into _request;
      _request_invite := _inv.id;
      _outcome := 'requested';
    elsif _status in ('pending', 'awaiting_leader', 'leader_declined') or exists (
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
            group_approved_by = null,
            group_approved_at = null,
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
    _use_outcome := _outcome;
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
            group_approved_by = null,
            group_approved_at = null,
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
    _use_outcome := _outcome;
  end if;

  -- A link spends a use only on a request that names it.
  if not _counted and _request_invite = _inv.id then
    insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, access_request_id)
    values (_org, _inv.id, _inv.group_id, _email_norm, _use_outcome, _request);
  end if;

  return query select _org, _group, _gname, _request, _outcome;
end;
$$;

comment on function public.group_invite_redeem(uuid, text, text, text, timestamptz) is
  'New-person redemption of a group invite. Tenant anchor: the group_invites row the token selects (locked for update), never a parameter; the access_requests row and the use row carry its org_id, and the church''s invite_link_policy is read by that org_id. Through a link with requires_approval the request waits as awaiting_leader with no token and outcome is awaiting_leader: the caller mails nothing (an address already approved keeps its group and gets signup_sent; one this link''s leaders approved and a church admin has yet to is requested). Otherwise under ''join'' the request is approved and outcome is signup_sent: the caller mails _signup_token. Under ''ask_admin'' the request is pending, holds no token and outcome is requested: the caller mails nothing; an address already approved keeps its group and gets signup_sent with that group''s id and name (both null when the approval names no group), unless the link it was approved through is revoked, when it waits again as requested. A repeat submission by the same address spends no second use. service_role only. GI001 dead link, GI002 bad input, GI003 address cannot sign up, GI004 denied by an admin, GI006 signed-in caller.';

-- ── 5. The member path ────────────────────────────────────────────────────
create or replace function public.group_invite_join(_token uuid) returns text
  language plpgsql security definer set search_path = ''
as $$
declare
  _uid uuid := auth.uid();
  _org uuid;
  _email text;
  _inv public.group_invites%rowtype;
  _private boolean;
  _counted boolean;
  _result text;
begin
  if _uid is null then
    raise exception 'invite join rejected: no authenticated principal' using errcode = 'GI006';
  end if;
  -- Org from the caller's own profile; the invite must carry the same one.
  select p.org_id, p.email into _org, _email
  from public.profiles p where p.id = _uid and p.role <> 'pending';
  if _org is null then
    raise exception 'invite join rejected: caller % is not an approved member', _uid using errcode = 'GI006';
  end if;

  select gi.* into _inv from public.group_invites gi where gi.token = _token for update;
  if not found
     or _inv.org_id <> _org
     or _inv.revoked_at is not null
     or (_inv.expires_at is not null and _inv.expires_at <= now()) then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  if exists (
    select 1 from public.group_members m
    where m.group_id = _inv.group_id and m.profile_id = _uid and m.org_id = _org) then
    return 'already_member';
  end if;

  -- The same person following the link again is one use, not two.
  _counted := exists (
    select 1 from public.group_invite_uses u
    where u.invite_id = _inv.id and u.org_id = _org and u.profile_id = _uid);
  if not _counted and _inv.max_uses is not null and (
       select count(*) from public.group_invite_uses u
       where u.invite_id = _inv.id and u.org_id = _org) >= _inv.max_uses then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  select g.is_private into _private
  from public.groups g where g.id = _inv.group_id and g.org_id = _org;
  if _private is null then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  if _inv.requires_approval then
    -- The link asks first, whatever the group's own rules: a leader decides
    -- through review_group_join_request().
    insert into public.group_join_requests (org_id, group_id, profile_id, group_invite_id)
    values (_org, _inv.group_id, _uid, _inv.id)
    on conflict (group_id, profile_id) where status = 'pending'
    -- A request still naming a live link keeps it; one naming none, or a
    -- revoked one that would hide it from Requests, takes this link.
    do update set group_invite_id = case
      when exists (
        select 1 from public.group_invites gi
        where gi.id = public.group_join_requests.group_invite_id
          and gi.org_id = public.group_join_requests.org_id
          and gi.revoked_at is null)
      then public.group_join_requests.group_invite_id
      else excluded.group_invite_id
    end;
    _result := 'requested';
  elsif _private then
    -- A private group has no discoverable join path, so the link is the
    -- approval: the creator vouches, as added_by records.
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _inv.group_id, _uid, 'member', _inv.created_by)
    on conflict (group_id, profile_id) do nothing;
    update public.group_join_requests
      set status = 'approved', reviewed_at = now()
      where group_id = _inv.group_id and profile_id = _uid
        and org_id = _org and status = 'pending';
    _result := 'joined';
  else
    _result := public.join_group_apply(_inv.group_id, _uid);
  end if;

  if not _counted then
    insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, profile_id)
    values (_org, _inv.id, _inv.group_id, lower(_email), _result, _uid);
  end if;

  return _result;
end;
$$;

comment on function public.group_invite_join(uuid) is
  'A signed-in member follows a group invite. Tenant anchor: the caller''s own profiles row (GI006 when none or pending); the invite row, locked for update, must carry that org (GI001 for foreign, missing, revoked, expired or used up). Returns already_member with no use row; requested through a link with requires_approval, filing a pending group_join_requests row that names the link, private group or not; joined at once for a private group (added_by = the invite''s creator); otherwise join_group_apply() decides joined or requested. One use row per person per link.';

-- ── 6. The group's Requests list ──────────────────────────────────────────
-- The return type gains a column, which create or replace cannot do.
drop function public.pending_group_join_requests(uuid);

create function public.pending_group_join_requests(_group_id uuid)
  returns table (id uuid, created_at timestamptz, first_name text, last_name text, preferred_name text,
                 email text, suffix text, from_invite boolean)
  language sql stable security definer
  set search_path = ''
as $$
  select r.id, r.created_at, p.first_name, p.last_name, p.preferred_name,
    case when p.hide_email then null else p.email end,
    p.suffix,
    r.group_invite_id is not null
  from public.profiles me
  join public.group_join_requests r on r.org_id = me.org_id
  join public.profiles p on p.id = r.profile_id and p.org_id = r.org_id
  where me.id = auth.uid() and me.role <> 'pending'
    and r.group_id = _group_id
    and r.status = 'pending'
    and (r.group_invite_id is null or exists (
      select 1 from public.group_invites gi
      where gi.id = r.group_invite_id and gi.group_id = r.group_id
        and gi.org_id = r.org_id and gi.revoked_at is null))
    and (public.is_admin() or public.has_group_permission(_group_id, 'members'))
  order by r.created_at;
$$;

revoke execute on function public.pending_group_join_requests(uuid) from public, anon;
grant execute on function public.pending_group_join_requests(uuid) to authenticated;

comment on function public.pending_group_join_requests(uuid) is
  'Pending requests for a group with each requester''s name and email (NULL when hide_email), for the review list; from_invite says the request came through an invite link that asks first; a request through a link since revoked is left out. Tenant anchor: the caller''s own profiles row; rows only when the caller holds the members permission in the group (leaders hold it) or is an org admin, else empty.';

create function public.pending_group_access_requests(_group_id uuid)
  returns table (id uuid, created_at timestamptz, name text, email text)
  language sql stable security definer
  set search_path = ''
as $$
  select ar.id, ar.created_at, ar.name, ar.email
  from public.profiles me
  join public.access_requests ar on ar.org_id = me.org_id
  join public.group_invites gi
    on gi.id = ar.group_invite_id and gi.group_id = ar.group_id and gi.org_id = ar.org_id
  where me.id = auth.uid() and me.role <> 'pending'
    and ar.group_id = _group_id
    and ar.status = 'awaiting_leader'
    and gi.revoked_at is null
    and (public.is_admin() or public.has_group_permission(_group_id, 'members'))
  order by ar.created_at;
$$;

revoke execute on function public.pending_group_access_requests(uuid) from public, anon;
grant execute on function public.pending_group_access_requests(uuid) to authenticated;

comment on function public.pending_group_access_requests(uuid) is
  'People new to two42 waiting for a leader of the group, through an invite link that asks first and is still live, with the name and email they gave. Tenant anchor: the caller''s own profiles row; rows only when the caller holds the members permission in the group (leaders hold it) or is an org admin, else empty.';

-- ── 7. A leader decides a member's request ─────────────────────────────────
-- As defined in 20261216000000_group_permissions.sql, plus one refusal: a
-- request filed through a link since revoked is not decided, as a new
-- person's is not.
create or replace function public.review_group_join_request(_request_id uuid, _approve boolean) returns text
  language plpgsql security definer set search_path = ''
as $$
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
  if not found or not (public.is_admin() or public.has_group_permission(_req.group_id, 'members')) then
    raise exception 'review rejected: no pending join request %', _request_id using errcode = 'GJ004';
  end if;
  if _req.group_invite_id is not null and not exists (
    select 1 from public.group_invites gi
    where gi.id = _req.group_invite_id and gi.group_id = _req.group_id
      and gi.org_id = _org and gi.revoked_at is null) then
    raise exception 'review rejected: join request % came through a revoked invite link', _request_id
      using errcode = 'GJ004';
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

revoke execute on function public.review_group_join_request(uuid, boolean) from public, anon;
grant execute on function public.review_group_join_request(uuid, boolean) to authenticated;

comment on function public.review_group_join_request(uuid, boolean) is
  'Approves (writes the group_members row) or declines a pending join request in one transaction. Tenant anchor: the caller''s own profiles row; the request is selected by id AND that org with for update, and the caller must hold the members permission in its group or be an org admin (GJ004 for missing, foreign, decided or not permitted, and for a request that came through an invite link since revoked). GJ002 when the requester is no longer an approved member. 22004 when _approve is NULL, so a missing flag never reads as a decline.';

-- ── 7a. Asking again from Find a group ────────────────────────────────────
-- As defined in 20261026000000_group_discovery.sql, except that a pending
-- request naming a revoked link drops the link, so it is listed and decided.
create or replace function public.join_group_apply(_group_id uuid, _actor_id uuid) returns text
  language plpgsql set search_path = ''
as $$
declare
  _org uuid;
  _policy text;
begin
  select g.org_id, g.join_policy into _org, _policy
  from public.groups g where g.id = _group_id;
  if _org is null then
    raise exception 'join rejected: group % is not open to join', _group_id using errcode = 'GJ001';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = _actor_id and p.org_id = _org and p.role <> 'pending'
  ) then
    raise exception 'join rejected: actor % is not an approved member of org %', _actor_id, _org
      using errcode = 'GJ002';
  end if;

  if exists (
    select 1 from public.group_members m
    where m.group_id = _group_id and m.profile_id = _actor_id and m.org_id = _org
  ) then
    raise exception 'join rejected: actor % is already a member of group %', _actor_id, _group_id
      using errcode = 'GJ003';
  end if;

  if _policy = 'open' then
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _group_id, _actor_id, 'member', _actor_id)
    on conflict (group_id, profile_id) do nothing;
    -- A request filed under an earlier approval policy is moot once its
    -- author has joined; reviewed_by stays null to say nobody reviewed it.
    update public.group_join_requests
      set status = 'approved', reviewed_at = now()
      where group_id = _group_id and profile_id = _actor_id
        and org_id = _org and status = 'pending';
    return 'joined';
  end if;

  insert into public.group_join_requests (org_id, group_id, profile_id)
  values (_org, _group_id, _actor_id)
  on conflict (group_id, profile_id) where status = 'pending'
  -- A request naming a link since revoked is hidden from Requests and cannot
  -- be decided; asking again here makes it a plain request once more.
  do update set group_invite_id = null
    where public.group_join_requests.group_invite_id is not null
      and not exists (
        select 1 from public.group_invites gi
        where gi.id = public.group_join_requests.group_invite_id
          and gi.org_id = public.group_join_requests.org_id
          and gi.revoked_at is null);
  return 'requested';
end;
$$;
revoke execute on function public.join_group_apply(uuid, uuid)
  from public, anon, authenticated, service_role;

-- ── 8. A leader decides a new person's request ────────────────────────────
create function public.review_group_access_request(
  _group_id uuid,
  _request_id uuid,
  _approve boolean
) returns table (org_id uuid, group_id uuid, group_name text, name text, email text, outcome text)
  language plpgsql security definer set search_path = ''
as $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _req public.access_requests%rowtype;
  _gname text;
  _policy text;
  _outcome text;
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

  -- The request row is read by id AND the caller's org; its own group is
  -- what the caller's permission is checked against.
  select ar.* into _req from public.access_requests ar
  where ar.id = _request_id and ar.org_id = _org and ar.group_id = _group_id
    and ar.status = 'awaiting_leader'
  for update;
  if not found
     or _req.group_id is null
     or not exists (
       select 1 from public.group_invites gi
       where gi.id = _req.group_invite_id and gi.group_id = _req.group_id
         and gi.org_id = _org and gi.revoked_at is null)
     or not (public.is_admin() or public.has_group_permission(_req.group_id, 'members')) then
    raise exception 'review rejected: no request % waiting for this group', _request_id using errcode = 'GJ004';
  end if;
  select g.name into _gname from public.groups g where g.id = _req.group_id and g.org_id = _org;
  select o.invite_link_policy into _policy from public.organizations o where o.id = _org;

  if not _approve then
    update public.access_requests ar
      set status = 'leader_declined', reviewed_by = _actor, reviewed_at = now()
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'declined';
  elsif _policy = 'ask_admin' then
    update public.access_requests ar
      set status = 'pending', group_approved_by = _actor, group_approved_at = now()
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'church_admin';
  else
    -- The same refusals as at redemption: a setup link that cannot work is never mailed.
    if exists (select 1 from public.profiles p where lower(p.email) = lower(_req.email))
       or exists (
         select 1 from public.access_requests ar
         where lower(ar.email) = lower(_req.email) and ar.status = 'approved' and ar.org_id <> _org)
       or exists (
         select 1 from public.family_invites fi
         where lower(fi.invite_email) = lower(_req.email) and fi.accepted_at is null and fi.org_id <> _org) then
      raise exception 'review rejected: address cannot sign up' using errcode = 'GI003';
    end if;
    -- No token here: a caller who chose one could finish the person's
    -- account setup. The route stores one it minted with the service client.
    update public.access_requests ar
      set status = 'approved',
          reviewed_by = _actor,
          reviewed_at = now(),
          group_approved_by = _actor,
          group_approved_at = now(),
          signup_token = null,
          token_expires_at = now() + interval '7 days'
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'signup_sent';
  end if;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'review rejected: request % was not stamped', _req.id using errcode = 'GJ004';
  end if;

  return query select _org, _req.group_id, _gname, _req.name, _req.email, _outcome;
end;
$$;

revoke execute on function public.review_group_access_request(uuid, uuid, boolean)
  from public, anon, service_role;
grant execute on function public.review_group_access_request(uuid, uuid, boolean)
  to authenticated;

comment on function public.review_group_access_request(uuid, uuid, boolean) is
  'A leader or member manager of the request''s group (or a church admin) decides a new person''s awaiting_leader request. Tenant anchor: the caller''s own profiles row; the request is read by id AND that org AND _group_id (the group the caller asked about), and the permission is checked in the row''s own group, never a parameter. Decline: leader_declined, outcome declined. Approve under ''join'': approved with a 7-day token_expires_at and NO signup_token, outcome signup_sent; the caller''s server stores a token it minted with the service client (filtered on id, org, approved, null token) and mails it, so no authenticated caller ever chooses or reads the setup credential. Approve under ''ask_admin'': pending with group_approved_by/at and no token, outcome church_admin, for a church admin to approve. GJ004 when the request is missing, another org''s or another group''s, decided, on a revoked link, or the caller may not decide it; GI003 the address can no longer sign up; 22004 null approve.';
