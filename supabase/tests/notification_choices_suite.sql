-- notification_choices: the starting values, what people chose before carried
-- over, who can read and change a row, and the old switches of installed app
-- versions kept equal to it.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/notification_choices_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

do $$
declare org_a uuid; org_b uuid; who text; _id uuid; fam uuid;
begin
  org_a := public.provision_organization('Choices Org A', 'owner-a@choices.example.test');
  org_b := public.provision_organization('Choices Org B', 'owner-b@choices.example.test');
  insert into ids values ('org_a', org_a), ('org_b', org_b);
  foreach who in array array['ann', 'bob', 'cam', 'dot', 'admin', 'far'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (case who when 'far' then org_b else org_a end, who, who || '@choices.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@choices.example.test');
    insert into ids values (who, _id);
  end loop;
  update public.profiles set role = 'admin' where id = pg_temp.id('admin');
  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into fam;
  update public.profiles set family_id = fam, relationship = 'primary' where id = pg_temp.id('ann');
  update public.profiles set family_id = fam, relationship = 'spouse' where id = pg_temp.id('bob');
end $$;

-- Runs one statement as a person: the rows it touched, or the SQLSTATE.
create function pg_temp.run_as(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    out := n::text;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- Push then Email, in the order Settings shows the five rows, then the announcement push.
create function pg_temp.choices(_who text) returns text language sql stable as $$
  select concat_ws(' ',
    concat(push_reminders::int, push_requests::int, push_changes::int, push_host_messages::int, push_answers::int),
    concat(email_reminders::int, email_requests::int, email_changes::int, email_host_messages::int, email_answers::int),
    push_announcements::int)
  from public.notification_choices where profile_id = pg_temp.id(_who);
$$;

-- Push then Email for New events.
create function pg_temp.new_events(_who text) returns text language sql stable as $$
  select concat(push_new_events::int, email_new_events::int)
  from public.notification_choices where profile_id = pg_temp.id(_who);
$$;

-- What an installed app version sees: the email switch, then each phone's two.
create function pg_temp.old_switches(_who text) returns text language sql stable as $$
  select concat_ws(' ', p.email_event_reminders::int,
    (select string_agg(concat(d.event_reminders::int, d.announcements::int), ' ' order by d.expo_push_token)
       from public.push_devices d where d.profile_id = p.id))
  from public.profiles p where p.id = pg_temp.id(_who);
$$;

create function pg_temp.phone(_who text, _name text) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.register_push_device(%L, ''ios'')', 'ExponentPushToken[choices-' || _name || ']'));
$$;

-- ── Starting values and who reaches them ────────────────────────────────────
select is(pg_temp.choices('ann'), '11111 00110 1', 'a new member starts with every push on and email for changes and hosts'' messages');
select is(pg_temp.old_switches('ann'), '0', 'and an installed app shows event reminder email off');

select is(pg_temp.run_as('ann', format('select 1 from public.notification_choices where profile_id = %L', pg_temp.id('ann'))), '1', 'a person reads their own');
select is(pg_temp.run_as('ann', 'select 1 from public.notification_choices'), '1', 'and nobody else''s');
select is(pg_temp.run_as('admin', format('select 1 from public.notification_choices where profile_id = %L', pg_temp.id('ann'))), '0', 'nor does a church admin');
select is(pg_temp.run_as('ann', format('update public.notification_choices set push_changes = false where profile_id = %L', pg_temp.id('ann'))), '1', 'a person changes their own');
select is(pg_temp.run_as('ann', format('update public.notification_choices set push_changes = false where profile_id = %L', pg_temp.id('bob'))), '0', 'not their household''s');
select is(pg_temp.run_as('admin', format('update public.notification_choices set push_changes = false where profile_id = %L', pg_temp.id('bob'))), '0', 'a church admin changes no one''s');
select is(pg_temp.run_as('far', format('update public.notification_choices set push_changes = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor does another church');
select is(pg_temp.choices('bob'), '11111 00110 1', 'and theirs is unchanged');
select is(pg_temp.run_as('ann', format('update public.notification_choices set profile_id = %L where profile_id = %L', pg_temp.id('cam'), pg_temp.id('ann'))), '42501', 'a row cannot be given to someone else');
select is(pg_temp.run_as('ann', format('delete from public.notification_choices where profile_id = %L', pg_temp.id('ann'))), '42501', 'or deleted');
select is(pg_temp.run_as('ann', format('insert into public.notification_choices (profile_id) values (%L)', pg_temp.id('ann'))), '42501', 'or made by hand');
select ok(not has_table_privilege('anon', 'public.notification_choices', 'select'), 'no one signed out reads any');

-- ── New events: the person's own, and apart from the event switches ─────────
select is(pg_temp.new_events('ann') || ' ' || pg_temp.new_events('bob'), '11 11', 'Push and Email for New events start on');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_new_events = false where profile_id = %L', pg_temp.id('bob'))), '1', 'a person turns Push for New events off');
select is(pg_temp.run_as('ann', format('update public.notification_choices set email_new_events = false where profile_id = %L', pg_temp.id('bob'))), '0', 'their household changes neither');
select is(pg_temp.run_as('admin', format('update public.notification_choices set email_new_events = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor does a church admin');
select is(pg_temp.run_as('far', format('update public.notification_choices set email_new_events = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor another church');
select is(pg_temp.new_events('bob') || ' / ' || pg_temp.choices('bob') || ' / ' || pg_temp.old_switches('bob'), '01 / 11111 00110 1 / 0',
  'only that choice moved: the event switches and what an installed app sees are as they were');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_requests = false, email_changes = false where profile_id = %L', pg_temp.id('bob'))), '1', 'an event switch of each channel goes off');
select is(pg_temp.new_events('bob'), '01', 'and New events stays as it was');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_requests = true, email_changes = true, email_new_events = false where profile_id = %L', pg_temp.id('bob'))), '1', 'Email for New events goes off too');
select is(pg_temp.phone('bob', 'b0'), '1', 'a phone registers');
select is(pg_temp.new_events('bob'), '00', 'which changes neither choice');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_new_events = true, email_new_events = true where profile_id = %L', pg_temp.id('bob'))), '1', 'both go back on');
delete from public.push_devices where profile_id = pg_temp.id('bob');

-- ── The serving and Supper club pushes ──────────────────────────────────────
select col_type_is('public', 'notification_choices', 'push_serving', 'boolean', 'push_serving is a boolean');
select col_type_is('public', 'notification_choices', 'push_supper_club', 'boolean', 'push_supper_club is a boolean');
select col_not_null('public', 'notification_choices', 'push_serving', 'push_serving is never null');
select col_not_null('public', 'notification_choices', 'push_supper_club', 'push_supper_club is never null');
select is(
  (select string_agg(concat(push_serving::int, push_supper_club::int), ' ') from public.notification_choices
    where profile_id in (select id from ids where name not in ('org_a', 'org_b'))),
  '11 11 11 11 11 11', 'everyone starts with both on');
select is(pg_temp.run_as('ann', format('select 1 from public.notification_choices where profile_id = %L and push_serving and push_supper_club', pg_temp.id('ann'))), '1', 'a person reads their own two');
select is(pg_temp.run_as('ann', format('update public.notification_choices set push_serving = false where profile_id = %L', pg_temp.id('ann'))), '1', 'and turns the serving push off');
select is(pg_temp.run_as('ann', format('update public.notification_choices set push_supper_club = false where profile_id = %L', pg_temp.id('ann'))), '1', 'and the Supper club push');
select is((select concat(push_serving::int, push_supper_club::int) from public.notification_choices where profile_id = pg_temp.id('ann')), '00', 'both are saved');
select is(pg_temp.choices('ann'), '11011 00110 1', 'and no other choice moved');
select is(
  (select concat(email_announcements::int, email_supper_club::int, email_event_reminders::int) from public.profiles where id = pg_temp.id('ann')),
  '110', 'nor did an email switch of theirs');
select is(pg_temp.run_as(who, format('update public.notification_choices set push_serving = false, push_supper_club = false where profile_id = %L', pg_temp.id('bob'))), '0',
  who || ' cannot change bob''s')
from unnest(array['ann', 'admin', 'far']) who;
select is(pg_temp.run_as(who, format('select 1 from public.notification_choices where profile_id = %L', pg_temp.id('bob'))), '0',
  who || ' cannot read bob''s')
from unnest(array['ann', 'admin', 'far']) who;
select is((select concat(push_serving::int, push_supper_club::int) from public.notification_choices where profile_id = pg_temp.id('bob')), '11', 'which stay on');
select is(pg_temp.run_as('ann', format('update public.notification_choices set push_serving = true, push_supper_club = true where profile_id = %L', pg_temp.id('ann'))), '1', 'a person turns both back on');

-- ── A new choice reaches the old switches, on every phone ───────────────────
select is(pg_temp.phone('bob', 'b1') || pg_temp.phone('bob', 'b2'), '11', 'bob has two phones');
select is(pg_temp.old_switches('bob'), '0 11 11', 'both on');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_reminders = false, email_reminders = true where profile_id = %L', pg_temp.id('bob'))), '1', 'bob swaps push for email on the web');
select is(pg_temp.old_switches('bob'), '1 01 01', 'an installed app shows both changes, on both phones');
select is(pg_temp.choices('bob'), '01111 10110 1', 'and nothing else moved');

-- ── An old switch reaches the choices, and the other phone ──────────────────
select is(pg_temp.run_as('bob', $$update public.push_devices set event_reminders = true, announcements = false where expo_push_token = 'ExponentPushToken[choices-b1]'$$), '1', 'an installed app saves its switches on one phone');
select is(pg_temp.choices('bob'), '11111 10110 0', 'which changes the person''s choices for Reminders and Announcements only');
select is(pg_temp.old_switches('bob'), '1 10 10', 'and the other phone follows');
select is(pg_temp.run_as('bob', format('update public.profiles set email_event_reminders = false where id = %L', pg_temp.id('bob'))), '1', 'the old email switch goes off');
select is(pg_temp.choices('bob'), '11111 00110 0', 'and so does Email for Reminders');
select is(pg_temp.run_as('admin', format('update public.profiles set email_event_reminders = true where id = %L', pg_temp.id('bob'))), '42501', 'a church admin still cannot change it through the old column');

-- ── Registering a phone changes nobody's choice ─────────────────────────────
select is(pg_temp.phone('bob', 'b1') || pg_temp.phone('bob', 'b3'), '11', 'one phone registers again and a third for the first time');
select is(pg_temp.old_switches('bob') || ' / ' || pg_temp.choices('bob'), '0 10 10 10 / 11111 00110 0', 'every phone carries the person''s choices, which are unchanged');
select is(pg_temp.phone('cam', 'b3'), '1', 'cam signs in on bob''s third phone');
select is(pg_temp.old_switches('cam') || ' / ' || pg_temp.choices('cam'), '0 11 / 11111 00110 1', 'the phone takes cam''s choices');
select is(pg_temp.choices('bob'), '11111 00110 0', 'and bob''s stay');

-- ── A phone with notifications off ──────────────────────────────────────────
select is(pg_temp.run_as('bob', $$update public.push_devices set is_paused = true, messages = false where expo_push_token = 'ExponentPushToken[choices-b1]'$$), '1', 'the app pauses its own phone');
select is(pg_temp.run_as('ann', $$update public.push_devices set is_paused = true where expo_push_token = 'ExponentPushToken[choices-b2]'$$), '0', 'and no one else''s');
select is(pg_temp.phone('bob', 'b1'), '1', 'notifications come back on');
select is((select concat(is_paused::int, messages::int) from public.push_devices where expo_push_token = 'ExponentPushToken[choices-b1]'), '00', 'the phone is counted again and keeps its own choice for messages');

-- ── What people chose before ────────────────────────────────────────────────
-- Rows set back to how they stood before the migration, then carried over again.
do $$
begin
  delete from public.push_devices where profile_id in (select id from ids);
  delete from public.notification_choices where profile_id in (select id from ids);
  alter table public.profiles disable trigger profiles_keep_has_login;
  update public.profiles set email_event_reminders = (id <> pg_temp.id('ann') and id <> pg_temp.id('dot')),
    email_group_announcements = false, email_supper_club = (id <> pg_temp.id('bob'))
  where id in (select id from ids);
  -- dot has no account: the switch was turned off for them, which is no choice.
  update public.profiles set has_login = false, email = null where id = pg_temp.id('dot');
  alter table public.profiles enable trigger profiles_keep_has_login;
  insert into public.push_devices (org_id, profile_id, expo_push_token, platform, event_reminders, announcements) values
    (pg_temp.id('org_a'), pg_temp.id('bob'), 'ExponentPushToken[old-b1]', 'ios', true, true),
    (pg_temp.id('org_a'), pg_temp.id('bob'), 'ExponentPushToken[old-b2]', 'ios', false, true),
    (pg_temp.id('org_a'), pg_temp.id('cam'), 'ExponentPushToken[old-c1]', 'ios', true, false),
    (pg_temp.id('org_a'), pg_temp.id('cam'), 'ExponentPushToken[old-c2]', 'ios', true, true);
  perform private.notification_choices_backfill();
end $$;
select is(pg_temp.choices('ann'), '11111 00000 1', 'the old event email off: every event email starts off, pushes at their starting values');
select is(pg_temp.choices('bob'), '00000 00110 1', 'event reminders off on one phone: every event push starts off');
select is(pg_temp.choices('cam'), '11111 00110 0', 'announcements off on one phone: that push starts off');
select is(pg_temp.choices('admin'), '11111 00110 1', 'both left on: the starting values, so no reminder email');
select is(pg_temp.choices('dot'), '11111 00110 1', 'someone without an account gets the starting values');
select is(pg_temp.old_switches('bob') || ' / ' || pg_temp.old_switches('cam') || ' / ' || pg_temp.old_switches('admin'), '0 01 01 / 0 10 10 / 0', 'the old switches show the same');
select is(
  (select string_agg(concat(email_group_announcements::int, email_supper_club::int), ' ' order by email)
     from public.profiles where id in (pg_temp.id('ann'), pg_temp.id('bob'))), '01 00',
  'the email choices for announcements and Supper club keep their values');

-- New events starts off for a channel only when all five of its event switches are off.
do $$ begin perform private.notification_new_events_backfill(); end $$;
select is(pg_temp.new_events('ann'), '10', 'every event email started off: Email for New events starts off');
select is(pg_temp.new_events('bob'), '01', 'every event push started off: Push for New events starts off, for every phone');
select is(pg_temp.new_events('cam') || ' ' || pg_temp.new_events('admin') || ' ' || pg_temp.new_events('dot'), '11 11 11',
  'everyone else starts with both on, with Email for Reminders off as it is for all');
update public.notification_choices set email_changes = false, email_host_messages = false, push_reminders = false where profile_id = pg_temp.id('cam');
update public.notification_choices set push_reminders = false, push_requests = false, push_changes = false, push_host_messages = false, push_answers = false
  where profile_id = pg_temp.id('admin');
do $$ begin perform private.notification_new_events_backfill(); end $$;
select is(pg_temp.new_events('cam'), '10', 'all five event emails turned off by hand: Email starts off, and one push off does not count');
select is(pg_temp.new_events('admin'), '01', 'all five event pushes turned off by hand: Push starts off');
select is(pg_temp.new_events('ann') || ' ' || pg_temp.new_events('bob'), '10 01', 'a second run changes nobody');

-- One switch left on keeps its channel on, whichever of the five it is.
create temp table one_on (switch text primary key, starts text);
do $$
declare _switch text;
begin
  foreach _switch in array array['push_reminders', 'push_requests', 'push_changes', 'push_host_messages', 'push_answers',
    'email_reminders', 'email_requests', 'email_changes', 'email_host_messages', 'email_answers'] loop
    update public.notification_choices set
      push_reminders = false, push_requests = false, push_changes = false, push_host_messages = false, push_answers = false,
      email_reminders = false, email_requests = false, email_changes = false, email_host_messages = false, email_answers = false,
      push_new_events = true, email_new_events = true
    where profile_id = pg_temp.id('dot');
    execute format('update public.notification_choices set %I = true where profile_id = %L', _switch, pg_temp.id('dot'));
    perform private.notification_new_events_backfill();
    insert into one_on values (_switch, pg_temp.new_events('dot'));
  end loop;
end $$;
select is(starts, case when switch like 'push%' then '10' else '01' end,
  format('with only %s on, that channel of New events starts on', switch))
from one_on order by switch;

-- ── Items and jobs a host gives you ─────────────────────────────────────────
create function pg_temp.item_jobs(_who text) returns text language sql stable as $$
  select concat(push_item_assignments::int, email_item_assignments::int)
  from public.notification_choices where profile_id = pg_temp.id(_who);
$$;
update public.notification_choices set push_item_assignments = true, email_item_assignments = true;
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_item_assignments = false where profile_id = %L', pg_temp.id('bob'))), '1', 'a person turns Push for items a host gives them off');
select is(pg_temp.run_as('ann', format('update public.notification_choices set email_item_assignments = false where profile_id = %L', pg_temp.id('bob'))), '0', 'their household changes neither switch');
select is(pg_temp.run_as('far', format('update public.notification_choices set email_item_assignments = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor does another church');
select is(pg_temp.item_jobs('bob'), '01', 'only that switch moved');
update public.notification_choices set push_item_assignments = true, email_item_assignments = true;
update public.notification_choices set
  push_reminders = true, push_requests = true, push_changes = true, push_host_messages = true, push_answers = true, push_new_events = true,
  email_reminders = false, email_requests = false, email_changes = false, email_host_messages = false, email_answers = false, email_new_events = false
  where profile_id = pg_temp.id('ann');
update public.notification_choices set
  push_reminders = false, push_requests = false, push_changes = false, push_host_messages = false, push_answers = false, push_new_events = false,
  email_reminders = false, email_requests = false, email_changes = false, email_host_messages = false, email_answers = false, email_new_events = true
  where profile_id = pg_temp.id('bob');
do $$ begin perform private.notification_item_assignments_backfill(); end $$;
select is(pg_temp.item_jobs('ann'), '10', 'every event email off: Email starts off and Push on');
select is(pg_temp.item_jobs('bob'), '01', 'every event push off: Push starts off, and one event email left on keeps Email on');
do $$ begin perform private.notification_item_assignments_backfill(); end $$;
select is(pg_temp.item_jobs('ann') || ' ' || pg_temp.item_jobs('bob'), '10 01', 'a second run changes nobody');
select is((select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'push_item_assignments')
  || ' / ' || (select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'email_item_assignments'),
  'true NO / true NO', 'a new person starts with both on');

-- ── Requests to join a team ─────────────────────────────────────────────────
create function pg_temp.team_requests(_who text) returns text language sql stable as $$
  select concat(push_team_requests::int, email_team_requests::int)
  from public.notification_choices where profile_id = pg_temp.id(_who);
$$;
select is((select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'push_team_requests')
  || ' / ' || (select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'email_team_requests'),
  'true NO / true NO', 'a new person starts with Push and Email for requests to join a team on');
select is((select count(*) from public.notification_choices where not (push_team_requests and email_team_requests)), 0::bigint,
  'and so did everyone who was here before');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_team_requests = false where profile_id = %L', pg_temp.id('bob'))), '1', 'a person turns Push for requests to join a team off');
select is(pg_temp.run_as('ann', format('update public.notification_choices set email_team_requests = false where profile_id = %L', pg_temp.id('bob'))), '0', 'their household changes neither switch');
select is(pg_temp.run_as('far', format('update public.notification_choices set email_team_requests = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor does another church');
select is(pg_temp.team_requests('bob'), '01', 'only that switch moved');
select is(pg_temp.run_as('bob', format('update public.notification_choices set email_team_requests = false where profile_id = %L', pg_temp.id('bob'))), '1', 'and the person turns Email off too');
select is(pg_temp.team_requests('bob'), '00', 'both are off');

-- ── Requests to join a team ─────────────────────────────────────────────────
create function pg_temp.family_requests(_who text) returns text language sql stable as $$
  select concat(push_family_requests::int, email_family_requests::int)
  from public.notification_choices where profile_id = pg_temp.id(_who);
$$;
select is((select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'push_family_requests')
  || ' / ' || (select concat(column_default, ' ', is_nullable) from information_schema.columns
            where table_schema = 'public' and table_name = 'notification_choices' and column_name = 'email_family_requests'),
  'true NO / true NO', 'a new person starts with Push and Email for family requests on');
select is((select count(*) from public.notification_choices where not (push_family_requests and email_family_requests)), 0::bigint,
  'and so did everyone who was here before');
select is(pg_temp.run_as('bob', format('update public.notification_choices set push_family_requests = false where profile_id = %L', pg_temp.id('bob'))), '1', 'a person turns Push for family requests off');
select is(pg_temp.run_as('ann', format('update public.notification_choices set email_family_requests = false where profile_id = %L', pg_temp.id('bob'))), '0', 'their household changes neither switch');
select is(pg_temp.run_as('far', format('update public.notification_choices set email_family_requests = false where profile_id = %L', pg_temp.id('bob'))), '0', 'nor does another church');
select is(pg_temp.family_requests('bob'), '01', 'only that switch moved');
select is(pg_temp.run_as('bob', format('update public.notification_choices set email_family_requests = false where profile_id = %L', pg_temp.id('bob'))), '1', 'and the person turns Email off too');
select is(pg_temp.family_requests('bob'), '00', 'both are off');

-- ── Gone with the person ────────────────────────────────────────────────────
do $$ begin
  perform public.delete_person(_org_id => pg_temp.id('org_a'), _person_id => pg_temp.id('cam'));
end $$;
select is((select count(*)::int from public.notification_choices where profile_id = pg_temp.id('cam')), 0, 'deleting a person deletes their choices');

select * from finish();
rollback;
