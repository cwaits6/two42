-- One answer for every date of a repeating event. What a household says for
-- every date is stored apart, in the event_series_* tables, and written onto
-- each date that has not ended as ordinary rows marked from_series. So every
-- list, total, reminder and waiting list reads it with no change, an app
-- version that knows none of this shows it too, and a date that has ended keeps
-- what it had because nothing writes to it again. Additive: every function
-- keeps its signature.

-- ── What is said for every date ─────────────────────────────────────────────
create table public.event_series_answers (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  group_id uuid not null,
  profile_id uuid not null,
  status text not null constraint event_series_answers_status_check check (status in ('yes', 'no')),
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id),
  constraint event_series_answers_org_key unique (event_id, profile_id, org_id),
  constraint event_series_answers_event_fkey
    foreign key (event_id, org_id, group_id)
    references public.events (id, org_id, group_id) on delete cascade,
  constraint event_series_answers_member_fkey
    foreign key (group_id, profile_id, org_id)
    references public.group_members (group_id, profile_id, org_id) on delete cascade,
  constraint event_series_answers_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_series_answers_org_id_idx on public.event_series_answers (org_id);
create index event_series_answers_profile_idx on public.event_series_answers (profile_id, org_id);
create index event_series_answers_member_idx on public.event_series_answers (group_id, profile_id, org_id);

comment on table public.event_series_answers is
  'One person''s answer for every date of a repeating event, Going or Can''t go, on the event''s root row. Leaving the group deletes it. Written only by rsvp_set_every_date() and member_without_account_link_confirm(); event_series_apply() copies it to rsvps. The household reads the status, so what else a person said is kept in the tables beside it.';
comment on column public.event_series_answers.created_at is
  'When this person last went from no answer or Can''t go to this one: their place in line on a date added later. People saved together share it.';

create table public.event_series_food_needs (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  profile_id uuid not null,
  food_needs text constraint event_series_food_needs_check
    check (btrim(food_needs) <> '' and char_length(food_needs) <= 500),
  primary key (event_id, profile_id),
  constraint event_series_food_needs_answer_fkey
    foreign key (event_id, profile_id, org_id)
    references public.event_series_answers (event_id, profile_id, org_id) on delete cascade
);

create index event_series_food_needs_org_id_idx on public.event_series_food_needs (org_id);

comment on table public.event_series_food_needs is
  'One person''s food needs for every date. Null means they saved the field empty. Gone with their answer for every date.';

create table public.event_series_choice_answers (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  question_id uuid not null,
  choice_id uuid not null,
  profile_id uuid not null,
  primary key (question_id, profile_id),
  constraint event_series_choice_answers_question_fkey
    foreign key (question_id, event_id, org_id)
    references public.event_questions (id, event_id, org_id) on delete cascade,
  constraint event_series_choice_answers_choice_fkey
    foreign key (choice_id, question_id, org_id)
    references public.event_question_choices (id, question_id, org_id) on delete cascade,
  constraint event_series_choice_answers_answer_fkey
    foreign key (event_id, profile_id, org_id)
    references public.event_series_answers (event_id, profile_id, org_id) on delete cascade
);

create index event_series_choice_answers_org_id_idx on public.event_series_choice_answers (org_id);
create index event_series_choice_answers_choice_idx on public.event_series_choice_answers (choice_id, question_id, org_id);
create index event_series_choice_answers_answer_idx on public.event_series_choice_answers (event_id, profile_id, org_id);

comment on table public.event_series_choice_answers is
  'One person''s choice for a "Choose one" question on every date. Gone with their answer for every date.';

create table public.event_series_counts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  family_id uuid,
  profile_id uuid,
  others_adults smallint not null default 0
    constraint event_series_counts_others_adults_check check (others_adults between 0 and 9),
  others_kids smallint not null default 0
    constraint event_series_counts_others_kids_check check (others_kids between 0 and 9),
  childcare_kids smallint not null default 0
    constraint event_series_counts_childcare_kids_check check (childcare_kids >= 0),
  constraint event_series_counts_one_holder check ((family_id is null) <> (profile_id is null)),
  constraint event_series_counts_id_org_key unique (id, org_id),
  constraint event_series_counts_household_key unique (event_id, family_id),
  constraint event_series_counts_person_key unique (event_id, profile_id),
  constraint event_series_counts_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_series_counts_family_fkey
    foreign key (family_id, org_id) references public.family_units (id, org_id) on delete cascade,
  constraint event_series_counts_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_series_counts_org_id_idx on public.event_series_counts (org_id);
create index event_series_counts_family_id_idx on public.event_series_counts (family_id, org_id);
create index event_series_counts_profile_id_idx on public.event_series_counts (profile_id, org_id);

comment on table public.event_series_counts is
  'Others coming and childcare for every date, one row per household, or per person with no household. Lives only while someone it covers is Going to every date.';

create table public.event_series_others_choices (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  counts_id uuid not null,
  question_id uuid not null,
  choice_id uuid not null,
  people smallint not null constraint event_series_others_choices_people_check check (people between 1 and 9),
  primary key (counts_id, choice_id),
  constraint event_series_others_choices_counts_fkey
    foreign key (counts_id, org_id) references public.event_series_counts (id, org_id) on delete cascade,
  constraint event_series_others_choices_choice_fkey
    foreign key (choice_id, question_id, org_id)
    references public.event_question_choices (id, question_id, org_id) on delete cascade
);

create index event_series_others_choices_org_id_idx on public.event_series_others_choices (org_id);
create index event_series_others_choices_choice_idx on public.event_series_others_choices (choice_id, question_id, org_id);

comment on table public.event_series_others_choices is
  'How many of a household''s others coming have each choice on every date, under its event_series_counts row and gone with it.';

create table public.event_series_notes (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  profile_id uuid not null,
  note text not null constraint event_series_notes_note_check
    check (btrim(note) <> '' and char_length(note) <= 500),
  primary key (event_id, profile_id),
  constraint event_series_notes_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_series_notes_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_series_notes_org_id_idx on public.event_series_notes (org_id);
create index event_series_notes_profile_id_idx on public.event_series_notes (profile_id, org_id);

comment on table public.event_series_notes is
  'A writer''s note to the hosts for every date. The writer may have no answer for every date. Gone when nobody in event_series_written_for is left for them.';

create table public.event_series_short_answers (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  question_id uuid not null,
  profile_id uuid not null,
  answer text not null constraint event_series_short_answers_answer_check
    check (btrim(answer) <> '' and char_length(answer) <= 200),
  primary key (question_id, profile_id),
  constraint event_series_short_answers_question_fkey
    foreign key (question_id, event_id, org_id)
    references public.event_questions (id, event_id, org_id) on delete cascade,
  constraint event_series_short_answers_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_series_short_answers_org_id_idx on public.event_series_short_answers (org_id);
create index event_series_short_answers_event_idx on public.event_series_short_answers (event_id, org_id);
create index event_series_short_answers_profile_id_idx on public.event_series_short_answers (profile_id, org_id);

comment on table public.event_series_short_answers is
  'A writer''s answers to short-answer questions for every date. Written and gone with event_series_notes.';

create table public.event_series_written_for (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  group_id uuid not null,
  writer_id uuid not null,
  profile_id uuid not null,
  primary key (event_id, writer_id, profile_id),
  constraint event_series_written_for_event_fkey
    foreign key (event_id, org_id, group_id)
    references public.events (id, org_id, group_id) on delete cascade,
  constraint event_series_written_for_writer_fkey
    foreign key (group_id, writer_id, org_id)
    references public.group_members (group_id, profile_id, org_id) on delete cascade,
  constraint event_series_written_for_answer_fkey
    foreign key (event_id, profile_id, org_id)
    references public.event_series_answers (event_id, profile_id, org_id) on delete cascade
);

create index event_series_written_for_org_id_idx on public.event_series_written_for (org_id);
create index event_series_written_for_writer_idx on public.event_series_written_for (group_id, writer_id, org_id);
create index event_series_written_for_answer_idx on public.event_series_written_for (event_id, profile_id, org_id);

comment on table public.event_series_written_for is
  'The people Going to every date whom a writer''s note and short answers were written for. The last row to go takes those words along, so they end with the answers they were for, or when the writer leaves the group.';

-- ── The marks on a date ─────────────────────────────────────────────────────
alter table public.event_answer_notes add column from_series boolean not null default false;
alter table public.event_short_answers add column from_series boolean not null default false;
alter table public.event_answer_counts add column series_childcare smallint
  constraint event_answer_counts_series_childcare_check check (series_childcare >= 0);

comment on column public.event_answer_notes.from_series is
  'Copied from the writer''s note for every date. Set by event_words_mark() only.';
comment on column public.event_short_answers.from_series is
  'Copied from the writer''s short answers for every date. Set by event_words_mark() only.';
comment on column public.event_answer_counts.series_childcare is
  'The childcare for every date this date goes back to as waiting kids get spots. Null once the household gave the date its own childcare or others'' kids, or never answered for every date.';
comment on column public.rsvps.from_series is
  'The answer was filled in from the person''s answer for every date. Written by rsvps_admit() only: what a writer sends is ignored.';

-- Every total, spot and fill reads one date of one event.
create index rsvps_event_date_idx on public.rsvps (event_id, occurrence_date);

-- ── Who reads ───────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['event_series_answers', 'event_series_food_needs', 'event_series_choice_answers',
    'event_series_counts', 'event_series_others_choices', 'event_series_notes', 'event_series_short_answers',
    'event_series_written_for'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format($p$create policy "org isolation" on public.%I
      as restrictive for all to anon, authenticated
      using (org_id = (select public.app_request_org_id()))
      with check (org_id = (select public.app_request_org_id()))$p$, t);
  end loop;
  foreach t in array array['event_series_food_needs', 'event_series_choice_answers',
    'event_series_notes', 'event_series_short_answers'] loop
    execute format($p$create policy "People read their own, hosts read all" on public.%1$I
      for select to authenticated
      using (
        org_id = (select public.app_request_org_id())
        and exists (
          select 1 from public.events e
          where e.id = %1$I.event_id and e.org_id = %1$I.org_id
            and (%1$I.profile_id = (select auth.uid()) or (select public.can_manage_event(e.id)))
        )
      )$p$, t);
  end loop;
end $$;

create policy "Members read the answers they may see" on public.event_series_answers
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = event_series_answers.event_id
        and e.org_id = event_series_answers.org_id
        and (
          event_series_answers.profile_id = (select auth.uid())
          or (event_series_answers.status = 'yes' and e.show_attendee_list)
          or event_series_answers.profile_id = any ((select public.my_household_profile_ids(e.group_id))::uuid[])
          or (select public.can_manage_event(e.id))
        )
    )
  );

create policy "Households read their own counts" on public.event_series_counts
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = event_series_counts.event_id and e.org_id = event_series_counts.org_id
    )
    and (
      family_id = (select public.current_family_id())
      or profile_id = (select auth.uid())
    )
  );

create policy "Households read their own others' choices" on public.event_series_others_choices
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_series_counts c
      where c.id = event_series_others_choices.counts_id and c.org_id = event_series_others_choices.org_id
    )
  );

create policy "Writers read their own, hosts read all" on public.event_series_written_for
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.events e
      where e.id = event_series_written_for.event_id and e.org_id = event_series_written_for.org_id
        and (event_series_written_for.writer_id = (select auth.uid()) or (select public.can_manage_event(e.id)))
    )
  );

create function public.my_household_every_date(_event_ids uuid[])
  returns table (event_id uuid, profile_id uuid, first_name text, status text)
  language sql stable security definer set search_path = ''
as $$
  select a.event_id, a.profile_id, coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), p.first_name), a.status
  from public.events e
  join public.event_series_answers a on a.event_id = e.id and a.org_id = e.org_id
  join public.profiles p on p.id = a.profile_id and p.org_id = e.org_id
  where e.id = any (_event_ids)
    and e.org_id = public.app_request_org_id()
    and a.profile_id = any (public.my_household_profile_ids(e.group_id));
$$;

comment on function public.my_household_every_date(uuid[]) is
  'What the caller and the people of their household answered for every date of these events: the status and a first name, nothing else they said. SECURITY DEFINER because the profiles policy may hide a household member''s row. Tenant anchor: the events row, whose org must equal app_request_org_id(), and my_household_profile_ids() of its group, empty for anyone who is not an active member.';

-- ── Which dates an event has ────────────────────────────────────────────────
create function public.event_date_times(_event_id uuid, _occurrence_date date)
  returns table (starts_at timestamptz, ends_at timestamptz, is_open boolean)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select t.starts_at, t.ends_at,
      e.recurrence_frequency is not null and t.is_held and t.rsvps_on and t.ends_at > pg_catalog.now()
    from public.events e
    cross join lateral (
      select f.starts_at, f.is_held, f.rsvps_on,
        -- With no end, the 2 hours of DEFAULT_EVENT_DURATION_MS in lib/meetings.ts.
        case when x.id is not null then coalesce(x.end_time, x.start_time + interval '2 hours')
             else f.starts_at + coalesce(e.end_time - e.start_time, interval '2 hours') end as ends_at
      from public.event_date_facts(_event_id, _occurrence_date) f
      left join public.events x on x.id = f.edited_id and x.org_id = f.org_id
    ) t
    where e.id = _event_id;
end;
$$;

comment on function public.event_date_times(uuid, date) is
  'Internal: when one date of an event starts and ends, and whether an answer for every date fills it: it is held, asks for RSVPs and has not ended, by its own times when edited on its own. Never open on an event that does not repeat.';

-- The same dates as expandOccurrences() in lib/recurrence.ts: from the first
-- one that has not ended, 2 years ahead and at most 500 of them.
create function public.event_open_dates(_event_id uuid)
  returns table (occurrence_date date, starts_at timestamptz)
  language sql stable set search_path = ''
as $$
  with series as (
    select e.id, e.org_id, o.timezone, e.start_time at time zone o.timezone as first_at,
      e.recurrence_frequency as frequency, greatest(e.recurrence_interval, 1) as every,
      e.recurrence_end_mode as end_mode, coalesce(e.recurrence_count, 1) as dates,
      extract(epoch from pg_catalog.now() - e.start_time) as elapsed,
      extract(epoch from coalesce(e.end_time - e.start_time, interval '2 hours')) as lasts,
      86400 * greatest(e.recurrence_interval, 1) * case e.recurrence_frequency
        when 'daily' then 1 when 'weekly' then 7 when 'monthly' then 30.44 else 365.25 end as step
    from public.events e
    join public.organizations o on o.id = e.org_id
    where e.id = _event_id and e.series_id is null and e.recurrence_frequency is not null
  ),
  days as (
    select (s.first_at + pg_catalog.make_interval(
        days => case s.frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * s.every * n,
        months => case s.frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * s.every * n))::date as day
    from series s
    cross join lateral pg_catalog.generate_series(
      greatest(0, pg_catalog.floor((s.elapsed - s.lasts) / s.step)::integer - 1),
      case when s.end_mode = 'count' then s.dates - 1
           else greatest(0, pg_catalog.floor(s.elapsed / s.step)::integer - 1) + 499 end) n
    where s.first_at + pg_catalog.make_interval(secs => s.step * (n - 4)::double precision)
      <= (pg_catalog.now() + interval '730 days') at time zone s.timezone
    union
    select (coalesce(d.series_occurrence_date, d.start_time) at time zone s.timezone)::date
    from series s
    join public.events d on d.series_id = s.id and d.org_id = s.org_id
  )
  select days.day, t.starts_at
  from days
  cross join lateral public.event_date_times(_event_id, days.day) t
  where t.is_open and (t.starts_at <= pg_catalog.now() + interval '730 days' or exists (
    select 1 from public.event_date_facts(_event_id, days.day) f where f.edited_id is not null));
$$;

comment on function public.event_open_dates(uuid) is
  'Internal: the dates of a repeating event that an answer for every date fills now. Which days those are is event_date_facts()''s rule; this only lists the candidates.';

-- ── Locks ───────────────────────────────────────────────────────────────────
-- Deleting an event or a church takes no advisory locks: with the event gone
-- nobody can answer, and one lock for each of its dates could run out of them.
create or replace function public.event_date_lock(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = _event_id for share;
  if found then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('public.event_answer_counts:' || _event_id || ':' || _occurrence_date), 0);
  end if;
end;
$$;

create function public.event_series_lock(_event_id uuid)
  returns void
  language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.events e where e.id = _event_id for share;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('public.event_series:' || _event_id), 1);
end;
$$;

comment on function public.event_series_lock(uuid) is
  'Internal: one save or fill for every date of an event at a time. Taken after profiles and group_members and before any date.';

-- Before any date: whoever ends an answer for every date holds it first and
-- then takes the dates.
create function public.event_series_hold(_event_id uuid, _profile_ids uuid[])
  returns void
  language plpgsql volatile set search_path = ''
as $$
begin
  perform 1 from public.event_series_answers a
  where a.event_id = _event_id and a.profile_id = any (_profile_ids)
  order by a.profile_id
  for key share;
  perform 1 from public.event_series_written_for w
  where w.event_id = _event_id and w.profile_id = any (_profile_ids)
  order by w.writer_id, w.profile_id
  for key share;
end;
$$;

comment on function public.event_series_hold(uuid, uuid[]) is
  'Internal: keeps these people''s answers for every date from ending until the transaction does, so a date is never filled from one that is going.';

-- ── Writing it onto the dates ───────────────────────────────────────────────
create function public.event_series_apply(
  _event_id uuid, _dates date[], _people uuid[], _mode text, _writer uuid default null)
  returns date[]
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _event record;
  _going uuid[];
  -- One entry for each household on each date it is written to, all in step:
  -- whether the date takes its counts for every date, how many others those
  -- bring, their row, and the date's own, by an id made here when it has none.
  -- Joined by id: the planner takes these lists for a handful of rows, and a
  -- household has no index to be found by.
  _homes uuid[];
  _days date[];
  _takes boolean[];
  _others integer[];
  _every_ids uuid[];
  _held_ids uuid[];
  _is_held boolean[];
  _refused date[] := '{}';
  _slice record;
  _no_room uuid[];
  _date date;
  _word_days date[];
  _word_writers uuid[];
  _mark text := coalesce(pg_catalog.current_setting('app.event_series_write', true), '');
begin
  foreach _date in array _dates loop
    perform public.event_date_lock(_event_id, _date);
  end loop;
  select e.org_id, e.spot_limit into _event
  from public.events e
  where e.id = _event_id;

  _going := array(
    select a.profile_id from public.event_series_answers a
    where a.org_id = _event.org_id and a.event_id = _event_id and a.profile_id = any (_people) and a.status = 'yes');

  with homes as (
    select coalesce(p.family_id, p.id) as home, pg_catalog.array_agg(p.id) as people, bool_or(p.id = any (_going)) as goes
    from public.profiles p
    where p.org_id = _event.org_id and p.id = any (_people)
    group by 1
  ),
  written as (
    select h.home, d.day, s.id as every_id, c.id as held_id, h.goes,
      coalesce(s.others_adults + s.others_kids, 0) as others
    from homes h
    cross join pg_catalog.unnest(_dates) as d (day)
    left join public.event_series_counts s
      on s.org_id = _event.org_id and s.event_id = _event_id and coalesce(s.family_id, s.profile_id) = h.home
    left join public.event_answer_counts c
      on c.org_id = _event.org_id and c.event_id = _event_id and c.occurrence_date = d.day
     and coalesce(c.family_id, c.profile_id) = h.home
    where case _mode
      when 'missing' then (
        select count(*) from public.rsvps r
        where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = d.day and r.user_id = any (h.people)
      ) < pg_catalog.cardinality(h.people)
      when 'paused' then exists (
        select 1 from public.event_yes_people(_event_id, d.day) y where y.profile_id = any (h.people))
      else true end
  ),
  counted as (
    select w.home, w.day, w.others, w.every_id, w.held_id,
      case _mode
        when 'missing' then w.held_id is null and w.every_id is not null and w.goes
        when 'clear' then not exists (
          select 1 from public.event_yes_people(_event_id, w.day) y
          where coalesce(y.family_id, y.profile_id) = w.home and not y.from_series and y.profile_id <> all (_people))
        else w.goes end as takes
    from written w
  )
  select pg_catalog.array_agg(w.home order by w.day, w.home), pg_catalog.array_agg(w.day order by w.day, w.home),
         pg_catalog.array_agg(w.takes order by w.day, w.home),
         pg_catalog.array_agg(w.others order by w.day, w.home),
         pg_catalog.array_agg(w.every_id order by w.day, w.home),
         pg_catalog.array_agg(coalesce(w.held_id, pg_catalog.gen_random_uuid()) order by w.day, w.home),
         pg_catalog.array_agg(w.held_id is not null order by w.day, w.home)
    into _homes, _days, _takes, _others, _every_ids, _held_ids, _is_held
  from counted w;
  if _homes is null then
    return '{}';
  end if;

  -- An answer that is replaced takes along what its person said with it.
  if _mode <> 'missing' then
    delete from public.event_answer_notes n
    using public.rsvps r
    where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = any (_dates)
      and r.user_id = any (_people) and not r.from_series
      and n.org_id = r.org_id and n.event_id = r.event_id and n.occurrence_date = r.occurrence_date
      and n.profile_id = r.user_id and not n.from_series;
    delete from public.event_short_answers a
    using public.rsvps r
    where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = any (_dates)
      and r.user_id = any (_people) and not r.from_series
      and a.org_id = r.org_id and a.event_id = r.event_id and a.occurrence_date = r.occurrence_date
      and a.profile_id = r.user_id and not a.from_series;
    delete from public.event_answer_food_needs f
    using public.rsvps r
    where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = any (_dates)
      and r.user_id = any (_people) and ((_mode = 'clear' and not r.from_series) or r.user_id <> all (_going))
      and f.org_id = r.org_id and f.event_id = r.event_id and f.occurrence_date = r.occurrence_date and f.profile_id = r.user_id;
    delete from public.event_choice_answers a
    using public.rsvps r
    where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = any (_dates)
      and r.user_id = any (_people) and ((_mode = 'clear' and not r.from_series) or r.user_id <> all (_going))
      and a.org_id = r.org_id and a.event_id = r.event_id and a.occurrence_date = r.occurrence_date and a.profile_id = r.user_id;
  end if;

  perform pg_catalog.set_config('app.event_series_write', 'series', true);

  -- One statement for everyone on a date with a limit, so event_place_answers()
  -- weighs each household's people together, with the counts the date takes, in
  -- the order they answered. Without a limit nothing is weighed.
  for _slice in
    select min(w.day) as day, pg_catalog.array_agg(w.home) as homes, pg_catalog.array_agg(w.day) as days,
           case when _event.spot_limit is not null
                then pg_catalog.jsonb_object_agg(w.home, w.others) filter (where w.takes) end as others
    from unnest(_homes, _days, _takes, _others) as w (home, day, takes, others)
    group by case when _event.spot_limit is not null then w.day end
    order by min(w.day)
  loop
    perform pg_catalog.set_config('app.event_series_others', coalesce(_slice.others::text, ''), true);
    perform pg_catalog.set_config('app.event_series_no_room', '', true);
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date, created_at)
    select _event.org_id, _event_id, a.profile_id, a.status, w.day, a.created_at
    from unnest(_slice.homes, _slice.days) as w (home, day)
    join public.profiles p on coalesce(p.family_id, p.id) = w.home and p.org_id = _event.org_id and p.id = any (_people)
    join public.event_series_answers a on a.org_id = p.org_id and a.event_id = _event_id and a.profile_id = p.id
    where _mode <> 'paused' or exists (
      select 1 from public.rsvps r
      where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = w.day
        and r.user_id = a.profile_id and r.status = 'yes')
    order by w.day, a.created_at, a.profile_id
    on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status
      where _mode <> 'missing';
    -- With nobody new Going, no trigger has weighed the others.
    if pg_catalog.current_setting('app.event_series_others', true) <> '' then
      perform public.event_place_answers(_event_id, _slice.day);
    end if;
    _no_room := nullif(pg_catalog.current_setting('app.event_series_no_room', true), '')::uuid[];
    if _no_room is not null then
      _refused := _refused || _slice.day;
      _takes := array(
        select w.takes and not (w.day = _slice.day and w.home = any (_no_room))
        from unnest(_homes, _days, _takes) with ordinality as w (home, day, takes, n)
        order by w.n);
    end if;
  end loop;
  perform pg_catalog.set_config('app.event_series_others', '', true);

  delete from public.event_answer_counts c
  using unnest(_takes, _every_ids, _held_ids) as w (takes, every_id, held_id)
  where w.takes and w.every_id is null and c.id = w.held_id and c.org_id = _event.org_id;
  update public.event_answer_counts c
     set others_adults = s.others_adults, others_kids = s.others_kids,
         childcare_kids = s.childcare_kids, series_childcare = s.childcare_kids
    from unnest(_takes, _every_ids, _held_ids) as w (takes, every_id, held_id)
    join public.event_series_counts s on s.id = w.every_id and s.org_id = _event.org_id
   where w.takes and c.id = w.held_id and c.org_id = _event.org_id;
  insert into public.event_answer_counts
    (id, org_id, event_id, occurrence_date, family_id, profile_id, others_adults, others_kids, childcare_kids, series_childcare)
  select w.held_id, _event.org_id, _event_id, w.day, s.family_id, s.profile_id,
         s.others_adults, s.others_kids, s.childcare_kids, s.childcare_kids
  from unnest(_homes, _days, _takes, _every_ids, _held_ids, _is_held) as w (home, day, takes, every_id, held_id, is_held)
  join public.event_series_counts s on s.id = w.every_id and s.org_id = _event.org_id
  where w.takes and not w.is_held and exists (
    select 1 from public.event_yes_people(_event_id, w.day) y where coalesce(y.family_id, y.profile_id) = w.home)
  order by w.day, w.home;
  delete from public.event_others_choices o
  using unnest(_takes, _held_ids, _is_held) as w (takes, held_id, is_held)
  where w.takes and w.is_held and o.counts_id = w.held_id and o.org_id = _event.org_id;
  insert into public.event_others_choices (org_id, counts_id, question_id, choice_id, people)
  select _event.org_id, c.id, o.question_id, o.choice_id, o.people
  from unnest(_takes, _every_ids, _held_ids) as w (takes, every_id, held_id)
  join public.event_series_others_choices o on o.counts_id = w.every_id and o.org_id = _event.org_id
  join public.event_answer_counts c on c.id = w.held_id and c.org_id = _event.org_id
  where w.takes;

  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
  select _event.org_id, _event_id, r.occurrence_date, f.profile_id, f.food_needs
  from public.event_series_food_needs f
  join public.profiles p on p.id = f.profile_id and p.org_id = f.org_id
  join unnest(_homes, _days) as w (home, day) on w.home = coalesce(p.family_id, p.id)
  join public.rsvps r
    on r.org_id = f.org_id and r.event_id = f.event_id and r.user_id = f.profile_id
   and r.occurrence_date = w.day and r.from_series
  where f.org_id = _event.org_id and f.event_id = _event_id and f.profile_id = any (_going)
  on conflict (event_id, occurrence_date, profile_id) do update set food_needs = excluded.food_needs;
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select _event.org_id, _event_id, a.question_id, a.choice_id, r.occurrence_date, a.profile_id
  from public.event_series_choice_answers a
  join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
  join unnest(_homes, _days) as w (home, day) on w.home = coalesce(p.family_id, p.id)
  join public.rsvps r
    on r.org_id = a.org_id and r.event_id = a.event_id and r.user_id = a.profile_id
   and r.occurrence_date = w.day and r.from_series
  where a.org_id = _event.org_id and a.event_id = _event_id and a.profile_id = any (_going)
  on conflict (question_id, occurrence_date, profile_id) do update set choice_id = excluded.choice_id;

  -- A writer who answered or wrote for the date itself already spoke for it,
  -- unless they are saving now, or the date goes back to every date for the
  -- whole household.
  select coalesce(pg_catalog.array_agg(d.day), '{}'), coalesce(pg_catalog.array_agg(w.writer_id), '{}')
    into _word_days, _word_writers
  from (
    select distinct f.writer_id, coalesce(p.family_id, p.id) as home
    from public.event_series_written_for f
    join public.profiles p on p.id = f.profile_id and p.org_id = f.org_id
    where f.org_id = _event.org_id and f.event_id = _event_id and f.profile_id = any (_going)
  ) w
  join unnest(_homes, _days) as d (home, day) on d.home = w.home
  where w.writer_id is not distinct from _writer
    or not exists (
      select 1 from public.rsvps r
      where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = d.day
        and r.user_id = w.writer_id and not r.from_series
      union all
      select 1 from public.event_answer_notes n
      where n.org_id = _event.org_id and n.event_id = _event_id and n.occurrence_date = d.day
        and n.profile_id = w.writer_id and not n.from_series
      union all
      select 1 from public.event_short_answers a
      where a.org_id = _event.org_id and a.event_id = _event_id and a.occurrence_date = d.day
        and a.profile_id = w.writer_id and not a.from_series)
    or (_mode = 'clear' and not exists (
      select 1 from public.rsvps r
      join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
      where r.org_id = _event.org_id and r.event_id = _event_id and r.occurrence_date = d.day
        and coalesce(p.family_id, p.id) = w.home and not r.from_series));

  delete from public.event_answer_notes n
  using unnest(_word_days, _word_writers) as w (day, writer)
  where n.org_id = _event.org_id and n.event_id = _event_id and n.occurrence_date = w.day and n.profile_id = w.writer;
  insert into public.event_answer_notes (org_id, event_id, occurrence_date, profile_id, note)
  select _event.org_id, _event_id, w.day, w.writer, n.note
  from unnest(_word_days, _word_writers) as w (day, writer)
  join public.event_series_notes n on n.org_id = _event.org_id and n.event_id = _event_id and n.profile_id = w.writer;
  delete from public.event_short_answers a
  using unnest(_word_days, _word_writers) as w (day, writer)
  where a.org_id = _event.org_id and a.event_id = _event_id and a.occurrence_date = w.day and a.profile_id = w.writer;
  insert into public.event_short_answers (org_id, event_id, question_id, occurrence_date, profile_id, answer)
  select _event.org_id, _event_id, a.question_id, w.day, w.writer, a.answer
  from unnest(_word_days, _word_writers) as w (day, writer)
  join public.event_series_short_answers a on a.org_id = _event.org_id and a.event_id = _event_id and a.profile_id = w.writer;

  perform pg_catalog.set_config('app.event_series_write', _mark, true);
  return _refused;
end;
$$;

comment on function public.event_series_apply(uuid, date[], uuid[], text, uuid) is
  'Internal: writes these people''s answers for every date onto the dates given, open but for paused, as ordinary marked rows: the answers, counts, food needs, choices and words. The people of several households take spots in the order they answered. _mode: replace, a save, overwrites what the date had; missing, a fill, adds only the answers and counts the date lacks; clear puts back an answer cleared on one date, and the counts too when nobody else of the household has a Going of their own there; paused, a save on dates that take no replies now, overwrites only answers that are Going there and gives nobody a new one. A household with a spot whose others do not fit, once those who answered earlier are placed, keeps the counts it has; those dates are returned. _writer''s words overwrite theirs. SECURITY DEFINER because it writes rows of other people. Tenant anchor: the events row''s own org_id, on every row it reads and writes. Granted to nobody.';

create function public.event_series_fill(_event_id uuid)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _open date[];
  _saved record;
  _homes uuid[] := '{}';
  _people uuid[] := '{}';
begin
  if not exists (select 1 from public.event_series_answers a where a.event_id = _event_id) then
    return;
  end if;
  perform public.event_series_lock(_event_id);
  perform public.event_series_hold(_event_id, array(
    select a.profile_id from public.event_series_answers a where a.event_id = _event_id));
  _open := array(select d.occurrence_date from public.event_open_dates(_event_id) d order by 1);

  -- In the order they were saved: that is who comes first on a date with a
  -- limit. Written together up to a household's next save, which stands beside
  -- its earlier one and so has to find it there.
  for _saved in
    select coalesce(p.family_id, p.id) as home, pg_catalog.array_agg(a.profile_id) as people
    from public.event_series_answers a
    join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
    where a.event_id = _event_id
    group by 1, a.created_at
    order by a.created_at, 1
  loop
    if _saved.home = any (_homes) then
      perform public.event_series_apply(_event_id, _open, _people, 'missing');
      _homes := '{}';
      _people := '{}';
    end if;
    _homes := _homes || _saved.home;
    _people := _people || _saved.people;
  end loop;
  perform public.event_series_apply(_event_id, _open, _people, 'missing');
end;
$$;

comment on function public.event_series_fill(uuid) is
  'Internal: gives the dates an event has gained the answers for every date they lack. Running it again changes nothing. SECURITY DEFINER because it writes rows of other people; the event''s own org_id is on every row (event_series_apply()). Called by the trigger on events and the nightly job.';

create function private.event_series_fill_all()
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _event_id uuid;
begin
  for _event_id in
    select e.id from public.events e
    where e.recurrence_frequency is not null
      and exists (select 1 from public.event_series_answers a where a.event_id = e.id and a.org_id = e.org_id)
    order by e.id
  loop
    -- One event that can't be filled now must not hold up the others.
    begin
      perform public.event_series_fill(_event_id);
    exception when others then
      raise warning 'every-date fill failed for event %: %', _event_id, sqlstate;
    end;
  end loop;
end;
$$;

comment on function private.event_series_fill_all() is
  'Fills the dates that came within 2 years since last night, for every church. Run by the fill-every-date-answers-nightly job only.';

revoke execute on function private.event_series_fill_all() from public;

select cron.schedule('fill-every-date-answers-nightly', '0 8 * * *', 'select private.event_series_fill_all()');

-- ── Clearing one date ───────────────────────────────────────────────────────
create function public.event_series_restore(_event_id uuid, _occurrence_date date, _profile_ids uuid[])
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _back uuid[];
begin
  select pg_catalog.array_agg(p.id) into _back
  from public.event_series_answers a
  join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
  join public.rsvps r on r.org_id = a.org_id and r.event_id = a.event_id and r.user_id = a.profile_id
  where a.event_id = _event_id and a.profile_id = any (_profile_ids)
    and r.occurrence_date = _occurrence_date and not r.from_series;
  if _back is not null and (select t.is_open from public.event_date_times(_event_id, _occurrence_date) t) then
    perform public.event_series_apply(_event_id, array[_occurrence_date], _back, 'clear');
  end if;
end;
$$;

comment on function public.event_series_restore(uuid, date, uuid[]) is
  'Internal: turns the answers these people of one household gave for one date back into their answers for every date, for those who have one; a Going that stays Going keeps its spot or number. SECURITY DEFINER because it writes rows of other people. The org is each row''s own. Called by rsvp_set_for() and the trigger on rsvps, after their checks.';

create or replace function public.rsvps_lock_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  perform public.event_series_hold(old.event_id, array[old.user_id]);
  perform public.event_date_lock(old.event_id, old.occurrence_date);
  return old;
end;
$$;

create function public.rsvps_restore_every_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  -- events_fill_every_date() takes answers only off days the event no longer falls on.
  if old.from_series and pg_catalog.current_setting('app.event_series_write', true) = 'moved' then
    return old;
  end if;
  -- Gone already when the answer for every date, the person, the event or the
  -- church is what is being deleted, and then the row goes too.
  if not exists (
    select 1
    from public.event_series_answers a
    join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
    cross join lateral public.event_date_times(a.event_id, old.occurrence_date) t
    where a.event_id = old.event_id and a.profile_id = old.user_id and a.org_id = old.org_id and t.is_open
  ) then
    return old;
  end if;
  if not old.from_series then
    perform public.event_series_restore(old.event_id, old.occurrence_date, array[old.user_id]);
  end if;
  return null;
end;
$$;

comment on function public.rsvps_restore_every_date() is
  'An answer cleared on one date goes back to the person''s answer for every date instead of going, by any path, so an app version that knows nothing of it does the same. A row already from it stays. SECURITY DEFINER because it writes tables no member can. The event and org_id are the row''s own.';

-- The name sorts after rsvps_lock_date, which takes the locks.
create trigger rsvps_restore_every_date
  before delete on public.rsvps
  for each row execute function public.rsvps_restore_every_date();

create function public.event_words_mark()
  returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.from_series := coalesce(pg_catalog.current_setting('app.event_series_write', true), '') = 'series';
  return new;
end;
$$;

comment on function public.event_words_mark() is
  'Marks a note or short answer copied from one for every date, whatever the writer sent.';

create trigger event_answer_notes_mark
  before insert or update on public.event_answer_notes
  for each row execute function public.event_words_mark();
create trigger event_short_answers_mark
  before insert or update on public.event_short_answers
  for each row execute function public.event_words_mark();

-- ── When it ends ────────────────────────────────────────────────────────────
create function public.event_series_yes_people(_event_id uuid)
  returns table (profile_id uuid, family_id uuid, is_child boolean)
  language sql stable set search_path = ''
as $$
  select p.id, p.family_id, p.relationship is not distinct from 'child'
  from public.event_series_answers a
  join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
  where a.event_id = _event_id and a.status = 'yes';
$$;

comment on function public.event_series_yes_people(uuid) is
  'Internal: everyone Going to every date of an event, with their household and whether they are a child.';

create function public.event_series_counts_settle(_event_id uuid, _home uuid)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _set public.event_series_counts;
  _going integer;
  _kids integer;
  _childcare smallint;
begin
  select c.* into _set
  from public.event_series_counts c
  where c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home
  for update;
  if not found then
    return;
  end if;
  select count(*), count(*) filter (where y.is_child) into _going, _kids
  from public.event_series_yes_people(_event_id) y
  where coalesce(y.family_id, y.profile_id) = _home;

  if _going = 0 then
    delete from public.event_series_counts c where c.id = _set.id and c.org_id = _set.org_id;
  else
    _childcare := least(_set.childcare_kids, _kids + _set.others_kids);
    update public.event_series_counts c set childcare_kids = _childcare
    where c.id = _set.id and c.org_id = _set.org_id and c.childcare_kids > _childcare;
  end if;
  -- What a date goes back to follows, on the dates still to come.
  update public.event_answer_counts c
     set series_childcare = _childcare
   where c.org_id = _set.org_id and c.event_id = _event_id and coalesce(c.family_id, c.profile_id) = _home
     and (c.series_childcare > _childcare or (_childcare is null and c.series_childcare is not null))
     and (select t.ends_at from public.event_date_times(_event_id, c.occurrence_date) t) > pg_catalog.now();
end;
$$;

comment on function public.event_series_counts_settle(uuid, uuid) is
  'Internal: deletes a household''s counts for every date when nobody in it is Going to every date, else lowers childcare to the kids still coming. The org is the set''s own.';

create function public.event_series_answers_ended()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event_id uuid;
  _dates date[];
  _date date;
  _home uuid;
begin
  for _event_id in select distinct g.event_id from gone g order by 1 loop
    _dates := array(
      select d.day
      from (
        select distinct r.occurrence_date as day
        from public.rsvps r
        join gone g on g.org_id = r.org_id and g.event_id = r.event_id and g.profile_id = r.user_id
        where r.event_id = _event_id
      ) d
      cross join lateral public.event_date_times(_event_id, d.day) t
      where t.ends_at > pg_catalog.now()
      order by 1);
    foreach _date in array _dates loop
      perform public.event_date_lock(_event_id, _date);
    end loop;
    -- One statement for everyone, so nobody moves in only to be taken off next.
    delete from public.rsvps r
    using gone g
    where g.event_id = _event_id and r.org_id = g.org_id and r.event_id = g.event_id and r.user_id = g.profile_id
      and r.from_series and r.occurrence_date = any (_dates);
    for _home in
      select distinct coalesce(p.family_id, p.id)
      from gone g
      join public.profiles p on p.id = g.profile_id and p.org_id = g.org_id
      where g.event_id = _event_id
    loop
      perform public.event_series_counts_settle(_event_id, _home);
    end loop;
  end loop;
  return null;
end;
$$;

comment on function public.event_series_answers_ended() is
  'After answers for every date end, by a clear or because the person left the group, deletes the rows they filled on dates that have not ended, which frees spots, and settles the household''s counts. Dates that have ended, and answers given for one date, stay. SECURITY DEFINER because it writes rows of other people. The org, event and person are the deleted rows'' own.';

create trigger event_series_answers_ended
  after delete on public.event_series_answers
  referencing old table as gone
  for each statement execute function public.event_series_answers_ended();

create function public.event_series_words_ended()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _done record;
begin
  for _done in
    select distinct g.org_id, g.event_id, g.writer_id from gone g
    where not exists (
      select 1 from public.event_series_written_for w
      where w.org_id = g.org_id and w.event_id = g.event_id and w.writer_id = g.writer_id)
    order by g.event_id, g.writer_id
  loop
    delete from public.event_series_notes n
    where n.org_id = _done.org_id and n.event_id = _done.event_id and n.profile_id = _done.writer_id;
    delete from public.event_series_short_answers a
    where a.org_id = _done.org_id and a.event_id = _done.event_id and a.profile_id = _done.writer_id;
    delete from public.event_answer_notes n
    where n.org_id = _done.org_id and n.event_id = _done.event_id and n.profile_id = _done.writer_id and n.from_series
      and (select t.ends_at from public.event_date_times(n.event_id, n.occurrence_date) t) > pg_catalog.now();
    delete from public.event_short_answers a
    where a.org_id = _done.org_id and a.event_id = _done.event_id and a.profile_id = _done.writer_id and a.from_series
      and (select t.ends_at from public.event_date_times(a.event_id, a.occurrence_date) t) > pg_catalog.now();
  end loop;
  return null;
end;
$$;

comment on function public.event_series_words_ended() is
  'After the last person a writer''s words for every date were for is gone, or the writer left the group, deletes those words and their copies on dates that have not ended. SECURITY DEFINER because it writes tables no member can. The org, event and writer are the deleted rows'' own.';

create trigger event_series_words_ended
  after delete on public.event_series_written_for
  referencing old table as gone
  for each statement execute function public.event_series_words_ended();

create function public.profiles_settle_every_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _set record;
begin
  if tg_op = 'UPDATE' and old.family_id is distinct from new.family_id then
    -- Words stay in one household.
    delete from public.event_series_written_for w
    using public.profiles writer, public.profiles person
    where w.org_id = new.org_id and new.id in (w.writer_id, w.profile_id) and w.writer_id <> w.profile_id
      and writer.id = w.writer_id and writer.org_id = w.org_id
      and person.id = w.profile_id and person.org_id = w.org_id
      and writer.family_id is distinct from person.family_id;
    -- Joining a household hands it the person's own sets; one it already has stands.
    if old.family_id is null then
      update public.event_series_counts c
         set family_id = new.family_id, profile_id = null
       where c.org_id = new.org_id and c.profile_id = new.id
         and not exists (
           select 1 from public.event_series_counts held
           where held.org_id = c.org_id and held.event_id = c.event_id and held.family_id = new.family_id);
      delete from public.event_series_counts c where c.org_id = new.org_id and c.profile_id = new.id;
    end if;
  end if;
  for _set in
    select c.event_id, coalesce(c.family_id, c.profile_id) as home
    from public.event_series_counts c
    where c.org_id = old.org_id and (c.family_id = old.family_id or c.profile_id = old.id)
    order by 1, 2
  loop
    perform public.event_series_counts_settle(_set.event_id, _set.home);
  end loop;
  return null;
end;
$$;

comment on function public.profiles_settle_every_date() is
  'After a person is deleted, changes household, or becomes or stops being a child, settles the counts for every date they were behind, and ends words written for every date across two households. SECURITY DEFINER because it writes tables no member can. The org and both households are the profiles row''s own.';

create trigger profiles_settle_every_date_on_update
  after update of family_id, relationship on public.profiles
  for each row when (old.family_id is distinct from new.family_id or old.relationship is distinct from new.relationship)
  execute function public.profiles_settle_every_date();
create trigger profiles_settle_every_date_on_delete
  after delete on public.profiles
  for each row execute function public.profiles_settle_every_date();

-- ── When an event's dates change ────────────────────────────────────────────
create function public.events_fill_every_date()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event public.events := case when tg_op = 'DELETE' then old else new end;
  _root uuid := coalesce(_event.series_id, _event.id);
  _dates date[];
  _date date;
begin
  if not exists (select 1 from public.event_series_answers a where a.event_id = _root and a.org_id = _event.org_id) then
    return null;
  end if;

  -- With one date left there is no every-date choice to change it with, so
  -- what it was filled with becomes each person's own.
  if _event.series_id is null and _event.recurrence_frequency is null then
    update public.rsvps r set status = r.status where r.org_id = _event.org_id and r.event_id = _root and r.from_series;
    update public.event_answer_notes n set note = n.note where n.org_id = _event.org_id and n.event_id = _root and n.from_series;
    update public.event_short_answers a set answer = a.answer where a.org_id = _event.org_id and a.event_id = _root and a.from_series;
    delete from public.event_series_answers a where a.org_id = _event.org_id and a.event_id = _root;
    return null;
  end if;

  _dates := array(
    select d.day
    from (
      select distinct r.occurrence_date as day
      from public.rsvps r
      where r.org_id = _event.org_id and r.event_id = _root and r.from_series
    ) d
    cross join lateral public.event_date_facts(_root, d.day) f
    cross join lateral public.event_date_times(_root, d.day) t
    where f.edited_id is null and not f.is_held and t.ends_at > pg_catalog.now()
    order by 1);
  foreach _date in array _dates loop
    perform public.event_date_lock(_root, _date);
  end loop;
  perform pg_catalog.set_config('app.event_series_write', 'moved', true);
  delete from public.rsvps r
  where r.org_id = _event.org_id and r.event_id = _root and r.from_series and r.occurrence_date = any (_dates);
  perform pg_catalog.set_config('app.event_series_write', '', true);

  perform public.event_series_fill(_root);
  return null;
end;
$$;

comment on function public.events_fill_every_date() is
  'After an event''s dates change, or a date is edited, deleted or asks for RSVPs again, takes answers for every date off the coming days it no longer falls on and gives them to the dates it gained. SECURITY DEFINER because it writes rows of other people. The org is the events row''s own.';

-- The name sorts after events_free_spots_*: someone already waiting is before anyone new.
create trigger events_z_fill_every_date_on_update
  after update on public.events
  for each row when (
    (old.is_rsvp_enabled, old.start_time, old.end_time, old.is_cancelled, old.series_occurrence_date,
     old.recurrence_frequency, old.recurrence_interval, old.recurrence_end_mode, old.recurrence_count, old.recurrence_until)
    is distinct from
    (new.is_rsvp_enabled, new.start_time, new.end_time, new.is_cancelled, new.series_occurrence_date,
     new.recurrence_frequency, new.recurrence_interval, new.recurrence_end_mode, new.recurrence_count, new.recurrence_until))
  execute function public.events_fill_every_date();
create trigger events_z_fill_every_date_on_insert
  after insert on public.events
  for each row when (new.series_id is not null)
  execute function public.events_fill_every_date();
create trigger events_z_fill_every_date_on_delete
  after delete on public.events
  for each row when (old.series_id is not null)
  execute function public.events_fill_every_date();

-- ── Saving it ───────────────────────────────────────────────────────────────
-- _short_answers, _people and _others_choices are as in rsvp_answer_set().
create function public.rsvp_set_every_date(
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

  if _status is null then
    delete from public.event_series_answers a
    where a.org_id = _org and a.event_id = _event_id and a.profile_id = any (_profile_ids);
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

  return query
  select d.day, t.starts_at, greatest(_event.spot_limit - public.event_spots_taken(_event_id, d.day), 0)
  from pg_catalog.unnest(_refused) as d (day)
  cross join lateral public.event_date_times(_event_id, d.day) t
  -- A cancelled date, or a day the event left, is not one to name.
  where (select f.is_held from public.event_date_facts(_event_id, d.day) f)
  order by d.day;
end;
$$;

comment on function public.rsvp_set_every_date(uuid, uuid[], text, boolean, text, jsonb, jsonb, smallint, smallint, smallint, jsonb) is
  'Sets or clears (no _status) the answer of each named person for every date of a repeating event, with what a Going answer says, and writes it onto every date that has not ended. All of it or none. _saves_words false leaves the caller''s note and short answers alone; true saves them as given, named or not. Counts left out keep their value. Returns each date that kept the household''s earlier others coming because the new number does not fit, with the spots left there. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of, and every row read or written carries that org_id. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for nobody named, an event that does not repeat or ask for replies, or more said than Going takes, and HC001, HC002, EA001, EA002 and EA003 as rsvp_answer_set() does. The only client path that writes an answer for every date.';

-- ── What changes in what was there ──────────────────────────────────────────
-- The same questions as before, in plpgsql: it keeps their plans, where a SQL
-- function plans its query on each call, and filling a group's dates asks them thousands of times.
create or replace function public.event_falls_on(_event_id uuid, _day date)
  returns boolean
  language plpgsql stable set search_path = ''
as $$
begin
  return (
    select coalesce(case
      when s.frequency is null then _day = s.first_at::date
      else s.steps >= 0
        and (s.first_at + pg_catalog.make_interval(
              days => case s.frequency when 'daily' then 1 when 'weekly' then 7 else 0 end * s.steps,
              months => case s.frequency when 'monthly' then 1 when 'yearly' then 12 else 0 end * s.steps))::date = _day
        and pg_catalog.mod(s.steps, nullif(s.every, 0)) = 0
        and (s.end_mode is distinct from 'count' or s.steps / nullif(s.every, 0) < coalesce(s.dates, 1))
        and (s.end_mode is distinct from 'until' or s.until is null
             or (_day + s.first_at::time) at time zone s.timezone <= s.until)
      end, false)
    from (
      select e.start_time at time zone o.timezone as first_at, o.timezone,
        e.recurrence_frequency as frequency, e.recurrence_interval as every,
        e.recurrence_end_mode as end_mode, e.recurrence_count as dates, e.recurrence_until as until,
        case e.recurrence_frequency
          when 'daily' then _day - (e.start_time at time zone o.timezone)::date
          when 'weekly' then (_day - (e.start_time at time zone o.timezone)::date) / 7
          else ((extract(year from _day) * 12 + extract(month from _day))
                - (extract(year from e.start_time at time zone o.timezone) * 12
                   + extract(month from e.start_time at time zone o.timezone)))::integer
               / case e.recurrence_frequency when 'yearly' then 12 else 1 end
        end as steps
      from public.events e
      join public.organizations o on o.id = e.org_id
      where e.id = _event_id
    ) s);
end;
$$;

create or replace function public.event_date_facts(_event_id uuid, _occurrence_date date)
  returns table (
    org_id uuid,
    group_id uuid,
    edited_id uuid,
    title text,
    spot_limit integer,
    asks_others boolean,
    reply_by timestamptz,
    rsvps_on boolean,
    is_held boolean,
    starts_at timestamptz
  )
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select e.org_id, e.group_id, x.id, coalesce(x.title, e.title),
      e.spot_limit,
      e.ask_head_counts and e.allow_others,
      e.reply_by,
      coalesce(x.is_rsvp_enabled, e.is_rsvp_enabled) and (x.id is not null or f.falls_on),
      case when x.id is not null then not x.is_cancelled else f.falls_on end,
      case
        when x.id is not null then x.start_time
        when e.recurrence_frequency is null then e.start_time
        else (_occurrence_date + (e.start_time at time zone o.timezone)::time) at time zone o.timezone
      end
    from public.events e
    join public.organizations o on o.id = e.org_id
    left join lateral (
      select d.id, d.title, d.is_rsvp_enabled, d.is_cancelled, d.start_time
      from public.events d
      where d.series_id = e.id and d.org_id = e.org_id
        and (coalesce(d.series_occurrence_date, d.start_time) at time zone o.timezone)::date = _occurrence_date
      order by d.is_cancelled, d.created_at, d.id
      limit 1
    ) x on true
    -- offset 0: asked once, not once for each place it is read.
    cross join lateral (
      select x.id is null and public.event_falls_on(e.id, _occurrence_date) as falls_on offset 0
    ) f
    where e.id = _event_id and e.series_id is null;
end;
$$;

create or replace function public.event_yes_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean, waiting_order integer, from_series boolean, answered_at timestamptz)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select p.id, p.family_id, p.relationship is not distinct from 'child', r.waiting_order, r.from_series, r.created_at
    from public.rsvps r
    join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
    where r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.status = 'yes';
end;
$$;

create or replace function public.event_going_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select y.profile_id, y.family_id, y.is_child
    from public.event_yes_people(_event_id, _occurrence_date) y
    where y.waiting_order is null;
end;
$$;

create or replace function public.event_set_people(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, family_id uuid, is_child boolean, waiting_order integer)
  language plpgsql stable set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
    select y.profile_id, y.family_id, y.is_child, y.waiting_order
    from (
      select p.*, bool_or(p.waiting_order is null) over (partition by coalesce(p.family_id, p.profile_id)) as has_spot
      from public.event_yes_people(_event_id, _occurrence_date) p
    ) y
    where y.waiting_order is null or not y.has_spot;
end;
$$;

create or replace function public.event_spots_taken(_event_id uuid, _occurrence_date date)
  returns integer
  language plpgsql stable set search_path = ''
as $$
begin
  return (
    with going as (
      select g.profile_id, g.family_id from public.event_going_people(_event_id, _occurrence_date) g
    )
    select ((select count(*) from going) + (
      select coalesce(sum(c.others_adults + c.others_kids), 0)
      from public.event_answer_counts c
      join public.events e on e.id = c.event_id and e.org_id = c.org_id
      where c.event_id = _event_id and c.occurrence_date = _occurrence_date
        and e.ask_head_counts and e.allow_others
        and exists (
          select 1 from going g
          where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                     else g.family_id = c.family_id end)
    ))::integer);
end;
$$;

create or replace function public.rsvps_admit()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _date record;
  _copied_from uuid := nullif(pg_catalog.current_setting('app.event_answer_copy', true), '')::uuid;
  _was text;
  _source record;
begin
  -- An answer moved to another date or event is a new one there.
  if tg_op = 'UPDATE' and (old.event_id, old.occurrence_date, old.user_id) = (new.event_id, new.occurrence_date, new.user_id) then
    _was := old.status;
    -- Only event_place_answers() and event_fill_spots() write a number, from inside a trigger.
    if pg_catalog.pg_trigger_depth() > 1 and old.status = 'yes' and new.status = 'yes'
       and new.waiting_order is distinct from old.waiting_order then
      new.from_series := old.from_series;
      return new;
    end if;
  end if;

  perform public.event_date_lock(new.event_id, new.occurrence_date);

  new.from_series := pg_catalog.current_setting('app.event_series_write', true) is not distinct from 'series';

  -- Both save functions insert first and update on conflict. The update is the
  -- real write, and refusing here would refuse saving the same answer again.
  if tg_op = 'INSERT' and exists (
    select 1 from public.rsvps r
    where r.event_id = new.event_id and r.occurrence_date = new.occurrence_date and r.user_id = new.user_id
  ) then
    new.waiting_order := case when new.status = 'yes' then 0 end;
    return new;
  end if;

  -- member_without_account_link_confirm() copies the member's answers to their account.
  if tg_op = 'INSERT' and _copied_from is not null then
    select r.waiting_order, r.from_series into _source
    from public.rsvps r
    join public.member_account_requests q
      on q.org_id = r.org_id and q.member_id = r.user_id and q.account_id = new.user_id
    where r.org_id = new.org_id and r.user_id = _copied_from and r.event_id = new.event_id
      and r.occurrence_date = new.occurrence_date and r.status = new.status
    limit 1;
    if found then
      new.waiting_order := _source.waiting_order;
      new.from_series := _source.from_series;
      return new;
    end if;
  end if;

  if new.status = 'yes' and _was = 'yes' then
    new.waiting_order := old.waiting_order;
    return new;
  end if;

  select * into _date from public.event_date_facts(new.event_id, new.occurrence_date);

  -- A null here would not stop the rest from being read.
  if coalesce(_date.reply_by <= pg_catalog.now(), false)
     and new.status in ('yes', 'maybe')
     and _was is distinct from new.status and _was is distinct from 'yes'
     and (new.user_id = auth.uid() and public.can_manage_event(new.event_id)) is not true then
    raise exception 'replies are closed for this date' using errcode = 'RC001';
  end if;

  if _date.spot_limit is not null and not _date.is_held and new.status in ('yes', 'maybe') and _was is distinct from new.status then
    raise exception 'the event does not fall on this date' using errcode = 'RC003';
  end if;

  new.waiting_order := case
    when new.status <> 'yes' then null
    when _date.spot_limit is null or not _date.rsvps_on then null
    else 0
  end;
  return new;
end;
$$;

comment on function public.rsvps_admit() is
  'Every answer passes here, on every write path. Overwrites waiting_order and from_series whatever the writer sent. An answer that stays Going keeps its spot or number; a new Going on a date with a limit gets 0, for event_place_answers(). Past the event''s reply_by raises RC001 for a new Going or Maybe, except a host''s own, and RC003 for a new or changed Going or Maybe on an event with a limit, for a date that is cancelled or the event no longer falls on. app.event_series_write set to series, by event_series_apply() only, marks an answer for every date. app.event_answer_copy skips both checks only when a member_account_requests row of the same org ties the two people. SECURITY DEFINER because it reads other people''s answers; everything is read for the row''s own event.';

create or replace function public.event_place_answers(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _date record;
  _home record;
  _person uuid;
  _free integer;
  _last integer;
  _stored integer;
  _others integer;
  _sent integer := nullif(pg_catalog.current_setting('app.event_answer_others', true), '')::integer;
  _sender uuid := coalesce(public.current_family_id(), auth.uid());
  -- By household, from event_series_apply(): the others its answer for every date brings.
  _every jsonb := nullif(pg_catalog.current_setting('app.event_series_others', true), '')::jsonb;
  _no_room uuid[] := '{}';
  _has_spot boolean;
  _waits_already boolean;
  _join integer;
  _need integer;
  _in uuid[] := '{}';
  _waits uuid[] := '{}';
  _orders integer[] := '{}';
begin
  if _every is null and not exists (
    select 1 from public.rsvps r
    where r.event_id = _event_id and r.occurrence_date = _occurrence_date and r.waiting_order = 0
  ) then
    return;
  end if;

  select * into _date from public.event_date_facts(_event_id, _occurrence_date);
  _free := _date.spot_limit - public.event_spots_taken(_event_id, _occurrence_date);
  select coalesce(max(r.waiting_order), 0) into _last
  from public.rsvps r
  where r.event_id = _event_id and r.occurrence_date = _occurrence_date;

  for _home in
    with yes as materialized (
      select coalesce(y.family_id, y.profile_id) as home, y.*
      from public.event_yes_people(_event_id, _occurrence_date) y
    )
    select y.home as id, y.from_series,
           pg_catalog.array_agg(y.profile_id order by y.is_child, y.answered_at, y.profile_id) as people,
           min(y.answered_at) as since
    from yes y
    where y.waiting_order = 0
    group by 1, 2
    union all
    -- One with a spot that adds nobody still has its others weighed, in its turn.
    select sent.home::uuid, true, '{}'::uuid[], (
      select min(a.created_at)
      from public.event_series_answers a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.org_id = _date.org_id and a.event_id = _event_id and a.status = 'yes'
        and coalesce(p.family_id, p.id) = sent.home::uuid)
    from pg_catalog.jsonb_object_keys(_every) as sent (home)
    where exists (select 1 from yes y where y.home = sent.home::uuid and y.waiting_order is null)
      and not exists (select 1 from yes y where y.home = sent.home::uuid and y.waiting_order = 0)
    order by since, id, from_series
  loop
    select coalesce(bool_or(y.waiting_order is null or y.profile_id = any (_in)), false),
           coalesce(bool_or(y.waiting_order > 0), false),
           min(y.waiting_order) filter (where y.waiting_order > 0)
      into _has_spot, _waits_already, _join
    from public.event_yes_people(_event_id, _occurrence_date) y
    where coalesce(y.family_id, y.profile_id) = _home.id;

    _stored := 0;
    _others := 0;
    if _date.asks_others then
      select coalesce(sum(c.others_adults + c.others_kids), 0) into _stored
      from public.event_answer_counts c
      where c.org_id = _date.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
        and coalesce(c.family_id, c.profile_id) = _home.id;
      _others := coalesce(
        (_every ->> _home.id::text)::integer,
        case when _home.id = _sender then coalesce(_sent, _stored) else _stored end);
    end if;

    if _has_spot then
      -- A rise in others is weighed first: when it does not fit, nothing is
      -- saved, or for every date the household's people come without it.
      if _others > _stored and _others - _stored > _free then
        if _every ? _home.id::text then
          _no_room := _no_room || _home.id;
          _others := _stored;
        else
          raise exception 'more others than spots left' using errcode = 'SP001', detail = greatest(_free, 0)::text;
        end if;
      end if;
      -- Spots this save gives up go to the front of the list, when there is one.
      if _others > _stored or _last = 0 then
        _free := _free - (_others - _stored);
      end if;
    end if;

    if _has_spot or (_home.from_series and _waits_already) then
      -- Each person alone.
      foreach _person in array _home.people loop
        _need := 1 + case when _has_spot then 0 else _others end;
        if _need <= _free then
          _in := _in || _person;
          _free := _free - _need;
          _has_spot := true;
        else
          _last := _last + 1;
          _waits := _waits || _person;
          _orders := _orders || _last;
        end if;
      end loop;
    else
      _need := pg_catalog.cardinality(_home.people) + _others;
      -- An answer that waits because everyone on it is skipped takes no spots,
      -- so whoever joins it is weighed as if it were theirs alone.
      if _need <= _free and not exists (
        select 1 from public.event_yes_people(_event_id, _occurrence_date) y
        where y.waiting_order = _join and public.event_can_move_in(_date.org_id, _date.group_id, y.profile_id)
      ) then
        _in := _in || _home.people;
        _free := _free - _need;
      else
        if _join is null then
          _last := _last + 1;
          _join := _last;
        end if;
        _waits := _waits || _home.people;
        _orders := _orders || pg_catalog.array_fill(_join, array[pg_catalog.cardinality(_home.people)]);
      end if;
    end if;
  end loop;

  update public.rsvps r
     set waiting_order = placed.number
    from (
      select u.person, null::integer as number from pg_catalog.unnest(_in) as u (person)
      union all
      select u.person, u.number from unnest(_waits, _orders) as u (person, number)
    ) placed
   where r.org_id = _date.org_id and r.event_id = _event_id and r.occurrence_date = _occurrence_date
     and r.user_id = placed.person and r.waiting_order = 0;

  -- Weighed once, so event_series_apply() knows not to ask again.
  if _every is not null then
    perform pg_catalog.set_config('app.event_series_others', '', true);
    perform pg_catalog.set_config('app.event_series_no_room', case when _no_room <> '{}' then _no_room::text else '' end, true);
  end if;
end;
$$;

comment on function public.event_place_answers(uuid, date) is
  'Internal: gives each new Going on one date a spot or a number. A household with a spot keeps it, and each person it adds is weighed alone; one that waits is joined by whoever it adds, who has a spot instead when only skipped people wait there and there is room. Otherwise its people and their others fit together or wait together at the end. Answers for every date join nobody already waiting: beside someone of the household who is Going or waiting each person is weighed alone, so write one household''s rows for a date in one statement. Raises SP001, with the spots left as its detail, when a household with a spot adds more others than fit; when they come from its answer for every date it never raises, and names the household in app.event_series_no_room instead. SECURITY DEFINER because it writes other people''s answers. Tenant anchor: the events row''s own org_id. Called only by rsvps_place() and event_series_apply().';

create or replace function public.event_answer_counts_check()
  returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _event record;
  _date record;
  _was_adults smallint := 0;
  _was_kids smallint := 0;
  _was_childcare smallint := 0;
  _going int;
  _going_kids int;
  _yes_kids int;
  _has_spot boolean;
  _free int;
  _others_rise boolean;
  _childcare_rise boolean;
  _every_date boolean := coalesce(pg_catalog.current_setting('app.event_series_write', true), '') = 'series';
begin
  if tg_op = 'UPDATE' then
    _was_adults := old.others_adults;
    _was_kids := old.others_kids;
    _was_childcare := old.childcare_kids;
  end if;
  _others_rise := new.others_adults > _was_adults or new.others_kids > _was_kids;
  _childcare_rise := new.childcare_kids > _was_childcare;
  perform public.event_date_lock(new.event_id, new.occurrence_date);

  select count(*), count(*) filter (where g.is_child), coalesce(bool_or(g.waiting_order is null), false)
    into _going, _going_kids, _has_spot
  from public.event_set_people(new.event_id, new.occurrence_date) g
  where case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
             else g.family_id = new.family_id end;

  -- The household's own save of other numbers. A trigger that lowers childcare
  -- to the kids with spots is not one.
  if not _every_date and pg_catalog.pg_trigger_depth() = 1
     and (new.childcare_kids <> _was_childcare or new.others_kids <> _was_kids) then
    new.series_childcare := null;
  end if;

  -- What was saved for every date was checked then, and stays when a host has
  -- turned a setting off or lowered the limit since; event_series_apply() has
  -- weighed the others. A set lowered by a delete in progress may have no event
  -- row left to read.
  if not _every_date and (tg_op = 'INSERT' or _others_rise or _childcare_rise) then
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

    select * into _date from public.event_date_facts(new.event_id, new.occurrence_date);
    if (_others_rise or _childcare_rise)
       and _date.reply_by <= pg_catalog.now()
       and ((new.family_id = public.current_family_id() or new.profile_id = auth.uid())
            and public.can_manage_event(new.event_id)) is not true then
      raise exception 'replies are closed, so counts can only go down' using errcode = 'RC002';
    end if;

    if new.others_adults + new.others_kids > _event.others_limit
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    -- Every kid who answered Going, so an answer saves before its kids are known
    -- to have spots; the line below lowers it to those who count.
    select count(*) into _yes_kids
    from public.event_yes_people(new.event_id, new.occurrence_date) g
    where g.is_child
      and case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
               else g.family_id = new.family_id end;
    if _childcare_rise
       and new.childcare_kids > _yes_kids + (case when _event.allow_others then new.others_kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;

    if _has_spot and _date.spot_limit is not null and _date.rsvps_on
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      _free := _date.spot_limit - public.event_spots_taken(new.event_id, new.occurrence_date);
      if new.others_adults + new.others_kids - (_was_adults + _was_kids) > _free then
        raise exception 'more others than spots left' using errcode = 'SP001', detail = greatest(_free, 0)::text;
      end if;
    end if;
  end if;

  new.childcare_kids := least(new.childcare_kids, _going_kids + new.others_kids);
  return new;
end;
$$;

comment on function public.event_answer_counts_check() is
  'Every check on an event_answer_counts row a member saves; a later check is added here, not in a second trigger. Counts copied from every date only have childcare lowered. Raises HC001 for more others than others_limit, HC002 for more childcare than kids coming, SP001 (the spots left as its detail) for more others than fit beside a household that has a spot, RC002 for any rise past the event''s reply_by outside a host''s own household, 22023 for a count the event does not ask for, a set with nobody Going or a date edited on its own. Lowers childcare_kids to the kids who count when a write leaves it above them. Everything is read for the row''s own event_id and org_id.';

create or replace function public.event_answer_counts_settle(
  _org_id uuid, _event_id uuid, _occurrence_date date, _family_id uuid, _profile_id uuid)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _going int;
  _going_kids int;
  _yes_kids int;
begin
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family_id, _profile_id));

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_set_people(_event_id, _occurrence_date) g
  where case when _family_id is null then g.profile_id = _profile_id and g.family_id is null
             else g.family_id = _family_id end;

  if _going = 0 then
    delete from public.event_answer_counts c
    where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end;
  else
    -- A waiting kid still counts towards what the date goes back to.
    select count(*) into _yes_kids
    from public.event_yes_people(_event_id, _occurrence_date) g
    where g.is_child
      and case when _family_id is null then g.profile_id = _profile_id and g.family_id is null
               else g.family_id = _family_id end;
    update public.event_answer_counts c
       set childcare_kids = least(c.childcare_kids, _going_kids + c.others_kids),
           series_childcare = least(c.series_childcare, _yes_kids + c.others_kids)
     where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
       and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end
       and (c.childcare_kids > _going_kids + c.others_kids or c.series_childcare > _yes_kids + c.others_kids);
  end if;
end;
$$;

comment on function public.event_answer_counts_settle(uuid, uuid, date, uuid, uuid) is
  'Internal: deletes one household''s or person''s counts for a date when nobody they cover is Going, else lowers childcare_kids to the kids who count. A household that only waits keeps its counts. Called only by the triggers on rsvps and profiles, which pass the org and household of their own rows.';

create or replace function public.event_fill_spots(_event_id uuid, _occurrence_date date)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _date record;
  _free integer;
  _next integer;
  _in uuid[];
  _mark text := coalesce(pg_catalog.current_setting('app.event_series_write', true), '');
begin
  if not exists (
    select 1 from public.rsvps r
    where r.event_id = _event_id and r.occurrence_date = _occurrence_date and r.waiting_order > 0
  ) then
    return;
  end if;
  perform public.event_date_lock(_event_id, _occurrence_date);

  select * into _date from public.event_date_facts(_event_id, _occurrence_date);
  if not found or not _date.rsvps_on or not _date.is_held or _date.starts_at <= pg_catalog.now() then
    return;
  end if;

  loop
    _free := _date.spot_limit - public.event_spots_taken(_event_id, _occurrence_date);

    -- From the front each time: once one person of a household has a spot, its
    -- next answer no longer needs room for the others coming.
    with everyone as (
      select y.profile_id, y.waiting_order, coalesce(y.family_id, y.profile_id) as home
      from public.event_yes_people(_event_id, _occurrence_date) y
    ),
    movable as (
      select w.profile_id, w.waiting_order, w.home
      from everyone w
      where w.waiting_order > 0 and public.event_can_move_in(_date.org_id, _date.group_id, w.profile_id)
    ),
    answers as (
      select m.waiting_order, pg_catalog.array_agg(m.profile_id) as people, pg_catalog.array_agg(distinct m.home) as homes
      from movable m
      group by m.waiting_order
    )
    select a.waiting_order, a.people into _next, _in
    from answers a
    where _free is null
       or pg_catalog.cardinality(a.people) + (
         select coalesce(sum(c.others_adults + c.others_kids), 0)
         from public.event_answer_counts c
         where _date.asks_others
           and c.org_id = _date.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
           and coalesce(c.family_id, c.profile_id) = any (a.homes)
           and not exists (
             select 1 from everyone held
             where held.home = coalesce(c.family_id, c.profile_id) and held.waiting_order is null)
       ) <= _free
    order by a.waiting_order
    limit 1;
    exit when not found;

    -- One statement for the whole answer, or its childcare would be lowered to
    -- the kids who moved first.
    update public.rsvps r
       set waiting_order = null
     where r.org_id = _date.org_id and r.event_id = _event_id and r.occurrence_date = _occurrence_date
       and r.waiting_order = _next and r.user_id = any (_in);
    exit when not found;

    -- A kid from an answer for every date who waited counts for childcare now.
    -- The mark lets a number the household saved then come back.
    perform pg_catalog.set_config('app.event_series_write', 'series', true);
    update public.event_answer_counts c
       set childcare_kids = least(c.series_childcare, c.others_kids + (
         select count(*) from public.event_set_people(_event_id, _occurrence_date) k
         where k.is_child and coalesce(k.family_id, k.profile_id) = coalesce(c.family_id, c.profile_id)))
     where c.org_id = _date.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
       and c.series_childcare > c.childcare_kids
       and coalesce(c.family_id, c.profile_id) in (
         select coalesce(p.family_id, p.id) from public.profiles p where p.org_id = _date.org_id and p.id = any (_in));
    perform pg_catalog.set_config('app.event_series_write', _mark, true);

    insert into public.event_spot_notices (org_id, event_id, occurrence_date, profile_id, recipient_id)
    select _date.org_id, _event_id, _occurrence_date, moved.id, told.id
    from public.profiles moved
    join public.profiles told
      on told.org_id = moved.org_id
     and case when moved.has_login then told.id = moved.id else told.family_id = moved.family_id end
    where moved.org_id = _date.org_id and moved.id = any (_in)
      and told.has_login and public.event_can_move_in(_date.org_id, _date.group_id, told.id)
    on conflict (event_id, occurrence_date, profile_id, recipient_id) where attempted_at is null do nothing;
  end loop;
end;
$$;

comment on function public.event_fill_spots(uuid, date) is
  'Internal: moves answers in from one date''s waiting list, in order, each only as a whole, and writes the notices owed: to the person, or to their household when they have no account. An answer too big for the free spots stays in front. Skips people who left the group or are Pending; they keep their number. Does nothing while RSVPs are off, once the date starts, is cancelled or is one the event no longer falls on. SECURITY DEFINER because it writes other people''s answers. Tenant anchor: the events row''s own org_id, on every row it reads and writes. Called only by triggers.';

create or replace function public.event_answers_lock(_event_id uuid, _occurrence_date date, _profile_ids uuid[])
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
begin
  if not exists (
    select 1 from public.events e
    where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id)
  ) then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;

  -- Waits out a member_without_account_link_confirm() of anyone named, which
  -- would otherwise delete a reply saved after it copied theirs. Members without
  -- an account are locked first, the order that function locks in.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids)
  order by p.has_login, p.id
  for key share;

  perform public.event_series_hold(_event_id, _profile_ids);
  perform public.event_date_lock(_event_id, _occurrence_date);
end;
$$;

comment on function public.event_answers_lock(uuid, date, uuid[]) is
  'Takes every lock a saved answer needs, in the one order, before it writes. SECURITY DEFINER because rsvp_set() runs as the caller, who may not lock an events row; it reads and writes nothing else. Tenant anchor: the events row, whose org must equal app_current_org_id() and whose group the caller must be an active member of, else 42501.';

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

  if _status is null then
    -- All of them at once, so two people going back to Going are weighed together.
    perform public.event_series_restore(_event_id, _occurrence_date, _profile_ids);
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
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
end;
$$;

comment on function public.rsvp_set_for(uuid, date, uuid[], text, smallint, smallint, smallint) is
  'Sets or clears (no _status) the reply of each named person to one date of an event, and on a Going reply the others coming and childcare of the caller''s own household, or of the caller when they have none; a count left out keeps its value. All of it is saved or none. Clearing puts back the answer for every date of whoever has one. Past the event''s reply_by, a host''s Going or Maybe is saved for the host alone, whoever else is named. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for no people, no date, counts on another answer or a date edited on its own, HC002 for a sent childcare number above the kids coming, and what rsvps_admit(), event_place_answers() and event_answer_counts_check() raise. The only path that writes another person''s rsvps row or any counts, except the move-in from the waiting list.';

create or replace function public.event_question_answered(_question_id uuid) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (select 1 from public.event_short_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_choice_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_others_choices a where a.question_id = _question_id)
    or exists (select 1 from public.event_series_short_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_series_choice_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_series_others_choices a where a.question_id = _question_id);
$$;

comment on function public.event_question_answered(uuid) is
  'Internal: whether anyone has answered a question, on any date or for every date.';

create or replace function public.rsvps_clear_words() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _family uuid;
begin
  select p.family_id into _family
  from public.profiles p
  where p.id = old.user_id and p.org_id = old.org_id;
  -- Deleted with their profile: profiles_clear_words() has the household.
  if not found then
    return null;
  end if;
  delete from public.event_answer_notes n
  where n.org_id = old.org_id and n.event_id = old.event_id
    and n.occurrence_date = old.occurrence_date and n.profile_id = old.user_id
    and not n.from_series;
  delete from public.event_short_answers a
  where a.org_id = old.org_id and a.event_id = old.event_id
    and a.occurrence_date = old.occurrence_date and a.profile_id = old.user_id
    and not a.from_series;
  if _family is not null then
    perform public.event_words_settle(old.org_id, old.event_id, old.occurrence_date, _family, old.user_id);
  end if;
  return null;
end;
$$;

comment on function public.rsvps_clear_words() is
  'After an answer is cleared, by any path, deletes the note and short answers that person gave the date itself, and all of their household''s once nobody in it has an answer left. SECURITY DEFINER because it deletes rows of other people that no member can. The org is the rsvps row''s own, the household the profiles row''s in that org.';

-- As before, and an answer for every date moves with the dates it filled.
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

-- As before, with the nightly fill, a database job that makes no request.
create or replace function private.scheduled_jobs_check(_now timestamptz) returns jsonb
  language sql
  stable
  set search_path = ''
as $$
  with firing as (
    select t as at
    from generate_series(
      date_trunc('hour', _now - interval '6 hours') + interval '1 hour',
      date_trunc('hour', _now - interval '15 minutes'),
      interval '1 hour'
    ) as t
  ),
  expected as (
    select f.at, j.jobname,
      -- A job that makes no request has no response to wait for, on its first night either.
      case when j.responses = 0 then 0 when s.first_run > f.at then (
        select count(*)::int
        from cron.job cj
        join cron.job_run_details d using (jobid)
        where cj.jobname = j.jobname
          and d.start_time >= f.at and d.start_time < f.at + interval '15 minutes'
      ) else j.responses end as responses
    from firing f
    cross join lateral (values
      ('send-serving-reminders-hourly', null::int, false, 1),
      ('send-announcement-pushes', null::int, false, 3),
      ('clean-up-expired-data-nightly', 9, false, 1),
      ('fill-every-date-answers-nightly', 8, false, 0),
      ('send-event-reminders-daily', 15, false, 1),
      ('send-event-reminders-daily', 16, false, 1),
      ('send-event-reminders-daily', 17, false, 1),
      ('send-supper-reminders-daily', 15, false, 1),
      ('send-supper-reminders-daily', 16, false, 1),
      ('send-supper-reminders-daily', 17, false, 1),
      ('send-serving-monthly-broadcast', 15, true, 1)
    ) as j(jobname, hour, first_of_month_only, responses)
    cross join lateral (
      select coalesce(
        (
          select min(d.start_time)
          from cron.job cj
          join cron.job_run_details d using (jobid)
          where cj.jobname = j.jobname
            and (j.hour is null or j.hour = extract(hour from d.start_time at time zone 'UTC'))
        ),
        (
          select 'infinity'::timestamptz
          where exists (
            select 1
            from cron.job cj
            join cron.job_run_details d using (jobid)
            where cj.jobname = j.jobname
          )
        ),
        '-infinity'::timestamptz
      ) as first_run
    ) s
    where (j.hour is null or j.hour = extract(hour from f.at at time zone 'UTC'))
      and (not j.first_of_month_only or extract(day from f.at at time zone 'UTC') = 1)
      and s.first_run < f.at + interval '15 minutes'
  ),
  runs as (
    select e.at, e.jobname, (
      select d.status
      from cron.job j
      join cron.job_run_details d using (jobid)
      where j.jobname = e.jobname
        and d.start_time >= e.at and d.start_time < e.at + interval '15 minutes'
      order by d.start_time desc
      limit 1
    ) as status
    from expected e
  ),
  responses as (
    select f.at,
      coalesce(r.status_code::text, case when r.timed_out then 'timed out' else 'no status' end) as result
    from firing f
    join net._http_response r on r.created >= f.at and r.created < f.at + interval '15 minutes'
    where not exists (select 1 from private.message_push_requests m where m.request_id = r.id)
  ),
  tallies as (
    select f.at,
      coalesce((select jsonb_object_agg(result, n) from (
        select result, count(*)::int as n from responses r where r.at = f.at group by result
      ) grouped), '{}'::jsonb) as by_result,
      (select count(*)::int from responses r where r.at = f.at) as total,
      (select coalesce(sum(e.responses), 0)::int from expected e where e.at = f.at) as expected
    from firing f
  ),
  problems as (
    select format('%s at %s: job run is %s', jobname, to_char(at at time zone 'UTC', 'HH24:MI'), coalesce(status, 'missing')) as problem
    from runs where status is distinct from 'succeeded'
    union all
    select format('a job at %s got a 401, so the vault key may match none of the function''s keys', to_char(at at time zone 'UTC', 'HH24:MI'))
    from tallies where by_result ? '401'
    union all
    select format('%s response(s) at %s were not 200', total - coalesce((by_result ->> '200')::int, 0), to_char(at at time zone 'UTC', 'HH24:MI'))
    from tallies where total <> coalesce((by_result ->> '200')::int, 0)
    union all
    select format('expected %s response(s) at %s, found %s', expected, to_char(at at time zone 'UTC', 'HH24:MI'), total)
    from tallies where total <> expected
  )
  select jsonb_build_object(
    'window', jsonb_build_object('from', (select min(at) from firing), 'to', (select max(at) from firing)),
    'jobs', (select coalesce(jsonb_object_agg(to_char(at at time zone 'UTC', 'HH24:MI') || ' ' || jobname, coalesce(status, 'missing')), '{}'::jsonb) from runs),
    'responses', (select coalesce(jsonb_object_agg(to_char(at at time zone 'UTC', 'HH24:MI'), by_result), '{}'::jsonb) from tallies),
    'problems', (select coalesce(jsonb_agg(problem), '[]'::jsonb) from problems)
  );
$$;

-- ── Who can call what ───────────────────────────────────────────────────────
revoke execute on function
  public.event_date_times(uuid, date),
  public.event_open_dates(uuid),
  public.event_series_lock(uuid),
  public.event_series_hold(uuid, uuid[]),
  public.event_series_apply(uuid, date[], uuid[], text, uuid),
  public.event_series_fill(uuid),
  public.event_series_restore(uuid, date, uuid[]),
  public.event_series_yes_people(uuid),
  public.event_series_counts_settle(uuid, uuid),
  public.event_series_answers_ended(),
  public.event_series_words_ended(),
  public.event_words_mark(),
  public.rsvps_restore_every_date(),
  public.profiles_settle_every_date(),
  public.events_fill_every_date()
  from public, anon, authenticated;

revoke execute on function
  public.rsvp_set_every_date(uuid, uuid[], text, boolean, text, jsonb, jsonb, smallint, smallint, smallint, jsonb),
  public.my_household_every_date(uuid[])
  from public, anon;
grant execute on function
  public.rsvp_set_every_date(uuid, uuid[], text, boolean, text, jsonb, jsonb, smallint, smallint, smallint, jsonb),
  public.my_household_every_date(uuid[])
  to authenticated;
