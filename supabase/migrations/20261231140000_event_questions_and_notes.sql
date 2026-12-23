-- What people tell the hosts with an answer: a note, food needs, and answers to
-- the questions a host asks. The writer owns the note and the short answers;
-- each named person owns their food needs and choices. Only that person and the
-- hosts read them. Additive: rsvp_set() and rsvp_set_for() stay as they are, so
-- an app version that knows none of this keeps saving Going without answers.

-- ── What a host asks ────────────────────────────────────────────────────────
alter table public.events
  add column ask_food_needs boolean not null default false;

comment on column public.events.ask_food_needs is
  'Ask each person for food needs with their answer. Read only from the row answers name: a series'' own row, never a date edited on its own.';

create table public.event_questions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  kind text not null constraint event_questions_kind_check check (kind in ('short_answer', 'choice')),
  prompt text not null constraint event_questions_prompt_check
    check (prompt = btrim(prompt) and char_length(prompt) between 1 and 100),
  is_required boolean not null default false,
  -- With the unique key this is the limit of 3, which holds for two hosts saving at once.
  position smallint not null constraint event_questions_position_check check (position between 1 and 3),
  constraint event_questions_position_key unique (event_id, position) deferrable initially immediate,
  constraint event_questions_id_org_key unique (id, org_id),
  constraint event_questions_id_event_org_key unique (id, event_id, org_id),
  constraint event_questions_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade
);

create index event_questions_org_id_idx on public.event_questions (org_id);

comment on table public.event_questions is
  'What a host asks with an answer, on the event''s root row, so one set covers every date of a repeating event. Once answered, its kind is fixed and it cannot become required.';

create table public.event_question_choices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  question_id uuid not null,
  label text not null constraint event_question_choices_label_check
    check (label = btrim(label) and char_length(label) between 1 and 50),
  position smallint not null constraint event_question_choices_position_check check (position between 1 and 10),
  constraint event_question_choices_position_key unique (question_id, position) deferrable initially immediate,
  constraint event_question_choices_id_question_org_key unique (id, question_id, org_id),
  constraint event_question_choices_question_fkey
    foreign key (question_id, org_id) references public.event_questions (id, org_id) on delete cascade
);

create index event_question_choices_org_id_idx on public.event_question_choices (org_id);

comment on table public.event_question_choices is
  'The choices of a "Choose one" question. None can be deleted once the question is answered.';

-- ── What the writer says ────────────────────────────────────────────────────
-- No key to rsvps: someone who answers only for others has no answer of their own.
create table public.event_answer_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date not null,
  profile_id uuid not null,
  note text not null constraint event_answer_notes_note_check
    check (btrim(note) <> '' and char_length(note) <= 500),
  constraint event_answer_notes_writer_key unique (event_id, occurrence_date, profile_id),
  constraint event_answer_notes_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade,
  constraint event_answer_notes_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_answer_notes_org_id_idx on public.event_answer_notes (org_id);
create index event_answer_notes_profile_id_idx on public.event_answer_notes (profile_id, org_id);

comment on table public.event_answer_notes is
  'A note to the hosts of one date of an event, one per writer, who may have no answer of their own. Keyed like rsvps. Written only by rsvp_answer_set(); gone when the writer''s answer is cleared, or the last one in their household.';

create table public.event_short_answers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  question_id uuid not null,
  occurrence_date date not null,
  profile_id uuid not null,
  answer text not null constraint event_short_answers_answer_check
    check (btrim(answer) <> '' and char_length(answer) <= 200),
  constraint event_short_answers_writer_key unique (question_id, occurrence_date, profile_id),
  constraint event_short_answers_question_fkey
    foreign key (question_id, event_id, org_id)
    references public.event_questions (id, event_id, org_id) on delete cascade,
  constraint event_short_answers_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index event_short_answers_org_id_idx on public.event_short_answers (org_id);
create index event_short_answers_event_idx on public.event_short_answers (event_id, occurrence_date);
create index event_short_answers_profile_id_idx on public.event_short_answers (profile_id, org_id);

comment on table public.event_short_answers is
  'Answers to short-answer questions for one date of an event, one per writer, who may have no answer of their own. Written and cleared with event_answer_notes.';

-- ── What each named person has ──────────────────────────────────────────────
alter table public.rsvps
  add constraint rsvps_answer_org_key unique (event_id, user_id, occurrence_date, org_id);

create table public.event_answer_food_needs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  occurrence_date date not null,
  profile_id uuid not null,
  food_needs text constraint event_answer_food_needs_check
    check (btrim(food_needs) <> '' and char_length(food_needs) <= 500),
  constraint event_answer_food_needs_person_key unique (event_id, occurrence_date, profile_id),
  constraint event_answer_food_needs_answer_fkey
    foreign key (event_id, profile_id, occurrence_date, org_id)
    references public.rsvps (event_id, user_id, occurrence_date, org_id) on delete cascade
);

create index event_answer_food_needs_org_id_idx on public.event_answer_food_needs (org_id);
create index event_answer_food_needs_answer_idx
  on public.event_answer_food_needs (event_id, profile_id, occurrence_date, org_id);

comment on table public.event_answer_food_needs is
  'One person''s food needs for one date of an event. Null means they saved the field empty, so it is not filled in from Supper club again. Gone with their answer.';

create table public.event_choice_answers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  event_id uuid not null,
  question_id uuid not null,
  choice_id uuid not null,
  occurrence_date date not null,
  profile_id uuid not null,
  constraint event_choice_answers_person_key unique (question_id, occurrence_date, profile_id),
  constraint event_choice_answers_question_fkey
    foreign key (question_id, event_id, org_id)
    references public.event_questions (id, event_id, org_id) on delete cascade,
  constraint event_choice_answers_choice_fkey
    foreign key (choice_id, question_id, org_id)
    references public.event_question_choices (id, question_id, org_id) on delete cascade,
  constraint event_choice_answers_answer_fkey
    foreign key (event_id, profile_id, occurrence_date, org_id)
    references public.rsvps (event_id, user_id, occurrence_date, org_id) on delete cascade
);

create index event_choice_answers_org_id_idx on public.event_choice_answers (org_id);
create index event_choice_answers_choice_idx on public.event_choice_answers (choice_id, question_id, org_id);
create index event_choice_answers_answer_idx
  on public.event_choice_answers (event_id, profile_id, occurrence_date, org_id);

comment on table public.event_choice_answers is
  'One person''s choice for a "Choose one" question on one date of an event. Gone with their answer.';

-- ── What the others coming have ─────────────────────────────────────────────
alter table public.event_answer_counts
  add constraint event_answer_counts_id_org_key unique (id, org_id);

create table public.event_others_choices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  counts_id uuid not null,
  question_id uuid not null,
  choice_id uuid not null,
  people smallint not null constraint event_others_choices_people_check check (people between 1 and 9),
  constraint event_others_choices_choice_key unique (counts_id, choice_id),
  constraint event_others_choices_counts_fkey
    foreign key (counts_id, org_id) references public.event_answer_counts (id, org_id) on delete cascade,
  constraint event_others_choices_choice_fkey
    foreign key (choice_id, question_id, org_id)
    references public.event_question_choices (id, question_id, org_id) on delete cascade
);

create index event_others_choices_org_id_idx on public.event_others_choices (org_id);
create index event_others_choices_choice_idx on public.event_others_choices (choice_id, question_id, org_id);

comment on table public.event_others_choices is
  'How many of a household''s others coming have each choice, under its event_answer_counts row and gone with it. Hosts read them through event_attendee_choices(), because the row says whose household it is.';

-- ── Who reads and writes ────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['event_questions', 'event_question_choices', 'event_answer_notes',
    'event_short_answers', 'event_answer_food_needs', 'event_choice_answers', 'event_others_choices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format($p$create policy "org isolation" on public.%I
      as restrictive for all to anon, authenticated
      using (org_id = (select public.app_request_org_id()))
      with check (org_id = (select public.app_request_org_id()))$p$, t);
  end loop;
  -- The events row is read under its own policy, so none of these say more than
  -- the event itself does.
  foreach t in array array['event_answer_notes', 'event_short_answers',
    'event_answer_food_needs', 'event_choice_answers'] loop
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

grant insert, delete on table public.event_questions, public.event_question_choices to authenticated;
grant update (kind, prompt, is_required, position) on table public.event_questions to authenticated;
grant update (label, position) on table public.event_question_choices to authenticated;

create policy "Group members can view event questions" on public.event_questions
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (select 1 from public.events e where e.id = event_questions.event_id and e.org_id = event_questions.org_id)
  );

create policy "Hosts can add event questions" on public.event_questions
  for insert to authenticated
  with check (
    org_id = (select public.app_request_org_id())
    and public.event_is_root(event_id) and public.can_manage_event(event_id)
  );

create policy "Hosts can change event questions" on public.event_questions
  for update to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_manage_event(event_id))
  with check (org_id = (select public.app_request_org_id()) and public.can_manage_event(event_id));

create policy "Hosts can delete event questions" on public.event_questions
  for delete to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_manage_event(event_id));

create policy "Group members can view question choices" on public.event_question_choices
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_questions q
      where q.id = event_question_choices.question_id and q.org_id = event_question_choices.org_id
    )
  );

create policy "Hosts can add question choices" on public.event_question_choices
  for insert to authenticated
  with check (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_questions q
      where q.id = event_question_choices.question_id and q.org_id = event_question_choices.org_id
        and q.kind = 'choice' and public.can_manage_event(q.event_id)
    )
  );

create policy "Hosts can change question choices" on public.event_question_choices
  for update to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_questions q
      where q.id = event_question_choices.question_id and q.org_id = event_question_choices.org_id
        and public.can_manage_event(q.event_id)
    )
  )
  with check (org_id = (select public.app_request_org_id()));

create policy "Hosts can delete question choices" on public.event_question_choices
  for delete to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_questions q
      where q.id = event_question_choices.question_id and q.org_id = event_question_choices.org_id
        and public.can_manage_event(q.event_id)
    )
  );

-- The counts row is read under its own policy: the household's own only.
create policy "Households read their own others' choices" on public.event_others_choices
  for select to authenticated
  using (
    org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.event_answer_counts c
      where c.id = event_others_choices.counts_id and c.org_id = event_others_choices.org_id
    )
  );

-- ── What locks once people answer ───────────────────────────────────────────
create function public.event_question_answered(_question_id uuid) returns boolean
  language sql stable set search_path = ''
as $$
  select exists (select 1 from public.event_short_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_choice_answers a where a.question_id = _question_id)
    or exists (select 1 from public.event_others_choices a where a.question_id = _question_id);
$$;

comment on function public.event_question_answered(uuid) is
  'Internal: whether anyone has answered a question, on any date.';

create function public.event_questions_lock() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if public.event_question_answered(old.id) then
    raise exception 'people have answered this question' using errcode = 'EQ001';
  end if;
  return new;
end;
$$;

comment on function public.event_questions_lock() is
  'Refuses a new kind, or optional to required, once a question is answered (EQ001). SECURITY DEFINER because a host changes a question without a right to every answer row it is checked against; it reads only answers to the row''s own id and writes nothing. The org is the row''s own (org_id is not updatable).';

create trigger event_questions_lock
  before update on public.event_questions
  for each row when (new.kind <> old.kind or (new.is_required and not old.is_required))
  execute function public.event_questions_lock();

create function public.event_question_choices_lock() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  -- Waits out an answer being saved. No row means the question, or the church,
  -- is being deleted and takes its choices along.
  perform 1
  from public.event_questions q
  join public.organizations o on o.id = q.org_id
  where q.id = old.question_id and q.org_id = old.org_id
  for update of q;
  if found and public.event_question_answered(old.question_id) then
    raise exception 'people have answered this question' using errcode = 'EQ001';
  end if;
  return old;
end;
$$;

comment on function public.event_question_choices_lock() is
  'Refuses to delete a choice once its question is answered (EQ001), except when the question itself is going. SECURITY DEFINER because a host has no right to every answer row it checks; it writes nothing. The org is the row''s own.';

create trigger event_question_choices_lock
  before delete on public.event_question_choices
  for each row execute function public.event_question_choices_lock();

create function public.event_answered_questions(_event_id uuid) returns uuid[]
  language sql stable security definer set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(q.id), '{}')
  from public.event_questions q
  where q.event_id = _event_id
    and q.org_id = public.app_request_org_id()
    and public.can_manage_event(_event_id)
    and public.event_question_answered(q.id);
$$;

comment on function public.event_answered_questions(uuid) is
  'The questions of an event that someone has answered, for someone who can manage it; empty for anyone else. SECURITY DEFINER because a household''s others'' choices are hidden from hosts. Org resolved from auth.uid() only.';

-- ── Saving the questions ────────────────────────────────────────────────────
-- _questions: [{id, kind, prompt, is_required, choices: [{id, label}]}], in order.
-- The form makes the ids, so saving the same form twice stores it once.
-- _read: what the form read as stored, in the same shape. One left out of _questions is deleted.
create function public.event_questions_save(_event_id uuid, _questions jsonb, _read jsonb)
  returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _asked int := pg_catalog.jsonb_array_length(_questions);
  _saved int;
  _kept uuid[] := array(select (q ->> 'id')::uuid from pg_catalog.jsonb_array_elements(_questions) q);
  _kept_choices uuid[] := array(
    select (c ->> 'id')::uuid
    from pg_catalog.jsonb_array_elements(_questions) q
    cross join pg_catalog.jsonb_array_elements(coalesce(q -> 'choices', '[]')) c);
  _stored uuid[] := array(select (q ->> 'id')::uuid from pg_catalog.jsonb_array_elements(_read) q);
  _stored_choices uuid[] := array(
    select (c ->> 'id')::uuid
    from pg_catalog.jsonb_array_elements(_read) q
    cross join pg_catalog.jsonb_array_elements(coalesce(q -> 'choices', '[]')) c);
  _removed uuid[] := array(select s from pg_catalog.unnest(_stored) s where s <> all (_kept));
begin
  if not (public.event_is_root(_event_id) and public.can_manage_event(_event_id)) then
    raise exception 'only a host can change what an event asks' using errcode = '42501';
  end if;
  perform 1 from public.event_questions q where q.event_id = _event_id order by q.id for update;

  -- Another host added a question or choice this form never showed, or deleted one it
  -- still holds, which the insert below would bring back without its answers.
  if exists (
    select 1 from public.event_questions q
    where q.event_id = _event_id and q.id <> all (_stored) and q.id <> all (_kept)
  ) or exists (
    select 1 from pg_catalog.unnest(_stored) s
    where s = any (_kept)
      and not exists (select 1 from public.event_questions q where q.id = s and q.event_id = _event_id)
  ) or exists (
    select 1 from public.event_question_choices c
    join public.event_questions q on q.id = c.question_id
    where q.event_id = _event_id and c.id <> all (_stored_choices) and c.id <> all (_kept_choices)
  ) or exists (
    select 1 from pg_catalog.unnest(_stored_choices) s
    where s = any (_kept_choices)
      and not exists (select 1 from public.event_question_choices c where c.id = s)
  ) then
    raise exception 'the questions changed since they were read' using errcode = 'EQ003';
  end if;

  -- Another host reworded or reordered something this form read, which the upsert below
  -- would put back. What this save sends passes too: a save whose reply was lost has landed.
  -- Order is compared, not position: a question deleted on its own leaves a gap.
  if exists (
    select 1
    from public.event_questions q
    join pg_catalog.jsonb_array_elements(_read) r on (r ->> 'id')::uuid = q.id
    where q.event_id = _event_id and not exists (
      select 1 from pg_catalog.jsonb_array_elements(_read || _questions) v
      where (v ->> 'id')::uuid = q.id and v ->> 'kind' = q.kind
        and pg_catalog.btrim(v ->> 'prompt') = q.prompt
        and coalesce((v ->> 'is_required')::boolean, false) = q.is_required)
  ) or exists (
    select 1
    from public.event_question_choices c
    join public.event_questions q on q.id = c.question_id
    where q.event_id = _event_id and c.id = any (_stored_choices) and not exists (
      select 1
      from pg_catalog.jsonb_array_elements(_read || _questions) v
      cross join pg_catalog.jsonb_array_elements(coalesce(v -> 'choices', '[]')) x
      where (x ->> 'id')::uuid = c.id and pg_catalog.btrim(x ->> 'label') = c.label)
  ) or exists (
    select 1 from public.event_questions held
    where held.event_id = _event_id and held.id = any (_stored)
    having pg_catalog.count(*) > 0 and pg_catalog.array_agg(held.id order by held.position) is distinct from
             array(select s from pg_catalog.unnest(_stored) with ordinality u (s, n)
                   where exists (select 1 from public.event_questions q where q.id = s and q.event_id = _event_id)
                   order by n)
       and pg_catalog.array_agg(held.id order by held.position) is distinct from
             array(select k from pg_catalog.unnest(_kept) with ordinality u (k, n)
                   where k = any (_stored)
                     and exists (select 1 from public.event_questions q where q.id = k and q.event_id = _event_id)
                   order by n)
  ) or exists (
    select 1
    from public.event_question_choices c
    join public.event_questions q on q.id = c.question_id
    where q.event_id = _event_id and c.id = any (_stored_choices)
    group by c.question_id
    having pg_catalog.array_agg(c.id order by c.position) is distinct from
             array(select s from pg_catalog.unnest(_stored_choices) with ordinality u (s, n)
                   where exists (select 1 from public.event_question_choices x where x.id = s and x.question_id = c.question_id)
                   order by n)
       and pg_catalog.array_agg(c.id order by c.position) is distinct from
             array(select k from pg_catalog.unnest(_kept_choices) with ordinality u (k, n)
                   where k = any (_stored_choices)
                     and exists (select 1 from public.event_question_choices x where x.id = k and x.question_id = c.question_id)
                   order by n)
  ) then
    raise exception 'the questions changed since they were read' using errcode = 'EQ003';
  end if;

  -- A form opened before anyone answered must not drop answers unasked.
  if _removed operator(pg_catalog.&&) public.event_answered_questions(_event_id) then
    raise exception 'people have answered this question' using errcode = 'EQ002';
  end if;
  delete from public.event_questions q where q.event_id = _event_id and q.id = any (_removed);

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(_questions) q
    where q ->> 'kind' = 'choice' and pg_catalog.jsonb_array_length(coalesce(q -> 'choices', '[]')) = 0
  ) then
    raise exception 'a question to choose from needs a choice' using errcode = '22023';
  end if;

  insert into public.event_questions (id, event_id, kind, prompt, is_required, position)
  select (q.value ->> 'id')::uuid, _event_id, q.value ->> 'kind', pg_catalog.btrim(q.value ->> 'prompt'),
         coalesce((q.value ->> 'is_required')::boolean, false), q.ordinality
  from pg_catalog.jsonb_array_elements(_questions) with ordinality q
  on conflict (id) do update
    set kind = excluded.kind, prompt = excluded.prompt,
        is_required = excluded.is_required, position = excluded.position
    where event_questions.event_id = _event_id;
  get diagnostics _saved = row_count;
  if _saved <> _asked then
    raise exception 'a question belongs to another event' using errcode = '42501';
  end if;

  delete from public.event_question_choices c
  using pg_catalog.jsonb_array_elements(_questions) q
  where c.question_id = (q ->> 'id')::uuid
    and (q ->> 'kind' <> 'choice' or not exists (
      select 1 from pg_catalog.jsonb_array_elements(q -> 'choices') kept
      where (kept ->> 'id')::uuid = c.id
    ));

  select count(*) into _asked
  from pg_catalog.jsonb_array_elements(_questions) q
  cross join pg_catalog.jsonb_array_elements(q -> 'choices') c
  where q ->> 'kind' = 'choice';
  insert into public.event_question_choices (id, question_id, label, position)
  select (c.value ->> 'id')::uuid, (q ->> 'id')::uuid, pg_catalog.btrim(c.value ->> 'label'), c.ordinality
  from pg_catalog.jsonb_array_elements(_questions) q
  cross join pg_catalog.jsonb_array_elements(q -> 'choices') with ordinality c
  where q ->> 'kind' = 'choice'
  on conflict (id) do update
    set label = excluded.label, position = excluded.position
    where event_question_choices.question_id = excluded.question_id;
  get diagnostics _saved = row_count;
  if _saved <> _asked then
    raise exception 'a choice belongs to another question' using errcode = '42501';
  end if;
end;
$$;

comment on function public.event_questions_save(uuid, jsonb, jsonb) is
  'Stores an event''s questions and choices in the order given and deletes each question and choice of _read left out of them, all or none. Runs as the caller, so the tables'' own policies decide. Raises EQ001 for a change an answered question refuses, EQ002 when an answered one is left out (delete its row to confirm), EQ003 when a question or choice was added, deleted, reworded or reordered since _read, 22023 for a "Choose one" question with no choice, 23514 past a limit, 23505 when another host adds one at the same moment.';

-- _event: the events columns to set, with the id the form made, so adding again
-- after a lost reply changes the same event instead of adding a second.
create function public.event_add(_event jsonb, _questions jsonb default '[]') returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _id uuid := (_event ->> 'id')::uuid;
  _columns text;
  _changes text;
begin
  select pg_catalog.string_agg(pg_catalog.format('%I', k), ', '),
         pg_catalog.string_agg(pg_catalog.format('%1$I = excluded.%1$I', k), ', ')
    into _columns, _changes
  from pg_catalog.jsonb_object_keys(_event) k;
  -- Only the columns sent, so the rest keep their defaults.
  execute pg_catalog.format(
    'insert into public.events (%1$s) select %1$s from pg_catalog.jsonb_populate_record(null::public.events, $1)
     on conflict (id) do update set %2$s', _columns, _changes) using _event;

  -- What is stored stands as what was read: this form is the only one that has the event.
  perform public.event_questions_save(_id, _questions, (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'is_required', q.is_required,
        'choices', (select coalesce(pg_catalog.jsonb_agg(
                        pg_catalog.jsonb_build_object('id', c.id, 'label', c.label) order by c.position), '[]')
                    from public.event_question_choices c where c.question_id = q.id)
      ) order by q.position), '[]')
    from public.event_questions q where q.event_id = _id));
end;
$$;

comment on function public.event_add(jsonb, jsonb) is
  'Adds an event with its questions, both or neither: one without them would take Going with no required answer. Runs as the caller, so the policies and triggers on events and its questions decide, as for a direct insert. Raises what they and event_questions_save() raise.';

-- ── Saving an answer with what is said ──────────────────────────────────────
-- _short_answers: [{question_id, answer}]
-- _people: [{profile_id, food_needs, choices: [{question_id, choice_id}]}]
-- _others_choices: [{choice_id, people}]
create function public.rsvp_answer_set(
  _event_id uuid,
  _occurrence_date date,
  _profile_ids uuid[],
  _status text,
  _note text default null,
  _short_answers jsonb default '[]',
  _people jsonb default '[]',
  _others_adults smallint default null,
  _others_kids smallint default null,
  _childcare_kids smallint default null,
  _others_choices jsonb default null
) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _family uuid;
  _asks_food boolean;
  _asks_others boolean;
  _said text := nullif(pg_catalog.btrim(_note, E' \t\r\n'), '');
  _counts_id uuid;
  _others int;
begin
  if _status is null then
    raise exception 'clearing a reply says nothing with it' using errcode = '22023';
  end if;
  if _others_choices is not null and _status <> 'yes' then
    raise exception 'only a Going answer has counts' using errcode = '22023';
  end if;

  perform public.rsvp_set_for(
    _event_id, _occurrence_date, _profile_ids, _status, _others_adults, _others_kids, _childcare_kids);

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(_people) p
    where ((p ->> 'profile_id')::uuid = any (_profile_ids)) is not true
  ) then
    raise exception 'an answer is only for the people it names' using errcode = '42501';
  end if;

  select e.ask_food_needs, e.ask_head_counts and e.allow_others into _asks_food, _asks_others
  from public.events e
  where e.id = _event_id and e.org_id = _org;

  -- Holds off a host's change to what is asked until this is saved.
  perform 1 from public.event_questions q
  where q.org_id = _org and q.event_id = _event_id
  order by q.id
  for share;

  _family := public.current_family_id();
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family, _me));

  -- The writer's own words, as given.
  if _said is null then
    delete from public.event_answer_notes n
    where n.org_id = _org and n.event_id = _event_id
      and n.occurrence_date = _occurrence_date and n.profile_id = _me;
  else
    insert into public.event_answer_notes (org_id, event_id, occurrence_date, profile_id, note)
    values (_org, _event_id, _occurrence_date, _me, _said)
    on conflict (event_id, occurrence_date, profile_id) do update set note = excluded.note;
  end if;

  -- Only the questions sent: a form read before one was added never showed its answer.
  delete from public.event_short_answers a
  where a.org_id = _org and a.event_id = _event_id
    and a.occurrence_date = _occurrence_date and a.profile_id = _me
    and a.question_id in (
      select (given ->> 'question_id')::uuid from pg_catalog.jsonb_array_elements(_short_answers) given);
  insert into public.event_short_answers (org_id, event_id, question_id, occurrence_date, profile_id, answer)
  select distinct on (q.id) _org, _event_id, q.id, _occurrence_date, _me,
         pg_catalog.btrim(a ->> 'answer', E' \t\r\n')
  from pg_catalog.jsonb_array_elements(_short_answers) a
  join public.event_questions q
    on q.id = (a ->> 'question_id')::uuid and q.org_id = _org and q.event_id = _event_id
   and q.kind = 'short_answer'
  where pg_catalog.btrim(a ->> 'answer', E' \t\r\n') <> '';

  -- The caller's own food needs and choices as given; an empty one for anyone
  -- else keeps what is stored, since the form never shows it. No food_needs at
  -- all is a form that didn't ask, not a person who saved it empty.
  if _asks_food then
    insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
    select distinct on (given.person) _org, _event_id, _occurrence_date, given.person, given.food_needs
    from (
      select (p ->> 'profile_id')::uuid as person, p ? 'food_needs' as asked,
             nullif(pg_catalog.btrim(p ->> 'food_needs', E' \t\r\n'), '') as food_needs
      from pg_catalog.jsonb_array_elements(_people) p
    ) given
    where (given.person = _me and given.asked) or given.food_needs is not null
    on conflict (event_id, occurrence_date, profile_id) do update set food_needs = excluded.food_needs;
  end if;

  delete from public.event_choice_answers a
  where a.org_id = _org and a.event_id = _event_id
    and a.occurrence_date = _occurrence_date and a.profile_id = _me
    and a.question_id in (
      select (given ->> 'question_id')::uuid
      from pg_catalog.jsonb_array_elements(_people) p
      cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
      where (p ->> 'profile_id')::uuid = _me);
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select distinct on (c.question_id, (p ->> 'profile_id')::uuid)
         _org, _event_id, c.question_id, c.id, _occurrence_date, (p ->> 'profile_id')::uuid
  from pg_catalog.jsonb_array_elements(_people) p
  cross join pg_catalog.jsonb_array_elements(coalesce(p -> 'choices', '[]')) given
  join public.event_question_choices c
    on c.id = (given ->> 'choice_id')::uuid and c.question_id = (given ->> 'question_id')::uuid and c.org_id = _org
  join public.event_questions q
    on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
  on conflict (question_id, occurrence_date, profile_id) do update set choice_id = excluded.choice_id;

  if _status = 'yes' and exists (
    select 1
    from public.event_questions q
    where q.org_id = _org and q.event_id = _event_id and q.is_required
      and case q.kind
        when 'short_answer' then not exists (
          select 1 from public.event_short_answers a
          where a.question_id = q.id and a.occurrence_date = _occurrence_date and a.profile_id = _me)
        else exists (
          select 1 from pg_catalog.unnest(_profile_ids) as person
          where not exists (
            select 1 from public.event_choice_answers a
            where a.question_id = q.id and a.occurrence_date = _occurrence_date and a.profile_id = person))
        end
  ) then
    raise exception 'a required question has no answer' using errcode = 'EA001';
  end if;

  -- Left alone when neither is sent: that form doesn't ask for others.
  if num_nonnulls(_others_adults, _others_kids, _others_choices) = 0 then
    return;
  end if;
  if not _asks_others then
    if pg_catalog.jsonb_array_length(coalesce(_others_choices, '[]')) > 0 then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    return;
  end if;

  select c.id, c.others_adults + c.others_kids into _counts_id, _others
  from public.event_answer_counts c
  where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    and case when _family is null then c.profile_id = _me else c.family_id = _family end;
  _others := coalesce(_others, 0);

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(_others_choices) given
    join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
    join public.event_questions q on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id
    group by q.id
    having sum((given ->> 'people')::int) > _others
  ) then
    raise exception 'more choices than others coming' using errcode = 'EA003';
  end if;

  if _others_choices is not null and _counts_id is not null then
    delete from public.event_others_choices o
    where o.org_id = _org and o.counts_id = _counts_id
      and o.question_id in (
        select c.question_id
        from pg_catalog.jsonb_array_elements(_others_choices) given
        join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org);
    insert into public.event_others_choices (org_id, counts_id, question_id, choice_id, people)
    select _org, _counts_id, q.id, c.id, (given ->> 'people')::smallint
    from pg_catalog.jsonb_array_elements(_others_choices) given
    join public.event_question_choices c on c.id = (given ->> 'choice_id')::uuid and c.org_id = _org
    join public.event_questions q
      on q.id = c.question_id and q.org_id = _org and q.event_id = _event_id and q.kind = 'choice'
    where (given ->> 'people')::int <> 0;
  end if;

  -- The triggers keep the stored choices from passing the stored others.
  if exists (
    select 1 from public.event_questions q
    where q.org_id = _org and q.event_id = _event_id and q.kind = 'choice' and q.is_required
      and _others > (
        select coalesce(sum(o.people), 0) from public.event_others_choices o
        where o.org_id = _org and o.counts_id = _counts_id and o.question_id = q.id)
  ) then
    raise exception 'others coming have no choice' using errcode = 'EA002';
  end if;
end;
$$;

comment on function public.rsvp_answer_set(uuid, date, uuid[], text, text, jsonb, jsonb, smallint, smallint, smallint, jsonb) is
  'Saves an answer through rsvp_set_for(), which makes every check on the caller, the event and the people named, and with it what is said to the hosts: the caller''s own note and short answers as given, named or not; the caller''s own food needs and choices as given when named; anyone else''s only when filled in; and the others'' choices when sent. Only the questions sent are replaced: one sent with an empty answer, a null choice_id or no people is emptied, and one left out keeps what is stored. All of it or none. Tenant anchor: the caller''s own profiles row; every row read or written carries that org_id. Raises EA001 for Going without a required answer, EA002 for too few others'' choices on a required question, EA003 for too many on any, 42501 for values for someone not named, 22023 for no status, and what rsvp_set_for() raises. An answer to a question or choice deleted since is dropped. The only path that writes any of these answer tables.';

-- ── Clearing ────────────────────────────────────────────────────────────────
-- A set lowered by an app version that sends no choices keeps none past it.
create function public.event_answer_counts_trim_choices() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.event_others_choices o
  where o.org_id = new.org_id and o.counts_id = new.id
    and o.question_id in (
      select s.question_id from public.event_others_choices s
      where s.org_id = new.org_id and s.counts_id = new.id
      group by s.question_id
      having sum(s.people) > new.others_adults + new.others_kids);
  return null;
end;
$$;

comment on function public.event_answer_counts_trim_choices() is
  'After a set''s others coming go down, deletes its choices for each question that now has more than that. SECURITY DEFINER because it writes a table no member can. The org is the row''s own.';

create trigger event_answer_counts_trim_choices
  after update on public.event_answer_counts
  for each row when (new.others_adults + new.others_kids < old.others_adults + old.others_kids)
  execute function public.event_answer_counts_trim_choices();

create function public.event_words_settle(
  _org_id uuid, _event_id uuid, _occurrence_date date, _family_id uuid, _profile_id uuid)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _writers uuid[];
begin
  -- Two people clearing at once would each still see the other's answer.
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family_id, _profile_id));

  select pg_catalog.array_agg(p.id) into _writers
  from public.profiles p
  where p.org_id = _org_id
    and case when _family_id is null then p.id = _profile_id else p.family_id = _family_id end;

  if exists (
    select 1 from public.rsvps r
    where r.org_id = _org_id and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date and r.user_id = any (_writers)
  ) then
    return;
  end if;
  delete from public.event_answer_notes n
  where n.org_id = _org_id and n.event_id = _event_id
    and n.occurrence_date = _occurrence_date and n.profile_id = any (_writers);
  delete from public.event_short_answers a
  where a.org_id = _org_id and a.event_id = _event_id
    and a.occurrence_date = _occurrence_date and a.profile_id = any (_writers);
end;
$$;

comment on function public.event_words_settle(uuid, uuid, date, uuid, uuid) is
  'Internal: deletes the notes and short answers of one household, or one person with none, for a date once nobody of it has an answer left. Called only by the triggers on rsvps and profiles, which pass the org and household of their own rows.';

create function public.rsvps_clear_words() returns trigger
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
    and n.occurrence_date = old.occurrence_date and n.profile_id = old.user_id;
  delete from public.event_short_answers a
  where a.org_id = old.org_id and a.event_id = old.event_id
    and a.occurrence_date = old.occurrence_date and a.profile_id = old.user_id;
  if _family is not null then
    perform public.event_words_settle(old.org_id, old.event_id, old.occurrence_date, _family, old.user_id);
  end if;
  return null;
end;
$$;

comment on function public.rsvps_clear_words() is
  'After an answer is cleared, by any path, deletes that person''s note and short answers for the date, and those of their household once nobody in it has an answer left. SECURITY DEFINER because it deletes rows of other people that no member can. The org is the rsvps row''s own, the household the profiles row''s in that org.';

create trigger rsvps_clear_words
  after delete on public.rsvps
  for each row execute function public.rsvps_clear_words();

create function public.profiles_clear_words() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _set record;
begin
  for _set in
    select w.event_id, w.occurrence_date, w.family_id, w.holder
    from (
      select n.event_id, n.occurrence_date, p.family_id, coalesce(p.family_id, p.id) as holder
      from public.event_answer_notes n
      join public.profiles p on p.id = n.profile_id and p.org_id = n.org_id
      where n.org_id = old.org_id and (p.family_id = old.family_id or p.id = old.id)
      union
      select a.event_id, a.occurrence_date, p.family_id, coalesce(p.family_id, p.id)
      from public.event_short_answers a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.org_id = old.org_id and (p.family_id = old.family_id or p.id = old.id)
    ) w
    order by w.event_id, w.occurrence_date, w.holder
  loop
    perform public.event_words_settle(
      old.org_id, _set.event_id, _set.occurrence_date, _set.family_id, _set.holder);
  end loop;
  return null;
end;
$$;

comment on function public.profiles_clear_words() is
  'After a person is deleted or changes household, deletes the notes and short answers their old household, and they themselves, no longer have any answer beside. SECURITY DEFINER because it deletes rows of other people that no member can. The org and the old household are the profiles row''s own.';

create trigger profiles_clear_words_on_update
  after update of family_id on public.profiles
  for each row when (old.family_id is distinct from new.family_id)
  execute function public.profiles_clear_words();

create trigger profiles_clear_words_on_delete
  after delete on public.profiles
  for each row execute function public.profiles_clear_words();

-- ── What hosts read ─────────────────────────────────────────────────────────
create function public.event_choice_totals(_event_id uuid, _occurrence_date date)
  returns table (choice_id uuid, people int)
  language sql stable security definer set search_path = ''
as $$
  with event as (
    select e.org_id, e.ask_head_counts and e.allow_others as asks_others
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.can_manage_event(e.id)
      and e.series_id is null
  ),
  going as (
    select g.profile_id, g.family_id
    from event cross join public.event_going_people(_event_id, _occurrence_date) g
  ),
  chosen as (
    select a.choice_id, 1 as people
    from event
    join public.event_choice_answers a
      on a.org_id = event.org_id and a.event_id = _event_id and a.occurrence_date = _occurrence_date
    join going g on g.profile_id = a.profile_id
    union all
    select o.choice_id, o.people
    from event
    join public.event_answer_counts c
      on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    join public.event_others_choices o on o.counts_id = c.id and o.org_id = c.org_id
    where event.asks_others
      and exists (
        select 1 from going g
        where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                   else g.family_id = c.family_id end)
  )
  select chosen.choice_id, sum(chosen.people)::int from chosen group by chosen.choice_id;
$$;

comment on function public.event_choice_totals(uuid, date) is
  'How many of the people coming to one date have each choice, others coming included, for someone who can manage the event; no rows for anyone else. A choice nobody has is left out. Who counts is event_going_people()''s to say. Org resolved from auth.uid() only.';

create function public.event_food_needs(_event_id uuid, _occurrence_date date)
  returns table (profile_id uuid, food_needs text)
  language sql stable security definer set search_path = ''
as $$
  select f.profile_id, f.food_needs
  from public.events e
  cross join public.event_going_people(_event_id, _occurrence_date) g
  join public.event_answer_food_needs f
    on f.org_id = e.org_id and f.event_id = e.id
   and f.occurrence_date = _occurrence_date and f.profile_id = g.profile_id
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.can_manage_event(e.id)
    and e.series_id is null
    and e.ask_food_needs
    and f.food_needs is not null;
$$;

comment on function public.event_food_needs(uuid, date) is
  'The food needs of each person coming to one date, for someone who can manage the event; no rows for anyone else, or while the event does not ask. Who counts is event_going_people()''s to say. Org resolved from auth.uid() only.';

-- Which entry of a host's list each set goes under, for the counts and the
-- choices both. See event_attendee_counts().
create function public.event_attendee_sets(_event_id uuid, _occurrence_date date)
  returns table (counts_id uuid, family_id uuid, profile_id uuid, going_kids int)
  language sql stable set search_path = ''
as $$
  with event as (
    select e.org_id, e.group_id
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.can_manage_event(e.id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.family_id, g.profile_id, g.is_child, p.is_unlisted, p.last_name, p.first_name,
      -- Who has a row in the caller's list: the group's people, and whoever
      -- else the profiles policy lets the caller read.
      (p.role <> 'pending' and exists (
        select 1 from public.group_members gm
        where gm.group_id = event.group_id and gm.org_id = event.org_id and gm.profile_id = p.id
      ))
      or public.is_admin()
      or p.family_id = public.current_family_id()
      or (not p.is_unlisted and p.role in ('member', 'admin')
          and (public.org_directory_visible() or public.shares_group_with(p.id))) as has_row
    from event
    cross join public.event_going_people(_event_id, _occurrence_date) g
    join public.profiles p on p.id = g.profile_id and p.org_id = event.org_id
  )
  select
    c.id,
    case when under.is_unlisted then null else c.family_id end,
    case when under.is_unlisted then under.profile_id else c.profile_id end,
    behind.kids
  from event
  join public.event_answer_counts c
    on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
  cross join lateral (
    select (count(*) filter (where g.is_child))::int as kids
    from going g
    where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
  ) behind
  cross join lateral (
    select g.profile_id, g.is_unlisted
    from going g
    where g.has_row
      and case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
    order by g.is_unlisted, g.last_name, g.first_name, g.profile_id
    limit 1
  ) under;
$$;

comment on function public.event_attendee_sets(uuid, date) is
  'Internal: each household''s set for one date with the entry of the caller''s list it goes under, for someone who can manage the event. Read by event_attendee_counts() and event_attendee_choices(), so the two always agree.';

create or replace function public.event_attendee_counts(_event_id uuid, _occurrence_date date)
  returns table (
    family_id uuid,
    profile_id uuid,
    others_adults smallint,
    others_kids smallint,
    childcare_kids smallint
  )
  language sql stable security definer set search_path = ''
as $$
  select
    s.family_id,
    s.profile_id,
    case when e.allow_others then c.others_adults else 0 end::smallint,
    case when e.allow_others then c.others_kids else 0 end::smallint,
    case when e.ask_childcare
      then least(c.childcare_kids, s.going_kids + case when e.allow_others then c.others_kids else 0 end)
      else 0 end::smallint
  from public.event_attendee_sets(_event_id, _occurrence_date) s
  join public.event_answer_counts c on c.id = s.counts_id
  join public.events e on e.id = c.event_id and e.org_id = c.org_id;
$$;

create function public.event_attendee_choices(_event_id uuid, _occurrence_date date)
  returns table (family_id uuid, profile_id uuid, choice_id uuid, people smallint)
  language sql stable security definer set search_path = ''
as $$
  select s.family_id, s.profile_id, o.choice_id, o.people
  from public.event_attendee_sets(_event_id, _occurrence_date) s
  join public.event_others_choices o on o.counts_id = s.counts_id
  join public.events e on e.id = _event_id and e.org_id = o.org_id
  where e.allow_others;
$$;

comment on function public.event_attendee_choices(uuid, date) is
  'The choices of each household''s others coming to one date, under the same household or person as event_attendee_counts(), for someone who can manage the event; no rows for anyone else. Org resolved from auth.uid() only.';

-- ── Which quick answers open the form ───────────────────────────────────────
create function public.event_ids_opening_form(_group_ids uuid[]) returns uuid[]
  language sql stable security invoker set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(e.id), '{}')
  from public.events e
  where e.org_id = public.app_request_org_id()
    and e.group_id = any (_group_ids)
    and e.series_id is null
    and (e.ask_food_needs or exists (
      select 1 from public.event_questions q
      where q.event_id = e.id and q.org_id = e.org_id and q.is_required
    ));
$$;

comment on function public.event_ids_opening_form(uuid[]) is
  'The events of these groups whose Going needs the answer form: a required question, or food needs. Root rows only, so compare with the event a reply names. Runs as the caller.';

-- ── Linking a member without an account ─────────────────────────────────────
-- As before, and an event reply that moves takes its food needs and choices.
-- Where both answered one date the account's reply is kept with its own.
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

  with moved as (
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select _org, r.event_id, _account, r.status, r.occurrence_date
    from public.rsvps r
    where r.org_id = _org and r.user_id = _member
    on conflict (event_id, user_id, occurrence_date) do nothing
    returning event_id, occurrence_date
  )
  select coalesce(array_agg(m.event_id), '{}'), coalesce(array_agg(m.occurrence_date), '{}')
    into _moved_events, _moved_dates
  from moved m;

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
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies with their food needs and choices, and class teaching move to the account, keeping one row where both hold the same one, and the member without an account is deleted. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';

-- ── Who can call what ───────────────────────────────────────────────────────
revoke execute on function
  public.event_question_answered(uuid),
  public.event_questions_lock(),
  public.event_question_choices_lock(),
  public.event_answer_counts_trim_choices(),
  public.event_words_settle(uuid, uuid, date, uuid, uuid),
  public.rsvps_clear_words(),
  public.profiles_clear_words(),
  public.event_attendee_sets(uuid, date)
  from public, anon, authenticated;

revoke execute on function
  public.event_answered_questions(uuid),
  public.event_questions_save(uuid, jsonb, jsonb),
  public.event_add(jsonb, jsonb),
  public.rsvp_answer_set(uuid, date, uuid[], text, text, jsonb, jsonb, smallint, smallint, smallint, jsonb),
  public.event_choice_totals(uuid, date),
  public.event_food_needs(uuid, date),
  public.event_attendee_choices(uuid, date),
  public.event_ids_opening_form(uuid[])
  from public, anon;

grant execute on function
  public.event_answered_questions(uuid),
  public.event_questions_save(uuid, jsonb, jsonb),
  public.event_add(jsonb, jsonb),
  public.rsvp_answer_set(uuid, date, uuid[], text, text, jsonb, jsonb, smallint, smallint, smallint, jsonb),
  public.event_choice_totals(uuid, date),
  public.event_food_needs(uuid, date),
  public.event_attendee_choices(uuid, date),
  public.event_ids_opening_form(uuid[])
  to authenticated;
