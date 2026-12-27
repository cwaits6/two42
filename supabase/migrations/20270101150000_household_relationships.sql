-- The team page's "Also add {name}?" names a spouse, so it needs to know which
-- households have exactly two people stored as Primary or Spouse, and the
-- people who were stored as Primary by mistake need their real relationship.
--
-- Additive: two new functions nothing installed calls, and one correction of
-- profiles.relationship.

-- The team is read first and once: can_change_team_members() is volatile, and
-- joined in the main query it could run for every person.
create function public.team_couple_households(_team_id uuid)
  returns table (family_id uuid)
  language sql stable security definer set search_path = ''
as $$
  with team as materialized (
    select t.org_id, t.group_id
    from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_request_org_id()
      and public.can_change_team_members(t.id, false)
  ),
  viewer as materialized (
    select public.is_admin() as is_admin, public.current_family_id() as family_id
  ),
  -- Households of a couple's person in the team's group whose profile the caller can read.
  readable as (
    select distinct p.org_id, p.family_id
    from team
    cross join viewer
    join public.group_members gm on gm.group_id = team.group_id and gm.org_id = team.org_id
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where p.family_id is not null
      and p.relationship in ('primary', 'spouse')
      and p.role in ('member', 'admin')
      and (not p.is_unlisted or viewer.is_admin or p.family_id = viewer.family_id)
  )
  select r.family_id
  from readable r
  join public.profiles c on c.family_id = r.family_id and c.org_id = r.org_id
  where c.relationship in ('primary', 'spouse')
  group by r.family_id
  having count(*) = 2;
$$;

revoke execute on function public.team_couple_households(uuid) from public, anon;
grant execute on function public.team_couple_households(uuid) to authenticated;

comment on function public.team_couple_households(uuid) is
  'The households in the team''s group with exactly two people stored as Primary or Spouse, whatever their role, hide setting, groups or account. Only household ids the caller can already read: no name, no person and no count, and a household with more than two looks the same as one the caller can''t read. Answers only a caller who may add people to the team (can_change_team_members()). Org resolved from auth.uid() through the team''s row.';

-- A function rather than inline SQL so pgTAP can run it against fixtures. Runs
-- across every org because a migration has no org to be in; execute is revoked
-- from every role the API can reach.
create function public.correct_household_primaries()
  returns integer
  language plpgsql
  set search_path = ''
as $$
declare
  _expected integer;
  _changed integer;
  _with_primary uuid[];
begin
  select coalesce(array_agg(distinct p.family_id), '{}') into _with_primary
  from public.profiles p
  where p.relationship = 'primary' and p.family_id is not null;

  with entered as (
    select p.id, p.org_id, p.family_id, min(fm.relationship) as relationship
    from public.profiles p
    join public.family_members fm
      on fm.claimed_profile_id = p.id
     and fm.org_id = p.org_id
     and fm.family_id = p.family_id
    where p.relationship = 'primary'
    group by p.id, p.org_id, p.family_id
    -- An Other may be a default a church admin's invite or import wrote. Only
    -- setup_key, which profile setup writes, shows that a person chose it.
    having count(distinct fm.relationship) = 1
       and min(fm.relationship) <> 'primary'
       and (min(fm.relationship) <> 'other' or bool_or(fm.setup_key is not null))
  ),
  correctable as (
    select e.*
    from entered e
    where exists (
      select 1 from public.profiles other
      where other.family_id = e.family_id
        and other.org_id = e.org_id
        and other.relationship = 'primary'
        and not exists (select 1 from entered x where x.id = other.id)
    )
  ),
  changed as (
    update public.profiles p
       set relationship = c.relationship
      from correctable c
     where p.id = c.id
       and p.org_id = c.org_id
       and p.relationship = 'primary'
    returning p.id
  )
  select (select count(*) from correctable), (select count(*) from changed)
    into _expected, _changed;

  if _changed <> _expected then
    raise exception 'household relationships: % people to correct, % corrected', _expected, _changed;
  end if;
  if exists (
    select 1 from unnest(_with_primary) h (family_id)
    where not exists (
      select 1 from public.profiles p
      where p.family_id = h.family_id and p.relationship = 'primary')
  ) then
    raise exception 'household relationships: a household lost its last Primary';
  end if;
  return _changed;
end;
$$;

revoke execute on function public.correct_household_primaries()
  from public, anon, authenticated, service_role;

comment on function public.correct_household_primaries() is
  'Gives a person stored as Primary the relationship someone entered on their own listing in the same household, unless that would leave the household without a Primary. Returns how many people it changed. Run once by its migration. Running it again would undo a relationship a household has set back to Primary by hand.';

do $$
begin
  raise notice 'household relationships: % people corrected', public.correct_household_primaries();
end $$;
