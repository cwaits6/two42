-- Publish takes the draft the leader confirmed and refuses when the stored
-- draft differs, so a save by someone else between confirming and publishing
-- is never published or emailed. A table whose every supper has happened may
-- list no parties, so a table everyone withdrew from after its supper stays.
--
-- _draft defaults to null, which publishes the stored draft as before: the
-- web app and installed iPhone builds that send no draft keep working.

drop function public.supper_tables_publish(uuid);

CREATE FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb" DEFAULT NULL) RETURNS TABLE("profile_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _body jsonb;
  _entry jsonb;
  _ord bigint;
  _table uuid;
  _party_ids uuid[];
  _host_dates uuid[];
  _kept uuid[] := '{}';
  _before jsonb;
  _after jsonb;
  _n integer;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  select * into _rotation from public.supper_rotations s where s.id = _rotation_id for update;
  if _rotation.id is null or _rotation.org_id is distinct from _org or not public.has_group_permission(_rotation.group_id, 'supper_club') then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;
  if _rotation.status not in ('open', 'published') then
    raise exception 'the rotation is not ready for tables' using errcode = 'SC003';
  end if;

  -- A withdrawal updates its party row, so it either lands before the checks
  -- below or waits for publish and then closes the seats it wrote.
  perform 1 from public.supper_parties p
   where p.rotation_id = _rotation.id and p.org_id = _org
   order by p.id
   for share;

  -- A date deleted after the checks below would leave the rotation published
  -- without its suppers and the draft gone, so a delete waits for publish.
  perform 1 from public.supper_rotation_dates sd
   where sd.rotation_id = _rotation.id and sd.org_id = _org
   order by sd.id
   for share;

  select d.body into _body from public.supper_drafts d
   where d.rotation_id = _rotation.id and d.org_id = _org
   for update;
  -- Compared under the draft row's lock, so a save either lands first and
  -- fails this check or waits for publish. Only the stored body is written.
  if _draft is not null and _body is distinct from _draft then
    raise exception 'the tables changed since they were confirmed' using errcode = 'SC006';
  end if;
  if _body is null or jsonb_typeof(_body -> 'tables') is distinct from 'array' then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;
  if jsonb_array_length(_body -> 'tables') = 0 then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;

  -- Postgres may evaluate OR arms in any order, so the lists are known to be
  -- arrays before any array-only function reads them.
  if exists (
    select 1 from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
  ) then
    raise exception 'a table has a malformed party or host list' using errcode = 'SC002';
  end if;

  -- Every table lists parties of this rotation that have not withdrawn. Ids
  -- are checked before anything below casts them.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
      or coalesce(t ->> 'tableId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or coalesce(t ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or exists (
        select 1 from jsonb_array_elements(t -> 'partyIds') pid
        where jsonb_typeof(pid) is distinct from 'string'
          or (pid #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      or exists (
        select 1 from jsonb_array_elements(t -> 'hosts') h
        where coalesce(h ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
          or coalesce(h ->> 'partyId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;
  -- A table may list nobody only when every supper it sits on has happened:
  -- everyone there withdrew afterwards, and the table keeps that history.
  if exists (
    select 1 from jsonb_array_elements(_body -> 'tables') t
    where jsonb_array_length(t -> 'partyIds') = 0
      and (
        nullif(t ->> 'tableId', '') is null
        or exists (
          select 1 from public.supper_rotation_dates sd
          where sd.rotation_id = _rotation.id and sd.org_id = _org
            and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
            and not exists (
              select 1 from public.suppers d
              where d.table_id = nullif(t ->> 'tableId', '')::uuid and d.rotation_date_id = sd.id
                and d.org_id = _org and d.starts_at <= pg_catalog.now()
            )
        )
      )
  ) then
    raise exception 'a table needs people' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements_text(t -> 'partyIds') pid
    where not exists (
      select 1 from public.supper_parties p
      where p.id = pid::uuid and p.rotation_id = _rotation.id and p.org_id = _org
        and p.status in ('signed_up', 'waitlisted')
    )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;

  -- A table already published keeps its date.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
      and not exists (
        select 1 from public.supper_tables dt
        where dt.id = (t ->> 'tableId')::uuid and dt.rotation_id = _rotation.id and dt.org_id = _org
          and dt.rotation_date_id is not distinct from nullif(t ->> 'rotationDateId', '')::uuid
      )
  ) then
    raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
    group by (t ->> 'tableId')::uuid
    having count(*) > 1
  ) then
    raise exception 'a table is listed twice' using errcode = 'SC002';
  end if;

  if _rotation.format = 'new_tables' then
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where not exists (
        select 1 from public.supper_rotation_dates sd
        where sd.id = nullif(t ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
      )
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by nullif(t ->> 'rotationDateId', '')::uuid, pid::uuid
      having count(*) > 1
    ) or exists (
      select 1 from public.supper_rotation_dates sd
      where sd.rotation_id = _rotation.id and sd.org_id = _org
        and not exists (
          select 1 from jsonb_array_elements(_body -> 'tables') t
          where nullif(t ->> 'rotationDateId', '')::uuid = sd.id
        )
    ) then
      raise exception 'every date has tables, and each date''s tables seat each party once' using errcode = 'SC002';
    end if;
  else
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where nullif(t ->> 'rotationDateId', '') is not null
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by pid::uuid
      having count(*) > 1
    ) then
      raise exception 'each party sits at one table for the whole rotation' using errcode = 'SC002';
    end if;
  end if;

  if not exists (select 1 from public.supper_rotation_dates sd where sd.rotation_id = _rotation.id and sd.org_id = _org) then
    raise exception 'the rotation has no dates' using errcode = 'SC002';
  end if;

  -- Each table has exactly one host for each of its dates: every rotation date
  -- for a table kept for the whole rotation, its own date otherwise. The host is a party
  -- at the table that offered to host. A supper already held keeps the host
  -- it had, who may since have withdrawn, so the draft's entry for it is
  -- neither required nor checked.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    join public.supper_rotation_dates sd
      on sd.rotation_id = _rotation.id and sd.org_id = _org
     and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
    where (
      select count(*) from jsonb_array_elements(t -> 'hosts') h
      where nullif(h ->> 'rotationDateId', '')::uuid = sd.id and nullif(h ->> 'partyId', '') is not null
    ) <> 1
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid and d.rotation_date_id = sd.id
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
  ) or exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements(t -> 'hosts') h
    where nullif(h ->> 'partyId', '') is not null
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid
          and d.rotation_date_id = nullif(h ->> 'rotationDateId', '')::uuid
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
      and (
        not ((t -> 'partyIds') ? (h ->> 'partyId'))
        or not exists (
          select 1 from public.supper_parties p
          where p.id = (h ->> 'partyId')::uuid and p.rotation_id = _rotation.id and p.org_id = _org and p.can_host
        )
        or not exists (
          select 1 from public.supper_rotation_dates sd
          where sd.id = nullif(h ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
            and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
        )
      )
  ) then
    raise exception 'each supper needs one host from its table' using errcode = 'SC002';
  end if;

  -- A supper that has happened keeps its table: dropping the table would
  -- delete the supper and its replies. Its host is left as it was below.
  if exists (
    select 1 from public.suppers d
    where d.rotation_id = _rotation.id and d.org_id = _org and d.starts_at <= pg_catalog.now()
      and not exists (
        select 1 from jsonb_array_elements(_body -> 'tables') t
        where nullif(t ->> 'tableId', '')::uuid = d.table_id
      )
  ) then
    raise exception 'a supper that has happened keeps its table' using errcode = 'SC005';
  end if;

  _before := public.supper_seat_signatures(_rotation.id, _org);

  update public.supper_rotations
     set status = 'published', published_at = coalesce(published_at, pg_catalog.now())
   where id = _rotation.id and org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'the rotation could not be published' using errcode = 'SC003';
  end if;

  for _entry, _ord in
    select t, o from jsonb_array_elements(_body -> 'tables') with ordinality as x(t, o)
  loop
    _table := nullif(_entry ->> 'tableId', '')::uuid;
    if _table is null then
      insert into public.supper_tables (org_id, rotation_id, group_id, rotation_date_id, position)
      values (_org, _rotation.id, _rotation.group_id, nullif(_entry ->> 'rotationDateId', '')::uuid, _ord)
      returning id into _table;
    else
      update public.supper_tables set position = _ord
       where id = _table and rotation_id = _rotation.id and org_id = _org;
      get diagnostics _n = row_count;
      if _n <> 1 then
        raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
      end if;
    end if;
    _kept := _kept || _table;

    _party_ids := array(select x::uuid from jsonb_array_elements_text(_entry -> 'partyIds') as x);
    -- At a table with a supper held, a party leaves rather than losing the
    -- seat, which would take that supper's host and bring list with it. What
    -- it was to bring to suppers still to come goes.
    with gone as (
      update public.supper_seats st
         set left_at = pg_catalog.now()
       where st.table_id = _table and st.org_id = _org and st.left_at is null
         and not (st.party_id = any (_party_ids))
         and exists (
           select 1 from public.suppers d
           where d.table_id = _table and d.org_id = _org and d.starts_at <= pg_catalog.now()
         )
      returning st.party_id
    )
    delete from public.supper_contributions c
    using public.suppers d, gone
    where c.supper_id = d.id and c.party_id = gone.party_id and c.org_id = _org
      and d.org_id = _org and d.table_id = _table and d.starts_at > pg_catalog.now();
    delete from public.supper_seats st
     where st.table_id = _table and st.org_id = _org and st.left_at is null
       and not (st.party_id = any (_party_ids));
    insert into public.supper_seats as ds (org_id, table_id, party_id, rotation_id, group_id)
    select _org, _table, x, _rotation.id, _rotation.group_id from unnest(_party_ids) as x
    on conflict (table_id, party_id) do update
      set left_at = null, seated_at = pg_catalog.now()
      where ds.left_at is not null;

    _host_dates := array(
      select (h ->> 'rotationDateId')::uuid from jsonb_array_elements(_entry -> 'hosts') h
      where nullif(h ->> 'partyId', '') is not null
    );
    insert into public.suppers as dn (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
    select _org, _rotation.id, _rotation.group_id, _table, sd.id, sd.starts_at, (h ->> 'partyId')::uuid
    from jsonb_array_elements(_entry -> 'hosts') h
    join public.supper_rotation_dates sd
      on sd.id = (h ->> 'rotationDateId')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
    where nullif(h ->> 'partyId', '') is not null
    on conflict (table_id, rotation_date_id) do update
      set host_party_id = excluded.host_party_id, host_unavailable = false
      where dn.host_party_id is distinct from excluded.host_party_id
        and dn.starts_at > pg_catalog.now();
    delete from public.suppers d
     where d.table_id = _table and d.org_id = _org
       and d.starts_at > pg_catalog.now()
       and not (d.rotation_date_id = any (_host_dates));
  end loop;

  delete from public.supper_tables dt
   where dt.rotation_id = _rotation.id and dt.org_id = _org
     and not (dt.id = any (_kept));

  -- Someone no longer at a supper's table has no reply to it. A supper that
  -- has happened keeps its replies, as it does on withdrawal.
  delete from public.supper_replies r
  using public.suppers d
  where r.supper_id = d.id
    and r.org_id = _org
    and d.org_id = _org
    and d.rotation_id = _rotation.id
    and d.starts_at > pg_catalog.now()
    and not exists (
      select 1
      from public.supper_seats st
      join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org
      where st.table_id = d.table_id and st.org_id = _org and st.left_at is null
        and pm.profile_id = r.profile_id
    );

  update public.supper_parties p
     set status = 'signed_up'
   where p.rotation_id = _rotation.id and p.org_id = _org and p.status = 'waitlisted'
     and exists (
       select 1 from public.supper_seats st
       where st.party_id = p.id and st.org_id = _org and st.left_at is null
     );

  delete from public.supper_drafts d where d.rotation_id = _rotation.id and d.org_id = _org;

  _after := public.supper_seat_signatures(_rotation.id, _org);

  return query
  select k.key::uuid
  from (
    select jsonb_object_keys(_before) as key
    union
    select jsonb_object_keys(_after)
  ) k
  where (_before ->> k.key) is distinct from (_after ->> k.key);
end;
$_$;

revoke execute on function public.supper_tables_publish(uuid, jsonb) from public, anon;
grant execute on function public.supper_tables_publish(uuid, jsonb) to authenticated;

comment on function public.supper_tables_publish(uuid, jsonb) is
  'Publishes the rotation''s stored draft (supper_drafts) as its tables, seats and suppers in one transaction, and returns the people whose tables or hosts changed. _draft, when given, is the draft the caller confirmed: it is compared with the stored draft under its row lock and never written, and a difference raises SC006 with nothing published. Actor from auth.uid(), who must hold the supper_club permission in the group; tenant anchor: the rotation row''s org, pinned against app_request_org_id(). A table may list no parties only when every supper it sits on has happened. Raises SC001, SC002, SC003, SC005 when the draft drops the table of a supper that has happened, or SC006; a held supper keeps its host whatever the draft says.';
