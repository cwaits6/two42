-- Supper club: three rules the guards did not hold.
--   * An ended rotation keeps its party members, as it keeps its dates and
--     parties (SC003).
--   * Moving a supper that has happened raises SC005, so SC004 only ever
--     describes the new date. A rotation date carries its following suppers
--     through the same guard, so moving a date whose supper has happened
--     raises SC005 too.
--   * A reply locks its rotation and then its supper, so it lands before a
--     move, a rotation end or a publish, or waits for it and is judged on the
--     result.

create or replace function public.supper_party_members_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  _row public.supper_party_members := coalesce(new, old);
  _party_status text;
  _count integer;
begin
  -- Cascades and definer paths run as the owner: leaving the group or deleting
  -- an account still takes a person out of an ended rotation's party.
  if current_user <> 'authenticated' then
    return _row;
  end if;

  if exists (select 1 from public.supper_rotations s where s.id = _row.rotation_id and s.status = 'ended') then
    raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
  end if;

  if not public.has_group_permission(_row.group_id, 'supper_club') and not public.supper_signup_window_open(_row.rotation_id) then
    raise exception 'sign-ups are closed' using errcode = 'SC003';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  select p.status into _party_status
  from public.supper_parties p
  where p.id = new.party_id
  for update;

  if _party_status is distinct from 'signed_up' and _party_status is distinct from 'waitlisted' then
    raise exception 'the party has withdrawn' using errcode = 'SC003';
  end if;

  select count(*) into _count from public.supper_party_members m where m.party_id = new.party_id;
  if _count >= 2 then
    raise exception 'a party is one or two people' using errcode = 'SC002';
  end if;

  if exists (select 1 from public.profiles p where p.id = new.profile_id and p.role = 'pending') then
    raise exception 'the person is not approved yet' using errcode = 'SC002';
  end if;
  return new;
end;
$$;

create or replace function public.suppers_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  _status text;
  _starts date;
  _ends date;
  _zone text;
  -- The clock, not now(): now() is the transaction's start, before any lock wait.
  _now timestamptz := pg_catalog.clock_timestamp();
begin
  if new.table_id is distinct from old.table_id
    or new.rotation_date_id is distinct from old.rotation_date_id
    or new.rotation_id is distinct from old.rotation_id
    or new.group_id is distinct from old.group_id then
    raise exception 'a supper stays at its table and date' using errcode = 'SC002';
  end if;
  new.updated_at := pg_catalog.now();
  -- Depth 1 is a move of this supper itself; the rotation-date carry runs nested.
  if new.starts_at is distinct from old.starts_at and pg_catalog.pg_trigger_depth() = 1 then
    new.follows_rotation_date := false;
  end if;

  if current_user <> 'authenticated' then
    return new;
  end if;

  select s.status, s.starts_on, s.ends_on, o.timezone into _status, _starts, _ends, _zone
  from public.supper_rotations s
  join public.organizations o on o.id = s.org_id
  where s.id = new.rotation_id;

  if _status is distinct from 'published' then
    raise exception 'only a running rotation''s suppers change' using errcode = 'SC003';
  end if;

  if new.starts_at is distinct from old.starts_at then
    if old.starts_at <= _now then
      raise exception 'a supper that has happened keeps its date' using errcode = 'SC005';
    end if;
    if new.starts_at <= _now
      or (new.starts_at at time zone _zone)::date not between _starts and _ends then
      raise exception 'the new date is outside the rotation or has passed' using errcode = 'SC004';
    end if;
  end if;
  return new;
end;
$$;

-- Locks a supper's rotation and then the supper for the rest of the caller's
-- transaction, and says whether the supper is taking replies, read from the
-- locked rows. Rotation first: publishing tables again locks the rotation
-- before it writes suppers, and the other order would deadlock against it.
-- Definer because a row lock is taken under the UPDATE policies, which a
-- guest passes on neither table. It writes nothing, takes no org from its
-- caller, and locks only for someone seated at the supper's table.
create function public.supper_reply_lock(_supper_id uuid) returns boolean
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _org uuid := public.app_request_org_id();
  _rotation uuid;
  _status text;
  _starts timestamptz;
begin
  if _org is null then
    return false;
  end if;

  -- Read unlocked: suppers_guard() keeps a supper in its rotation for every role.
  select d.rotation_id into _rotation
  from public.suppers d
  where d.id = _supper_id
    and d.org_id = _org
    and d.table_id = any (public.supper_my_table_ids());
  if _rotation is null then
    return false;
  end if;

  select s.status into _status
  from public.supper_rotations s
  where s.id = _rotation and s.org_id = _org
  for share;

  select d.starts_at into _starts
  from public.suppers d
  where d.id = _supper_id and d.org_id = _org
  for share;

  -- The clock, not now(): now() is the transaction's start, before any lock wait.
  return coalesce(_status = 'published' and _starts > pg_catalog.clock_timestamp(), false);
end;
$$;

revoke execute on function public.supper_reply_lock(uuid) from public, anon, service_role;
grant execute on function public.supper_reply_lock(uuid) to authenticated;

comment on function public.supper_reply_lock(uuid) is
  'Takes FOR SHARE on a supper''s rotation row and then on the supper row, held to the end of the transaction, and returns whether the rotation is published and the supper has not started, read from the locked rows. Called by supper_replies_guard() so a reply waits for a move, a rotation end or a publish in flight. Tenant anchor: app_request_org_id(), with both rows filtered on it; a caller not seated at the supper''s table locks nothing and gets false. Writes nothing. authenticated only.';

-- A reply is for a person seated at the supper's table, in a party that has
-- not withdrawn, given by them or by the other person in that same party,
-- while the rotation runs and before the supper starts. The policy alone would
-- let someone who shared a party with them in another rotation reply.
create or replace function public.supper_replies_guard() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  _supper uuid := coalesce(new.supper_id, old.supper_id);
  _profile uuid := coalesce(new.profile_id, old.profile_id);
  _taking_replies boolean;
begin
  if tg_op = 'UPDATE' and (new.supper_id is distinct from old.supper_id or new.profile_id is distinct from old.profile_id) then
    raise exception 'a reply stays with its supper and person' using errcode = 'SC002';
  end if;
  if tg_op <> 'DELETE' then
    new.replied_by := auth.uid();
    new.updated_at := pg_catalog.now();
  end if;

  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;

  -- Locked before the seats are read, so a reply that waited on a publish is
  -- checked against the seats it wrote. A reply that waited on a move finds
  -- the old replies cleared and is kept for the new start.
  _taking_replies := public.supper_reply_lock(_supper);

  if not exists (
    select 1
    from public.suppers d
    join public.supper_seats st on st.table_id = d.table_id and st.left_at is null
    join public.supper_parties p on p.id = st.party_id and p.status <> 'withdrawn'
    join public.supper_party_members pm on pm.party_id = st.party_id
    join public.supper_party_members me on me.party_id = st.party_id
    where d.id = _supper
      and pm.profile_id = _profile
      and me.profile_id = auth.uid()
  ) then
    raise exception 'the person is not at this table' using errcode = 'SC001';
  end if;

  if not _taking_replies then
    raise exception 'the supper is not taking replies' using errcode = 'SC003';
  end if;

  return coalesce(new, old);
end;
$$;
