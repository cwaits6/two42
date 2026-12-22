-- Who reads an answer to an event, and whose name an event gives away: hosts
-- read every answer; a member reads their own, their household's, and other
-- people's Going and Maybe only while the event lets the group see them;
-- event_group_people() names hidden members of the group to the group alone; and
-- event_attendee_counts() gives a host each household's head counts without
-- saying whose household a hidden person is in, and no host reads another
-- household's own row, which would.
--
-- Mel, Sam and Hal are a household; Hal is not in the group, and so is Penn,
-- who is waiting for approval. Ida and Ned are another household, and Ida is
-- hidden from the directory. Gil and Pia are hidden too: Gil answered and left
-- the group, Pia answered and is waiting for approval again. Mo made the event
-- and Cody co-hosts it, both with no permission. Otto leads another group.
--
-- Run it on the stack that has this branch's migrations (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_attendee_list_suite.sql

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
  grp_b uuid;
  weekly uuid;
  moved uuid;
begin
  org_a := public.provision_organization('Attendee List Org A', 'owner-a@attendees.example.test');
  org_b := public.provision_organization('Attendee List Org B', 'owner-b@attendees.example.test');
  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'group B') returning id into grp_b;

  insert into public.access_requests (org_id, name, email, status)
  select org_a, w, w || '@attendees.example.test', 'approved'
  from unnest(array['lead', 'mo', 'cody', 'mel', 'sam', 'hal', 'penn', 'ida', 'ned', 'gil', 'pia', 'otto']) as w;
  foreach who in array array['owner-a', 'owner-b', 'lead', 'mo', 'cody', 'mel', 'sam', 'hal', 'penn', 'ida', 'ned', 'gil', 'pia', 'otto'] loop
    person := gen_random_uuid();
    insert into auth.users (id, email) values (person, who || '@attendees.example.test');
    update public.profiles set first_name = who, last_name = 'Listed', family_id = null, phone_mobile = '555-0100' where id = person;
    perform set_config('al.' || replace(who, '-', '_'), person::text, true);
  end loop;

  insert into public.group_members (org_id, group_id, profile_id, role)
  select org_a, grp, current_setting('al.' || w)::uuid, case when w = 'lead' then 'leader' else 'member' end
  from unnest(array['lead', 'mo', 'cody', 'mel', 'sam', 'penn', 'ida', 'ned', 'gil', 'pia']) as w;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_2, current_setting('al.otto')::uuid, 'leader'),
    (org_a, grp_2, current_setting('al.hal')::uuid, 'member'),
    (org_b, grp_b, current_setting('al.owner_b')::uuid, 'leader')
  on conflict do nothing;

  insert into public.family_units (org_id, family_name) values (org_a, 'Home one') returning id into home;
  insert into public.family_units (org_id, family_name) values (org_a, 'Home two') returning id into home_2;
  update public.profiles set family_id = home
    where id in (select current_setting('al.' || w)::uuid from unnest(array['mel', 'sam', 'hal', 'penn']) w);
  update public.profiles set family_id = home_2
    where id in (select current_setting('al.' || w)::uuid from unnest(array['ida', 'ned']) w);
  update public.profiles set is_unlisted = true
    where id in (select current_setting('al.' || w)::uuid from unnest(array['ida', 'gil', 'pia']) w);
  perform set_config('al.ida_photo', format('http://127.0.0.1:54321/storage/v1/object/public/avatars/%s/profiles/%s/a.jpg',
    org_a, current_setting('al.ida')), true);
  update public.profiles set avatar_url = current_setting('al.ida_photo') where id = current_setting('al.ida')::uuid;

  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, created_by)
    values (org_a, grp, 'Weekly', '2031-11-02 10:00-05', 'weekly', 'never', current_setting('al.mo')::uuid)
    returning id into weekly;
  -- The Nov 9 date moved to the Friday before, by the leader.
  insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, created_by)
    values (org_a, grp, 'Weekly, moved', '2031-11-07 10:00-05', weekly, '2031-11-09 10:00-05', current_setting('al.lead')::uuid)
    returning id into moved;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (org_a, weekly, grp, current_setting('al.cody')::uuid);

  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select org_a, weekly, current_setting('al.' || a.who)::uuid, a.status, a.day::date
  from (values
    ('mel', 'maybe', '2031-11-02'),
    ('sam', 'no', '2031-11-02'),
    ('hal', 'yes', '2031-11-02'),
    ('penn', 'yes', '2031-11-02'),
    ('ida', 'yes', '2031-11-02'),
    ('ned', 'no', '2031-11-02'),
    ('gil', 'yes', '2031-11-02'),
    ('pia', 'maybe', '2031-11-02'),
    ('sam', 'yes', '2031-11-09'),
    ('ida', 'maybe', '2031-11-09'),
    ('lead', 'no', '2031-11-09')
  ) as a (who, status, day);

  delete from public.group_members where group_id = grp and profile_id = current_setting('al.gil')::uuid;
  update public.profiles set role = 'pending'
    where id in (current_setting('al.penn')::uuid, current_setting('al.pia')::uuid);

  perform set_config('al.weekly', weekly::text, true);
  perform set_config('al.moved', moved::text, true);
end $$;

-- One value a signed-in person reads, as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('al.' || _who))::text, true);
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

-- How many rows a signed-in person's statement wrote, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('al.' || _who))::text, true);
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

-- Names a person by the settings above, whatever the reader may see of them.
create function pg_temp.who(_id uuid) returns text language sql stable as $$
  select w from unnest(array['owner_a', 'owner_b', 'lead', 'mo', 'cody', 'mel', 'sam', 'hal', 'penn', 'ida', 'ned', 'gil', 'pia', 'otto']) w
  where current_setting('al.' || w)::uuid = _id;
$$;

create function pg_temp.answers(_who text, _day text default '2031-11-02') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select coalesce(string_agg(pg_temp.who(user_id) || '':'' || status, '','' order by pg_temp.who(user_id)), '''')
     from public.rsvps where event_id = %L and occurrence_date = %L', current_setting('al.weekly'), _day));
$$;

create function pg_temp.counts(_who text, _event text, _day text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select going || ''/'' || maybe from public.event_reply_counts(%L, %L)', current_setting('al.' || _event), _day)), 'no row');
$$;

create function pg_temp.people(_who text, _event text default 'weekly') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select coalesce(string_agg(pg_temp.who(id), '','' order by pg_temp.who(id)), '''') from public.event_group_people(%L)',
    current_setting('al.' || _event)));
$$;

create function pg_temp.set_list(_who text, _on boolean) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.events set show_attendee_list = %L where id = %L', _on, current_setting('al.weekly')));
$$;

-- ── The setting ─────────────────────────────────────────────────────────────
select col_not_null('public', 'events', 'show_attendee_list', 'every event says whether the group sees who''s coming');
select is((select count(*)::int from public.events where not show_attendee_list), 0, 'and every event starts with it on');
select policies_are('public', 'rsvps', array[
  'org isolation', 'Members read the answers they may see', 'Members can insert own rsvps on visible events',
  'Members can update own rsvps on visible events', 'Members can delete own rsvps'],
  'one select policy decides who reads an answer');

-- ── Setting on ──────────────────────────────────────────────────────────────
\set every 'gil:yes,hal:yes,ida:yes,mel:maybe,ned:no,penn:yes,pia:maybe,sam:no'
select is(pg_temp.answers('lead'), :'every', 'a leader reads every answer');
select is(pg_temp.answers('mo'), :'every', 'so does the member who made the event');
select is(pg_temp.answers('cody'), :'every', 'and its co-host');
select is(pg_temp.answers('mel'), 'gil:yes,hal:yes,ida:yes,mel:maybe,penn:yes,pia:maybe,sam:no',
  'a member reads Going and Maybe, and a Can''t go only from their household');
select is(pg_temp.answers('ned'), 'gil:yes,hal:yes,ida:yes,mel:maybe,ned:no,penn:yes,pia:maybe',
  'another household''s Can''t go is not theirs to read');
select is(pg_temp.answers('mel', '2031-11-09'), 'ida:maybe,sam:yes',
  'a date edited on its own is read from the series, under the day it stood on');
select is(pg_temp.answers('lead', '2031-11-09'), 'ida:maybe,lead:no,sam:yes', 'and in full by a host');
select is(pg_temp.answers('penn'), '', 'someone waiting for approval reads none, their own included');
select is(pg_temp.answers('otto'), '', 'someone outside the group reads none');
select is(pg_temp.answers('owner_b'), '', 'another church reads none');

-- ── Setting off ─────────────────────────────────────────────────────────────
select is(pg_temp.set_list('mel', false), '0', 'a member can''t turn the setting off');
select is(pg_temp.answers('ned'), 'gil:yes,hal:yes,ida:yes,mel:maybe,ned:no,penn:yes,pia:maybe', 'and nothing changes');
select is(pg_temp.set_list('cody', false), '1', 'a co-host can');

select is(pg_temp.answers('lead'), :'every', 'a leader still reads every answer');
select is(pg_temp.answers('mo'), :'every', 'so does the member who made it');
select is(pg_temp.answers('cody'), :'every', 'and its co-host');
select is(pg_temp.answers('mel'), 'mel:maybe,sam:no',
  'a member reads their own and their household''s Can''t go; not the household member who is pending, nor the one outside the group');
select is(pg_temp.answers('mel', '2031-11-09'), 'sam:yes', 'their household''s Going');
select is(pg_temp.answers('sam'), 'mel:maybe,sam:no', 'and their household''s Maybe');
select is(pg_temp.read_as('ned', format('select count(*)::text from public.rsvps where event_id = %L and user_id in (%L, %L)',
    current_setting('al.weekly'), current_setting('al.mel'), current_setting('al.sam'))), '0',
  'a member reads nothing of another household, its Can''t go included');
select is(pg_temp.read_as('mel', format('select count(*)::text from public.rsvps where user_id = %L', current_setting('al.ida'))), '0',
  'nor the answer of a hidden member outside their household');
select is(pg_temp.answers('otto'), '', 'someone outside the group still reads none');
select is(pg_temp.answers('owner_b'), '', 'nor does another church');

-- The date's own row keeps the default and decides nothing.
select is((select show_attendee_list from public.events where id = current_setting('al.moved')::uuid), true,
  'the edited date''s own row still reads as on');
select is(pg_temp.answers('ned', '2031-11-09'), 'ida:maybe', 'and the series'' setting still holds for its answers: only a household''s');

-- ── The counts ──────────────────────────────────────────────────────────────
select is(pg_temp.counts('mel', 'weekly', '2031-11-02'), '4/2',
  'a member gets every Going and Maybe of the date, people who left or are hidden included');
select is(pg_temp.counts('mel', 'weekly', '2031-11-09'), '1/1', 'the counts are for one date');
select is(pg_temp.counts('mel', 'weekly', '2031-11-16'), '0/0', 'and are none, not missing, when nobody answered');
select is(pg_temp.counts('penn', 'weekly', '2031-11-02'), 'no row', 'someone waiting for approval gets no counts');
select is(pg_temp.counts('otto', 'weekly', '2031-11-02'), 'no row', 'nor does someone outside the group');
select is(pg_temp.counts('owner_b', 'weekly', '2031-11-02'), 'no row', 'nor another church');
select is(pg_get_function_result('public.event_reply_counts(uuid, date)'::regprocedure), 'TABLE(going integer, maybe integer)',
  'the counts never say how many can''t go');

-- ── The names ───────────────────────────────────────────────────────────────
\set group 'cody,ida,lead,mel,mo,ned,sam'
select is(pg_temp.people('lead'), :'group',
  'a host gets the group, a hidden member included, without anyone pending, left or outside it');
select is(pg_temp.people('cody'), :'group', 'so does a co-host');
select is(pg_temp.people('mel'), :'group', 'and a member who is not a host');
select is(pg_temp.people('mel', 'moved'), :'group', 'the same from a date edited on its own');
select is(pg_temp.people('penn'), '', 'someone waiting for approval gets nobody');
select is(pg_temp.people('otto'), '', 'nor does someone outside the group');
select is(pg_temp.people('owner_b'), '', 'nor another church');

select is(pg_temp.read_as(w, format('select row_to_json(p)::text from public.event_group_people(%L) p where id = %L',
    current_setting('al.weekly'), current_setting('al.ida'))),
  format('{"id":"%s","first_name":"ida","last_name":"Listed","preferred_name":null,"suffix":null,"avatar_url":"%s","family_id":null}', current_setting('al.ida'), current_setting('al.ida_photo')),
  w || ' gets a hidden member''s name and photo, and no household')
from unnest(array['lead', 'mel']) w;
select is(pg_temp.read_as(w, format('select count(*)::text from public.profiles where id = %L', current_setting('al.ida'))), '0',
  w || ' reads nothing else of that profile')
from unnest(array['lead', 'mel']) w;
select is(pg_temp.read_as(w, format('select count(*)::text from public.profiles where id in (%L, %L)', current_setting('al.gil'), current_setting('al.pia'))), '0',
  w || ' gets no name for a hidden person who left, or who is pending again')
from unnest(array['lead', 'mel']) w;
select isnt(pg_temp.read_as('mel', format('select family_id::text from public.event_group_people(%L) where id = %L',
    current_setting('al.weekly'), current_setting('al.ned'))), null,
  'a listed member''s household comes with their name');

-- ── The counts under a host's entries ───────────────────────────────────────
-- Ned and Ida are going, and Ida is their household's child. Mel, hidden here,
-- is going with Hal, who is outside the group. Mo and Gil have no household.
-- Ned is going to the next date too, and brings more people to it.
do $$
declare
  org uuid := (select org_id from public.events where id = current_setting('al.weekly')::uuid);
  grp uuid := (select group_id from public.events where id = current_setting('al.weekly')::uuid);
  picnic uuid;
begin
  update public.profiles set relationship = 'child' where id = current_setting('al.ida')::uuid;
  update public.profiles set is_unlisted = true where id = current_setting('al.mel')::uuid;
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, created_by, ask_head_counts, allow_others, others_limit, ask_childcare)
    values (org, grp, 'Picnic', '2031-11-23 10:00-05', 'weekly', 'never', current_setting('al.mo')::uuid, true, true, 9, true)
    returning id into picnic;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
  select org, picnic, grp, current_setting('al.' || w)::uuid from unnest(array['cody', 'sam']) w;
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select org, picnic, current_setting('al.' || w)::uuid, 'yes', '2031-11-23'
  from unnest(array['ned', 'ida', 'mel', 'hal', 'mo', 'gil']) w;
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (org, picnic, current_setting('al.ned')::uuid, 'yes', '2031-11-30');
  perform set_config('al.home_one', (select family_id::text from public.profiles where id = current_setting('al.sam')::uuid), true);
  perform set_config('al.home_two', (select family_id::text from public.profiles where id = current_setting('al.ned')::uuid), true);
  insert into public.event_answer_counts
    (org_id, event_id, occurrence_date, family_id, profile_id, others_adults, others_kids, childcare_kids)
  values
    (org, picnic, '2031-11-23', current_setting('al.home_two')::uuid, null, 1, 1, 2),
    (org, picnic, '2031-11-23', current_setting('al.home_one')::uuid, null, 2, 0, 0),
    (org, picnic, '2031-11-23', null, current_setting('al.mo')::uuid, 0, 3, 1),
    (org, picnic, '2031-11-23', null, current_setting('al.gil')::uuid, 4, 0, 0),
    (org, picnic, '2031-11-30', current_setting('al.home_two')::uuid, null, 9, 0, 0);
  perform set_config('al.picnic', picnic::text, true);
end $$;

create function pg_temp.sets(_who text, _event text default 'picnic', _day text default '2031-11-23') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select coalesce(string_agg(line, '' '' order by line), '''') from (
       select concat_ws(''+'',
           case family_id when %L::uuid then ''home one'' when %L::uuid then ''home two'' end,
           pg_temp.who(profile_id))
         || '':'' || others_adults || ''/'' || others_kids || ''/'' || childcare_kids as line
       from public.event_attendee_counts(%L, %L)) s',
    current_setting('al.home_one'), current_setting('al.home_two'), current_setting('al.' || _event), _day));
$$;

\set sets 'home two:1/1/2 mel:2/0/0 mo:0/3/1'
select is(pg_temp.sets(w), :'sets',
  w || ' gets a household''s counts while someone listed is going, a hidden child counted; one hidden person''s id and no household when the only other is not shown; and none for someone who left')
from unnest(array['lead', 'mo', 'cody']) w;
select is(pg_temp.sets('lead', 'picnic', '2031-11-30'), 'home two:9/0/0', 'another date gives its own counts and none of these');
select is(pg_temp.sets('lead', 'picnic', '2031-12-07'), '', 'and a date nobody answered gives none');
select is(pg_temp.sets('sam'), 'home one:2/0/0 home two:1/1/2 mo:0/3/1',
  'a host who can read the person outside the group gets that household''s counts under them, once');
select is(pg_temp.sets(w), '', w || ' gets none')
from unnest(array['ned', 'mel', 'penn', 'otto', 'owner_b']) w;

-- Every stored set a signed-in person reads for themselves, and on how many dates.
create function pg_temp.stored(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select coalesce(string_agg(line || '' x'' || n, '', '' order by line), '''') from (
       select concat_ws(''+'',
           case family_id when %L::uuid then ''home one'' when %L::uuid then ''home two'' end,
           pg_temp.who(profile_id)) as line, count(*) as n
       from public.event_answer_counts where event_id = %L group by 1) s',
    current_setting('al.home_one'), current_setting('al.home_two'), current_setting('al.picnic')));
$$;

select policies_are('public', 'event_answer_counts', array['org isolation', 'Households read their own counts'],
  'one select policy decides who reads a household''s own row');
select is(pg_temp.stored(w), '', w || ' hosts the event and reads no household''s row')
from unnest(array['lead', 'cody']) w;
select is(pg_temp.stored('mo'), 'mo x1', 'the member who made it reads only their own');
select is(pg_temp.stored('sam'), 'home one x1', 'a co-host reads only their household''s');
select is(pg_temp.stored('ned'), 'home two x2', 'a member who is not a host reads their household''s, on each date');
select is(pg_temp.stored('ida'), 'home two x2', 'and so does a hidden person of it');
select is(pg_temp.stored(w), '', w || ' reads none')
from unnest(array['otto', 'owner_b', 'penn']) w;

select is(pg_temp.wrote('ned', format('select public.rsvp_set_for(%L, ''2031-11-23'', array[%L]::uuid[], ''maybe'')',
  current_setting('al.picnic'), current_setting('al.ned'))), '1', 'Ned changes to Maybe');
select is(pg_temp.sets('lead'), 'ida:1/1/2 mel:2/0/0 mo:0/3/1',
  'with only the hidden child going, the counts come under them and name no household');

update public.profiles set role = 'admin' where id = current_setting('al.lead')::uuid;
select is(pg_temp.sets('lead'), 'gil:4/0/0 home one:2/0/0 ida:1/1/2 mo:0/3/1',
  'a host who is a church admin gets the counts under whoever they can read, a hidden person still with no household');
select is(pg_temp.stored('lead'), '', 'and reads no household''s row either');
update public.profiles set role = 'member' where id = current_setting('al.lead')::uuid;

update public.events set allow_others = false where id = current_setting('al.picnic')::uuid;
select is(pg_temp.sets('lead'), 'ida:0/0/1 mel:0/0/0 mo:0/0/0', 'others turned off count for nothing, in childcare too');
update public.events set ask_childcare = false where id = current_setting('al.picnic')::uuid;
select is(pg_temp.sets('lead'), 'ida:0/0/0 mel:0/0/0 mo:0/0/0', 'nor does childcare once it is turned off');
update public.events set ask_head_counts = false where id = current_setting('al.picnic')::uuid;
select is(pg_temp.sets('lead'), '', 'an event that asks for no head counts gives none');
update public.events set ask_head_counts = true where id = current_setting('al.weekly')::uuid;
select is(pg_temp.sets('lead', 'moved', '2031-11-09'), '', 'nor does a date edited on its own, whose counts are on the series');

\set functions '{"public.event_reply_counts(uuid, date)","public.event_group_people(uuid)","public.event_attendee_counts(uuid, date)"}'
select ok(not has_function_privilege('anon', f, 'execute'), 'anon cannot run ' || f) from unnest(:'functions'::text[]) f;
select ok(has_function_privilege('authenticated', f, 'execute'), 'a signed-in person can run ' || f) from unnest(:'functions'::text[]) f;

select * from finish();
rollback;
