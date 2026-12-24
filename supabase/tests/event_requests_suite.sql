-- Requests to answer an event: who is asked and who is not, what a household
-- hears about someone without an account, how a request and a reminder share a
-- date, what a retry finds, and which held-back emails are dropped.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_requests_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
grant select on ids to service_role;
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- sam and sue have no account and live with going, silent, cant and out. solo
-- has none and lives with nobody who could be told.
do $$
declare
  org_a uuid; org_b uuid; grp uuid; grp_b uuid; who text; _id uuid; fam uuid; fam_solo uuid; fam_b uuid;
begin
  org_a := public.provision_organization('Requests Org A', 'owner-a@requests.example.test');
  org_b := public.provision_organization('Requests Org B', 'owner-b@requests.example.test');
  update public.organizations set timezone = 'America/Chicago' where id in (org_a, org_b);
  insert into public.groups (org_id, name) values (org_a, 'Requests group') returning id into grp;
  insert into public.groups (org_id, name) values (org_b, 'Requests group B') returning id into grp_b;
  insert into ids values ('org_a', org_a), ('org_b', org_b), ('grp', grp), ('grp_b', grp_b);

  foreach who in array array['going', 'silent', 'cant', 'out', 'pend', 'hidden', 'waiting', 'noemail', 'lead'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, initcap(who) || ' Test', who || '@requests.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@requests.example.test');
    update public.profiles set first_name = initcap(who), last_name = 'Test' where id = _id;
    insert into ids values (who, _id);
    if who <> 'out' then
      insert into public.group_members (org_id, group_id, profile_id, role)
        values (org_a, grp, _id, case who when 'lead' then 'leader' else 'member' end)
        on conflict (group_id, profile_id) do update set role = excluded.role;
    else
      -- A church's only group takes every new member.
      delete from public.group_members where profile_id = _id;
    end if;
  end loop;
  _id := gen_random_uuid();
  insert into public.access_requests (org_id, name, email, status)
    values (org_b, 'Bea Test', 'bea@requests.example.test', 'approved');
  insert into auth.users (id, email) values (_id, 'bea@requests.example.test');
  insert into public.group_members (org_id, group_id, profile_id) values (org_b, grp_b, _id) on conflict do nothing;
  insert into ids values ('bea', _id);

  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into fam;
  insert into public.family_units (org_id, family_name) values (org_a, 'Solo') returning id into fam_solo;
  insert into public.family_units (org_id, family_name) values (org_b, 'Home B') returning id into fam_b;
  update public.profiles set family_id = fam where id in
    (select id from ids where name in ('going', 'silent', 'cant', 'out', 'pend'));
  update public.profiles set family_id = fam_b where id = _id;

  -- Rows as an account-less member's row stands once one has been added.
  foreach who in array array['sam', 'sue', 'solo', 'sam_b'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (case when who = 'sam_b' then org_b else org_a end, who, who || '@requests.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@requests.example.test');
    alter table public.profiles disable trigger profiles_keep_has_login;
    update public.profiles set has_login = false, email = null, first_name = initcap(who),
      family_id = case who when 'solo' then fam_solo when 'sam_b' then fam_b else fam end
    where id = _id;
    alter table public.profiles enable trigger profiles_keep_has_login;
    insert into public.group_members (org_id, group_id, profile_id)
      values (case when who = 'sam_b' then org_b else org_a end, case when who = 'sam_b' then grp_b else grp end, _id)
      on conflict do nothing;
    insert into ids values (who, _id);
  end loop;

  update public.profiles set role = 'pending' where id = pg_temp.id('pend');
  update public.profiles set is_unlisted = true where id = pg_temp.id('hidden');
  update public.profiles set email = null where id = pg_temp.id('noemail');
end $$;

-- A single event at noon on 2031-05-10, answered by going (yes), cant (no) and
-- waiting (on the waiting list), and by sue (yes).
create function pg_temp.event(_name text, _reply_by timestamptz default null, _org text default 'org_a', _grp text default 'grp')
  returns void language plpgsql as $$
declare _id uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, reply_by, spot_limit, reminder_days_before)
    values (pg_temp.id(_org), pg_temp.id(_grp), _name, '2031-05-10 12:00-05', _reply_by, 2, 1) returning id into _id;
  insert into ids values (_name, _id);
  if _org = 'org_a' then
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values
      (pg_temp.id('org_a'), _id, pg_temp.id('going'), 'yes', '2031-05-10'),
      (pg_temp.id('org_a'), _id, pg_temp.id('sue'), 'yes', '2031-05-10'),
      (pg_temp.id('org_a'), _id, pg_temp.id('cant'), 'no', '2031-05-10');
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values
      (pg_temp.id('org_a'), _id, pg_temp.id('waiting'), 'yes', '2031-05-10');
  end if;
end $$;

-- "who:message>names", in name order.
create function pg_temp.claim(_event text, _remind boolean, _ask boolean,
  _limit integer default 100, _after uuid default null, _date date default '2031-05-10', _org text default 'org_a')
  returns text language plpgsql as $$
declare out text; failed text;
begin
  set local role service_role;
  begin
    select string_agg(i.name || ':' || c.message
      || coalesce('>' || nullif((select string_agg(coalesce(a ->> 'name', '?'), '+') from jsonb_array_elements(c.about) a), ''), ''),
      ' ' order by i.name) into out
    from public.event_notice_claim(pg_temp.id(_org), pg_temp.id(_event), _date, null, _remind, _ask, _after, _limit) c
    left join ids i on i.id = c.profile_id;
  exception when others then failed := sqlstate;
  end;
  reset role;
  return coalesce(failed, out, '-');
end $$;

create function pg_temp.release(_event text) returns void language sql as $$
  update public.event_reminder_sends set claimed_at = null where event_id = pg_temp.id(_event);
$$;

select pg_temp.event('plain');
select is(
  (select string_agg(i.name, ' ' order by i.name) from public.rsvps r join ids i on i.id = r.user_id
    where r.event_id = pg_temp.id('plain') and r.waiting_order is not null), 'waiting', 'the fourth answer is on the waiting list');

-- ── No reply-by date: one list ──────────────────────────────────────────────
select is(pg_temp.claim('plain', true, true),
  'cant:household>Sam going:reminder>Sam hidden:request lead:request noemail:request silent:request>Sam',
  'each person gets the one message that fits; Sam is named to their household, Sue has answered, and pending, outside the group and waiting get nothing');
select is(pg_temp.claim('plain', true, true), '-', 'a second firing at the same time finds nobody');
select is(
  (select string_agg(i.name, ' ' order by i.name) from public.event_reminder_sends s join ids i on i.id = s.profile_id
    where s.event_id = pg_temp.id('plain') and s.message = 'subject'), 'sam solo',
  'someone nobody can be told about is listed and never sent anything');
select is(
  (select string_agg(kind, ' ' order by kind) from public.event_reminder_passes where event_id = pg_temp.id('plain')),
  'reminder request', 'both messages are handled for the date');
select is(pg_temp.claim('plain', false, true), '-', 'a reply-by date set afterwards asks nobody again');

-- ── A retry checks again ────────────────────────────────────────────────────
select pg_temp.event('retry');
select isnt(pg_temp.claim('retry', true, true), '-', 'the list is made');
select pg_temp.release('retry');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('retry'), pg_temp.id('silent'), 'maybe', '2031-05-10'),
         (pg_temp.id('org_a'), pg_temp.id('retry'), pg_temp.id('hidden'), 'yes', '2031-05-10');
delete from public.group_members where profile_id = pg_temp.id('noemail');
delete from public.rsvps where event_id = pg_temp.id('retry') and user_id = pg_temp.id('cant');
select is(pg_temp.claim('retry', true, true), 'cant:household>Sam going:reminder>Sam lead:request silent:household>Sam',
  'someone who answered is not asked, someone who left is dropped, and a household still hears about Sam');
select pg_temp.release('retry');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('retry'), pg_temp.id('sam'), 'yes', '2031-05-10');
select is(pg_temp.claim('retry', true, true), 'going:reminder lead:request', 'once Sam has an answer nobody is told about Sam');
select pg_temp.release('retry');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('retry');
select is(pg_temp.claim('retry', true, true), 'going:reminder', 'with RSVPs off only the reminder stands');
update public.event_reminder_sends set claimed_at = null, sent_at = now()
  where event_id = pg_temp.id('retry') and profile_id = pg_temp.id('going');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('retry');
select is(pg_temp.claim('retry', true, true), 'lead:request', 'a settled person is never handed out again');
select pg_temp.release('retry');
update public.profiles set role = 'pending' where id = pg_temp.id('lead');
select is(pg_temp.claim('retry', true, true), '-', 'someone made pending since is dropped');
update public.profiles set role = 'member' where id = pg_temp.id('lead');
select is(pg_temp.claim('retry', true, true), 'lead:request', 'and asked once they are approved again');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('noemail'));

-- ── A reply-by date: two lists ──────────────────────────────────────────────
select pg_temp.event('by', '2031-05-05 12:00-05');
select is(pg_temp.claim('by', false, true),
  'cant:household>Sam going:household>Sam hidden:request lead:request noemail:request silent:request>Sam',
  'before the reply-by date the silent are asked, and the household hears about Sam whatever they answered');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('by'), pg_temp.id('silent'), 'maybe', '2031-05-10');
select is(pg_temp.claim('by', true, false), 'going:reminder silent:reminder',
  'before the event, the ones coming are reminded, one of them asked before, and Sam is not named again');
update public.events set reply_by = '2031-05-09 23:00-05' where id = pg_temp.id('by');
select is(pg_temp.claim('by', false, true), '-', 'a moved reply-by date asks nobody twice');

select pg_temp.event('same_day', '2031-05-10 09:00-05');
select is(pg_temp.claim('same_day', true, true),
  'cant:household>Sam going:reminder>Sam hidden:request lead:request noemail:request silent:request>Sam',
  'a reply-by date on the same day makes one list');

select pg_temp.event('passed');
update public.events set reply_by = now() - interval '1 minute' where id = pg_temp.id('passed');
select is(pg_temp.claim('passed', false, true), '-', 'nothing is asked after the reply-by date');
select is((select count(*)::int from public.event_reminder_passes where event_id = pg_temp.id('passed')), 0, 'and no list is made');
select is(pg_temp.claim('passed', true, true), 'going:reminder', 'the reminder still goes');

-- ── RSVPs turned on after the reminder list was made ────────────────────────
select pg_temp.event('late_rsvps');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('late_rsvps');
select is(pg_temp.claim('late_rsvps', true, true), 'going:reminder', 'with RSVPs off the list holds only who is coming');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('late_rsvps');
select is(pg_temp.claim('late_rsvps', true, true),
  'cant:household>Sam hidden:request lead:request noemail:request silent:request>Sam',
  'the silent are asked once RSVPs are on, and nobody is reminded twice');

-- ── Dates that are off ──────────────────────────────────────────────────────
select pg_temp.event('moved_day');
update public.events set start_time = '2031-05-11 12:00-05' where id = pg_temp.id('moved_day');
select is(pg_temp.claim('moved_day', true, true), '-', 'a day the event is no longer on sends nothing');
select is(pg_temp.claim('moved_day', true, true, _date => '2031-05-11'), 'cant:request>Sam+Sue going:request>Sam+Sue hidden:request lead:request noemail:request silent:request>Sam+Sue waiting:request', 'the new day is a new date');
select pg_temp.event('later_time');
select isnt(pg_temp.claim('later_time', true, true), '-', 'a list is made');
update public.events set start_time = '2031-05-10 15:00-05' where id = pg_temp.id('later_time');
select is(pg_temp.claim('later_time', true, true), '-', 'a new time on the same day is the same date');

-- ── An answer for every date ────────────────────────────────────────────────
with made as (
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Monthly', '2031-05-10 12:00-05', 'monthly', 'never') returning id)
insert into ids select 'monthly', id from made;
insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status)
  values (pg_temp.id('org_a'), pg_temp.id('monthly'), pg_temp.id('grp'), pg_temp.id('hidden'), 'no');
select ok(pg_temp.claim('monthly', true, true) !~ 'hidden', 'someone whose answer covers every date is not asked');
select pg_temp.release('monthly');
insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status)
  values (pg_temp.id('org_a'), pg_temp.id('monthly'), pg_temp.id('grp'), pg_temp.id('lead'), 'no');
delete from public.rsvps where event_id = pg_temp.id('monthly') and user_id = pg_temp.id('lead');
select matches(pg_temp.claim('monthly', true, true), '^(?!.*lead).*noemail:request',
  'nor is someone on the list who has answered every date since');

-- ── Pages ───────────────────────────────────────────────────────────────────
select pg_temp.event('paged');
create function pg_temp.pages(_event text, _size integer) returns text language plpgsql as $$
declare _after uuid; _n integer; _rows uuid[]; out text := '';
begin
  loop
    select array_agg(c.profile_id order by c.profile_id) into _rows
    from public.event_notice_claim(pg_temp.id('org_a'), pg_temp.id(_event), '2031-05-10', null, true, true, _after, _size) c;
    _n := coalesce(cardinality(_rows), 0);
    out := out || _n || ' ';
    exit when _n < _size;
    _after := _rows[_n];
  end loop;
  return btrim(out);
end $$;
select is(pg_temp.pages('paged', 4), '4 2', 'people come a page at a time, each once');

-- ── Another church ──────────────────────────────────────────────────────────
select pg_temp.event('b_event', null, 'org_b', 'grp_b');
select is(pg_temp.claim('b_event', true, true), 'ER001', 'an event of another church is refused');
select is(pg_temp.claim('b_event', true, true, _org => 'org_b'), 'bea:request>Sam_b', 'its own church asks its own people about its own household');
select is(
  (select count(*)::int from public.event_reminder_sends s join public.profiles p on p.id = s.profile_id where s.org_id <> p.org_id),
  0, 'no list holds someone of another church');
-- The two churches never share a household, even when a row says so.
select throws_ok(format('update public.profiles set family_id = (select family_id from public.profiles where id = %L) where id = %L',
  pg_temp.id('going'), pg_temp.id('bea')), '23503', null, 'a person cannot be put in another church''s household');

select ok(
  not has_table_privilege('authenticated', 'public.event_reminder_sends', 'select')
  and not has_table_privilege('authenticated', 'public.event_reminder_passes', 'select')
  and not has_function_privilege('authenticated', 'public.queued_event_emails_prune(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.queued_event_emails_prune(uuid)', 'execute'),
  'no member, leader or church admin reads the record or prunes the queue');

-- ── A person's record goes with them ────────────────────────────────────────
do $$ begin
  perform public.delete_person(_org_id => pg_temp.id('org_a'), _person_id => pg_temp.id('hidden'));
end $$;
select is((select count(*)::int from public.event_reminder_sends where profile_id = pg_temp.id('hidden')), 0,
  'deleting a person deletes their record');

-- ── Emails held back by the daily limit ─────────────────────────────────────
select pg_temp.event('held', '2031-05-09 12:00-05');
update public.notification_choices set email_reminders = true, email_requests = true where org_id = pg_temp.id('org_a');
create function pg_temp.hold(_who text, _message text, _about text[] default '{}') returns void language sql as $$
  insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, expires_at, event_id, event_date, event_message, event_about)
  values (pg_temp.id('org_a'), pg_temp.id(_who), '{}', 'held/' || _who || '/' || _message, now() + interval '1 day',
    pg_temp.id('held'), '2031-05-10', _message, array(select pg_temp.id(n) from unnest(_about) n));
$$;
-- What is left in the queue after a prune.
create function pg_temp.left() returns text language plpgsql as $$
begin
  set local role service_role;
  perform public.queued_event_emails_prune(pg_temp.id('org_a'));
  reset role;
  return coalesce((select string_agg(i.name || ':' || q.event_message, ' ' order by i.name, q.event_message)
    from public.queued_emails q join ids i on i.id = q.profile_id where q.event_id = pg_temp.id('held')), '-');
end $$;
select pg_temp.hold('going', 'reminder'), pg_temp.hold('silent', 'request', array['sam']),
  pg_temp.hold('cant', 'household', array['sam']), pg_temp.hold('lead', 'request'), pg_temp.hold('noemail', 'request');
insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, expires_at)
  values (pg_temp.id('org_a'), pg_temp.id('going'), '{}', 'held/other', now() + interval '1 day');
select is(pg_temp.left(), 'cant:household going:reminder lead:request noemail:request silent:request', 'emails that still fit stay');
update public.notification_choices set email_requests = false where profile_id = pg_temp.id('noemail');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('held'), pg_temp.id('lead'), 'no', '2031-05-10');
select is(pg_temp.left(), 'cant:household going:reminder silent:request', 'one whose reader turned the email off or answered is dropped');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('held'), pg_temp.id('sam'), 'no', '2031-05-10');
select is(pg_temp.left(), 'going:reminder', 'one that names someone who has answered is dropped');
select pg_temp.hold('silent', 'request');
select pg_temp.hold('waiting', 'household');
delete from public.group_members where profile_id = pg_temp.id('waiting');
select is(pg_temp.left(), 'going:reminder silent:request', 'one whose reader left the group is dropped');
update public.profiles set role = 'pending' where id = pg_temp.id('silent');
select is(pg_temp.left(), 'going:reminder', 'one whose reader was made pending is dropped');
update public.profiles set role = 'member' where id = pg_temp.id('silent');
select pg_temp.hold('silent', 'request');
savepoint moved;
update public.events set start_time = '2031-05-11 12:00-05' where id = pg_temp.id('held');
select is(pg_temp.left(), '-', 'every one is dropped once the event moves to another day');
rollback to moved;
-- Only a date of a repeating event is cancelled; an event is deleted, and its emails go with it.
insert into public.queued_emails (org_id, profile_id, payload, idempotency_key, expires_at, event_id, event_date, event_message)
  values (pg_temp.id('org_a'), pg_temp.id('silent'), '{}', 'held/monthly', now() + interval '1 day', pg_temp.id('monthly'), '2031-06-10', 'request');
select pg_temp.left();
select is((select count(*)::int from public.queued_emails where idempotency_key = 'held/monthly'), 1, 'one for a date that is held stays');
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'Monthly', '2031-06-10 12:00-05', pg_temp.id('monthly'), '2031-06-10 12:00-05', true);
select pg_temp.left();
select is((select count(*)::int from public.queued_emails where idempotency_key = 'held/monthly'), 0, 'and is dropped once that date is cancelled');
update public.events set reply_by = now() - interval '1 minute' where id = pg_temp.id('held');
select is(pg_temp.left(), 'going:reminder', 'a request is dropped once the reply-by date has passed');
insert into public.group_settings (org_id, group_id, event_reminders_enabled) values (pg_temp.id('org_a'), pg_temp.id('grp'), false);
select is(pg_temp.left(), '-', 'and everything once the group turns reminders off');
select is((select count(*)::int from public.queued_emails where idempotency_key = 'held/other'), 1, 'any other email is untouched');

select * from finish();
rollback;
