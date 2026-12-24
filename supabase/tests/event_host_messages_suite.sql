-- A host's message about one event date: who each choice reaches, that the
-- count and the send agree, who may count, send and read, what a send leaves
-- behind, and that a message stays on its date however the event moves.
--
-- Lee leads the group, Pat has Manage calendar, Maker made each event and
-- Cohost co-hosts it. Adam is a church admin and a plain member. Dana, Ramon
-- and their kid Sam, who has no account, are a household; Kim, with no account
-- either, is Lee's. Sol has no household, Hal is hidden, Pen is Pending, Gus
-- left the group and Otto is in another one. Pen and Otto are in Sam's
-- household too, so neither may be told about Sam. Everyone can be emailed and
-- nobody has a phone unless a check says otherwise.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_host_messages_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists pgrowlocks with schema extensions;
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
  lees uuid;
  grp uuid;
  grp_2 uuid;
  grp_b uuid;
begin
  org_a := public.provision_organization('Host Messages Org A', 'lee@hostmsg.example.test');
  org_b := public.provision_organization('Host Messages Org B', 'owner-b@hostmsg.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@hostmsg.example.test'), (owner_b, 'owner-b@hostmsg.example.test');
  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'group b') returning id into grp_b;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp, lee, 'leader'), (org_b, grp_b, owner_b, 'leader');
  perform set_config('hm.org_a', org_a::text, true);
  perform set_config('hm.org_b', org_b::text, true);
  perform set_config('hm.lee', lee::text, true);
  perform set_config('hm.owner_b', owner_b::text, true);
  perform set_config('hm.grp', grp::text, true);
  perform set_config('hm.grp_2', grp_2::text, true);

  foreach who in array array['pat', 'maker', 'cohost', 'adam', 'dana', 'ramon', 'sol', 'hal', 'pen', 'gus', 'otto'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@hostmsg.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@hostmsg.example.test');
    update public.profiles set family_id = null, first_name = who, last_name = 'x', is_unlisted = (who = 'hal') where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('hm.' || who, person::text, true);
  end loop;
  update public.profiles set role = 'admin' where id = current_setting('hm.adam')::uuid;
  update public.profiles set role = 'pending' where id = current_setting('hm.pen')::uuid;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('hm.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  insert into public.family_units (org_id, family_name) values (org_a, 'Lee') returning id into lees;
  foreach who in array array['sam', 'kim'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'x', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else lees end, relationship = 'child' where id = person;
    perform set_config('hm.' || who, person::text, true);
  end loop;
  update public.profiles set first_name = 'lee', last_name = 'x', family_id = lees, relationship = 'primary' where id = lee;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('hm.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('hm.ramon')::uuid;
  update public.profiles set family_id = reyes, relationship = 'other' where id in (current_setting('hm.pen')::uuid, current_setting('hm.otto')::uuid);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('hm.' || _name)::uuid;
$$;
create function pg_temp.name(_id uuid) returns text language sql stable as $$
  select first_name from public.profiles where id = _id;
$$;
-- Sundays, the first one 2 to 8 days ahead; _plus is days after it.
create function pg_temp.day(_n int default 0, _plus int default 0) returns date language sql stable as $$
  select d + (7 - extract(dow from d)::int) + 7 * _n + _plus from (select (now() at time zone 'America/New_York')::date + 1 as d) t;
$$;
create function pg_temp.at(_day date) returns timestamptz language sql stable as $$
  select (_day + time '10:00') at time zone 'America/New_York';
$$;

create function pg_temp.act(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('hm.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql into out;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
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

create function pg_temp.event(_name text, _frequency text default null, _count int default null, _limit int default null, _first date default pg_temp.day())
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count, spot_limit, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, pg_temp.at(_first), pg_temp.at(_first) + interval '1 hour',
            _frequency, case when _count is not null then 'count' when _frequency is not null then 'never' end, _count, _limit, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('hm.' || _name, made::text, true);
end $$;

create function pg_temp.answer(_who text, _status text, _event text, _day date default pg_temp.day()) returns text language sql as $$
  select pg_temp.act(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), _day, _status));
$$;
create function pg_temp.reach(_who text, _phone boolean, _push boolean default true, _email boolean default true) returns void language plpgsql as $$
begin
  delete from public.push_devices where profile_id = pg_temp.id(_who);
  if _phone then
    insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
      values (pg_temp.id('org_a'), pg_temp.id(_who), 'ExponentPushToken[hm-' || _who || ']', 'ios');
  end if;
  insert into public.notification_choices (org_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id(_who)) on conflict do nothing;
  update public.notification_choices set push_host_messages = _push, email_host_messages = _email where profile_id = pg_temp.id(_who);
end $$;

-- Who a choice goes to: "dana+sam, sol", and "(sam)" for one told only about them.
create function pg_temp.who(_event text, _choice text, _day date default pg_temp.day(), _sender text default 'pat') returns text language sql stable as $$
  select coalesce(string_agg(line, ', ' order by line), '') from (
    select pg_temp.name(a.reader_id)
      || case when a.is_own then case when a.about = '{}' then '' else '+' end else ' ' end
      || case when a.about = '{}' then '' else case when a.is_own then '' else '(' end
         || (select string_agg(pg_temp.name(x), '+' order by pg_temp.name(x)) from unnest(a.about) x)
         || case when a.is_own then '' else ')' end end as line
    from public.event_message_audience(pg_temp.id(_event), _day, _choice, pg_temp.id(_sender)) a
    where a.can_reach) l;
$$;
create function pg_temp.count(_who text, _event text, _choice text, _day date default pg_temp.day()) returns text language sql as $$
  select pg_temp.act(_who, format('select people || ''/'' || unreachable from public.event_message_count(%L, %L, %L)', pg_temp.id(_event), _day, _choice));
$$;
create function pg_temp.start(_who text, _event text, _choice text, _body text, _day date default pg_temp.day(), _request uuid default gen_random_uuid())
  returns text language sql as $$
  select pg_temp.act(_who, format(
    'select coalesce(message_id::text, ''nobody '' || people || ''/'' || unreachable) from public.event_message_start(%L, %L, %L, %L, %L)',
    pg_temp.id(_event), _day, _choice, _body, _request));
$$;
create function pg_temp.mark(_message text, _names text[], _state text) returns text language sql as $$
  select pg_temp.serve(format('select public.event_message_mark(%L, %L, %L, %L)', pg_temp.id('org_a'), _message,
    (select array_agg(pg_temp.id(n)) from unnest(_names) n), _state));
$$;
create function pg_temp.finish(_message text) returns text language sql as $$
  select pg_temp.serve(format('select case when is_sent then '''' else ''failed '' end || people || ''/'' || waiting || ''/'' || missed from public.event_message_finish(%L, %L)', pg_temp.id('org_a'), _message));
$$;
-- A whole send that reached everyone it was for, by email.
create function pg_temp.send(_who text, _event text, _choice text, _body text, _day date default pg_temp.day()) returns text language plpgsql as $$
declare made text := pg_temp.start(_who, _event, _choice, _body, _day);
begin
  update public.event_message_readers set state = 'emailed' where message_id = made::uuid;
  perform pg_temp.finish(made);
  return made;
end $$;
-- What a host's list and a reader's messages hold for one date, newest first.
create function pg_temp.sent(_who text, _event text, _day date default pg_temp.day()) returns text language sql as $$
  select pg_temp.act(_who, format('select string_agg(body, '', '' order by body) from public.event_messages_sent(%L, %L)', pg_temp.id(_event), _day));
$$;
create function pg_temp.got(_who text, _event text, _day date default pg_temp.day()) returns text language sql as $$
  select pg_temp.act(_who, format(
    'select string_agg(body || case when about_names = ''{}'' then '''' else '' for '' || case when is_own then ''you+'' else '''' end || array_to_string(about_names, ''+'', ''?'') end, '', '' order by body) from public.event_messages_received(%L, %L)',
    pg_temp.id(_event), _day));
$$;
create function pg_temp.place(_who text, _message text) returns text language sql as $$
  select pg_temp.act(_who, format(
    $q$select coalesce(event_id::text, 'gone') || coalesce(' ' || (occurrence at time zone 'America/New_York')::date, '') from public.event_message_place(%L)$q$, _message));
$$;
-- A date edited on its own, or deleted, as the apps write it.
create function pg_temp.own_date(_name text, _event text, _day date, _gone boolean default false, _to date default null) returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_cancelled, created_by, series_step)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, pg_temp.at(coalesce(_to, _day)), pg_temp.at(coalesce(_to, _day)) + interval '1 hour',
            pg_temp.id(_event), pg_temp.at(_day), _gone, pg_temp.id('maker'), 99)
    returning id into made;
  perform set_config('hm.' || _name, made::text, true);
end $$;
-- Every date moved, the way an installed app writes it.
create function pg_temp.move(_event text, _first date) returns text language sql as $$
  select pg_temp.act('pat', format('update public.events set start_time = %L, end_time = %L where id = %L returning ''moved''',
    pg_temp.at(_first), pg_temp.at(_first) + interval '1 hour', pg_temp.id(_event)));
$$;

-- ── 1. Who each choice reaches ──────────────────────────────────────────────
do $$ begin perform pg_temp.event('weekly', 'weekly', 6); end $$;
select pg_temp.answer('dana', 'yes', 'weekly');
select pg_temp.answer('hal', 'maybe', 'weekly');
select pg_temp.answer('sol', 'no', 'weekly');
select pg_temp.answer('gus', 'yes', 'weekly');
select pg_temp.answer('ramon', 'yes', 'weekly', pg_temp.day(1));
delete from public.group_members where profile_id = pg_temp.id('gus');

select is(pg_temp.who('weekly', 'going'), 'dana', 'Going: the people going that date, and not someone who answered and left the group');
select is(pg_temp.who('weekly', 'maybe'), 'hal', 'Maybe reaches someone hidden from the directory like anyone else');
select is(pg_temp.who('weekly', 'no'), 'sol', 'Can''t go');
select is(pg_temp.who('weekly', 'no_reply'), 'adam, cohost, dana (sam), lee+kim, maker, ramon+sam',
  'No reply yet: members with no answer, and the household of someone without an account who has none');
select is(pg_temp.who('weekly', 'everyone'), 'adam, cohost, dana+sam, hal, lee+kim, maker, ramon+sam, sol',
  'Everyone: the whole group with any answer or none, each reader once, never Pending and never the sender');
select is((select count(*) from unnest(array['everyone', 'no_reply']) c
    cross join lateral public.event_message_audience(pg_temp.id('weekly'), pg_temp.day(), c, pg_temp.id('pat')) a
    where a.reader_id in (pg_temp.id('pen'), pg_temp.id('otto'))), 0::bigint,
  'someone in Sam''s household who is Pending, or not in the group, is not told about Sam');
select is(pg_temp.who('weekly', 'going', pg_temp.day(1)), 'ramon', 'another date has its own answers');
select is(pg_temp.who('weekly', 'no_reply', pg_temp.day(1)), 'adam, cohost, dana+sam, hal, lee+kim, maker, ramon (sam), sol',
  'and its own people with none');
select is(pg_temp.who('weekly', 'no_reply', pg_temp.day(), 'lee'), 'adam, cohost, dana (sam), maker, pat, ramon+sam',
  'nobody is told about someone in the sender''s own household when only the sender could be');
select is(pg_temp.count('lee', 'weekly', 'no_reply'), '6/0', 'and that person is in neither number');

-- ── 2. The waiting list and answers for every date ──────────────────────────
do $$ begin
  perform pg_temp.event('capped', 'weekly', 4, 1);
  perform pg_temp.event('open', 'weekly', 4);
end $$;
select pg_temp.answer('dana', 'yes', 'capped');
select pg_temp.answer('sol', 'yes', 'capped');
select is(pg_temp.who('capped', 'going'), 'dana', 'Going is who has a spot');
select ok(pg_temp.who('capped', 'everyone') like '%sol%'
  and pg_temp.who('capped', 'maybe') || pg_temp.who('capped', 'no') || pg_temp.who('capped', 'no_reply') not like '%sol%',
  'someone on the waiting list is in Everyone and no other choice');

select pg_temp.act('hal', format('select count(*) from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L, _status => ''yes'')',
  pg_temp.id(e), array[pg_temp.id('hal')])) from unnest(array['open', 'capped']) e;
select is(pg_temp.who('open', 'going', pg_temp.day(n)), 'hal', 'an answer for every date is an answer to date ' || n) from generate_series(0, 3) n;
select pg_temp.act('sol', format('select count(*) from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L, _status => ''no'')',
  pg_temp.id('open'), array[pg_temp.id('sol')]));
-- As before the nightly job fills the date: the triggers would fill it at once.
set local session_replication_role = replica;
delete from public.rsvps where event_id in (pg_temp.id('open'), pg_temp.id('capped')) and occurrence_date = pg_temp.day(2);
set local session_replication_role = origin;
select is(pg_temp.who('open', 'going', pg_temp.day(2)), 'hal', 'and to a date it has not filled yet');
select is(pg_temp.who('open', 'no', pg_temp.day(2)), 'sol', 'Can''t go as well as Going');
select ok(pg_temp.who('capped', 'everyone', pg_temp.day(2)) like '%hal%'
  and pg_temp.who('capped', 'going', pg_temp.day(2)) || pg_temp.who('capped', 'no_reply', pg_temp.day(2)) not like '%hal%',
  'with a limit, nobody has a spot on a date that is not filled yet, but they have answered');

do $$ begin perform pg_temp.event('begun', 'weekly', null, null, pg_temp.day(-3)); end $$;
select pg_temp.act('hal', format('select count(*) from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L, _status => ''yes'')',
  pg_temp.id('begun'), array[pg_temp.id('hal')]));
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('begun') and occurrence_date = pg_temp.day(-3)), 0, 'a date that ended first is not filled');
select ok(pg_temp.who('begun', 'no_reply', pg_temp.day(-3)) like '%hal%' and pg_temp.who('begun', 'going', pg_temp.day(-3)) not like '%hal%',
  'so someone who answered every date after it has no reply there');

-- ── 3. The count, the switches and who cannot be reached ────────────────────
select is(pg_temp.count('pat', 'weekly', c),
    (select count(*) filter (where can_reach) || '/' || count(*) filter (where is_own and not can_reach)
     from public.event_message_audience(pg_temp.id('weekly'), pg_temp.day(), c, pg_temp.id('pat'))),
  'the count for ' || c || ' is the people it would go to')
from unnest(array['everyone', 'going', 'maybe', 'no', 'no_reply']) c;

do $$ begin perform pg_temp.reach('sol', false, true, false); end $$;
select is(pg_temp.count('pat', 'weekly', 'no'), '0/1', 'with Email off and no phone, a person is counted as out of reach');
do $$ begin perform pg_temp.reach('sol', true, true, false); end $$;
select is(pg_temp.count('pat', 'weekly', 'no'), '1/0', 'a phone with notifications on is enough');
update public.push_devices set is_paused = true where profile_id = pg_temp.id('sol');
select is(pg_temp.count('pat', 'weekly', 'no'), '0/1', 'and one with notifications off is not');
do $$ begin perform pg_temp.reach('sol', true, false, false); end $$;
select is(pg_temp.count('pat', 'weekly', 'no'), '0/1', 'with both switches off nothing reaches them');
do $$ begin perform pg_temp.reach('sol', true, true, true); end $$;
update public.profiles set email = null where id = pg_temp.id('sol');
select is(pg_temp.count('pat', 'weekly', 'no'), '1/0', 'someone with no address still gets the push');
do $$ begin perform pg_temp.reach('sol', false); end $$;
select is(pg_temp.count('pat', 'weekly', 'no'), '0/1', 'and nothing without a phone');
update public.profiles set email = 'sol@hostmsg.example.test' where id = pg_temp.id('sol');

select pg_temp.answer('dana', null, 'weekly');
select pg_temp.answer(w, 'maybe', 'weekly') from unnest(array['adam', 'cohost', 'lee', 'maker', 'dana', 'ramon']) w;
select is(pg_temp.count('pat', 'weekly', 'no_reply'), '3/0', 'only Sam and Kim have not answered: Dana, Ramon and Lee are told');
do $$ begin perform pg_temp.reach('dana', false, true, false); perform pg_temp.reach('ramon', false, true, false); end $$;
select is(pg_temp.count('pat', 'weekly', 'no_reply'), '1/1', 'nobody in Sam''s household can be reached, so Sam is out of reach');
select is(pg_temp.count('lee', 'weekly', 'no_reply'), '1/1', 'for Lee, their own Kim is in neither number, beside Pat and Sam');
do $$ begin perform pg_temp.reach('dana', false); perform pg_temp.reach('ramon', false); end $$;
do $$ begin perform pg_temp.event('kims'); end $$;
select pg_temp.answer(w, 'yes', 'kims') from unnest(array['adam', 'cohost', 'lee', 'maker', 'dana', 'ramon', 'pat', 'sol', 'hal']) w;
select pg_temp.act('dana', format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L, _status => ''no'')',
  pg_temp.id('kims'), pg_temp.day(), array[pg_temp.id('sam')]));
select is(pg_temp.count('lee', 'kims', 'no_reply'), '0/0', 'a choice with only someone from the sender''s household counts nobody');
select is(pg_temp.start('lee', 'kims', 'no_reply', 'x'), 'nobody 0/0', 'and a send to it stores nothing');
select is(pg_temp.count('pat', 'kims', 'maybe'), '0/0', 'an empty choice counts nobody');
insert into public.group_settings (org_id, group_id, event_reminders_enabled) values (pg_temp.id('org_a'), pg_temp.id('grp'), false)
  on conflict (group_id) do update set event_reminders_enabled = false;
select is(pg_temp.count('pat', 'weekly', 'maybe'), '7/0', 'the group''s event reminders switch does not stop a host''s message');

-- ── 4. Who may count, send and read the list ────────────────────────────────
select is(pg_temp.count(w, 'weekly', 'no'), '1/0', w || ' can count') from unnest(array['lee', 'pat', 'maker', 'cohost']) w;
select is(pg_temp.count(w, 'weekly', 'no') || pg_temp.start(w, 'weekly', 'no', 'x') || pg_temp.sent(w, 'weekly'), '425014250142501',
  w || ' can neither count, send nor read the list') from unnest(array['sol', 'adam', 'pen', 'otto', 'gus', 'owner_b']) w;
update public.profiles set role = 'pending' where id = pg_temp.id('cohost');
select is(pg_temp.count('cohost', 'weekly', 'no') || pg_temp.start('cohost', 'weekly', 'no', 'x') || pg_temp.sent('cohost', 'weekly'), '425014250142501',
  'a pending co-host can do none of it');
update public.profiles set role = 'member' where id = pg_temp.id('cohost');
do $$ begin perform pg_temp.event('makers'); end $$;
delete from public.event_hosts where event_id = pg_temp.id('makers');
select is(pg_temp.count('cohost', 'makers', 'everyone') || pg_temp.sent('cohost', 'makers'), '4250142501', 'a host of one event is not a host of another');
select ok(not has_table_privilege(r, t, p), r || ' has no ' || p || ' on ' || t)
from unnest(array['anon', 'authenticated']) r, unnest(array['public.event_messages', 'public.event_message_readers']) t,
  unnest(array['select', 'insert', 'update', 'delete']) p;
select ok(not has_function_privilege('authenticated', f, 'execute'), f || ' is not for a signed-in client') from unnest(array[
  'public.event_message_audience(uuid,date,text,uuid)', 'public.event_message_people(uuid,uuid,uuid,date,boolean,integer,text)',
  'public.event_message_reach(uuid,uuid)', 'public.event_messages_about(uuid,date)', 'public.event_message_page(uuid,date)', 'public.event_message_outbox(uuid,uuid)',
  'public.event_message_mark(uuid,uuid,uuid[],text)', 'public.event_message_finish(uuid,uuid)']) f;
select ok(not has_function_privilege('anon', f, 'execute'), f || ' is not for an anonymous client') from unnest(array[
  'public.event_message_count(uuid,date,text)', 'public.event_message_start(uuid,date,text,text,uuid)',
  'public.event_messages_sent(uuid,date)', 'public.event_messages_received(uuid,date)', 'public.event_message_place(uuid)']) f;
select is((select array_agg(a order by a) from unnest((select proargnames from pg_proc where oid = 'public.event_messages_sent(uuid,date)'::regprocedure)) a),
  array['_date', '_event_id', 'body', 'choice', 'first_name', 'id', 'last_name', 'people', 'preferred_name', 'sent_at', 'suffix'],
  'a host is told nothing about who got a message');
select is((select array_agg(a order by a) from unnest((select proargnames from pg_proc where oid = 'public.event_messages_received(uuid,date)'::regprocedure)) a),
  array['_date', '_event_id', 'about_names', 'body', 'first_name', 'id', 'is_own', 'last_name', 'preferred_name', 'sent_at', 'suffix'],
  'and a reader neither the choice, the number nor another reader');

-- ── 5. Starting a send ──────────────────────────────────────────────────────
select is(pg_temp.start('pat', 'weekly', 'no', b), '22023', 'a message with ' || d || ' is refused')
from (values (E' \n ', 'only spaces'), (repeat('x', 1001), 'too many characters')) v (b, d);
select is(pg_temp.start('pat', 'weekly', 'someone', 'x'), '22023', 'so is an unknown choice');
select is(pg_temp.start('pat', 'weekly', 'no', 'x', pg_temp.day(0, 1)), '22023', 'and a day the event does not fall on');
update public.profiles set email = null where id = pg_temp.id('pat');
select is(pg_temp.start('pat', 'weekly', 'no', 'x'), '22023', 'a host with no address cannot send');
update public.profiles set email = 'pat@hostmsg.example.test', hide_email = true where id = pg_temp.id('pat');
select is(pg_temp.act('pat', format('select reply_to from public.event_message_start(%L, %L, ''no'', ''hidden'', gen_random_uuid())', pg_temp.id('weekly'), pg_temp.day())),
  'pat@hostmsg.example.test', 'a host who hides their address sends with it for replies');
delete from public.event_messages where org_id = pg_temp.id('org_a');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('makers');
select is(pg_temp.count('lee', 'makers', 'everyone') || pg_temp.start('lee', 'makers', 'everyone', 'x'), '2202322023', 'an event that does not ask for RSVPs takes no message');

select set_config('hm.req', gen_random_uuid()::text, true);
select set_config('hm.m1', pg_temp.start('pat', 'weekly', 'no', 'bring a chair', pg_temp.day(), pg_temp.id('req')), true);
select is(pg_temp.start('pat', 'weekly', 'no', 'bring a chair', pg_temp.day(), pg_temp.id('req')), pg_temp.id('m1')::text, 'the same request again finds the message already sent');
select is((select count(*)::int from public.event_messages where event_id = pg_temp.id('weekly')), 1, 'and stores no second one');
select is(pg_temp.start('pat', 'weekly', 'no', 'something else', pg_temp.day(), pg_temp.id('req')), '22023', 'with another text it is refused');
select pg_temp.answer('sol', 'yes', 'weekly');
select is((select string_agg(pg_temp.name(reader_id), ',') from public.event_message_readers where message_id = pg_temp.id('m1')), 'sol',
  'a later answer does not take the message back');
select is(pg_temp.start('pat', 'weekly', 'no', 'too late'), 'nobody 0/0', 'and a send goes to the people in the choice when it is sent');

-- ── 6. What a send leaves ───────────────────────────────────────────────────
select is(pg_temp.serve(format('select string_agg(pg_catalog.concat_ws('' '', email, can_push, can_email, is_own, about_names), '','') from public.event_message_outbox(%L, %L)',
  pg_temp.id('org_a'), pg_temp.id('m1'))), 'sol@hostmsg.example.test f t t {}', 'the route is told how to reach a reader');
select is(pg_temp.serve(format('select count(*) from public.event_message_outbox(%L, %L)', pg_temp.id('org_b'), pg_temp.id('m1'))), '0', 'and nothing for another church');
select is(pg_temp.got('sol', 'weekly') || pg_temp.sent('pat', 'weekly'), '', 'nobody reads a message that has not gone yet');
select pg_temp.mark(pg_temp.id('m1')::text, array['sol'], 'pushing');
select is(pg_temp.got('sol', 'weekly'), 'bring a chair', 'someone who taps the push at once can read it');
select pg_temp.serve(format('select public.event_message_mark(%L, %L, %L, ''failed'')', pg_temp.id('org_b'), pg_temp.id('m1'), array[pg_temp.id('sol')]));
select is((select state from public.event_message_readers where message_id = pg_temp.id('m1')), 'pushing', 'another church''s send cannot mark its readers');
select is(pg_temp.serve(format('select count(*) from public.event_message_finish(%L, %L)', pg_temp.id('org_b'), pg_temp.id('m1')))
    || (select ' ' || (finished_at is null) from public.event_messages where id = pg_temp.id('m1')), '0 true', 'or finish it');
select is(pg_temp.finish(pg_temp.id('m1')::text), '0/0/1', 'a push that was never confirmed counts as not received');
select is(pg_temp.sent('lee', 'weekly') || '|' || pg_temp.got('sol', 'weekly'), 'bring a chair|bring a chair', 'but the message stands, and that person can read it');
select is(pg_temp.act('lee', format('select people from public.event_messages_sent(%L, %L)', pg_temp.id('weekly'), pg_temp.day())), '0', 'with 0 people');
select is(pg_temp.finish(pg_temp.id('m1')::text), '0/0/1', 'finishing again answers the same numbers');

select set_config('hm.m2', pg_temp.start('pat', 'weekly', 'maybe', 'mixed'), true);
select pg_temp.mark(pg_temp.id('m2')::text, array['adam'], 'pushed');
select pg_temp.mark(pg_temp.id('m2')::text, array['dana'], 'emailed');
select pg_temp.mark(pg_temp.id('m2')::text, array['ramon'], 'queued');
select pg_temp.mark(pg_temp.id('m2')::text, array['hal'], 'failed');
select is(pg_temp.finish(pg_temp.id('m2')::text), '3/1/4', 'the numbers: pushed, emailed and waiting got it; failed and never handled did not');
select is(pg_temp.got(w, 'weekly'), 'mixed', w || ' reads it') from unnest(array['adam', 'dana', 'ramon']) w;
select is(pg_temp.got('hal', 'weekly'), '', 'someone the send failed for does not');
select is(pg_temp.got('sol', 'weekly'), 'bring a chair', 'someone it was not sent to sees no sign of it');
select isnt(pg_temp.place('dana', pg_temp.id('m2')::text), '', 'a reader can ask which date it is about');
select is(pg_temp.place(w, pg_temp.id('m2')::text), '', w || ' cannot: not sent it, or the send failed for them') from unnest(array['sol', 'hal']) w;
select is(pg_temp.got(w, 'weekly'), '', w || ' hosts, so reads it in the list and not twice') from unnest(array['cohost', 'maker', 'lee']) w;
select is(pg_temp.sent('cohost', 'weekly'), 'bring a chair, mixed', 'where another host sees both');

select set_config('hm.m3', pg_temp.start('pat', 'weekly', 'going', 'refused'), true);
select pg_temp.mark(pg_temp.id('m3')::text, array['sol'], 'failed');
select is(pg_temp.finish(pg_temp.id('m3')::text), 'failed 0/0/1', 'a send that reached nobody');
select is((select count(*)::int from public.event_messages where id = pg_temp.id('m3')), 0, 'leaves no message');
select is(pg_temp.finish(pg_temp.id('m3')::text), '', 'and nothing to finish');

select set_config('hm.m4', pg_temp.start('pat', 'weekly', 'maybe', 'cut off'), true);
select pg_temp.mark(pg_temp.id('m4')::text, array['adam'], 'pushed');
select unalike(pg_temp.sent('pat', 'weekly'), '%cut off%', 'a send still running is not in the list');
update public.event_messages set created_at = now() - interval '3 minutes' where id = pg_temp.id('m4');
select is(pg_temp.act('pat', format('select people from public.event_messages_sent(%L, %L) where body = ''cut off''', pg_temp.id('weekly'), pg_temp.day())), '1',
  'one that was cut off shows with what it did');
delete from public.event_messages where id = pg_temp.id('m4');

-- ── 7. Reading it ───────────────────────────────────────────────────────────
select pg_temp.send('pat', 'weekly', 'no_reply', 'about sam');
select is(pg_temp.got('dana', 'weekly'), 'about sam for sam, mixed', 'Dana reads who it is about');
select pg_temp.send('pat', 'weekly', 'everyone', 'to all');
select is(pg_temp.got('dana', 'weekly'), 'about sam for sam, mixed, to all for you+sam', 'and that it is for them as well');
select is((select count(*)::int from public.event_message_readers r join public.event_messages m on m.id = r.message_id
           where m.body = 'to all' and r.reader_id = pg_temp.id('dana')), 1, 'once');
update public.profiles set family_id = (select family_id from public.profiles where id = pg_temp.id('lee')) where id = pg_temp.id('sam');
select is(pg_temp.got('dana', 'weekly'), 'about sam, mixed, to all', 'Sam is not named once they are in another household');
update public.profiles set family_id = (select family_id from public.profiles where id = pg_temp.id('dana')) where id = pg_temp.id('sam');
-- Sam's account is Hal's from here on.
insert into public.member_account_requests (org_id, kind, member_id, account_id, group_id, token_hash, expires_at, armed_at)
  values (pg_temp.id('org_a'), 'link', pg_temp.id('sam'), pg_temp.id('hal'), pg_temp.id('grp'),
          encode(extensions.digest('hm-link', 'sha256'), 'hex'), now() + interval '1 day', now());
select is(pg_temp.act('hal', format('select count(*) from public.member_without_account_link_confirm(%L, %L)',
  encode(extensions.digest('hm-link', 'sha256'), 'hex'), (select family_id from public.profiles where id = pg_temp.id('dana')))), '1', 'Sam gets an account');
select is(pg_temp.got('dana', 'weekly'), 'about sam for hal, mixed, to all for you+hal', 'and what was sent about them still names them');
update public.profiles set family_id = null where id = pg_temp.id('hal');
update public.profiles set role = 'pending' where id = pg_temp.id('sol');
select is(pg_temp.got('sol', 'weekly'), '', 'a reader who becomes Pending can no longer read it');
update public.profiles set role = 'member' where id = pg_temp.id('sol');
delete from public.group_members where profile_id = pg_temp.id('adam');
select is(pg_temp.got('adam', 'weekly') || pg_temp.place('adam', pg_temp.id('m2')::text), '', 'nor can one who leaves the group');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('adam'));
select is(pg_temp.got('owner_b', 'weekly') || pg_temp.place('owner_b', pg_temp.id('m2')::text), '', 'nothing reaches another church');
select is(pg_temp.sent('pat', 'weekly', pg_temp.day(1)) || pg_temp.got('dana', 'weekly', pg_temp.day(1)), '', 'the next date has none of these');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('weekly');
select is(pg_temp.got('sol', 'weekly') || '|' || pg_temp.sent('pat', 'weekly'),
  'bring a chair, to all|about sam, bring a chair, mixed, to all', 'the messages still show once the event stops asking for RSVPs');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('weekly');

-- ── 8. After the date, and dates that move ──────────────────────────────────
do $$ begin perform pg_temp.event('past', null, null, null, pg_temp.day(-3)); perform pg_temp.event('single'); end $$;
select is(pg_temp.count('pat', 'past', 'everyone'), '8/0', 'a host can still count once the date has ended');
select ok(pg_temp.send('pat', 'past', 'everyone', 'thanks') ~ '^[0-9a-f-]{36}$' and pg_temp.sent('lee', 'past') = 'thanks', 'and send');

select set_config('hm.s1', pg_temp.send('pat', 'single', 'everyone', 'one-off'), true);
select pg_temp.move('single', pg_temp.day(1, 3));
select is(pg_temp.sent('pat', 'single', pg_temp.day(1, 3)) || '|' || pg_temp.got('sol', 'single', pg_temp.day(1, 3)) || '|' || pg_temp.place('sol', pg_temp.id('s1')::text),
  'one-off|one-off|' || pg_temp.id('single'), 'an event that does not repeat keeps its messages on another day');

do $$ begin perform pg_temp.event('sundays', 'weekly', 4); end $$;
select set_config('hm.sun' || n, pg_temp.send('pat', 'sundays', 'everyone', 'sunday ' || n, pg_temp.day(n)), true) from generate_series(0, 3) n;
select pg_temp.own_date('moved', 'sundays', pg_temp.day(2), false, pg_temp.day(2, 1));
select is((select series_step from public.events where id = pg_temp.id('moved')), 2, 'a date''s own row takes its position, whatever a client sends');
select is(pg_temp.sent('pat', 'moved') || '|' || pg_temp.got('sol', 'moved') || '|' || pg_temp.place('sol', pg_temp.id('sun2')::text),
  'sunday 2|sunday 2|' || pg_temp.id('moved'), 'a date moved on its own keeps its messages');
select is(pg_temp.sent('pat', 'sundays', pg_temp.day(2)), '', 'and the series'' day it left has none');

-- Sundays to the Thursday after: the nearest Thursday is the one before.
select is(pg_temp.move('sundays', pg_temp.day(0, 4)), 'moved', 'every date moves from Sunday to Thursday');
select is(pg_temp.sent('pat', 'sundays', pg_temp.day(1, 4)) || '|' || pg_temp.got('sol', 'sundays', pg_temp.day(1, 4)), 'sunday 1|sunday 1',
  'each message is on the Thursday its Sunday moved to, for hosts and readers');
select is(pg_temp.sent('pat', 'sundays', pg_temp.day(0, 4)), 'sunday 0', 'not on the nearest one');
select is(pg_temp.place('sol', pg_temp.id('sun1')::text), pg_temp.id('sundays') || ' ' || pg_temp.day(1, 4), 'a link sent before opens that Thursday');
select is(pg_temp.sent('pat', 'moved') || '|' || pg_temp.sent('pat', 'sundays', pg_temp.day(2, 4)), 'sunday 2|',
  'the date moved on its own stays with its message, and the added date has none');

select pg_temp.own_date('dropped', 'sundays', pg_temp.day(1, 4), true);
select is(pg_temp.sent('pat', 'sundays', pg_temp.day(1, 4)) || pg_temp.got('sol', 'sundays', pg_temp.day(1, 4)) || pg_temp.sent('pat', 'dropped'), '', 'a deleted date shows no messages');
select is(pg_temp.place('sol', pg_temp.id('sun1')::text), 'gone', 'and its link has nowhere to open');
delete from public.events where id = pg_temp.id('dropped');
select is(pg_temp.sent('pat', 'sundays', pg_temp.day(1, 4)), 'sunday 1', 'they are back if its row goes');

-- A form opened on the repeating event, for a date another host edits meanwhile.
do $$ begin perform pg_temp.event('raced', 'weekly', 4); end $$;
select set_config('hm.req2', gen_random_uuid()::text, true);
select set_config('hm.r1', pg_temp.start('lee', 'raced', 'everyone', 'before', pg_temp.day(1), pg_temp.id('req2')), true);
select ok((select 'For Update' = any (l.modes) from extensions.pgrowlocks('public.events') l join public.events e on e.ctid = l.locked_row where e.id = pg_temp.id('raced')),
  'a send holds the event, so a date edited at the same moment waits and takes the message with it');
select pg_temp.own_date('edited', 'raced', pg_temp.day(1), false, pg_temp.day(1, 2));
select is(pg_temp.start('lee', 'raced', 'everyone', 'before', pg_temp.day(1), pg_temp.id('req2')), pg_temp.id('r1')::text, 'a retry after the edit finds the message already sent');
select is(pg_temp.count('lee', 'raced', 'everyone', pg_temp.day(1)), pg_temp.count('lee', 'edited', 'everyone'), 'the form still counts, as the edited date''s own page does');
select isnt(pg_temp.count('lee', 'raced', 'everyone', pg_temp.day(1)), '22023', 'and is not refused');
select set_config('hm.r2', pg_temp.send('lee', 'raced', 'everyone', 'after', pg_temp.day(1)), true);
select is((select date_event_id from public.event_messages where id = pg_temp.id('r2')), pg_temp.id('edited'), 'a send goes to the edited date');
select is(pg_temp.sent('pat', 'edited') || '|' || pg_temp.sent('pat', 'raced', pg_temp.day(1)), 'after|', 'and is listed there only');
update public.events set is_cancelled = true where id = pg_temp.id('edited');
select is(pg_temp.count('lee', 'raced', 'everyone', pg_temp.day(1)) || pg_temp.start('lee', 'raced', 'everyone', 'x', pg_temp.day(1)), '2202322023', 'a date that was deleted takes none');

-- ── Cancelled and restored ──────────────────────────────────────────────────
create function pg_temp.cancelling(_do text, _event text, _day date default null) returns text language sql as $$
  select pg_temp.act('lee', format('select ''done'' from public.%I(%L, %L)', _do, pg_temp.id(_event), _day));
$$;
do $$ begin perform pg_temp.event('off', 'weekly', 4); end $$;
select set_config('hm.c1', pg_temp.send('lee', 'off', 'everyone', 'before', pg_temp.day(1)), true);
select set_config('hm.others', pg_temp.count('lee', 'off', 'everyone', pg_temp.day(1)), true);
select is(pg_temp.cancelling('event_cancel', 'off', pg_temp.day(1)), 'done', 'a host cancels one date');
select is((select count(*)::int from public.events where series_id = pg_temp.id('off') and cancel_placeholder), 1, 'which a row of its own holds');
select is(pg_temp.sent('pat', 'off', pg_temp.day(1)) || '|' || pg_temp.got('sol', 'off', pg_temp.day(1)), 'before|before', 'its messages still show, to hosts and readers');
select is(pg_temp.place('sol', pg_temp.id('c1')::text), pg_temp.id('off') || ' ' || pg_temp.day(1), 'and a link opens the cancelled date, by the event and its day');
select is(pg_temp.count('lee', 'off', 'everyone', pg_temp.day(1)), current_setting('hm.others'), 'a host can still count');
select is(pg_temp.act('lee', format('select open_event_id || '' '' || (occurrence at time zone ''America/New_York'')::date from public.event_message_start(%L, %L, ''everyone'', ''link'', gen_random_uuid())',
  pg_temp.id('off'), pg_temp.day(1))), pg_temp.id('off') || ' ' || pg_temp.day(1), 'and send, with a link that lasts after a restore');
delete from public.event_messages where body = 'link';
select set_config('hm.c2', pg_temp.send('lee', 'off', 'everyone', 'during', pg_temp.day(1)), true);
select is(pg_temp.sent('pat', 'off', pg_temp.day(1)) || '|' || pg_temp.got('sol', 'off', pg_temp.day(1)), 'before, during|before, during', 'both messages show');
select is(pg_temp.sent('pat', 'off', pg_temp.day(0)) || pg_temp.sent('pat', 'off', pg_temp.day(2)), '', 'on that date only');
select is(pg_temp.count('sol', 'off', 'everyone', pg_temp.day(1)) || pg_temp.sent('sol', 'off', pg_temp.day(1)) || pg_temp.sent('owner_b', 'off', pg_temp.day(1)), '425014250142501',
  'nobody else can count or read the list');
select is(pg_temp.cancelling('event_restore', 'off', pg_temp.day(1)), 'done', 'a host restores the date');
select is((select count(*)::int from public.events where series_id = pg_temp.id('off')), 0, 'its row goes');
select is(pg_temp.sent('pat', 'off', pg_temp.day(1)) || '|' || pg_temp.got('sol', 'off', pg_temp.day(1)), 'before, during|before, during', 'and both messages are still listed');
select is(pg_temp.place('sol', pg_temp.id(m)::text), pg_temp.id('off') || ' ' || pg_temp.day(1), 'with links that open it') from unnest(array['c1', 'c2']) m;

-- Restored after every date moved a week on: the date never moved, so neither do its messages.
do $$ begin perform pg_temp.event('later', 'weekly', 4); end $$;
select set_config('hm.l1', pg_temp.send('lee', 'later', 'everyone', 'stays', pg_temp.day(1)), true);
select pg_temp.cancelling('event_cancel', 'later', pg_temp.day(1));
select pg_temp.move('later', pg_temp.day(1));
select is(pg_temp.cancelling('event_restore', 'later', pg_temp.day(1)), 'done', 'a date cancelled before every date moved is restored');
select set_config('hm.stayed', (select id::text from public.events where series_id = pg_temp.id('later')), true);
select is(pg_temp.sent('pat', 'stayed') || '|' || coalesce(pg_temp.sent('pat', 'later', pg_temp.day(1)), ''), 'stays|',
  'its message stays with the date, which now has its own page');

-- Cancelled, then every date moved onto the cancelled day.
select pg_temp.cancelling('event_cancel', 'off', pg_temp.day(1));
select set_config('hm.c3', pg_temp.send('lee', 'off', 'everyone', 'first', pg_temp.day(0)), true);
select pg_temp.move('off', pg_temp.day(1));
select set_config('hm.kept', (select id::text from public.events where series_id = pg_temp.id('off')), true);
select is(pg_temp.sent('pat', 'kept') || '|' || pg_temp.sent('pat', 'off', pg_temp.day(1)), 'before, during|first', 'a cancelled date and the date that moved onto its day each keep their own messages');
select is(pg_temp.place('sol', pg_temp.id('c3')::text), pg_temp.id('off') || ' ' || pg_temp.day(1), 'and a link to the moved date opens its new day');
select pg_temp.move('off', pg_temp.day());
select is(pg_temp.sent('pat', 'off', pg_temp.day(0)) || '|' || pg_temp.sent('pat', 'off', pg_temp.day(1)), 'first|before, during', 'moved back, each has its own');

-- A date edited on its own first keeps its row and its page.
select pg_temp.own_date('offed', 'off', pg_temp.day(2), false, pg_temp.day(2, 1));
select set_config('hm.c4', pg_temp.send('lee', 'offed', 'everyone', 'edited'), true);
select is(pg_temp.cancelling('event_cancel', 'off', pg_temp.day(2)), 'done', 'an edited date is cancelled');
select is(pg_temp.sent('pat', 'offed') || '|' || pg_temp.got('sol', 'offed') || '|' || pg_temp.place('sol', pg_temp.id('c4')::text), 'edited|edited|' || pg_temp.id('offed'),
  'and its own page shows its messages');
select is(pg_temp.count('lee', 'offed', 'everyone'), current_setting('hm.others'), 'where a host can still send');
update public.events set date_cancelled_at = null where id = pg_temp.id('offed');
select is(pg_temp.sent('pat', 'offed') || pg_temp.got('sol', 'offed') || pg_temp.count('lee', 'offed', 'everyone') || pg_temp.place('sol', pg_temp.id('c4')::text), '22023gone',
  'a cancelled date that is then deleted shows none and takes none');

-- The whole event, one that repeats and one that does not.
select set_config('hm.o1', pg_temp.send('lee', 'single', 'everyone', 'on', pg_temp.day(1, 3)), true);
select is(pg_temp.cancelling('event_cancel', e), 'done', 'a host cancels all of ' || e) from unnest(array['off', 'single']) e;
select is(pg_temp.sent('pat', 'off', pg_temp.day(0)) || '|' || pg_temp.got('sol', 'off', pg_temp.day(1)) || '|' || pg_temp.got('sol', 'single', pg_temp.day(1, 3)),
  'first|before, during|on, one-off', 'every date keeps its messages while the event is cancelled');
select is(pg_temp.place('sol', pg_temp.id('c3')::text) || '|' || pg_temp.place('sol', pg_temp.id('o1')::text), pg_temp.id('off') || ' ' || pg_temp.day(0) || '|' || pg_temp.id('single'),
  'and their links');
select pg_temp.send('lee', 'off', 'everyone', 'all off', pg_temp.day(3));
select is(pg_temp.sent('pat', 'off', pg_temp.day(3)), 'all off', 'a host can still send about a date of it');
select is(pg_temp.cancelling('event_restore', 'off'), 'done', 'a host restores it');
select is(pg_temp.sent('pat', 'off', pg_temp.day(3)) || '|' || pg_temp.sent('pat', 'off', pg_temp.day(1)), 'all off|before, during', 'with its messages');

-- A daily event whose Wednesday was edited on its own.
do $$ begin perform pg_temp.event('daily', 'daily', 10); end $$;
select set_config('hm.tue', pg_temp.send('pat', 'daily', 'everyone', 'tuesday', pg_temp.day(0, 2)), true);
select pg_temp.own_date('wed', 'daily', pg_temp.day(0, 3));
select set_config('hm.wedm', pg_temp.send('pat', 'wed', 'everyone', 'wednesday'), true);
select pg_temp.move('daily', pg_temp.day(0, 1));
select is(pg_temp.sent('pat', 'wed') || '|' || pg_temp.got('sol', 'wed'), 'wednesday|wednesday', 'the edited Wednesday shows only its own message');
select is(pg_temp.sent('pat', 'daily', pg_temp.day(0, 3)) || '|' || pg_temp.got('sol', 'daily', pg_temp.day(0, 3)), 'tuesday|tuesday', 'and Tuesday''s moved onto its day');
select is(pg_temp.place('sol', pg_temp.id('tue')::text), pg_temp.id('daily') || ' ' || pg_temp.day(0, 3), 'where its link opens');
select is(pg_temp.sent('pat', 'daily', pg_temp.day(0, 4)), '', 'Thursday''s added date shows none');
select set_config('hm.added', pg_temp.send('pat', 'daily', 'everyone', 'added', pg_temp.day(0, 4)), true);
select pg_temp.move('daily', pg_temp.day(0, 2));
select is(pg_temp.sent('pat', 'daily', pg_temp.day(0, 4)) || '|' || pg_temp.sent('pat', 'daily', pg_temp.day(0, 5)) || '|' || pg_temp.sent('pat', 'wed'),
  'tuesday|added|wednesday', 'moved again, each date still has its own, the added one too');
select pg_temp.move('daily', pg_temp.day(0, 0));
select is(pg_temp.sent('pat', 'daily', pg_temp.day(0, 2)) || '|' || pg_temp.sent('pat', 'wed') || '|' || pg_temp.sent('pat', 'daily', pg_temp.day(0, 3)),
  'tuesday|wednesday|', 'moved back, the date that stayed takes the added date''s place again');
select is((select count(*)::int from public.event_messages where id = pg_temp.id('added')), 1, 'and the added date''s message is kept');
select pg_temp.act('pat', format('update public.events set start_time = start_time + interval ''2 hours'', series_step = 7 where id = %L', pg_temp.id('wed')));
select is((select series_step from public.events where id = pg_temp.id('wed')), 3, 'a client cannot change a position');

-- Past the last day, by a last day and by a number of dates.
do $$ begin perform pg_temp.event('until', 'weekly'); end $$;
update public.events set recurrence_end_mode = 'until', recurrence_until = pg_temp.at(pg_temp.day(2)) + interval '1 day' where id = pg_temp.id('until');
select set_config('hm.last', pg_temp.send('pat', 'until', 'everyone', 'last', pg_temp.day(2)), true);
select pg_temp.move('until', pg_temp.day(0, 4));
select is(pg_temp.sent('pat', 'until', pg_temp.day(2, 4)) || pg_temp.got('sol', 'until', pg_temp.day(2, 4)) || pg_temp.place('sol', pg_temp.id('last')::text), 'gone',
  'a date that moves past the last day hides its messages');
select pg_temp.move('until', pg_temp.day());
select is(pg_temp.sent('pat', 'until', pg_temp.day(2)), 'last', 'and they show again when the event moves back');
update public.events set recurrence_end_mode = 'count', recurrence_count = 2 where id = pg_temp.id('until');
select is(pg_temp.sent('pat', 'until', pg_temp.day(2)), '', 'fewer dates hide them too');
update public.events set recurrence_count = 5 where id = pg_temp.id('until');
select is(pg_temp.sent('pat', 'until', pg_temp.day(2)), 'last', 'and more bring them back');

-- How it repeats changes: a day that is still a date keeps its messages.
do $$ begin perform pg_temp.event('pattern', 'weekly'); end $$;
select pg_temp.send('pat', 'pattern', 'everyone', 'week ' || n, pg_temp.day(n)) from generate_series(0, 2) n;
select pg_temp.own_date('week3', 'pattern', pg_temp.day(3));
update public.events set recurrence_interval = 2 where id = pg_temp.id('pattern');
select is(pg_temp.sent('pat', 'pattern') || '|' || pg_temp.sent('pat', 'pattern', pg_temp.day(1)) || '|' || pg_temp.sent('pat', 'pattern', pg_temp.day(2)),
  'week 0||week 2', 'every other week: a removed date shows nothing and the others stay on their day');
update public.events set recurrence_frequency = 'daily', recurrence_interval = 1 where id = pg_temp.id('pattern');
select is(pg_temp.sent('pat', 'pattern', pg_temp.day(1)) || '|' || pg_temp.sent('pat', 'pattern', pg_temp.day(2)), 'week 1|week 2', 'every day: the removed date is back with its message');
select is((select series_step from public.events where id = pg_temp.id('week3')), 21, 'and a date with its own row has its new position');

-- ── 9. What goes with what ──────────────────────────────────────────────────
delete from auth.users where id = pg_temp.id('ramon');
select is((select count(*)::int from public.event_message_readers where reader_id = pg_temp.id('ramon')), 0, 'the record of what was sent to someone goes with their account');
select is(pg_temp.act('lee', format('select people from public.event_messages_sent(%L, %L) where body = ''mixed''', pg_temp.id('weekly'), pg_temp.day())), '3', 'and the numbers stay');
delete from public.events where id = pg_temp.id('sundays');
select is((select count(*)::int from public.event_messages where event_id = pg_temp.id('sundays')), 0, 'the messages go with the event');

select * from finish();
rollback;
