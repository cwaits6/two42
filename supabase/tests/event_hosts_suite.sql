-- Event hosts suite: a co-host edits one event and every date of it, and
-- nothing else; only the person who made it and calendar managers delete it or
-- change its co-hosts; a co-host can't turn themselves into the maker; leaving
-- the group ends it; rows stay inside their church and group; and only the
-- maker chooses whether they show as a host, which changes none of the above.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_hosts_suite.sql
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

-- rows:<n> or the SQLSTATE; the write is always undone.
create function pg_temp.try(_who uuid, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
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

create function pg_temp.ask(_who uuid, _event uuid) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  r := public.can_manage_event(_event) || '/' || public.can_delete_event(_event);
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

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Mia made the events and holds no permission. Cole co-hosts the supper and the
-- weekly study. Gone made and Left co-hosted an event before leaving the group.
do $$
declare
  _org uuid; _other uuid; _g uuid; _g2 uuid; _og uuid; k text;
begin
  insert into public.organizations (name) values ('Host Church') returning id into _org;
  insert into public.organizations (name) values ('Other Host Church') returning id into _other;
  insert into public.groups (org_id, name) values (_org, 'Hosts') returning id into _g;
  insert into public.groups (org_id, name) values (_org, 'Elsewhere') returning id into _g2;
  insert into public.groups (org_id, name) values (_other, 'Other hosts') returning id into _og;
  insert into fx values ('org', _org), ('other', _other), ('g', _g), ('g2', _g2), ('og', _og);
  foreach k in array array['lead', 'manager', 'mia', 'cole', 'ned', 'gone', 'left', 'pending', 'elsewhere'] loop
    insert into fx values (k, pg_temp.new_person(_org, k || '@hosts.test'));
  end loop;
  insert into fx values ('stranger', pg_temp.new_person(_other, 'stranger@hosts.test'));
  -- Signing up can put a person in a group; only the ones below count here.
  delete from public.group_members where org_id in (_org, _other);

  insert into public.group_members (org_id, group_id, profile_id, role)
  select _org, _g, pg_temp.fx(p), case when p = 'lead' then 'leader' else 'member' end
  from unnest(array['lead', 'manager', 'mia', 'cole', 'ned', 'gone', 'left', 'pending']) p;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (_org, _g2, pg_temp.fx('elsewhere'), 'leader'),
    -- In both groups, with the calendar permission in the first only.
    (_org, _g2, pg_temp.fx('manager'), 'member'),
    (_other, _og, pg_temp.fx('stranger'), 'leader');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (_org, _g, pg_temp.fx('manager'), 'calendar');
end $$;

insert into fx values
  ('supper', gen_random_uuid()), ('study', gen_random_uuid()), ('moved', gen_random_uuid()),
  ('picnic', gen_random_uuid()), ('old', gen_random_uuid()), ('waiting', gen_random_uuid());
insert into public.events (id, org_id, group_id, title, start_time, created_by, recurrence_frequency, recurrence_end_mode) values
  (pg_temp.fx('supper'), pg_temp.fx('org'), pg_temp.fx('g'), 'Supper', '2027-01-05 19:00+00', pg_temp.fx('mia'), null, null),
  (pg_temp.fx('study'), pg_temp.fx('org'), pg_temp.fx('g'), 'Study', '2027-01-06 19:00+00', pg_temp.fx('mia'), 'weekly', 'never'),
  (pg_temp.fx('picnic'), pg_temp.fx('org'), pg_temp.fx('g'), 'Picnic', '2027-01-07 19:00+00', pg_temp.fx('ned'), null, null),
  (pg_temp.fx('old'), pg_temp.fx('org'), pg_temp.fx('g'), 'Old', '2027-01-08 19:00+00', pg_temp.fx('gone'), null, null),
  (pg_temp.fx('waiting'), pg_temp.fx('org'), pg_temp.fx('g'), 'Waiting', '2027-01-09 19:00+00', pg_temp.fx('pending'), null, null);
-- Cole edited this date, so its created_by is Cole.
insert into public.events (id, org_id, group_id, title, start_time, created_by, series_id, series_occurrence_date)
  values (pg_temp.fx('moved'), pg_temp.fx('org'), pg_temp.fx('g'), 'Study', '2027-01-13 20:00+00', pg_temp.fx('cole'),
          pg_temp.fx('study'), '2027-01-13 19:00+00');
insert into public.event_hosts (org_id, group_id, event_id, profile_id)
select pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx(e), pg_temp.fx(p)
from (values ('supper', 'cole'), ('study', 'cole'), ('old', 'left'), ('waiting', 'pending')) v(e, p);
delete from public.group_members
  where group_id = pg_temp.fx('g') and profile_id in (pg_temp.fx('gone'), pg_temp.fx('left'));
update public.profiles set role = 'pending' where id = pg_temp.fx('pending');

create function pg_temp.retitle(_event text) returns text language sql stable as $$
  select format('update public.events set title = ''Changed'' where id = %L', pg_temp.fx(_event));
$$;
create function pg_temp.del(_event text) returns text language sql stable as $$
  select format('delete from public.events where id = %L', pg_temp.fx(_event));
$$;
create function pg_temp.one_date(_series text, _cancelled boolean) returns text language sql stable as $$
  select format('insert into public.events (org_id, group_id, title, start_time, created_by, series_id, series_occurrence_date, is_cancelled)
    values (%L, %L, ''One date'', ''2027-01-20 19:00+00'', auth.uid(), %L, ''2027-01-20 19:00+00'', %L)',
    pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx(_series), _cancelled);
$$;
create function pg_temp.host(_event text, _who text) returns text language sql stable as $$
  select format('insert into public.event_hosts (event_id, group_id, profile_id, org_id) values (%L, %L, %L, %L)',
    pg_temp.fx(_event), pg_temp.fx('g'), pg_temp.fx(_who), pg_temp.fx('org'));
$$;
create function pg_temp.unhost(_event text, _who text) returns text language sql stable as $$
  select format('delete from public.event_hosts where event_id = %L and profile_id = %L', pg_temp.fx(_event), pg_temp.fx(_who));
$$;
create function pg_temp.set_event(_event text, _set text) returns text language sql stable as $$
  select format('update public.events set %s where id = %L', _set, pg_temp.fx(_event));
$$;

-- ── The two checks: manage/delete ───────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx(who), pg_temp.fx(ev)), want, format('%s on %s: manage/delete is %s', who, ev, want))
from (values
  ('lead', 'supper', 'true/true'), ('manager', 'supper', 'true/true'), ('mia', 'supper', 'true/true'),
  ('cole', 'supper', 'true/false'), ('ned', 'supper', 'false/false'),
  ('mia', 'study', 'true/true'), ('cole', 'study', 'true/false'),
  ('mia', 'moved', 'true/true'), ('cole', 'moved', 'true/false'), ('ned', 'moved', 'false/false'),
  ('cole', 'picnic', 'false/false'), ('mia', 'picnic', 'false/false'),
  ('gone', 'old', 'false/false'), ('left', 'old', 'false/false'),
  ('pending', 'waiting', 'false/false'),
  ('elsewhere', 'supper', 'false/false'), ('stranger', 'supper', 'false/false')
) v(who, ev, want);

select ok(not has_function_privilege('anon', 'public.can_manage_event(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.can_delete_event(uuid)', 'execute'),
  'an anonymous caller runs neither check');

-- ── Editing ─────────────────────────────────────────────────────────────────
select is(pg_temp.try(pg_temp.fx(who), pg_temp.retitle(ev)), want, format('%s edits %s: %s', who, ev, want))
from (values
  ('cole', 'supper', 'rows:1'), ('cole', 'study', 'rows:1'), ('cole', 'moved', 'rows:1'),
  ('mia', 'supper', 'rows:1'), ('mia', 'moved', 'rows:1'), ('manager', 'supper', 'rows:1'), ('lead', 'supper', 'rows:1'),
  ('cole', 'picnic', 'rows:0'), ('ned', 'supper', 'rows:0'), ('gone', 'old', 'rows:0'), ('left', 'old', 'rows:0'),
  ('pending', 'waiting', 'rows:0'), ('elsewhere', 'supper', 'rows:0'), ('stranger', 'supper', 'rows:0')
) v(who, ev, want);

select is(pg_temp.try(pg_temp.fx(who), pg_temp.one_date(ev, false)), want, format('%s saves one date of %s: %s', who, ev, want))
from (values
  ('cole', 'study', 'rows:1'), ('mia', 'study', 'rows:1'), ('manager', 'study', 'rows:1'),
  ('ned', 'study', '42501'), ('stranger', 'study', '42501'),
  -- Cole edited this date, so without the root rule Cole would pass as its maker.
  ('cole', 'moved', '42501')
) v(who, ev, want);

select is(pg_temp.try(pg_temp.fx('cole'), format(
    'insert into public.events (org_id, group_id, title, start_time, created_by) values (%L, %L, ''New'', now(), auth.uid())',
    pg_temp.fx('org'), pg_temp.fx('g'))), '42501', 'a co-host adds no new event');
select is(pg_temp.try(pg_temp.fx('manager'), format(
    'insert into public.events (org_id, group_id, title, start_time, created_by) values (%L, %L, ''New'', now(), auth.uid())',
    pg_temp.fx('org'), pg_temp.fx('g'))), 'rows:1', 'a calendar manager still adds one');
select is(pg_temp.try(pg_temp.fx('cole'), format(
    'insert into public.events (org_id, group_id, title, start_time, series_id) values (%L, %L, ''Extra'', now(), %L)',
    pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('study'))), '42501', 'a co-host adds no date the series does not have');

-- ── Deleting ────────────────────────────────────────────────────────────────
select is(pg_temp.try(pg_temp.fx(who), pg_temp.del(ev)), want, format('%s deletes %s: %s', who, ev, want))
from (values
  ('cole', 'supper', 'rows:0'), ('cole', 'study', 'rows:0'), ('cole', 'moved', 'rows:0'), ('ned', 'supper', 'rows:0'),
  ('gone', 'old', 'rows:0'), ('stranger', 'supper', 'rows:0'),
  ('mia', 'supper', 'rows:1'), ('mia', 'study', 'rows:1'), ('manager', 'supper', 'rows:1'), ('lead', 'supper', 'rows:1')
) v(who, ev, want);
select is(pg_temp.try(pg_temp.fx(who), pg_temp.one_date('study', true)), want, format('%s deletes one date: %s', who, want))
from (values ('cole', '42501'), ('mia', 'rows:1'), ('manager', 'rows:1')) v(who, want);
select is(pg_temp.try(pg_temp.fx(who), pg_temp.set_event('moved', 'is_cancelled = true')), want, format('%s deletes a moved date: %s', who, want))
from (values ('cole', '42501'), ('mia', 'rows:1'), ('manager', 'rows:1')) v(who, want);
update public.events set is_cancelled = true where id = pg_temp.fx('moved');
select is(pg_temp.try(pg_temp.fx(who), pg_temp.set_event('moved', 'is_cancelled = false')), want, format('%s restores a deleted date: %s', who, want))
from (values ('cole', 'rows:0'), ('mia', 'rows:1'), ('manager', 'rows:1')) v(who, want);
update public.events set is_cancelled = false where id = pg_temp.fx('moved');

-- ── What a host can't rewrite ───────────────────────────────────────────────
select is(pg_temp.try(pg_temp.fx(who), pg_temp.set_event(ev, setting)), want, format('%s sets %s on %s: %s', who, setting, ev, want))
from (values
  ('cole', 'supper', format('created_by = %L', pg_temp.fx('cole')), '42501'),
  ('cole', 'supper', 'created_by = null', '42501'),
  ('mia', 'supper', format('created_by = %L', pg_temp.fx('ned')), '42501'),
  ('manager', 'supper', format('created_by = %L', pg_temp.fx('ned')), 'rows:1'),
  ('cole', 'moved', 'series_occurrence_date = ''2027-01-27 19:00+00''', '42501'),
  ('cole', 'moved', format('series_id = %L', pg_temp.fx('picnic')), '42501'),
  ('cole', 'study', 'recurrence_end_mode = ''until'', recurrence_until = ''2027-01-07''', '42501'),
  ('cole', 'study', 'recurrence_frequency = null', '42501'),
  ('mia', 'study', 'recurrence_end_mode = ''until'', recurrence_until = ''2027-01-07''', 'rows:1'),
  -- They hold the permission here but not in the group they would move it to.
  ('manager', 'picnic', format('group_id = %L', pg_temp.fx('g2')), '42501')
) v(who, ev, setting, want);

-- ── Co-hosts ────────────────────────────────────────────────────────────────
select is(pg_temp.try(pg_temp.fx(who), pg_temp.host(ev, added)), want, format('%s adds %s to %s: %s', who, added, ev, want))
from (values
  ('mia', 'supper', 'ned', 'rows:1'), ('manager', 'supper', 'ned', 'rows:1'), ('lead', 'study', 'ned', 'rows:1'),
  ('cole', 'supper', 'ned', '42501'), ('ned', 'supper', 'ned', '42501'), ('gone', 'old', 'ned', '42501'),
  ('stranger', 'supper', 'ned', '42501'),
  ('mia', 'supper', 'cole', '23505'),
  ('mia', 'supper', 'mia', '42501'),
  ('mia', 'supper', 'elsewhere', '23503'),
  ('mia', 'supper', 'stranger', '23503'),
  ('mia', 'moved', 'ned', '42501')
) v(who, ev, added, want);
select is(pg_temp.try(pg_temp.fx(who), pg_temp.unhost('supper', 'cole')), want, format('%s removes a co-host: %s', who, want))
from (values ('mia', 'rows:1'), ('manager', 'rows:1'), ('lead', 'rows:1'),
  ('cole', 'rows:0'), ('ned', 'rows:0'), ('stranger', 'rows:0')) v(who, want);
select is(pg_temp.try(pg_temp.fx('mia'), format('update public.event_hosts set profile_id = %L where event_id = %L',
  pg_temp.fx('ned'), pg_temp.fx('supper'))), '42501', 'no one edits a co-host row');

create function pg_temp.sees(_who uuid) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform pg_temp.enter(_who);
  select count(*) into n from public.event_hosts;
  set local role none;
  return n;
end $$;
select is(pg_temp.sees(pg_temp.fx(who)), want::bigint, format('%s reads %s co-host rows', who, want))
from (values ('ned', 3), ('elsewhere', 0), ('stranger', 0), ('left', 0), ('pending', 0)) v(who, want);

-- ── Whether the maker shows as a host ───────────────────────────────────────
-- rows:<n>/<the setting> once _sql has run as _who, or the SQLSTATE; the write is always undone.
create function pg_temp.shown_after(_who uuid, _sql text, _event uuid) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql;
    get diagnostics n = row_count;
    set local role none;
    r := 'rows:' || n || '/' || coalesce((select show_maker_as_host::text from public.events where id = _event), 'no row');
    raise exception using errcode = 'P0U01';
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;
create function pg_temp.add(_id uuid, _maker text, _more jsonb) returns text language sql stable as $$
  select format('select public.event_add(%L)', jsonb_build_object('id', _id, 'group_id', pg_temp.fx('g'), 'title', 'Added',
    'start_time', '2027-02-01 19:00+00', 'created_by', pg_temp.fx(_maker)) || _more);
$$;
create function pg_temp.act(_event text, _date text, _change jsonb) returns text language sql stable as $$
  select format('select * from public.event_act(''change'', %L, %L, %L, null, gen_random_uuid(), false)',
    pg_temp.fx(_event), _date, _change);
$$;
insert into fx values ('added', gen_random_uuid());

select is((select bool_and(show_maker_as_host) from public.events where org_id = pg_temp.fx('org')), true,
  'an event made before the setting shows its maker');
select is(pg_temp.shown_after(pg_temp.fx('manager'), pg_temp.add(pg_temp.fx('added'), 'manager', '{}'), pg_temp.fx('added')),
  'rows:1/true', 'an event added without the setting, as an installed app adds it, shows its maker');
select is(pg_temp.shown_after(pg_temp.fx('manager'), pg_temp.add(pg_temp.fx('added'), 'manager', '{"show_maker_as_host": false}'), pg_temp.fx('added')),
  'rows:1/false', 'the person who adds an event can add it with the setting off');
select is(pg_temp.shown_after(pg_temp.fx('manager'), pg_temp.add(pg_temp.fx('added'), 'mia', '{"show_maker_as_host": false}'), pg_temp.fx('added')),
  '42501', 'no one adds an event with the setting off for another person');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.set_event('supper', 'show_maker_as_host = false'), pg_temp.fx('supper')),
  'rows:1/false', 'the maker turns the setting off with no calendar permission');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.act('study', null, '{"start_time": "2027-01-06 20:00+00", "show_maker_as_host": false}'), pg_temp.fx('study')),
  'rows:1/false', 'and with a change of time to every date');

-- From here Mia shows on neither event.
update public.events set show_maker_as_host = false where id in (pg_temp.fx('supper'), pg_temp.fx('study'));

select is(pg_temp.ask(pg_temp.fx(who), pg_temp.fx('supper')), want, format('with the setting off, %s on supper: manage/delete is still %s', who, want))
from (values ('mia', 'true/true'), ('cole', 'true/false'), ('ned', 'false/false')) v(who, want);
select is(pg_temp.try(pg_temp.fx('mia'), pg_temp.host('supper', 'ned')), 'rows:1', 'with the setting off, the maker still adds a co-host');
select is(pg_temp.try(pg_temp.fx('mia'), pg_temp.del('supper')), 'rows:1', 'and still deletes the event');

select is(pg_temp.shown_after(pg_temp.fx(who), pg_temp.set_event('supper', 'show_maker_as_host = true'), pg_temp.fx('supper')),
  want, format('%s sets the maker''s setting: %s', who, want))
from (values ('lead', '42501'), ('manager', '42501'), ('cole', '42501'), ('ned', 'rows:0/false'), ('stranger', 'rows:0/false'),
  ('mia', 'rows:1/true')) v(who, want);
select is(pg_temp.shown_after(pg_temp.fx(who), pg_temp.act('supper', null, '{"title": "Changed", "show_maker_as_host": true}'), pg_temp.fx('supper')),
  want, format('%s sets it with a change: %s', who, want))
from (values ('lead', '42501'), ('manager', '42501'), ('cole', '42501'), ('mia', 'rows:1/true')) v(who, want);
select is(pg_temp.shown_after(pg_temp.fx(who), pg_temp.add(pg_temp.fx('supper'), 'mia', '{"show_maker_as_host": true}'), pg_temp.fx('supper')),
  '42501', format('%s sets it by adding the event again: 42501', who))
from (values ('lead'), ('manager')) v(who);

select is(pg_temp.shown_after(pg_temp.fx(who), pg_temp.retitle('supper'), pg_temp.fx('supper')), 'rows:1/false',
  format('%s saves a new title and the setting stays off', who))
from (values ('lead'), ('manager'), ('cole'), ('mia')) v(who);
select is(pg_temp.shown_after(pg_temp.fx('lead'), pg_temp.act('supper', null, '{"title": "Changed", "start_time": "2027-01-05 20:00+00"}'), pg_temp.fx('supper')),
  'rows:1/false', 'a change that leaves the setting out leaves it as it was');
select is(pg_temp.shown_after(pg_temp.fx('cole'), pg_temp.set_event('supper',
    'title = ''Changed'', description = null, location = ''Hall'', is_rsvp_enabled = true, show_attendee_list = true, reminder_days_before = 1'),
  pg_temp.fx('supper')), 'rows:1/false', 'a save of the columns an installed app sends leaves it as it was');

-- A repeating event has one setting, on its own row.
select is((select r.show_maker_as_host from public.events d join public.events r on r.id = d.series_id where d.id = pg_temp.fx('moved')),
  false, 'a date another person saved on its own follows the whole event');
select is(pg_temp.shown_after(pg_temp.fx(who), pg_temp.set_event('moved', 'show_maker_as_host = false'), pg_temp.fx('moved')),
  '42501', format('%s sets it on one date: 42501', who))
from (values ('mia'), ('cole'), ('manager')) v(who);
select is(pg_temp.try(pg_temp.fx('mia'), format(
    'insert into public.events (org_id, group_id, title, start_time, created_by, series_id, series_occurrence_date, show_maker_as_host)
     values (%L, %L, ''One date'', ''2027-01-20 19:00+00'', auth.uid(), %L, ''2027-01-20 19:00+00'', false)',
    pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('study'))), '42501', 'the maker saves no date of their own with it off');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.act('study', '2027-01-20', '{"title": "Changed", "show_maker_as_host": true}'), pg_temp.fx('study')),
  '22023', 'a change to one date refuses the setting');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.act('study', '2027-01-20', '{"title": "Changed"}'), pg_temp.fx('study')),
  'rows:1/false', 'and a change to one date leaves the whole event''s as it was');

-- The choice is the maker's own.
select is(pg_temp.shown_after(pg_temp.fx('manager'), pg_temp.set_event('supper', format('created_by = %L', pg_temp.fx('ned'))), pg_temp.fx('supper')),
  'rows:1/true', 'a new maker shows: the choice does not pass to another person');
select is(pg_temp.shown_after(pg_temp.fx('manager'), pg_temp.set_event('supper', 'created_by = auth.uid(), show_maker_as_host = false'), pg_temp.fx('supper')),
  'rows:1/true', 'and no one takes an event over with the setting off');
select ok(not has_function_privilege('anon', 'public.events_maker_shown_guard()', 'execute'), 'an anonymous caller does not run the guard');

-- ── Removal and leaving end it at once ──────────────────────────────────────
select is((select count(*)::int from public.event_hosts where profile_id = pg_temp.fx('left')), 0,
  'leaving the group removes the co-host row');
delete from public.event_hosts where event_id = pg_temp.fx('supper') and profile_id = pg_temp.fx('cole');
select is(pg_temp.try(pg_temp.fx('cole'), pg_temp.retitle('supper')), 'rows:0', 'a removed co-host edits nothing');
select is(pg_temp.try(pg_temp.fx('cole'), pg_temp.retitle('study')), 'rows:1', 'and still edits the event they co-host');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('mia');
select is(pg_temp.try(pg_temp.fx('mia'), pg_temp.retitle('supper')), 'rows:0', 'the maker edits nothing once they leave the group');
select is((select created_by from public.events where id = pg_temp.fx('supper')), pg_temp.fx('mia'), 'and stays the maker on record');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.set_event('supper', 'show_maker_as_host = true'), pg_temp.fx('supper')),
  'rows:0/false', 'and their setting stays as they left it');
insert into public.group_members (org_id, group_id, profile_id, role) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('mia'), 'member');
select is(pg_temp.shown_after(pg_temp.fx('mia'), pg_temp.set_event('supper', 'show_maker_as_host = true'), pg_temp.fx('supper')),
  'rows:1/true', 'back in the group, they change it again');

delete from public.events where id = pg_temp.fx('study');
select is((select count(*)::int from public.event_hosts where event_id = pg_temp.fx('study')), 0,
  'deleting the event takes its co-hosts with it');

select * from finish();
rollback;
