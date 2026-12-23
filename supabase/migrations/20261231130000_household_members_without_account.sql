-- A church admin can put a member without an account in a household. Additive:
-- profiles.family_id and relationship already take the write under the church
-- admin's policy.

-- ── Hiding a household ──────────────────────────────────────────────────────
-- Someone without an account can't leave the directory, so they don't keep a
-- household in it. Where nobody has an account, everyone in it counts.
-- family_directory_people() states the same rule for its one household; the two
-- change together.
create or replace function public.unlisted_household_ids()
  returns uuid[]
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select coalesce(array_agg(h.family_id), '{}')
  from (select p.family_id
          from public.profiles p
         where p.org_id = public.app_current_org_id()
           and p.family_id is not null
           and p.role = any (array['member'::text, 'admin'::text])
         group by p.family_id
        having coalesce(bool_and(p.is_unlisted) filter (where p.has_login), bool_and(p.is_unlisted))) h;
$$;

comment on function public.unlisted_household_ids() is
  'The caller''s church''s households where every member or church admin with an account is unlisted. A member without an account counts only where nobody in the household has one; pending accounts never count. Org from app_current_org_id(). Read by the family_units policy and families_directory_full; family_directory_people() states the same rule for one household.';

create or replace function public.family_directory_people(_family_id uuid)
  returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', fm.id,
    -- The card shows a preferred name, so a child's other first name would be a
    -- stored detail beyond what's shown.
    -- A tie to a member without an account leaves a child one without an account.
    'first_name', case
      when public.is_child_without_account(fm.relationship, (
        select c.id from public.profiles c
         where c.id = fm.claimed_profile_id and c.org_id = fm.org_id and c.has_login))
        then coalesce(nullif(btrim(fm.preferred_name), ''), fm.first_name)
      else fm.first_name
    end,
    'last_name', fm.last_name,
    'preferred_name', fm.preferred_name,
    'avatar_url', fm.avatar_url,
    'relationship', fm.relationship,
    'is_class_member', fm.is_class_member,
    'birth_month', fm.birth_month,
    'birth_day', fm.birth_day,
    'claimed_profile_id', fm.claimed_profile_id,
    'graduation_year', fm.graduation_year
  ) order by fm.relationship)
  -- A gate in WHERE that names no column of fm runs before the scan, so a
  -- household listing nobody would pay for it. Here it runs at the first row.
  -- families_directory_full calls this once per household, so the hidden test
  -- reads this household's profiles, not the church-wide unlisted_household_ids().
  filter (where (select public.household_visible(
    _family_id,
    (select public.is_admin()),
    (select public.is_member()),
    (select public.current_family_id()),
    (select public.org_directory_visible()),
    coalesce((select array[_family_id]
                from public.profiles p
               where p.family_id = _family_id
                 and p.org_id = (select public.app_current_org_id())
                 and p.role = any (array['member'::text, 'admin'::text])
              having coalesce(bool_and(p.is_unlisted) filter (where p.has_login), bool_and(p.is_unlisted))), '{}'::uuid[])))), '[]'::jsonb)
  from public.family_members fm
  where fm.family_id = _family_id
    and fm.org_id = (select public.app_current_org_id());
$$;

-- ── The same person ─────────────────────────────────────────────────────────
-- _household_id is the household the church admin was asked about.
-- SECURITY INVOKER, so the church admin's own policies bound both writes. One
-- function, because the household and the tie save together or not at all.
create function public.place_member_as_listing(
  _member_id uuid, _listing_id uuid, _household_id uuid, _relationship text)
  returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _org uuid := public.app_request_org_id();
  _family uuid;
begin
  if public.is_admin() is not true then
    raise exception 'only a church admin can put a member in a household' using errcode = '42501';
  end if;
  if _relationship is null or _relationship = 'primary' then
    raise exception 'a member needs a relationship other than primary' using errcode = '22023';
  end if;

  -- The member before the listing, the order
  -- member_without_account_link_confirm() takes them in.
  perform 1 from public.profiles p
  where p.id = _member_id and p.org_id = _org and p.has_login = false
  for update;
  if not found then
    raise exception 'no such member without an account' using errcode = 'HP004';
  end if;

  select fm.family_id into _family
  from public.family_members fm
  where fm.id = _listing_id and fm.org_id = _org and fm.claimed_profile_id is null
  for update;
  if not found then
    raise exception 'no such listing, or it is already someone''s' using errcode = 'HP004';
  end if;
  if _family is distinct from _household_id then
    raise exception 'the listing has moved to another household' using errcode = 'HP004';
  end if;

  update public.profiles p
     set family_id = _family, relationship = _relationship
   where p.id = _member_id and p.org_id = _org;
  if not found then
    raise exception 'the member did not save' using errcode = 'HP004';
  end if;

  update public.family_members fm
     set claimed_profile_id = _member_id
   where fm.id = _listing_id and fm.org_id = _org;
  if not found then
    raise exception 'the listing did not save' using errcode = 'HP004';
  end if;
end;
$$;

revoke execute on function public.place_member_as_listing(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.place_member_as_listing(uuid, uuid, uuid, text) to authenticated;

comment on function public.place_member_as_listing(uuid, uuid, uuid, text) is
  'A church admin says a member without an account is the person a household lists: the member joins the listing''s household with the relationship given, and the listing is tied to them, in one transaction. SECURITY INVOKER, org from app_request_org_id(). Raises 42501 for anyone but a church admin, 22023 for no relationship or primary, HP004 for a member with an account, a listing that is already tied or no longer in _household_id, or either in another church.';

-- ── Linking a member without an account ─────────────────────────────────────
-- A RETURNS TABLE function changes its row type only through drop and create,
-- which drops its grants and comment too; both are restored below.
drop function public.member_without_account_link_preview(text);

create function public.member_without_account_link_preview(_token_hash text)
  returns table (member_name text, group_name text, requester_name text, household_id uuid, household_name text)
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
         from public.profiles p where p.id = _row.created_by and p.org_id = _row.org_id),
      f.id,
      f.family_name
    from (values (1)) as one_row
    left join public.family_units f
      on f.org_id = _row.org_id
     and f.id = (select m.family_id from public.profiles m where m.id = _row.member_id and m.org_id = _row.org_id)
     and exists (select 1 from public.profiles a
                  where a.id = _row.account_id and a.org_id = _row.org_id and a.family_id is null);
end;
$$;

revoke execute on function public.member_without_account_link_preview(text) from public, anon;
grant execute on function public.member_without_account_link_preview(text) to authenticated;

comment on function public.member_without_account_link_preview(text) is
  'The member, the group and who asked, for the account holder deciding on a link request, and the member''s household when the account has none and would join it. Same anchor and the same ML001 answer as member_without_account_link_confirm(); returns nothing to anyone else.';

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
--   the household,            moved only to an account that has none, and only
--   the relationship          when it is the household the account was shown.
--   family_members            a listing tied to the member is tied to the account.
--   group_member_permissions  not moved: a permission is given to a person who
--                             can sign in, by a leader, on purpose.
--   reminder send logs, church records links, the photo go
--                             with the member; the account keeps its own.
--
-- Dropped and made again, not overloaded: the API cannot choose between two
-- functions a call with one argument would fit. The default moves no household.
drop function public.member_without_account_link_confirm(text);

create function public.member_without_account_link_confirm(_token_hash text, _household_id uuid default null)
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

  -- _household_id is the household the account holder was shown. It is only
  -- compared with the member's own, so it can never choose one.
  update public.profiles p
     set family_id = m.family_id,
         relationship = m.relationship
    from public.profiles m
   where p.id = _account and p.org_id = _org and p.family_id is null
     and m.id = _member and m.org_id = _org and m.family_id = _household_id;

  -- Before the delete, whose foreign key would clear the tie and list the
  -- person a second time.
  update public.family_members fm
     set claimed_profile_id = _account
   where fm.org_id = _org and fm.claimed_profile_id = _member;

  select coalesce(array_agg(o.name), '{}') into _keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name like _org || '/profiles/' || _member || '/%';

  -- The profile, what is left on it, and this request go by cascade.
  delete from auth.users u where u.id = _member;

  return query select _row.group_id, _keys;
end;
$$;

revoke execute on function public.member_without_account_link_confirm(text, uuid) from public, anon;
grant execute on function public.member_without_account_link_confirm(text, uuid) to authenticated;

comment on function public.member_without_account_link_confirm(text, uuid) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies and class teaching move to the account, keeping one row where both hold the same one, and the member without an account is deleted. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';

-- ── Adding your own household ───────────────────────────────────────────────
-- Someone taken out of a household keeps the relationship they had in it. As
-- the only person in a household they add, a child could never change it.
create or replace function public.create_own_household(_family_name text)
  returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  _uid uuid := auth.uid();
  _org uuid;
  _role text;
  _current_family uuid;
  _name text := btrim(_family_name);
  _family_id uuid;
begin
  if _uid is null then
    raise exception 'create_own_household: no signed-in principal'
      using errcode = '42501';
  end if;

  -- FOR UPDATE: two concurrent calls from one person serialise here, and the
  -- second sees the household the first set.
  select p.org_id, p.role, p.family_id
    into _org, _role, _current_family
    from public.profiles p
   where p.id = _uid
     for update;

  if _org is null or _role is null or _role not in ('member', 'admin') then
    raise exception 'create_own_household: caller is not a member'
      using errcode = '42501';
  end if;

  if _current_family is not null then
    raise exception 'create_own_household: caller already belongs to a household'
      using errcode = 'HH001';
  end if;

  if _name is null or _name = '' then
    raise exception 'create_own_household: household name is blank'
      using errcode = '22023';
  end if;

  insert into public.family_units (org_id, family_name)
  values (_org, _name)
  returning id into _family_id;

  update public.profiles
     set family_id = _family_id,
         relationship = 'primary'
   where id = _uid
     and org_id = _org;

  return _family_id;
end;
$$;

comment on function public.create_own_household(text) is
  'Creates a household for the signed-in member and puts their profile in it as its primary, returning its id. Tenant anchor: org from auth.uid()''s own profile. Refuses anyone who is not a member or church admin, and anyone already in a household.';
