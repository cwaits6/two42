-- Cover photo suite: who can write and read an event's cover photo and its
-- description, in the event's columns and in Storage; what the columns accept;
-- that an edit from an app version from before them keeps all three; and that
-- every file an event stops using is listed for removal, and no other file is.
--
-- Mia makes the events, Cole co-hosts them, Lee leads the group, Ned is a
-- member who hosts nothing, Gus leads another group and Sue is in another
-- church.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_cover_photo_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated, service_role;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- Runs one statement as a person: the rows it touched, or the SQLSTATE.
create function pg_temp.wrote(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform set_config('request.headers', '{"x-two42-cancelled-events": "1"}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := n::text;
  exception when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.asked(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.headers', '{"x-two42-cancelled-events": "1"}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql into r;
  exception when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- A write as the table's owner: 'ok' or the SQLSTATE. Used for the checks, which bind everyone.
create function pg_temp.owner_wrote(_sql text) returns text language plpgsql as $$
begin
  execute _sql;
  return 'ok';
exception when others then return sqlstate;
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

do $$
declare _org uuid; _other uuid; _g uuid; _g2 uuid; _g3 uuid; _og uuid; k text;
begin
  insert into public.organizations (name) values ('Cover Photo Church') returning id into _org;
  insert into public.organizations (name) values ('Other Cover Photo Church') returning id into _other;
  insert into public.groups (org_id, name) values (_org, 'Hosts') returning id into _g;
  insert into public.groups (org_id, name) values (_org, 'Elsewhere') returning id into _g2;
  insert into public.groups (org_id, name) values (_org, 'Going away') returning id into _g3;
  insert into public.groups (org_id, name) values (_other, 'Other hosts') returning id into _og;
  insert into fx values ('org', _org), ('other', _other), ('g', _g), ('g2', _g2), ('g3', _g3), ('og', _og);
  foreach k in array array['mia', 'cole', 'lee', 'ned', 'gus'] loop
    insert into fx values (k, pg_temp.new_person(_org, k || '@cover.test'));
  end loop;
  insert into fx values ('sue', pg_temp.new_person(_other, 'sue@cover.test'));
  -- Signing up can put a person in a group; only the ones below count here.
  delete from public.group_members where org_id in (_org, _other);
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (_org, _g, pg_temp.fx('mia'), 'member'), (_org, _g, pg_temp.fx('cole'), 'member'),
    (_org, _g, pg_temp.fx('lee'), 'leader'), (_org, _g, pg_temp.fx('ned'), 'member'),
    (_org, _g2, pg_temp.fx('gus'), 'leader'), (_org, _g3, pg_temp.fx('lee'), 'leader'),
    (_other, _og, pg_temp.fx('sue'), 'leader');
end $$;

create function pg_temp.event(_name text, _weekly boolean default false, _group text default 'g', _org text default 'org')
  returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into fx values (_name, _id);
  insert into public.events (id, org_id, group_id, title, start_time, end_time, created_by,
                             recurrence_frequency, recurrence_end_mode)
    values (_id, pg_temp.fx(_org), pg_temp.fx(_group), _name, '2031-05-10 17:00+00', '2031-05-10 18:00+00',
            pg_temp.fx(case when _group = 'g' then 'mia' when _org = 'other' then 'sue' else 'lee' end),
            case when _weekly then 'weekly' end, case when _weekly then 'never' end);
  if _group = 'g' then
    insert into public.event_hosts (org_id, group_id, event_id, profile_id)
      values (pg_temp.fx(_org), pg_temp.fx(_group), _id, pg_temp.fx('cole'));
  end if;
end $$;

create function pg_temp.key(_event text, _file text, _org text default 'org') returns text language sql stable as $$
  select pg_temp.fx(_org) || '/events/' || pg_temp.fx(_event) || '/' || _file || '.jpg';
$$;
create function pg_temp.url(_event text, _file text) returns text language sql stable as $$
  select 'http://127.0.0.1:54321/storage/v1/object/public/event-images/' || pg_temp.key(_event, _file);
$$;
create function pg_temp.store(_event text, _file text, _created timestamptz default clock_timestamp(), _org text default 'org')
  returns void language sql as $$
  insert into storage.objects (bucket_id, name, created_at) values ('event-images', pg_temp.key(_event, _file, _org), _created);
$$;
create function pg_temp.set_photo(_event text, _file text, _shape text default 'wide', _description text default null)
  returns text language sql stable as $$
  select format('update public.events set cover_photo_url = %L, cover_photo_shape = %L, cover_photo_description = %L where id = %L',
    pg_temp.url(_event, _file), _shape, _description, pg_temp.fx(_event));
$$;
create function pg_temp.photo(_event text) returns text language sql stable as $$
  select concat_ws('|', split_part(split_part(cover_photo_url, '/', 12), '.', 1), cover_photo_shape, cover_photo_description)
  from public.events where id = pg_temp.fx(_event);
$$;
-- The files of an event waiting to be removed, by name.
create function pg_temp.queued(_event text) returns text language sql stable as $$
  select coalesce(string_agg(split_part(split_part(object_key, '/', 4), '.', 1), ',' order by object_key), '')
  from public.storage_cleanup_pending
  where bucket = 'event-images' and org_id = pg_temp.fx('org')
    and object_key like pg_temp.fx('org') || '/events/' || pg_temp.fx(_event) || '/%';
$$;

-- ── Who writes it ───────────────────────────────────────────────────────────
select pg_temp.event('picnic');
create function pg_temp.upload(_who text, _event text, _file text) returns text language sql as $$
  select pg_temp.wrote(_who, format('insert into storage.objects (bucket_id, name, owner, owner_id) values (''event-images'', %L, %L, %L)',
    pg_temp.key(_event, _file), pg_temp.fx(_who), pg_temp.fx(_who)::text));
$$;

select is(pg_temp.upload('mia', 'picnic', 'a'), '1', 'the person who made the event stores a photo in its folder');
select is(pg_temp.upload('cole', 'picnic', 'b'), '1', 'so does a co-host');
select is(pg_temp.upload('ned', 'picnic', 'x'), '42501', 'a member who is not a host does not');
select is(pg_temp.upload('gus', 'picnic', 'x'), '42501', 'nor does a leader of another group');
select is(pg_temp.upload('sue', 'picnic', 'x'), '42501', 'nor does someone from another church');

select is(pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'a', 'card', 'Bring a chair')), '1', 'the person who made the event saves its photo, shape and description');
select is(pg_temp.photo('picnic'), 'a|card|Bring a chair', 'and all three are stored');
select is(pg_temp.wrote('cole', pg_temp.set_photo('picnic', 'b', 'wide', 'A field')), '1', 'a co-host changes all three');
select is(pg_temp.photo('picnic'), 'b|wide|A field', 'and the change is stored');
select is(pg_temp.wrote('ned', pg_temp.set_photo('picnic', 'a')), '0', 'a member who is not a host changes nothing');
select is(pg_temp.wrote('gus', pg_temp.set_photo('picnic', 'a')), '0', 'nor does a leader of another group');
select is(pg_temp.wrote('sue', pg_temp.set_photo('picnic', 'a')), '0', 'nor does someone from another church');
select is(pg_temp.wrote('ned', format('update public.events set cover_photo_url = null, cover_photo_shape = null, cover_photo_description = null where id = %L', pg_temp.fx('picnic'))),
  '0', 'and a member who is not a host does not remove it');
select is(pg_temp.photo('picnic'), 'b|wide|A field', 'so the photo is as the co-host left it');

-- ── Who reads it ────────────────────────────────────────────────────────────
create function pg_temp.reads(_who text, _event text, _file text) returns text language sql as $$
  select coalesce(pg_temp.asked(_who, format('select cover_photo_description from public.events where id = %L', pg_temp.fx(_event))), 'none')
    || '|' || pg_temp.asked(_who, format('select count(*) from storage.objects where bucket_id = ''event-images'' and name = %L', pg_temp.key(_event, _file)));
$$;
select is(pg_temp.reads('mia', 'picnic', 'b'), 'A field|1', 'a host reads the photo and its description');
select is(pg_temp.reads('ned', 'picnic', 'b'), 'A field|1', 'so does any member of the group');
select is(pg_temp.reads('gus', 'picnic', 'b'), 'none|0', 'a member of another group reads neither');
select is(pg_temp.reads('sue', 'picnic', 'b'), 'none|0', 'nor does someone from another church');

-- ── What the columns accept ─────────────────────────────────────────────────
select pg_temp.event('checks');
select pg_temp.event('theirs', false, 'og', 'other');
create function pg_temp.sets(_url text, _shape text, _description text default null) returns text language sql as $$
  select pg_temp.owner_wrote(format('update public.events set cover_photo_url = %L, cover_photo_shape = %L, cover_photo_description = %L where id = %L',
    _url, _shape, _description, pg_temp.fx('checks')));
$$;
select is(pg_temp.sets(pg_temp.url('checks', 'a'), 'wide', repeat('é', 300)), 'ok', 'a description of 300 characters is stored');
select is(pg_temp.sets(pg_temp.url('checks', 'a'), 'wide', repeat('é', 301)), '23514', 'one of 301 is not');
select is(pg_temp.sets(pg_temp.url('checks', 'a'), 'wide', '  '), '23514', 'nor is a blank one');
select is(pg_temp.sets(pg_temp.url('checks', 'a'), 'square'), '23514', 'the shape is wide or card');
select is(pg_temp.sets(pg_temp.url('checks', 'a'), null), '23514', 'a photo has a shape');
select is(pg_temp.sets(null, 'card'), '23514', 'a shape has a photo');
select is(pg_temp.sets(null, null, 'No photo'), '23514', 'a description has a photo');
select is(pg_temp.sets(pg_temp.url('picnic', 'a'), 'wide'), '23514', 'the file is in the event''s own folder, not another event''s');
select is(pg_temp.sets(replace(pg_temp.url('checks', 'a'), pg_temp.fx('org')::text, pg_temp.fx('other')::text), 'wide'), '23514', 'nor another church''s');
select is(pg_temp.sets(replace(pg_temp.url('checks', 'a'), 'event-images', 'avatars'), 'wide'), '23514', 'nor in another bucket');
select is(pg_temp.sets(replace(pg_temp.url('checks', 'a'), '/a.jpg', '/../a.jpg'), 'wide'), '23514', 'nor on a path that climbs out');
select is(pg_temp.sets(null, null), 'ok', 'an event has no photo when all three are empty');

-- ── A repeating event ───────────────────────────────────────────────────────
select pg_temp.event('weekly', true);
select pg_temp.store('weekly', 'a');
select is(pg_temp.wrote('mia', pg_temp.set_photo('weekly', 'a', 'card', 'Every week')), '1', 'a repeating event has one photo, on its own row');
do $$
begin
  insert into fx values ('one', gen_random_uuid()), ('two', gen_random_uuid());
end $$;
select is(pg_temp.wrote('mia', format(
  'insert into public.events (id, group_id, created_by, series_id, series_occurrence_date, start_time, title) values
     (%L, %L, %L, %L, ''2031-05-17 17:00+00'', ''2031-05-17 19:00+00'', ''later''),
     (%L, %L, %L, %L, ''2031-05-24 17:00+00'', ''2031-05-24 19:00+00'', ''later'')',
  pg_temp.fx('one'), pg_temp.fx('g'), pg_temp.fx('mia'), pg_temp.fx('weekly'),
  pg_temp.fx('two'), pg_temp.fx('g'), pg_temp.fx('mia'), pg_temp.fx('weekly'))), '2', 'two of its dates are saved on their own');
select is(pg_temp.wrote('mia', pg_temp.set_photo('one', 'a')), '23514', 'a date saved on its own holds no photo');
select is(pg_temp.wrote('mia', format('update public.events set is_cancelled = true where id = %L', pg_temp.fx('one'))), '1', 'a host deletes one date');
select is(pg_temp.wrote('mia', format('delete from public.events where id = %L', pg_temp.fx('two'))), '1', 'and the row of another');
select is(pg_temp.queued('weekly') || pg_temp.queued('one') || pg_temp.queued('two'), '', 'neither lists the file for removal');
select is(pg_temp.photo('weekly'), 'a|card|Every week', 'and the event keeps its photo');

-- ── A cancelled event ───────────────────────────────────────────────────────
select pg_temp.wrote('mia', format('select public.event_cancel(%L, null)', pg_temp.fx('picnic')));
select is(pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'a')), 'EC002', 'while the whole event is cancelled a host can''t change the photo');
select is(pg_temp.wrote('cole', format('update public.events set cover_photo_url = null, cover_photo_shape = null, cover_photo_description = null where id = %L', pg_temp.fx('picnic'))),
  'EC002', 'or remove it');
select is(pg_temp.reads('ned', 'picnic', 'b'), 'A field|1', 'and the group still sees it');
select pg_temp.wrote('mia', format('select public.event_restore(%L, null)', pg_temp.fx('picnic')));
select is(pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'b', 'wide', 'Back on')), '1', 'after a restore a host can change it');

-- ── An edit from an app version from before the photo ───────────────────────
select is(pg_temp.wrote('mia', format(
  'update public.events set title = ''Renamed'', description = ''New'', location = null, is_rsvp_enabled = true,
     start_time = ''2031-05-10 18:00+00'', end_time = null, meeting_url = null, reminder_days_before = 2, ask_food_needs = false where id = %L',
  pg_temp.fx('picnic'))), '1', 'the installed app saves the columns it knows');
select is(pg_temp.photo('picnic'), 'b|wide|Back on', 'and the event keeps its photo, shape and description');
insert into fx values ('added', gen_random_uuid());
create function pg_temp.add_added(_title text) returns text language sql as $$
  select pg_temp.wrote('lee', format('select public.event_add_and_tell(%L, ''[]'', false)', jsonb_build_object(
    'id', pg_temp.fx('added'), 'title', _title, 'start_time', '2031-05-10T18:00:00Z',
    'created_by', pg_temp.fx('lee'), 'group_id', pg_temp.fx('g'))));
$$;
select is(pg_temp.add_added('Added'), '1', 'the installed app adds an event');
select is(pg_temp.wrote('lee', pg_temp.set_photo('added', 'a', 'card', 'Words')), '1', 'it gets a photo');
select is(pg_temp.add_added('Added again'), '1', 'the add is sent again after a lost reply');
select is(pg_temp.photo('added'), 'a|card|Words', 'and the event keeps all three');

-- ── What becomes of the files ───────────────────────────────────────────────
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');
select pg_temp.store('picnic', 'c');
select pg_temp.store('picnic', 'fresh');
select pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'b', 'wide', 'New words'));
select is(pg_temp.queued('picnic'), '', 'changing only the description lists no file');
select pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'c', 'card', 'New words'));
select is(pg_temp.queued('picnic'), 'b', 'changing the photo lists the old file, and not another host''s new upload');
select pg_temp.wrote('mia', format('update public.events set cover_photo_url = null, cover_photo_shape = null, cover_photo_description = null where id = %L', pg_temp.fx('picnic')));
select is(pg_temp.queued('picnic'), 'b,c', 'removing it lists its file');
select is(pg_temp.photo('picnic'), '', 'and the description goes with it');
select is((select count(*)::int from public.storage_cleanup_pending where bucket = 'event-images' and org_id is distinct from pg_temp.fx('org')
           and object_key like pg_temp.fx('org') || '%'), 0, 'every row is the event''s own church''s');
select is(pg_temp.asked('mia', 'select count(*) from public.storage_cleanup_pending'), '42501', 'nobody signed in reads the list');
select ok(not has_function_privilege('authenticated', 'public.event_photo_queue_cleanup()', 'execute'), 'or runs the function that writes it');

select pg_temp.wrote('mia', pg_temp.set_photo('picnic', 'fresh'));
select is(pg_temp.wrote('mia', format('delete from public.events where id = %L', pg_temp.fx('picnic'))), '1', 'a host deletes the event');
select is(pg_temp.queued('picnic'), 'a,b,c,fresh', 'and every file in its folder is listed');

select pg_temp.wrote('mia', format('select * from public.event_act(''delete'', %L, null, null, null, %L, true)', pg_temp.fx('weekly'), gen_random_uuid()));
select is((select count(*)::int from public.events where id = pg_temp.fx('weekly')), 0, 'a deletion that tells people deletes the event');
select is(pg_temp.queued('weekly'), 'a', 'and lists its file too');

select pg_temp.event('leaving', false, 'g3');
select pg_temp.store('leaving', 'a');
select is(pg_temp.owner_wrote(pg_temp.set_photo('leaving', 'a')), 'ok', 'an event in a group about to go has a photo');
delete from public.groups where id = pg_temp.fx('g3');
select is(pg_temp.queued('leaving'), 'a', 'deleting the group lists its events'' files');

-- ── When the person who added it goes ───────────────────────────────────────
select pg_temp.event('stays');
select pg_temp.store('stays', 'a');
select pg_temp.wrote('mia', pg_temp.set_photo('stays', 'a', 'card', 'Still here'));
delete from public.group_members where profile_id = pg_temp.fx('mia') and group_id = pg_temp.fx('g');
select is(pg_temp.photo('stays') || pg_temp.queued('stays'), 'a|card|Still here', 'the photo stays when they leave the group');
select lives_ok(format('select public.delete_person(%L, %L)', pg_temp.fx('mia'), pg_temp.fx('org')), 'they delete their account');
select is((select created_by from public.events where id = pg_temp.fx('stays')), null, 'the event then names nobody who made it');
select is(pg_temp.photo('stays') || pg_temp.queued('stays'), 'a|card|Still here', 'and keeps its photo and its file');

-- ── The nightly settle ──────────────────────────────────────────────────────
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');
update storage.objects set created_at = now() - interval '3 days' where bucket_id = 'event-images' and name = pg_temp.key('stays', 'a');
select pg_temp.store('stays', 'lost', now() - interval '25 hours');
select pg_temp.store('stays', 'saving', now() - interval '1 hour');
select pg_temp.store('theirs', 'lost', now() - interval '25 hours', 'other');
set local role service_role;
select public.storage_cleanup_pending_settle(pg_temp.fx('org'));
set local role none;
select is(pg_temp.queued('stays'), 'lost', 'a file no event names is listed after a day, and one in use or just uploaded is not');
select is((select count(*)::int from public.storage_cleanup_pending where object_key = pg_temp.key('theirs', 'lost', 'other')), 0, 'and only the church asked for is read');
set local role service_role;
select public.storage_cleanup_pending_settle(pg_temp.fx('org'));
set local role none;
select is(pg_temp.queued('stays'), 'lost', 'it stays listed until its file is gone');

-- ── A church being deleted ──────────────────────────────────────────────────
select is(pg_temp.owner_wrote(format('update public.events set cover_photo_url = %L, cover_photo_shape = ''wide'' where id = %L',
  'http://127.0.0.1:54321/storage/v1/object/public/event-images/' || pg_temp.key('theirs', 'lost', 'other'), pg_temp.fx('theirs'))), 'ok', 'an event in a church about to go has a photo');
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('other');
delete from auth.users where id = pg_temp.fx('sue');
select lives_ok(format('delete from public.organizations where id = %L', pg_temp.fx('other')), 'a church with an event photo can be deleted');
select is((select count(*)::int from public.events where id = pg_temp.fx('theirs')), 0, 'and its event goes with it');

select * from finish();
rollback;
