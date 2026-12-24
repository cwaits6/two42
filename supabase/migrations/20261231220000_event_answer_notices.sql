-- Hosts are told when someone's answer to their event changes: each answer as it
-- comes, or once a day, by their own choice for each event. A save writes down
-- what it changed and, at that moment, which hosts are to hear of it, so a host
-- who chooses, joins or turns a switch on later hears of nothing from before.
-- Two jobs that run already send it. Additive: every save function keeps its
-- signature.

-- ── A host's own choice ─────────────────────────────────────────────────────
create table public.event_answer_choices (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  profile_id uuid not null,
  choice text not null
    constraint event_answer_choices_choice_check check (choice in ('each', 'daily', 'off')),
  updated_at timestamptz not null default now(),
  primary key (event_id, profile_id),
  constraint event_answer_choices_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_answer_choices_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_answer_choices_org_id_idx on public.event_answer_choices (org_id);
create index event_answer_choices_event_idx on public.event_answer_choices (event_id, org_id);
create index event_answer_choices_profile_idx on public.event_answer_choices (profile_id, org_id);

comment on table public.event_answer_choices is
  'When one host is told about answers to one event: each answer, once a day or off. No row means once a day. On the series for every date of a repeating event. Kept when the person stops being a host, for when they are one again; gone with the event or the person. Only the person reads it, and only event_answer_choice_set() writes it.';

alter table public.event_answer_choices enable row level security;

create policy "org isolation" on public.event_answer_choices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People read their own choice" on public.event_answer_choices
  for select to authenticated
  using (profile_id = (select auth.uid()));

revoke all on public.event_answer_choices from anon, authenticated;
grant select on public.event_answer_choices to authenticated;

-- ── What changed ────────────────────────────────────────────────────────────
create table public.event_answer_changes (
  id bigint generated always as identity primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date,
  profile_id uuid not null,
  saved_by uuid,
  save_id uuid not null,
  changes jsonb not null,
  created_at timestamptz not null default now(),
  constraint event_answer_changes_org_key unique (id, org_id),
  constraint event_answer_changes_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_answer_changes_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint event_answer_changes_saved_by_fkey
    foreign key (saved_by, org_id) references public.profiles (id, org_id) on delete set null (saved_by)
);

create index event_answer_changes_org_idx on public.event_answer_changes (org_id, occurrence_date);
create index event_answer_changes_event_idx on public.event_answer_changes (event_id, org_id);
create index event_answer_changes_profile_idx on public.event_answer_changes (profile_id, org_id);
create index event_answer_changes_saved_by_idx on public.event_answer_changes (saved_by, org_id);

comment on table public.event_answer_changes is
  'One person''s answer to one date, or to every date when occurrence_date is null, as one save changed it. changes holds {date: [was, became]}, each none, yes, maybe, no or waiting. saved_by is who saved it, null when nobody signed in did. Never holds a note, food needs or an answer to a question. No client role reads or writes it; the nightly job deletes it.';

alter table public.event_answer_changes enable row level security;
revoke all on public.event_answer_changes from anon, authenticated;

create policy "org isolation" on public.event_answer_changes
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── Who is to hear of it ────────────────────────────────────────────────────
create table public.event_answer_tells (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  change_id bigint not null,
  host_id uuid not null,
  mode text not null constraint event_answer_tells_mode_check check (mode in ('each', 'daily')),
  is_known boolean not null default false,
  claimed_at timestamptz,
  notice_id uuid,
  pushed_at timestamptz,
  settled_at timestamptz,
  primary key (change_id, host_id),
  constraint event_answer_tells_change_fkey
    foreign key (change_id, org_id) references public.event_answer_changes (id, org_id) on delete cascade,
  constraint event_answer_tells_host_fkey
    foreign key (host_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_answer_tells_change_idx on public.event_answer_tells (change_id, org_id);
create index event_answer_tells_host_idx on public.event_answer_tells (host_id, org_id);
create index event_answer_tells_due_idx on public.event_answer_tells (org_id, mode) where settled_at is null;
create index event_answer_tells_notice_idx on public.event_answer_tells (notice_id) where notice_id is not null;

comment on table public.event_answer_tells is
  'One changed answer for one host, queued when it changed. A host a change is not queued for never hears of it. No client role reads or writes it; goes with the change and with the host.';
comment on column public.event_answer_tells.mode is
  'The host''s choice when the answer changed. Changing the choice drops what is not told yet.';
comment on column public.event_answer_tells.is_known is
  'The host saved it, or it is their own move from the waiting list: never told, only counted as what they know already.';
comment on column public.event_answer_tells.notice_id is
  'The notice it went out in, set before the push.';
comment on column public.event_answer_tells.pushed_at is
  'Set just before the push goes out and cleared only when nothing was asked of Expo, so a push whose result is unknown is never sent again.';
comment on column public.event_answer_tells.settled_at is
  'When it was told, or was due while the host could get neither a push nor an email.';

alter table public.event_answer_tells enable row level security;
revoke all on public.event_answer_tells from anon, authenticated;

create policy "org isolation" on public.event_answer_tells
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

alter table public.queued_emails
  add column answer_notice_id uuid;

create index queued_emails_answer_notice_idx on public.queued_emails (answer_notice_id)
  where answer_notice_id is not null;

comment on column public.queued_emails.answer_notice_id is
  'The event_answer_tells notice the email carries; null for any other email. event_answer_emails_prune() takes back one that no longer holds.';

-- ── Who can be told ─────────────────────────────────────────────────────────
create function public.event_answer_reachable(_org_id uuid, _profile_id uuid) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    left join public.notification_choices c on c.profile_id = p.id and c.org_id = p.org_id
    where p.id = _profile_id and p.org_id = _org_id
      and p.has_login and p.role <> 'pending'
      and ((coalesce(c.email_answers, false) and pg_catalog.btrim(coalesce(p.email, '')) <> '')
        or (coalesce(c.push_answers, true) and exists (
          select 1 from public.push_devices d
          where d.org_id = p.org_id and d.profile_id = p.id and not d.is_paused))));
$$;

comment on function public.event_answer_reachable(uuid, uuid) is
  'Internal: whether a notice about answers can reach this person now, by their switches: a phone with notifications on, or an email address. Never someone Pending or without an account.';

create function public.event_answer_log(
  _org_id uuid, _event_id uuid, _date date, _profile_id uuid, _save_id uuid, _changes jsonb, _is_move boolean)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _id bigint;
  _saved_by uuid := (select p.id from public.profiles p where p.id = auth.uid() and p.org_id = _org_id);
  _hosts uuid[];
  _modes text[];
begin
  select pg_catalog.array_agg(p.id order by p.id), pg_catalog.array_agg(coalesce(c.choice, 'daily') order by p.id)
    into _hosts, _modes
  from public.events e
  join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = e.org_id
  left join public.event_answer_choices c on c.event_id = e.id and c.org_id = e.org_id and c.profile_id = p.id
  where e.id = _event_id and e.org_id = _org_id
    -- A date edited on its own can ask when the rest do not, or not when they do.
    and case when _date is null then e.is_rsvp_enabled
             else (select f.rsvps_on from public.event_date_facts(e.id, _date) f) end
    and coalesce(c.choice, 'daily') <> 'off'
    and public.event_answer_reachable(e.org_id, p.id)
    and public.event_chat_host(e.id, p.id);
  if _hosts is null then
    return;
  end if;

  insert into public.event_answer_changes (org_id, event_id, occurrence_date, profile_id, saved_by, save_id, changes)
  values (_org_id, _event_id, _date, _profile_id, _saved_by, _save_id, _changes)
  returning id into _id;

  insert into public.event_answer_tells (org_id, change_id, host_id, mode, is_known)
  select _org_id, _id, h.host, h.mode,
         h.host is not distinct from _saved_by or (_is_move and h.host = _profile_id)
  from unnest(_hosts, _modes) as h (host, mode);
end;
$$;

comment on function public.event_answer_log(uuid, uuid, date, uuid, uuid, jsonb, boolean) is
  'Internal: writes down one person''s changed answer and queues it for each host who wants it and can be reached now. Writes nothing when there is none. Tenant anchor: its callers pass the org of the events or rsvps row, and every row read or written carries it.';

-- ── A person's save ─────────────────────────────────────────────────────────
-- Only the save functions call these two. Everything else that writes an answer,
-- such as filling added dates or linking an account, tells nobody.
create function public.event_answer_states(_event_id uuid, _date date, _people uuid[])
  returns jsonb
  language sql stable set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_object_agg(s.user_id, s.dates), '{}')
  from (
    select r.user_id, pg_catalog.jsonb_object_agg(
      r.occurrence_date, case when r.waiting_order is not null then 'waiting' else r.status end) as dates
    from public.rsvps r
    where r.event_id = _event_id and r.user_id = any (_people)
      and (_date is null or r.occurrence_date = _date)
    group by r.user_id
  ) s;
$$;

comment on function public.event_answer_states(uuid, date, uuid[]) is
  'Internal: {person: {date: yes, maybe, no or waiting}} for one date of an event, or for all of them when _date is null. No key where there is no answer.';

create function public.event_answer_save_start(_event_id uuid, _date date, _people uuid[])
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.events e
    where e.id = _event_id and e.org_id = public.app_current_org_id() and public.is_group_member(e.group_id)
  ) then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  perform pg_catalog.set_config('app.event_answer_save', pg_catalog.jsonb_build_object(
    'event', _event_id, 'date', _date, 'people', _people,
    'was', public.event_answer_states(_event_id, _date, _people))::text, true);
end;
$$;

comment on function public.event_answer_save_start(uuid, date, uuid[]) is
  'Notes these people''s answers before a save, for event_answer_save_end() in the same transaction; a null _date notes every date. Call it once the save holds its locks. SECURITY DEFINER and executable by authenticated because rsvp_set() runs as the caller; it returns nothing and reads only what the save may change. Tenant anchor: the events row, whose org must equal app_current_org_id() and whose group the caller must be an active member of, else 42501.';

create function public.event_answer_save_end()
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _save jsonb := nullif(pg_catalog.current_setting('app.event_answer_save', true), '')::jsonb;
  _event_id uuid := (_save ->> 'event')::uuid;
  _date date := (_save ->> 'date')::date;
  _people uuid[];
  _org uuid;
  _now jsonb;
  _save_id uuid := pg_catalog.gen_random_uuid();
  _changed record;
begin
  if _save is null then
    return;
  end if;
  perform pg_catalog.set_config('app.event_answer_save', '', true);
  select e.org_id into _org from public.events e
  where e.id = _event_id and e.org_id = public.app_current_org_id();
  if not found then
    return;
  end if;
  _people := array(select distinct p::uuid from pg_catalog.jsonb_array_elements_text(_save -> 'people') p order by 1);
  _now := public.event_answer_states(_event_id, _date, _people);

  for _changed in
    select d.person, pg_catalog.jsonb_object_agg(d.day, pg_catalog.jsonb_build_array(d.was, d.became)) as changes
    from (
      select person, k.day,
        coalesce(_save -> 'was' -> person::text ->> k.day, 'none') as was,
        coalesce(_now -> person::text ->> k.day, 'none') as became
      from pg_catalog.unnest(_people) as person
      cross join lateral (
        select pg_catalog.jsonb_object_keys(_save -> 'was' -> person::text) as day
        union
        select pg_catalog.jsonb_object_keys(_now -> person::text)
      ) k
    ) d
    where d.was <> d.became
    group by d.person
    order by d.person
  loop
    perform public.event_answer_log(_org, _event_id, _date, _changed.person, _save_id, _changed.changes, false);
  end loop;
end;
$$;

comment on function public.event_answer_save_end() is
  'Compares the answers event_answer_save_start() noted with those stored now, and queues each real change for the event''s hosts as one save by the caller. Does nothing without a note from the same transaction, so a client calling it alone writes nothing. It takes no answer as input, so it can only tell what is stored. SECURITY DEFINER because no client role writes these tables. Tenant anchor: the events row, whose org must equal app_current_org_id().';

create function public.rsvps_log_move_in()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _save jsonb := nullif(pg_catalog.current_setting('app.event_answer_save', true), '')::jsonb;
  _moves uuid := nullif(pg_catalog.current_setting('app.event_answer_moves', true), '')::uuid;
begin
  -- The save under way compares these people itself.
  if (_save ->> 'event')::uuid = new.event_id
     and coalesce((_save ->> 'date')::date = new.occurrence_date, true)
     and _save -> 'people' ? new.user_id::text then
    return null;
  end if;
  if _moves is null then
    _moves := pg_catalog.gen_random_uuid();
    perform pg_catalog.set_config('app.event_answer_moves', _moves::text, true);
  end if;
  perform public.event_answer_log(new.org_id, new.event_id, new.occurrence_date, new.user_id, _moves,
    pg_catalog.jsonb_build_object(new.occurrence_date, pg_catalog.jsonb_build_array('waiting', 'yes')), true);
  return null;
end;
$$;

comment on function public.rsvps_log_move_in() is
  'Trigger: a move from the waiting list to Going is a changed answer, saved by whoever is signed in, if anyone. People moved in together share one save. SECURITY DEFINER because no client role writes the log. The event and org_id are the row''s own.';

create trigger rsvps_log_move_in
  after update on public.rsvps
  for each row when (
    old.waiting_order > 0 and new.waiting_order is null and new.status = 'yes'
    and (old.event_id, old.occurrence_date, old.user_id) = (new.event_id, new.occurrence_date, new.user_id))
  execute function public.rsvps_log_move_in();

-- As before, and each compares the answers it leaves with those it found.
create or replace function public.rsvp_set(_event_id uuid, _occurrence_date date, _status text default null)
  returns text
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _series uuid;
begin
  if _me is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;

  select e.series_id into _series from public.events e where e.id = _event_id;
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  -- Before the write: a move-in holds the date first, then the answers on it.
  perform public.event_answers_lock(_event_id, _occurrence_date, array[_me]);
  perform public.event_answer_save_start(_event_id, _occurrence_date, array[_me]);

  if _status is null then
    delete from public.rsvps r
    where r.user_id = _me and r.event_id = _event_id and r.occurrence_date = _occurrence_date;
    perform public.event_answer_save_end();
    return null;
  end if;

  insert into public.rsvps (event_id, user_id, status, occurrence_date)
  values (_event_id, _me, _status, _occurrence_date)
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  perform public.event_answer_save_end();
  return _status;
end;
$$;

create or replace function public.rsvp_set_for(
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
  _reply_by timestamptz;
  _held public.event_answer_counts;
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

  perform public.event_answers_lock(_event_id, _occurrence_date, _profile_ids);

  -- After the lock, so a member linked while it waited is no longer offered.
  if (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_group)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;

  perform public.event_answer_save_start(_event_id, _occurrence_date, _profile_ids);

  if _status is null then
    -- All of them at once, so two people going back to Going are weighed together.
    perform public.event_series_restore(_event_id, _occurrence_date, _profile_ids);
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
    perform public.event_answer_save_end();
    return;
  end if;

  _family := public.current_family_id();
  select c.* into _held
  from public.event_answer_counts c
  where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    and case when _family is null then c.profile_id = _me else c.family_id = _family end;

  -- Once replies are closed a host answers for themselves only: the others named
  -- keep their answers, and a host who is not named is held to everyone's rule.
  select e.reply_by into _reply_by from public.events e where e.id = _event_id and e.org_id = _org;
  if _reply_by <= pg_catalog.now() and _status in ('yes', 'maybe') and public.can_manage_event(_event_id) then
    if _me = any (_profile_ids) then
      _profile_ids := array[_me];
    elsif _others_adults > coalesce(_held.others_adults, 0)
       or _others_kids > coalesce(_held.others_kids, 0)
       or _childcare_kids > coalesce(_held.childcare_kids, 0) then
      raise exception 'replies are closed, so counts can only go down' using errcode = 'RC002';
    end if;
  end if;

  -- The fit check weighs the whole answer, and these are only stored below.
  if num_nonnulls(_others_adults, _others_kids) > 0 then
    perform pg_catalog.set_config('app.event_answer_others',
      (coalesce(_others_adults, _held.others_adults, 0) + coalesce(_others_kids, _held.others_kids, 0))::text, true);
  end if;

  -- distinct: one insert cannot update the same row twice.
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select distinct _org, _event_id, person, _status, _occurrence_date
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  perform pg_catalog.set_config('app.event_answer_others', '', true);

  if not _counted then
    perform public.event_answer_save_end();
    return;
  end if;

  -- Only here is a number known to have been sent: the trigger cannot tell a
  -- lowered one from one it should lower itself, and would store fewer unasked.
  if _asks_childcare and _childcare_kids > (
    select count(*) from public.event_yes_people(_event_id, _occurrence_date) g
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
  -- Last: fewer others can move this very answer in.
  perform public.event_answer_save_end();
end;
$$;

create or replace function public.rsvp_set_every_date(
  _event_id uuid,
  _profile_ids uuid[],
  _status text default null,
  _saves_words boolean default false,
  _note text default null,
  _short_answers jsonb default '[]',
  _people jsonb default '[]',
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null,
  _others_choices jsonb default null
) returns table (occurrence_date date, starts_at timestamptz, spots_left integer)
  language plpgsql volatile security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _event public.events;
  _family uuid;
  _home uuid;
  _counted boolean := num_nonnulls(_others_adults, _others_kids, _childcare_kids) > 0;
  _asks_others boolean;
  _said text := nullif(pg_catalog.btrim(_note, E' \t\r\n'), '');
  _held public.event_series_counts;
  _adults integer;
  _kids integer;
  _childcare integer;
  _dates date[];
  _paused date[];
  _refused date[];
begin
  if _me is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;
  if _status not in ('yes', 'no') then
    raise exception 'every date takes Going or Can''t go' using errcode = '22023';
  end if;
  if (_counted or _others_choices is not null or _saves_words) and _status is distinct from 'yes' then
    raise exception 'only a Going answer says more' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.events e where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id)
  ) then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;

  -- Profiles, then the memberships, so nobody named is linked to an account or
  -- leaves the group until this is saved; then the event, then its dates.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids || _me)
  order by p.has_login, p.id
  for key share;
  perform 1
  from public.group_members gm
  join public.events e on e.group_id = gm.group_id and e.org_id = gm.org_id
  where e.id = _event_id and gm.org_id = _org and gm.profile_id = any (_profile_ids || _me)
  order by gm.profile_id
  for key share of gm;
  perform public.event_series_lock(_event_id);

  select e.* into _event from public.events e where e.id = _event_id and e.org_id = _org;
  if not found or (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_event.group_id)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;
  if _event.series_id is not null or _event.recurrence_frequency is null then
    raise exception 'only a repeating event has every date' using errcode = '22023';
  end if;

  perform public.event_answer_save_start(_event_id, null, _profile_ids);

  if _status is null then
    delete from public.event_series_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = any (_profile_ids);
    perform public.event_answer_save_end();
    return;
  end if;
  if not _event.is_rsvp_enabled then
    raise exception 'this event does not ask for replies' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(_people) p
    where ((p ->> 'profile_id')::uuid = any (_profile_ids)) is not true
  ) then
    raise exception 'an answer is only for the people it names' using errcode = '42501';
  end if;

  _asks_others := _event.ask_head_counts and _event.allow_others;
  _family := public.current_family_id();
  _home := coalesce(_family, _me);
  -- Holds off a host's change to what is asked until this is saved.
  perform 1 from public.event_questions q
  where q.org_id = _org and q.event_id = _event_id
  order by q.id
  for share;

  insert into public.event_series_answers as held (org_id, event_id, group_id, profile_id, status)
  select distinct _org, _event_id, _event.group_id, person, _status
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, profile_id) do update
    set status = excluded.status,
        created_at = case when held.status = excluded.status then held.created_at else excluded.created_at end;

  if _status = 'no' then
    delete from public.event_series_food_needs f
    where f.org_id = _org and f.event_id = _event_id and f.profile_id = any (_profile_ids);
    delete from public.event_series_choice_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = any (_profile_ids);
    delete from public.event_series_written_for w
    where w.org_id = _org and w.event_id = _event_id and w.profile_id = any (_profile_ids);
    perform public.event_series_counts_settle(_event_id, _home);
  end if;

  if _saves_words then
    delete from public.event_series_notes n
    where n.org_id = _org and n.event_id = _event_id and n.profile_id = _me;
    insert into public.event_series_notes (org_id, event_id, profile_id, note)
    select _org, _event_id, _me, _said where _said is not null;
    -- Only the questions sent: a form read before one was added never showed its answer.
    delete from public.event_series_short_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me
      and a.question_id in (
        select (given ->> 'question_id')::uuid from pg_catalog.jsonb_array_elements(_short_answers) given);
    insert into public.event_series_short_answers (org_id, event_id, question_id, profile_id, answer)
    select distinct on (q.id) _org, _event_id, q.id, _me, pg_catalog.btrim(a ->> 'answer', E' \t\r\n')
    from pg_catalog.jsonb_array_elements(_short_answers) a
    join public.event_questions q
      on q.id = (a ->> 'question_id')::uuid and q.org_id = _org and q.event_id = _event_id and q.kind = 'short_answer'
    where pg_catalog.btrim(a ->> 'answer', E' \t\r\n') <> '';

    if exists (select 1 from public.event_series_notes n where n.org_id = _org and n.event_id = _event_id and n.profile_id = _me)
       or exists (select 1 from public.event_series_short_answers a where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me) then
      insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
      select distinct _org, _event_id, _event.group_id, _me, person from pg_catalog.unnest(_profile_ids) as person
      on conflict do nothing;
    else
      delete from public.event_series_written_for w
      where w.org_id = _org and w.event_id = _event_id and w.writer_id = _me;
    end if;
  end if;

  -- As rsvp_answer_set(): the caller's own as given, anyone else's only when filled in.
  if _event.ask_food_needs then
    insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
    select distinct on (given.person) _org, _event_id, given.person, given.food_needs
    from (
      select (p ->> 'profile_id')::uuid as person, p ? 'food_needs' as asked,
             nullif(pg_catalog.btrim(p ->> 'food_needs', E' \t\r\n'), '') as food_needs
      from pg_catalog.jsonb_array_elements(_people) p
    ) given
    where _status = 'yes' and ((given.person = _me and given.asked) or given.food_needs is not null)
    on conflict (event_id, profile_id) do update set food_needs = excluded.food_needs;
  end if;
  if _status = 'yes' then
    delete from public.event_series_choice_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me
      and a.question_id in (
        select (given ->> 'question_id')::uuid
        from pg_catalog.jsonb_array_elements(_people) p
        cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
        where (p ->> 'profile_id')::uuid = _me);
    insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
    select distinct on (c.question_id, (p ->> 'profile_id')::uuid)
           _org, _event_id, c.question_id, c.id, (p ->> 'profile_id')::uuid
    from pg_catalog.jsonb_array_elements(_people) p
    cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
    join public.event_question_choices c
      on c.id = (given ->> 'choice_id')::uuid and c.question_id = (given ->> 'question_id')::uuid and c.org_id = _org
    join public.event_questions q
      on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
    on conflict (question_id, profile_id) do update set choice_id = excluded.choice_id;

    if exists (
      select 1
      from public.event_questions q
      where q.org_id = _org and q.event_id = _event_id and q.is_required
        and case q.kind
          when 'short_answer' then not exists (
            select 1 from public.event_series_short_answers a where a.question_id = q.id and a.profile_id = _me)
          else exists (
            select 1 from pg_catalog.unnest(_profile_ids) as person
            where not exists (
              select 1 from public.event_series_choice_answers a where a.question_id = q.id and a.profile_id = person))
          end
    ) then
      raise exception 'a required question has no answer' using errcode = 'EA001';
    end if;
  end if;

  if _counted then
    select c.* into _held
    from public.event_series_counts c
    where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home;
    _adults := coalesce(_others_adults, _held.others_adults, 0);
    _kids := coalesce(_others_kids, _held.others_kids, 0);
    _childcare := coalesce(_childcare_kids, _held.childcare_kids, 0);
    if not _asks_others and (_adults > coalesce(_held.others_adults, 0) or _kids > coalesce(_held.others_kids, 0)) then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    if not (_event.ask_head_counts and _event.ask_childcare) and _childcare > coalesce(_held.childcare_kids, 0) then
      raise exception 'this event does not ask about childcare' using errcode = '22023';
    end if;
    if _adults + _kids > _event.others_limit and _adults + _kids > coalesce(_held.others_adults + _held.others_kids, 0) then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    if _childcare_kids > (
      select count(*) from public.event_series_yes_people(_event_id) y
      where y.is_child and coalesce(y.family_id, y.profile_id) = _home
    ) + (case when _asks_others then _kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;
    if _held.id is null then
      insert into public.event_series_counts (org_id, event_id, family_id, profile_id, others_adults, others_kids, childcare_kids)
      values (_org, _event_id, _family, case when _family is null then _me end, _adults, _kids, _childcare);
    else
      update public.event_series_counts c
         set others_adults = _adults, others_kids = _kids, childcare_kids = _childcare
       where c.id = _held.id and c.org_id = _org;
      -- Others who no longer come have no choice.
      delete from public.event_series_others_choices o
      where o.org_id = _org and o.counts_id = _held.id and o.question_id in (
        select s.question_id from public.event_series_others_choices s
        where s.org_id = _org and s.counts_id = _held.id
        group by s.question_id having sum(s.people) > _adults + _kids);
    end if;
    -- So a set lowered above, or one whose others went down alone, never keeps more childcare than kids.
    perform public.event_series_counts_settle(_event_id, _home);
  end if;

  if num_nonnulls(_others_adults, _others_kids, _others_choices) > 0 then
    if not _asks_others then
      if pg_catalog.jsonb_array_length(coalesce(_others_choices, '[]')) > 0 then
        raise exception 'this event does not ask for others coming' using errcode = '22023';
      end if;
    else
      select c.* into _held
      from public.event_series_counts c
      where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home;
      _kids := coalesce(_held.others_adults + _held.others_kids, 0);
      if exists (
        select 1
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
        join public.event_questions q on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id
        group by q.id
        having sum((given ->> 'people')::int) > _kids
      ) then
        raise exception 'more choices than others coming' using errcode = 'EA003';
      end if;
      if _others_choices is not null and _held.id is not null then
        delete from public.event_series_others_choices o
        where o.org_id = _org and o.counts_id = _held.id
          and o.question_id in (
            select c.question_id
            from pg_catalog.jsonb_array_elements(_others_choices) given
            join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org);
        insert into public.event_series_others_choices (org_id, counts_id, question_id, choice_id, people)
        select _org, _held.id, q.id, c.id, (given ->> 'people')::smallint
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
        join public.event_questions q
          on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
        where (given ->> 'people')::int <> 0;
      end if;
      if exists (
        select 1 from public.event_questions q
        where q.org_id = _org and q.event_id = _event_id and q.kind = 'choice' and q.is_required
          and _kids > (
            select coalesce(sum(o.people), 0) from public.event_series_others_choices o
            where o.org_id = _org and o.counts_id = _held.id and o.question_id = q.id)
      ) then
        raise exception 'others coming have no choice' using errcode = 'EA002';
      end if;
    end if;
  end if;

  _dates := array(select d.occurrence_date from public.event_open_dates(_event_id) d order by 1);
  -- Coming dates that take no replies now, or lie past the window, where the
  -- household already said something.
  _paused := array(
    select d.day
    from (
      select distinct r.occurrence_date as day
      from public.rsvps r
      join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
      where r.org_id = _org and r.event_id = _event_id and coalesce(p.family_id, p.id) = _home
        and r.occurrence_date <> all (_dates)
    ) d
    cross join lateral public.event_date_times(_event_id, d.day) t
    where t.ends_at > pg_catalog.now()
    order by 1);
  if _paused <> '{}' then
    perform public.event_date_lock(_event_id, d.day)
    from (select u.day from pg_catalog.unnest(_dates || _paused) as u (day) order by 1) d;
  end if;
  -- The caller's own choice sent empty leaves the dates too.
  delete from public.event_choice_answers a
  where a.org_id = _org and a.event_id = _event_id and a.profile_id = _me and a.occurrence_date = any (_dates || _paused)
    and _status = 'yes' and _me = any (_profile_ids)
    and a.question_id in (
      select (given ->> 'question_id')::uuid
      from pg_catalog.jsonb_array_elements(_people) p
      cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
      where (p ->> 'profile_id')::uuid = _me);
  _refused := public.event_series_apply(
    _event_id, _dates,
    array(select distinct person from pg_catalog.unnest(_profile_ids) as person),
    'replace', case when _saves_words then _me end);

  -- There a Going keeps its spot or number, with what is said now. Any other
  -- answer goes, and so do counts with nobody named Going: the date is filled,
  -- in the order people answered, when its turn comes.
  delete from public.rsvps r
  where r.org_id = _org and r.event_id = _event_id and r.user_id = any (_profile_ids)
    and r.occurrence_date = any (_paused) and (_status = 'no' or r.status <> 'yes');
  if _status = 'yes' and _paused <> '{}' then
    _refused := _refused || public.event_series_apply(
      _event_id, _paused,
      array(select distinct person from pg_catalog.unnest(_profile_ids) as person),
      'paused', case when _saves_words then _me end);
    delete from public.event_answer_counts c
    where c.org_id = _org and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home
      and c.occurrence_date = any (_paused)
      and not exists (
        select 1 from public.rsvps r
        join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
        where r.org_id = _org and r.event_id = _event_id and r.occurrence_date = c.occurrence_date
          and coalesce(p.family_id, p.id) = _home and r.status = 'yes');
  end if;

  perform public.event_answer_save_end();

  return query
  select d.day, t.starts_at, greatest(_event.spot_limit - public.event_spots_taken(_event_id, d.day), 0)
  from pg_catalog.unnest(_refused) as d (day)
  cross join lateral public.event_date_times(_event_id, d.day) t
  -- A cancelled date, or a day the event left, is not one to name.
  where (select f.is_held from public.event_date_facts(_event_id, d.day) f)
  order by d.day;
end;
$$;

-- ── Choosing ────────────────────────────────────────────────────────────────
create function public.event_answer_choice_set(_event_id uuid, _choice text)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
  _root uuid;
  _was text;
begin
  if public.can_manage_event(_event_id) is not true then
    raise exception 'only a host chooses when to be told about answers' using errcode = '42501';
  end if;
  if _choice is null or _choice not in ('each', 'daily', 'off') then
    raise exception 'unknown choice' using errcode = '22023';
  end if;
  select coalesce(e.series_id, e.id) into _root
  from public.events e where e.id = _event_id and e.org_id = _org;

  select c.choice into _was
  from public.event_answer_choices c
  where c.org_id = _org and c.event_id = _root and c.profile_id = _me
  for update;
  insert into public.event_answer_choices (org_id, event_id, profile_id, choice)
  values (_org, _root, _me, _choice)
  on conflict (event_id, profile_id) do update set choice = excluded.choice, updated_at = pg_catalog.now();

  if coalesce(_was, 'daily') <> _choice then
    delete from public.event_answer_tells t
    using public.event_answer_changes c
    where t.org_id = _org and t.host_id = _me and (t.settled_at is null or exists (
        select 1 from public.queued_emails w
        where w.org_id = _org and w.answer_notice_id = t.notice_id and w.claimed_at is null and w.attempts = 0))
      and c.id = t.change_id and c.org_id = _org and c.event_id = _root;
  end if;
end;
$$;

comment on function public.event_answer_choice_set(uuid, text) is
  'Saves when the caller is told about answers to an event, for every date of a repeating one whichever date is named. A new choice counts from now: what the old one had not told yet is dropped, an email still waiting included. SECURITY DEFINER because no client role writes these tables. Tenant anchor: auth.uid() and app_current_org_id(); can_manage_event() decides, else 42501, and only the caller''s own rows are written. 22023 for an unknown choice.';

-- ── When a host is paused ───────────────────────────────────────────────────
create function public.event_answer_tells_pause()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'events' then
    delete from public.event_answer_tells t
    using public.event_answer_changes c
    where t.org_id = new.org_id and (t.settled_at is null or exists (
        select 1 from public.queued_emails w
        where w.org_id = new.org_id and w.answer_notice_id = t.notice_id and w.claimed_at is null and w.attempts = 0))
      and c.id = t.change_id and c.org_id = new.org_id and c.event_id = coalesce(new.series_id, new.id)
      and case when c.occurrence_date is null then new.series_id is null
               else (select f.rsvps_on from public.event_date_facts(c.event_id, c.occurrence_date) f) is not true end;
  elsif tg_table_name = 'profiles' then
    delete from public.event_answer_tells t
    where t.org_id = new.org_id and t.host_id = new.id and (t.settled_at is null or exists (
        select 1 from public.queued_emails w
        where w.org_id = new.org_id and w.answer_notice_id = t.notice_id and w.claimed_at is null and w.attempts = 0));
  elsif not public.event_answer_reachable(new.org_id, new.profile_id) then
    delete from public.event_answer_tells t
    where t.org_id = new.org_id and t.host_id = new.profile_id and (t.settled_at is null or exists (
        select 1 from public.queued_emails w
        where w.org_id = new.org_id and w.answer_notice_id = t.notice_id and w.claimed_at is null and w.attempts = 0));
  end if;
  return null;
end;
$$;

comment on function public.event_answer_tells_pause() is
  'Trigger: when an event, or a date edited on its own, stops asking for RSVPs, or a host is set to Pending or turns off the last switch that reaches them, drops what they were not told yet, an email still waiting included, so they hear only of answers from after the pause. SECURITY DEFINER because no client role writes the table. The org_id is the changed row''s own.';

create trigger events_pause_answer_tells
  after update of is_rsvp_enabled on public.events
  for each row when (old.is_rsvp_enabled and not new.is_rsvp_enabled)
  execute function public.event_answer_tells_pause();
create trigger profiles_pause_answer_tells
  after update of role on public.profiles
  for each row when (new.role = 'pending' and old.role is distinct from new.role)
  execute function public.event_answer_tells_pause();
create trigger notification_choices_pause_answer_tells
  after update of push_answers, email_answers on public.notification_choices
  for each row when ((old.push_answers and not new.push_answers) or (old.email_answers and not new.email_answers))
  execute function public.event_answer_tells_pause();

-- ── Sending ─────────────────────────────────────────────────────────────────
-- Run by the jobs on the service key, which bypasses row security, so each
-- matches _org_id on every row it reads and writes.
create function public.event_answer_reopen(_org_id uuid, _notice_ids uuid[]) returns void
  language sql volatile set search_path = ''
as $$
  update public.event_answer_tells t
     set settled_at = null, claimed_at = null,
         notice_id = case when t.mode = 'each' and t.pushed_at is not null then t.notice_id end
   where t.org_id = _org_id and t.notice_id = any (_notice_ids);
$$;

comment on function public.event_answer_reopen(uuid, uuid[]) is
  'Internal: makes what an email that never went carried due again. One already pushed keeps its mark, so it can only go by email. Tenant anchor: the _org_id predicate.';

-- An email that never went must not name someone whose account is gone.
create function public.event_answer_tells_gone()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.queued_emails q
  where q.org_id = old.org_id and q.answer_notice_id = old.notice_id and q.claimed_at is null;
  if found then
    perform public.event_answer_reopen(old.org_id, array[old.notice_id]);
  end if;
  return null;
end;
$$;

comment on function public.event_answer_tells_gone() is
  'Trigger: when part of what a waiting email carries is deleted, with a person''s account for example, deletes the email and makes the rest due again. SECURITY DEFINER because no client role writes these tables. The org_id is the deleted row''s own.';

create trigger event_answer_tells_gone
  after delete on public.event_answer_tells
  for each row when (old.notice_id is not null)
  execute function public.event_answer_tells_gone();

create function public.event_answer_holds(
  _org_id uuid, _host_id uuid, _mode text, _event_id uuid, _profile_id uuid, _date date) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.profiles h on h.id = _host_id and h.org_id = e.org_id and h.has_login and h.role <> 'pending'
    join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id and gm.profile_id = _profile_id
    join public.profiles p on p.id = gm.profile_id and p.org_id = e.org_id and p.role <> 'pending'
    left join public.event_answer_choices c on c.event_id = e.id and c.org_id = e.org_id and c.profile_id = h.id
    where e.id = _event_id and e.org_id = _org_id
      and coalesce(c.choice, 'daily') = _mode
      and public.event_chat_host(e.id, h.id)
      and case when _date is null then e.is_rsvp_enabled else exists (
        select 1
        from public.event_date_facts(e.id, _date) f
        cross join lateral public.event_date_times(e.id, _date) t
        where f.is_held and f.rsvps_on and t.ends_at > pg_catalog.now()) end);
$$;

comment on function public.event_answer_holds(uuid, uuid, text, uuid, uuid, date) is
  'Internal: whether a host is still to be told of this person''s answer: still a host and not Pending, the same choice, the person still in the group and not Pending, and the date still asks for RSVPs, is held and is not over. With a null _date, for every date, the event must still ask, and the dates are left to the caller. Tenant anchor: the events row, whose org must equal _org_id.';

create function public.event_answer_claim(
  _org_id uuid, _mode text, _before timestamptz, _limit integer, _skip_hosts uuid[] default '{}')
  returns table (
    host_id uuid, email text, can_push boolean, can_email boolean,
    tells jsonb, people jsonb, events jsonb, dates jsonb)
  language plpgsql volatile security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  _hosts uuid[];
  _claimed_changes bigint[];
  _claimed_hosts uuid[];
begin
  _hosts := array(
    select t.host_id
    from public.event_answer_tells t
    join public.event_answer_changes c on c.id = t.change_id and c.org_id = _org_id
    where t.org_id = _org_id and t.mode = _mode and t.settled_at is null and t.host_id <> all (_skip_hosts)
      and (_before is null or c.created_at < _before)
      and (t.claimed_at is null or t.claimed_at < pg_catalog.now() - interval '10 minutes')
      -- A newer answer waits for an older one a firing still holds, so it can't be overtaken by it.
      and not exists (
        select 1
        from public.event_answer_tells o
        join public.event_answer_changes oc on oc.id = o.change_id and oc.org_id = _org_id
        where o.org_id = _org_id and o.host_id = t.host_id and o.change_id < t.change_id and o.settled_at is null
          and o.claimed_at >= pg_catalog.now() - interval '10 minutes'
          and oc.event_id = c.event_id and oc.profile_id = c.profile_id)
      -- One summary a day, whatever a later firing finds.
      and (_mode <> 'daily' or not exists (
        select 1 from public.event_answer_tells done
        where done.org_id = _org_id and done.host_id = t.host_id and done.mode = 'daily'
          and done.notice_id is not null and done.settled_at >= _before))
    group by t.host_id
    order by min(t.change_id)
    limit _limit);

  with due as (
    select t.change_id, t.host_id
    from public.event_answer_tells t
    join public.event_answer_changes c on c.id = t.change_id and c.org_id = _org_id
    where t.org_id = _org_id and t.mode = _mode and t.settled_at is null and t.host_id = any (_hosts)
      and (_before is null or c.created_at < _before)
      and (t.claimed_at is null or t.claimed_at < pg_catalog.now() - interval '10 minutes')
      -- A newer answer waits for an older one a firing still holds, so it can't be overtaken by it.
      and not exists (
        select 1
        from public.event_answer_tells o
        join public.event_answer_changes oc on oc.id = o.change_id and oc.org_id = _org_id
        where o.org_id = _org_id and o.host_id = t.host_id and o.change_id < t.change_id and o.settled_at is null
          and o.claimed_at >= pg_catalog.now() - interval '10 minutes'
          and oc.event_id = c.event_id and oc.profile_id = c.profile_id)
    for update of t skip locked
  ),
  claimed as (
    update public.event_answer_tells t
       set claimed_at = pg_catalog.now()
      from due
     where t.org_id = _org_id and t.change_id = due.change_id and t.host_id = due.host_id
    returning t.change_id, t.host_id
  )
  select pg_catalog.array_agg(c.change_id), pg_catalog.array_agg(c.host_id)
    into _claimed_changes, _claimed_hosts
  from claimed c;
  if _claimed_changes is null then
    return;
  end if;

  -- Dropped, not kept for later: a notice leaves out what no longer holds.
  with asked as materialized (
    select a.host_id, a.event_id, a.profile_id, a.occurrence_date,
      public.event_answer_holds(_org_id, a.host_id, _mode, a.event_id, a.profile_id, a.occurrence_date) as holds
    from (
      select distinct x.host_id, c.event_id, c.profile_id, c.occurrence_date
      from unnest(_claimed_changes, _claimed_hosts) as x (change_id, host_id)
      join public.event_answer_changes c on c.id = x.change_id and c.org_id = _org_id
    ) a
  )
  delete from public.event_answer_tells t
  using unnest(_claimed_changes, _claimed_hosts) as x (change_id, host_id), public.event_answer_changes c, asked a
  where t.org_id = _org_id and t.change_id = x.change_id and t.host_id = x.host_id
    and c.id = x.change_id and c.org_id = _org_id
    and a.host_id = x.host_id and a.event_id = c.event_id and a.profile_id = c.profile_id
    and a.occurrence_date is not distinct from c.occurrence_date
    and not a.holds;

  return query
  with held as materialized (
    select t.change_id, t.host_id, t.is_known, t.notice_id, t.pushed_at is not null as was_pushed,
      c.event_id, c.occurrence_date, c.profile_id, c.save_id, c.changes
    from unnest(_claimed_changes, _claimed_hosts) as x (change_id, host_id)
    join public.event_answer_tells t on t.org_id = _org_id and t.change_id = x.change_id and t.host_id = x.host_id
    join public.event_answer_changes c on c.id = t.change_id and c.org_id = _org_id
  ),
  open as materialized (
    select v.event_id, d.occurrence_date, d.starts_at
    from (select distinct held.event_id from held where held.occurrence_date is null) v
    cross join lateral public.event_open_dates(v.event_id) d
  ),
  -- An answer for every date counts only on dates still to come.
  coming as materialized (
    select c.change_id, coalesce(pg_catalog.jsonb_object_agg(e.key, e.value) filter (where o.event_id is not null), '{}') as changes
    from (select distinct held.change_id, held.event_id, held.changes from held where held.occurrence_date is null) c
    cross join lateral pg_catalog.jsonb_each(c.changes) e
    left join open o on o.event_id = c.event_id and o.occurrence_date = e.key::date
    group by c.change_id
  ),
  named_dates as materialized (
    select distinct held.event_id, held.occurrence_date, false as is_next from held where held.occurrence_date is not null
    union all
    select n.event_id, n.occurrence_date, true
    from (select distinct on (o.event_id) o.event_id, o.occurrence_date from open o order by o.event_id, o.starts_at) n
  ),
  facts as materialized (
    select n.event_id, n.is_next, pg_catalog.jsonb_build_object(
      'event', n.event_id, 'date', n.occurrence_date, 'edited', f.edited_id, 'title', f.title,
      'starts_at', t.starts_at, 'ends_at', t.ends_at) as fact,
      n.occurrence_date
    from named_dates n
    cross join lateral public.event_date_facts(n.event_id, n.occurrence_date) f
    cross join lateral public.event_date_times(n.event_id, n.occurrence_date) t
  )
  select p.id, p.email,
    coalesce(h.push_answers, true),
    coalesce(h.email_answers, false) and pg_catalog.btrim(coalesce(p.email, '')) <> '',
    coalesce(mine.tells, '[]'), coalesce(mine.people, '[]'), coalesce(mine.events, '[]'), coalesce(mine.dates, '[]')
  -- Every host claimed, also one with nothing left: no row at all is how the job knows it has reached the last.
  from (select distinct u.id from unnest(_claimed_hosts) as u (id)) q
  join public.profiles p on p.id = q.id and p.org_id = _org_id
  left join (
    select held.host_id,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'change', held.change_id, 'event', held.event_id, 'date', held.occurrence_date, 'person', held.profile_id,
        'save', held.save_id, 'known', held.is_known, 'notice', held.notice_id, 'pushed', held.was_pushed,
        'changes', coalesce(g.changes, held.changes)) order by held.change_id) as tells,
      (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', s.id, 'first_name', s.first_name, 'last_name', s.last_name, 'preferred_name', s.preferred_name,
          'suffix', s.suffix, 'hidden', s.is_unlisted) order by s.last_name, s.first_name, s.id)
        from public.profiles s
        where s.org_id = _org_id and s.id = any (pg_catalog.array_agg(held.profile_id))) as people,
      (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', e.id, 'group', e.group_id, 'title', e.title, 'repeats', e.recurrence_frequency is not null,
          'next', (select f.fact from facts f where f.event_id = e.id and f.is_next)))
        from public.events e
        where e.org_id = _org_id and e.id = any (pg_catalog.array_agg(held.event_id))) as events,
      (select coalesce(pg_catalog.jsonb_agg(f.fact), '[]')
        from facts f
        where not f.is_next and f.event_id = any (pg_catalog.array_agg(held.event_id))) as dates
    from held
    left join coming g on g.change_id = held.change_id
    group by held.host_id
  ) mine on mine.host_id = p.id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
  order by p.id;
end;
$$;

comment on function public.event_answer_claim(uuid, text, timestamptz, integer, uuid[]) is
  'Claims what at most _limit hosts of one church are due to hear, each, or daily from before _before, and returns one row a host: their switches, the changes, and the names, events and dates those speak of. Drops what no longer holds; a host left with nothing still has a row, with no changes, so no row means no host is due. _skip_hosts are left alone: the ones this firing already handed back. A newer answer waits while an older one by the same person to the same event is claimed. A claim over 10 minutes old is claimed again, marked pushed when its push may have gone. A host whose daily summary went since _before is left for the next day. Returns no note, food need or answer to a question. Tenant anchor: the _org_id predicate on every row. service_role only.';

create function public.event_answer_stamp(
  _org_id uuid, _host_id uuid, _notice_id uuid, _change_ids bigint[], _is_push boolean) returns boolean
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _n integer;
begin
  update public.event_answer_tells t
     set notice_id = _notice_id,
         pushed_at = case when _is_push then pg_catalog.now() else t.pushed_at end
   where t.org_id = _org_id and t.host_id = _host_id and t.change_id = any (_change_ids) and t.settled_at is null;
  get diagnostics _n = row_count;
  return _n = pg_catalog.cardinality(_change_ids);
end;
$$;

comment on function public.event_answer_stamp(uuid, uuid, uuid, bigint[], boolean) is
  'Ties what one notice tells to it before it goes, and marks it pushed when it is about to be. False when part of it is gone, and then the notice must not go. Tenant anchor: the _org_id predicate. service_role only.';

create function public.event_answer_settle(
  _org_id uuid, _notice_id uuid, _payload jsonb default null, _expires_at timestamptz default null) returns boolean
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _host uuid;
begin
  select t.host_id into _host
  from public.event_answer_tells t
  where t.org_id = _org_id and t.notice_id = _notice_id
  limit 1;
  if not found then
    return false;
  end if;
  if _payload is not null and _expires_at > pg_catalog.now() then
    insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, expires_at, answer_notice_id)
    values (_org_id, _host, _payload, 'event-answers/' || _notice_id, _expires_at, _notice_id)
    on conflict (idempotency_key) do nothing;
  end if;
  update public.event_answer_tells t
     set settled_at = coalesce(t.settled_at, pg_catalog.now())
   where t.org_id = _org_id and t.notice_id = _notice_id;
  return true;
end;
$$;

comment on function public.event_answer_settle(uuid, uuid, jsonb, timestamptz) is
  'Marks a notice told, and in the same step queues its email when it goes by one, so it can never be queued twice or told without it. False when nothing of the notice is left. Tenant anchor: the _org_id predicate; the email goes to the host the rows name. service_role only.';

create function public.event_answer_release(_org_id uuid, _notice_id uuid) returns void
  language sql volatile security invoker set search_path = ''
as $$
  update public.event_answer_tells t
     set claimed_at = null, notice_id = null, pushed_at = null
   where t.org_id = _org_id and t.notice_id = _notice_id and t.settled_at is null;
$$;

comment on function public.event_answer_release(uuid, uuid) is
  'Hands a notice back for a later firing, when nothing of it was sent. Tenant anchor: the _org_id predicate. service_role only.';

create function public.event_answer_drop(_org_id uuid, _host_id uuid, _change_ids bigint[]) returns void
  language sql volatile security invoker set search_path = ''
as $$
  delete from public.event_answer_tells t
  where t.org_id = _org_id and t.host_id = _host_id and t.change_id = any (_change_ids) and t.settled_at is null;
$$;

comment on function public.event_answer_drop(uuid, uuid, bigint[]) is
  'Drops changes that come to nothing for a host: an answer back where it was, or one they know. Tenant anchor: the _org_id predicate. service_role only.';

create function public.event_answer_email_take_back(_org_id uuid, _before timestamptz) returns integer
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _notices uuid[];
begin
  with gone as (
    delete from public.queued_emails q
    where q.org_id = _org_id and q.answer_notice_id is not null
      and q.attempts = 0 and q.claimed_at is null and q.created_at < _before
      and exists (
        select 1 from public.event_answer_tells t
        where t.org_id = _org_id and t.notice_id = q.answer_notice_id and t.mode = 'daily')
    returning q.answer_notice_id
  )
  select pg_catalog.array_agg(g.answer_notice_id) into _notices from gone g;
  perform public.event_answer_reopen(_org_id, _notices);
  return coalesce(pg_catalog.cardinality(_notices), 0);
end;
$$;

comment on function public.event_answer_email_take_back(uuid, timestamptz) is
  'Takes back the daily summaries from before _before that still wait in the queue and were never tried, so the next one covers both days. Returns how many. Tenant anchor: the _org_id predicate on every row. service_role only.';

create function public.event_answer_emails_prune(_org_id uuid) returns integer
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _stale uuid[];
  _untried uuid[];
begin
  _stale := array(
    select q.answer_notice_id
    from public.queued_emails q
    left join public.notification_choices h on h.profile_id = q.profile_id and h.org_id = _org_id
    where q.org_id = _org_id and q.answer_notice_id is not null and q.claimed_at is null
      and (not coalesce(h.email_answers, false) or exists (
        select 1
        from public.event_answer_tells t
        join public.event_answer_changes c on c.id = t.change_id and c.org_id = _org_id
        where t.org_id = _org_id and t.notice_id = q.answer_notice_id
          and not public.event_answer_holds(_org_id, t.host_id, t.mode, c.event_id, c.profile_id, c.occurrence_date))));
  if _stale = '{}' then
    return 0;
  end if;
  with gone as (
    delete from public.queued_emails q
    where q.org_id = _org_id and q.answer_notice_id = any (_stale) and q.claimed_at is null
    returning q.answer_notice_id, q.attempts
  )
  select coalesce(pg_catalog.array_agg(g.answer_notice_id) filter (where g.attempts = 0), '{}') into _untried from gone g;
  -- One Resend was asked to send may have gone, so it is not told again.
  perform public.event_answer_reopen(_org_id, _untried);
  return pg_catalog.cardinality(_stale);
end;
$$;

comment on function public.event_answer_emails_prune(uuid) is
  'Internal: takes back one church''s waiting emails about answers that say something that no longer holds, and makes the rest of what they said due again. Returns how many. Tenant anchor: the _org_id predicate on every row. Called by queued_event_emails_prune(). service_role only.';

-- As before, and the emails about answers with it.
create or replace function public.queued_event_emails_prune(_org_id uuid) returns integer
  language sql security invoker set search_path = ''
as $$
  with gone as (
    delete from public.queued_emails q
    where q.org_id = _org_id
      and q.event_id is not null
      and not exists (
        select 1
        from public.event_date_facts(q.event_id, q.event_date) f
        join public.events e on e.id = q.event_id and e.org_id = _org_id
        join public.profiles p on p.id = q.profile_id and p.org_id = _org_id
        join public.group_members gm
          on gm.org_id = _org_id and gm.group_id = f.group_id and gm.profile_id = p.id
        left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id
        left join public.rsvps own
          on own.org_id = _org_id and own.event_id = q.event_id
         and own.occurrence_date = q.event_date and own.user_id = p.id
        where f.org_id = _org_id
          and f.is_held and f.starts_at > pg_catalog.now()
          and e.reminder_days_before > 0
          and p.role <> 'pending'
          and not exists (
            select 1 from public.group_settings s
            where s.org_id = _org_id and s.group_id = f.group_id and not s.event_reminders_enabled)
          and case q.event_message
                when 'reminder' then coalesce(h.email_reminders, false)
                  and own.status in ('yes', 'maybe') and own.waiting_order is null
                when 'request' then coalesce(h.email_requests, false) and own.status is null
                  and not exists (
                    select 1 from public.event_series_answers a
                    where a.org_id = _org_id and a.event_id = q.event_id and a.profile_id = p.id)
                else coalesce(h.email_requests, false)
              end
          and ((q.event_message = 'reminder' and coalesce(pg_catalog.cardinality(q.event_about), 0) = 0)
               or (f.rsvps_on and (f.reply_by is null or f.reply_by > pg_catalog.now())))
          and not exists (
            select 1
            from pg_catalog.unnest(q.event_about) as named(id)
            where not exists (
              select 1
              from public.profiles s
              join public.group_members sm
                on sm.org_id = _org_id and sm.group_id = f.group_id and sm.profile_id = s.id
              where s.id = named.id and s.org_id = _org_id
                and not s.has_login and s.role <> 'pending' and s.family_id = p.family_id
                and not exists (
                  select 1 from public.rsvps r
                  where r.org_id = _org_id and r.event_id = q.event_id
                    and r.occurrence_date = q.event_date and r.user_id = s.id)
                and not exists (
                  select 1 from public.event_series_answers a
                  where a.org_id = _org_id and a.event_id = q.event_id and a.profile_id = s.id)))
      )
    returning 1
  )
  select count(*)::integer + public.event_answer_emails_prune(_org_id) from gone;
$$;

-- The totals under a date in the daily email, by the rules of
-- event_reply_counts(), event_head_count_totals() and the attendee list, which
-- all answer for the signed-in person.
create function public.event_answer_totals(_org_id uuid, _event_id uuid, _date date)
  returns table (going integer, maybe integer, cant_go integer, no_reply integer, adults integer, kids integer)
  language sql stable security invoker set search_path = ''
as $$
  with event as (
    select e.id, e.group_id, e.ask_head_counts, e.allow_others
    from public.events e
    where e.id = _event_id and e.org_id = _org_id and e.series_id is null
  ),
  answers as (
    select r.user_id, r.status, r.waiting_order
    from public.rsvps r
    where r.org_id = _org_id and r.event_id = _event_id and r.occurrence_date = _date
  ),
  people as (
    select g.profile_id, g.family_id, g.is_child from event, public.event_going_people(_event_id, _date) g
  ),
  others as (
    select coalesce(sum(c.others_adults), 0) as adults, coalesce(sum(c.others_kids), 0) as kids
    from event
    join public.event_answer_counts c on c.org_id = _org_id and c.event_id = event.id and c.occurrence_date = _date
    where event.allow_others and exists (
      select 1 from people g
      where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                 else g.family_id = c.family_id end)
  )
  select
    (select count(*) from answers a where a.status = 'yes' and a.waiting_order is null)::integer,
    (select count(*) from answers a where a.status = 'maybe')::integer,
    (select count(*) from answers a where a.status = 'no')::integer,
    (select count(*)
     from public.group_members gm
     join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
     where gm.org_id = _org_id and gm.group_id = event.group_id and p.role <> 'pending'
       and not exists (select 1 from answers a where a.user_id = p.id))::integer,
    case when event.ask_head_counts then
      ((select count(*) from people g where not g.is_child) + others.adults)::integer end,
    case when event.ask_head_counts then
      ((select count(*) from people g where g.is_child) + others.kids)::integer end
  from event, others;
$$;

comment on function public.event_answer_totals(uuid, uuid, date) is
  'How many people are Going, Maybe, Can''t go and without a reply on one date, as the attendee list counts them, and the adults and kids when the event asks for head counts, else null. The waiting list adds nothing. Tenant anchor: the events row, whose org must equal _org_id, and the _org_id predicate on every other row. service_role only.';

-- ── How long it is kept ─────────────────────────────────────────────────────
create function public.event_last_date(_event_id uuid) returns date
  language sql stable set search_path = ''
as $$
  select case
    when s.frequency is not null and (s.end_mode is distinct from 'until' or s.until_at is null)
         and s.end_mode is distinct from 'count' then null
    else greatest(
      (s.first_at + s.step * (case
        when s.frequency is null then 0
        when s.end_mode = 'count' then greatest(coalesce(s.dates, 1), 1) - 1
        -- One less when a short month or the time of day puts the last step past the end.
        else s.steps - case when s.first_at + s.step * s.steps > s.until_at then 1 else 0 end
      end))::date,
      (select max((d.start_time at time zone s.timezone)::date)
       from public.events d where d.series_id = s.id and d.org_id = s.org_id and not d.is_cancelled))
    end
  from (
    select b.*,
      pg_catalog.make_interval(
        days => case b.frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * b.every,
        months => case b.frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * b.every) as step,
      greatest(0, case when b.frequency in ('daily', 'weekly')
        then (b.until_at::date - b.first_at::date) / (case b.frequency when 'daily' then 1 else 7 end * b.every)
        else ((extract(year from b.until_at) * 12 + extract(month from b.until_at))
              - (extract(year from b.first_at) * 12 + extract(month from b.first_at)))::integer
             / (case b.frequency when 'yearly' then 12 else 1 end * b.every) end) as steps
    from (
      select e.id, e.org_id, o.timezone, e.start_time at time zone o.timezone as first_at,
        e.recurrence_frequency as frequency, greatest(e.recurrence_interval, 1) as every,
        e.recurrence_end_mode as end_mode, e.recurrence_count as dates,
        e.recurrence_until at time zone o.timezone as until_at
      from public.events e
      join public.organizations o on o.id = e.org_id
      where e.id = _event_id
    ) b
  ) s;
$$;

comment on function public.event_last_date(uuid) is
  'Internal: the last day an event falls on, dates edited on their own included; null for one that repeats with no end.';

create function public.event_answer_changes_prune(_org_id uuid, _before date, _limit integer) returns integer
  language sql security invoker set search_path = ''
as $$
  with over as materialized (
    select v.event_id
    from (
      select distinct c.event_id from public.event_answer_changes c
      where c.org_id = _org_id and c.occurrence_date is null
    ) v
    where public.event_last_date(v.event_id) < _before
  ),
  doomed as (
    select c.id
    from public.event_answer_changes c
    where c.org_id = _org_id
      and (c.occurrence_date < _before
           or (c.occurrence_date is null and c.event_id in (select o.event_id from over o)))
    order by c.id
    limit _limit
  ),
  gone as (
    delete from public.event_answer_changes c
    using doomed d
    where c.org_id = _org_id and c.id = d.id
    returning 1
  )
  select count(*)::integer from gone;
$$;

comment on function public.event_answer_changes_prune(uuid, date, integer) is
  'Deletes at most _limit of one church''s changed answers, and who was told, whose date is before _before; those for every date once the event''s last date is. Returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';

-- ── Who can call what ───────────────────────────────────────────────────────
revoke execute on function
  public.event_answer_reachable(uuid, uuid),
  public.event_answer_log(uuid, uuid, date, uuid, uuid, jsonb, boolean),
  public.event_answer_states(uuid, date, uuid[]),
  public.rsvps_log_move_in(),
  public.event_answer_tells_pause(),
  public.event_answer_tells_gone(),
  public.event_answer_reopen(uuid, uuid[]),
  public.event_answer_holds(uuid, uuid, text, uuid, uuid, date),
  public.event_answer_claim(uuid, text, timestamptz, integer, uuid[]),
  public.event_answer_stamp(uuid, uuid, uuid, bigint[], boolean),
  public.event_answer_settle(uuid, uuid, jsonb, timestamptz),
  public.event_answer_release(uuid, uuid),
  public.event_answer_drop(uuid, uuid, bigint[]),
  public.event_answer_email_take_back(uuid, timestamptz),
  public.event_answer_emails_prune(uuid),
  public.event_answer_totals(uuid, uuid, date),
  public.event_last_date(uuid),
  public.event_answer_changes_prune(uuid, date, integer)
  from public, anon, authenticated;
grant execute on function
  public.event_answer_reopen(uuid, uuid[]),
  public.event_answer_holds(uuid, uuid, text, uuid, uuid, date),
  public.event_answer_claim(uuid, text, timestamptz, integer, uuid[]),
  public.event_answer_stamp(uuid, uuid, uuid, bigint[], boolean),
  public.event_answer_settle(uuid, uuid, jsonb, timestamptz),
  public.event_answer_release(uuid, uuid),
  public.event_answer_drop(uuid, uuid, bigint[]),
  public.event_answer_email_take_back(uuid, timestamptz),
  public.event_answer_emails_prune(uuid),
  public.event_answer_totals(uuid, uuid, date),
  public.event_last_date(uuid),
  public.event_answer_changes_prune(uuid, date, integer)
  to service_role;

revoke execute on function
  public.event_answer_save_start(uuid, date, uuid[]),
  public.event_answer_save_end(),
  public.event_answer_choice_set(uuid, text)
  from public, anon;
grant execute on function
  public.event_answer_save_start(uuid, date, uuid[]),
  public.event_answer_save_end(),
  public.event_answer_choice_set(uuid, text)
  to authenticated;
