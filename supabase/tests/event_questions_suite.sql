-- What people say to the hosts with an answer: who reads a note, food needs,
-- short answers and choices; what rsvp_answer_set() saves and refuses; when
-- what was said goes with an answer; what a host can change once people have
-- answered; and what the hosts' totals add up.
--
-- Henry and Chloe are a household with a kid who has no account, Kit. Ida and
-- Ned are another, and Ida is hidden from the directory. Sol has no household.
-- Lee leads the group, Cody co-hosts the weekly event with no permission, and
-- Otto leads another group. Ada is a church admin in no group.
--
-- Run it on the stack that has this branch's migrations (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_questions_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  who text;
  person uuid;
  home uuid;
  home_2 uuid;
  grp uuid;
  grp_2 uuid;
  made uuid;
begin
  org_a := public.provision_organization('Questions Org A', 'lee@questions.example.test');
  org_b := public.provision_organization('Questions Org B', 'owner-b@questions.example.test');
  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;

  insert into public.access_requests (org_id, name, email, status)
  select org_a, w, w || '@questions.example.test', 'approved'
  from unnest(array['henry', 'chloe', 'ida', 'ned', 'sol', 'cody', 'otto', 'ada']) as w;
  foreach who in array array['lee', 'owner-b', 'henry', 'chloe', 'ida', 'ned', 'sol', 'cody', 'otto', 'ada'] loop
    person := gen_random_uuid();
    insert into auth.users (id, email) values (person, who || '@questions.example.test');
    update public.profiles set first_name = who, last_name = 'Asked', family_id = null where id = person;
    perform set_config('eq.' || replace(who, '-', '_'), person::text, true);
  end loop;
  update public.profiles set role = 'admin' where id = current_setting('eq.ada')::uuid;

  insert into public.group_members (org_id, group_id, profile_id, role)
  select org_a, grp, current_setting('eq.' || w)::uuid, case when w = 'lee' then 'leader' else 'member' end
  from unnest(array['lee', 'henry', 'chloe', 'ida', 'ned', 'sol', 'cody']) as w;
  insert into public.group_members (org_id, group_id, profile_id, role)
    values (org_a, grp_2, current_setting('eq.otto')::uuid, 'leader');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into home;
  insert into public.family_units (org_id, family_name) values (org_a, 'Other house') returning id into home_2;
  person := gen_random_uuid();
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (person, org_a, grp, 'kit', 'Asked', current_setting('eq.lee')::uuid);
  insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
  update public.profiles set family_id = home, relationship = 'child' where id = person;
  perform set_config('eq.kit', person::text, true);
  update public.profiles set family_id = home
    where id in (current_setting('eq.henry')::uuid, current_setting('eq.chloe')::uuid);
  update public.profiles set family_id = home_2
    where id in (current_setting('eq.ida')::uuid, current_setting('eq.ned')::uuid);
  update public.profiles set is_unlisted = true where id = current_setting('eq.ida')::uuid;

  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode,
                             ask_head_counts, allow_others, others_limit, ask_food_needs)
    values (org_a, grp, 'Weekly', '2031-11-02 10:00-05', 'weekly', 'never', true, true, 5, true) returning id into made;
  perform set_config('eq.weekly', made::text, true);
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (org_a, made, grp, current_setting('eq.cody')::uuid);
  insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date)
    values (org_a, grp, 'Weekly, moved', '2031-11-14 10:00-05', made, '2031-11-16 10:00-05') returning id into made;
  perform set_config('eq.moved', made::text, true);
  insert into public.events (org_id, group_id, title, start_time)
    values (org_a, grp, 'Asks nothing', '2031-11-02 10:00-05') returning id into made;
  perform set_config('eq.plain', made::text, true);
  insert into public.events (org_id, group_id, title, start_time)
    values (org_a, grp, 'Counts for hosts', '2031-11-02 10:00-05') returning id into made;
  perform set_config('eq.counts', made::text, true);

  foreach who in array array['meal', 'song', 'side', 'extra', 'chicken', 'veg', 'salad', 'bread', 'fish'] loop
    perform set_config('eq.' || who, gen_random_uuid()::text, true);
  end loop;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('eq.' || _name)::uuid;
$$;

-- The rows a signed-in person's statement wrote, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('eq.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql;
    get diagnostics n = row_count;
    out := n::text;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('eq.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql into out;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- What is stored for an event, as a form reads it.
create function pg_temp.stored(_event text) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'is_required', q.is_required,
      'choices', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label) order by c.position), '[]')
                  from public.event_question_choices c where c.question_id = q.id)
    ) order by q.position), '[]')
  from public.event_questions q where q.event_id = pg_temp.id(_event);
$$;

-- Questions as a form holds them. _q: "name:kind:required:prompt:choice=Label,choice=Label;…"
create function pg_temp.form(_q text) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', pg_temp.id(split_part(q, ':', 1)), 'kind', split_part(q, ':', 2),
      'is_required', split_part(q, ':', 3) = 'required', 'prompt', split_part(q, ':', 4),
      'choices', (select coalesce(jsonb_agg(jsonb_build_object('id', pg_temp.id(split_part(c, '=', 1)), 'label', split_part(c, '=', 2)) order by n), '[]')
                  from unnest(string_to_array(nullif(split_part(q, ':', 5), ''), ',')) with ordinality as x (c, n))
    ) order by o), '[]')
  from unnest(string_to_array(nullif(_q, ''), ';')) with ordinality as y (q, o);
$$;

-- Saves questions as someone whose form read what is stored now, unless told what it read.
create function pg_temp.ask(_who text, _event text, _q text, _read jsonb default null) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_questions_save(%L, %L, %L)', pg_temp.id(_event),
    pg_temp.form(_q), coalesce(_read, pg_temp.stored(_event))));
$$;

-- Saves an answer. _people: "henry/No nuts/meal=chicken,side=;kit//…", where "side=" is a question shown and left empty;
-- a "-" for food needs, or for the song, sends none at all.
create function pg_temp.answer(
  _who text, _event text, _day date, _named text, _status text,
  _note text default null, _song text default null, _people text default '',
  _adults int default null, _others text default null, _kids int default 0) returns text language sql as $$
  select pg_temp.wrote(_who, format(
    'select public.rsvp_answer_set(%L, %L, %L, %L, %L, %L, %L, %L::smallint, %L::smallint, null, %L)',
    pg_temp.id(_event), _day,
    (select array_agg(pg_temp.id(n)) from unnest(string_to_array(_named, ',')) n), _status, _note,
    case when _song = '-' then '[]'::jsonb
         else jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('song'), 'answer', coalesce(_song, ''))) end,
    (select coalesce(jsonb_agg(jsonb_build_object(
        'profile_id', pg_temp.id(split_part(p, '/', 1)),
        'choices', (select coalesce(jsonb_agg(jsonb_build_object('question_id', pg_temp.id(split_part(c, '=', 1)), 'choice_id', pg_temp.id(nullif(split_part(c, '=', 2), '')))), '[]')
                    from unnest(string_to_array(nullif(split_part(p, '/', 3), ''), ',')) c))
        || case split_part(p, '/', 2) when '-' then '{}' else jsonb_build_object('food_needs', split_part(p, '/', 2)) end), '[]')
     from unnest(string_to_array(nullif(_people, ''), ';')) p),
    _adults, case when _adults is null then null else _kids end,
    case when _others is null then null else
      (select coalesce(jsonb_agg(jsonb_build_object('choice_id', pg_temp.id(split_part(o, '=', 1)), 'people', split_part(o, '=', 2)::int)), '[]')
       from unnest(string_to_array(nullif(_others, ''), ',')) o) end));
$$;

-- What is stored for one person on one date, past row security.
create function pg_temp.held(_who text, _event text, _day date) returns text language sql stable as $$
  select concat_ws('|',
    'answer ' || coalesce((select status from public.rsvps where user_id = pg_temp.id(_who) and event_id = pg_temp.id(_event) and occurrence_date = _day), 'none'),
    'note ' || (select note from public.event_answer_notes where profile_id = pg_temp.id(_who) and event_id = pg_temp.id(_event) and occurrence_date = _day),
    'short ' || (select answer from public.event_short_answers where profile_id = pg_temp.id(_who) and event_id = pg_temp.id(_event) and occurrence_date = _day),
    'food ' || (select coalesce(food_needs, '(empty)') from public.event_answer_food_needs where profile_id = pg_temp.id(_who) and event_id = pg_temp.id(_event) and occurrence_date = _day),
    'chose ' || (select string_agg(c.label, ',' order by c.label) from public.event_choice_answers a join public.event_question_choices c on c.id = a.choice_id
                 where a.profile_id = pg_temp.id(_who) and a.event_id = pg_temp.id(_event) and a.occurrence_date = _day));
$$;

create function pg_temp.others(_event text, _day date) returns text language sql stable as $$
  select coalesce(string_agg(o.people || ' ' || c.label, ',' order by c.label), '')
  from public.event_others_choices o
  join public.event_question_choices c on c.id = o.choice_id
  join public.event_answer_counts s on s.id = o.counts_id
  where s.event_id = pg_temp.id(_event) and s.occurrence_date = _day;
$$;

create function pg_temp.totals(_who text, _event text, _day date) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select coalesce(string_agg(c.label || '' '' || t.people, '','' order by c.label), '''')
     from public.event_choice_totals(%L, %L) t join public.event_question_choices c on c.id = t.choice_id',
    pg_temp.id(_event), _day));
$$;

-- ── The questions ───────────────────────────────────────────────────────────
select is(pg_temp.ask('henry', 'weekly', 'meal:choice:required:Meal:chicken=Chicken'), '42501',
  'a member cannot add a question');
select is(pg_temp.ask('otto', 'weekly', 'meal:choice:required:Meal:chicken=Chicken'), '42501',
  'nor can another group''s leader');
select is(pg_temp.ask('lee', 'moved', 'meal:choice:required:Meal:chicken=Chicken'), '42501',
  'a date edited on its own takes no questions');
select is(pg_temp.wrote('lee', format('insert into public.event_questions (event_id, kind, prompt, position) values (%L, ''choice'', ''Q'', 1)', pg_temp.id('moved'))),
  '42501', 'not by a direct write either');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Meal'), '22023', 'a question to choose from needs a choice');
select is(pg_temp.ask('cody', 'weekly', 'meal:choice:required:Meal:chicken=Chicken,veg=Vegetarian;song:short_answer:optional:  A song?  '), '1',
  'a co-host adds two questions');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Meal:chicken=Chicken,veg=Vegetarian;song:short_answer:optional:A song?'), '1',
  'saving them again stores them once');
select is(pg_temp.read_as('henry', format('select string_agg(position || prompt || is_required, '','' order by position) from public.event_questions where event_id = %L', pg_temp.id('weekly'))),
  '1Mealtrue,2A song?false', 'a member of the group reads them, in order and trimmed');
select is(pg_temp.read_as('henry', 'select count(*) from public.event_question_choices'), '2', 'with their choices');
select is(pg_temp.read_as('otto', 'select count(*) from public.event_questions'), '0', 'someone in another group reads none');
select is(pg_temp.read_as('ada', 'select count(*) from public.event_questions'), '0', 'nor does a church admin outside the group');
select is(pg_temp.read_as('otto', 'select count(*) from public.event_question_choices'), '0', 'someone in another group reads none of their choices');
select is(pg_temp.read_as('ada', 'select count(*) from public.event_question_choices'), '0', 'nor does a church admin outside the group');
select is(pg_temp.ask('lee', 'weekly', 'song:short_answer:optional:A song?;meal:choice:required:Meal:veg=Vegetarian,chicken=Chicken'), '1',
  'two questions and two choices swap places in one save');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Meal:chicken=Chicken,veg=Vegetarian;song:short_answer:optional:A song?;side:choice:optional:Side:salad=Salad,bread=Bread;extra:short_answer:optional:More'),
  '23514', 'a fourth question is refused');
select is(pg_temp.wrote('lee', format('insert into public.event_questions (event_id, kind, prompt, position) values (%L, ''choice'', ''Q'', 2)', pg_temp.id('weekly'))),
  '23505', 'and so is a second one in a place that is taken');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:' || repeat('x', 101) || ':chicken=Chicken'), '23514', 'a question over 100 characters is refused');
select is(pg_temp.ask('lee', 'weekly', 'song:short_answer:optional:A song?;meal:choice:required:Meal:chicken=' || repeat('x', 51)), '23514', 'a choice over 50 is refused');
select is(pg_temp.ask('lee', 'counts', 'meal:choice:required:Stolen:chicken=Chicken'), '42501', 'a question of another event is refused');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Meal:chicken=Chicken,veg=Vegetarian;song:short_answer:optional:A song?;side:choice:optional:Side:salad=Salad,bread=Bread'),
  '1', 'three are stored');

-- ── Required answers ────────────────────────────────────────────────────────
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'yes'), 'EA001', 'Going without a required choice is refused');
select is(pg_temp.held('sol', 'weekly', '2031-11-02'), 'answer none', 'and nothing of it is stored');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'maybe', 'Might be late'), '1', 'Maybe saves without it');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'no', 'Away that week'), '1', 'and so does Can''t go');
select is(pg_temp.held('sol', 'weekly', '2031-11-02'), 'answer no|note Away that week', 'with the note as it was last written');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', null), '22023', 'a clear is not saved here');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'no', repeat('x', 501)), '23514', 'a note over 500 characters is refused');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'no', null, repeat('x', 201)), '23514', 'a short answer over 200 is refused');
select is(pg_temp.answer('sol', 'moved', '2031-11-14', 'sol', 'no'), '22023', 'an answer names the series, as before');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol,henry', 'no'), '42501', 'someone outside the household is refused');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'no', null, null, 'henry/x/'), '42501', 'and so are values for someone not named');
select is(pg_temp.answer('otto', 'weekly', '2031-11-02', 'otto', 'no', 'Hello'), '42501', 'someone outside the group says nothing');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'yes', ' ', 'Doxology', 'sol/ Shellfish /meal=veg'), '1', 'Going saves with it');
select is(pg_temp.held('sol', 'weekly', '2031-11-02'), 'answer yes|short Doxology|food Shellfish|chose Vegetarian',
  'an empty note clears the one before');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'yes', null, null, 'sol//meal=veg'), '1', 'food needs saved empty');
select is(pg_temp.held('sol', 'weekly', '2031-11-02'), 'answer yes|food (empty)|chose Vegetarian', 'are kept as empty, and the short answer goes');

-- ── A household's answer ────────────────────────────────────────────────────
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken;kit/No milk/meal=veg', 1, 'chicken=1'), '1', 'Henry answers for himself and Kit, with one other coming');
select is(pg_temp.held('henry', 'weekly', '2031-11-02'), 'answer yes|note See you there|short Abide with me|food No nuts|chose Chicken',
  'his note, short answer, food needs and choice are his');
select is(pg_temp.held('kit', 'weekly', '2031-11-02'), 'answer yes|food No milk|chose Vegetarian',
  'Kit has food needs and a choice, and no note');
select is(pg_temp.others('weekly', '2031-11-02'), '1 Chicken', 'and the other has a choice');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 1, 'chicken=0,veg=0'), 'EA002', 'an other with no choice is refused on a required question');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 1, 'chicken=1,veg=1'), 'EA003', 'more choices than others is refused');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 1, 'chicken=1,salad=2'), 'EA003', 'on an optional question too');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 3, 'chicken=1,veg=2,salad=1'), '1', 'an optional one can have fewer');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry,kit', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 2, 'chicken=1,veg=2'), 'EA003', 'fewer others than before are checked against the new number');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken'), '1', 'a save that sends no counts');
select is(pg_temp.others('weekly', '2031-11-02'), '1 Chicken,1 Salad,2 Vegetarian', 'leaves the others'' choices alone');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, ''2031-11-02'', %L, ''yes'', 1::smallint, 0::smallint)',
  pg_temp.id('weekly'), array[pg_temp.id('henry')])), '1', 'an older app lowers the others');
select is(pg_temp.others('weekly', '2031-11-02'), '1 Salad', 'and only the question that no longer fits loses its choices');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry', 'yes', 'See you there', 'Abide with me',
  'henry/No nuts/meal=chicken', 1, 'chicken=1,salad=0'), '1', 'Henry puts it back');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry', 'maybe', null, null, '', null, 'chicken=1'), '22023', 'Maybe brings no others');

-- An older app saved others with no choice, and the quick form never shows them.
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, ''2031-11-16'', %L, ''yes'', 1::smallint, 0::smallint)',
  pg_temp.id('weekly'), array[pg_temp.id('henry')])), '1', 'an older app brings one other, with no choice');
select is(pg_temp.answer('henry', 'weekly', '2031-11-16', 'henry', 'yes', null, null, 'henry//meal=chicken'), '1',
  'a save that sends no counts is not refused over them');

-- A form opened before the song and the side were asked sends neither.
select is(pg_temp.answer('henry', 'weekly', '2031-12-07', 'henry', 'yes', 'Hi', 'Doxology', 'henry//meal=chicken,side=salad', 1, 'chicken=1,salad=1'), '1',
  'Henry answers every question');
select is(pg_temp.answer('henry', 'weekly', '2031-12-07', 'henry', 'yes', 'Hi again', '-', 'henry//meal=veg', 1, 'chicken=0,veg=1'), '1',
  'and saves again from a form that shows only the meal');
select is(pg_temp.held('henry', 'weekly', '2031-12-07') || ' / ' || pg_temp.others('weekly', '2031-12-07'),
  'answer yes|note Hi again|short Doxology|food (empty)|chose Salad,Vegetarian / 1 Salad,1 Vegetarian', 'which replaces the meals and keeps the rest');
select is(pg_temp.answer('henry', 'weekly', '2031-12-07', 'henry', 'yes', null, null, 'henry//meal=veg,side=', 1, 'chicken=0,veg=1,salad=0,bread=0'), '1',
  'a form that shows them all, left empty');
select is(pg_temp.held('henry', 'weekly', '2031-12-07') || ' / ' || pg_temp.others('weekly', '2031-12-07'),
  'answer yes|food (empty)|chose Vegetarian / 1 Vegetarian', 'empties them');
select is(pg_temp.answer('henry', 'weekly', '2031-12-07', 'henry', 'yes', null, null, 'henry//meal=', 1, 'veg=1'), 'EA001', 'but a required one can''t be left empty');
select is(pg_temp.wrote('henry', format('select public.rsvp_set(%L, %L, null)', pg_temp.id('weekly'), d)), '1', format('Henry clears %s', d))
from unnest(array['2031-11-16', '2031-12-07']) d;

-- ── Answering again for a household ─────────────────────────────────────────
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'henry,chloe', 'yes', 'I am bringing pie', null,
  'henry//;chloe/Vegan/meal=veg'), '1', 'Chloe answers for both and leaves Henry''s fields empty');
select is(pg_temp.held('henry', 'weekly', '2031-11-02'), 'answer yes|note See you there|short Abide with me|food No nuts|chose Chicken',
  'everything of Henry''s stays');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer yes|note I am bringing pie|food Vegan|chose Vegetarian', 'and hers is stored');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'henry,chloe', 'yes', 'I am bringing pie', null,
  'henry//meal=veg;chloe/Vegan/meal=veg'), '1', 'she then changes his choice');
select is(pg_temp.held('henry', 'weekly', '2031-11-02'), 'answer yes|note See you there|short Abide with me|food No nuts|chose Vegetarian',
  'only the choice changes');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-09', 'henry,chloe', 'yes', null, null, 'henry//;chloe//meal=veg'), 'EA001',
  'on a date Henry has no choice for, the same save is refused');

-- ── Who reads what was said ─────────────────────────────────────────────────
create function pg_temp.reads(_who text, _table text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select coalesce(string_agg(distinct p.first_name, '','' order by p.first_name), '''') from public.%I t join (values %s) as p (id, first_name) on p.id = t.profile_id', _table,
    (select string_agg(format('(%L::uuid, %L)', pg_temp.id(w), w), ',') from unnest(array['henry', 'chloe', 'kit', 'sol']) w)));
$$;
select is(pg_temp.reads('lee', t), 'chloe,henry,kit,sol', format('the leader reads every row of %s', t))
from unnest(array['event_answer_food_needs', 'event_choice_answers']) t;
select is(pg_temp.reads('cody', 'event_answer_notes'), 'chloe,henry', 'a co-host reads every note');
select is(pg_temp.reads('cody', 'event_short_answers'), 'henry', 'and every short answer');
select is(pg_temp.reads('sol', t), case when t in ('event_answer_food_needs', 'event_choice_answers') then 'sol' else '' end,
  format('a member reads only their own %s', t))
from unnest(array['event_answer_notes', 'event_short_answers', 'event_answer_food_needs', 'event_choice_answers']) t;
select is(pg_temp.reads('chloe', t), case when t = 'event_short_answers' then '' else 'chloe' end,
  format('and so does someone who answered for others, in %s', t))
from unnest(array['event_answer_notes', 'event_short_answers', 'event_answer_food_needs', 'event_choice_answers']) t;
select is(pg_temp.reads(w, t), '', format('%s reads nothing in %s', w, t))
from unnest(array['otto', 'ada', 'owner_b']) w,
     unnest(array['event_answer_notes', 'event_short_answers', 'event_answer_food_needs', 'event_choice_answers']) t;
select is(pg_temp.read_as('henry', format('select c.label from public.event_choice_answers a join public.event_question_choices c on c.id = a.choice_id where a.event_id = %L', pg_temp.id('weekly'))),
  'Vegetarian', 'Henry reads the choice Chloe saved for him');
select is(pg_temp.read_as('chloe', 'select count(*) from public.event_others_choices'), '1', 'a household reads its own others'' choices');
select is(pg_temp.read_as(w, 'select count(*) from public.event_others_choices'), '0', format('%s reads none of them', w))
from unnest(array['sol', 'lee', 'cody', 'otto', 'owner_b']) w;

-- No signed-in person writes any of them, a host included.
select is(pg_temp.wrote(w, format('update public.%I set occurrence_date = occurrence_date', t)), '42501', format('%s cannot change %s directly', w, t))
from unnest(array['henry', 'lee']) w,
     unnest(array['event_answer_notes', 'event_short_answers', 'event_answer_food_needs', 'event_choice_answers']) t;
select is(pg_temp.wrote('henry', format('delete from public.%I', t)), '42501', format('nor delete from %s', t))
from unnest(array['event_answer_notes', 'event_short_answers', 'event_answer_food_needs', 'event_choice_answers', 'event_others_choices']) t;
select is(pg_temp.wrote('henry', format('update public.event_questions set prompt = ''Mine'' where event_id = %L', pg_temp.id('weekly'))), '0', 'a member changes no question');
select is(pg_temp.wrote('henry', format('delete from public.event_questions where event_id = %L', pg_temp.id('weekly'))), '0', 'and deletes none');
select is(pg_temp.wrote('henry', 'delete from public.event_question_choices'), '0', 'nor a choice');
select is(pg_temp.wrote(w, format('update public.event_question_choices set label = ''Mine'' where question_id = %L', pg_temp.id('meal'))), '0', format('%s changes no choice', w))
from unnest(array['henry', 'otto']) w;
select is(pg_temp.wrote(w, format('insert into public.event_question_choices (question_id, label, position) values (%L, ''Mine'', 9)', pg_temp.id('meal'))), '42501', format('%s adds no choice', w))
from unnest(array['henry', 'otto']) w;
select is(pg_temp.wrote(w, format('insert into public.event_questions (event_id, kind, prompt, position) values (%L, ''short_answer'', ''Mine'', 1)', pg_temp.id('plain'))), '42501', format('%s adds no question', w))
from unnest(array['henry', 'otto']) w;
select is(pg_temp.wrote('lee', format('update public.event_questions set event_id = %L where id = %L', pg_temp.id('plain'), pg_temp.id('side'))), '42501',
  'a host cannot move a question to another event');

-- ── What hosts read ─────────────────────────────────────────────────────────
-- Going: Sol (Vegetarian), Henry and Chloe (Vegetarian), Kit (Vegetarian), one other (Chicken).
select is(pg_temp.totals('cody', 'weekly', '2031-11-02'), 'Chicken 1,Vegetarian 4', 'the totals add the others to the people');
select is(pg_temp.totals('cody', 'weekly', '2031-11-09'), '', 'and are for the date asked');
select is(pg_temp.totals(w, 'weekly', '2031-11-02'), '', format('%s gets no totals', w)) from unnest(array['henry', 'otto', 'ada', 'owner_b']) w;
select is(pg_temp.read_as('lee', format('select string_agg(food_needs, '','' order by food_needs) from public.event_food_needs(%L, ''2031-11-02'')', pg_temp.id('weekly'))),
  'No milk,No nuts,Vegan', 'food needs leave out the one saved empty');
select is(pg_temp.read_as(w, format('select count(*) from public.event_food_needs(%L, ''2031-11-02'')', pg_temp.id('weekly'))), '0', format('%s gets no food needs', w))
from unnest(array['henry', 'otto', 'ada', 'owner_b']) w;
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'maybe', 'I am bringing pie', null, 'chloe/Vegan/meal=veg'), '1', 'Chloe moves to Maybe');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer maybe|note I am bringing pie|food Vegan|chose Vegetarian', 'and keeps what she said');
select is(pg_temp.totals('lee', 'weekly', '2031-11-02'), 'Chicken 1,Vegetarian 3', 'but counts in no total');
select is(pg_temp.read_as('lee', format('select string_agg(food_needs, '','' order by food_needs) from public.event_food_needs(%L, ''2031-11-02'')', pg_temp.id('weekly'))),
  'No milk,No nuts', 'nor in the food needs');
select is(pg_temp.read_as('lee', format('select array_agg(family_id = %L or profile_id is not null)::text || sum(people) from public.event_attendee_choices(%L, ''2031-11-02'')',
    (select family_id from public.profiles where id = pg_temp.id('henry')), pg_temp.id('weekly'))), '{t}1', 'a host reads the others'' choices under the household');
select is(pg_temp.read_as('henry', format('select count(*) from public.event_attendee_choices(%L, ''2031-11-02'')', pg_temp.id('weekly'))), '0', 'a member does not');
select is(pg_temp.answer('ida', 'weekly', '2031-11-02', 'ida', 'yes', null, null, 'ida//meal=chicken', 1, 'chicken=1'), '1', 'Ida, who is hidden, brings one');
select is(pg_temp.read_as('lee', format('select family_id is null and profile_id = %L from public.event_attendee_choices(%L, ''2031-11-02'') where profile_id is not null', pg_temp.id('ida'), pg_temp.id('weekly'))),
  'true', 'whose choice comes under her alone, never her household');
select is(
  pg_temp.read_as('lee', format('select string_agg(concat_ws(''/'', family_id, profile_id), '','' order by family_id, profile_id) from public.event_attendee_choices(%L, ''2031-11-02'')', pg_temp.id('weekly'))),
  pg_temp.read_as('lee', format('select string_agg(concat_ws(''/'', family_id, profile_id), '','' order by family_id, profile_id) from public.event_attendee_counts(%L, ''2031-11-02'')', pg_temp.id('weekly'))),
  'the choices come under the same entries as the counts');

-- One person going on two dates, with something else said for each.
create function pg_temp.food(_day date) returns text language sql as $$
  select pg_temp.read_as('lee', format('select coalesce(string_agg(food_needs, '','' order by food_needs), '''') from public.event_food_needs(%L, %L)', pg_temp.id('weekly'), _day));
$$;
create function pg_temp.others_read(_day date) returns text language sql as $$
  select pg_temp.read_as('lee', format(
    'select coalesce(string_agg(o.people || '' '' || c.label, '','' order by c.label), '''')
     from public.event_attendee_choices(%L, %L) o join public.event_question_choices c on c.id = o.choice_id', pg_temp.id('weekly'), _day));
$$;
select is(pg_temp.answer('sol', 'weekly', '2031-12-07', 'sol', 'yes', null, null, 'sol/Nuts/meal=veg', 1, 'veg=1'), '1', 'Sol is going on one date');
select is(pg_temp.answer('sol', 'weekly', '2031-12-14', 'sol', 'yes', null, null, 'sol/Dairy/meal=chicken', 2, 'chicken=2'), '1', 'and on the next, with other answers');
select is(pg_temp.totals('lee', 'weekly', '2031-12-07') || '|' || pg_temp.food('2031-12-07') || '|' || pg_temp.others_read('2031-12-07'),
  'Vegetarian 2|Nuts|1 Vegetarian', 'the totals, food needs and others'' choices of the first are its own');
select is(pg_temp.totals('lee', 'weekly', '2031-12-14') || '|' || pg_temp.food('2031-12-14') || '|' || pg_temp.others_read('2031-12-14'),
  'Chicken 3|Dairy|2 Chicken', 'and so are the second''s');

-- What was asked for before stays stored, and is neither shown nor added to.
update public.events set ask_food_needs = false, allow_others = false where id = pg_temp.id('weekly');
select is(pg_temp.totals('lee', 'weekly', '2031-12-07') || '|' || pg_temp.food('2031-12-07') || '|' || pg_temp.others_read('2031-12-07'),
  'Vegetarian 1||', 'with both settings off, hosts read no food needs and no others'' choices');
select is(pg_temp.answer('sol', 'weekly', '2031-12-21', 'sol', 'yes', null, null, 'sol/Nuts/meal=veg'), '1', 'an answer still saves');
select is(pg_temp.held('sol', 'weekly', '2031-12-21'), 'answer yes|chose Vegetarian', 'without the food needs sent with it');
select is(pg_temp.answer('sol', 'weekly', '2031-12-21', 'sol', 'yes', null, null, 'sol//meal=veg', null, 'veg=1'), '22023', 'and others'' choices are refused');
update public.events set ask_food_needs = true, allow_others = true where id = pg_temp.id('weekly');

-- A form opened before the host turned food needs on sends none.
select is(pg_temp.answer('sol', 'weekly', '2031-12-28', 'sol', 'yes', null, null, 'sol/-/meal=veg'), '1', 'an answer from a form that never asked for food needs');
select is(pg_temp.held('sol', 'weekly', '2031-12-28'), 'answer yes|chose Vegetarian', 'does not count as food needs saved empty');
select is(pg_temp.answer('sol', 'weekly', '2031-12-28', 'sol', 'yes', null, null, 'sol/Nuts/meal=veg'), '1', 'once asked, Sol gives them');
select is(pg_temp.answer('sol', 'weekly', '2031-12-28', 'sol', 'yes', null, null, 'sol/-/meal=veg'), '1', 'and the older form saves again');
select is(pg_temp.held('sol', 'weekly', '2031-12-28'), 'answer yes|food Nuts|chose Vegetarian', 'which leaves them');

-- ── A writer who is not named ───────────────────────────────────────────────
select is(pg_temp.answer('chloe', 'weekly', '2031-11-23', 'henry', 'yes', 'He is on the early shift', 'Be thou my vision', 'henry//meal=chicken'), '1',
  'Chloe answers for Henry alone');
select is(pg_temp.held('chloe', 'weekly', '2031-11-23'), 'answer none|note He is on the early shift|short Be thou my vision',
  'the note and short answer are hers, and she still has no answer');
select is(pg_temp.held('henry', 'weekly', '2031-11-23'), 'answer yes|chose Chicken', 'none of it is under his name');
select is(pg_temp.read_as('chloe', format('select note from public.event_answer_notes where event_id = %L and occurrence_date = ''2031-11-23''', pg_temp.id('weekly'))),
  'He is on the early shift', 'she reads her note');
select is(pg_temp.read_as('lee', format('select note from public.event_answer_notes where event_id = %L and occurrence_date = ''2031-11-23''', pg_temp.id('weekly'))),
  'He is on the early shift', 'and so does a host');
select is(pg_temp.read_as('henry', format('select (select count(*) from public.event_answer_notes where occurrence_date = ''2031-11-23'') + (select count(*) from public.event_short_answers where occurrence_date = ''2031-11-23'')')),
  '0', 'the person it is for does not');
select is(pg_temp.wrote('henry', format('select public.rsvp_set(%L, ''2031-11-23'', null)', pg_temp.id('weekly'))), '1', 'Henry clears his answer');
select is(pg_temp.held('chloe', 'weekly', '2031-11-23'), 'answer none', 'and her words go with the household''s last answer');

select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'henry', 'yes', 'Ask him about chairs', null, 'henry//meal=veg'), '1', 'on Maybe with a note, she answers for Henry again');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer maybe|note Ask him about chairs|food Vegan|chose Vegetarian',
  'her Maybe, food needs and choice stay, and only the note is new');

-- The writer's own short answer is the one a required question asks for.
select is(pg_temp.wrote('lee', format('delete from public.event_questions where id = %L', pg_temp.id('song'))), '1', 'a host deletes a question with answers, once confirmed');
select is((select count(*)::int from public.event_short_answers), 0, 'and its answers go with it');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Meal:chicken=Chicken,veg=Vegetarian;song:short_answer:required:A song?;side:choice:optional:Side:salad=Salad,bread=Bread'),
  '1', 'a required question added after people answered');
select is(pg_temp.held('henry', 'weekly', '2031-11-02'), 'answer yes|note See you there|food No nuts|chose Vegetarian', 'leaves saved answers as they are');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'henry', 'yes', 'Ask him about chairs', null, ''), 'EA001', 'Going for someone else needs the writer''s short answer');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'henry', 'yes', 'Ask him about chairs', 'Doxology', ''), '1', 'and saves with it');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-30', 'henry', 'yes', null, null, 'henry//meal=chicken'), 'EA001', 'which is asked for again on another date');
select is(pg_temp.answer('henry', 'weekly', '2031-11-02', 'henry', 'yes', 'See you there', null, 'henry//meal=veg'), 'EA001', 'and of each writer');

-- ── Older app versions ──────────────────────────────────────────────────────
select is(pg_temp.wrote('ned', format('select public.rsvp_set(%L, ''2031-11-02'', ''yes'')', pg_temp.id('weekly'))), '1', 'the 3-argument save still stores Going with no answers');
select is(pg_temp.held('ned', 'weekly', '2031-11-02'), 'answer yes', 'and only that');

-- ── Clearing ────────────────────────────────────────────────────────────────
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(%L, ''2031-11-02'', %L)', pg_temp.id('weekly'), array[pg_temp.id('henry')])), '1', 'Henry clears his own');
select is(pg_temp.held('henry', 'weekly', '2031-11-02'), 'answer none', 'his note, food needs and choice go');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer maybe|note Ask him about chairs|short Doxology|food Vegan|chose Vegetarian', 'Chloe''s stay');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set(%L, ''2031-11-02'', null)', pg_temp.id('weekly'))), '1', 'Chloe clears hers with the older save');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer none', 'and hers go too, while Kit is still going');
select is(pg_temp.held('kit', 'weekly', '2031-11-02'), 'answer yes|food No milk|chose Vegetarian', 'and his stay');
select is(pg_temp.others('weekly', '2031-11-02'), '1 Chicken,1 Chicken', 'with the others'' choice');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set_for(%L, ''2031-11-02'', %L)', pg_temp.id('weekly'), array[pg_temp.id('kit')])), '1', 'then Kit''s');
select is(pg_temp.others('weekly', '2031-11-02'), '1 Chicken', 'which takes the household''s others and their choice');

-- Leaving a household, and the last answer going with a person.
select is(pg_temp.answer('chloe', 'plain', '2031-11-02', 'kit', 'yes', 'He will be early'), '1', 'an event that asks nothing takes a note too');
update public.profiles set family_id = null where id = pg_temp.id('kit');
select is(pg_temp.held('chloe', 'plain', '2031-11-02'), 'answer none', 'the writer''s note goes when the one answer leaves her household');
update public.profiles set family_id = (select family_id from public.profiles where id = pg_temp.id('chloe')) where id = pg_temp.id('kit');
select is(pg_temp.answer('chloe', 'plain', '2031-11-02', 'kit', 'yes', 'He will be early'), '1', 'back home, she writes it again');
update public.profiles set family_id = null where id = pg_temp.id('chloe');
select is(pg_temp.held('chloe', 'plain', '2031-11-02'), 'answer none', 'it goes when she is the one who leaves');
update public.profiles set family_id = (select family_id from public.profiles where id = pg_temp.id('henry')) where id = pg_temp.id('chloe');
select is(pg_temp.answer('chloe', 'plain', '2031-11-02', 'kit', 'yes', 'He will be early'), '1', 'and again');
delete from auth.users where id = pg_temp.id('kit');
select is(pg_temp.held('chloe', 'plain', '2031-11-02'), 'answer none', 'and when he is deleted');

-- ── What locks ──────────────────────────────────────────────────────────────
-- Sol's Meal choice is still there.
select is(pg_temp.read_as('cody', format('select public.event_answered_questions(%L) = array[%L::uuid]', pg_temp.id('weekly'), pg_temp.id('meal'))), 'true',
  'a host learns which questions are answered');
select is(pg_temp.read_as('henry', format('select cardinality(public.event_answered_questions(%L))', pg_temp.id('weekly'))), '0', 'a member does not');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:optional:Your meal:chicken=Roast chicken,veg=Vegetarian,fish=Fish;song:short_answer:required:A song?;side:choice:optional:Side:salad=Salad,bread=Bread'),
  '1', 'wording changes, a new choice and required to optional are saved');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:required:Your meal:chicken=Roast chicken,veg=Vegetarian,fish=Fish'), 'EQ001', 'back to required is refused');
select is(pg_temp.ask('lee', 'weekly', 'meal:short_answer:optional:Your meal'), 'EQ001', 'and another kind');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:optional:Your meal:chicken=Roast chicken,veg=Vegetarian'), 'EQ001', 'and a choice deleted, picked or not');
select is(pg_temp.wrote('lee', format('delete from public.event_question_choices where id = %L', pg_temp.id('fish'))), 'EQ001', 'by a direct write too');
select is(pg_temp.wrote('lee', format('update public.event_questions set is_required = true where id = %L', pg_temp.id('meal'))), 'EQ001', 'both ways');
select is(pg_temp.ask('lee', 'weekly', 'song:short_answer:required:A song?'), 'EQ002', 'a save cannot delete an answered question');
select is(pg_temp.ask('lee', 'counts', 'extra:choice:optional:Side:chicken=Chicken'), '42501', 'a choice is not taken from another question');
select is(pg_temp.ask('lee', 'weekly', 'meal:choice:optional:Your meal:chicken=Roast chicken,veg=Vegetarian,fish=Fish;song:short_answer:optional:A song?'), '1', 'one with no answers goes on save');
select is(pg_temp.wrote('lee', format('delete from public.event_questions where id = %L', pg_temp.id('meal'))), '1', 'once confirmed, the answered one goes');
select is((select count(*)::int from public.event_choice_answers) + (select count(*)::int from public.event_others_choices), 0, 'with every answer to it');
select is((select count(*)::int from public.event_question_choices), 0, 'and its choices');

-- Each kind of answer locks a question with none of the others.
create function pg_temp.locks() returns text language sql as $$
  select concat_ws(' ',
    pg_temp.ask('lee', 'counts', 'side:choice:optional:Side:salad=Salad'),
    pg_temp.ask('lee', 'counts', 'side:choice:required:Side:salad=Salad,bread=Bread'),
    pg_temp.ask('lee', 'counts', ''));
$$;
update public.events set ask_head_counts = true, allow_others = true, others_limit = 5 where id = pg_temp.id('counts');
select is(pg_temp.ask('lee', 'counts', 'side:choice:optional:Side:salad=Salad,bread=Bread'), '1', 'another event asks for an optional side');
select is(pg_temp.answer('sol', 'counts', '2031-11-02', 'sol', 'yes', null, null, 'sol//side=salad'), '1', 'Sol picks one and brings nobody');
select is(pg_temp.locks(), 'EQ001 EQ001 EQ002', 'his choice alone keeps the choices, optional, and the question');
select is(pg_temp.held('sol', 'counts', '2031-11-02') || ' / ' || pg_temp.others('counts', '2031-11-02'), 'answer yes|chose Salad / ', 'and is still there');
select is(pg_temp.answer('sol', 'counts', '2031-11-02', 'sol', 'yes', null, null, 'sol//side=', 1, 'salad=1'), '1', 'he brings one other, who picks one, and picks none himself');
select is(pg_temp.locks(), 'EQ001 EQ001 EQ002', 'the others'' choice alone keeps them too');
select is(pg_temp.held('sol', 'counts', '2031-11-02') || ' / ' || pg_temp.others('counts', '2031-11-02'), 'answer yes / 1 Salad', 'and is still there');
select is(pg_temp.wrote('lee', format('delete from public.event_questions where id = %L', pg_temp.id('side'))), '1', 'the question goes once confirmed');
select is(pg_temp.ask('lee', 'counts', 'extra:short_answer:optional:A song?'), '1', 'a short answer is asked for instead');
select is(pg_temp.wrote('sol', format('select public.rsvp_answer_set(%L, ''2031-11-02'', %L, ''yes'', null, %L)', pg_temp.id('counts'), array[pg_temp.id('sol')],
    jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('extra'), 'answer', 'Doxology')))), '1', 'Sol gives one');
select is(concat_ws(' ', pg_temp.ask('lee', 'counts', 'extra:short_answer:required:A song?'), pg_temp.ask('lee', 'counts', 'extra:choice:optional:A song?:salad=Salad'), pg_temp.ask('lee', 'counts', '')),
  'EQ001 EQ001 EQ002', 'which keeps it optional, a short answer, and there');
select is(pg_temp.held('sol', 'counts', '2031-11-02'), 'answer yes|short Doxology', 'with what he said');
select is(pg_temp.wrote('lee', format('delete from public.event_questions where id = %L', pg_temp.id('extra'))), '1', 'it goes once confirmed');
select is(pg_temp.wrote('sol', format('select public.rsvp_set(%L, ''2031-11-02'', null)', pg_temp.id('counts'))), '1', 'and Sol clears his answer');
update public.events set ask_head_counts = false, allow_others = false, others_limit = default where id = pg_temp.id('counts');

-- ── Two hosts at once, and adding again ─────────────────────────────────────
-- 'counts' asks nothing yet. "more" and "late" are two hosts' questions.
do $$ begin
  perform set_config('eq.' || n, gen_random_uuid()::text, true) from unnest(array['more', 'late', 'fresh', 'fresh_q', 'fresh_q2']) n;
end $$;
create function pg_temp.asked(_event text) returns text language sql stable as $$
  select coalesce(string_agg(prompt, ',' order by position), '') from public.event_questions where event_id = pg_temp.id(_event);
$$;
select is(pg_temp.ask('lee', 'counts', 'more:short_answer:optional:One', '[]'), '1', 'one host adds the first question');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two', '[]'), 'EQ003', 'a form that read none is told to read again');
select is(pg_temp.ask('lee', 'counts', 'more:short_answer:optional:One;late:short_answer:optional:Two'), '1', 'and then adds its own');
select is(pg_temp.ask('lee', 'counts', 'more:short_answer:optional:One;late:short_answer:optional:Two', pg_temp.form('more:short_answer:optional:One')), '1',
  'saving again after a lost reply is not a change by someone else');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two', pg_temp.form('more:short_answer:optional:One;late:short_answer:optional:Two')), '1', 'another host deletes the first');
select is(pg_temp.ask('lee', 'counts', 'more:short_answer:optional:One;late:short_answer:optional:Two, fixed', pg_temp.form('more:short_answer:optional:One;late:short_answer:optional:Two')), 'EQ003',
  'a form that still holds it does not bring it back');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two', pg_temp.form('more:short_answer:optional:One;late:short_answer:optional:Two')), '1', 'one that deletes it too is fine');
select is(pg_temp.asked('counts'), 'Two', 'and only the other is left');

-- The same for the choices of one question: both forms opened on X and Y.
do $$ begin
  perform set_config('eq.' || n, gen_random_uuid()::text, true) from unnest(array['pick', 'x', 'y', 'z', 'new', 'l']) n;
end $$;
create function pg_temp.picks() returns text language sql stable as $$
  select (select prompt from public.event_questions where id = pg_temp.id('pick')) || ': '
    || string_agg(label, ',' order by position) from public.event_question_choices where question_id = pg_temp.id('pick');
$$;
-- _read: the choices as that form read them, such as "x=X,y=Y"; empty when it read no such question.
create function pg_temp.pick(_prompt text, _choices text, _read text) returns text language sql as $$
  select pg_temp.ask('lee', 'counts', format('late:short_answer:optional:Two;pick:choice:optional:%s:%s', _prompt, _choices),
    pg_temp.form('late:short_answer:optional:Two' || case when _read = '' then '' else ';pick:choice:optional:Pick:' || _read end));
$$;
select is(pg_temp.pick('Pick', 'x=X,y=Y', ''), '1', 'a question with two choices');
select is(pg_temp.pick('Pick', 'x=X,y=Y,z=Z', 'x=X,y=Y'), '1', 'one host adds a third');
select is(pg_temp.pick('Pick one', 'x=X,y=Y', 'x=X,y=Y'), 'EQ003', 'the other''s older form is told to read again');
select is(pg_temp.picks(), 'Pick: X,Y,Z', 'and the new choice stays');
select is(pg_temp.pick('Pick', 'x=X,y=Y,z=Z', 'x=X,y=Y'), '1', 'saving again after a lost reply is not a change by someone else');
select is(pg_temp.pick('Pick', 'x=X,y=Y', 'x=X,y=Y,z=Z'), '1', 'a form that read all three deletes one');
select is(pg_temp.pick('Pick', 'x=X,y=Y,z=Z', 'x=X,y=Y,z=Z'), 'EQ003', 'and one that still holds it does not bring it back');
select is(pg_temp.picks(), 'Pick: X,Y', 'so two are left');

-- Both forms read the same ids; the other host has since changed what one of them says.
create function pg_temp.stale(_late text, _pick text) returns text language sql as $$
  select pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two;pick:choice:optional:Pick:x=X,y=Y',
    pg_temp.form(_late || ';' || _pick));
$$;
select is(pg_temp.stale('late:short_answer:optional:Too', 'pick:choice:optional:Pick:x=X,y=Y'), '1',
  'what the form sends is what is stored, so nothing is put back');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two;pick:choice:optional:Pick:x=Ex,y=Y'), '1', 'one host rewords a choice');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'a stale label is refused');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Twice;pick:choice:optional:Pick:x=X,y=Y'), '1', 'one host rewords a question');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'a stale prompt is refused');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:required:Two;pick:choice:optional:Pick:x=X,y=Y'), '1', 'one host makes it required');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'and so is a stale Required');
select is(pg_temp.ask('lee', 'counts', 'late:choice:optional:Two:l=L;pick:choice:optional:Pick:x=X,y=Y'), '1', 'one host changes a kind');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'and a stale kind');
select is(pg_temp.ask('lee', 'counts', 'pick:choice:optional:Pick:x=X,y=Y;late:short_answer:optional:Two'), '1', 'one host swaps the questions');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'and a stale question order');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two;pick:choice:optional:Pick:y=Y,x=X'), '1', 'one host swaps the choices');
select is(pg_temp.stale('late:short_answer:optional:Two', 'pick:choice:optional:Pick:x=X,y=Y'), 'EQ003', 'and a stale choice order');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two;pick:choice:optional:Pick:y=Y,x=X;new:short_answer:optional:More'), '1',
  'an unchanged form still adds a question');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two'), '1', 'the question goes again');

create function pg_temp.add_event(_who text, _title text, _questions jsonb default '[]') returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_add(%L, %L)',
    jsonb_build_object('id', pg_temp.id('fresh'), 'title', _title, 'start_time', '2031-11-02T15:00:00Z', 'created_by', pg_temp.id(_who),
      'group_id', (select group_id from public.events where id = pg_temp.id('weekly'))), _questions));
$$;
create function pg_temp.q(_name text, _prompt text) returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('id', pg_temp.id(_name), 'kind', 'short_answer', 'prompt', _prompt, 'is_required', true, 'choices', '[]'::jsonb));
$$;
select is(pg_temp.add_event('henry', 'Mine', pg_temp.q('fresh_q', 'Song')), '42501', 'a member adds no event this way');
select is(pg_temp.add_event('otto', 'Mine', pg_temp.q('fresh_q', 'Song')), '42501', 'nor does another group''s leader');
select is(pg_temp.add_event('lee', 'Supper', pg_temp.q('fresh_q', '')), '23514', 'a question that can''t be saved');
select is((select count(*)::int from public.events where id = pg_temp.id('fresh')), 0, 'leaves no event behind');
select is(pg_temp.add_event('lee', 'Supper', pg_temp.q('fresh_q', 'Song')), '1', 'an event is added with its questions');
select is((select title || '|' || is_rsvp_enabled || '|' || (org_id = (select org_id from public.events where id = pg_temp.id('weekly'))) from public.events where id = pg_temp.id('fresh')),
  'Supper|true|true', 'in the leader''s church, with the defaults of what was not sent');
select is(pg_temp.add_event('lee', 'Late supper', pg_temp.q('fresh_q2', 'Hymn')), '1', 'adding it again');
select is((select title from public.events where id = pg_temp.id('fresh')) || '|' || pg_temp.asked('fresh'), 'Late supper|Hymn', 'changes the same event, questions included');
select is(pg_temp.add_event('henry', 'Mine'), '42501', 'and a member can''t change one by naming its id');
delete from public.events where id = pg_temp.id('fresh');

-- ── Which quick answers open the form ───────────────────────────────────────
create function pg_temp.opens(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select coalesce(string_agg(e.title, '','' order by e.title), '''') from public.events e where e.id = any (public.event_ids_opening_form(%L))',
    (select array_agg(id) from public.groups where name in ('group one', 'group two') and org_id = (select org_id from public.profiles where id = pg_temp.id('lee')))));
$$;
select is(pg_temp.opens('henry'), 'Weekly', 'food needs open it, and a moved date''s own row never does');
update public.events set ask_food_needs = false where id = pg_temp.id('weekly');
select is(pg_temp.opens('henry'), '', 'head counts and an optional question do not');
update public.event_questions set is_required = true where id = pg_temp.id('song');
select is(pg_temp.opens('henry'), 'Weekly', 'a required question does');
select is(pg_temp.opens('otto'), '', 'nobody outside the group learns of it');

-- ── Only the date and event answered ────────────────────────────────────────
-- Chloe's words are on two dates of 'weekly', and on 'counts' on the first date.
create function pg_temp.words(_status text, _named text default 'chloe') returns text language sql as $$
  select pg_temp.answer('chloe', 'weekly', '2031-11-02', _named, _status, 'First date', 'First song')
    || pg_temp.answer('chloe', 'weekly', '2031-11-09', _named, _status, 'Second date', 'Second song')
    || pg_temp.wrote('chloe', format('select public.rsvp_answer_set(%L, ''2031-11-02'', %L, %L, ''Other event'', %L)',
         pg_temp.id('counts'), array[pg_temp.id(_named)], _status,
         jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('late'), 'answer', 'Other song'))));
$$;
create function pg_temp.elsewhere() returns text language sql stable as $$
  select pg_temp.held('chloe', 'weekly', '2031-11-09') || ' / ' || pg_temp.held('chloe', 'counts', '2031-11-02');
$$;
select is(pg_temp.words('maybe'), '111', 'Chloe answers two dates and another event');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'maybe', ' '), '1', 'then saves the first date with nothing said');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer maybe', 'which empties that date');
select is(pg_temp.elsewhere(), 'answer maybe|note Second date|short Second song / answer maybe|note Other event|short Other song',
  'and neither the other date nor the other event');
select is(pg_temp.words('maybe'), '111', 'she says it all again');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set(%L, ''2031-11-02'', null)', pg_temp.id('weekly'))), '1', 'and clears the first date');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer none', 'whose words go');
select is(pg_temp.elsewhere(), 'answer maybe|note Second date|short Second song / answer maybe|note Other event|short Other song',
  'while the other date and event keep theirs');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set(%L, ''2031-11-09'', null), public.rsvp_set(%L, ''2031-11-02'', null)', pg_temp.id('weekly'), pg_temp.id('counts'))),
  '1', 'she clears those too');
select is(pg_temp.words('yes', 'henry'), '111', 'and answers all three for Henry alone');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'yes', 'From Sol', 'Sol song'), '1', 'Sol answers the first date');
select is(pg_temp.wrote('henry', format('select public.rsvp_set(%L, ''2031-11-02'', null)', pg_temp.id('weekly'))), '1', 'Henry clears the first date, his household''s last answer to it');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02'), 'answer none', 'her words for it go, though he still has an answer to the other date and event');
select is(pg_temp.elsewhere(), 'answer none|note Second date|short Second song / answer none|note Other event|short Other song',
  'where her words stay');
select is(pg_temp.held('sol', 'weekly', '2031-11-02'), 'answer yes|note From Sol|short Sol song|food (empty)', 'and another household''s stay too');

-- ── One question, event or household never stands in for another ────────────
update public.events set ask_head_counts = true, allow_others = true, others_limit = 5 where id = pg_temp.id('counts');
select is(pg_temp.ask('lee', 'counts', 'late:short_answer:optional:Two;more:choice:optional:Dish:fish=Fish'), '1', 'another event asks for an optional dish');
select is(pg_temp.ask('lee', 'weekly', 'song:short_answer:optional:A song?;extra:short_answer:required:More'), '1', 'the second short answer is required');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'yes', null, 'Doxology'), 'EA001', 'the first does not count for it');
select is(pg_temp.ask('lee', 'weekly', 'song:short_answer:optional:A song?;side:choice:required:Side:salad=Salad,bread=Bread;meal:choice:optional:Meal:chicken=Chicken,veg=Vegetarian'),
  '1', 'a side is required and a meal is not');
select is(pg_temp.answer('sol', 'weekly', '2031-11-02', 'sol', 'yes', null, null, 'sol//side=salad', 3, 'salad=3,chicken=3'), '1', 'Sol brings three, with both');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'yes', null, null, 'chloe//meal=veg'), 'EA001', 'a meal does not count for the side');
select is(pg_temp.answer('chloe', 'counts', '2031-11-02', 'chloe', 'yes', null, 'Doxology', 'chloe//more=fish,side=salad', 1, 'fish=1,salad=2'), '1',
  'answers to another event''s questions are dropped, and what it requires is not asked');
select is(pg_temp.held('chloe', 'counts', '2031-11-02') || ' / ' || pg_temp.others('counts', '2031-11-02'), 'answer yes|short Other song|chose Fish / 1 Fish',
  'only this event''s are stored, beside the short answer she gave it before');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'yes', null, null, 'chloe//side=bread', 1, ''), 'EA002', 'Sol''s others do not count for hers');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'yes', null, null, 'chloe//side=bread', 1, 'veg=1'), 'EA002', 'nor their meal for the side');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'yes', null, null, 'chloe//side=bread', 3, 'bread=3,veg=1'), '1',
  'three others are allowed here, though she brings one to the other event');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set_for(%L, ''2031-11-02'', %L, ''yes'', 2::smallint, 0::smallint)',
  pg_temp.id('weekly'), array[pg_temp.id('chloe')])), '1', 'an older app lowers hers to two');
select is(pg_temp.others('weekly', '2031-11-02'), '3 Chicken,3 Salad,1 Vegetarian', 'her sides go, her one meal still fits, and Sol''s stay');
select is(pg_temp.answer('chloe', 'weekly', '2031-11-02', 'chloe', 'maybe', null, null, 'chloe//side='), '1', 'she goes to Maybe with no choice');
select is(pg_temp.held('chloe', 'weekly', '2031-11-02') || ' / ' || pg_temp.held('chloe', 'counts', '2031-11-02'), 'answer maybe / answer yes|short Other song|chose Fish',
  'and keeps her choice for the other event');

-- ── Kids among the others coming need choices as adults do ──────────────────
select is(pg_temp.answer('chloe', 'weekly', '2031-12-28', 'chloe', 'yes', null, null, 'chloe//side=bread', 0, '', 1), 'EA002', 'one other kid with no side is refused');
select is(pg_temp.answer('chloe', 'weekly', '2031-12-28', 'chloe', 'yes', null, null, 'chloe//side=bread', 0, 'bread=2', 1), 'EA003', 'and so are two sides for one kid');
select is(pg_temp.answer('chloe', 'weekly', '2031-12-28', 'chloe', 'yes', null, null, 'chloe//side=bread', 0, 'bread=2', 2), '1', 'two kids with two sides are saved');
select is(pg_temp.others('weekly', '2031-12-28'), '2 Bread', 'with both sides');
select is(pg_temp.answer('chloe', 'weekly', '2031-12-28', 'chloe', 'yes', null, null, 'chloe//side=bread', 2, 'bread=3,veg=2', 1), '1', 'two adults and a kid have three sides and two meals');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set_for(%L, ''2031-12-28'', %L, ''yes'', 1::smallint, 1::smallint)',
  pg_temp.id('weekly'), array[pg_temp.id('chloe')])), '1', 'an older app lowers them to one adult and a kid');
select is(pg_temp.others('weekly', '2031-12-28'), '2 Vegetarian', 'the sides go, and the two meals still fit');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set_for(%L, ''2031-12-28'', %L, ''yes'', 1::smallint, 0::smallint)',
  pg_temp.id('weekly'), array[pg_temp.id('chloe')])), '1', 'then takes the kid off');
select is(pg_temp.others('weekly', '2031-12-28'), '', 'and the meals no longer do');

-- ── Supper club's note is never someone else's ──────────────────────────────
-- Lee manages Supper club and can read both notes; the prefill asks for his own parties only.
do $$
declare
  org uuid := (select org_id from public.profiles where id = pg_temp.id('lee'));
  grp uuid := (select id from public.groups where org_id = (select org_id from public.profiles where id = pg_temp.id('lee')) and name = 'group one');
  rot uuid;
  party uuid;
  who text;
begin
  insert into public.supper_rotations (org_id, group_id, title, format, starts_on, ends_on, signup_closes_on, repeat_kind, repeat_weeks, weekday)
    values (org, grp, 'Fall', 'new_tables', '2031-09-01', '2031-12-01', '2031-08-25', 'weeks', 4, 0) returning id into rot;
  foreach who in array array['lee', 'sol'] loop
    insert into public.supper_parties (org_id, rotation_id, group_id) values (org, rot, grp) returning id into party;
    insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id) values (org, party, pg_temp.id(who), rot, grp);
    insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes) values (org, party, rot, grp, who || ' eats no nuts');
  end loop;
end $$;
select is(pg_temp.read_as('lee', 'select count(*) from public.supper_party_notes'), '2', 'non-vacuity: Lee reads both notes');
select is(pg_temp.read_as('lee', 'select string_agg(food_notes, '','') from public.supper_party_notes where party_id = any (public.supper_my_party_ids())'),
  'lee eats no nuts', 'and only his own party''s through supper_my_party_ids()');

select * from finish();
rollback;
