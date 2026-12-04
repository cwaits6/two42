-- A person whose household changes is copied in full at the next refresh,
-- whichever way it changed.
--
-- The anniversary is the household's and is copied only through a person who
-- is in a household when their copy runs, so someone already copied would
-- otherwise never bring in the anniversary of the household they moved to.
-- Confirming a household and the routes that put someone with no household
-- into one asked for that full copy themselves. A church admin changing a
-- person's household, a person choosing or adding one in profile setup, and a
-- household being deleted write profiles.family_id as the signed-in person or
-- through a foreign key, where nothing could ask. The trigger asks for every
-- one of them, in the same transaction as the change.
--
-- Nothing about the anniversary needs undoing: its source belongs to the
-- household, so the mover brings none, records_anniversary_unlinked() drops
-- the source of a household whose last linked spouse left, and the new
-- household's own source decides whether the copy may write its date.
--
-- SECURITY DEFINER because the signed-in person cannot write
-- records_person_state. The org is the changed profile row's own, and only
-- that person's row is written.
create function public.records_household_changed()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  update public.records_person_state set copied_at = null
   where org_id = new.org_id and profile_id = new.id and copied_at is not null;
  return null;
end;
$$;

revoke execute on function public.records_household_changed() from public, anon, authenticated;

create trigger records_household_changed
  after update of family_id on public.profiles
  for each row
  when (old.family_id is distinct from new.family_id)
  execute function public.records_household_changed();

-- records_apply_copy() as before, and 'stale' when the person's household is no
-- longer the one the copy was read in (_expected -> 'family'). The refresh then
-- retries them, and the retry plans for the household they are in now.
create or replace function public.records_apply_copy(
  _org_id uuid,
  _profile_id uuid,
  _expected jsonb,
  _profile jsonb,
  _household jsonb,
  _grade jsonb,
  _values jsonb,
  _filled text[]
) returns text
  language plpgsql
  security invoker
  set search_path = ''
as $$
declare
  _person public.profiles%rowtype;
  _family public.family_units%rowtype;
  _member public.family_members%rowtype;
  _key text;
  _reads jsonb := _expected -> 'anniversaries';
  _anniversary jsonb := (
    select v from jsonb_array_elements(coalesce(_values, '[]'::jsonb)) as v
     where v ->> 'field' = 'anniversary'
  );
  _own text;
begin
  select * into _person from public.profiles
   where id = _profile_id and org_id = _org_id
     for update;
  if not found then
    return 'gone';
  end if;
  if not exists (
    select 1 from public.records_person_links
     where org_id = _org_id and profile_id = _profile_id
       and external_person_id = _expected ->> 'person'
  ) then
    return 'unlinked';
  end if;
  -- A copy read before the person changed household would set copied_at over
  -- the reset the move asked for, so the next refresh would skip them.
  if _expected ? 'family' and _person.family_id::text is distinct from (_expected ->> 'family') then
    return 'stale';
  end if;

  for _key in select jsonb_object_keys(coalesce(_expected -> 'profile', '{}'::jsonb)) loop
    if public.records_pick(to_jsonb(_person), array[_key]) <> public.records_pick(_expected -> 'profile', array[_key]) then
      return 'stale';
    end if;
  end loop;

  if _person.family_id is not null then
    select * into _family from public.family_units
     where id = _person.family_id and org_id = _org_id
       for update;
  end if;
  if jsonb_typeof(_expected -> 'household') = 'object' then
    if _family.id is null then
      return 'stale';
    end if;
    for _key in select jsonb_object_keys(_expected -> 'household') loop
      if public.records_pick(to_jsonb(_family), array[_key]) <> public.records_pick(_expected -> 'household', array[_key]) then
        return 'stale';
      end if;
    end loop;
  elsif _family.id is not null then
    return 'stale';
  end if;

  select * into _member from public.family_members
   where claimed_profile_id = _profile_id and org_id = _org_id
   order by id
   limit 1
     for update;
  if jsonb_typeof(_expected -> 'grade') = 'object' then
    if _member.id is null
       or public.records_pick(to_jsonb(_member), public.records_field_columns('grade'))
          <> public.records_pick(_expected -> 'grade', public.records_field_columns('grade')) then
      return 'stale';
    end if;
  elsif _member.id is not null then
    return 'stale';
  end if;

  -- A member's change or clear moves a field's state even when its value ends
  -- where the plan read it, and the plan was worked out for the state it read.
  for _key in select jsonb_object_keys(coalesce(_expected -> 'states', '{}'::jsonb)) loop
    if (case when _key = 'anniversary' then
          (select h.state from public.records_household_anniversary h
            where h.org_id = _org_id and h.family_id = _family.id)
        else
          (select v.state from public.records_field_values v
            where v.org_id = _org_id and v.profile_id = _profile_id and v.field = _key)
        end) is distinct from (_expected -> 'states' ->> _key) then
      return 'stale';
    end if;
  end loop;

  if _family.id is null or _person.relationship not in ('primary', 'spouse') then
    _household := '{}'::jsonb;
    _anniversary := null;
    _filled := array_remove(_filled, 'anniversary');
  elsif _household <> '{}'::jsonb or _anniversary is not null then
    if jsonb_typeof(_reads) is distinct from 'object' then
      return 'stale';
    end if;
    -- A spouse who joined or left the household since the reads changes whose records count.
    if exists (
      select 1 from public.records_person_links l
        join public.profiles p on p.id = l.profile_id and p.org_id = l.org_id
       where l.org_id = _org_id and p.family_id = _family.id and p.relationship in ('primary', 'spouse')
         and not (_reads ? l.profile_id::text)
    ) or exists (
      select 1 from jsonb_object_keys(_reads) as k
       where not exists (
         select 1 from public.records_person_links l
           join public.profiles p on p.id = l.profile_id and p.org_id = l.org_id
          where l.org_id = _org_id and p.family_id = _family.id and p.relationship in ('primary', 'spouse')
            and l.profile_id::text = k
       )
    ) then
      return 'stale';
    end if;
  end if;
  select h.state into _own from public.records_household_anniversary h
   where h.org_id = _org_id and h.family_id = _family.id;
  if _own is not null and _own <> 'records' then
    _household := '{}'::jsonb;
    _filled := array_remove(_filled, 'anniversary');
  end if;

  if _profile <> '{}'::jsonb then
    update public.profiles set
      first_name = case when _profile ? 'first_name' then _profile ->> 'first_name' else first_name end,
      last_name = case when _profile ? 'last_name' then _profile ->> 'last_name' else last_name end,
      preferred_name = case when _profile ? 'preferred_name' then _profile ->> 'preferred_name' else preferred_name end,
      title = case when _profile ? 'title' then _profile ->> 'title' else title end,
      suffix = case when _profile ? 'suffix' then _profile ->> 'suffix' else suffix end,
      gender = case when _profile ? 'gender' then _profile ->> 'gender' else gender end,
      phone_mobile = case when _profile ? 'phone_mobile' then _profile ->> 'phone_mobile' else phone_mobile end,
      phone_work = case when _profile ? 'phone_work' then _profile ->> 'phone_work' else phone_work end,
      birth_month = case when _profile ? 'birth_month' then (_profile ->> 'birth_month')::smallint else birth_month end,
      birth_day = case when _profile ? 'birth_day' then (_profile ->> 'birth_day')::smallint else birth_day end,
      birth_year = case when _profile ? 'birth_year' then (_profile ->> 'birth_year')::smallint else birth_year end,
      avatar_url = case when _profile ? 'avatar_url' then _profile ->> 'avatar_url' else avatar_url end
    where id = _profile_id and org_id = _org_id;
  end if;

  if _household <> '{}'::jsonb then
    update public.family_units set
      anniversary_month = (_household ->> 'anniversary_month')::smallint,
      anniversary_day = (_household ->> 'anniversary_day')::smallint,
      anniversary_year = (_household ->> 'anniversary_year')::smallint
    where id = _family.id and org_id = _org_id;
  end if;

  if _grade <> '{}'::jsonb and _member.id is not null then
    update public.family_members set graduation_year = (_grade ->> 'graduation_year')::smallint
     where id = _member.id and org_id = _org_id;
  end if;

  if _anniversary is not null then
    insert into public.records_household_anniversary (org_id, family_id, connection_id, state, church_value, updated_at)
    select _org_id, _family.id, l.connection_id, _anniversary ->> 'state', _anniversary -> 'church_value', now()
      from public.records_person_links l
     where l.org_id = _org_id and l.profile_id = _profile_id
    on conflict (org_id, family_id) do update
      set state = case when public.records_household_anniversary.state = 'records' then excluded.state
                       else public.records_household_anniversary.state end,
          church_value = excluded.church_value,
          updated_at = excluded.updated_at
      where (public.records_household_anniversary.state, public.records_household_anniversary.church_value)
            is distinct from (excluded.state, excluded.church_value);
  end if;

  insert into public.records_field_values (org_id, profile_id, field, state, church_value, updated_at)
  select _org_id, _profile_id, v.field, v.state, v.church_value, now()
    from jsonb_to_recordset(coalesce(_values, '[]'::jsonb)) as v(field text, state text, church_value jsonb)
   where v.field <> 'anniversary'
  on conflict (org_id, profile_id, field) do update
    set state = excluded.state, church_value = excluded.church_value, updated_at = excluded.updated_at
    where (public.records_field_values.state, public.records_field_values.church_value)
          is distinct from (excluded.state, excluded.church_value);

  insert into public.records_person_state (org_id, profile_id, copied_at, notice_filled_at)
  values (_org_id, _profile_id, now(), case when cardinality(_filled) > 0 then now() end)
  on conflict (org_id, profile_id) do update
    set copied_at = excluded.copied_at,
        notice_filled_at = case
          when cardinality(_filled) > 0 and public.records_person_state.notice_seen_at is null
            then coalesce(public.records_person_state.notice_filled_at, excluded.notice_filled_at)
          else public.records_person_state.notice_filled_at
        end;

  return 'applied';
end;
$$;

revoke execute on function public.records_apply_copy(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, text[])
  from public, anon, authenticated;
grant execute on function public.records_apply_copy(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, text[])
  to service_role;
