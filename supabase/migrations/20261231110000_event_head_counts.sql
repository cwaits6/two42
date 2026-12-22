-- Head counts on event answers: what a host asks for, how many others a
-- household brings to a date, how many kids need childcare, and the totals
-- everyone who can see the event reads. Additive: rsvp_set() and every rsvps
-- policy stay as they are, and rsvp_set_for() still takes the calls released
-- app versions make.

-- ── What a host asks for ────────────────────────────────────────────────────
alter table public.events
  add column ask_head_counts boolean not null default false,
  add column allow_others boolean not null default false,
  add column others_limit smallint not null default 1
    constraint events_others_limit_check check (others_limit between 1 and 9),
  add column ask_childcare boolean not null default false;

comment on column public.events.ask_head_counts is
  'Show adult and kid totals on each date. Read only from the row answers name: a series'' own row, never a date edited on its own.';
comment on column public.events.allow_others is
  'A Going answer can bring others. Counts only while ask_head_counts is on, and only on the row answers name.';
comment on column public.events.others_limit is
  'Most others one household can bring to a date, adults and kids together. Kept while allow_others is off.';
comment on column public.events.ask_childcare is
  'A Going answer says how many kids need childcare. Counts only while ask_head_counts is on, and only on the row answers name.';

-- ── The counts ──────────────────────────────────────────────────────────────
-- Not on rsvps, because every group member reads every rsvps row of an event
-- they can see. One row per household for each date; a person with no household
-- has their own.
create table public.event_answer_counts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date not null,
  family_id uuid,
  profile_id uuid,
  others_adults smallint not null default 0
    constraint event_answer_counts_others_adults_check check (others_adults between 0 and 9),
  others_kids smallint not null default 0
    constraint event_answer_counts_others_kids_check check (others_kids between 0 and 9),
  childcare_kids smallint not null default 0
    constraint event_answer_counts_childcare_kids_check check (childcare_kids >= 0),
  constraint event_answer_counts_one_holder check ((family_id is null) <> (profile_id is null)),
  constraint event_answer_counts_household_key unique (event_id, occurrence_date, family_id),
  constraint event_answer_counts_person_key unique (event_id, occurrence_date, profile_id),
  constraint event_answer_counts_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_answer_counts_family_fkey
    foreign key (family_id, org_id) references public.family_units (id, org_id) on delete cascade,
  constraint event_answer_counts_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_answer_counts_org_id_idx on public.event_answer_counts (org_id);
create index event_answer_counts_family_id_idx on public.event_answer_counts (family_id, org_id);
create index event_answer_counts_profile_id_idx on public.event_answer_counts (profile_id, org_id);

comment on table public.event_answer_counts is
  'Others coming and childcare for one date of an event, one row per household, or per person with no household. Keyed like rsvps: the series'' own row and the series day. Written only by rsvp_set_for() and the settling triggers; a row lives only while someone it covers is Going.';

alter table public.event_answer_counts enable row level security;
revoke all on table public.event_answer_counts from anon, authenticated;
grant select on table public.event_answer_counts to authenticated;

create policy "org isolation" on public.event_answer_counts
  as restrictive for all to anon, authenticated
  using (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- The events row is read under its own policy, so a set on an event the caller
-- cannot see stays hidden from their own household too.
create policy "Households read their own counts, hosts read all" on public.event_answer_counts
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = event_answer_counts.event_id
        and e.org_id = event_answer_counts.org_id
        and (
          event_answer_counts.family_id = (select public.current_family_id())
          or event_answer_counts.profile_id = (select auth.uid())
          or public.can_manage_event(e.id)
        )
    )
  );

-- ── Who counts ──────────────────────────────────────────────────────────────
-- The one definition of a person who counts on a date. Every cap, clear and
-- total reads it, so a rule about who counts belongs here only.
create function public.event_going_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean)
  language sql stable set search_path = ''
as $$
  select p.id, p.family_id, p.relationship is not distinct from 'child'
  from public.rsvps r
  join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
  where r.event_id = _event_id
    and r.occurrence_date = _occurrence_date
    and r.status = 'yes';
$$;

revoke execute on function public.event_going_people(uuid, date) from public, anon, authenticated;

comment on function public.event_going_people(uuid, date) is
  'Internal: the people who count on one date of an event, with their household and whether they are a child. Read by the counts check, the settling step and event_head_count_totals().';

-- Two people of one household leaving Going at once would each still see the
-- other as Going, so whoever settles or saves a set holds this first.
create function public.event_answer_counts_lock(_event_id uuid, _occurrence_date date, _holder uuid)
  returns void
  language sql volatile set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.event_answer_counts:' || _event_id || ':' || _occurrence_date),
    pg_catalog.hashtext(_holder::text));
$$;

revoke execute on function public.event_answer_counts_lock(uuid, date, uuid) from public, anon, authenticated;

-- ── Every check on a set ────────────────────────────────────────────────────
-- Only a rise is refused. A write that raises nothing always passes, so a kid's
-- Can't go still saves after a host turned a setting off or lowered the limit.
create function public.event_answer_counts_check()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event record;
  _was_adults smallint := 0;
  _was_kids smallint := 0;
  _was_childcare smallint := 0;
  _going int;
  _going_kids int;
  _others_rise boolean;
  _childcare_rise boolean;
begin
  if tg_op = 'UPDATE' then
    _was_adults := old.others_adults;
    _was_kids := old.others_kids;
    _was_childcare := old.childcare_kids;
  end if;
  _others_rise := new.others_adults > _was_adults or new.others_kids > _was_kids;
  _childcare_rise := new.childcare_kids > _was_childcare;

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_going_people(new.event_id, new.occurrence_date) g
  where case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
             else g.family_id = new.family_id end;

  -- A set lowered by a delete in progress may have no event row left to read.
  if tg_op = 'INSERT' or _others_rise or _childcare_rise then
    select e.series_id, e.ask_head_counts, e.allow_others, e.others_limit, e.ask_childcare into _event
    from public.events e
    where e.id = new.event_id and e.org_id = new.org_id;
    if _event.series_id is not null then
      raise exception 'counts name the series, not a date edited on its own' using errcode = '22023';
    end if;
    if (_others_rise or _childcare_rise) and _going = 0 then
      raise exception 'counts need someone who is going' using errcode = '22023';
    end if;
    if _others_rise and not (_event.ask_head_counts and _event.allow_others) then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    if _childcare_rise and not (_event.ask_head_counts and _event.ask_childcare) then
      raise exception 'this event does not ask about childcare' using errcode = '22023';
    end if;
    if new.others_adults + new.others_kids > _event.others_limit
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    if _childcare_rise
       and new.childcare_kids > _going_kids + (case when _event.allow_others then new.others_kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;
  end if;

  new.childcare_kids := least(new.childcare_kids, _going_kids + new.others_kids);
  return new;
end;
$$;

revoke execute on function public.event_answer_counts_check() from public, anon, authenticated;

create trigger event_answer_counts_check
  before insert or update on public.event_answer_counts
  for each row execute function public.event_answer_counts_check();

comment on function public.event_answer_counts_check() is
  'Every check on an event_answer_counts row, on every write path; a later check is added here, not in a second trigger. Raises HC001 for more others than others_limit, HC002 for more childcare than kids coming, 22023 for a count the event does not ask for, a set with nobody Going or a date edited on its own. Lowers childcare_kids to the kids coming when a write that raises nothing leaves it above them. Everything is read for the row''s own event_id and org_id.';

-- ── Clearing and lowering ───────────────────────────────────────────────────
create function public.event_answer_counts_settle(
  _org_id uuid, _event_id uuid, _occurrence_date date, _family_id uuid, _profile_id uuid)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _going int;
  _going_kids int;
begin
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family_id, _profile_id));

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_going_people(_event_id, _occurrence_date) g
  where case when _family_id is null then g.profile_id = _profile_id and g.family_id is null
             else g.family_id = _family_id end;

  if _going = 0 then
    delete from public.event_answer_counts c
    where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end;
  else
    update public.event_answer_counts c
       set childcare_kids = _going_kids + c.others_kids
     where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
       and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end
       and c.childcare_kids > _going_kids + c.others_kids;
  end if;
end;
$$;

revoke execute on function public.event_answer_counts_settle(uuid, uuid, date, uuid, uuid)
  from public, anon, authenticated;

comment on function public.event_answer_counts_settle(uuid, uuid, date, uuid, uuid) is
  'Internal: deletes one household''s or person''s counts for a date when nobody they cover is Going, else lowers childcare_kids to the kids coming. Called only by the triggers on rsvps and profiles, which pass the org and household of their own rows.';

create function public.rsvps_settle_counts()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _family uuid;
begin
  select p.family_id into _family
  from public.profiles p
  where p.id = old.user_id and p.org_id = old.org_id;
  -- Deleted with their profile: profiles_settle_counts() has the household.
  if found then
    perform public.event_answer_counts_settle(old.org_id, old.event_id, old.occurrence_date, _family, old.user_id);
  end if;
  return null;
end;
$$;

revoke execute on function public.rsvps_settle_counts() from public, anon, authenticated;

comment on function public.rsvps_settle_counts() is
  'After an answer leaves Going, by any path, settles the counts of the person''s household. SECURITY DEFINER because it reads the household''s other answers and writes a table no member can. The org is the rsvps row''s own, the household the profiles row''s in that org.';

create trigger rsvps_settle_counts_on_update
  after update on public.rsvps
  for each row when (old.status = 'yes' and old.* is distinct from new.*)
  execute function public.rsvps_settle_counts();

create trigger rsvps_settle_counts_on_delete
  after delete on public.rsvps
  for each row when (old.status = 'yes')
  execute function public.rsvps_settle_counts();

create function public.profiles_settle_counts()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _set record;
begin
  -- Joining a household hands it the person's own sets; one it already has stands.
  if tg_op = 'UPDATE' and old.family_id is null and new.family_id is not null then
    for _set in
      select c.id, c.event_id, c.occurrence_date
      from public.event_answer_counts c
      where c.org_id = new.org_id and c.profile_id = new.id
      order by c.event_id, c.occurrence_date
    loop
      perform public.event_answer_counts_lock(_set.event_id, _set.occurrence_date, new.family_id);
      if exists (
        select 1 from public.event_answer_counts c
        where c.org_id = new.org_id and c.event_id = _set.event_id
          and c.occurrence_date = _set.occurrence_date and c.family_id = new.family_id
      ) then
        delete from public.event_answer_counts c where c.id = _set.id and c.org_id = new.org_id;
      else
        update public.event_answer_counts c
           set family_id = new.family_id, profile_id = null
         where c.id = _set.id and c.org_id = new.org_id;
      end if;
    end loop;
  end if;

  for _set in
    select c.event_id, c.occurrence_date, c.family_id, c.profile_id
    from public.event_answer_counts c
    where c.org_id = old.org_id
      and (c.family_id = old.family_id or c.profile_id = old.id)
    order by c.event_id, c.occurrence_date
  loop
    perform public.event_answer_counts_settle(
      old.org_id, _set.event_id, _set.occurrence_date, _set.family_id, _set.profile_id);
  end loop;
  return null;
end;
$$;

revoke execute on function public.profiles_settle_counts() from public, anon, authenticated;

comment on function public.profiles_settle_counts() is
  'After a person is deleted, joins or leaves a household, or becomes or stops being a child: hands their own counts to the household they joined, and settles those they were behind. SECURITY DEFINER because it writes a table no member can. The org and both households are the profiles row''s own.';

create trigger profiles_settle_counts_on_update
  after update of family_id, relationship on public.profiles
  for each row when (old.family_id is distinct from new.family_id or old.relationship is distinct from new.relationship)
  execute function public.profiles_settle_counts();

create trigger profiles_settle_counts_on_delete
  after delete on public.profiles
  for each row execute function public.profiles_settle_counts();

-- ── Saving an answer with its counts ────────────────────────────────────────
-- Dropped and made again, not overloaded: the API cannot choose between two
-- functions a call with the old names would fit.
drop function public.rsvp_set_for(uuid, date, uuid[], text);

create function public.rsvp_set_for(
  _event_id uuid,
  _occurrence_date date,
  _profile_ids uuid[],
  _status text default null,
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null
) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _group uuid;
  _series uuid;
  _family uuid;
  _counted boolean := num_nonnulls(_others_adults, _others_kids, _childcare_kids) > 0;
  _asks_others boolean;
  _asks_childcare boolean;
begin
  if _me is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;
  if _counted and _status is distinct from 'yes' then
    raise exception 'only a Going answer has counts' using errcode = '22023';
  end if;

  select e.group_id, e.series_id, e.ask_head_counts and e.allow_others, e.ask_head_counts and e.ask_childcare
    into _group, _series, _asks_others, _asks_childcare
  from public.events e
  where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id);
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  -- Waits out a member_without_account_link_confirm() of anyone named, which
  -- would otherwise delete a reply saved after it copied theirs. Members without
  -- an account are locked first, the order that function locks in.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids)
  order by p.has_login, p.id
  for key share;

  -- After the lock, so a member linked while it waited is no longer offered.
  if (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_group)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;

  if _status is null then
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
    return;
  end if;

  -- distinct: one insert cannot update the same row twice.
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select distinct _org, _event_id, person, _status, _occurrence_date
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;

  if not _counted then
    return;
  end if;

  _family := public.current_family_id();
  -- After the replies, the order the settling triggers take the two in.
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family, _me));

  -- Only here is a number known to have been sent: the trigger cannot tell a
  -- lowered one from one it should lower itself, and would store fewer unasked.
  if _asks_childcare and _childcare_kids > (
    select count(*) from public.event_going_people(_event_id, _occurrence_date) g
    where g.is_child and case when _family is null then g.profile_id = _me else g.family_id = _family end
  ) + (case when _asks_others then coalesce(_others_kids, (
    select c.others_kids from public.event_answer_counts c
    where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family is null then c.profile_id = _me else c.family_id = _family end
  ), 0) else 0 end) then
    raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
  end if;

  -- Not insert … on conflict: its insert check would read a lower or unchanged
  -- value as a rise from zero, and refuse it.
  update public.event_answer_counts c
     set others_adults = coalesce(_others_adults, c.others_adults),
         others_kids = coalesce(_others_kids, c.others_kids),
         childcare_kids = coalesce(_childcare_kids, c.childcare_kids)
   where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
     and case when _family is null then c.profile_id = _me else c.family_id = _family end;
  if not found then
    insert into public.event_answer_counts
      (org_id, event_id, occurrence_date, family_id, profile_id, others_adults, others_kids, childcare_kids)
    values
      (_org, _event_id, _occurrence_date, _family, case when _family is null then _me end,
       coalesce(_others_adults, 0), coalesce(_others_kids, 0), coalesce(_childcare_kids, 0));
  end if;
end;
$$;

revoke execute on function public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint)
  from public, anon;
grant execute on function public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint)
  to authenticated;

comment on function public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint) is
  'Sets or clears (no _status) the reply of each named person to one date of an event, and on a Going reply the others coming and childcare of the caller''s own household, or of the caller when they have none; a count left out keeps its value. All of it is saved or none. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for no people, no date, counts on another answer or a date edited on its own, HC002 for a sent childcare number above the kids coming, and what event_answer_counts_check() raises. The only path that writes another person''s rsvps row or any counts.';

-- ── The totals ──────────────────────────────────────────────────────────────
create function public.event_head_count_totals(_event_id uuid, _occurrence_date date)
  returns table (adults int, kids int, others int, childcare_kids int)
  language sql stable security definer set search_path = ''
as $$
  with event as (
    select e.org_id, e.allow_others,
           e.ask_childcare and public.can_manage_event(e.id) as shows_childcare
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.is_group_member(e.group_id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.profile_id, g.family_id, g.is_child
    from event, public.event_going_people(_event_id, _occurrence_date) g
  ),
  sets as (
    select case when event.allow_others then c.others_adults else 0 end as others_adults,
           case when event.allow_others then c.others_kids else 0 end as others_kids,
           c.childcare_kids,
           behind.kids as going_kids
    from event
    join public.event_answer_counts c
      on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    cross join lateral (
      select count(*) as people, count(*) filter (where g.is_child) as kids
      from going g
      where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                 else g.family_id = c.family_id end
    ) behind
    where behind.people > 0
  )
  select
    ((select count(*) from going g where not g.is_child)
      + (select coalesce(sum(s.others_adults), 0) from sets s))::int,
    ((select count(*) from going g where g.is_child)
      + (select coalesce(sum(s.others_kids), 0) from sets s))::int,
    (select coalesce(sum(s.others_adults + s.others_kids), 0) from sets s)::int,
    case when event.shows_childcare then
      (select coalesce(sum(least(s.childcare_kids, s.going_kids + s.others_kids)), 0) from sets s)::int
    end
  from event;
$$;

revoke execute on function public.event_head_count_totals(uuid, date) from public, anon;
grant execute on function public.event_head_count_totals(uuid, date) to authenticated;

comment on function public.event_head_count_totals(uuid, date) is
  'Adults, kids and others coming to one date of an event, for anyone who can see it, and the kids who need childcare for someone who can manage it, else null. SECURITY DEFINER because row security hides each household''s counts from the group; it returns the sums only. Tenant anchor: the events row, whose org must equal app_request_org_id() and whose group the caller must be an active member of. No row when either fails, when the event does not ask for head counts, or for a date edited on its own.';
