-- Getting there suite: every host writes an event's parking, entrance,
-- accessibility and contact on the day, on the event's own row only; the
-- contact is always one of the event's hosts and is cleared when they stop
-- being one; and the contact's mobile number is read only on the day of the
-- event, by someone who answered Going or Maybe or, with no RSVPs asked, by a
-- member of the group, and only when the directory shows them that person.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_getting_there_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.enter(_who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', _who, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- rows:<n> or the SQLSTATE; the write is always undone.
create function pg_temp.try(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(pg_temp.fx(_who));
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
    raise exception using errcode = 'P0U01';
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- Runs _sql as _who, answers _check as the owner, and undoes the write.
create function pg_temp.after(_who text, _sql text, _check text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(pg_temp.fx(_who));
  begin
    execute _sql;
    set local role none;
    execute _check into r;
    raise exception using errcode = 'P0U01';
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.read(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(pg_temp.fx(_who));
  begin
    execute _sql into r;
  exception when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.new_person(_org uuid, _email text) returns uuid language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  return _id;
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Mia makes every event and holds no permission. Cole co-hosts them and is the
-- contact. Ned is a member who hosts nothing.
do $$
declare
  _org uuid; _other uuid; _g uuid; _g2 uuid; _g3 uuid; _og uuid; _t uuid := gen_random_uuid(); k text;
begin
  insert into public.organizations (name) values ('Getting There Church') returning id into _org;
  insert into public.organizations (name) values ('Other Getting There Church') returning id into _other;
  insert into public.groups (org_id, name) values (_org, 'Hosts') returning id into _g;
  insert into public.groups (org_id, name) values (_org, 'Elsewhere') returning id into _g2;
  insert into public.groups (org_id, name) values (_org, 'Going away') returning id into _g3;
  insert into public.groups (org_id, name) values (_other, 'Other hosts') returning id into _og;
  insert into fx values ('org', _org), ('other', _other), ('g', _g), ('g2', _g2), ('g3', _g3), ('og', _og), ('team', _t);
  foreach k in array array['lead', 'lead2', 'manager', 'teamer', 'mia', 'cole', 'hidden', 'nophone', 'ned', 'going', 'maybe',
                           'cant', 'noans', 'house', 'waiter', 'every', 'pend', 'pendhost', 'admin', 'guest', 'sam', 'acct',
                           'samlead', 'acct2', 'leaver'] loop
    insert into fx values (k, pg_temp.new_person(_org, k || '@there.test'));
  end loop;
  insert into fx values ('stranger', pg_temp.new_person(_other, 'stranger@there.test'));
  -- Signing up can put a person in a group; only the ones below count here.
  delete from public.group_members where org_id in (_org, _other);

  insert into public.group_members (org_id, group_id, profile_id, role)
  select _org, _g, pg_temp.fx(p), case when p in ('lead', 'lead2', 'samlead') then 'leader' else 'member' end
  from unnest(array['lead', 'lead2', 'manager', 'teamer', 'mia', 'cole', 'hidden', 'nophone', 'ned', 'going', 'maybe',
                    'cant', 'noans', 'house', 'waiter', 'every', 'pend', 'pendhost', 'sam', 'acct', 'samlead', 'acct2',
                    'leaver']) p;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (_org, _g2, pg_temp.fx('guest'), 'leader'),
    (_org, _g3, pg_temp.fx('mia'), 'leader'),
    (_other, _og, pg_temp.fx('stranger'), 'leader');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (_org, _g, pg_temp.fx('manager'), 'calendar');
  insert into public.teams (id, org_id, group_id, name) values (_t, _org, _g, 'Planners');
  insert into public.team_members (org_id, team_id, profile_id) values (_org, _t, pg_temp.fx('teamer'));
  insert into public.team_permissions (org_id, team_id, group_id, permission) values (_org, _t, _g, 'calendar');

  update public.profiles set role = 'admin' where id = pg_temp.fx('admin');
  update public.profiles set role = 'pending' where id in (pg_temp.fx('pend'), pg_temp.fx('pendhost'));
  update public.profiles set has_login = false where id in (pg_temp.fx('sam'), pg_temp.fx('samlead'));
  update public.profiles set is_unlisted = true where id = pg_temp.fx('hidden');
  update public.profiles set phone_mobile = '555-0100', phone_home = '555-0199', phone_work = '555-0198'
    where id = pg_temp.fx('cole');
  update public.profiles set phone_mobile = '555-0101' where id = pg_temp.fx('hidden');
  update public.profiles set phone_mobile = '555-0102' where id in (pg_temp.fx('mia'), pg_temp.fx('lead'), pg_temp.fx('manager'));
  update public.profiles set phone_mobile = null, phone_home = '555-0197' where id = pg_temp.fx('nophone');
end $$;

create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone o.timezone)::date from public.organizations o where o.id = pg_temp.fx('org');
$$;
-- A wall-clock time on a day counted from today, in the church's time zone.
create function pg_temp.at(_days int, _time time) returns timestamptz language sql stable as $$
  select (pg_temp.today() + _days + _time) at time zone o.timezone from public.organizations o where o.id = pg_temp.fx('org');
$$;

-- An event Mia made, with Cole, the hidden person and the one with no mobile number as co-hosts.
create function pg_temp.event(
  _name text, _starts timestamptz, _ends timestamptz, _asks boolean,
  _weekly boolean default false, _limit int default null, _group text default 'g'
) returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into fx values (_name, _id);
  insert into public.events (id, org_id, group_id, title, start_time, end_time, created_by, is_rsvp_enabled,
                             recurrence_frequency, recurrence_end_mode, spot_limit)
    values (_id, pg_temp.fx('org'), pg_temp.fx(_group), _name, _starts, _ends, pg_temp.fx('mia'), _asks,
            case when _weekly then 'weekly' end, case when _weekly then 'never' end, _limit);
  if _group = 'g' then
    insert into public.event_hosts (org_id, group_id, event_id, profile_id)
    select pg_temp.fx('org'), pg_temp.fx('g'), _id, pg_temp.fx(p) from unnest(array['cole', 'hidden', 'nophone']) p;
    update public.events set contact_profile_id = pg_temp.fx('cole') where id = _id;
  end if;
end $$;

select pg_temp.event('on', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), true);
select pg_temp.event('off', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), false);
select pg_temp.event('on_yesterday', pg_temp.at(-1, '12:00'), pg_temp.at(-1, '13:00'), true);
select pg_temp.event('on_tomorrow', pg_temp.at(1, '12:00'), pg_temp.at(1, '13:00'), true);
select pg_temp.event('off_yesterday', pg_temp.at(-1, '12:00'), pg_temp.at(-1, '13:00'), false);
select pg_temp.event('off_tomorrow', pg_temp.at(1, '12:00'), pg_temp.at(1, '13:00'), false);
select pg_temp.event('overnight', pg_temp.at(-1, '22:00'), pg_temp.at(0, '01:00'), false);
select pg_temp.event('overnight_ahead', pg_temp.at(0, '22:00'), pg_temp.at(1, '01:00'), false);
select pg_temp.event('ended', pg_temp.at(-2, '22:00'), pg_temp.at(-1, '01:00'), false);
select pg_temp.event('no_end', pg_temp.at(0, '12:00'), null, false);
select pg_temp.event('no_end_yesterday', pg_temp.at(-1, '23:30'), null, false);
select pg_temp.event('limited', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), true, false, 1);
select pg_temp.event('weekly', pg_temp.at(-14, '12:00'), pg_temp.at(-14, '13:00'), true, true);
select pg_temp.event('weekly_limited', pg_temp.at(-14, '12:00'), pg_temp.at(-14, '13:00'), true, true, 1);
select pg_temp.event('weekly_own', pg_temp.at(-14, '12:00'), pg_temp.at(-14, '13:00'), true, true);
select pg_temp.event('weekly_moved', pg_temp.at(-14, '12:00'), pg_temp.at(-14, '13:00'), false, true);
select pg_temp.event('weekly_date_off', pg_temp.at(-14, '12:00'), pg_temp.at(-14, '13:00'), false, true);
select pg_temp.event('cancelled_on', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), true);
select pg_temp.event('cancelled_off', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), false);
select pg_temp.event('away', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), false, false, null, 'g3');

-- Today's date of three weekly events, saved on its own: one with RSVPs off,
-- one moved to tomorrow, one cancelled.
insert into fx values ('own_row', gen_random_uuid()), ('moved_row', gen_random_uuid()), ('off_row', gen_random_uuid());
insert into public.events (id, org_id, group_id, title, start_time, end_time, created_by, series_id, series_occurrence_date, is_rsvp_enabled) values
  (pg_temp.fx('own_row'), pg_temp.fx('org'), pg_temp.fx('g'), 'Own', pg_temp.at(0, '15:00'), pg_temp.at(0, '16:00'), pg_temp.fx('mia'),
   pg_temp.fx('weekly_own'), pg_temp.at(0, '12:00'), false),
  (pg_temp.fx('moved_row'), pg_temp.fx('org'), pg_temp.fx('g'), 'Moved', pg_temp.at(1, '12:00'), pg_temp.at(1, '13:00'), pg_temp.fx('mia'),
   pg_temp.fx('weekly_moved'), pg_temp.at(0, '12:00'), false);
insert into public.events (id, org_id, group_id, title, start_time, end_time, created_by, series_id, series_occurrence_date,
                           is_rsvp_enabled, is_cancelled, date_cancelled_at)
  values (pg_temp.fx('off_row'), pg_temp.fx('org'), pg_temp.fx('g'), 'Off', pg_temp.at(0, '12:00'), pg_temp.at(0, '13:00'), pg_temp.fx('mia'),
          pg_temp.fx('weekly_date_off'), pg_temp.at(0, '12:00'), false, true, now() - interval '1 day');
update public.events set event_cancelled_at = start_time - interval '1 day'
  where id in (pg_temp.fx('cancelled_on'), pg_temp.fx('cancelled_off'));

-- Answers. The household's answer for a person is a row like any other.
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
select pg_temp.fx('org'), pg_temp.fx(e), pg_temp.fx(p), s, pg_temp.today() + d
from (values
  ('on', 'going', 'yes', 0), ('on', 'maybe', 'maybe', 0), ('on', 'cant', 'no', 0), ('on', 'house', 'yes', 0),
  ('on', 'hidden', 'yes', 0), ('on', 'admin', 'yes', 0), ('on', 'pend', 'yes', 0),
  ('on_yesterday', 'going', 'yes', -1), ('on_tomorrow', 'going', 'yes', 1),
  ('off', 'cant', 'no', 0),
  ('cancelled_on', 'going', 'yes', 0),
  ('weekly', 'going', 'yes', 0), ('weekly', 'cant', 'no', 0),
  ('weekly_own', 'going', 'yes', 0)
) v(e, p, s, d);
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.fx('org'), pg_temp.fx('limited'), pg_temp.fx('going'), 'yes', pg_temp.today());
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.fx('org'), pg_temp.fx('limited'), pg_temp.fx('waiter'), 'yes', pg_temp.today());
insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status)
select pg_temp.fx('org'), pg_temp.fx(e), pg_temp.fx('g'), pg_temp.fx(p), s
from (values ('weekly', 'every', 'yes'), ('weekly', 'noans', 'no'), ('weekly_limited', 'every', 'yes'), ('weekly', 'cant', 'yes')) v(e, p, s);

create function pg_temp.phone(_who text, _event text, _days int default 0) returns text language sql as $$
  select coalesce(pg_temp.read(_who, format('select public.event_contact_phone(%L, %L)', pg_temp.fx(_event), pg_temp.today() + _days)), 'none');
$$;
create function pg_temp.contact(_event text) returns text language sql stable as $$
  select coalesce((select f.key from public.events e join fx f on f.id = e.contact_profile_id and f.key <> 'org'
                   where e.id = pg_temp.fx(_event)), 'none');
$$;
create function pg_temp.set_contact(_event text, _who text) returns text language sql stable as $$
  select format('update public.events set contact_profile_id = %L where id = %L', pg_temp.fx(_who), pg_temp.fx(_event));
$$;
create function pg_temp.choices(_who text, _event text) returns text language sql as $$
  select coalesce(pg_temp.read(_who, format(
    'select string_agg(f.key, '','' order by f.key) from public.event_host_choices(%L, %L) c join fx f on f.id = c.id',
    pg_temp.fx('g'), pg_temp.fx(_event))), 'none');
$$;

-- ── Every host writes the four fields ───────────────────────────────────────
select is(pg_temp.try(who, format('update public.events set parking = ''Lot B'', entrance = ''Side door'', accessibility = ''Ramp'' where id = %L', pg_temp.fx('on'))),
  want, format('%s writes the fields: %s', who, want))
from (values ('cole', 'rows:1'), ('mia', 'rows:1'), ('lead', 'rows:1'), ('manager', 'rows:1'), ('teamer', 'rows:1'),
             ('ned', 'rows:0'), ('pendhost', 'rows:0'), ('guest', 'rows:0'), ('admin', 'rows:0'), ('stranger', 'rows:0')) v(who, want);
select is(pg_temp.try('cole', format('update public.events set parking = null, entrance = null, accessibility = null, contact_profile_id = null where id = %L', pg_temp.fx('on'))),
  'rows:1', 'a host clears them, the contact included');

-- ── The values belong to the whole event ────────────────────────────────────
select is(pg_temp.try('lead', format(
    'insert into public.events (org_id, group_id, title, start_time, created_by, series_id, series_occurrence_date, %s)
     values (%L, %L, ''One date'', %L, auth.uid(), %L, %L, %s)',
    col, pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.at(7, '12:00'), pg_temp.fx('weekly'), pg_temp.at(7, '12:00'), val)),
  '23514', format('the row of one date holds no %s', col))
from (values ('parking', '''Lot B'''), ('entrance', '''Side door'''), ('accessibility', '''Ramp'''),
             ('contact_profile_id', quote_literal(pg_temp.fx('cole')))) v(col, val);
select is(pg_temp.try('lead', format('update public.events set parking = ''Lot B'' where id = %L', pg_temp.fx('own_row'))),
  '23514', 'nor does one that is already saved on its own');

update public.events set parking = 'Lot B', entrance = 'Side door', accessibility = 'Ramp' where id = pg_temp.fx('weekly');
create function pg_temp.kept(_event text) returns text language sql stable as $$
  select format('select concat_ws(''/'', parking, entrance, accessibility, (select f.key from fx f where f.id = contact_profile_id and f.key <> ''org'')) from public.events where id = %L', pg_temp.fx(_event));
$$;
-- The columns an app installed before this change sends.
select is(pg_temp.after('cole', format(
    'update public.events set title = ''Changed'', description = null, location = ''Hall'', start_time = start_time, end_time = end_time,
       is_rsvp_enabled = true, show_attendee_list = true, meeting_url = null, reminder_days_before = 1 where id = %L', pg_temp.fx('weekly')),
    pg_temp.kept('weekly')), 'Lot B/Side door/Ramp/cole', 'a save that leaves the four columns out keeps them');
select is(pg_temp.after('cole', format(
    'select * from public.event_act(''change'', %L, null, ''{"title": "Changed", "is_rsvp_enabled": false}'', null, gen_random_uuid(), false)', pg_temp.fx('weekly')),
    pg_temp.kept('weekly')), 'Lot B/Side door/Ramp/cole', 'so does a save through event_act(), which also turns "Ask for RSVPs" off');
select is(pg_temp.after('cole', format(
    'select * from public.event_act(''change'', %L, %L, ''{"title": "One date"}'', null, gen_random_uuid(), false)', pg_temp.fx('weekly'), pg_temp.today() + 7),
    format('select count(*) || '' with '' || coalesce(max(num_nonnulls(parking, entrance, accessibility, contact_profile_id)), 0)
            from public.events where series_id = %L', pg_temp.fx('weekly'))),
  '1 with 0', 'a date saved on its own takes none of them');
select is(pg_temp.after('cole', format(
    'select * from public.event_act(''change'', %L, %L, ''{"title": "One date"}'', null, gen_random_uuid(), false)', pg_temp.fx('weekly'), pg_temp.today() + 7),
    pg_temp.kept('weekly')), 'Lot B/Side door/Ramp/cole', 'and the event keeps them');
select is(pg_temp.after('manager', format(
    'insert into public.events (org_id, group_id, title, start_time, created_by) values (%L, %L, ''Plain'', now(), auth.uid())',
    pg_temp.fx('org'), pg_temp.fx('g')),
    'select count(*) || '' with '' || max(num_nonnulls(parking, entrance, accessibility, contact_profile_id)) from public.events where title = ''Plain'''),
  '1 with 0', 'an event added without them has none');
select is(pg_temp.after('manager', format(
    'select public.event_add(%L)', jsonb_build_object('id', gen_random_uuid(), 'org_id', pg_temp.fx('org'), 'group_id', pg_temp.fx('g'),
      'title', 'With', 'start_time', now(), 'created_by', pg_temp.fx('manager'), 'parking', 'Lot B', 'contact_profile_id', pg_temp.fx('manager'))),
    'select concat_ws(''/'', parking, (select f.key from fx f where f.id = contact_profile_id)) from public.events where title = ''With'''),
  'Lot B/manager', 'a new event carries them, with its maker as the contact');

-- ── Who can be the contact ──────────────────────────────────────────────────
select is(pg_temp.choices('cole', 'on'), 'cole,hidden,lead,lead2,manager,mia,nophone,samlead,teamer',
  'a host is offered the leaders, everyone with Manage calendar, the maker and the co-hosts');
select is(pg_temp.choices('mia', 'weekly'), 'cole,hidden,lead,lead2,manager,mia,nophone,samlead,teamer', 'for a repeating event too');
select is(pg_temp.choices(who, 'on'), 'none', format('%s, who hosts nothing here, is offered nobody', who))
from unnest(array['ned', 'pendhost', 'guest', 'admin', 'stranger']) who;
select is(pg_temp.choices('cole', 'own_row'), 'none', 'the row of one date has no choices of its own');
select is(pg_temp.read('manager', format(
    'select string_agg(f.key, '','' order by f.key) from public.event_host_choices(%L) c join fx f on f.id = c.id', pg_temp.fx('g'))),
  'lead,lead2,manager,samlead,teamer', 'for a new event: the leaders and everyone with Manage calendar, the person adding it among them');
select is(coalesce(pg_temp.read('cole', format('select string_agg(c.id::text, '','') from public.event_host_choices(%L) c', pg_temp.fx('g'))), 'none'),
  'none', 'and nobody for someone who can add no event');
select is(coalesce(pg_temp.read('manager', format('select string_agg(c.id::text, '','') from public.event_host_choices(%L) c', pg_temp.fx('g2'))), 'none'),
  'none', 'nor for a group they can add none to');
select is(coalesce(pg_temp.read('stranger', format('select string_agg(c.id::text, '','') from public.event_host_choices(%L, %L) c', pg_temp.fx('g'), pg_temp.fx('on'))), 'none'),
  'none', 'another church reads no choices');

select is(pg_temp.try('cole', pg_temp.set_contact('on', who)), want, format('a host chooses %s: %s', who, want))
from (values ('lead', 'rows:1'), ('manager', 'rows:1'), ('teamer', 'rows:1'), ('mia', 'rows:1'), ('hidden', 'rows:1'),
             ('nophone', 'rows:1'), ('ned', '23514'), ('pendhost', '23514'), ('guest', '23514'), ('admin', '23514')) v(who, want);
select is(pg_temp.try('cole', pg_temp.set_contact('on', 'stranger')), '23503', 'someone in another church is refused');
select throws_ok(pg_temp.set_contact('on', 'ned'), '23514', null, 'the owner is refused the same choice');
select throws_ok(format(
    'insert into public.events (org_id, group_id, title, start_time, created_by, contact_profile_id) values (%L, %L, ''New'', now(), %L, %L)',
    pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('mia'), pg_temp.fx('ned')), '23514', null, 'and on a new event');

-- A pending person is offered in no host place.
update public.group_members set role = 'leader' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('pend');
insert into public.event_hosts (org_id, group_id, event_id, profile_id)
  values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('on_tomorrow'), pg_temp.fx('pendhost'));
select is(pg_temp.choices('cole', 'on_tomorrow'), 'cole,hidden,lead,lead2,manager,mia,nophone,samlead,teamer',
  'a pending leader and a pending co-host are not offered');
select is(pg_temp.try('cole', pg_temp.set_contact('on_tomorrow', who)), '23514', format('and %s, pending, is refused', who))
from unnest(array['pend', 'pendhost']) who;
update public.group_members set role = 'member' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('pend');
delete from public.event_hosts where event_id = pg_temp.fx('on_tomorrow') and profile_id = pg_temp.fx('pendhost');

update public.events set show_maker_as_host = false where id = pg_temp.fx('no_end');
select ok(pg_temp.choices('cole', 'no_end') like '%mia%', 'a maker who does not show as a host is still offered');
select is(pg_temp.try('cole', pg_temp.set_contact('no_end', 'mia')), 'rows:1', 'and can be chosen');

-- ── Ask for RSVPs on, on the day ────────────────────────────────────────────
select is(pg_temp.phone(who, 'on'), want, format('RSVPs on, %s: %s', who, want))
from (values
  ('going', '555-0100'), ('maybe', '555-0100'),
  -- An answer someone in the household gave is the person's own row.
  ('house', '555-0100'),
  ('cant', 'none'), ('noans', 'none'),
  -- A host, and the contact, by the same rule as anyone.
  ('mia', 'none'), ('lead', 'none'), ('cole', 'none'),
  ('pend', 'none'), ('guest', 'none'), ('stranger', 'none')
) v(who, want);
select isnt((select waiting_order from public.rsvps where event_id = pg_temp.fx('limited') and user_id = pg_temp.fx('waiter')), null,
  'the second Going answer waits');
select is(pg_temp.phone('going', 'limited'), '555-0100', 'Going with a spot reads the number');
select is(pg_temp.phone('waiter', 'limited'), 'none', 'the waiting list does not');

-- ── Ask for RSVPs off, on the day ───────────────────────────────────────────
select is(pg_temp.phone(who, 'off'), want, format('RSVPs off, %s: %s', who, want))
from (values
  ('ned', '555-0100'), ('noans', '555-0100'), ('cant', '555-0100'), ('cole', '555-0100'), ('mia', '555-0100'),
  ('admin', 'none'), ('guest', 'none'), ('pend', 'none'), ('stranger', 'none')
) v(who, want);
select throws_ok(format('set local role anon; select public.event_contact_phone(%L, %L)', pg_temp.fx('off'), pg_temp.today()),
  '42501', null, 'an anonymous caller is refused');
set local role none;
select ok(not has_function_privilege('anon', 'public.event_contact_reader(uuid, date)', 'execute')
  and not has_function_privilege('anon', 'public.event_host_choices(uuid, uuid)', 'execute'),
  'and runs neither of the other two');
select ok(not has_function_privilege('authenticated', 'public.event_contact_is_host(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.event_contact_follow_hosts()', 'execute')
  and not has_function_privilege('authenticated', 'public.events_contact_must_host()', 'execute'),
  'nobody signed in runs the internal ones');
select is(pg_temp.read('ned', format('select phone_mobile from public.event_contact_phone(%L, %L) as phone_mobile', pg_temp.fx('off'), pg_temp.today())),
  '555-0100', 'the mobile number, never the home or work one');

-- Turning the switch decides, not what was answered before.
select is(pg_temp.after('cole', format('update public.events set is_rsvp_enabled = false where id = %L', pg_temp.fx('on')),
    pg_temp.kept('on')), 'cole', 'turning "Ask for RSVPs" off keeps the contact');
update public.events set is_rsvp_enabled = false where id = pg_temp.fx('on');
select is(pg_temp.phone('cant', 'on'), '555-0100', 'off: a member who had answered Can''t go reads the number');
select is(pg_temp.phone('admin', 'on'), 'none', 'off: an earlier Going answer of someone outside the group counts for nothing');
update public.events set is_rsvp_enabled = true where id = pg_temp.fx('on');
select is(pg_temp.contact('on'), 'cole', 'turning it on again keeps the contact');
select is(pg_temp.phone('cant', 'on'), 'none', 'on again: Can''t go reads nothing');
update public.events set is_rsvp_enabled = true where id = pg_temp.fx('off');
select is(pg_temp.phone('ned', 'off'), 'none', 'turned on: a member with no answer reads nothing');
update public.events set is_rsvp_enabled = false where id = pg_temp.fx('off');

-- ── The day of the event ────────────────────────────────────────────────────
select is(pg_temp.phone(who, ev, days), want, format('%s on %s, %s day(s) from today: %s', who, ev, days, want))
from (values
  ('going', 'on_yesterday', -1, 'none'), ('going', 'on_tomorrow', 1, 'none'),
  ('ned', 'off_yesterday', -1, 'none'), ('ned', 'off_tomorrow', 1, 'none'),
  -- A day the event is not on is no day of the event.
  ('going', 'on', 1, 'none'), ('going', 'on', -1, 'none'), ('ned', 'off', 1, 'none'),
  -- Crossing midnight counts both days.
  ('ned', 'overnight', -1, '555-0100'), ('ned', 'overnight_ahead', 0, '555-0100'),
  ('ned', 'ended', -2, 'none'),
  ('ned', 'no_end', 0, '555-0100'), ('ned', 'no_end_yesterday', -1, 'none')
) v(who, ev, days, want);

-- The days are the church's, not the server's. A zone where it is still the
-- day the event started gives the number; one where the next day has begun
-- does not.
select pg_temp.event('zoned', now() - interval '10 hours', null, false);
update public.organizations set timezone = (
  select name from pg_timezone_names
  where name like 'Etc/GMT%' and extract(hour from now() at time zone name) between 11 and 22 order by name limit 1)
  where id = pg_temp.fx('org');
select is(pg_temp.read('ned', format('select public.event_contact_phone(%L, %L)', pg_temp.fx('zoned'),
    (select ((now() - interval '10 hours') at time zone o.timezone)::date from public.organizations o where o.id = pg_temp.fx('org')))),
  '555-0100', 'where the event started today, the number shows');
update public.organizations set timezone = (
  select name from pg_timezone_names
  where name like 'Etc/GMT%' and extract(hour from now() at time zone name) between 1 and 8 order by name limit 1)
  where id = pg_temp.fx('org');
select is(pg_temp.read('ned', format('select public.event_contact_phone(%L, %L)', pg_temp.fx('zoned'),
    (select ((now() - interval '10 hours') at time zone o.timezone)::date from public.organizations o where o.id = pg_temp.fx('org')))),
  null, 'where it started yesterday, it does not');
update public.organizations set timezone = 'America/New_York' where id = pg_temp.fx('org');

-- ── Repeating events ────────────────────────────────────────────────────────
-- An answer counts for its own date only: Going last week says nothing of today.
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
select pg_temp.fx('org'), pg_temp.fx('weekly'), pg_temp.fx(p), 'yes', pg_temp.today() - 7
from unnest(array['ned', 'cant']) p;
select is(pg_temp.phone(who, 'weekly', days), want, format('weekly, %s, %s day(s) from today: %s', who, days, want))
from (values
  ('going', 0, '555-0100'),
  -- Going for every date, on a date with no answer of its own.
  ('every', 0, '555-0100'),
  -- The date's own answer counts before the one for every date.
  ('cant', 0, 'none'),
  ('noans', 0, 'none'),
  -- Going on another date, and no answer or Can't go today.
  ('ned', 0, 'none'),
  ('every', 7, 'none'), ('every', -7, 'none'), ('every', 1, 'none')
) v(who, days, want);
select is(pg_temp.phone('every', 'weekly_limited'), 'none', 'with a limit, only the date''s own answer counts');
select is(pg_temp.phone(who, 'weekly_own'), want, format('a date saved on its own with RSVPs off, %s: %s', who, want))
from (values ('ned', '555-0100'), ('guest', 'none')) v(who, want);
select is(pg_temp.read('ned', format('select public.event_contact_phone(%L, %L)', pg_temp.fx('own_row'), pg_temp.today())),
  '555-0100', 'asked by the date''s own row, the whole event''s contact answers');
select is(pg_temp.phone('ned', 'weekly_moved', days), want, format('a date moved to tomorrow, %s day(s) from its own day: %s', days, want))
from (values (0, 'none')) v(days, want);
-- Yesterday's date of an hour-long weekly event, saved on its own to run past midnight.
select pg_temp.event('weekly_late', pg_temp.at(-8, '12:00'), pg_temp.at(-8, '13:00'), false, true);
insert into public.events (org_id, group_id, title, start_time, end_time, created_by, series_id, series_occurrence_date, is_rsvp_enabled)
  values (pg_temp.fx('org'), pg_temp.fx('g'), 'Late', pg_temp.at(-1, '22:00'), pg_temp.at(0, '01:00'), pg_temp.fx('mia'),
          pg_temp.fx('weekly_late'), pg_temp.at(-1, '12:00'), false);
select is(pg_temp.phone('ned', 'weekly_late', -1), '555-0100', 'a date saved on its own ends on the day its own end says');

-- ── Cancelled ───────────────────────────────────────────────────────────────
select is(pg_temp.phone('going', 'cancelled_on'), 'none', 'a cancelled event gives a Going answer no number');
select is(pg_temp.phone('ned', 'cancelled_off'), 'none', 'nor a member, with RSVPs off');
select is(pg_temp.phone('ned', 'weekly_date_off'), 'none', 'nor does one cancelled date');
select is(pg_temp.contact('cancelled_on') || '/' || pg_temp.contact('weekly_date_off'), 'cole/cole', 'each still names its contact');

-- ── The directory decides too ───────────────────────────────────────────────
update public.events set contact_profile_id = pg_temp.fx('hidden') where id in (pg_temp.fx('on'), pg_temp.fx('off'));
select is(pg_temp.phone(who, ev), 'none', format('a contact who is not listed, %s on %s: no number', who, ev))
from (values ('going', 'on'), ('hidden', 'on'), ('ned', 'off'), ('hidden', 'off'), ('lead', 'off')) v(who, ev);
select is(pg_temp.read('going', format('select public.event_contact_reader(%L, %L) = %L', pg_temp.fx('on'), pg_temp.today(), pg_temp.fx('hidden'))),
  'true', 'though the day and the answer hold');
select is(pg_temp.read('ned', format(
    'select count(*) = 1 from public.hidden_group_people() h where h.id = %L', pg_temp.fx('hidden'))),
  'true', 'they are still named to the group');
update public.profiles set is_unlisted = false where id = pg_temp.fx('hidden');
select is(pg_temp.phone('going', 'on') || '/' || pg_temp.phone('ned', 'off'), '555-0101/555-0101', 'listed again, the number shows');
update public.events set contact_profile_id = pg_temp.fx('nophone') where id in (pg_temp.fx('on'), pg_temp.fx('off'));
select is(pg_temp.phone('going', 'on') || '/' || pg_temp.phone('ned', 'off'), 'none/none', 'a contact with no mobile number gives none');
update public.events set contact_profile_id = null where id in (pg_temp.fx('on'), pg_temp.fx('off'));
select is(pg_temp.phone('going', 'on') || '/' || pg_temp.phone('ned', 'off'), 'none/none', 'and an event with no contact gives none');
update public.events set contact_profile_id = pg_temp.fx('cole') where id in (pg_temp.fx('on'), pg_temp.fx('off'));

-- ── The event loses a contact who stops hosting ─────────────────────────────
-- Someone else leaving changes nothing.
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('leaver');
delete from public.event_hosts where event_id = pg_temp.fx('on') and profile_id = pg_temp.fx('nophone');
select is(pg_temp.contact('on'), 'cole', 'another person leaving the group or the hosts leaves the contact');

delete from public.event_hosts where event_id = pg_temp.fx('on') and profile_id = pg_temp.fx('cole');
select is(pg_temp.contact('on'), 'none', 'a co-host who is removed is no longer the contact');
select is(pg_temp.contact('off'), 'cole', 'and stays the contact of the events they still co-host');
select is(pg_temp.phone('going', 'on'), 'none', 'so nobody reads a number there');

update public.events set contact_profile_id = pg_temp.fx('manager') where id = pg_temp.fx('on');
insert into public.event_hosts (org_id, group_id, event_id, profile_id)
  values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('off_tomorrow'), pg_temp.fx('manager'));
update public.events set contact_profile_id = pg_temp.fx('manager') where id = pg_temp.fx('off_tomorrow');
insert into public.event_hosts (org_id, group_id, event_id, profile_id)
  values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('off_yesterday'), pg_temp.fx('manager'));
update public.events set contact_profile_id = pg_temp.fx('manager') where id = pg_temp.fx('off_yesterday');
delete from public.event_hosts where event_id = pg_temp.fx('off_yesterday') and profile_id = pg_temp.fx('manager');
select is(pg_temp.contact('off_yesterday'), 'manager', 'a co-host who is removed stays the contact while they host another way');
delete from public.group_member_permissions where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('manager');
select is(pg_temp.contact('on'), 'none', 'someone whose Manage calendar is taken away is no longer the contact');
select is(pg_temp.contact('off_tomorrow'), 'manager', 'unless they co-host the event');

update public.events set contact_profile_id = pg_temp.fx('teamer') where id in (pg_temp.fx('on'), pg_temp.fx('off_yesterday'));
delete from public.team_permissions where team_id = pg_temp.fx('team');
select is(pg_temp.contact('on') || '/' || pg_temp.contact('off_yesterday'), 'none/none', 'a team that loses Manage calendar takes its people''s events with it');
insert into public.team_permissions (org_id, team_id, group_id, permission) values (pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx('g'), 'calendar');
update public.events set contact_profile_id = pg_temp.fx('teamer') where id = pg_temp.fx('on');
delete from public.team_members where team_id = pg_temp.fx('team') and profile_id = pg_temp.fx('teamer');
select is(pg_temp.contact('on'), 'none', 'so does leaving that team');

update public.events set contact_profile_id = pg_temp.fx('lead2') where id = pg_temp.fx('on');
update public.group_members set role = 'member' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('lead2');
select is(pg_temp.contact('on'), 'none', 'a leader made a member is no longer the contact');

update public.events set contact_profile_id = pg_temp.fx('mia') where id = pg_temp.fx('on');
update public.events set created_by = pg_temp.fx('lead') where id = pg_temp.fx('on');
select is(pg_temp.contact('on'), 'none', 'nor is the maker once the event is another person''s');
update public.events set created_by = pg_temp.fx('mia') where id = pg_temp.fx('on');

update public.events set contact_profile_id = pg_temp.fx('hidden') where id = pg_temp.fx('on');
update public.profiles set role = 'pending' where id = pg_temp.fx('hidden');
select is(pg_temp.contact('on'), 'none', 'nor someone moved to pending');
update public.profiles set role = 'member' where id = pg_temp.fx('hidden');
select is(pg_temp.contact('on'), 'none', 'and approving them again does not bring it back');

delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('cole');
select is(pg_temp.contact('off') || '/' || pg_temp.contact('weekly'), 'none/none', 'leaving the group clears every event of theirs');

update public.events set contact_profile_id = pg_temp.fx('lead') where id = pg_temp.fx('on');
select lives_ok(format('select public.delete_person(%L, %L)', pg_temp.fx('lead'), pg_temp.fx('org')), 'the contact deletes their account');
select is(pg_temp.contact('on'), 'none', 'and the event has no contact');

-- Leaving the group with no co-host place to lose: a leader, then the maker.
update public.group_members set role = 'leader' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('ned');
update public.events set contact_profile_id = pg_temp.fx('ned') where id = pg_temp.fx('no_end');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('ned');
select is(pg_temp.contact('no_end'), 'none', 'a leader who leaves the group is no longer the contact');
update public.events set contact_profile_id = pg_temp.fx('mia') where id = pg_temp.fx('no_end');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('mia');
select is(pg_temp.contact('no_end'), 'none', 'nor is the maker who leaves it');

update public.events set contact_profile_id = pg_temp.fx('mia') where id = pg_temp.fx('away');
update public.events set group_id = pg_temp.fx('g2') where id = pg_temp.fx('away');
select is(pg_temp.contact('away'), 'none', 'an event moved to a group its contact hosts nothing in has no contact');
update public.events set group_id = pg_temp.fx('g3') where id = pg_temp.fx('away');
update public.events set contact_profile_id = pg_temp.fx('mia') where id = pg_temp.fx('away');
select lives_ok(format('delete from public.groups where id = %L', pg_temp.fx('g3')), 'a group whose event has a contact is still deleted');

-- ── Linking an account keeps the contact ────────────────────────────────────
insert into public.event_hosts (org_id, group_id, event_id, profile_id)
  values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('on'), pg_temp.fx('sam'));
update public.events set contact_profile_id = pg_temp.fx('sam') where id = pg_temp.fx('on');
update public.events set contact_profile_id = pg_temp.fx('samlead') where id = pg_temp.fx('off');
insert into public.member_account_requests (org_id, kind, member_id, account_id, group_id, token_hash, expires_at, armed_at) values
  (pg_temp.fx('org'), 'link', pg_temp.fx('sam'), pg_temp.fx('acct'), pg_temp.fx('g'),
   encode(extensions.digest('there-link', 'sha256'), 'hex'), now() + interval '1 day', now()),
  (pg_temp.fx('org'), 'link', pg_temp.fx('samlead'), pg_temp.fx('acct2'), pg_temp.fx('g'),
   encode(extensions.digest('there-link-2', 'sha256'), 'hex'), now() + interval '1 day', now());
select pg_temp.enter(pg_temp.fx('acct'));
select lives_ok(format('select * from public.member_without_account_link_confirm(%L)', encode(extensions.digest('there-link', 'sha256'), 'hex')),
  'a member without an account who is the contact is linked');
set local role none;
select is(pg_temp.contact('on'), 'acct', 'and their account is the contact, as it is the co-host');
-- The account was already a member, so it does not take the leader's place.
select pg_temp.enter(pg_temp.fx('acct2'));
select lives_ok(format('select * from public.member_without_account_link_confirm(%L)', encode(extensions.digest('there-link-2', 'sha256'), 'hex')),
  'a link whose account does not become a host still completes');
set local role none;
select is(pg_temp.contact('off'), 'none', 'and leaves the event with no contact');

select * from finish();
rollback;
