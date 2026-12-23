-- The people in a group know who else is in it, so "Hide me from the directory"
-- keeps a person's details private and not their name and photo. The profiles
-- policy releases whole rows, so it stays closed to a hidden person; these
-- functions release the name and photo alone.
-- Additive: what profiles, profiles_directory and prayer_wall's existing columns
-- return does not change, so an installed app version keeps leaving hidden
-- people out.

-- ── The one rule ────────────────────────────────────────────────────────────
create function public.named_group_members(_profile_id uuid default null, _group_id uuid default null)
  returns table (group_id uuid, profile_id uuid)
  language sql stable security definer set search_path = ''
as $$
  select theirs.group_id, theirs.profile_id
  from public.group_members mine
  join public.profiles me on me.id = mine.profile_id and me.org_id = mine.org_id
  join public.group_members theirs on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id
  join public.profiles p on p.id = theirs.profile_id and p.org_id = theirs.org_id
  where mine.profile_id = auth.uid()
    and mine.org_id = public.app_request_org_id()
    and me.role <> 'pending'
    and p.role <> 'pending'
    and (_group_id is null or mine.group_id = _group_id)
    and (_profile_id is null or theirs.profile_id = _profile_id);
$$;

comment on function public.named_group_members(uuid, uuid) is
  'Who the caller sees by name through a shared group, and in which of the groups they share, the caller included; no rows when the caller or the other person is pending. The one rule behind every release of a hidden person''s name and photo. The arguments only narrow the result. Org resolved from auth.uid() only. Not granted to any client role: other definer functions call it.';

-- ── Hidden people the caller shares a group with ────────────────────────────
create function public.hidden_group_people()
  returns table (
    id uuid,
    first_name text,
    last_name text,
    preferred_name text,
    suffix text,
    avatar_url text,
    has_login boolean,
    group_ids uuid[]
  )
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.has_login,
    array_agg(n.group_id order by n.group_id)
  from public.named_group_members() n
  join public.profiles p on p.id = n.profile_id
  where p.org_id = public.app_request_org_id()
    and p.is_unlisted
  group by p.id;
$$;

comment on function public.hidden_group_people() is
  'The name and photo of each person hidden from the directory who shares a group with the caller, the caller included when hidden, with the groups the two share. Never another group, a household or any other detail. has_login says whether they can be blocked, messaged or invited. Org resolved from auth.uid() only.';

-- ── The names on an event ───────────────────────────────────────────────────
create or replace function public.event_group_people(_event_id uuid)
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
  cross join lateral public.named_group_members(null, e.group_id) n
  join public.profiles p on p.id = n.profile_id and p.org_id = e.org_id
  where e.id = _event_id
    and e.org_id = public.app_request_org_id();
$$;

-- ── The author of a prayer request ──────────────────────────────────────────
-- Apart from prayer_request_visible_author(), which the comments policy reads
-- and which fills the name columns installed apps show.
create function public.prayer_request_hidden_author(_request_id uuid) returns uuid
  language sql stable security definer set search_path = ''
as $$
  select r.author_id
  from public.prayer_requests r
  join public.profiles p on p.id = r.author_id and p.org_id = r.org_id
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and not r.is_anonymous
    and p.is_unlisted
    and public.prayer_request_admits_reader(r.group_id, r.audience, r.author_id, r.prayer_team_id,
      auth.uid())
    and exists (select 1 from public.named_group_members(p.id));
$$;

comment on function public.prayer_request_hidden_author(uuid) is
  'The author of a prayer request posted by name, when they are hidden from the directory and share a group with the caller, who must be able to read the request; null otherwise, and always for an anonymous request. Org resolved from auth.uid() only.';

revoke execute on function public.named_group_members(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.hidden_group_people() from public, anon;
revoke execute on function public.prayer_request_hidden_author(uuid) from public, anon, service_role;
grant execute on function public.hidden_group_people() to authenticated;
grant execute on function public.prayer_request_hidden_author(uuid) to authenticated;

-- Column appended, so existing positions and grants stay.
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
    public.can_moderate_prayer_request(r.id) as can_moderate,
    case when a.author_id is null and not r.is_anonymous
      then public.prayer_request_hidden_author(r.id) end as hidden_author_id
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

comment on column public.prayer_wall.hidden_author_id is
  'Who posted this by name, when the name columns are empty because the author is hidden from the directory. Null unless they share a group with the reader. Their name comes from hidden_group_people().';

-- ── Reporting a hidden person ───────────────────────────────────────────────
create or replace function public.content_report(_kind text, _target_id uuid, _note text default null) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
begin
  if _kind = 'announcement_comment' then
    -- The announcement read policy's own test, run for the caller.
    if not exists (
      select 1 from public.announcement_comments c
      join public.announcements a on a.id = c.announcement_id and a.org_id = c.org_id
      where c.id = _target_id and c.org_id = _org
        and public.is_group_member(a.group_id)
        and (a.is_published or public.has_group_permission(a.group_id, 'announcements'))
        and (not public.viewer_blocked(c.author_id, _me)
          or public.has_group_permission(a.group_id, 'announcements'))
    ) then
      raise exception 'nothing to report' using errcode = 'CR006';
    end if;
  elsif _kind = 'profile' then
    -- Who the caller's directory lists: as prayer_request_visible_author() reads it,
    -- and the hidden people who share a group with them.
    if not exists (
      select 1 from public.profiles p
      where p.id = _target_id and p.org_id = _org
        and p.role in ('member', 'admin')
        and (p.id = _me
          or public.is_admin()
          or (p.family_id is not null and p.family_id = public.current_family_id())
          or (not p.is_unlisted and (public.org_directory_visible() or public.shares_group_with(p.id)))
          or exists (select 1 from public.named_group_members(p.id)))
    ) then
      raise exception 'nothing to report' using errcode = 'CR006';
    end if;
  else
    -- Prayer kinds go through prayer_content_report(): only server code can
    -- tell whether an anonymous request or a hidden-name comment is the caller's.
    raise exception 'report this through the app' using errcode = 'CR005';
  end if;

  return public.content_report_file(_me, _kind, _target_id, _note);
end;
$$;

-- ── Editing a hidden member without an account ──────────────────────────────
create or replace function public.group_member_without_account_update(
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
  _hidden boolean;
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

  select p.is_unlisted into _hidden
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id
    and gm.org_id = _org
    and gm.profile_id = _profile_id
    and p.has_login = false;
  if _hidden is null then
    raise exception 'member edit rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'NA002';
  end if;

  -- The caller can't see a hidden person's address or phone, so what they send
  -- for either is not a choice: it changes nothing and answers nothing.
  if _hidden then
    _mail := null;
    _tel := null;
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
         email = case when _hidden then p.email else _mail end,
         phone_mobile = case when _hidden then p.phone_mobile else _tel end
   where p.id = _profile_id
     and p.org_id = _org
     and p.has_login = false;
end;
$$;

comment on function public.group_member_without_account_update(uuid, uuid, text, text, text, text) is
  'Sets the name, email and mobile phone of a member without an account. A person hidden from the directory keeps the email and phone they have, whatever is sent. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin or hold Manage members in the group and the target must be a has_login = false member of it. Raises NA001 (not allowed), NA002 (not such a member), NA003 (email in use) or NA004 (invalid values).';

-- A form that never showed the email and phone saves through this one, so a
-- setting turned off since the form opened can't make its blanks a choice.
create function public.group_member_without_account_rename(
  _group_id   uuid,
  _profile_id uuid,
  _first_name text,
  _last_name  text
) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _first text := nullif(btrim(_first_name), '');
  _last text := nullif(btrim(_last_name), '');
begin
  if auth.uid() is null then
    raise exception 'member rename rejected: no authenticated principal' using errcode = 'NA001';
  end if;

  select g.org_id into _org
  from public.groups g
  where g.id = _group_id;

  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin() or public.has_group_permission(_group_id, 'members')) then
    raise exception 'member rename rejected: caller may not manage members of group %', _group_id
      using errcode = 'NA001';
  end if;

  if _first is null or _last is null or char_length(_first) > 100 or char_length(_last) > 100 then
    raise exception 'member rename rejected: a first and last name are required' using errcode = 'NA004';
  end if;

  update public.profiles p
     set first_name = _first,
         last_name = _last
    from public.group_members gm
   where gm.group_id = _group_id
     and gm.org_id = _org
     and gm.profile_id = _profile_id
     and p.id = gm.profile_id
     and p.org_id = gm.org_id
     and p.has_login = false;
  if not found then
    raise exception 'member rename rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'NA002';
  end if;
end;
$$;

comment on function public.group_member_without_account_rename(uuid, uuid, text, text) is
  'Sets the name of a member without an account and nothing else, for a form that does not show their email and phone. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin or hold Manage members in the group and the target must be a has_login = false member of it. Raises NA001 (not allowed), NA002 (not such a member) or NA004 (invalid values).';

revoke execute on function public.group_member_without_account_rename(uuid, uuid, text, text) from public, anon;
grant execute on function public.group_member_without_account_rename(uuid, uuid, text, text) to authenticated;
