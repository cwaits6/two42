-- A church admin's invite can now name any relationship, Child included, for a
-- person who will sign up for themselves. The household can relabel that person
-- later. The listing the invite wrote is an adult's either way, so it carries that
-- fact itself: the invite row doesn't outlast the clean-up, and a directory reader
-- can't see it.
alter table public.family_members
  add column listed_as_adult boolean not null default false;

comment on column public.family_members.listed_as_adult is
  'Written by a church admin''s invite: the person is an adult whatever their relationship says, so a Child listing here is not a child without an account. Client roles can''t set it.';

-- A Primary or Spouse can write this table directly. Setting the flag would let
-- them invite any child and store the child's birth year.
create or replace function public.family_members_keep_listed_as_adult() returns trigger
    language plpgsql
    set search_path = ''
    as $$
begin
  if current_user in ('anon', 'authenticated')
     and new.listed_as_adult is distinct from (tg_op = 'UPDATE' and old.listed_as_adult) then
    raise exception 'listed_as_adult cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function public.family_members_keep_listed_as_adult() is
  'Keeps client roles from marking a listing as an adult''s, or unmarking it. Only a church admin''s invite, on the service role, marks one.';

revoke all on function public.family_members_keep_listed_as_adult() from public, anon, authenticated;

create trigger family_members_keep_listed_as_adult
  before insert or update on public.family_members
  for each row execute function public.family_members_keep_listed_as_adult();

-- No default on the third argument: it would make a two-argument call ambiguous.
create or replace function public.is_child_without_account(
  _relationship text, _claimed_profile_id uuid, _listed_as_adult boolean) returns boolean
    language sql immutable parallel safe
    as $$
  select _relationship is not distinct from 'child' and _claimed_profile_id is null
     and _listed_as_adult is not true;
$$;

comment on function public.is_child_without_account(text, uuid, boolean) is
  'A person listed as a child with no account of their own. A child with an account is an adult child, and so is one a church admin''s invite listed.';

revoke all on function public.is_child_without_account(text, uuid, boolean) from public, anon;
grant execute on function public.is_child_without_account(text, uuid, boolean) to authenticated, service_role;

comment on function public.is_child_without_account(text, uuid) is
  'Deprecated: use is_child_without_account(text, uuid, boolean). This one can''t tell an adult a church admin invited from a child.';

create or replace function public.family_invites_refuse_child() returns trigger
    language plpgsql security definer
    set search_path = ''
    as $$
declare
  _family_id uuid;
  _relationship text;
  _claimed_profile_id uuid;
  _listed_as_adult boolean;
begin
  -- FOR SHARE: of an invite and a relabel the later one waits, so one always sees the other.
  -- Unfiltered, because a filter on relationship would leave an adult unlocked.
  select fm.family_id, fm.relationship, fm.claimed_profile_id, fm.listed_as_adult
    into _family_id, _relationship, _claimed_profile_id, _listed_as_adult
    from public.family_members fm
   where fm.id = new.family_member_id
     and fm.org_id = new.org_id
     for share of fm;

  -- The policies and FK check only the invite's family_id, and a claim links its accepter to this person.
  -- Checked first, so the refusal says nothing about someone in another household.
  if _family_id <> new.family_id then
    raise exception 'family_invites: the person named is not in this household'
      using errcode = 'HP003';
  end if;

  if public.is_child_without_account(_relationship, _claimed_profile_id, _listed_as_adult) then
    raise exception 'family_invites: a child without an account cannot be invited'
      using errcode = 'HP002';
  end if;
  return new;
end;
$$;

create or replace function public.family_members_clear_child_year() returns trigger
    language plpgsql
    set search_path = ''
    as $$
begin
  if public.is_child_without_account(new.relationship, new.claimed_profile_id, new.listed_as_adult) then
    new.birth_year := null;
  end if;
  return new;
end;
$$;

create or replace function public.family_members_retire_child_invites() returns trigger
    language plpgsql security definer
    set search_path = ''
    as $$
begin
  if public.is_child_without_account(new.relationship, new.claimed_profile_id, new.listed_as_adult)
     and not public.is_child_without_account(old.relationship, old.claimed_profile_id, old.listed_as_adult) then
    delete from public.access_requests ar
     using public.family_invites fi
     where fi.family_member_id = new.id
       and fi.org_id = new.org_id
       and fi.accepted_at is null
       and ar.invite_token = fi.token
       and ar.org_id = fi.org_id
       and ar.status = any (array['pending', 'approved']);

    delete from public.family_invites fi
     where fi.family_member_id = new.id
       and fi.org_id = new.org_id;
  end if;
  return null;
end;
$$;

create or replace function public.family_members_retire_child_details() returns jsonb
    language plpgsql
    set search_path = ''
    as $$
declare
  _counts jsonb := '{}';
  _n bigint;
begin
  update public.family_members
     set birth_year = null
   where public.is_child_without_account(relationship, claimed_profile_id, listed_as_adult)
     and birth_year is not null;
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_birth_year', _n);

  delete from public.access_requests ar
   using public.family_invites fi, public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and public.is_child_without_account(fm.relationship, fm.claimed_profile_id, fm.listed_as_adult)
     and fi.accepted_at is null
     and ar.invite_token = fi.token
     and ar.org_id = fi.org_id
     and ar.status = any (array['pending', 'approved']);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_invite_requests', _n);

  -- An accepted invite goes too: the email is the stored detail.
  delete from public.family_invites fi
   using public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and public.is_child_without_account(fm.relationship, fm.claimed_profile_id, fm.listed_as_adult);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_invites', _n);

  delete from public.access_requests ar
   using public.family_invites fi, public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and fm.family_id <> fi.family_id
     and fi.accepted_at is null
     and ar.invite_token = fi.token
     and ar.org_id = fi.org_id
     and ar.status = any (array['pending', 'approved']);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('cross_household_invite_requests', _n);

  delete from public.family_invites fi
   using public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and fm.family_id <> fi.family_id
     and fi.accepted_at is null;
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('cross_household_invites', _n);

  -- Counted and left in place: undoing a claim isn't safe to do blind.
  select count(*) into _n
    from public.family_invites fi
    join public.family_members fm
      on fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
   where fm.family_id <> fi.family_id
     and fi.accepted_at is not null;
  _counts := _counts || jsonb_build_object('cross_household_invites_accepted', _n);

  return _counts;
end;
$$;

create or replace function public.family_directory_people(_family_id uuid) returns jsonb
    language sql stable security definer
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
         where c.id = fm.claimed_profile_id and c.org_id = fm.org_id and c.has_login), fm.listed_as_adult)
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
    'graduation_year', fm.graduation_year,
    'listed_as_adult', fm.listed_as_adult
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

create or replace function public.records_add_suggested_child(_suggestion_id uuid) returns uuid
    language plpgsql security definer
    set search_path = ''
    as $$
declare
  _me public.profiles%rowtype;
  _s public.records_child_suggestions%rowtype;
  _id uuid;
begin
  select * into _me from public.profiles
   where id = auth.uid() and org_id = public.app_current_org_id()
     for update;
  if not found or _me.role not in ('member', 'admin') or _me.relationship not in ('primary', 'spouse')
     or _me.family_id is null then
    raise exception 'records_add_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;
  -- Locked so a concurrent add by the other adult sees this one's claim before
  -- looking for a same-named child to settle by.
  perform 1 from public.family_units where id = _me.family_id and org_id = _me.org_id for update;
  select * into _s from public.records_child_suggestions
   where id = _suggestion_id and org_id = _me.org_id and family_id = _me.family_id and state = 'open'
     for update;
  if not found or not exists (
    select 1 from public.records_org_settings where org_id = _me.org_id and suggest_children
  ) then
    raise exception 'records_add_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;

  -- A child in the household already under the same name, entered since the
  -- refresh, is this child: the suggestion is settled by them, not a second
  -- entry. An adult sharing a child's name, as a parent and junior do, isn't.
  -- An entry another suggestion was added as is that other child.
  -- The name key folds case, Latin accents, spaces and punctuation.
  select m.id into _id from public.family_members m
   where m.org_id = _me.org_id and m.family_id = _me.family_id and m.relationship = 'child'
     and not m.listed_as_adult
     and lower(regexp_replace(regexp_replace(normalize(coalesce(m.first_name, ''), NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
       = lower(regexp_replace(regexp_replace(normalize(_s.first_name, NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
     and lower(regexp_replace(regexp_replace(normalize(coalesce(m.last_name, ''), NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
       = lower(regexp_replace(regexp_replace(normalize(_s.last_name, NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
     and not exists (
       select 1 from public.records_child_suggestions o
        where o.org_id = _me.org_id and o.family_member_id = m.id and o.id <> _s.id
     )
   order by m.id
   limit 1;
  if _id is null then
    insert into public.family_members
      (org_id, family_id, first_name, last_name, relationship, birth_month, birth_day, graduation_year, is_class_member)
    values
      (_me.org_id, _me.family_id, _s.first_name, _s.last_name, 'child', _s.birth_month, _s.birth_day,
       _s.graduation_year, false)
    returning id into _id;
  end if;

  update public.records_child_suggestions
     set state = 'added', family_member_id = _id, decided_by = _me.id, decided_at = now(),
         first_name = null, last_name = null, birth_month = null, birth_day = null, graduation_year = null,
         updated_at = now()
   where id = _s.id and org_id = _me.org_id;
  return _id;
end;
$$;

-- Marks the listings earlier church admin invites wrote. Such an invite and its
-- approved request were written together by one person, with a 14-day setup link.
-- A household's own invite gets its request from the invitee, and approving that
-- gives a 7-day link.
create or replace function public.mark_invited_listings_as_adult() returns integer
    language plpgsql
    set search_path = ''
    as $$
declare
  _marked integer;
begin
  update public.family_members fm
     set listed_as_adult = true
   where fm.claimed_profile_id is null
     and not fm.listed_as_adult
     and exists (
       select 1
         from public.family_invites fi
         join public.access_requests ar
           on ar.invite_token = fi.token
          and ar.org_id = fi.org_id
        where fi.family_member_id = fm.id
          and fi.org_id = fm.org_id
          and ar.status = 'approved'
          and ar.reviewed_by is not distinct from fi.created_by
          and ar.created_at between fi.created_at and fi.created_at + interval '1 minute'
          and ar.reviewed_at between ar.created_at - interval '1 minute' and ar.created_at + interval '1 minute'
          and ar.token_expires_at = ar.reviewed_at + interval '336 hours'
     );
  get diagnostics _marked = row_count;
  return _marked;
end;
$$;

comment on function public.mark_invited_listings_as_adult() is
  'Marks the unclaimed listings that church admin invites wrote before listed_as_adult existed. Returns how many it marked. Run once by its migration.';

revoke all on function public.mark_invited_listings_as_adult() from public, anon, authenticated, service_role;

select public.mark_invited_listings_as_adult();
