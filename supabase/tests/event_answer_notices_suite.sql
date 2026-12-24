-- What hosts are told about answers to their events: which saves are an answer
-- that changed, which hosts each is queued for, what the two jobs claim and
-- leave out, what pauses a host, what a stopped or refused send leaves, the
-- totals in the daily email, how long it is all kept, and who reads a choice.
--
-- Lee leads the group, Pat has Manage calendar, Tia has it through a team,
-- Maker made each event and Cohost co-hosts it. Adam is a church admin and a
-- plain member. Dana, Ramon and their kid Sam, who has no account, are a
-- household. Sol has none, Hal is in the group and hidden, Otto is in another
-- group, and n1 to n3 fill dates. Each event starts with only Lee a host who
-- can be reached, so most checks read one host.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_answer_notices_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  lee uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  who text;
  person uuid;
  reyes uuid;
  grp uuid;
  grp_2 uuid;
  crew uuid;
begin
  org_a := public.provision_organization('Answers Org A', 'lee@answers.example.test');
  org_b := public.provision_organization('Answers Org B', 'owner-b@answers.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@answers.example.test'), (owner_b, 'owner-b@answers.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('an.org_a', org_a::text, true);
  perform set_config('an.org_b', org_b::text, true);
  perform set_config('an.lee', lee::text, true);
  perform set_config('an.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('an.grp', grp::text, true);
  perform set_config('an.grp_2', grp_2::text, true);

  foreach who in array array['pat', 'tia', 'maker', 'cohost', 'adam', 'dana', 'ramon', 'sol', 'hal', 'otto', 'n1', 'n2', 'n3'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@answers.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@answers.example.test');
    update public.profiles set family_id = null, first_name = who, last_name = 'x', is_unlisted = (who = 'hal') where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('an.' || who, person::text, true);
  end loop;
  update public.profiles set role = 'admin' where id = current_setting('an.adam')::uuid;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('an.pat')::uuid, 'calendar');
  insert into public.teams (org_id, group_id, name) values (org_a, grp, 'Crew') returning id into crew;
  insert into public.team_members (org_id, team_id, profile_id) values (org_a, crew, current_setting('an.tia')::uuid);
  insert into public.team_permissions (org_id, team_id, group_id, permission) values (org_a, crew, grp, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  person := gen_random_uuid();
  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (person, org_a, grp, 'sam', 'x', lee);
  insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
  update public.profiles set family_id = reyes, relationship = 'child' where id = person;
  perform set_config('an.sam', person::text, true);
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('an.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('an.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('an.' || _name)::uuid;
$$;
create function pg_temp.name(_id uuid) returns text language sql stable as $$
  select first_name from public.profiles where id = _id;
$$;
create function pg_temp.day(_n int) returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date + 3 + 7 * _n;
$$;
create function pg_temp.at(_n int) returns timestamptz language sql stable as $$
  select (pg_temp.day(_n) + time '10:00') at time zone 'America/New_York';
$$;

-- One statement as a signed-in person: the value it reads, or the SQLSTATE.
create function pg_temp.act(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('an.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql into out;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  -- Each client call is a transaction of its own; this suite is one.
  perform set_config('app.event_answer_moves', '', true);
  return coalesce(out, '');
end $$;
create function pg_temp.serve(_sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role service_role;
  execute _sql into out;
  reset role;
  return coalesce(out, '');
end $$;

create function pg_temp.answer(_who text, _status text, _event text, _n int default 0) returns text language sql as $$
  select pg_temp.act(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), pg_temp.day(_n), _status));
$$;
create function pg_temp.ids(_names text[]) returns uuid[] language sql stable as $$
  select array_agg(pg_temp.id(n)) from unnest(_names) n;
$$;
create function pg_temp.save(_who text, _for text[], _status text, _event text, _n int default 0, _adults int default null) returns text language sql as $$
  select pg_temp.act(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L',
      pg_temp.id(_event), pg_temp.day(_n), pg_temp.ids(_for))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || case when _adults is null then '' else format(', _others_adults => %L', _adults) end || ')');
$$;
create function pg_temp.every(_who text, _for text[], _status text, _event text) returns text language sql as $$
  select pg_temp.act(_who, format('select count(*) from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L',
      pg_temp.id(_event), pg_temp.ids(_for)) || case when _status is null then '' else format(', _status => %L', _status) end || ')');
$$;
create function pg_temp.choose(_who text, _choice text, _event text) returns text language sql as $$
  select pg_temp.act(_who, format('select public.event_answer_choice_set(%L, %L)', pg_temp.id(_event), _choice));
$$;

-- A phone with notifications on, or none; and the Email switch with it.
create function pg_temp.reach(_who text, _phone boolean, _email boolean default false) returns void language plpgsql as $$
begin
  delete from public.push_devices where profile_id = pg_temp.id(_who);
  if _phone then
    insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
      values (pg_temp.id('org_a'), pg_temp.id(_who), 'ExponentPushToken[an-' || _who || ']', 'ios');
  end if;
  insert into public.notification_choices (org_id, profile_id, email_answers) values (pg_temp.id('org_a'), pg_temp.id(_who), _email)
    on conflict (profile_id) do update set email_answers = excluded.email_answers, push_answers = true;
end $$;

create function pg_temp.event(_name text, _dates int default 1, _limit int default null) returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count,
                             spot_limit, ask_head_counts, allow_others, others_limit, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, pg_temp.at(0), pg_temp.at(0) + interval '1 hour',
            case when _dates > 1 then 'weekly' end, case when _dates > 1 then 'count' end, case when _dates > 1 then _dates end,
            _limit, true, true, 5, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('an.' || _name, made::text, true);
end $$;

-- What is logged for an event: "dana 0 none>yes; sam * none>yes 2", with the
-- date's number, or * and how many dates for every date.
create function pg_temp.logged(_event text) returns text language sql stable as $$
  select coalesce(string_agg(line, '; ' order by line), '') from (
    select pg_temp.name(c.profile_id) || case
      when c.occurrence_date is null then ' * ' || (select string_agg(distinct (v ->> 0) || '>' || (v ->> 1), ',') from jsonb_each(c.changes) as x (k, v))
        || ' ' || (select count(*) from jsonb_each(c.changes))
      else ' ' || (c.occurrence_date - pg_temp.day(0)) / 7 || ' '
        || (c.changes -> c.occurrence_date::text ->> 0) || '>' || (c.changes -> c.occurrence_date::text ->> 1) end as line
    from public.event_answer_changes c where c.event_id = pg_temp.id(_event)) l;
$$;
-- Who a not yet told answer is queued for: "cohost daily, lee each"; (known) when they did it.
create function pg_temp.queued(_event text) returns text language sql stable as $$
  select coalesce(string_agg(line, ', ' order by line), '') from (
    select pg_temp.name(t.host_id) || ' ' || t.mode || case when t.is_known then ' (known)' else '' end as line
    from public.event_answer_tells t join public.event_answer_changes c on c.id = t.change_id
    where c.event_id = pg_temp.id(_event) and t.settled_at is null) l;
$$;
create function pg_temp.forget() returns void language sql as $$
  delete from public.event_answer_changes where org_id = pg_temp.id('org_a');
  delete from public.queued_emails where org_id = pg_temp.id('org_a');
$$;

-- What a claim hands over: "lee: dana none>yes, sol yes>no"; every host on its own.
create function pg_temp.claim(_mode text default 'daily', _before timestamptz default now() + interval '1 second', _org text default 'org_a')
  returns text language sql as $$
  select pg_temp.serve(format($q$
    select string_agg(pg_temp.name(h.host_id) || ': ' || (
      select string_agg(pg_temp.name((t ->> 'person')::uuid) || ' '
          || coalesce((select string_agg(distinct (v ->> 0) || '>' || (v ->> 1), ',') from jsonb_each(t -> 'changes') as x (k, v)), '-')
          || case when (t ->> 'pushed')::boolean then ' pushed' else '' end, ', ' order by (t ->> 'change')::bigint)
      from jsonb_array_elements(h.tells) t), ' | ' order by pg_temp.name(h.host_id))
    from public.event_answer_claim(%L, %L, %L, 20) h$q$, pg_temp.id(_org), _mode, _before));
$$;
grant execute on function pg_temp.name(uuid), pg_temp.id(text), pg_temp.day(int) to service_role;
-- What stands claimed becomes stale, as after a firing that was cut off.
create function pg_temp.stale() returns void language sql as $$
  update public.event_answer_tells set claimed_at = now() - interval '11 minutes' where claimed_at is not null;
$$;
-- Everything not settled goes into one notice for a host, as the job stamps it.
create function pg_temp.stamp(_who text, _notice uuid, _is_push boolean) returns text language sql as $$
  select pg_temp.serve(format('select public.event_answer_stamp(%L, %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id(_who), _notice,
    (select array_agg(change_id) from public.event_answer_tells where host_id = pg_temp.id(_who) and settled_at is null), _is_push));
$$;
create function pg_temp.settle(_notice uuid, _email boolean) returns text language sql as $$
  select pg_temp.serve(format('select public.event_answer_settle(%L, %L, %L, %L)', pg_temp.id('org_a'), _notice,
    case when _email then '{"to": "lee@answers.example.test"}' end, case when _email then now() + interval '3 days' end));
$$;
create function pg_temp.emails() returns bigint language sql stable as $$
  select count(*) from public.queued_emails where org_id = pg_temp.id('org_a') and answer_notice_id is not null;
$$;

select pg_temp.reach('lee', true);

-- ── What a changed answer is ────────────────────────────────────────────────
select pg_temp.event('once');
select is(pg_temp.answer('dana', 'yes', 'once'), 'yes', 'someone answers');
select is(pg_temp.logged('once'), 'dana 0 none>yes', 'which is a new answer');
select is(pg_temp.queued('once'), 'lee daily', 'queued for the one host who can be reached, once a day when they never chose');
select is(pg_temp.answer('dana', 'yes', 'once'), 'yes', 'the same answer again');
select is(pg_temp.logged('once'), 'dana 0 none>yes', 'is no change');
select pg_temp.answer('dana', 'no', 'once');
select pg_temp.answer('dana', null, 'once');
select is(pg_temp.logged('once'), 'dana 0 no>none; dana 0 none>yes; dana 0 yes>no', 'a different answer and a cleared one are');
select pg_temp.forget();

select is(pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'once'), '', 'one person answers for three');
select is(pg_temp.logged('once'), 'dana 0 none>yes; ramon 0 none>yes; sam 0 none>yes', 'the notice is about each of them');
select is((select count(distinct save_id) from public.event_answer_changes where event_id = pg_temp.id('once')), 1::bigint, 'as one save');
select pg_temp.forget();
select is(pg_temp.save('dana', array['dana', 'sam'], null, 'once'), '', 'they clear it for two of them');
select is(pg_temp.logged('once'), 'dana 0 yes>none; sam 0 yes>none', 'which is told of each');
select is((select count(distinct save_id) from public.event_answer_changes where event_id = pg_temp.id('once')), 1::bigint, 'as one save too');
select pg_temp.forget();
select is(pg_temp.save('dana', array['dana', 'sam'], 'yes', 'once', 0, 1), '', 'a new answer saved together with head counts');
select is(pg_temp.logged('once'), 'dana 0 none>yes; sam 0 none>yes', 'is told like any other');
select pg_temp.forget();
select is(pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'once', 0, 2), '', 'head counts alone');
select is(pg_temp.act('dana', format('select public.rsvp_answer_set(_event_id => %L, _occurrence_date => %L, _profile_ids => %L, _status => ''yes'', _note => ''Bringing pie'', _short_answers => ''[]'', _people => %L)',
  pg_temp.id('once'), pg_temp.day(0), pg_temp.ids(array['dana']),
  jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('dana'), 'food_needs', 'nuts')))), '', 'and a note and food needs');
select is((select note from public.event_answer_notes where event_id = pg_temp.id('once')), 'Bringing pie', 'are saved');
select is(pg_temp.logged('once'), '', 'and tell nobody');

-- ── A full date and its waiting list ────────────────────────────────────────
select pg_temp.event('full', 1, 2);
select pg_temp.answer('n1', 'yes', 'full');
select pg_temp.answer('n2', 'yes', 'full');
select pg_temp.forget();
select pg_temp.answer('sol', 'yes', 'full');
select is(pg_temp.logged('full'), 'sol 0 none>waiting', 'on a full date they joined the waiting list');
select pg_temp.answer('n1', 'no', 'full');
select is(pg_temp.logged('full'), 'n1 0 yes>no; sol 0 none>waiting; sol 0 waiting>yes', 'a spot that opens moves them to Going');
select is(pg_temp.queued('full'), 'lee daily, lee daily, lee daily', 'and hosts are told of both');
select pg_temp.answer('n1', 'yes', 'full');
select pg_temp.forget();
select pg_temp.save('lee', array['lee'], 'yes', 'full');
select pg_temp.forget();
update public.events set spot_limit = 3 where id = pg_temp.id('full');
select is(pg_temp.logged('full'), 'n1 0 waiting>yes', 'so does a higher limit, saved by nobody signed in here');
select is(pg_temp.queued('full'), 'lee daily', 'and is told');
select pg_temp.forget();
select pg_temp.act('lee', format('update public.events set spot_limit = 4 where id = %L returning 1', pg_temp.id('full')));
select is(pg_temp.queued('full'), 'lee daily (known)', 'a move a host''s own save caused they know already');
select pg_temp.event('moving', 1, 1);
select pg_temp.answer('n1', 'yes', 'moving');
select pg_temp.save('lee', array['lee'], 'yes', 'moving');
select pg_temp.forget();
select pg_temp.answer('n1', 'no', 'moving');
select is(pg_temp.logged('moving'), 'lee 0 waiting>yes; n1 0 yes>no', 'someone else''s answer moves a host in');
select is(pg_temp.queued('moving'), 'lee daily, lee daily (known)', 'and the host is told of that answer, not of their own move');

-- ── Every date ──────────────────────────────────────────────────────────────
select pg_temp.event('weekly', 4);
select pg_temp.forget();
select pg_temp.every('dana', array['dana', 'sam'], 'yes', 'weekly');
select is(pg_temp.logged('weekly'), 'dana * none>yes 4; sam * none>yes 4', 'Going to every date is one change a person');
select is((select count(distinct save_id) from public.event_answer_changes where event_id = pg_temp.id('weekly')), 1::bigint, 'in one save');
select pg_temp.forget();
select pg_temp.answer('dana', 'no', 'weekly', 1);
select is(pg_temp.logged('weekly'), 'dana 1 yes>no', 'one date changed after it is that date alone');
select pg_temp.forget();
select pg_temp.answer('dana', null, 'weekly', 1);
select is(pg_temp.logged('weekly'), 'dana 1 no>yes', 'cleared, it is what their answer for every date makes it');
select pg_temp.forget();
select pg_temp.every('dana', array['dana', 'sam'], null, 'weekly');
select is(pg_temp.logged('weekly'), 'dana * yes>none 4; sam * yes>none 4', 'clearing every date is one change too');

-- ── What is not a person's answer ───────────────────────────────────────────
select pg_temp.every('dana', array['dana', 'sam'], 'yes', 'weekly');
select pg_temp.answer('sol', 'yes', 'weekly');
select pg_temp.forget();
select pg_temp.act('lee', format('update public.events set recurrence_count = 6 where id = %L returning 1', pg_temp.id('weekly')));
select is((select count(*) from public.rsvps where event_id = pg_temp.id('weekly') and user_id = pg_temp.id('dana')), 6::bigint,
  'dates a host adds are filled');
select pg_temp.act('lee', format('update public.events set start_time = start_time + interval ''1 hour'', end_time = end_time + interval ''1 hour'' where id = %L returning 1', pg_temp.id('weekly')));
select pg_temp.act('lee', format('insert into public.events (group_id, title, start_time, end_time, series_id, series_occurrence_date, is_cancelled) values (%L, ''off'', %L, %L, %L, %L, true) returning 1',
  pg_temp.id('grp'), pg_temp.at(1) + interval '1 hour', pg_temp.at(1) + interval '2 hours', pg_temp.id('weekly'), pg_temp.at(1) + interval '1 hour'));
select is((select count(*) from public.events where series_id = pg_temp.id('weekly') and is_cancelled), 1::bigint, 'a date is cancelled');
select pg_temp.act('lee', format('delete from public.events where series_id = %L returning 1', pg_temp.id('weekly')));
select is((select count(*) from public.events where series_id = pg_temp.id('weekly')), 0::bigint, 'and restored');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('sol');
select is(pg_temp.logged('weekly'), '', 'someone leaves too, and hosts hear of none of it');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sol'));

select pg_temp.act('sol', 'select public.event_answer_save_end()');
select pg_temp.act('sol', format('select public.event_answer_save_start(%L, null, %L)', pg_temp.id('once'), pg_temp.ids(array['sol', 'dana'])));
select pg_temp.act('sol', 'select public.event_answer_save_end()');
select is(pg_temp.logged('once') || pg_temp.logged('weekly'), '', 'a client that calls the two helpers itself writes nothing');
select is(pg_temp.act('otto', format('select public.event_answer_save_start(%L, null, %L)', pg_temp.id('once'), pg_temp.ids(array['sol']))), '42501',
  'and someone outside the group can''t call them for it');
select is(pg_temp.act('sol', format('select public.event_answer_log(%L, %L, null, %L, gen_random_uuid(), ''{}'', false)',
  pg_temp.id('org_a'), pg_temp.id('once'), pg_temp.id('sol'))), '42501', 'nobody signed in writes the log');

-- ── Who is told ─────────────────────────────────────────────────────────────
select pg_temp.reach(who, true) from unnest(array['pat', 'tia', 'maker', 'cohost', 'adam', 'dana', 'otto']) who;
select pg_temp.answer('sol', 'yes', 'once');
select is(pg_temp.queued('once'), 'cohost daily, lee daily, maker daily, pat daily, tia daily',
  'every way to be a host counts, once each; a church admin who is none, and members, do not');
select is(
  (select string_agg(who || ' ' || pg_temp.act(who, format('select public.can_manage_event(%L)', pg_temp.id('once'))), ', ' order by who)
   from unnest(array['lee', 'pat', 'tia', 'maker', 'cohost', 'adam', 'dana', 'otto']) who),
  (select string_agg(who || ' ' || public.event_chat_host(pg_temp.id('once'), pg_temp.id(who)), ', ' order by who)
   from unnest(array['lee', 'pat', 'tia', 'maker', 'cohost', 'adam', 'dana', 'otto']) who),
  'and the check for a named person agrees with the one for the signed-in person, for each');
select pg_temp.forget();
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('once'), pg_temp.id('grp'), pg_temp.id('pat'));
select pg_temp.save('lee', array['lee'], 'yes', 'once');
select is(pg_temp.queued('once'), 'cohost daily, lee daily (known), maker daily, pat daily, tia daily',
  'a host who answers is not told, the others are, and a host twice over is told once');
select pg_temp.forget();
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('once'), pg_temp.id('grp'), pg_temp.id('sam'));
select pg_temp.answer('sol', 'no', 'once');
select ok(pg_temp.queued('once') !~ 'sam|dana', 'a co-host without an account gets nothing, nor does their household');
select pg_temp.forget();
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('once'), pg_temp.id('grp'), pg_temp.id('dana'));
select pg_temp.save('ramon', array['dana'], 'maybe', 'once');
select ok(pg_temp.queued('once') ~ 'dana daily(,|$)', 'a host someone else answers for is told');
select pg_temp.forget();
delete from public.push_devices where profile_id <> pg_temp.id('lee') and org_id = pg_temp.id('org_a');

-- ── The choice ──────────────────────────────────────────────────────────────
select pg_temp.reach('maker', true);
select is(pg_temp.choose('lee', 'off', 'once'), '', 'a host chooses Off');
select pg_temp.answer('sol', 'yes', 'once');
select is(pg_temp.queued('once'), 'maker daily', 'and the person who made the event still hears');
select is(pg_temp.choose('maker', 'each', 'once'), '', 'who changes to Each answer');
select is(pg_temp.queued('once'), '', 'and what was waiting for the summary goes with the old choice');
select pg_temp.choose('lee', 'daily', 'once');
select pg_temp.answer('sol', 'no', 'once');
select is(pg_temp.queued('once'), 'lee daily, maker each', 'both hear only of answers from then on');
select is(pg_temp.choose('maker', 'each', 'once'), '', 'the same choice again');
select is(pg_temp.queued('once'), 'lee daily, maker each', 'drops nothing');
select is(pg_temp.choose('lee', 'weekly', 'once'), '22023', 'there is no other choice');

insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'moved', pg_temp.at(2) + interval '3 hours', pg_temp.at(2) + interval '4 hours',
          pg_temp.id('weekly'), pg_temp.at(2) + interval '1 hour');
select set_config('an.edited', (select id from public.events where series_id = pg_temp.id('weekly'))::text, true);
select is(pg_temp.choose('lee', 'each', 'edited'), '', 'a choice made on an edited date');
select is((select event_id || choice from public.event_answer_choices where profile_id = pg_temp.id('lee') and event_id <> pg_temp.id('once')),
  pg_temp.id('weekly') || 'each', 'is the one for every date');

select is(pg_temp.choose('sol', 'each', 'once'), '42501', 'a member who is not a host saves none');
select is(pg_temp.choose('adam', 'each', 'once'), '42501', 'nor does a church admin who is not one');
select is(pg_temp.choose('otto', 'each', 'once'), '42501', 'nor someone outside the group');
select is(pg_temp.choose('owner_b', 'each', 'once'), '42501', 'nor someone in another church');
select is((select string_agg(who || ' ' || pg_temp.act(who, 'select count(*) from public.event_answer_choices'), ', ' order by who)
  from unnest(array['lee', 'maker', 'cohost', 'adam', 'sol', 'owner_b']) who),
  'adam 0, cohost 0, lee 2, maker 1, owner_b 0, sol 0', 'each host reads their own choices, and nobody reads another''s');
select is(pg_temp.act('lee', format('update public.event_answer_choices set choice = ''off'' where profile_id = %L returning 1', pg_temp.id('maker'))), '42501',
  'and nobody writes one but through the function');
select is(pg_temp.act('lee', format('insert into public.event_answer_choices (event_id, profile_id, choice) values (%L, %L, ''off'')', pg_temp.id('once'), pg_temp.id('pat'))), '42501',
  'their own or another''s');
select is(pg_temp.act('lee', 'select count(*) from public.event_answer_changes'), '42501', 'nobody reads what hosts were told');
select is(pg_temp.act('lee', 'select count(*) from public.event_answer_tells'), '42501', 'or who was told');

-- ── What pauses a host ──────────────────────────────────────────────────────
select pg_temp.forget();
select pg_temp.reach('maker', false);
select pg_temp.answer('sol', 'yes', 'once');
select is(pg_temp.queued('once'), 'lee daily', 'a host with no phone who never touched the switches is told of nothing');
select pg_temp.reach('maker', false, true);
select pg_temp.answer('sol', 'no', 'once');
select is(pg_temp.queued('once'), 'lee daily, lee daily, maker each', 'with Email on they are, from then on');
update public.push_devices set is_paused = true where profile_id = pg_temp.id('lee');
select pg_temp.answer('sol', 'maybe', 'once');
select is(pg_temp.queued('once'), 'lee daily, lee daily, maker each, maker each', 'a phone with notifications off reaches nobody');
update public.push_devices set is_paused = false where profile_id = pg_temp.id('lee');

update public.notification_choices set push_answers = false where profile_id = pg_temp.id('lee');
select is(pg_temp.queued('once'), 'maker each, maker each', 'the last switch off drops what a host was not told yet');
select pg_temp.answer('sol', 'yes', 'once');
update public.notification_choices set push_answers = true where profile_id = pg_temp.id('lee');
select is(pg_temp.queued('once'), 'maker each, maker each, maker each', 'and nothing from the pause comes after it');
select is((select choice from public.event_answer_choices where profile_id = pg_temp.id('lee') and event_id = pg_temp.id('once')), 'daily',
  'though the choice for the event stays');
select pg_temp.answer('sol', 'no', 'once');
select is(pg_temp.queued('once'), 'lee daily, maker each, maker each, maker each, maker each', 'only what comes next does');
update public.notification_choices set push_answers = false where profile_id = pg_temp.id('maker');
select is(pg_temp.queued('once'), 'lee daily, maker each, maker each, maker each, maker each', 'a host the other switch still reaches is not paused');

update public.profiles set role = 'pending' where id = pg_temp.id('maker');
select is(pg_temp.queued('once'), 'lee daily', 'a host set to Pending is');
select pg_temp.answer('sol', 'yes', 'once');
update public.profiles set role = 'member' where id = pg_temp.id('maker');
select is(pg_temp.queued('once'), 'lee daily, lee daily', 'and hears nothing of that time');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('once');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('once');
select is(pg_temp.queued('once'), '', 'an event that stops asking for RSVPs drops it for every host');

-- ── The claim ───────────────────────────────────────────────────────────────
select pg_temp.reach('maker', false);
select pg_temp.answer('dana', null, 'once');
select pg_temp.forget();
select pg_temp.answer('dana', 'yes', 'once');
select pg_temp.answer('dana', 'maybe', 'once');
select pg_temp.answer('sol', 'no', 'once');
select is(pg_temp.claim('each'), '', 'the job for each answer leaves the ones for the summary');
select is(pg_temp.claim('daily', now()), '', 'the summary leaves an answer made after its cut-off');
select is(pg_temp.claim('daily', now() + interval '1 second', 'org_b'), '', 'another church''s run finds none of it');
select is(pg_temp.claim(), 'lee: dana none>yes, dana yes>maybe, sol yes>no', 'the summary claims each change, in order');
select is(pg_temp.claim(), '', 'and a second firing at the same time finds nothing');
select pg_temp.stale();
select is(pg_temp.claim(), 'lee: dana none>yes, dana yes>maybe, sol yes>no', 'what a firing claimed and never finished is claimed again');
select is((select pg_get_function_result('public.event_answer_claim(uuid, text, timestamptz, integer, uuid[])'::regprocedure)),
  'TABLE(host_id uuid, email text, can_push boolean, can_email boolean, tells jsonb, people jsonb, events jsonb, dates jsonb)', 'a claim hands over these');
select pg_temp.stale();
select is(pg_temp.serve(format($q$
  select concat_ws(' | ',
    (select string_agg(k, ',' order by k) from jsonb_object_keys(tells -> 0) k),
    (select string_agg(k, ',' order by k) from jsonb_object_keys(people -> 0) k),
    (select string_agg(k, ',' order by k) from jsonb_object_keys(events -> 0) k),
    (select string_agg(k, ',' order by k) from jsonb_object_keys(dates -> 0) k))
  from public.event_answer_claim(%L, 'daily', now() + interval '1 second', 20)$q$, pg_temp.id('org_a'))),
  'change,changes,date,event,known,notice,person,pushed,save | first_name,hidden,id,last_name,preferred_name,suffix | group,id,next,repeats,title | date,edited,ends_at,event,starts_at,title',
  'and never a note, food needs or an answer to a question');

-- What no longer holds when the notice goes. Each starts from one queued answer.
create function pg_temp.fresh(_event text default 'once', _n int default 0) returns void language plpgsql as $$
begin
  perform pg_temp.forget();
  perform pg_temp.answer('hal', null, _event, _n);
  perform pg_temp.forget();
  perform pg_temp.answer('hal', 'yes', _event, _n);
end $$;
select pg_temp.choose('lee', 'daily', 'weekly');
select pg_temp.fresh();
select is(pg_temp.claim(), 'lee: hal none>yes', 'a hidden person is told of like anyone');
select pg_temp.fresh();
update public.profiles set role = 'pending' where id = pg_temp.id('hal');
select is(pg_temp.claim(), '', 'someone who is Pending by then is left out');
update public.profiles set role = 'member' where id = pg_temp.id('hal');
select is(pg_temp.queued('once'), '', 'for good');
select pg_temp.fresh();
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('hal');
select is(pg_temp.claim(), '', 'so is someone who left');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('hal'));

select pg_temp.reach('cohost', true);
select pg_temp.fresh();
delete from public.event_hosts where event_id = pg_temp.id('once') and profile_id = pg_temp.id('cohost');
select is(pg_temp.claim(), 'lee: hal none>yes', 'a removed co-host gets nothing');
select pg_temp.reach('maker', true);
select pg_temp.choose('maker', 'daily', 'once');
select pg_temp.fresh();
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('maker');
select is(pg_temp.claim(), 'lee: hal none>yes', 'nor does the person who made it, once they left the group');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('maker'));
select is((select choice from public.event_answer_choices where profile_id = pg_temp.id('maker')), 'daily', 'whose choice is kept for if they come back');
select pg_temp.reach('maker', false);
select pg_temp.reach('cohost', false);

select pg_temp.fresh('weekly', 1);
insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_cancelled)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'off', pg_temp.at(1) + interval '1 hour', pg_temp.at(1) + interval '2 hours', pg_temp.id('weekly'), pg_temp.at(1) + interval '1 hour', true);
select is(pg_temp.claim(), '', 'a cancelled date is left out');
delete from public.events where series_id = pg_temp.id('weekly') and is_cancelled;
select pg_temp.fresh('weekly', 1);
insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'over', now() - interval '2 hours', now() - interval '1 hour', pg_temp.id('weekly'), pg_temp.at(1) + interval '1 hour');
select is(pg_temp.claim(), '', 'so is one that is over');
delete from public.events where series_id = pg_temp.id('weekly') and title = 'over';

-- Dates in a claim: each named one, and the next one for an answer to every date.
select pg_temp.forget();
select pg_temp.every('ramon', array['ramon'], 'no', 'weekly');
select pg_temp.answer('hal', 'no', 'weekly', 2);
select is(pg_temp.serve(format($q$
  select concat_ws(' | ',
    (select string_agg((d ->> 'title') || ' ' || ((d ->> 'date')::date - pg_temp.day(0)) / 7 || ' ' || (d ->> 'edited' is not null), ',') from jsonb_array_elements(dates) d),
    ((events -> 0 -> 'next' ->> 'date')::date - pg_temp.day(0)) / 7, events -> 0 ->> 'repeats')
  from public.event_answer_claim(%L, 'daily', now() + interval '1 second', 20)$q$, pg_temp.id('org_a'))),
  'moved 2 true | 0 | true', 'the claim names each date and the next one, by its own row when it was edited');

-- An every-date answer, with the first of its dates over and the second cancelled.
create function pg_temp.claimed_days() returns text language sql as $$
  select pg_temp.serve(format($q$
    select string_agg(((d.key::date - pg_temp.day(0)) / 7) || ' ' || (d.value ->> 0) || '>' || (d.value ->> 1), ', ' order by d.key)
    from public.event_answer_claim(%L, 'daily', now() + interval '1 second', 20) h
    cross join jsonb_array_elements(h.tells) t cross join jsonb_each(t -> 'changes') d$q$, pg_temp.id('org_a')));
$$;
select pg_temp.event('trimmed', 3);
select pg_temp.forget();
select pg_temp.every('ramon', array['ramon'], 'yes', 'trimmed');
insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_cancelled) values
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'over', now() - interval '2 hours', now() - interval '1 hour', pg_temp.id('trimmed'), pg_temp.at(0), false),
  (pg_temp.id('org_a'), pg_temp.id('grp'), 'off', pg_temp.at(1), pg_temp.at(1) + interval '1 hour', pg_temp.id('trimmed'), pg_temp.at(1), true);
select is(pg_temp.logged('trimmed'), 'ramon * none>yes 3', 'an answer to every date changed three');
select is(pg_temp.claimed_days(), '2 none>yes', 'and the claim counts only the one still to come');

-- One date that asks for RSVPs when the event does not, and the other way round.
select pg_temp.event('asks', 3);
update public.events set is_rsvp_enabled = false where id = pg_temp.id('asks');
insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_rsvp_enabled)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'asks alone', pg_temp.at(1), pg_temp.at(1) + interval '1 hour', pg_temp.id('asks'), pg_temp.at(1), true);
select pg_temp.forget();
select is(pg_temp.answer('sol', 'yes', 'asks', 1), 'yes', 'someone answers the one date that asks');
select is(pg_temp.queued('asks'), 'lee daily', 'and its hosts are to be told');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('asks');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('asks');
select is(pg_temp.queued('asks'), 'lee daily', 'the event itself turned off leaves that date''s');
select is(pg_temp.claim(), 'lee: sol none>yes', 'and the claim hands it over');
update public.events set is_rsvp_enabled = false where series_id = pg_temp.id('asks');
select is(pg_temp.queued('asks'), '', 'the date turned off drops it');

-- A host with nothing left still has a row, and a newer answer waits for one under way.
select pg_temp.fresh();
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('hal');
select is(pg_temp.serve(format('select string_agg(pg_temp.name(host_id) || tells::text || people || events || dates, '','') from public.event_answer_claim(%L, ''daily'', now() + interval ''1 second'', 20)',
  pg_temp.id('org_a'))), 'lee[][][][]', 'a host whose changes no longer hold is a row with none, so the job goes on to the next hosts');
select is(pg_temp.serve(format('select count(*) from public.event_answer_claim(%L, ''daily'', now() + interval ''1 second'', 20)', pg_temp.id('org_a'))), '0',
  'and then there is no row at all');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('hal'));
select pg_temp.fresh();
select is(pg_temp.serve(format('select count(*) from public.event_answer_claim(%L, ''daily'', now() + interval ''1 second'', 20, array[%L]::uuid[])', pg_temp.id('org_a'), pg_temp.id('lee'))), '0',
  'a host this firing handed back is left alone');
select is(pg_temp.claim(), 'lee: hal none>yes', 'until the next');
select pg_temp.answer('hal', 'maybe', 'once');
select pg_temp.answer('n2', 'yes', 'once');
select is(pg_temp.claim(), 'lee: n2 none>yes', 'a newer answer waits while an older one of the same person is claimed, and others do not');
select pg_temp.stale();
select is(pg_temp.claim(), 'lee: hal none>yes, hal yes>maybe, n2 none>yes', 'and both come together once that claim is stale');

-- ── Sending ─────────────────────────────────────────────────────────────────
create function pg_temp.n(_n int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-00000000000' || _n)::uuid; $$;
select pg_temp.fresh();
select pg_temp.claim();
select is(pg_temp.stamp('lee', pg_temp.n(1), true), 'true', 'a notice is stamped before its push goes');
select pg_temp.stale();
select is(pg_temp.claim(), 'lee: hal none>yes pushed', 'and a firing that stops there leaves it marked, so nothing pushes it again');
select pg_temp.stamp('lee', pg_temp.n(2), false);
select is(pg_temp.settle(pg_temp.n(2), true), 'true', 'the next sends it by email');
select is(pg_temp.settle(pg_temp.n(2), true) || pg_temp.emails(), 'true1', 'once, however often it is asked');
select is(pg_temp.queued('once'), '', 'and it is told');
select is(pg_temp.settle(pg_temp.n(9), true) || pg_temp.emails(), 'false1', 'a notice nothing is left of queues nothing');

select pg_temp.answer('sol', 'yes', 'once');
select pg_temp.answer('n3', 'yes', 'once');
select set_config('an.both', (select array_agg(t.change_id)::text from public.event_answer_tells t
  where t.host_id = pg_temp.id('lee') and t.settled_at is null), true);
delete from public.event_answer_changes where profile_id = pg_temp.id('n3');
select is(pg_temp.serve(format('select public.event_answer_stamp(%L, %L, %L, %L, true)', pg_temp.id('org_a'), pg_temp.id('lee'), pg_temp.n(8), current_setting('an.both'))),
  'false', 'a notice part of which is gone since the claim must not go');
select pg_temp.serve(format('select public.event_answer_release(%L, %L)', pg_temp.id('org_a'), pg_temp.n(8)));
update public.event_answer_changes set created_at = now() - interval '1 hour';
select is(pg_temp.claim('daily', now()), '', 'a host whose summary went today gets no second one at 16:00 or 17:00');
update public.event_answer_tells set settled_at = now() - interval '1 day' where settled_at is not null;
select is(pg_temp.claim('daily', now()), 'lee: sol no>yes', 'the next day''s has only the new answer, not what was told the day before');
select pg_temp.stamp('lee', pg_temp.n(3), true);
select pg_temp.serve(format('select public.event_answer_release(%L, %L)', pg_temp.id('org_a'), pg_temp.n(3)));
select is(pg_temp.claim(), 'lee: sol no>yes', 'a push nothing was asked of Expo for is due again, unmarked');

-- A summary the queue still holds the next day comes back into that day's.
select pg_temp.stamp('lee', pg_temp.n(4), false);
select pg_temp.settle(pg_temp.n(4), true);
update public.queued_emails set created_at = now() - interval '1 day' where answer_notice_id = pg_temp.n(4);
update public.event_answer_tells set settled_at = now() - interval '1 day' where notice_id = pg_temp.n(4);
select pg_temp.answer('dana', 'no', 'once');
select is(pg_temp.serve(format('select public.event_answer_email_take_back(%L, now() - interval ''2 days'')', pg_temp.id('org_a'))), '0', 'one from after the cut-off stays');
select is(pg_temp.serve(format('select public.event_answer_email_take_back(%L, now())', pg_temp.id('org_b'))), '0', 'another church''s run takes back none');
select is(pg_temp.serve(format('select public.event_answer_email_take_back(%L, now())', pg_temp.id('org_a'))), '1', 'one from before it is taken back');
select is(pg_temp.claim(), 'lee: sol no>yes, dana maybe>no', 'and one summary covers both days');
select pg_temp.stamp('lee', pg_temp.n(5), false);
select pg_temp.settle(pg_temp.n(5), true);
update public.queued_emails set created_at = now() - interval '1 day', attempts = 1 where answer_notice_id = pg_temp.n(5);
select is(pg_temp.serve(format('select public.event_answer_email_take_back(%L, now())', pg_temp.id('org_a'))), '0', 'one that was tried may have gone, and stays told');

-- Emails that wait are checked again before they go.
create function pg_temp.waiting() returns void language plpgsql as $$
begin
  perform pg_temp.fresh();
  perform pg_temp.claim();
  perform pg_temp.stamp('lee', pg_temp.n(6), false);
  perform pg_temp.settle(pg_temp.n(6), true);
end $$;
create function pg_temp.prune() returns bigint language plpgsql as $$
begin
  perform pg_temp.serve(format('select public.queued_event_emails_prune(%L)', pg_temp.id('org_a')));
  return pg_temp.emails();
end $$;
select pg_temp.reach('lee', true, true);
select pg_temp.waiting();
select is(pg_temp.prune(), 1::bigint, 'a waiting email that still holds goes');
update public.notification_choices set email_answers = false where profile_id = pg_temp.id('lee');
select is(pg_temp.prune(), 0::bigint, 'one to a host who turned Email off does not');
select pg_temp.reach('lee', true, true);
select pg_temp.waiting();
update public.profiles set role = 'pending' where id = pg_temp.id('hal');
select is(pg_temp.prune(), 0::bigint, 'nor one that names someone who is Pending');
update public.profiles set role = 'member' where id = pg_temp.id('hal');
select pg_temp.waiting();
delete from public.event_answer_changes where profile_id = pg_temp.id('hal');
select is(pg_temp.emails(), 0::bigint, 'nor one that names someone whose account is gone');

select pg_temp.waiting();
select pg_temp.choose('lee', 'off', 'once');
select is(pg_temp.emails(), 0::bigint, 'a new choice takes back the email still waiting');
select pg_temp.choose('lee', 'daily', 'once');
select pg_temp.waiting();
update public.events set is_rsvp_enabled = false where id = pg_temp.id('once');
select is(pg_temp.emails(), 0::bigint, 'so does an event that stops asking');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('once');
select pg_temp.reach('cohost', true, true);
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  select org_id, id, group_id, pg_temp.id('cohost') from public.events where id = pg_temp.id('once');
select pg_temp.fresh();
select pg_temp.claim();
select pg_temp.stamp('cohost', pg_temp.n(7), false);
select pg_temp.settle(pg_temp.n(7), true);
delete from public.event_hosts where event_id = pg_temp.id('once') and profile_id = pg_temp.id('cohost');
select is(pg_temp.prune(), 0::bigint, 'and a co-host removed since gets no waiting email');
select pg_temp.reach('cohost', false);

-- ── The totals ──────────────────────────────────────────────────────────────
select pg_temp.event('counted', 1, 6);
update public.events set allow_others = true where id = pg_temp.id('counted');
select pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'counted', 0, 1);
select pg_temp.answer('n1', 'yes', 'counted');
select pg_temp.answer('n2', 'yes', 'counted');
select pg_temp.answer('sol', 'maybe', 'counted');
select pg_temp.answer('pat', 'no', 'counted');
create function pg_temp.totals(_event text) returns text language sql as $$
  select pg_temp.serve(format('select concat_ws(''/'', going, maybe, cant_go, no_reply, adults, kids) from public.event_answer_totals(%L, %L, %L)',
    pg_temp.id('org_a'), pg_temp.id(_event), pg_temp.day(0)));
$$;
create function pg_temp.page(_event text) returns text language sql as $$
  select pg_temp.act('lee', format($q$
    select concat_ws('/', c.going, c.maybe,
      (select count(*) from public.rsvps r where r.event_id = %1$L and r.occurrence_date = %2$L and r.status = 'no'),
      (select count(*) from public.group_members gm join public.profiles p on p.id = gm.profile_id
       where gm.group_id = %3$L and p.role <> 'pending'
         and not exists (select 1 from public.rsvps r where r.event_id = %1$L and r.occurrence_date = %2$L and r.user_id = p.id)),
      t.adults, t.kids)
    from public.event_reply_counts(%1$L, %2$L) c, public.event_head_count_totals(%1$L, %2$L) t$q$,
    pg_temp.id(_event), pg_temp.day(0), pg_temp.id('grp')));
$$;
select is(pg_temp.totals('counted'), '5/1/1/7/5/1', 'the totals count answers, people without one, adults and kids');
select is(pg_temp.totals('counted'), pg_temp.page('counted'), 'as the event page does');
select pg_temp.answer('n3', 'yes', 'counted');
select is(pg_temp.totals('counted'), '5/1/1/6/5/1', 'someone on the waiting list adds to none of them');
select is(pg_temp.totals('counted'), pg_temp.page('counted'), 'there either');
select pg_temp.answer('n1', 'no', 'counted');
select pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'counted', 0, 0);
select is(pg_temp.totals('counted'), pg_temp.page('counted'), 'after a head-count edit they are the new ones');
update public.events set ask_head_counts = false, allow_others = false where id = pg_temp.id('counted');
select is(pg_temp.totals('counted'), '5/1/2/6', 'and an event that asks for none has none');
select is(pg_temp.serve(format('select count(*) from public.event_answer_totals(%L, %L, %L)', pg_temp.id('org_b'), pg_temp.id('counted'), pg_temp.day(0))), '0',
  'another church''s run reads no totals');

-- ── How long it is kept ─────────────────────────────────────────────────────
-- The last day by the rule, against the last day the calendar puts the event on.
create function pg_temp.lasts(_frequency text, _interval int, _start timestamptz, _mode text, _count int, _until timestamptz) returns boolean language plpgsql as $$
declare made uuid; last date; right_ boolean;
begin
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_interval, recurrence_end_mode, recurrence_count, recurrence_until)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), 'lasts', _start, _frequency, _interval, _mode, _count, _until) returning id into made;
  last := public.event_last_date(made);
  right_ := public.event_falls_on(made, last)
    and not exists (select 1 from generate_series(1, 800) n where public.event_falls_on(made, last + n));
  delete from public.events where id = made;
  return right_;
end $$;
select ok(pg_temp.lasts('weekly', 1, '2031-01-05 10:00-05', 'count', 5, null), 'weekly, 5 times: the last date is the last');
select ok(pg_temp.lasts('daily', 3, '2031-01-05 10:00-05', 'count', 4, null), 'every 3 days, 4 times');
select ok(pg_temp.lasts('weekly', 2, '2031-01-05 10:00-05', 'until', null, '2031-04-01 23:59-04'), 'every 2 weeks until a day');
select ok(pg_temp.lasts('daily', 1, '2031-01-05 22:30-05', 'until', null, '2031-04-01 12:00-04'), 'daily until a time before it starts that day');
select ok(pg_temp.lasts('monthly', 1, '2031-01-31 10:00-05', 'until', null, '2031-06-30 23:59-04'), 'monthly from the 31st into a short month');
select ok(pg_temp.lasts('monthly', 1, '2031-01-15 10:00-05', 'until', null, '2031-06-10 23:59-04'), 'monthly until before the day of the month');
select ok(pg_temp.lasts('yearly', 1, '2031-03-15 10:00-04', 'count', 2, null), 'yearly, twice');
select is(public.event_last_date(pg_temp.id('once')), pg_temp.day(0), 'an event on one date ends on it');
insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, created_by)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'endless', pg_temp.at(0), 'weekly', 'never', pg_temp.id('maker'));
select set_config('an.endless', (select id from public.events where title = 'endless' and org_id = pg_temp.id('org_a'))::text, true);
select is(public.event_last_date(pg_temp.id('endless')), null, 'one with no end has no last date');

select pg_temp.forget();
insert into public.event_answer_changes (org_id, event_id, occurrence_date, profile_id, save_id, changes)
select pg_temp.id('org_a'), pg_temp.id(e), d, pg_temp.id('sol'), gen_random_uuid(), '{}'
from (values ('once', pg_temp.day(0) - 60), ('once', pg_temp.day(0)), ('once', null), ('weekly', null), ('endless', null)) v (e, d);
create function pg_temp.kept() returns text language sql stable as $$
  select string_agg(e.title || coalesce(' ' || (c.occurrence_date - pg_temp.day(0)), ''), ', ' order by e.title, c.occurrence_date)
  from public.event_answer_changes c join public.events e on e.id = c.event_id where c.org_id = pg_temp.id('org_a');
$$;
create function pg_temp.sweep(_before date, _org text default 'org_a') returns text language sql as $$
  select pg_temp.serve(format('select public.event_answer_changes_prune(%L, %L, 100)', pg_temp.id(_org), _before));
$$;
select is(pg_temp.sweep(pg_temp.day(3), 'org_b'), '0', 'another church''s cleanup deletes nothing here');
select is(pg_temp.sweep(pg_temp.day(0) - 30), '1', 'one date''s go once it is that far past');
select is(pg_temp.kept(), 'endless, once 0, once, weekly', 'and the rest stay');
select is(pg_temp.sweep(pg_temp.day(0) + 1), '2', 'an every-date answer counts from the event''s last date');
select is(pg_temp.kept(), 'endless, weekly', 'not from its first');
select is(pg_temp.sweep(pg_temp.day(300)), '1', 'and goes after that');
select is(pg_temp.kept(), 'endless', 'an event with no end keeps them');
delete from public.events where id = pg_temp.id('endless');
select is(pg_temp.kept(), null, 'until it is deleted');

-- ── Who can run the jobs' functions ─────────────────────────────────────────
select is_empty($$
  select p.oid::regprocedure
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and (p.proname like 'event\_answer\_%' or p.proname in ('event_last_date', 'rsvps_log_move_in'))
    and p.proname not in ('event_answer_save_start', 'event_answer_save_end', 'event_answer_choice_set')
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
$$, 'no client role runs any of the jobs'' functions');
select is_empty($$
  select p.oid::regprocedure from pg_proc p
  where p.proname in ('event_answer_save_start', 'event_answer_save_end', 'event_answer_choice_set') and has_function_privilege('anon', p.oid, 'execute')
$$, 'and nobody signed out runs the ones people use');

select * from finish();
rollback;
