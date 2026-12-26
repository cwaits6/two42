-- Two dates about a person. Member since: when they started coming to one
-- group, set by them or by that group's leaders, often years before the church
-- used two42. Joined two42: when their account was made, set by the database
-- alone. Both sit in tables no client role reads or writes; the functions at
-- the end apply who sees and who sets each.
--
-- Additive, and it begins retiring profiles.created_at: the column stays and
-- every row holds null, so an installed app version that names it still reads
-- a profile and learns no date from it.

-- ── Member since ────────────────────────────────────────────────────────────
create table public.group_member_since (
  group_member_id uuid primary key,
  group_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  since_year smallint,
  since_month smallint,
  since_day smallint,
  origin text not null
    constraint group_member_since_origin_check check (origin in ('filled', 'set', 'cleared')),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  constraint group_member_since_member_fkey
    foreign key (group_member_id, group_id, org_id)
    references public.group_members (id, group_id, org_id) on update cascade on delete cascade,
  constraint group_member_since_changed_by_fkey
    foreign key (changed_by, org_id) references public.profiles (id, org_id) on delete set null (changed_by),
  constraint group_member_since_month_year_check
    check ((since_year is null) = (since_month is null)),
  constraint group_member_since_year_check check (since_year between 1900 and 2100),
  constraint group_member_since_month_check check (since_month between 1 and 12),
  constraint group_member_since_day_check check (
    case
      when since_day is null then true
      when since_year between 1900 and 2100 and since_month between 1 and 12 then
        since_day between 1 and
          extract(day from (make_date(since_year, since_month, 1) + interval '1 month' - interval '1 day'))
      else false
    end),
  constraint group_member_since_cleared_check check ((origin = 'cleared') = (since_year is null))
);

create index group_member_since_org_id_idx on public.group_member_since (org_id);
create index group_member_since_group_idx on public.group_member_since (group_id, org_id);
create index group_member_since_changed_by_idx on public.group_member_since (changed_by, org_id);

comment on table public.group_member_since is
  'When a person started coming to one group. One row for each membership whose date was ever filled in, set or cleared, and none for a membership nobody touched. Gone with the membership, so leaving the group deletes it, and started over when a membership row is moved to another group or person. No client role reads or writes it: group_member_dates() and own_member_since() read it, member_since_save() writes it.';
comment on column public.group_member_since.since_day is
  'Optional. A date with no day is a month and a year.';
comment on column public.group_member_since.origin is
  'filled: the database wrote the day the person joined the group, and nobody has changed it. set: a person chose the date. cleared: a person took the date away, and the three date columns are null.';
comment on column public.group_member_since.changed_by is
  'Who set or cleared the date last. Null for a filled row, and once that person is deleted.';

alter table public.group_member_since enable row level security;
revoke all on public.group_member_since from anon, authenticated;

create policy "org isolation" on public.group_member_since
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Joined two42 ────────────────────────────────────────────────────────────
create table public.account_dates (
  profile_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_created_at timestamptz not null,
  account_created_at timestamptz,
  constraint account_dates_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index account_dates_org_id_idx on public.account_dates (org_id);

comment on table public.account_dates is
  'When each person''s record and account were made. Written only by the two triggers on profiles, so nobody can edit either date. No client role reads or writes it: group_member_dates() gives a group''s leaders the month and year of account_created_at, and the person''s own data file holds profile_created_at.';
comment on column public.account_dates.profile_created_at is
  'When the profiles row was made. For a member a leader added without an account, that is the day they were added.';
comment on column public.account_dates.account_created_at is
  'When the person got an account: with the profile for someone who signed up, later for a member without an account who set one up. Null while the person has no account, and for an account whose day is not known.';

alter table public.account_dates enable row level security;
revoke all on public.account_dates from anon, authenticated;

create policy "org isolation" on public.account_dates
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- A member without an account who set one up from an invite got it on the day
-- that invite was used. Used invites are kept, so that day is known.
insert into public.account_dates (profile_id, org_id, profile_created_at, account_created_at)
select p.id, p.org_id, p.created_at,
  case
    when not p.has_login then null
    else coalesce(
      (select min(r.used_at) from public.member_account_requests r
        where r.member_id = p.id and r.org_id = p.org_id and r.kind = 'invite' and r.used_at is not null),
      p.created_at)
  end
from public.profiles p;

create function public.profiles_start_account_dates() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.account_dates (profile_id, org_id, profile_created_at, account_created_at)
  values (new.id, new.org_id, pg_catalog.now(), case when new.has_login then pg_catalog.now() end)
  on conflict (profile_id) do nothing;
  return null;
end;
$$;

create trigger profiles_start_account_dates
  after insert on public.profiles
  for each row execute function public.profiles_start_account_dates();

create function public.profiles_account_made() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  update public.account_dates a
     set account_created_at = pg_catalog.now()
   where a.profile_id = new.id and a.org_id = new.org_id;
  return null;
end;
$$;

create trigger profiles_account_made
  after update of has_login on public.profiles
  for each row when (new.has_login and not old.has_login)
  execute function public.profiles_account_made();

-- ── profiles.created_at holds no date ───────────────────────────────────────
-- Everyone who can see a person can read this column, and column grants cannot
-- differ by reader. Revoking it would fail every installed app's profile read,
-- which names it. updated_at is left alone: emptying the column is not an edit
-- of the person.
alter table public.profiles disable trigger profiles_touch_updated_at;
alter table public.profiles
  alter column created_at drop default,
  alter column created_at drop not null;
update public.profiles set created_at = null;
alter table public.profiles enable trigger profiles_touch_updated_at;
alter table public.profiles
  add constraint profiles_created_at_empty_check check (created_at is null);

comment on column public.profiles.created_at is
  'Deprecated: holds no date. Use account_dates through group_member_dates(). Remove once no supported app version reads it.';

-- ── Filling in the join date ────────────────────────────────────────────────
-- On the insert itself, so every way into a group is covered, an installed app
-- version's included. The church's calendar day, as everywhere a day is shown.
-- A membership row moved to another group or person has left the one and
-- joined the other, so its date starts over.
create function public.group_members_fill_member_since() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _today date;
begin
  if tg_op = 'UPDATE' then
    delete from public.group_member_since s
    where s.group_member_id = new.id and s.org_id in (old.org_id, new.org_id);
  end if;
  if pg_catalog.current_setting('app.member_since_copy', true) = 'on' then
    return null;
  end if;
  select (pg_catalog.now() at time zone o.timezone)::date into _today
  from public.organizations o where o.id = new.org_id;
  insert into public.group_member_since (group_member_id, group_id, org_id, since_year, since_month, since_day, origin)
  values (new.id, new.group_id, new.org_id,
          extract(year from _today), extract(month from _today), extract(day from _today), 'filled')
  on conflict (group_member_id) do nothing;
  return null;
end;
$$;

create trigger group_members_fill_member_since
  after insert on public.group_members
  for each row execute function public.group_members_fill_member_since();

create trigger group_members_refill_member_since
  after update of group_id, profile_id, org_id on public.group_members
  for each row
  when (old.group_id is distinct from new.group_id
        or old.profile_id is distinct from new.profile_id
        or old.org_id is distinct from new.org_id)
  execute function public.group_members_fill_member_since();

-- ── Reading a group's dates ─────────────────────────────────────────────────
create function public.group_member_dates(_group_id uuid)
  returns table (
    profile_id uuid,
    since_year integer,
    since_month integer,
    since_day integer,
    since_origin text,
    changed_by uuid,
    joined_year integer,
    joined_month integer)
  language sql stable security definer set search_path = ''
as $$
  select gm.profile_id,
    s.since_year::integer, s.since_month::integer, s.since_day::integer,
    case when v.leads then s.origin end,
    case when v.leads then s.changed_by end,
    case when v.leads then extract(year from a.account_created_at at time zone o.timezone)::integer end,
    case when v.leads then extract(month from a.account_created_at at time zone o.timezone)::integer end
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  join public.organizations o on o.id = gm.org_id
  cross join (select public.is_group_leader(_group_id) as leads) v
  left join public.group_member_since s on s.group_member_id = gm.id and s.org_id = gm.org_id
  left join public.account_dates a on a.profile_id = p.id and a.org_id = p.org_id
  where gm.group_id = _group_id
    and gm.org_id = public.app_request_org_id()
    and public.is_group_member(_group_id)
    and p.role <> 'pending'
    and not p.is_unlisted;
$$;

create function public.own_member_since()
  returns table (group_id uuid, since_year integer, since_month integer, since_day integer)
  language sql stable security definer set search_path = ''
as $$
  select gm.group_id, s.since_year::integer, s.since_month::integer, s.since_day::integer
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  left join public.group_member_since s on s.group_member_id = gm.id and s.org_id = gm.org_id
  where gm.profile_id = auth.uid()
    and gm.org_id = public.app_request_org_id()
    and p.role <> 'pending';
$$;

-- ── Setting, changing and clearing ──────────────────────────────────────────
-- The date arguments default to null, so a client clears a date by leaving
-- them out.
create function public.member_since_save(
  _group_id uuid, _profile_id uuid,
  _year integer default null, _month integer default null, _day integer default null)
  returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := public.app_request_org_id();
  _me uuid := auth.uid();
  _member uuid;
  _hidden boolean;
  _today date;
  _row public.group_member_since;
begin
  if _me is null or _org is null then
    raise exception 'member since rejected: not allowed' using errcode = '42501';
  end if;

  select gm.id, p.is_unlisted into _member, _hidden
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id and gm.profile_id = _profile_id and gm.org_id = _org
  for update of gm;
  if not found
     or not ((_profile_id = _me and public.is_group_member(_group_id))
             or (public.is_group_leader(_group_id) and (_profile_id = _me or not _hidden))) then
    raise exception 'member since rejected: not allowed' using errcode = '42501';
  end if;

  if _year is null and _month is null then
    if _day is not null then
      raise exception 'member since rejected: a month and a year are needed' using errcode = 'MS002';
    end if;
  else
    if _year is null or _month is null
       or _month not between 1 and 12 or _year not between 1900 and 2100 then
      raise exception 'member since rejected: a month and a year are needed' using errcode = 'MS002';
    end if;
    if _day is not null and _day not between 1 and
         extract(day from (pg_catalog.make_date(_year, _month, 1) + interval '1 month' - interval '1 day')) then
      raise exception 'member since rejected: the day is not in that month' using errcode = 'MS003';
    end if;
    select (pg_catalog.now() at time zone o.timezone)::date into _today
    from public.organizations o where o.id = _org;
    if pg_catalog.make_date(_year, _month, coalesce(_day, 1)) > _today then
      raise exception 'member since rejected: the date is in the future' using errcode = 'MS004';
    end if;
  end if;

  select s.* into _row
  from public.group_member_since s
  where s.group_member_id = _member and s.org_id = _org;

  -- Saving what is already there is not an edit: the row keeps who set it, or
  -- that the database filled it in.
  if _year is null then
    if _row.group_member_id is null or _row.origin = 'cleared' then
      return;
    end if;
  elsif _row.since_year = _year and _row.since_month = _month
        and _row.since_day is not distinct from _day then
    return;
  end if;

  insert into public.group_member_since as s
    (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by, changed_at)
  values (_member, _group_id, _org, _year, _month, _day,
          case when _year is null then 'cleared' else 'set' end, _me, pg_catalog.now())
  on conflict (group_member_id) do update
    set since_year = excluded.since_year,
        since_month = excluded.since_month,
        since_day = excluded.since_day,
        origin = excluded.origin,
        changed_by = excluded.changed_by,
        changed_at = excluded.changed_at
  where s.org_id = excluded.org_id;
end;
$$;

revoke execute on function public.profiles_start_account_dates() from public, anon, authenticated;
revoke execute on function public.profiles_account_made() from public, anon, authenticated;
revoke execute on function public.group_members_fill_member_since() from public, anon, authenticated;
revoke execute on function public.group_member_dates(uuid) from public, anon;
revoke execute on function public.own_member_since() from public, anon;
revoke execute on function public.member_since_save(uuid, uuid, integer, integer, integer) from public, anon;
grant execute on function public.group_member_dates(uuid) to authenticated;
grant execute on function public.own_member_since() to authenticated;
grant execute on function public.member_since_save(uuid, uuid, integer, integer, integer) to authenticated;

comment on function public.profiles_start_account_dates() is
  'Trigger: writes the account_dates row of a new profile, in the profile''s own org_id, with an account day only when the person can sign in. SECURITY DEFINER because no client role writes that table.';
comment on function public.profiles_account_made() is
  'Trigger: when a member without an account gets one, has_login turning true, that moment becomes their account day. Scoped to the profile''s own org_id. SECURITY DEFINER because no client role writes account_dates.';
comment on function public.group_members_fill_member_since() is
  'Trigger: fills a new membership''s Member since with the church''s calendar day, in the membership''s own org_id, and starts it over when a membership row is moved to another group or person. Skipped while app.member_since_copy is on, which member_without_account_link_confirm() sets so a linked account takes the member''s date and not a new one. SECURITY DEFINER because no client role writes group_member_since.';
comment on function public.group_member_dates(uuid) is
  'Member since for each person in one group, to that group''s members only: no rows for a caller who is pending or not in the group, a church admin included, and no row for a person who is pending or hidden from the directory. To the group''s leaders it adds how the date came about, who set or cleared it last, and the month and year the person got an account, in the church''s time zone and nothing finer. Caller from auth.uid(); org from app_request_org_id().';
comment on function public.own_member_since() is
  'The caller''s own Member since in each of their groups, hidden from the directory or not. No rows for a pending caller. Caller from auth.uid(); org from app_request_org_id().';
comment on function public.member_since_save(uuid, uuid, integer, integer, integer) is
  'Sets, changes or clears (a null year and month) one person''s Member since in one group. Allowed for the person themself while they are a member of the group and not pending, and for a leader of the group, on anyone in it who is not hidden from the directory. Nobody else: no church admin, permission or household arm. Saving what is already there writes nothing. Caller from auth.uid(); org from app_request_org_id(), and the membership must be in it. Raises 42501 (not allowed), MS002 (a month or a year is missing or out of range), MS003 (the day is not in the month) or MS004 (after the church''s today).';

-- ── Linking an account ──────────────────────────────────────────────────────
-- As before, and the account takes the member's Member since in each group it
-- was not already in.
create or replace function public.member_without_account_link_confirm(_token_hash text, _household_id uuid default null)
  returns table (request_group_id uuid, photo_keys text[])
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
  _moved_events uuid[];
  _moved_dates date[];
  _moved_series uuid[];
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

  -- A copied membership is not a new join: it takes the member's date, or none.
  perform pg_catalog.set_config('app.member_since_copy', 'on', true);
  with added as (
    insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
    select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
    from public.group_members gm
    where gm.org_id = _org and gm.profile_id = _member
    on conflict on constraint group_members_group_profile_key do nothing
    returning id, group_id
  )
  insert into public.group_member_since
    (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by, changed_at)
  select a.id, a.group_id, _org, s.since_year, s.since_month, s.since_day, s.origin, s.changed_by, s.changed_at
  from added a
  join public.group_members mine
    on mine.org_id = _org and mine.profile_id = _member and mine.group_id = a.group_id
  join public.group_member_since s on s.group_member_id = mine.id and s.org_id = _org;
  perform pg_catalog.set_config('app.member_since_copy', '', true);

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

  -- Before the dates they filled, which are marked as coming from them.
  with moved as (
    insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
    select _org, a.event_id, a.group_id, _account, a.status, a.created_at
    from public.event_series_answers a
    where a.org_id = _org and a.profile_id = _member
    on conflict (event_id, profile_id) do nothing
    returning event_id
  )
  select coalesce(array_agg(m.event_id), '{}') into _moved_series from moved m;
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
  select _org, f.event_id, _account, f.food_needs
  from public.event_series_food_needs f
  where f.org_id = _org and f.profile_id = _member and f.event_id = any (_moved_series);
  insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, _account
  from public.event_series_choice_answers a
  where a.org_id = _org and a.profile_id = _member and a.event_id = any (_moved_series);

  -- The account takes the member's spot or number, and is not a late answer.
  perform pg_catalog.set_config('app.event_answer_copy', _member::text, true);
  with moved as (
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select _org, r.event_id, _account, r.status, r.occurrence_date
    from public.rsvps r
    where r.org_id = _org and r.user_id = _member
    order by r.event_id, r.occurrence_date
    on conflict (event_id, user_id, occurrence_date) do nothing
    returning event_id, occurrence_date
  )
  select coalesce(array_agg(m.event_id), '{}'), coalesce(array_agg(m.occurrence_date), '{}')
    into _moved_events, _moved_dates
  from moved m;
  perform pg_catalog.set_config('app.event_answer_copy', '', true);

  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
  select _org, f.event_id, f.occurrence_date, _account, f.food_needs
  from public.event_answer_food_needs f
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where f.org_id = _org and f.profile_id = _member;

  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, a.occurrence_date, _account
  from public.event_choice_answers a
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where a.org_id = _org and a.profile_id = _member;

  -- created_at orders the hosts, so the account takes the member's place. The
  -- person who made an event has no row here; the policy that says so doesn't
  -- apply to this function.
  insert into public.event_hosts (org_id, event_id, group_id, profile_id, created_at)
  select _org, h.event_id, h.group_id, _account, h.created_at
  from public.event_hosts h
  join public.events e on e.id = h.event_id and e.org_id = _org
  where h.org_id = _org and h.profile_id = _member
    and e.created_by is distinct from _account
  on conflict on constraint event_hosts_pkey do nothing;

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

  -- Once the account's household is known: words stay in one household.
  insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
  select _org, w.event_id, w.group_id, w.writer_id, _account
  from public.event_series_written_for w
  join public.profiles writer on writer.id = w.writer_id and writer.org_id = _org
  join public.profiles account on account.id = _account and account.org_id = _org
  where w.org_id = _org and w.profile_id = _member and w.event_id = any (_moved_series)
    and writer.family_id = account.family_id
  on conflict do nothing;

  -- A host's message about the member still names them to their household.
  update public.event_message_readers r
     set about = pg_catalog.array_replace(r.about, _member, _account)
   where r.org_id = _org and _member = any (r.about);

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

comment on function public.member_without_account_link_confirm(text, uuid) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies with their food needs and choices, co-host places except on an event the account made, and class teaching move to the account, keeping one row where both hold the same one, with the member''s Member since in each group the account was not already in, and the member without an account is deleted. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';
