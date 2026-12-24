-- Telling people that an event changed, was cancelled, is back on or was
-- deleted: who may, who is told and what their message says, that a failed
-- action tells nobody and a repeat tells once, and who reads the host's note.
--
-- The people are those of event_dates_move_suite.sql: Henry and Chloe are the
-- parents of Kit and Kim, Dana and Ramon of Sam, and the children have no
-- account. Lee leads the group and maker made the events, with cohost beside.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_change_notices_suite.sql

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
  house uuid;
  reyes uuid;
  grp uuid;
  grp_2 uuid;
begin
  org_a := public.provision_organization('Tell Org A', 'lee@tell.example.test');
  org_b := public.provision_organization('Tell Org B', 'owner-b@tell.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@tell.example.test'), (owner_b, 'owner-b@tell.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('nt.org_a', org_a::text, true);
  perform set_config('nt.org_b', org_b::text, true);
  perform set_config('nt.lee', lee::text, true);
  perform set_config('nt.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('nt.grp', grp::text, true);
  perform set_config('nt.grp_2', grp_2::text, true);

  foreach who in array array['henry', 'chloe', 'dana', 'ramon', 'sol', 'sid', 'pat', 'maker', 'cohost', 'otto',
                             'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@tell.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@tell.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('nt.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('nt.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  perform set_config('nt.house', house::text, true);
  perform set_config('nt.reyes', reyes::text, true);
  foreach who in array array['kit', 'kim', 'sam'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else house end, relationship = 'child' where id = person;
    perform set_config('nt.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('nt.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('nt.chloe')::uuid;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('nt.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('nt.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('nt.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('nt.' || _who))::text, true);
  perform set_config('request.headers', '{"x-two42-cancelled-events": "1"}', true);
  begin
    if _read then
      execute _sql into out;
    else
      execute _sql;
      get diagnostics n = row_count;
      out := n::text;
    end if;
  exception when others then
    get stacked diagnostics said = pg_exception_detail;
    out := sqlstate || case when sqlstate = 'SP001' then ':' || said else '' end;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;


create function pg_temp.wrote(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, false); $$;
create function pg_temp.read_as(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, true); $$;
create function pg_temp.day(_n int) returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date + 10 + _n;
$$;
create function pg_temp.at(_n int, _time time default '10:00') returns timestamptz language sql stable as $$
  select (pg_temp.day(_n) + _time) at time zone 'America/New_York';
$$;

-- From day(_from); _dates null repeats without an end, and _every null doesn't repeat.
create function pg_temp.event(_name text, _every text default 'daily', _dates int default 10, _limit int default null, _from int default 0)
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, location, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count,
                             spot_limit, ask_head_counts, allow_others, others_limit, ask_childcare, ask_food_needs, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, 'Hall', pg_temp.at(_from), pg_temp.at(_from) + interval '1 hour', _every,
            case when _every is null then null when _dates is null then 'never' else 'count' end,
            case when _every is not null then _dates end, _limit, true, true, 5, true, true, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('nt.' || _name, made::text, true);
end $$;

-- As an installed app writes it: a plain update by the host.
create function pg_temp.moves(_event text, _by interval, _who text default 'lee') returns text language sql as $$
  select pg_temp.wrote(_who, format(
    'update public.events set start_time = ((start_time at time zone ''America/New_York'') + %1$L::interval) at time zone ''America/New_York'',
       end_time = ((end_time at time zone ''America/New_York'') + %1$L::interval) at time zone ''America/New_York'' where id = %2$L', _by, pg_temp.id(_event)));
$$;
create function pg_temp.answer(_who text, _status text, _event text, _day date) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), _day, _status));
$$;
create function pg_temp.answer(_who text, _status text, _event text, _n int) returns text language sql as $$
  select pg_temp.answer(_who, _status, _event, pg_temp.day(_n));
$$;
create function pg_temp.every(_who text, _status text, _event text) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L%s)',
    pg_temp.id(_event), array[pg_temp.id(_who)], case when _status is null then '' else format(', _status => %L', _status) end));
$$;
create function pg_temp.edits(_event text, _n int, _title text, _shows int default null) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, location, start_time, end_time, series_id, series_occurrence_date)
    values (%L, %L, %L, ''Barn'', %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), _title,
    pg_temp.at(coalesce(_shows, _n), '12:00'), pg_temp.at(coalesce(_shows, _n), '13:00'), pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.deletes(_event text, _n int) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled)
    values (%L, %L, ''gone'', %L, %L, %L, true)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(_n), pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.cancels(_event text, _day date) returns text language sql as $$
  select pg_temp.wrote('lee', format('select public.event_cancel(%L, %L)', pg_temp.id(_event), _day));
$$;
create function pg_temp.restores(_event text, _day date) returns text language sql as $$
  select pg_temp.wrote('lee', format('select public.event_restore(%L, %L)', pg_temp.id(_event), _day));
$$;

create function pg_temp.stayed(_event text, _n int) returns date language sql stable as $$
  select (d.series_occurrence_date at time zone 'America/New_York')::date from public.events d
  where d.series_id = pg_temp.id(_event) and d.series_home_date = pg_temp.day(_n);
$$;

create function pg_temp.args(_action text, _event text, _day date, _change jsonb) returns text language sql stable as $$
  select format('_action => %L, _event_id => %L, _occurrence_date => %L, _change => %L', _action, pg_temp.id(_event), _day, _change);
$$;
-- The action and the notice of it: "ask", or the code it was refused with. The notice is kept in nt.notice.
create function pg_temp.does(_who text, _action text, _event text, _day date default null, _change jsonb default null,
                             _note text default null, _request uuid default gen_random_uuid()) returns text language plpgsql as $$
declare said text;
begin
  said := pg_temp.read_as(_who, format('select concat_ws('' '', notice_id, is_new, asks) from public.event_act(%s, _note => %L, _request_id => %L)',
    pg_temp.args(_action, _event, _day, _change), _note, _request));
  if said not like '% %' then
    return said;
  end if;
  perform set_config('nt.notice', split_part(said, ' ', 1), true);
  return case split_part(said, ' ', 2) when 't' then split_part(said, ' ', 3) else 'again' end;
end $$;
create function pg_temp.checks(_who text, _action text, _event text, _day date default null, _change jsonb default null) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.event_tell_check(%s)', pg_temp.args(_action, _event, _day, _change)));
$$;
create function pg_temp.to_time(_n int, _start time, _end time default null, _more jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('start_time', pg_temp.at(_n, _start), 'end_time', pg_temp.at(_n, coalesce(_end, _start + interval '1 hour'))) || _more;
$$;
-- "dana for sam, lee, sid for kim kit only": who the last notice is for.
create function pg_temp.told() returns text language sql volatile as $$
  select coalesce(string_agg(p.first_name
      || coalesce(' for ' || (select string_agg(s.first_name, ' ' order by s.first_name) from public.profiles s where s.id = any (r.about))
                  || case when r.is_own then '' else ' only' end, ''), ', ' order by p.first_name), '')
  from public.event_notice_readers r join public.profiles p on p.id = r.profile_id
  where r.notice_id = current_setting('nt.notice')::uuid;
$$;
-- What one reader's message goes by: "0 10:00-11:00 Hall < 0 09:00-10:00 Barn", then the event it opens.
create function pg_temp.says(_who text) returns text language sql volatile as $$
  select concat_ws(' ',
    ((r.facts ->> 'starts')::timestamptz at time zone 'America/New_York')::date - pg_temp.day(0),
    to_char((r.facts ->> 'starts')::timestamptz at time zone 'America/New_York', 'HH24:MI') || '-'
      || coalesce(to_char((r.facts ->> 'ends')::timestamptz at time zone 'America/New_York', 'HH24:MI'), ''),
    r.facts ->> 'place',
    '<' || case when r.facts ? 'was_starts' then ' ' || (((r.facts ->> 'was_starts')::timestamptz at time zone 'America/New_York')::date - pg_temp.day(0)) end,
    to_char((r.facts ->> 'was_starts')::timestamptz at time zone 'America/New_York', 'HH24:MI') || '-'
      || coalesce(to_char((r.facts ->> 'was_ends')::timestamptz at time zone 'America/New_York', 'HH24:MI'), ''),
    r.facts ->> 'was_place')
  from public.event_notice_readers r where r.notice_id = current_setting('nt.notice')::uuid and r.profile_id = pg_temp.id(_who);
$$;
create function pg_temp.opens(_who text) returns text language sql volatile as $$
  select concat_ws(' ',
    coalesce((select e.title from public.events e where e.id = (r.facts ->> 'event_id')::uuid), '-'),
    ((r.facts ->> 'occurrence')::timestamptz at time zone 'America/New_York')::date - pg_temp.day(0),
    case when (r.facts ->> 'asks')::boolean then 'asks' end,
    (select 'waiting: ' || string_agg(p.first_name, ' ' order by p.first_name) from public.profiles p where p.id = any (r.waiting)))
  from public.event_notice_readers r where r.notice_id = current_setting('nt.notice')::uuid and r.profile_id = pg_temp.id(_who);
$$;
create function pg_temp.mark(_who text, _push text, _email text) returns integer language sql as $$
  select public.event_notice_mark(pg_temp.id('org_a'), current_setting('nt.notice')::uuid,
    array(select pg_temp.id(w) from unnest(string_to_array(_who, ' ')) w), _push, _email);
$$;
create function pg_temp.sent(_missed boolean default false) returns void language sql as $$
  select public.event_notice_finish(pg_temp.id('org_a'), current_setting('nt.notice')::uuid, _missed);
$$;
-- The notes a person reads on a page, newest first.
create function pg_temp.reads(_who text, _event text, _day date default null, _whole boolean default false) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format('select string_agg(note || '' ('' || coalesce(first_name, ''a host'') || '')'', '', '') from public.event_notes(%L, %L, %L)',
    pg_temp.id(_event), _day, _whole)), '');
$$;
create function pg_temp.notices() returns bigint language sql volatile as $$
  select count(*) from public.event_notices n join public.event_notice_readers r on r.notice_id = n.id;
$$;
create function pg_temp.family_answers(_event text, _day date) returns void language sql as $$
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id(_event), pg_temp.id('sam'), 'yes', _day);
$$;

-- ── Who is told of a change ─────────────────────────────────────────────────
select pg_temp.event('picnic', null, null, 4);
select pg_temp.answer(w.who, w.said, 'picnic', 0) from (values
  ('henry', 'yes'), ('chloe', 'no'), ('dana', 'no'), ('lee', 'yes'), ('cohost', 'yes'), ('sid', 'maybe'), ('sol', 'yes'), ('n1', 'yes'), ('n2', 'yes'), ('n3', 'no')) w (who, said);
select pg_temp.family_answers('picnic', pg_temp.day(0));
delete from public.group_members where profile_id = pg_temp.id('n2') and group_id = pg_temp.id('grp');
update public.profiles set role = 'pending' where id = pg_temp.id('sol');
select is((select string_agg(p.first_name, ' ' order by r.waiting_order) from public.rsvps r join public.profiles p on p.id = r.user_id
  where r.event_id = pg_temp.id('picnic') and r.waiting_order is not null), 'n1 n2 sam', 'four are Going and three wait');

select is(pg_temp.checks('lee', 'change', 'picnic', null, pg_temp.to_time(0, '11:00')), 'ask', 'a new time asks');
select is((select start_time from public.events where id = pg_temp.id('picnic')), pg_temp.at(0), 'and the question saves nothing');
select is((select count(*) from public.event_notices), 0::bigint, 'and leaves nothing');
select is(pg_temp.does('lee', 'change', 'picnic', null, pg_temp.to_time(0, '11:00', '12:00', '{"location": " Park "}'), E'  Bring\nwater \n'), 'ask', 'a host changes the time and the place');
select is((select start_time from public.events where id = pg_temp.id('picnic')), pg_temp.at(0, '11:00'), 'the change is saved');
select is(pg_temp.told(), 'cohost, dana for sam only, henry, n1, ramon for sam only, sid',
  'Going, Maybe and waiting are told, a child without an account through both parents; not the host who acts, who can''t go, who left or is pending');
select is(pg_temp.says('henry'), '0 11:00-12:00 Park < 0 10:00-11:00 Hall', 'one message with the new and the old');
select is(pg_temp.opens('henry'), 'picnic asks', 'it opens the event');
select is(pg_temp.opens('n1') || ' / ' || pg_temp.opens('dana'), 'picnic asks waiting: n1 / picnic asks waiting: sam', 'and knows who is still waiting');
select is((select note from public.event_notices where id = current_setting('nt.notice')::uuid), E'Bring\nwater', 'the note keeps its lines');
select is((select sent_at from public.event_notices where id = current_setting('nt.notice')::uuid), null, 'and nothing is sent yet');
update public.profiles set role = 'member' where id = pg_temp.id('sol');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('n2'));

-- A reader who is Going, with a child without an account.
select pg_temp.answer('dana', 'yes', 'picnic', 0);
select is(pg_temp.does('cohost', 'change', 'picnic', null, '{"location": null}'), 'ask', 'a co-host takes the place off');
select is(pg_temp.told(), 'dana for sam, henry, lee, n1, n2, ramon for sam only, sid, sol', 'one message is for a reader and their child, and another host is told');
select is(pg_temp.says('dana'), '0 11:00-12:00 < 0 11:00-12:00 Park', 'with no place now');
select is(pg_temp.does('dana', 'change', 'picnic', null, '{"location": "Lake"}'), '42501', 'a member who is not a host is refused');
insert into public.event_hosts (org_id, event_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('picnic'), pg_temp.id('grp'), pg_temp.id('dana'));
select is(pg_temp.does('dana', 'change', 'picnic', null, '{"location": "Lake"}'), 'ask', 'as a co-host they may');
select is(pg_temp.told(), 'cohost, henry, lee, n1, n2, ramon for sam only, sid, sol', 'and get nothing, for themselves or their child, whose other parent does');

-- Switches, a block and a removal change nothing about who it is for.
insert into public.group_settings (org_id, group_id, event_reminders_enabled) values (pg_temp.id('org_a'), pg_temp.id('grp'), false)
  on conflict (group_id) do update set event_reminders_enabled = false;
update public.notification_choices set push_changes = false, email_changes = false where profile_id = pg_temp.id('sid');
select is(pg_temp.does('lee', 'change', 'picnic', null, pg_temp.to_time(0, '11:00', '13:00')), 'ask', 'only the end changes, in a group with reminders off');
select is(pg_temp.told(), 'cohost, dana for sam, henry, n1, n2, ramon for sam only, sid, sol', 'everyone is still listed');
select is(pg_temp.says('sid'), '0 11:00-13:00 Lake < 0 11:00-12:00 Lake', 'with both ends');
select is(public.event_notice_outbox(pg_temp.id('org_a'), current_setting('nt.notice')::uuid) #>> '{facts}', '{"moved": false, "place": "Lake", "title": "picnic", "was_place": "Lake"}', 'the send gets the event');
select is((select string_agg(concat_ws(' ', r ->> 'first_name', r ->> 'email' = r ->> 'first_name' || '@tell.example.test', r ->> 'push_on', r ->> 'email_on', r ->> 'is_own', r ->> 'is_waiting', r -> 'about'), ', ' order by r ->> 'first_name')
  from jsonb_array_elements(public.event_notice_outbox(pg_temp.id('org_a'), current_setting('nt.notice')::uuid) -> 'readers') r where r ->> 'first_name' in ('sid', 'dana', 'n1')),
  'dana t true true true true [{"name": "sam", "is_waiting": true}], n1 t true true true true [], sid t false false true false []', 'and each reader with their address and switches');
select is(public.event_notice_outbox(pg_temp.id('org_b'), current_setting('nt.notice')::uuid), null, 'nothing for another church');

-- ── When nobody is asked about ──────────────────────────────────────────────
select set_config('nt.count', pg_temp.notices()::text, true);
select is(pg_temp.checks('lee', 'change', 'picnic', null, '{"title": "Picnic!", "description": "New"}'), 'nobody', 'a new title or description asks nothing');
select is(pg_temp.checks('lee', 'change', 'picnic', null, pg_temp.to_time(0, '11:00', '13:00', '{"location": "Lake "}')), 'nobody', 'nor the same time and place');
select is(pg_temp.checks('lee', 'change', 'picnic', null, pg_temp.to_time(-11, '11:00')), 'nobody', 'nor a new start that has passed');
select pg_temp.event('alone', null);
select is(pg_temp.checks('lee', 'change', 'alone', null, '{"location": "Lake"}'), 'nobody', 'nor when nobody answered');
select pg_temp.answer('lee', 'yes', 'alone', 0), pg_temp.answer('sid', 'no', 'alone', 0);
select is(pg_temp.checks('lee', 'change', 'alone', null, '{"location": "Lake"}') || ' ' || pg_temp.checks('lee', 'cancel', 'alone') || ' ' || pg_temp.checks('lee', 'delete', 'alone'),
  'nobody nobody nobody', 'nor when only the host is Going');
select is(pg_temp.does('lee', 'change', 'alone', null, '{"location": "Lake"}', 'Words'), 'nobody', 'a save that asked anyway');
select is((select concat_ws(' ', location) from public.events where id = pg_temp.id('alone')), 'Lake', 'is saved');
select is((select concat_ws(' ', note is null, sent_at is not null, missed) from public.event_notices where id = current_setting('nt.notice')::uuid), 't t f', 'and keeps no note');
select is(pg_temp.notices()::text, current_setting('nt.count'), 'and tells nobody');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('alone'), pg_temp.id('kit'), 'yes', pg_temp.day(0));
update public.profiles set family_id = null where id = pg_temp.id('kit');
select is(pg_temp.checks('lee', 'cancel', 'alone'), 'ask', 'someone nobody can be told for still asks, so the answer says nothing of a household');
update public.profiles set family_id = pg_temp.id('house') where id = pg_temp.id('kit');

-- Who is pending or left the group is nobody to tell, for themselves or for a child.
select pg_temp.event('gone_quiet', null);
select pg_temp.answer('sol', 'yes', 'gone_quiet', 0);
update public.profiles set role = 'pending' where id = pg_temp.id('sol');
select is(pg_temp.checks('lee', 'change', 'gone_quiet', null, '{"location": "Lake"}'), 'nobody', 'nor when only someone pending answered');
update public.profiles set role = 'member' where id = pg_temp.id('sol');
delete from public.group_members where profile_id = pg_temp.id('sol') and group_id = pg_temp.id('grp');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp_2'), pg_temp.id('sol'));
select is((select count(*) from public.rsvps where event_id = pg_temp.id('gone_quiet') and status = 'yes'), 1::bigint, 'the answer is still there');
select is(pg_temp.checks('lee', 'change', 'gone_quiet', null, '{"location": "Lake"}'), 'nobody', 'nor when only someone who left for another group did');
delete from public.group_members where profile_id = pg_temp.id('sol');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sol'));
select pg_temp.answer('sid', 'yes', 'gone_quiet', 0), pg_temp.family_answers('gone_quiet', pg_temp.day(0));
update public.profiles set role = 'pending' where id = pg_temp.id('ramon');
delete from public.group_members where profile_id = pg_temp.id('dana') and group_id = pg_temp.id('grp');
select is(pg_temp.does('lee', 'change', 'gone_quiet', null, '{"location": "Hill"}'), 'ask', 'a child is Going whose parents are pending or gone');
select is(pg_temp.told(), 'sid, sol', 'and neither parent is told');
update public.profiles set role = 'member' where id = pg_temp.id('ramon');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('dana'));

-- ── Once, or not at all ─────────────────────────────────────────────────────
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "Hill"}', 'One', '00000000-0000-4000-8000-00000000000a'), 'ask', 'a save');
select set_config('nt.count', pg_temp.notices()::text, true), set_config('nt.first', current_setting('nt.notice'), true);
update public.events set location = 'Changed since' where id = pg_temp.id('picnic');
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "Hill"}', 'One', '00000000-0000-4000-8000-00000000000a'), 'again', 'and the same request again');
select is(current_setting('nt.notice'), current_setting('nt.first'), 'is answered with the first');
select is(pg_temp.notices() || ' ' || (select location from public.events where id = pg_temp.id('picnic')), current_setting('nt.count') || ' Changed since', 'saves and tells nothing twice');
select is(pg_temp.read_as('lee', $q$select concat_ws(' ', is_sent, missed) from public.event_notice_result('00000000-0000-4000-8000-00000000000a')$q$), 'f f', 'a repeat can wait for the first');
select pg_temp.sent(true);
select is(pg_temp.read_as('lee', $q$select concat_ws(' ', is_sent, missed) from public.event_notice_result('00000000-0000-4000-8000-00000000000a')$q$), 't t', 'and gets its result');
select is(pg_temp.read_as('cohost', $q$select concat_ws(' ', is_sent, missed) from public.event_notice_result('00000000-0000-4000-8000-00000000000a')$q$), null, 'which is that host''s alone');
select is(public.event_notice_outbox(pg_temp.id('org_a'), current_setting('nt.notice')::uuid), null, 'there is nothing left to send');

select set_config('nt.count', (select count(*) from public.event_notices)::text, true);
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"title": null, "location": "Fail"}'), '23502', 'a save that fails');
select is(pg_temp.does('lee', 'change', 'picnic', null, c), '22023', 'and one that names what no form saves: ' || c::text)
  from unnest(array['{"group_id": "00000000-0000-4000-8000-00000000000a", "location": "x"}', '{"org_id": "00000000-0000-4000-8000-00000000000a"}',
    '{"created_by": null, "location": "x"}', '{"event_cancelled_at": null}', '{"series_slot": 1}', '{}', '[]', 'null']::jsonb[]) c;
select is(pg_temp.does('lee', a, 'picnic', null, '{"location": "x"}'), '22023', 'or an action there is none of') from unnest(array['add', null]) a;
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "x"}', repeat('n', 501)), '22023', 'or a note that is too long');
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "x"}', 'Note', null), '22023', 'or no request');
select is((select count(*) from public.event_notices)::text || (select location from public.events where id = pg_temp.id('picnic')), current_setting('nt.count') || 'Changed since', 'tell nobody and save nothing');

-- The steps alone.
select matches(pg_temp.read_as('lee', format('select public.event_notice_open(''cancel'', %L, null, ''x'', gen_random_uuid())::text', pg_temp.id('picnic'))), 'notice_id', 'opening a notice alone');
select set_config('nt.notice', (select id::text from public.event_notices where note = 'x'), true);
update public.event_notices set opened_xid = 1 where note = 'x';
select is(pg_temp.read_as('lee', format('select public.event_notice_close(%L)', current_setting('nt.notice'))), '42501', 'cannot be finished by a later call');
select is(pg_temp.reads('henry', 'picnic'), '', 'and shows nobody its note');
delete from public.event_notices where note = 'x';

-- ── Who reads the note ──────────────────────────────────────────────────────
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "Park"}', repeat('w', 500)), 'ask', 'a note of 500 characters');
select is(pg_temp.reads('henry', 'picnic'), '', 'is not shown before it reaches them');
select is(public.event_notice_mark(pg_temp.id('org_b'), current_setting('nt.notice')::uuid, array[pg_temp.id('henry')], 'reached', 'sent'), 0, 'another church records nothing of it');
select public.event_notice_finish(pg_temp.id('org_b'), current_setting('nt.notice')::uuid, true);
select is((select concat_ws(' ', n.sent_at is null, n.missed, n.facts <> '{}', (select concat_ws(' ', r.push, r.email, r.facts <> '{}') from public.event_notice_readers r where r.notice_id = n.id and r.profile_id = pg_temp.id('henry')))
  from public.event_notices n where n.id = current_setting('nt.notice')::uuid), 't f t none none t', 'nor closes it');
select is(pg_temp.mark('henry', 'reached', null) + pg_temp.mark('sol', 'unsure', null) + pg_temp.mark('n1', 'refused', 'sent') + pg_temp.mark('ramon', null, 'queued')
  + pg_temp.mark('cohost', 'refused', 'failed') + pg_temp.mark('n2', 'refused', null), 6, 'it goes out');
select pg_temp.sent();
select is(pg_temp.reads('henry', 'picnic'), repeat('w', 500) || ' (lee)', 'whom a push reached reads it all, with who wrote it');
select is(pg_temp.reads('sol', 'picnic') <> '', true, 'and whom it may have reached');
select is(pg_temp.reads('n1', 'picnic') <> '', true, 'and whom an email was sent');
select is(pg_temp.reads('ramon', 'picnic') <> '', true, 'and whose email waits, about their child');
select is(pg_temp.reads(w, 'picnic', null, true), '', 'not ' || w) from unnest(array['cohost', 'n2', 'sid', 'chloe', 'n3', 'lee', 'pat', 'maker', 'otto', 'owner_b']) w;
select is((select count(*) from public.event_notice_readers where notice_id = current_setting('nt.notice')::uuid and (facts <> '{}' or about <> '{}' or waiting <> '{}')), 0::bigint, 'what the messages said is cleared');
select is(pg_temp.read_as(w, format('select count(*) from public.%I', t)), '42501', w || ' reads no row of ' || t)
  from unnest(array['henry', 'lee']) w, unnest(array['event_notices', 'event_notice_dates', 'event_notice_readers']) t;

update public.profiles set role = 'pending' where id = pg_temp.id('sol');
select is(pg_temp.reads('sol', 'picnic'), '', 'not while pending');
update public.profiles set role = 'member' where id = pg_temp.id('sol');
delete from public.group_members where profile_id = pg_temp.id('n1') and group_id = pg_temp.id('grp');
select is(pg_temp.reads('n1', 'picnic'), '', 'nor after leaving the group');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('n1'));

update public.event_notices set created_at = now() - interval '1 hour';
select is(pg_temp.does('cohost', 'change', 'picnic', null, pg_temp.to_time(2, '09:00'), 'Moved'), 'ask', 'the event moves two days, with a second note');
select is(pg_temp.says('henry'), '2 09:00-10:00 Park < 0 11:00-13:00 Park', 'the message has both days');
select is(public.event_notice_outbox(pg_temp.id('org_a'), current_setting('nt.notice')::uuid) #>> '{facts,moved}', 'true', 'and says it is another day');
select pg_temp.mark('henry', 'reached', null), pg_temp.sent();
select is(pg_temp.reads('henry', 'picnic'), 'Moved (cohost), ' || repeat('w', 500) || ' (lee)', 'both notes are on the new day, newest first');
select is(pg_temp.reads('sol', 'picnic'), repeat('w', 500) || ' (lee)', 'whoever was told of one sees one');
select is(pg_temp.read_as('lee', 'select string_agg(event_title || '' '' || action || '' '' || length(note), '', '' order by length(note)) from public.my_event_notes()'), 'picnic change 3, picnic change 11, picnic change 500', 'the host downloads their own');
select is(pg_temp.read_as('henry', 'select count(*) from public.my_event_notes()'), '0', 'and nobody else''s');

-- ── Cancel, restore and delete an event ─────────────────────────────────────
-- Everything here is one moment, so what came first is set by hand.
update public.event_notices set created_at = created_at - interval '1 hour';
select is(pg_temp.checks('cohost', 'cancel', 'picnic'), 'ask', 'a cancel asks');
select is(pg_temp.does('cohost', 'cancel', 'picnic', null, null, 'Rain'), 'ask', 'a co-host cancels');
select is(pg_temp.told(), 'dana for sam, henry, lee, n1, n2, ramon for sam only, sid, sol', 'the same people are told');
select is(pg_temp.says('henry') || ' ' || pg_temp.opens('henry'), '2 09:00-10:00 Park picnic', 'with its day, time and place');
select pg_temp.mark('henry', 'reached', null), pg_temp.sent();
select is(pg_temp.reads('henry', 'picnic') like 'Rain (cohost), %', true, 'the note is on the cancelled event');
update public.event_notices set sent_at = now() + interval '1 day' where note = 'Rain';
select is(pg_temp.read_as('henry', format('select count(*) from public.event_notes(%L) where told_at = now() + interval ''1 day''', pg_temp.id('picnic'))), '1', 'dated by when it was sent');
select is(pg_temp.checks('lee', 'cancel', 'picnic') || ' ' || pg_temp.checks('lee', 'delete', 'picnic'), 'nobody none', 'a cancelled event has nobody left to tell of a delete');
select is(pg_temp.does('lee', 'change', 'picnic', null, '{"location": "x"}'), 'EC002', 'and takes no change');
select is(pg_temp.wrote('henry', format('select public.event_remove_from_calendar(%L)', pg_temp.id('picnic'))), '1', 'Henry takes it off his calendar');
select is(pg_temp.does('lee', 'restore', 'picnic', null, null, 'Sun'), 'ask', 'a host restores it');
select is(pg_temp.told(), 'cohost, dana for sam, henry, n1, n2, ramon for sam only, sid, sol', 'and the same people are told, Henry too');
select is(pg_temp.says('henry') || ' ' || pg_temp.opens('henry'), '2 09:00-10:00 Park picnic asks', 'as it is now');
select is(pg_temp.checks('lee', 'restore', 'picnic'), 'nobody', 'nothing is left to restore');
select is(pg_temp.does('cohost', 'delete', 'picnic'), '42501', 'a co-host does not delete');
select is(pg_temp.checks('cohost', 'delete', 'picnic'), '42501', 'nor asks about it');
select is(pg_temp.does('maker', 'delete', 'picnic', null, null, 'Sorry'), 'ask', 'who made it does');
select is(pg_temp.told(), 'cohost, dana for sam, henry, lee, n1, n2, ramon for sam only, sid, sol', 'and its people are told, though their answers are gone');
select is(pg_temp.says('henry') || ' ' || pg_temp.opens('henry'), '2 09:00-10:00 Park -', 'with nothing to open');
select is((select count(*) from public.event_notices n where n.event_id = pg_temp.id('picnic')) || ' ' || (public.event_notice_outbox(pg_temp.id('org_a'), current_setting('nt.notice')::uuid) ->> 'note'), '0 Sorry', 'the notes of before go with it');
select pg_temp.sent();
select is((select concat_ws(' ', note is null, sent_at is not null, facts) from public.event_notices where id = current_setting('nt.notice')::uuid) || (select count(*) from public.event_notice_readers where notice_id = current_setting('nt.notice')::uuid),
  't t {}0', 'and nothing of the delete is kept once it is sent');

-- An event that has started.
select pg_temp.event('started', null, null, null, -11);
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('started'), pg_temp.id('sid'), 'yes', pg_temp.day(-11));
select is(pg_temp.checks('lee', 'delete', 'started') || ' ' || pg_temp.checks('lee', 'change', 'started', null, '{"location": "x"}') || ' ' || pg_temp.checks('lee', 'cancel', 'started'), 'none nobody EC003', 'has nobody to tell');

-- ── One date of a repeating event ───────────────────────────────────────────
select pg_temp.event('class');
select pg_temp.answer(w.who, 'yes', 'class', w.n) from (values ('sid', 0), ('sid', 1), ('henry', 1), ('n1', 1), ('sol', 2), ('henry', 3)) w (who, n);
select pg_temp.every('pat', 'yes', 'class');
select pg_temp.family_answers('class', pg_temp.day(2));
select is(pg_temp.does('lee', 'change', 'class', pg_temp.day(1), pg_temp.to_time(1, '18:00', '19:30', '{"location": "Barn", "title": "Late class"}'), 'Later'), 'ask', 'one date gets another time and place');
select is(pg_temp.told(), 'henry, n1, pat, sid', 'only its people are told, with who answered for every date');
select is(pg_temp.says('sid') || ' / ' || pg_temp.opens('sid'), '1 18:00-19:30 Barn < 1 10:00-11:00 Hall / Late class asks', 'and it opens that date');
select is((select concat_ws(' ', scope, occurrence_date - pg_temp.day(0), facts ->> 'title') from public.event_notices where id = current_setting('nt.notice')::uuid), 'date 1 Late class', 'by its own name');
select is((select concat_ws(' ', d.location, d.created_by = pg_temp.id('lee'), d.series_occurrence_date = pg_temp.at(1), d.is_rsvp_enabled) from public.events d where d.series_id = pg_temp.id('class')), 'Barn t t t', 'the date is saved as the form saves it');
select pg_temp.mark('sid henry', 'reached', null), pg_temp.sent();
select is(pg_temp.reads('sid', 'class', pg_temp.day(1)) || '|' || pg_temp.reads('sid', 'class', pg_temp.day(0)) || '|' || pg_temp.reads('sid', 'class', null, true), 'Later (lee)||', 'the note is on that date only');

select set_config('nt.late', (select id::text from public.events where series_id = pg_temp.id('class')), true);
update public.event_notices set created_at = now() - interval '1 hour';
select is(pg_temp.does('lee', 'change', 'late', null, pg_temp.to_time(1, '19:00'), 'Later still'), 'ask', 'the same date again, by its own row');
select is(pg_temp.told() || ' ' || pg_temp.says('n1'), 'henry, n1, pat, sid 1 19:00-20:00 Barn < 1 18:00-19:30 Barn', 'tells the same people');
select pg_temp.mark('sid', 'reached', null), pg_temp.sent();
select is(pg_temp.reads('sid', 'class', pg_temp.day(1)), 'Later still (lee), Later (lee)', 'and both notes are there');

select is(pg_temp.does('cohost', 'cancel', 'class', pg_temp.day(2), null, 'Snow'), 'ask', 'a co-host cancels one date');
select is(pg_temp.told() || ' ' || pg_temp.says('sol') || ' / ' || pg_temp.opens('sol'), 'dana for sam only, pat, ramon for sam only, sol 2 10:00-11:00 Hall / class 2', 'its people are told');
select pg_temp.mark('sol', null, 'sent'), pg_temp.sent();
select is(pg_temp.does('lee', 'restore', 'class', pg_temp.day(2), null, 'No snow'), 'ask', 'and it is restored');
select is(pg_temp.told() || ' ' || pg_temp.opens('sol'), 'dana for sam only, pat, ramon for sam only, sol class 2 asks', 'and they are told again');
select pg_temp.mark('sol', null, 'sent'), pg_temp.sent();
update public.event_notices set created_at = now() - interval '30 minutes' where note = 'Snow';
select is(pg_temp.reads('sol', 'class', pg_temp.day(2)), 'No snow (lee), Snow (cohost)', 'who was told of both reads both');

select is(pg_temp.checks('lee', 'delete', 'class', pg_temp.day(2)), 'ask', 'a delete of one date asks');
select is(pg_temp.checks('cohost', 'delete', 'class', pg_temp.day(2)), '42501', 'but not a co-host');
select is(pg_temp.does('pat', 'delete', 'class', pg_temp.day(2), null, 'Gone'), 'ask', 'one with Manage calendar deletes it');
select is(pg_temp.told() || ' ' || pg_temp.says('sol'), 'dana for sam only, ramon for sam only, sol 2 10:00-11:00 Hall', 'and its people are told');
select is((select count(*) from public.event_notices where event_id = pg_temp.id('class') and occurrence_date = pg_temp.day(2)), 0::bigint, 'its notes went with it');
select is((select concat_ws(' ', is_cancelled, date_cancelled_at is null) from public.events where series_id = pg_temp.id('class') and series_occurrence_date = pg_temp.at(2)), 't t', 'and it is deleted as the form deletes it');
select is(pg_temp.checks('lee', a, 'class', pg_temp.day(n)), '22023', 'nothing to ' || a || ' on a day it is not on') from (values ('delete', 2), ('change', 30), ('cancel', -1)) w (a, n);
select is(pg_temp.does('lee', 'delete', 'late', null, null, 'Gone'), 'ask', 'the edited date is deleted by its own row');
select is(pg_temp.told() || ' ' || (select is_cancelled from public.events where id = pg_temp.id('late')), 'henry, n1, pat, sid true', 'and its people are told');
select is((select count(*) from public.event_notices where event_id = pg_temp.id('class') and occurrence_date = pg_temp.day(1)), 0::bigint, 'its notes are gone too');

-- A cancelled date keeps its answers as they were until it is on again.
select pg_temp.event('back');
select pg_temp.every('henry', 'yes', 'back'), pg_temp.answer('sid', 'maybe', 'back', 3);
select is(pg_temp.does('lee', 'cancel', 'back', pg_temp.day(3)) || ' ' || pg_temp.told(), 'ask henry, sid', 'one date is cancelled');
select pg_temp.every('henry', 'no', 'back'), pg_temp.every('n1', 'yes', 'back');
select is(pg_temp.does('lee', 'restore', 'back', pg_temp.day(3)) || ' ' || pg_temp.told(), 'ask n1, sid', 'its restore tells who is Going to every date by now, not who can''t go since');
select is(pg_temp.says('n1') || ' / ' || pg_temp.opens('n1'), '3 10:00-11:00 Hall / back 3 asks', 'with its day, time and place');
select is(pg_temp.checks('lee', 'restore', 'back', pg_temp.day(3)) || ' ' || pg_temp.checks('lee', 'restore', 'back', pg_temp.day(4)), 'nobody nobody', 'a date that is on has nothing to restore');
select pg_temp.event('later');
select is(pg_temp.does('lee', 'cancel', 'later', pg_temp.day(3)), 'nobody', 'nobody answered this one when its date was cancelled');
select pg_temp.every('n1', 'yes', 'later');
select is(pg_temp.checks('lee', 'restore', 'later', pg_temp.day(3)), 'ask', 'a restore asks about who answered every date since');
select is(pg_temp.does('lee', 'restore', 'later', pg_temp.day(3)) || ' ' || pg_temp.told(), 'ask n1', 'and tells them');

-- One date saved without telling anyone.
create function pg_temp.quietly(_who text, _event text, _day date, _change jsonb) returns text language sql as $$
  select pg_temp.read_as(_who, format('select asks from public.event_act(%s, _note => ''Words'', _request_id => gen_random_uuid(), _tells => false)',
    pg_temp.args('change', _event, _day, _change)));
$$;
create function pg_temp.date_rows(_event text, _n int) returns text language sql volatile as $$
  select string_agg(concat_ws(' ', d.title, d.location, to_char(d.start_time at time zone 'America/New_York', 'HH24:MI') || '-' || to_char(d.end_time at time zone 'America/New_York', 'HH24:MI'), d.is_rsvp_enabled), ', ')
  from public.events d where d.series_id = pg_temp.id(_event) and d.series_occurrence_date = pg_temp.at(_n);
$$;
select pg_temp.answer('sid', 'yes', 'later', 5);
select set_config('nt.count', pg_temp.notices()::text, true);
update public.events set location = 'Park' where id = pg_temp.id('later');
select is(pg_temp.quietly('cohost', 'later', pg_temp.day(5), '{"title": "Outside"}'), 'nobody', 'a co-host saves one date and tells nobody');
select is(pg_temp.date_rows('later', 5), 'Outside Park 10:00-11:00 t', 'what they left alone is as the event has it now');
select is(pg_temp.quietly('lee', 'later', pg_temp.day(5), pg_temp.to_time(5, '18:00')), 'nobody', 'the same date again');
select is(pg_temp.date_rows('later', 5), 'Outside Park 18:00-19:00 t', 'is changed and not added twice');
select is(pg_temp.notices() || ' ' || (select count(*) from public.event_notices where event_id = pg_temp.id('later') and (note is not null or sent_at is null) and occurrence_date = pg_temp.day(5)), current_setting('nt.count') || ' 0', 'and nothing is kept to send or to read');
select is(pg_temp.quietly('sid', 'later', pg_temp.day(6), '{"title": "x"}'), '42501', 'a member who is not a host may not');

-- ── Every date ──────────────────────────────────────────────────────────────
-- Day 3 is edited and day 5 cancelled on its own.
create function pg_temp.series(_event text) returns void language plpgsql as $$
begin
  perform pg_temp.event(_event);
  perform pg_temp.answer(w.who, 'yes', _event, w.n) from (values ('sid', 2), ('sid', 4), ('sol', 3), ('henry', 3), ('henry', 6), ('n1', 5), ('n3', 9)) w (who, n);
  perform pg_temp.family_answers(_event, pg_temp.day(4));
  perform pg_temp.edits(_event, 3, 'Special'), pg_temp.wrote('lee', format('select public.event_cancel(%L, %L)', pg_temp.id(_event), pg_temp.day(5)));
end $$;
select pg_temp.series('daily'), pg_temp.series('gone'), pg_temp.series('off');
select is(pg_temp.does('lee', 'change', 'daily', null, pg_temp.to_time(0, '18:00'), 'Evenings'), 'ask', 'every date gets another time');
select is(pg_temp.told(), 'dana for sam only, henry, n3, ramon for sam only, sid', 'each person once; not who only answered the edited or the cancelled date');
select is(pg_temp.says('sid') || ' / ' || pg_temp.opens('sid'), '2 18:00-19:00 Hall < 2 10:00-11:00 Hall / daily 2 asks', 'with their own next date');
select is(pg_temp.says('henry') || ' / ' || pg_temp.says('dana'), '6 18:00-19:00 Hall < 6 10:00-11:00 Hall / 4 18:00-19:00 Hall < 4 10:00-11:00 Hall', 'which is one that changed, or their child''s');
select pg_temp.mark('sid henry', 'reached', null), pg_temp.sent();
select is((select string_agg(n || ':' || pg_temp.reads('sid', 'daily', pg_temp.day(n)), ' ' order by n) from generate_series(2, 6) n) || ' ' || pg_temp.reads('sid', 'daily', null, true),
  '2:Evenings (lee) 3: 4:Evenings (lee) 5: 6:Evenings (lee) Evenings (lee)', 'the note is on each date it touched and on the event''s page');

select is(pg_temp.does('lee', 'change', 'daily', null, pg_temp.to_time(1, '18:00'), 'A day on'), 'ask', 'every date moves a day');
select is(pg_temp.told(), 'dana for sam only, henry, n3, ramon for sam only, sid', 'the people of the dates that moved are told, not of the one that stayed');
select is(pg_temp.says('sid') || ' / ' || pg_temp.opens('sid'), '3 18:00-19:00 Hall < 2 18:00-19:00 Hall / daily 3 asks', 'the link opens the moved date, beside the edited one');
select pg_temp.mark('sid henry', 'reached', null), pg_temp.sent();
update public.event_notices set created_at = now() - interval '1 hour' where note = 'Evenings';
select is(pg_temp.reads('sid', 'daily', pg_temp.day(3)) || '|' || pg_temp.reads('sid', 'daily', pg_temp.stayed('daily', 3)), 'A day on (lee), Evenings (lee)|', 'the notes are on the moved date and not on the edited one');
select pg_temp.answer('sol', 'yes', 'daily', 4), pg_temp.answer('n1', 'maybe', 'daily', 1);
select is(pg_temp.does('lee', 'change', 'daily', null, pg_temp.to_time(0, '18:00', '19:00', '{"location": "Barn"}')), 'ask', 'and back, to another place');
select is(pg_temp.told(), 'dana for sam only, henry, n1, n3, ramon for sam only, sid, sol', 'who answered the added date is told');
select is(pg_temp.says('sol') || ' / ' || pg_temp.opens('sol'), 'Barn < 4 18:00-19:00 Hall / daily', 'with no date to come');
select is(pg_temp.says('n1'), '0 18:00-19:00 Barn < 1 18:00-19:00 Hall', 'and who answered the moved first date, with theirs');

-- Past the last date.
select pg_temp.event('ends', 'daily', null, 1);
update public.events set recurrence_end_mode = 'until', recurrence_until = pg_temp.at(4) where id = pg_temp.id('ends');
select pg_temp.answer('sol', 'yes', 'ends', 4), pg_temp.answer('sid', 'yes', 'ends', 3), pg_temp.answer('sid', 'yes', 'ends', 4);
select is(pg_temp.does('lee', 'change', 'ends', null, pg_temp.to_time(1, '10:00')), 'ask', 'every date moves a day past the end');
select is(pg_temp.told() || ' / ' || pg_temp.says('sol') || ' / ' || pg_temp.says('sid'), 'sid, sol / Hall < 4 10:00-11:00 Hall / 4 10:00-11:00 Hall < 3 10:00-11:00 Hall', 'who was only on the last date has none to come');
select is(pg_temp.checks('lee', 'change', 'ends', null, '{"location": "x"}'), 'ask', 'the next change is for the others');
select is(pg_temp.does('lee', 'change', 'ends', null, '{"location": "x"}'), 'ask', 'and tells');
select is(pg_temp.told(), 'sid', 'only them');
-- A date that has started counts for nobody, whichever way it goes.
select pg_temp.event('running', 'weekly', null, null, -14);
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values
  (pg_temp.id('org_a'), pg_temp.id('running'), pg_temp.id('sol'), 'yes', pg_temp.day(-14)), (pg_temp.id('org_a'), pg_temp.id('running'), pg_temp.id('sid'), 'yes', pg_temp.day(7));
select is(pg_temp.does('lee', 'change', 'running', null, pg_temp.to_time(-13, '10:00')), 'ask', 'a series that has begun moves a day');
select is(pg_temp.told(), 'sid', 'an answer on a date that has been brings no message');
select is((select from_slot from public.event_notices where id = current_setting('nt.notice')::uuid), 1, 'and the note is not on it');

select is(pg_temp.does('lee', 'cancel', 'off', null, null, 'Off'), 'ask', 'a series is cancelled');
select is(pg_temp.told(), 'dana for sam only, henry, n3, ramon for sam only, sid, sol', 'each person of a date still on is told once, of an edited date too');
select is(pg_temp.says('sol') || ' / ' || pg_temp.says('henry'), '3 12:00-13:00 Barn / 3 12:00-13:00 Barn', 'with their next date as it was');
select pg_temp.mark('sol', 'reached', null), pg_temp.sent();
select is((select string_agg(n || ':' || pg_temp.reads('sol', 'off', pg_temp.day(n)), ' ' order by n) from generate_series(2, 5) n), '2:Off (lee) 3:Off (lee) 4:Off (lee) 5:', 'the note is on the dates that were on');
select is(pg_temp.checks('lee', 'delete', 'off'), 'none', 'a delete of it has nobody to tell');
select is(pg_temp.does('lee', 'restore', 'off', null, null, 'On'), 'ask', 'and it is restored');
select is(pg_temp.told() || ' ' || pg_temp.opens('sol'), 'dana for sam only, henry, n3, ramon for sam only, sid, sol Special asks', 'the people of the dates that come back are told');
select is(pg_temp.does('lee', 'delete', 'gone'), 'ask', 'a series is deleted');
select is(pg_temp.told(), 'dana for sam only, henry, n3, ramon for sam only, sid, sol', 'and its people are told');
select pg_temp.event('quiet');
select pg_temp.wrote('lee', format('select public.event_cancel(%L, d::date)', pg_temp.id('quiet'))) from generate_series(1, 0) d;
select is(pg_temp.checks('lee', 'delete', 'quiet'), 'nobody', 'nobody answered this one');

-- A yearly pattern: the first date after now, by place.
select is((select string_agg(concat_ws(':', f, public.event_slot_after('2030-01-31 10:00', f, e, a::timestamp)), ' ')
  from (values ('daily', 1, '2030-02-02 09:00'), ('daily', 1, '2030-02-02 10:00'), ('weekly', 2, '2030-03-01 00:00'), ('monthly', 1, '2030-02-28 12:00'), ('yearly', 1, '2031-01-30 12:00'), ('weekly', 1, '2029-01-01 00:00')) w (f, e, a)),
  'daily:2 daily:3 weekly:3 monthly:2 yearly:1 weekly:0', 'the first date still to come, for each way to repeat');

-- ── Others ──────────────────────────────────────────────────────────────────
select is(pg_temp.does('owner_b', a, 'class', null, '{"location": "x"}'), '42501', 'another church''s admin may not ' || a) from unnest(array['change', 'cancel', 'restore', 'delete']) a;
select is(pg_temp.does('otto', 'cancel', 'class'), '42501', 'nor someone outside the group');
select is((select count(*) from public.event_notice_readers r join public.event_notices n on n.id = r.notice_id join public.profiles p on p.id = r.profile_id where p.org_id <> n.org_id), 0::bigint, 'and nobody of another church is ever told');

-- The writer's account goes; the note stays without a name.
select is(pg_temp.reads('sid', 'daily', pg_temp.day(2)) like '%(lee)%', true, 'a note by Lee');
update public.group_members set role = 'leader' where profile_id = pg_temp.id('chloe');
delete from public.group_members where profile_id = pg_temp.id('lee');
select is(pg_temp.read_as('lee', 'select count(*) from public.my_event_notes()'), '0', 'a host who left the group no longer has its notes in their download');
update public.profiles set role = 'admin' where id = pg_temp.id('chloe');
delete from auth.users where id = pg_temp.id('lee');
select is(pg_temp.reads('sid', 'daily', pg_temp.day(2)) not like '%(lee)%' and pg_temp.reads('sid', 'daily', pg_temp.day(2)) like '%(a host)%', true, 'stays when Lee''s account is gone, without the name');
delete from auth.users where id = pg_temp.id('sid');
select is((select count(*) from public.event_notice_readers where profile_id = pg_temp.id('sid')), 0::bigint, 'and that someone was told goes with their account');

-- What is kept only against a repeat.
select set_config('nt.kept', (select count(*) from public.event_notices where note is not null and event_id is not null)::text, true);
select is(public.event_notices_prune(pg_temp.id('org_b'), now() + interval '1 day', 100), 0, 'the nightly clean-up takes nothing for another church');
select ok(public.event_notices_prune(pg_temp.id('org_a'), now() + interval '1 day', 100) > 0, 'and the notices without a note');
select is((select count(*) || ' ' || count(*) filter (where note is null or event_id is null) from public.event_notices where org_id = pg_temp.id('org_a')), current_setting('nt.kept') || ' 0', 'a note on an event stays');
select is((select count(*) from public.event_notice_readers where facts <> '{}' or about <> '{}'), 0::bigint, 'and a send that was cut off leaves nothing of what it said');

select is((select string_agg(distinct has_function_privilege(r, f, 'execute')::text, ' ') from unnest(array['anon', 'authenticated']) r, unnest(array[
    'public.event_notice_outbox(uuid,uuid)', 'public.event_notice_mark(uuid,uuid,uuid[],text,text)', 'public.event_notice_finish(uuid,uuid,boolean)', 'public.event_notices_prune(uuid,timestamptz,integer)',
    'public.event_notice_pick(uuid,uuid,jsonb)', 'public.event_notice_state_dates(uuid,date,text)']) f), 'false', 'no client reads the outbox or records a send');
select is((select string_agg(distinct has_function_privilege('anon', f, 'execute')::text, ' ') from unnest(array[
    'public.event_act(text,uuid,date,jsonb,text,uuid,boolean)', 'public.event_tell_check(text,uuid,date,jsonb)', 'public.event_notes(uuid,date,boolean)', 'public.my_event_notes()', 'public.event_notice_result(uuid)',
    'public.event_notice_open(text,uuid,date,text,uuid)', 'public.event_notice_close(uuid,boolean)']) f), 'false', 'and nobody signed out does any of it');

select * from finish();
rollback;
