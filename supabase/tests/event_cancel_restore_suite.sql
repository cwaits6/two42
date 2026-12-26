-- Cancelling an event or one of its dates, and restoring it: who can, until
-- when, what is refused meanwhile, what comes back, what a person takes off
-- their own calendar, the hosts' list, and what an app version from before
-- this reads.
--
-- The people and day(n) are those of event_every_date_suite.sql: Lee leads the
-- group, Pat has Manage calendar, Maker made each event and Cohost co-hosts it,
-- Otto is in another group, and House is Henry, Chloe and their kids.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_cancel_restore_suite.sql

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
  org_a := public.provision_organization('Cancel Org A', 'lee@cancel.example.test');
  org_b := public.provision_organization('Cancel Org B', 'owner-b@cancel.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@cancel.example.test'), (owner_b, 'owner-b@cancel.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('ec.org_a', org_a::text, true);
  perform set_config('ec.org_b', org_b::text, true);
  perform set_config('ec.lee', lee::text, true);
  perform set_config('ec.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('ec.grp', grp::text, true);
  perform set_config('ec.grp_2', grp_2::text, true);

  foreach who in array array['henry', 'chloe', 'dana', 'ramon', 'sol', 'sid', 'pat', 'maker', 'cohost', 'otto',
                             'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@cancel.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@cancel.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('ec.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('ec.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  perform set_config('ec.house', house::text, true);
  perform set_config('ec.reyes', reyes::text, true);
  foreach who in array array['kit', 'kim', 'sam'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else house end, relationship = 'child' where id = person;
    perform set_config('ec.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('ec.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('ec.chloe')::uuid;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('ec.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('ec.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('ec.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ec.' || _who))::text, true);
  perform set_config('request.headers', current_setting('ec.headers', true), true);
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
create function pg_temp.ids(_names text[]) returns uuid[] language sql stable as $$
  select array_agg(pg_temp.id(n)) from unnest(_names) n;
$$;
create function pg_temp.day(_n int) returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date + 3 + 7 * _n;
$$;
create function pg_temp.at(_n int) returns timestamptz language sql stable as $$
  select (pg_temp.day(_n) + time '10:00') at time zone 'America/New_York';
$$;

-- A weekly event from day(_from), with _dates dates, or no end when null. It
-- asks for head counts with up to 5 others and childcare unless _asks is false.
create function pg_temp.event(_name text, _limit int default null, _dates int default 4, _asks boolean default true, _from int default 0)
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, end_time, recurrence_frequency, recurrence_end_mode, recurrence_count,
                             spot_limit, ask_head_counts, allow_others, others_limit, ask_childcare, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, pg_temp.at(_from), pg_temp.at(_from) + interval '1 hour', 'weekly',
            case when _dates is null then 'never' else 'count' end, _dates, _limit, _asks, _asks, 5, _asks, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('ec.' || _name, made::text, true);
end $$;

-- The every-date save. _counts is others adults, others kids, childcare. The
-- dates it refused, as "0:1": day(0) has 1 spot left.
create function pg_temp.every(_who text, _for text[], _status text, _event text, _counts int[] default null, _more text default '')
  returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select coalesce(string_agg(((occurrence_date - pg_temp.day(0)) / 7) || '':'' || spots_left, '' '' order by occurrence_date), '''')
     from public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L', pg_temp.id(_event), pg_temp.ids(_for))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L, _others_kids => %L, _childcare_kids => %L', _counts[1], _counts[2], _counts[3]), '')
    || _more || ')'), 'null');
$$;
create function pg_temp.said(_note text) returns text language sql as $$
  select format(', _saves_words => true, _note => %L', _note);
$$;

-- One date, through the household save and through the one every app version makes.
create function pg_temp.save(_who text, _for text[], _status text, _event text, _n int, _counts int[] default null)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L',
      pg_temp.id(_event), pg_temp.day(_n), pg_temp.ids(_for))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L, _others_kids => %L, _childcare_kids => %L', _counts[1], _counts[2], _counts[3]), '') || ')');
$$;
create function pg_temp.answer(_who text, _status text, _event text, _n int) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), pg_temp.day(_n), _status));
$$;

-- "chloe* henry | 1 kit* | 2 sid; no: sol": who has a spot, who waits with
-- their number, and who can't go; n1 to n9 left out; * is from every date.
create function pg_temp.state(_event text, _n int) returns text language sql stable as $$
  with rows as (
    select r.status, r.waiting_order, p.first_name || case when r.from_series then '*' else '' end as name, p.first_name
    from public.rsvps r join public.profiles p on p.id = r.user_id
    where r.event_id = pg_temp.id(_event) and r.occurrence_date = pg_temp.day(_n)
  )
  select concat_ws(' | ',
      coalesce((select string_agg(name, ' ' order by name) from rows where status = 'yes' and waiting_order is null and first_name !~ '^n\d'), ''),
      (select string_agg(w.place || ' ' || w.names, ' | ' order by w.place) from (
        select dense_rank() over (order by waiting_order) as place, string_agg(name, '+' order by name) as names
        from rows where waiting_order is not null group by waiting_order) w))
    || coalesce((select '; maybe: ' || string_agg(name, ' ' order by name) from rows where status = 'maybe' and first_name !~ '^n\d'), '')
    || coalesce((select '; no: ' || string_agg(name, ' ' order by name) from rows where status = 'no' and first_name !~ '^n\d'), '');
$$;
create function pg_temp.states(_event text, _from int default 0, _to int default 3) returns text language sql stable as $$
  select string_agg(pg_temp.state(_event, n), ' / ' order by n) from generate_series(_from, _to) n;
$$;
-- "1/0/1": the others adults, others kids and childcare saved for one date, or for every date.
create function pg_temp.sets(_event text, _n int) returns text language sql stable as $$
  select coalesce(string_agg(concat_ws('/', c.others_adults, c.others_kids, c.childcare_kids), ', ' order by c.id), '')
  from public.event_answer_counts c where c.event_id = pg_temp.id(_event) and c.occurrence_date = pg_temp.day(_n);
$$;
-- "henry: hello*": every note on one date.
create function pg_temp.notes(_event text, _n int) returns text language sql stable as $$
  select coalesce(string_agg(p.first_name || ': ' || n.note || case when n.from_series then '*' else '' end, ', ' order by p.first_name), '')
  from public.event_answer_notes n join public.profiles p on p.id = n.profile_id
  where n.event_id = pg_temp.id(_event) and n.occurrence_date = pg_temp.day(_n);
$$;
create function pg_temp.notices(_event text) returns text language sql stable as $$
  select coalesce(string_agg(m.first_name || '>' || t.first_name, ', ' order by m.first_name, t.first_name), '')
  from public.event_spot_notices n
  join public.profiles m on m.id = n.profile_id
  join public.profiles t on t.id = n.recipient_id
  where n.event_id = pg_temp.id(_event) and n.attempted_at is null;
$$;
-- One date edited on its own to take no replies, and asking again.
create function pg_temp.pauses(_event text, _n int) returns text language sql as $$
  select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, end_time, series_id, series_occurrence_date, is_rsvp_enabled)
    values (%L, %L, ''paused'', %L, %L, %L, %L, false)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(_n), pg_temp.at(_n) + interval '1 hour', pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.asks_again(_event text) returns text language sql as $$
  select pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = true where series_id = %L', pg_temp.id(_event)));
$$;
-- One transaction has one now(), so the order they first saved in is set here.
create function pg_temp.saved_in_order(_event text, _names text[]) returns void language sql as $$
  update public.event_series_answers a set created_at = now() - interval '1 hour' + n.place * interval '1 minute'
  from unnest(_names) with ordinality as n (name, place)
  where a.event_id = pg_temp.id(_event) and a.profile_id = pg_temp.id(n.name);
$$;


select set_config('ec.headers', '{"x-two42-cancelled-events": "1"}', true);

create function pg_temp.cancels(_who text, _event text, _n int default null) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_cancel(%L, %L)', pg_temp.id(_event), case when _n is not null then pg_temp.day(_n) end));
$$;
create function pg_temp.restores(_who text, _event text, _n int default null) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_restore(%L, %L)', pg_temp.id(_event), case when _n is not null then pg_temp.day(_n) end));
$$;
create function pg_temp.removes(_who text, _event text, _n int default null) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_remove_from_calendar(%L, %L)', pg_temp.id(_event), case when _n is not null then pg_temp.day(_n) end));
$$;
create function pg_temp.is_now(_event text, _n int) returns text language sql stable as $$
  select state from public.event_date_state(pg_temp.id(_event), pg_temp.day(_n));
$$;
create function pg_temp.are_now(_event text, _from int, _to int) returns text language sql stable as $$
  select string_agg(pg_temp.is_now(_event, n), ' ' order by n) from generate_series(_from, _to) n;
$$;
-- One date edited on its own, starting _late after its usual time.
create function pg_temp.edits(_event text, _n int, _title text, _late interval default '0', _who text default 'lee') returns text language sql as $$
  select pg_temp.wrote(_who, format('insert into public.events (org_id, group_id, title, location, start_time, end_time, series_id, series_occurrence_date)
    values (%L, %L, %L, ''Barn'', %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), _title, pg_temp.at(_n) + _late, pg_temp.at(_n) + _late + interval '1 hour', pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.deletes_date(_who text, _event text, _n int) returns text language sql as $$
  select pg_temp.wrote(_who, format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled)
    values (%L, %L, ''gone'', %L, %L, %L, true)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.at(_n), pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.sets_event(_who text, _event text, _set text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.events set %s where id = %L', _set, pg_temp.id(_event)));
$$;
create function pg_temp.sets_date(_who text, _event text, _n int, _set text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.events set %s where series_id = %L and series_occurrence_date = %L', _set, pg_temp.id(_event), pg_temp.at(_n)));
$$;
create function pg_temp.single(_name text, _starts timestamptz default null) returns void language plpgsql as $$
begin
  perform pg_temp.event(_name);
  update public.events set recurrence_frequency = null, recurrence_end_mode = null, recurrence_count = null,
    start_time = coalesce(_starts, start_time), end_time = coalesce(_starts, start_time) + interval '1 hour' where id = pg_temp.id(_name);
end $$;
create function pg_temp.list(_who text, _group uuid default null) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select string_agg(title || coalesce('' '' || (occurrence_date - pg_temp.day(0)) / 7, '''') || case when is_every_date then '' every'' else '''' end, '', '')
     from public.cancelled_events(%L)', _group)), '');
$$;
-- "event" when the event itself is removed, else the date.
create function pg_temp.removed(_who text, _event text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select string_agg(coalesce(((occurrence_date - pg_temp.day(0)) / 7)::text, ''event''), '' '' order by occurrence_date nulls first)
     from public.event_removals where event_id = %L', pg_temp.id(_event))), '');
$$;
-- Every answer table, for "nothing changed".
create function pg_temp.answers(_event text) returns text language sql stable as $$
  select md5(concat_ws('|',
    (select string_agg(r::text, ',' order by r::text) from public.rsvps r where r.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_answer_counts r where r.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_answer_notes r where r.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_short_answers r where r.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_choice_answers r where r.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_others_choices r join public.event_answer_counts c on c.id = r.counts_id where c.event_id = pg_temp.id(_event)),
    (select string_agg(r::text, ',' order by r::text) from public.event_answer_food_needs r where r.event_id = pg_temp.id(_event))));
$$;
create function pg_temp.messages_owed() returns bigint language sql stable as $$
  select (select count(*) from public.event_spot_notices) + (select count(*) from public.queued_emails)
    + (select count(*) from public.event_reminder_sends) + (select count(*) from public.event_reminder_passes);
$$;
select set_config('ec.owed', pg_temp.messages_owed()::text, true);

-- ── An event with one date ──────────────────────────────────────────────────
select pg_temp.single('picnic');
update public.events set ask_food_needs = true where id = pg_temp.id('picnic');
with q as (
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
  values (pg_temp.id('org_a'), pg_temp.id('picnic'), 'short_answer', 'Bringing?', 1), (pg_temp.id('org_a'), pg_temp.id('picnic'), 'choice', 'Side?', 2)
  returning id, kind)
select set_config('ec.q_' || kind, id::text, true) from q;
insert into public.event_question_choices (org_id, question_id, label, position) values (pg_temp.id('org_a'), pg_temp.id('q_choice'), 'Salad', 1);
select set_config('ec.salad', id::text, true) from public.event_question_choices where question_id = pg_temp.id('q_choice');
select is(pg_temp.wrote('henry', format(
  $q$select public.rsvp_answer_set(%L, %L, %L, 'yes', 'We bring chairs', %L, %L, 1::smallint, 1::smallint, 2::smallint, %L)$q$,
  pg_temp.id('picnic'), pg_temp.day(0), pg_temp.ids(array['henry', 'kit']),
  jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('q_short_answer'), 'answer', 'Chairs')),
  jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('henry'), 'food_needs', 'No nuts',
    'choices', jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('q_choice'), 'choice_id', pg_temp.id('salad'))))),
  jsonb_build_array(jsonb_build_object('choice_id', pg_temp.id('salad'), 'people', 2)))), '1', 'a household answers with everything there is to say');
select pg_temp.answer('sol', 'maybe', 'picnic', 0);
select set_config('ec.before', pg_temp.answers('picnic'), true);

select is(pg_temp.cancels('sol', 'picnic'), '42501', 'a member who is not a host cannot cancel');
select is(pg_temp.cancels('otto', 'picnic'), '42501', 'nor someone in another group');
select is(pg_temp.cancels('owner_b', 'picnic'), '42501', 'nor the owner of another church');
select is(pg_temp.is_now('picnic', 0), 'on', 'and it is still on');
select is(pg_temp.removes('sol', 'picnic'), '22023', 'an event that is on does not come off a calendar');
select is(pg_temp.cancels('cohost', 'picnic'), '1', 'a co-host cancels it');
select is(pg_temp.is_now('picnic', 0), 'event_cancelled', 'it is cancelled');
select is((select event_cancel_shown_until from public.events where id = pg_temp.id('picnic')), null, 'with no limit on how long it shows');
select is((select is_cancelled from public.events where id = pg_temp.id('picnic')), false, 'and never looks deleted');
select is(pg_temp.answers('picnic'), current_setting('ec.before'), 'every answer stays as it was');
select set_config('ec.first_cancel', (select event_cancelled_at::text from public.events where id = pg_temp.id('picnic')), true);
select is(pg_temp.cancels('lee', 'picnic'), '1', 'cancelling it again');
select is((select event_cancelled_at::text from public.events where id = pg_temp.id('picnic')), current_setting('ec.first_cancel'), 'changes nothing');

select is(pg_temp.answer('sol', 'yes', 'picnic', 0), 'EC001', 'an answer is refused');
select is(pg_temp.answer('sid', 'yes', 'picnic', 0), 'EC001', 'a new one too');
select is(pg_temp.answer('sol', null, 'picnic', 0), 'EC001', 'and clearing one');
select is(pg_temp.save('chloe', array['kit', 'chloe'], 'no', 'picnic', 0), 'EC001', 'and one for the household');
select is(pg_temp.save('lee', array['lee'], 'yes', 'picnic', 0), 'EC001', 'and a host''s');
select is(pg_temp.wrote('henry', format('select public.rsvp_answer_set(%L, %L, %L, ''yes'', ''New note'')', pg_temp.id('picnic'), pg_temp.day(0), pg_temp.ids(array['henry']))), 'EC001', 'and one with a note');
select is(pg_temp.wrote('sid', format('insert into public.rsvps (event_id, user_id, status, occurrence_date) values (%L, %L, ''yes'', %L)', pg_temp.id('picnic'), pg_temp.id('sid'), pg_temp.day(0))), 'EC001', 'a direct insert too');
select is(pg_temp.wrote('sol', format('update public.rsvps set status = ''no'' where event_id = %L', pg_temp.id('picnic'))), 'EC001', 'a direct update');
select is(pg_temp.wrote('sol', format('delete from public.rsvps where event_id = %L', pg_temp.id('picnic'))), 'EC001', 'and a direct delete');
select is(pg_temp.answers('picnic'), current_setting('ec.before'), 'and nothing changed');
update public.events set reply_by = now() - interval '1 hour' where id = pg_temp.id('picnic');
select is(pg_temp.answer('sid', 'yes', 'picnic', 0), 'EC001', 'past the reply-by date it still says cancelled');
update public.events set reply_by = null where id = pg_temp.id('picnic');

select is(pg_temp.sets_event('lee', 'picnic', 'title = ''New'''), 'EC002', 'a form opened before the cancel saves nothing');
select is(pg_temp.sets_event('cohost', 'picnic', 'title = ''New'''), 'EC002', 'a co-host''s neither');
select is(pg_temp.sets_event('lee', 'picnic', 'event_cancelled_at = null'), '42501', 'nobody restores it by a direct write');
select is(pg_temp.wrote('lee', format('with s as (select set_config(''app.event_series_write'', ''series'', true)) update public.events set event_cancelled_at = null from s where id = %L', pg_temp.id('picnic'))), '42501', 'nor with an internal setting');
-- What the form read, and one question more.
create function pg_temp.asks_more(_event text) returns text language sql as $$
  with held as (
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'is_required', q.is_required, 'choices',
      (select jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label) order by c.position) from public.event_question_choices c where c.question_id = q.id)))
      order by q.position), '[]') as read
    from public.event_questions q where q.event_id = pg_temp.id(_event))
  select pg_temp.wrote('lee', format('select public.event_questions_save(%L, %L, %L)', pg_temp.id(_event),
    read || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'kind', 'short_answer', 'prompt', 'One more?')), read)) from held;
$$;
select is(pg_temp.asks_more('picnic'), 'EC002', 'a question more is not saved');
select is(pg_temp.wrote('lee', format('insert into public.event_questions (event_id, kind, prompt, position) values (%L, ''short_answer'', ''One more?'', 9)', pg_temp.id('picnic'))), 'EC002', 'nor added directly');
select is(pg_temp.wrote('lee', format('insert into public.event_question_choices (question_id, label, position) values (%L, ''Soup'', 9)', pg_temp.id('q_choice'))), 'EC002', 'nor a choice');
select is(pg_temp.wrote('lee', format('delete from public.event_questions where id = %L', pg_temp.id('q_short_answer'))), 'EC002', 'a question is not deleted');
select is(pg_temp.wrote('lee', format('update public.event_question_choices set label = ''Soup'' where id = %L', pg_temp.id('salad'))), 'EC002', 'a choice is not reworded');
select is(pg_temp.wrote('lee', format('insert into public.event_hosts (event_id, group_id, profile_id) values (%L, %L, %L)', pg_temp.id('picnic'), pg_temp.id('grp'), pg_temp.id('sid'))), '1', 'co-hosts still change');
select is(pg_temp.wrote('cohost', format('delete from public.events where id = %L', pg_temp.id('picnic'))), '0', 'a co-host does not delete it');

select is(pg_temp.restores('sol', 'picnic'), '42501', 'a member does not restore it');
select is(pg_temp.restores('otto', 'picnic'), '42501', 'nor someone in another group');
select is(pg_temp.restores('sid', 'picnic'), '1', 'another host does');
select is(pg_temp.is_now('picnic', 0), 'on', 'it is on again');
select is(pg_temp.answers('picnic'), current_setting('ec.before'), 'with every answer, note, count, choice and food need it had');
select is(pg_temp.restores('lee', 'picnic'), '1', 'restoring it twice does nothing');
select is(pg_temp.answer('sol', 'yes', 'picnic', 0), '1', 'and it takes answers');
select is(pg_temp.sets_event('lee', 'picnic', 'title = ''Picnic'''), '1', 'and edits');
select is(pg_temp.asks_more('picnic'), '1', 'and one more question');
select is(pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, event_cancelled_at) values (%L, %L, ''x'', now(), now())', pg_temp.id('org_a'), pg_temp.id('grp'))), '42501', 'nobody adds an event as cancelled');

select pg_temp.single('started', now() - interval '10 minutes');
select is(pg_temp.cancels('lee', 'started'), 'EC003', 'an event under way is not cancelled');
select pg_temp.single('over');
select pg_temp.cancels('lee', 'over');
update public.events set event_cancelled_at = now() - interval '2 days', start_time = now() - interval '1 minute' where id = pg_temp.id('over');
select is(pg_temp.restores('lee', 'over'), 'EC003', 'a cancelled event is not restored once it has started');
select is(pg_temp.sets_event('lee', 'over', 'title = ''New'''), 'EC003', 'nor edited');
select is(pg_temp.removes('sol', 'over'), '1', 'but it still comes off a calendar');

select pg_temp.cancels('lee', 'picnic');
select pg_temp.removes('sol', 'picnic');
select is(pg_temp.wrote('maker', format('delete from public.events where id = %L', pg_temp.id('picnic'))), '1', 'who made it deletes it while it is cancelled');
select is((select count(*) from public.rsvps where event_id = pg_temp.id('picnic')) + (select count(*) from public.event_removals where event_id = pg_temp.id('picnic')), 0::bigint, 'and the answers and removals go with it');

-- ── One date of a repeating event ───────────────────────────────────────────
select pg_temp.event('weekly', null, null);
select pg_temp.answer('sol', 'yes', 'weekly', 1), pg_temp.answer('sol', 'yes', 'weekly', 0);
select is(pg_temp.edits('weekly', 2, 'Edited', '1 day'), '1', 'one date is edited on its own');
select is(pg_temp.deletes_date('lee', 'weekly', 3), '1', 'and one deleted');
select is(pg_temp.cancels('cohost', 'weekly', 1), '1', 'a co-host cancels one date');
select is(pg_temp.are_now('weekly', 0, 4), 'on date_cancelled on deleted on', 'and only that one is cancelled');
select is((select concat_ws(' ', title, is_cancelled, cancel_placeholder, created_by = pg_temp.id('maker')) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(1)), 'weekly t t t', 'its row does not tell who cancelled it');
select is(pg_temp.answer('sol', 'no', 'weekly', 1), 'EC001', 'it takes no answer');
select is(pg_temp.answer('sol', 'no', 'weekly', 0), '1', 'the others do');
select is(pg_temp.cancels('lee', 'weekly', 3), '22023', 'a deleted date is not cancelled');
select is(pg_temp.restores('lee', 'weekly', 3), '22023', 'nor restored');
select is(pg_temp.cancels('lee', 'weekly', 100), '1', 'a far date can be cancelled');
select is(pg_temp.wrote('lee', format('select public.event_cancel(%L, %L)', pg_temp.id('weekly'), pg_temp.day(0) + 1)), '22023', 'a day it does not fall on cannot');
select is(pg_temp.cancels('cohost', 'weekly', 2), '1', 'the edited date is cancelled');
select is((select concat_ws(' ', title, location, start_time = pg_temp.at(2) + interval '1 day', cancel_placeholder) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(2)), 'Edited Barn t f', 'and keeps its title, place and time');
select is(pg_temp.sets_date('lee', 'weekly', 2, 'title = ''New'''), 'EC002', 'its edit is refused');
select is(pg_temp.edits('weekly', 1, 'New'), 'EC002', 'and a first edit of the other');
select is(pg_temp.sets_date('lee', 'weekly', 1, 'date_cancelled_at = null, is_cancelled = false'), '42501', 'and a restore by a direct write');
select is(pg_temp.wrote('lee', format('delete from public.events where series_id = %L and series_occurrence_date = %L', pg_temp.id('weekly'), pg_temp.at(1))), 'EC002', 'and one by deleting its row');
select is(pg_temp.list('lee'), 'weekly 1, Edited 2, weekly 100', 'a host finds all three');
select is(pg_temp.restores('cohost', 'weekly', 2), '1', 'the edited date is restored');
select is((select concat_ws(' ', title, location, start_time = pg_temp.at(2) + interval '1 day', is_cancelled) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(2)), 'Edited Barn t f', 'as it was');
select is(pg_temp.restores('maker', 'weekly', 1), '1', 'and the other');
select is((select count(*) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(1)), 0::bigint, 'which leaves no row behind');
select is(pg_temp.state('weekly', 1), 'sol', 'and has the answer it had');
select is(pg_temp.are_now('weekly', 0, 4), 'on on on deleted on', 'the deleted date stays deleted');

-- The start limit goes by the date's own time.
select pg_temp.event('late', null, null, true, -2);
select pg_temp.wrote('lee', format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date) values (%L, %L, ''moved later'', now() + interval ''2 hours'', %L, %L), (%1$L, %2$L, ''moved earlier'', now() - interval ''2 hours'', %3$L, %5$L)',
  pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('late'), pg_temp.at(-1), pg_temp.at(1)));
select is(pg_temp.cancels('lee', 'late', -1), '1', 'a date moved past now can be cancelled, though its usual day is over');
select is(pg_temp.restores('lee', 'late', -1), '1', 'and restored');
select is(pg_temp.cancels('lee', 'late', 1), 'EC003', 'one moved to before now cannot');
select is(pg_temp.cancels('lee', 'late', -2), 'EC003', 'nor one that has passed');
select pg_temp.cancels('lee', 'late', -1);
update public.events set start_time = now() - interval '1 minute' where series_id = pg_temp.id('late') and title = 'moved later';
select is(pg_temp.restores('lee', 'late', -1), 'EC003', 'nor is one restored once it has started');
select is(pg_temp.sets_date('lee', 'late', -1, 'title = ''x'''), 'EC003', 'nor edited');

-- Deleting a cancelled date.
select pg_temp.cancels('lee', 'weekly', 1), pg_temp.cancels('lee', 'weekly', 2), pg_temp.cancels('lee', 'weekly', 4);
select is(pg_temp.deletes_date('cohost', 'weekly', 1), '42501', 'a co-host does not delete a cancelled date');
select is(pg_temp.sets_date('cohost', 'weekly', 2, 'is_cancelled = true'), '0', 'by either path');
select is(pg_temp.are_now('weekly', 1, 2), 'date_cancelled date_cancelled', 'and both are still only cancelled');
select is(pg_temp.deletes_date('lee', 'weekly', 1), '1', 'a leader deletes one, as an installed app does');
select is(pg_temp.sets_date('lee', 'weekly', 2, 'is_cancelled = true'), '1', 'and the edited one');
select is(pg_temp.are_now('weekly', 0, 4), 'on deleted deleted deleted date_cancelled', 'and they are deleted');
select is(pg_temp.restores('lee', 'weekly', 1), '22023', 'for good');
select is(pg_temp.restores('lee', 'weekly', 2), '22023', 'both of them');

-- ── An edit of every date while one is cancelled ────────────────────────────
select is(pg_temp.sets_event('lee', 'weekly', format('title = ''Renamed'', location = ''Hall'', start_time = %L, end_time = %L', pg_temp.at(0) + interval '2 hours', pg_temp.at(0) + interval '4 hours')), '1', 'the other dates are edited');
select is((select concat_ws(' ', title, location, start_time = pg_temp.at(4) + interval '2 hours', end_time = pg_temp.at(4) + interval '4 hours', is_cancelled) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(4)), 'Renamed Hall t t t', 'the cancelled one stays cancelled with the new details');
insert into public.event_calendars (org_id, group_id, name) values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Classes');
select set_config('ec.calendar', id::text, true) from public.event_calendars where name = 'Classes';
select is(pg_temp.sets_event('lee', 'weekly', format('description = ''Bring a chair'', calendar_id = %L, is_rsvp_enabled = false', pg_temp.id('calendar'))), '1', 'the event gets a description, a calendar and no RSVPs');
select is((select concat_ws(' ', description, calendar_id = pg_temp.id('calendar'), is_rsvp_enabled, is_cancelled) from public.events where series_id = pg_temp.id('weekly') and series_occurrence_date = pg_temp.at(4)), 'Bring a chair t f t', 'and so does the cancelled date');
select is(pg_temp.sets_event('lee', 'weekly', format('start_time = %L, end_time = %L', pg_temp.at(0) + interval '2 days', pg_temp.at(0) + interval '2 days 1 hour')), '1', 'the event moves to another day');
-- Its key is 28 years, 1461 weeks, on, so another date can hold the day.
select is(pg_temp.is_now('weekly', 1465) || ' ' || (select starts_at = pg_temp.at(4) + interval '2 hours' from public.event_date_state(pg_temp.id('weekly'), pg_temp.day(1465))), 'date_cancelled true', 'the cancelled date stays on its own day');
select is((select state from public.event_date_state(pg_temp.id('weekly'), pg_temp.day(4) + 2)), 'on', 'and the new day that week is on');
select is(pg_temp.restores('lee', 'weekly', 1465), '1', 'it is restored there');
select is((select concat_ws(' ', title, start_time = pg_temp.at(4) + interval '2 hours', is_cancelled, cancel_placeholder) from public.events where series_id = pg_temp.id('weekly') and series_home_date = pg_temp.day(4)), 'Renamed t f f', 'as a date of its own with the event''s details');

-- ── A whole repeating event ─────────────────────────────────────────────────
select pg_temp.event('class', null, null, true, -2);
select pg_temp.edits('class', 1, 'Outing', '3 hours'), pg_temp.edits('class', 8, 'Late outing'), pg_temp.deletes_date('lee', 'class', 2), pg_temp.cancels('lee', 'class', 3);
select pg_temp.answer('sol', 'yes', 'class', 0), pg_temp.answer('sol', 'yes', 'class', 1), pg_temp.answer('sid', 'no', 'class', 6);
select set_config('ec.before', pg_temp.answers('class'), true);
select is(pg_temp.cancels('lee', 'class'), '1', 'a host cancels every date');
select is(pg_temp.are_now('class', -2, 9), 'on on event_cancelled event_cancelled deleted event_cancelled event_cancelled event_cancelled event_cancelled event_cancelled event_cancelled event_cancelled',
  'the dates still to come are cancelled, those before are not, and a deleted one stays deleted');
select is((select event_cancel_shown_until from public.events where id = pg_temp.id('class')), (select public.event_four_weeks_after(event_cancelled_at, 'America/New_York') from public.events where id = pg_temp.id('class')), 'and show for four weeks');
select is((select count(distinct (event_cancelled_at, event_cancel_shown_until)) from public.events where pg_temp.id('class') in (id, series_id)), 1::bigint, 'its edited dates carry the same marks');
select is(pg_temp.answers('class'), current_setting('ec.before'), 'no answer changed');
select is(pg_temp.answer('sol', 'no', 'class', 0), 'EC001', 'a coming date takes no answer');
select is(pg_temp.answer('sol', 'yes', 'class', 7), 'EC001', 'nor one past the four weeks');
select is(pg_temp.answer('sol', 'yes', 'class', -1), '1', 'one that started before does, as today');
select is(pg_temp.every('sol', array['sol'], 'yes', 'class'), 'EC001', 'an every-date answer is refused');
select is(pg_temp.every('sol', array['sol'], null, 'class'), 'EC001', 'and clearing one');
select is(pg_temp.sets_date('lee', 'class', 1, 'title = ''x'''), 'EC002', 'an edited date is not edited');
select is(pg_temp.edits('class', -1, 'x'), 'EC002', 'nor a date that started before');
select is(pg_temp.cancels('lee', 'class', 1), '1', 'cancelling one date of it does nothing');
select is(pg_temp.restores('lee', 'class', 3), 'EC002', 'and one date is not restored alone');
select is(pg_temp.deletes_date('lee', 'class', 5), '1', 'one of its dates can still be deleted');
select is(pg_temp.is_now('class', 5), 'deleted', 'and is');
select is(pg_temp.list('lee', pg_temp.id('grp')), 'class 0 every, Renamed 1561', 'it is in the hosts'' list once');
select is(pg_temp.restores('cohost', 'class'), '1', 'another host restores it');
select is(pg_temp.are_now('class', -2, 9), 'on on on on deleted date_cancelled on deleted on on on on', 'the edited dates come back, the one cancelled before stays cancelled');
select is((select concat_ws(' ', title, location, start_time = pg_temp.at(1) + interval '3 hours') from public.events where series_id = pg_temp.id('class') and series_occurrence_date = pg_temp.at(1)), 'Outing Barn t', 'with their own time and place');
select is(pg_temp.state('class', 0) || pg_temp.state('class', 1) || pg_temp.state('class', 6), 'solsol; no: sid', 'and the answers they had');
select is((select count(*) from public.events where pg_temp.id('class') in (id, series_id) and num_nonnulls(event_cancelled_at, event_cancel_shown_until) > 0), 0::bigint, 'no mark is left');

-- Five weeks later: the dates that passed meanwhile.
select pg_temp.event('choir', null, null, true, -8);
select pg_temp.edits('choir', -3, 'Edited and passed'), pg_temp.edits('choir', -1, 'Edited, passed late'), pg_temp.deletes_date('lee', 'choir', -2);
select pg_temp.answer('sol', 'yes', 'choir', -4), pg_temp.answer('sol', 'yes', 'choir', 1);
select pg_temp.cancels('lee', 'choir');
update public.events set event_cancelled_at = event_cancelled_at - interval '35 days', event_cancel_shown_until = event_cancel_shown_until - interval '35 days' where pg_temp.id('choir') in (id, series_id);
select is(pg_temp.list('lee', pg_temp.id('grp')), 'choir 0 every, class 3, Renamed 1561', 'after the four weeks a host still finds it');
select is(pg_temp.restores('lee', 'choir'), '1', 'and restores it');
select is(pg_temp.are_now('choir', -8, 1), 'on on on date_cancelled date_cancelled date_cancelled deleted date_cancelled on on', 'only the dates still to come are on again');
select is((select string_agg((((series_occurrence_date at time zone 'America/New_York')::date - pg_temp.day(0)) / 7)::text, ' ' order by series_occurrence_date) from public.events where series_id = pg_temp.id('choir') and cancel_hidden), '-1', 'one that passed after the four weeks stays off the calendar');
select is(pg_temp.answer('sol', 'no', 'choir', -1), 'EC001', 'a passed one takes no answer');
select is(pg_temp.restores('lee', 'choir', -1), 'EC003', 'and is not restored');
select is(pg_temp.state('choir', -4) || pg_temp.state('choir', 1), 'solsol', 'answers stay on both');

-- The edge of the four weeks, across both clock changes.
select is(public.event_four_weeks_after('2027-03-01 12:00+00', 'America/New_York'), '2027-03-29 11:00+00'::timestamptz, 'the same clock time after the clocks go forward');
select is(public.event_four_weeks_after('2027-10-20 11:00+00', 'America/New_York'), '2027-11-17 12:00+00'::timestamptz, 'and after they go back');

select pg_temp.event('ends_soon', null, 2);
select pg_temp.cancels('lee', 'ends_soon', 0), pg_temp.deletes_date('lee', 'ends_soon', 1);
select is(pg_temp.cancels('lee', 'ends_soon'), '1', 'a date cancelled on its own counts as one to come');
select is(pg_temp.restores('lee', 'ends_soon'), '1', 'so the event is restored');
select is(pg_temp.restores('lee', 'ends_soon', 0), '1', 'and then the date');
select is(pg_temp.deletes_date('lee', 'ends_soon', 0), '1', 'with every date deleted');
select is(pg_temp.cancels('lee', 'ends_soon'), 'EC003', 'nothing is left to cancel');

-- However it repeats, with its first date past. The next date is worked out here, not by the functions under test.
create function pg_temp.repeats(_name text, _frequency text, _every int, _step interval, _first date) returns void language plpgsql as $$
begin
  perform pg_temp.event(_name, null, null);
  update public.events set recurrence_frequency = _frequency, recurrence_interval = _every,
    start_time = (_first + time '10:00') at time zone 'America/New_York', end_time = (_first + time '11:00') at time zone 'America/New_York'
    where id = pg_temp.id(_name);
  perform set_config('ec.next_' || _name, (select min(d)::date::text from generate_series(1, 400) n
    cross join lateral (select _first + n * _step + interval '10 hours') as t (d) where d at time zone 'America/New_York' > now()), true);
end $$;
create function pg_temp.next_state(_event text) returns text language sql stable as $$
  select state from public.event_date_state(pg_temp.id(_event), current_setting('ec.next_' || _event)::date);
$$;
create function pg_temp.next_listed(_event text) returns text language sql as $$
  select coalesce(pg_temp.read_as('lee', format('select occurrence_date || '' '' || is_every_date from public.cancelled_events() where event_id = %L', pg_temp.id(_event))), '');
$$;
select pg_temp.repeats('monthly', 'monthly', 1, '1 month', (pg_temp.day(1) - interval '3 months')::date),
  pg_temp.repeats('quarterly', 'monthly', 3, '3 months', (pg_temp.day(6) - interval '6 months')::date),
  pg_temp.repeats('yearly', 'yearly', 1, '1 year', (pg_temp.day(20) - interval '2 years')::date),
  pg_temp.repeats('other_days', 'daily', 2, '2 days', pg_temp.day(-3));
select is(current_setting('ec.next_yearly')::date > pg_temp.day(4), true, 'the yearly event has no date in the four weeks');
select is(pg_temp.cancels('lee', e), '1', e || ': a host cancels it, its first date long past') from unnest(array['monthly', 'quarterly', 'yearly', 'other_days']) e;
select is(pg_temp.next_state(e), 'event_cancelled', e || ': its next date is cancelled') from unnest(array['monthly', 'quarterly', 'yearly', 'other_days']) e;
select is(pg_temp.next_listed(e), current_setting('ec.next_' || e) || ' true', e || ': the hosts'' list has it at its next date') from unnest(array['monthly', 'quarterly', 'yearly', 'other_days']) e;
select is(pg_temp.restores('lee', e), '1', e || ': a host restores it') from unnest(array['monthly', 'quarterly', 'yearly', 'other_days']) e;
select is(pg_temp.next_state(e) || pg_temp.next_listed(e), 'on', e || ': its next date is on again, and it leaves the list') from unnest(array['monthly', 'quarterly', 'yearly', 'other_days']) e;

-- ── An event set to every 2 weeks ───────────────────────────────────────────
-- Its dates are day(0), day(2), day(4) and so on; day(1) is a week it skips.
select pg_temp.event('fortnight', null, null);
update public.events set recurrence_interval = 2 where id = pg_temp.id('fortnight');
select pg_temp.answer('sol', 'yes', 'fortnight', 0), pg_temp.answer('sol', 'yes', 'fortnight', 2), pg_temp.answer('sid', 'yes', 'fortnight', 4);
select is(pg_temp.are_now('fortnight', 0, 6), 'on none on none on none on', 'an event set to every 2 weeks is on every other week');
select is(pg_temp.edits('fortnight', 2, 'Fortnight edited'), '1', 'one date is edited on its own');
select is(pg_temp.cancels('lee', 'fortnight', 4), '1', 'one cancelled');
select is(pg_temp.deletes_date('lee', 'fortnight', 6), '1', 'and one deleted');
select is(pg_temp.are_now('fortnight', 0, 8), 'on none on none date_cancelled none deleted none on', 'and the other dates do not change');
select is(pg_temp.cancels('lee', 'fortnight', 1), '22023', 'a week it skips cannot be cancelled');
select is(pg_temp.restores('lee', 'fortnight', 1), '22023', 'nor restored');
select is(pg_temp.restores('lee', 'fortnight', 4), '1', 'the cancelled date is restored');
select is(pg_temp.states('fortnight', 0, 4), 'sol /  / sol /  / sid', 'and each date has the answer it had');
select is(pg_temp.are_now('fortnight', 0, 8), 'on none on none on none deleted none on', 'with the deleted date still deleted');
select is(pg_temp.sets_event('lee', 'fortnight', format('start_time = %L, end_time = %L', pg_temp.at(0) + interval '2 hours', pg_temp.at(0) + interval '3 hours')), '1', 'a new time for every date');
select is((select recurrence_interval from public.events where id = pg_temp.id('fortnight')), 2, 'keeps it at every 2 weeks');
select is(pg_temp.are_now('fortnight', 0, 8), 'on none on none on none deleted none on', 'on the same dates');

-- ── Off one person's calendar ───────────────────────────────────────────────
select pg_temp.event('hike', null, null);
select pg_temp.answer('sol', 'yes', 'hike', 1);
select pg_temp.cancels('lee', 'hike', 1), pg_temp.cancels('lee', 'hike', 2);
select is(pg_temp.removes('sol', 'hike', 0), '22023', 'a date that is on is not removed');
select is(pg_temp.removes('sol', 'hike'), '22023', 'nor the event');
select is(pg_temp.removes('otto', 'hike', 1), '42501', 'nor by someone in another group');
select is(pg_temp.removes('sol', 'hike', 1), '1', 'a member removes one cancelled date');
select is(pg_temp.removes('sol', 'hike', 1), '1', 'twice is the same');
select is(pg_temp.removed('sol', 'hike'), '1', 'only that date is removed');
select is(pg_temp.removed('lee', 'hike') || pg_temp.removed('cohost', 'hike') || pg_temp.removed('sid', 'hike') || pg_temp.removed('maker', 'hike'), '', 'nobody else can tell, hosts included');
select is(pg_temp.wrote('sol', format('delete from public.event_removals where event_id = %L', pg_temp.id('hike'))), '42501', 'and it is not undone directly');
select is(pg_temp.wrote('sol', format('insert into public.event_removals (event_id, group_id, profile_id) values (%L, %L, %L)', pg_temp.id('hike'), pg_temp.id('grp'), pg_temp.id('sid'))), '42501', 'nor written for someone else');
select is(pg_temp.state('hike', 1), 'sol', 'the answer stays');
select pg_temp.cancels('lee', 'hike');
select is(pg_temp.removes('sol', 'hike', 3), '1', 'with every date cancelled, any of them removes the event');
select is(pg_temp.removes('lee', 'hike'), '1', 'a host removes it too');
select is(pg_temp.removed('sol', 'hike'), 'event 1', 'the event and the date are removed');
select is(pg_temp.list('lee', pg_temp.id('grp')) ~ 'hike 0 every', true, 'and a host who removed it still finds it');
select pg_temp.restores('lee', 'hike');
select is(pg_temp.removed('sol', 'hike') || pg_temp.removed('lee', 'hike'), '1', 'a restore ends the removal of the event, not of the date still cancelled');
select pg_temp.restores('lee', 'hike', 1);
select is(pg_temp.removed('sol', 'hike'), '', 'which its own restore ends');
select is(pg_temp.state('hike', 1), 'sol', 'and the answer is back with it');

-- ── The hosts' list ─────────────────────────────────────────────────────────
insert into public.events (org_id, group_id, title, start_time, created_by) values (pg_temp.id('org_a'), pg_temp.id('grp_2'), 'elsewhere', pg_temp.at(0), pg_temp.id('otto'));
select set_config('ec.elsewhere', id::text, true) from public.events where title = 'elsewhere';
select pg_temp.wrote('otto', format('select public.event_cancel(%L)', pg_temp.id('elsewhere')));
select is(pg_temp.list('otto'), 'elsewhere', 'whoever made an event finds it');
select is(pg_temp.list('sol'), '', 'a member with nothing to restore finds nothing');
select is(pg_temp.list('owner_b'), '', 'nor does another church');
delete from public.event_hosts where event_id = pg_temp.id('class');
select is(pg_temp.list('cohost') ~ 'class', false, 'a co-host finds only the events they co-host');
select is(pg_temp.list('cohost'), 'hike 2, Renamed 1561', 'and those they do');

-- ── App versions from before this ───────────────────────────────────────────
create function pg_temp.seen(_who text, _event text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select count(*) filter (where series_id is null) || ''/'' || count(*) filter (where series_id is not null and not is_cancelled) from public.events where %L in (id, series_id)', pg_temp.id(_event)));
$$;
select pg_temp.edits('hike', 4, 'Edited hike'), pg_temp.single('dinner');
select pg_temp.cancels('lee', 'hike'), pg_temp.cancels('lee', 'dinner'), pg_temp.answer('sid', 'yes', 'choir', 0);
select is(pg_temp.seen('sol', 'hike') || ' ' || pg_temp.seen('sol', 'dinner'), '1/1 1/0', 'a client that knows a cancelled event reads it');
select set_config('ec.headers', '{}', true);
select is(pg_temp.seen('sol', 'hike') || ' ' || pg_temp.seen('sol', 'dinner'), '0/0 0/0', 'one that does not gets neither the event nor its dates');
select is(pg_temp.seen('lee', 'choir'), '1/0', 'after a restore no passed date looks held to it');
select is(pg_temp.answer('sol', 'yes', 'dinner', 0), '42501', 'it cannot answer');
select is(pg_temp.save('sol', array['sol'], 'yes', 'dinner', 0), 'EC001', 'by any function');
select is(pg_temp.sets_event('lee', 'dinner', 'title = ''x'''), '0', 'or edit');
select is(pg_temp.wrote('lee', format('select public.event_cancel(%L)', pg_temp.id('dinner'))), '1', 'the functions work without the header');
select set_config('ec.headers', '', true);
select is(pg_temp.seen('sol', 'dinner'), '0/0', 'no headers at all hides it too');
select set_config('ec.headers', '{"x-two42-cancelled-events": "1"}', true);
select is(pg_temp.seen('otto', 'dinner') || pg_temp.seen('owner_b', 'dinner'), '0/00/0', 'and the header lets nobody else in');

-- ── Leaving, deleting an account ────────────────────────────────────────────
select pg_temp.event('band', null, 3);
select pg_temp.every('sol', array['sol'], 'yes', 'band'), pg_temp.every('ramon', array['ramon', 'dana'], 'yes', 'band');
select pg_temp.answer('sol', 'yes', 'band', 1), pg_temp.answer('n1', 'yes', 'band', 1);
select pg_temp.cancels('lee', 'band');
delete from public.group_members where profile_id = pg_temp.id('sol') and group_id = pg_temp.id('grp');
select is(pg_temp.states('band', 0, 2), 'dana* ramon* sol* / dana* ramon* sol / dana* ramon* sol*', 'someone who leaves the group stays on a cancelled event as they were');
delete from auth.users where id = pg_temp.id('n1');
select is((select count(*) from public.rsvps where event_id = pg_temp.id('band') and user_id = pg_temp.id('n1')), 0::bigint, 'someone who deletes their account goes');
select pg_temp.restores('lee', 'band');
select is(pg_temp.states('band', 0, 2), 'dana* ramon* / dana* ramon* sol / dana* ramon*', 'after the restore only the answer they gave for one date is back');

-- ── No message ──────────────────────────────────────────────────────────────
select is(pg_temp.messages_owed()::text, current_setting('ec.owed'), 'no cancel, restore or removal owes anyone a message');

-- ── The waiting list ────────────────────────────────────────────────────────
-- sol, back in the group, has the spot; sid and then pat wait.
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sol'));
select pg_temp.event('capped', 1, 3, false), pg_temp.answer('sol', 'yes', 'capped', 1), pg_temp.answer('sid', 'yes', 'capped', 1), pg_temp.answer('pat', 'yes', 'capped', 1);
select pg_temp.cancels('lee', 'capped', 1);
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 2 where id = %L', pg_temp.id('capped'))), '1', 'a host adds a spot while one date is cancelled');
select is(pg_temp.state('capped', 1), 'sol | 1 sid | 2 pat', 'nobody moves in on it');
select is(pg_temp.notices('capped'), '', 'and nobody is told');
select pg_temp.restores('lee', 'capped', 1);
select is(pg_temp.state('capped', 1), 'sid sol | 1 pat', 'after the restore the first in line moves in');
select is(pg_temp.notices('capped'), 'sid>sid', 'and gets the usual notice of their spot');
select pg_temp.cancels('lee', 'capped');
delete from public.group_members where profile_id = pg_temp.id('sid') and group_id = pg_temp.id('grp');
select is(pg_temp.state('capped', 1), 'sid sol | 1 pat', 'with the whole event cancelled the list stands still too');
update public.events set spot_limit = 3 where id = pg_temp.id('capped');
select is(pg_temp.state('capped', 1), 'sid sol | 1 pat', 'also for a new limit');
select pg_temp.restores('lee', 'capped');
select is(pg_temp.state('capped', 1), 'pat sid sol', 'and moves after the restore');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sid')) on conflict do nothing;
delete from public.event_spot_notices;

-- ── Every-date answers around one cancelled date ────────────────────────────
select pg_temp.event('course', null, 3);
select pg_temp.every('sol', array['sol'], 'yes', 'course'), pg_temp.answer('pat', 'maybe', 'course', 1),
       pg_temp.every('henry', array['henry', 'kit'], 'yes', 'course', array[1, 0, 1], pg_temp.said('hello'));
select set_config('ec.before', pg_temp.state('course', 1) || pg_temp.sets('course', 1) || pg_temp.notes('course', 1), true);
select pg_temp.cancels('lee', 'course', 1);
select is(pg_temp.every('sid', array['sid'], 'no', 'course'), '', 'someone with no answer chooses Can''t go to every date');
select is(pg_temp.every('sol', array['sol'], 'no', 'course'), '', 'one changes theirs');
select is(pg_temp.every('pat', array['pat'], 'yes', 'course'), '', 'one with an answer for the date chooses Going');
select is(pg_temp.every('henry', array['henry', 'kit'], 'yes', 'course', array[2, 0, 0], pg_temp.said('changed')), '', 'and a household changes what it says');
select is(pg_temp.state('course', 1) || pg_temp.sets('course', 1) || pg_temp.notes('course', 1), current_setting('ec.before'), 'the cancelled date does not change');
select is(pg_temp.state('course', 2), 'henry* kit* pat*; no: sid* sol*', 'the others do');
select pg_temp.restores('lee', 'course', 1);
select is(pg_temp.state('course', 1), 'henry* kit*; maybe: pat; no: sid* sol*', 'restored, it shows each person''s own answer for it, else the one for every date as it is now');
select is(pg_temp.sets('course', 1) || ' ' || pg_temp.notes('course', 1), '2/0/0 henry: changed*', 'with what is said now');
select pg_temp.cancels('lee', 'course', 1);
select is(pg_temp.every('henry', array['henry', 'kit'], null, 'course'), '', 'the household clears its answer for every date');
select is(pg_temp.every('sid', array['sid'], null, 'course'), '', 'and so does someone else');
select is(pg_temp.state('course', 1) || ' ' || pg_temp.sets('course', 1) || ' ' || pg_temp.notes('course', 1), 'henry* kit*; maybe: pat; no: sid* sol* 2/0/0 henry: changed*', 'the cancelled date keeps them, with what was said');
select pg_temp.restores('lee', 'course', 1);
select is(pg_temp.state('course', 1) || pg_temp.sets('course', 1) || pg_temp.notes('course', 1), '; maybe: pat; no: sol*', 'until it is restored');

-- What a household said for every date, then emptied, while one date is cancelled.
select pg_temp.event('dishes', null, 3);
update public.events set ask_food_needs = true where id = pg_temp.id('dishes');
with q as (
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
  values (pg_temp.id('org_a'), pg_temp.id('dishes'), 'short_answer', 'Bringing?', 1), (pg_temp.id('org_a'), pg_temp.id('dishes'), 'choice', 'Side?', 2)
  returning id, kind)
select set_config('ec.dish_' || kind, id::text, true) from q;
insert into public.event_question_choices (org_id, question_id, label, position) values (pg_temp.id('org_a'), pg_temp.id('dish_choice'), 'Soup', 1);
select set_config('ec.soup', id::text, true) from public.event_question_choices where question_id = pg_temp.id('dish_choice');
create function pg_temp.dishes(_answer text, _choice uuid, _food text) returns text language sql as $$
  select pg_temp.every('henry', array['henry'], 'yes', 'dishes', null, pg_temp.said(null) || format(', _short_answers => %L, _people => %L',
    jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('dish_short_answer'), 'answer', _answer)),
    jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('henry'), 'food_needs', _food,
      'choices', jsonb_build_array(jsonb_build_object('question_id', pg_temp.id('dish_choice'), 'choice_id', _choice))))));
$$;
create function pg_temp.dish(_n int) returns text language sql stable as $$
  select concat_ws(' | ',
    (select 'short ' || a.answer from public.event_short_answers a where a.event_id = pg_temp.id('dishes') and a.occurrence_date = pg_temp.day(_n)),
    (select 'choice ' || c.label from public.event_choice_answers a join public.event_question_choices c on c.id = a.choice_id where a.event_id = pg_temp.id('dishes') and a.occurrence_date = pg_temp.day(_n)),
    (select 'food ' || f.food_needs from public.event_answer_food_needs f where f.event_id = pg_temp.id('dishes') and f.occurrence_date = pg_temp.day(_n)));
$$;
select is(pg_temp.dishes('Chairs', pg_temp.id('soup'), 'No nuts'), '', 'someone says it all for every date');
select is(pg_temp.dish(1), 'short Chairs | choice Soup | food No nuts', 'and each date has it');
select pg_temp.cancels('lee', 'dishes', 1);
select is(pg_temp.dishes('', null, ''), '', 'they empty it for every date');
select is(pg_temp.dish(1) || ' / ' || pg_temp.dish(2), 'short Chairs | choice Soup | food No nuts / ', 'the cancelled date keeps it, the others do not');
select pg_temp.restores('lee', 'dishes', 1);
select is(pg_temp.state('dishes', 1) || ' ' || pg_temp.dish(1), 'henry* ', 'restored, it has none of it either');
-- Can't go, then Going again with nothing more to say.
select pg_temp.dishes('Chairs', pg_temp.id('soup'), 'No nuts'), pg_temp.cancels('lee', 'dishes', 1);
select pg_temp.every('henry', array['henry'], 'no', 'dishes'), pg_temp.every('henry', array['henry'], 'yes', 'dishes');
select is(pg_temp.dish(1) like '%food No nuts', true, 'the cancelled date still has the food need');
select pg_temp.restores('lee', 'dishes', 1);
select is(pg_temp.dish(1) like '%food%', false, 'and once restored it does not');

-- The limit came down under two people who hold spots.
select pg_temp.event('held', 2, 4, false);
select pg_temp.every('sol', array['sol'], 'yes', 'held'), pg_temp.every('sid', array['sid'], 'yes', 'held');
select pg_temp.sets_event('lee', 'held', 'spot_limit = 1'), pg_temp.cancels('lee', 'held');
select is(pg_temp.deletes_date('lee', 'held', 3), '1', 'one date of a cancelled event is deleted');
select is(pg_temp.states('held', 0, 2), 'sid* sol* / sid* sol* / sid* sol*', 'which takes nobody off the others');
select pg_temp.restores('lee', 'held');
select is(pg_temp.states('held', 0, 2), 'sid* sol* / sid* sol* / sid* sol*', 'and after the restore both still hold their spots');
select is(pg_temp.notices('held'), '', 'with no notice');

-- 2 spots: sol holds one, and pat waited before anyone chose every date.
select pg_temp.event('tight', 1, 3, false);
select pg_temp.every('sol', array['sol'], 'yes', 'tight'), pg_temp.answer('pat', 'yes', 'tight', 1), pg_temp.cancels('lee', 'tight', 1);
select pg_temp.every('sid', array['sid'], 'yes', 'tight'), pg_temp.wrote('lee', format('update public.events set spot_limit = 2 where id = %L', pg_temp.id('tight')));
select pg_temp.restores('lee', 'tight', 1);
select is(pg_temp.state('tight', 1), 'pat sol* | 1 sid*', 'a held spot stays, who waited moves in first, and a new Going to every date waits when it does not fit');
delete from public.event_spot_notices;

-- An edited date with RSVPs off keeps quiet and fills nobody.
select pg_temp.event('quiet', null, 3), pg_temp.every('sol', array['sol'], 'yes', 'quiet'), pg_temp.pauses('quiet', 1), pg_temp.cancels('lee', 'quiet', 1);
select pg_temp.every('sid', array['sid'], 'yes', 'quiet'), pg_temp.restores('lee', 'quiet', 1);
select is(pg_temp.state('quiet', 1), 'sol*', 'a restored date that takes no replies gets no new one');
select pg_temp.asks_again('quiet');
select is(pg_temp.state('quiet', 1), 'sid* sol*', 'until it asks again');

-- ── A member linked to an account meanwhile ─────────────────────────────────
select pg_temp.event('linked', null, 2);
select pg_temp.every('dana', array['sam'], 'yes', 'linked'), pg_temp.save('ramon', array['sam'], 'no', 'linked', 1), pg_temp.cancels('lee', 'linked');
insert into public.member_account_requests (org_id, kind, member_id, account_id, group_id, token_hash, expires_at, armed_at)
  values (pg_temp.id('org_a'), 'link', pg_temp.id('sam'), pg_temp.id('n9'), pg_temp.id('grp'),
          encode(extensions.digest('cancel-link', 'sha256'), 'hex'), now() + interval '1 day', now());
select is(pg_temp.wrote('n9', format('select * from public.member_without_account_link_confirm(%L)', encode(extensions.digest('cancel-link', 'sha256'), 'hex'))), '1', 'a member is linked while the event is cancelled');
select pg_temp.restores('lee', 'linked');
select is((select string_agg(status || case when from_series then '*' else '' end, ' ' order by occurrence_date) from public.rsvps where event_id = pg_temp.id('linked') and user_id = pg_temp.id('n9')), 'yes* no', 'and their answers come back under the account');

-- ── Reminders ───────────────────────────────────────────────────────────────
-- What one firing hands out for a date: who, and an r for a reminder or an a for a request to answer.
create function pg_temp.reminds(_event text, _n int, _remind boolean default true, _ask boolean default false) returns text language sql as $$
  select coalesce(string_agg(first_name || ':' || case message when 'reminder' then 'r' when 'request' then 'a' else message end, ' ' order by first_name), '')
  from public.event_notice_claim(pg_temp.id('org_a'), pg_temp.id(_event), pg_temp.day(_n), null, _remind, _ask, null, 100)
  where first_name in ('sol', 'sid', 'pat');
$$;
create function pg_temp.passes(_event text, _n int) returns text language sql as $$
  select coalesce(string_agg(p.kind || ' ' || (select count(*) from public.event_reminder_sends x where (x.event_id, x.occurrence_date, x.kind) = (p.event_id, p.occurrence_date, p.kind)), ', ' order by p.kind), '')
  from public.event_reminder_passes p where p.event_id = pg_temp.id(_event) and p.occurrence_date = pg_temp.day(_n);
$$;
create function pg_temp.is_on(_event text, _n int) returns boolean language sql stable as $$
  select public.event_date_is_on(pg_temp.id('org_a'), pg_temp.id(_event), pg_temp.day(_n));
$$;
select pg_temp.event('told', null, 8);
select pg_temp.answer('sol', 'yes', 'told', n) from generate_series(0, 5) n;
select pg_temp.answer('sid', 'yes', 'told', 1);
select pg_temp.cancels('lee', 'told', 0);
select is(pg_temp.is_on('told', 0) || ' ' || pg_temp.is_on('told', 1), 'false true', 'the check before a send knows a cancelled date');
select is(pg_temp.reminds('told', 0, true, true), '', 'a cancelled date reminds and asks nobody');
select is(pg_temp.passes('told', 0), 'reminder 0, request 0', 'and both are used up');
select pg_temp.restores('lee', 'told', 0);
select is(pg_temp.is_on('told', 0), true, 'restored, it is on');
select is(pg_temp.reminds('told', 0, true, true), '', 'and what was due meanwhile does not go late');
select is(pg_temp.reminds('told', 1), 'sid:r sol:r', 'a run starts on a date');
update public.event_reminder_sends set sent_at = now() where event_id = pg_temp.id('told') and profile_id = pg_temp.id('sol');
update public.event_reminder_sends set claimed_at = null where event_id = pg_temp.id('told') and profile_id = pg_temp.id('sid');
select pg_temp.cancels('lee', 'told', 1);
select is(pg_temp.reminds('told', 1), '', 'cancelled part way, the rest are not told');
select pg_temp.restores('lee', 'told', 1);
select is(pg_temp.reminds('told', 1), 'sid:r', 'restored in time, only who did not get it does');
-- A request to answer that is due on its own, before a reply-by date.
select pg_temp.cancels('lee', 'told', 3);
select is(pg_temp.reminds('told', 3, false, true) || pg_temp.passes('told', 3), 'request 0', 'a cancelled date uses up only what was due');
select pg_temp.restores('lee', 'told', 3);
select is(pg_temp.reminds('told', 3, false, true), '', 'so after a restore nobody is asked late');
select is(pg_temp.reminds('told', 3), 'sol:r', 'and the reminder, due later, still goes');
select is(pg_temp.reminds('told', 4, false, true), 'pat:a sid:a', 'a run starts asking for a date');
update public.event_reminder_sends set sent_at = now() where event_id = pg_temp.id('told') and profile_id = pg_temp.id('pat');
update public.event_reminder_sends set claimed_at = null where event_id = pg_temp.id('told') and profile_id = pg_temp.id('sid');
select pg_temp.cancels('lee', 'told', 4);
select is(pg_temp.reminds('told', 4, false, true), '', 'cancelled part way, the rest are not asked');
select pg_temp.restores('lee', 'told', 4);
select is(pg_temp.reminds('told', 4, false, true), 'sid:a', 'restored in time, only who was not asked is');
select pg_temp.deletes_date('lee', 'told', 6);
select is(pg_temp.reminds('told', 6, true, true) || pg_temp.passes('told', 6) || pg_temp.is_on('told', 6), 'false', 'a deleted date reminds and asks nobody, and leaves no record');

update public.notification_choices set email_reminders = true, email_requests = true where profile_id in (pg_temp.id('sol'), pg_temp.id('sid'));
insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, expires_at, event_id, event_date, event_message, event_about) values
  (pg_temp.id('org_a'), pg_temp.id('sol'), '{}', 'cancel-suite-1', now() + interval '1 day', pg_temp.id('told'), pg_temp.day(2), 'reminder', '{}'),
  (pg_temp.id('org_a'), pg_temp.id('sid'), '{}', 'cancel-suite-2', now() + interval '1 day', pg_temp.id('told'), pg_temp.day(2), 'request', '{}'),
  (pg_temp.id('org_a'), pg_temp.id('sol'), '{}', 'cancel-suite-3', now() + interval '1 day', pg_temp.id('told'), pg_temp.day(5), 'reminder', '{}'),
  (pg_temp.id('org_a'), pg_temp.id('sol'), '{}', 'cancel-suite-4', now() + interval '1 day', null, null, null, null);
-- One firing's look at the queue: what it drops, then what may go.
create function pg_temp.due() returns text language plpgsql as $$
begin
  perform public.queued_event_emails_prune(pg_temp.id('org_a'));
  return (select string_agg(right(q.idempotency_key, 1), ' ' order by q.idempotency_key)
    from public.queued_emails_due(pg_temp.id('org_a'), now(), now() - interval '10 minutes', 100) d join public.queued_emails q on q.id = d.id);
end $$;
create function pg_temp.kept() returns text language sql as $$
  select string_agg(right(q.idempotency_key, 1), ' ' order by q.idempotency_key) from public.queued_emails q where q.idempotency_key like 'cancel-suite-%';
$$;
select is(pg_temp.due(), '1 2 3 4', 'emails kept for the daily limit may go');
select pg_temp.cancels('lee', 'told', 2);
select is(pg_temp.due() || '; ' || pg_temp.kept(), '3 4; 1 2 3 4', 'those for a cancelled date wait, and hold up no other');
select pg_temp.cancels('lee', 'told');
select is(pg_temp.reminds('told', 5, true, true) || pg_temp.is_on('told', 5), 'false', 'a date of an event cancelled as a whole reminds nobody');
select is(pg_temp.due() || '; ' || pg_temp.kept(), '4; 1 2 3 4', 'and its kept emails wait too');
select is(public.event_date_is_on(pg_temp.id('org_b'), pg_temp.id('told'), pg_temp.day(1)), false, 'another church''s run gets no answer about it');
select pg_temp.restores('lee', 'told');
select is(pg_temp.due(), '3 4', 'after the restore they may go, but not those of the date still cancelled');
select pg_temp.restores('lee', 'told', 2);
select is(pg_temp.due(), '1 2 3 4', 'which go once it is restored');
select pg_temp.cancels('lee', 'told', 2);
update public.notification_choices set email_requests = false where profile_id = pg_temp.id('sid');
select is(pg_temp.due() || '; ' || pg_temp.kept(), '3 4; 1 3 4', 'someone who turns the email off meanwhile gets none later');
select pg_temp.deletes_date('lee', 'told', 2);
select is(pg_temp.due() || '; ' || pg_temp.kept(), '3 4; 3 4', 'and deleting the date drops its emails');
-- What hosts are told about answers.
select pg_temp.event('heard', null, 4);
create function pg_temp.tells(_n int default null) returns boolean language sql as $$
  select public.event_answer_holds(pg_temp.id('org_a'), pg_temp.id('lee'), 'daily', pg_temp.id('heard'), pg_temp.id('sol'), pg_temp.day(_n));
$$;
select pg_temp.cancels('lee', 'heard', 1);
select is(pg_temp.tells() || ' ' || pg_temp.tells(0) || ' ' || pg_temp.tells(1), 'true true false', 'a host is told of answers, but not for a cancelled date');
select pg_temp.cancels('lee', 'heard');
select is(pg_temp.tells() || ' ' || pg_temp.tells(0), 'false false', 'nor of an answer to every date of a cancelled event');
select pg_temp.restores('lee', 'heard');
select is(pg_temp.tells() || ' ' || pg_temp.tells(0), 'true true', 'and is again once it is restored');

select is((select string_agg(distinct has_function_privilege(r, f, 'execute')::text, ' ') from unnest(array['anon', 'authenticated']) r,
  unnest(array['public.event_date_is_on(uuid,uuid,date)', 'public.queued_emails_due(uuid,timestamptz,timestamptz,integer)', 'public.event_date_state(uuid,date)', 'public.event_series_thaw(uuid,date[])', 'public.event_notice_claim(uuid,uuid,date,uuid,boolean,boolean,uuid,integer)', 'public.queued_event_emails_prune(uuid)', 'public.event_four_weeks_after(timestamptz,text)']) f), 'false', 'no client runs what the jobs and triggers run');
select is((select string_agg(distinct has_function_privilege('anon', f, 'execute')::text, ' ') from
  unnest(array['public.event_cancel(uuid,date)', 'public.event_restore(uuid,date)', 'public.event_remove_from_calendar(uuid,date)', 'public.cancelled_events(uuid)']) f), 'false', 'and someone signed out cancels and restores nothing');

select * from finish();
rollback;
