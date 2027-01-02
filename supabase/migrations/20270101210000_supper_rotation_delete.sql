-- Deletes a Supper club rotation at any stage and returns who to tell.
--
-- Everything the rotation holds cascades from its row, and with it goes the
-- record of who was signed up or seated. So the people are read, and the
-- rotation deleted, in one transaction under one lock: nobody can sign up
-- between the two and be deleted without being told.
--
-- The row policy that deletes a draft directly stays: installed builds of the
-- phone app use it, and it goes on refusing every later stage.

create function public.supper_rotation_delete(_rotation_id uuid, _status text) returns jsonb
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _now timestamptz;
  _people jsonb;
  _n integer;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  -- Conflicts with sign-up, publish, a change of stage and another delete.
  -- Not FOR UPDATE: adding a partner locks the party first and then takes a
  -- key share here, and the two would deadlock.
  select * into _rotation from public.supper_rotations r
   where r.id = _rotation_id and r.org_id = _org
   for no key update;
  if _rotation.id is null
    or not public.has_group_permission(_rotation.group_id, 'supper_club')
    or not exists (
      select 1 from public.group_settings gs
      where gs.group_id = _rotation.group_id and gs.org_id = _org and gs.supper_club_enabled
    ) then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;
  if _rotation.status is distinct from _status then
    raise exception 'the rotation moved to another stage' using errcode = 'SC003';
  end if;

  -- A withdrawal or a removal in flight lands first or waits. Members before
  -- parties, the order supper_party_drop_if_empty() takes them in.
  perform 1 from public.supper_party_members m
   where m.rotation_id = _rotation.id and m.org_id = _org
   order by m.party_id, m.profile_id
   for update;
  perform 1 from public.supper_parties p
   where p.rotation_id = _rotation.id and p.org_id = _org
   order by p.id
   for update;

  -- The clock, not now(): now() is the transaction's start, before any lock wait.
  _now := pg_catalog.clock_timestamp();

  with future_dates as (
    -- A date is still to come while any of its suppers is, or, with none, while its own start is.
    select sd.id
    from public.supper_rotation_dates sd
    left join public.suppers s on s.rotation_date_id = sd.id and s.org_id = _org
    where sd.rotation_id = _rotation.id and sd.org_id = _org
    group by sd.id, sd.starts_at
    having coalesce(max(s.starts_at), sd.starts_at) > _now
  ),
  parties as (
    select p.id,
      case
        when _rotation.status = 'open' then 'signed_up'
        when _rotation.status <> 'published' then null
        when exists (
          select 1
          from public.supper_seats st
          join public.suppers s on s.table_id = st.table_id and s.org_id = _org
          where st.party_id = p.id and st.org_id = _org and st.left_at is null and s.starts_at > _now
        ) then 'supper'
        when p.status = 'waitlisted' then 'waiting'
        when not exists (
          select 1 from public.supper_seats st
          where st.party_id = p.id and st.org_id = _org and st.left_at is null
        ) then 'waiting'
        when _rotation.format = 'new_tables' and exists (
          select 1 from future_dates fd
          where not exists (
            select 1
            from public.supper_seats st
            join public.supper_tables t on t.id = st.table_id and t.org_id = _org
            where st.party_id = p.id and st.org_id = _org and st.left_at is null and t.rotation_date_id = fd.id
          )
        ) then 'waiting'
      end as notice
    from public.supper_parties p
    where p.rotation_id = _rotation.id and p.org_id = _org and p.status <> 'withdrawn'
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('profile_id', m.profile_id, 'notice', parties.notice) order by m.profile_id),
    '[]'::jsonb
  ) into _people
  from parties
  join public.supper_party_members m on m.party_id = parties.id and m.org_id = _org
  where parties.notice is not null
    and m.profile_id is distinct from auth.uid();

  delete from public.supper_rotations r where r.id = _rotation.id and r.org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  return jsonb_build_object('group_id', _rotation.group_id, 'title', _rotation.title, 'people', _people);
end;
$$;

revoke execute on function public.supper_rotation_delete(uuid, text) from public, anon, service_role;
grant execute on function public.supper_rotation_delete(uuid, text) to authenticated;

comment on function public.supper_rotation_delete(uuid, text) is
  'Deletes a Supper club rotation at any stage, with everything it holds, and returns {group_id, title, people: [{profile_id, notice}]}: who was signed_up, has a supper still to come, or was waiting for a table, leaving out the caller. _status is the stage the caller confirmed; another stage raises SC003 with nothing deleted. Actor from auth.uid(), who must hold the supper_club permission in the group, with the Supper club on; tenant anchor: app_request_org_id(), with every row filtered on it. Anything the caller may not delete raises SC001. It sends nothing: the route tells the people once the delete is saved.';
