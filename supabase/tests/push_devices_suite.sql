-- push_devices and the functions the phone app registers a phone through.
-- Pins the grants, that the org and person come from the caller's own
-- profile, that a member sees and changes only their own phones, that a
-- token moves to whoever signs in on the phone next with that person's own
-- choices, and that the record of announcement pushes is service key only.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/push_devices_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

do $$
declare
  org_a uuid;
  org_b uuid;
  member_a uuid := gen_random_uuid();
  member_a2 uuid := gen_random_uuid();
  member_b uuid := gen_random_uuid();
begin
  org_a := public.provision_organization('Push Org A', 'owner-a@push-devices.example.test');
  org_b := public.provision_organization('Push Org B', 'owner-b@push-devices.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Member A', 'member-a@push-devices.example.test', 'approved'),
    (org_a, 'Member A2', 'member-a2@push-devices.example.test', 'approved'),
    (org_b, 'Member B', 'member-b@push-devices.example.test', 'approved');

  insert into auth.users (id, email) values
    (member_a, 'member-a@push-devices.example.test'),
    (member_a2, 'member-a2@push-devices.example.test'),
    (member_b, 'member-b@push-devices.example.test');

  perform set_config('push.org_a', org_a::text, true);
  perform set_config('push.org_b', org_b::text, true);
  perform set_config('push.member_a', member_a::text, true);
  perform set_config('push.member_a2', member_a2::text, true);
  perform set_config('push.member_b', member_b::text, true);
end $$;

create function pg_temp.as_member(_sub text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _sub, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- Runs _sql as _sub (or as anon when _sub is null) and returns the SQLSTATE,
-- or 'ok' with the number of rows it touched.
create function pg_temp.run_as(_sub text, _sql text) returns text language plpgsql as $$
declare
  _n bigint;
begin
  if _sub is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform pg_temp.as_member(_sub);
  end if;
  begin
    execute _sql;
    get diagnostics _n = row_count;
  exception when others then
    reset role;
    return sqlstate;
  end;
  reset role;
  return 'ok:' || _n;
end $$;

create function pg_temp.visible_tokens(_sub text) returns text language plpgsql as $$
declare
  _tokens text;
begin
  perform pg_temp.as_member(_sub);
  select string_agg(expo_push_token, ',' order by expo_push_token) into _tokens from public.push_devices;
  reset role;
  return coalesce(_tokens, '');
end $$;

-- ── Shape and grants ────────────────────────────────────────────────────────

select is_definer('public', 'register_push_device', array['text', 'text'],
  'register_push_device is SECURITY DEFINER');
select is_definer('public', 'unregister_push_device', array['text'],
  'unregister_push_device is SECURITY DEFINER');
select ok(
  (select bool_and(coalesce('search_path=""' = any (proconfig), false)) from pg_proc
    where oid in ('public.register_push_device(text, text)'::regprocedure,
                  'public.unregister_push_device(text)'::regprocedure)),
  'both functions pin an empty search_path');
select ok(not has_function_privilege('anon', 'public.register_push_device(text, text)', 'execute'),
  'anon may not execute register_push_device');
select ok(not has_function_privilege('anon', 'public.unregister_push_device(text)', 'execute'),
  'anon may not execute unregister_push_device');
select ok(
  not exists (
    select 1 from pg_proc p, aclexplode(p.proacl) a
    where p.oid in ('public.register_push_device(text, text)'::regprocedure,
                    'public.unregister_push_device(text)'::regprocedure)
      and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'neither function is executable by PUBLIC');
select ok(has_function_privilege('authenticated', 'public.register_push_device(text, text)', 'execute'),
  'authenticated may execute register_push_device');
select ok(has_function_privilege('authenticated', 'public.unregister_push_device(text)', 'execute'),
  'authenticated may execute unregister_push_device');

select is(
  pg_temp.run_as(null, $$select public.register_push_device('ExponentPushToken[anon]', 'ios')$$),
  '42501', 'an anonymous caller cannot register a phone');
select is(
  pg_temp.run_as(null, $$select public.unregister_push_device('ExponentPushToken[anon]')$$),
  '42501', 'an anonymous caller cannot unregister a phone');
select is(
  pg_temp.run_as(null, $$select 1 from public.push_devices$$),
  '42501', 'an anonymous caller cannot read push_devices');

-- ── Registration ────────────────────────────────────────────────────────────

select is(
  pg_temp.run_as(current_setting('push.member_a'), $$select public.register_push_device('ExponentPushToken[phone-a]', 'ios')$$),
  'ok:1', 'a member registers a phone');
select is(
  (select row(org_id, profile_id, platform, event_reminders, announcements, messages)::text
     from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'),
  row(current_setting('push.org_a')::uuid, current_setting('push.member_a')::uuid, 'ios', true, true, true)::text,
  'the phone carries the caller''s own org and person, with every switch on');
select col_default_is('public', 'push_devices', 'messages', 'true',
  'message notifications are on unless the phone says otherwise');
select col_not_null('public', 'push_devices', 'messages', 'and the switch is never unset');

do $do$ begin perform pg_temp.run_as(current_setting('push.member_a2'), $$select public.register_push_device('ExponentPushToken[phone-a2]', 'android')$$); end $do$;
do $do$ begin perform pg_temp.run_as(current_setting('push.member_b'), $$select public.register_push_device('ExponentPushToken[phone-b]', 'ios')$$); end $do$;

select is(
  pg_temp.run_as(current_setting('push.member_a'), $$select public.register_push_device('ExponentPushToken[phone-a]', 'watch')$$),
  '23514', 'a platform other than ios or android is refused');
select is(
  pg_temp.run_as(current_setting('push.member_a'), $$select public.register_push_device('not a push token', 'ios')$$),
  '23514', 'a value that is not an Expo push token is refused');

-- ── Own rows only ───────────────────────────────────────────────────────────

select is(pg_temp.visible_tokens(current_setting('push.member_a')), 'ExponentPushToken[phone-a]',
  'a member sees only their own phone, not another member''s in the same church');
select is(pg_temp.visible_tokens(current_setting('push.member_b')), 'ExponentPushToken[phone-b]',
  'another church''s phones are invisible');

select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set event_reminders = false where expo_push_token = 'ExponentPushToken[phone-a]'$$),
  'ok:1', 'a member switches off event reminders on their own phone');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set messages = false where expo_push_token = 'ExponentPushToken[phone-a]'$$),
  'ok:1', 'and message notifications');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set messages = false where expo_push_token in ('ExponentPushToken[phone-a2]', 'ExponentPushToken[phone-b]')$$),
  'ok:0', 'a member cannot switch off message notifications on anyone else''s phone');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set announcements = false where expo_push_token = 'ExponentPushToken[phone-a2]'$$),
  'ok:0', 'a member cannot change another member''s switches');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set announcements = false where expo_push_token = 'ExponentPushToken[phone-b]'$$),
  'ok:0', 'a member cannot change another church''s switches');
select is(
  (select bool_and(announcements and messages) from public.push_devices
    where expo_push_token in ('ExponentPushToken[phone-a2]', 'ExponentPushToken[phone-b]')),
  true, 'the other phones'' switches are unchanged');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    format($$update public.push_devices set profile_id = %L where expo_push_token = 'ExponentPushToken[phone-a]'$$,
      current_setting('push.member_a2'))),
  '42501', 'a member cannot move their phone to another person');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$insert into public.push_devices (profile_id, expo_push_token, platform)
      values (auth.uid(), 'ExponentPushToken[direct]', 'ios')$$),
  '42501', 'a member cannot insert a phone directly');
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$delete from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'$$),
  '42501', 'a member cannot delete a phone directly');

-- ── A token that moves ──────────────────────────────────────────────────────

-- Every switch off, so keeping each and turning each back on both show.
select is(
  pg_temp.run_as(current_setting('push.member_a'),
    $$update public.push_devices set announcements = false where expo_push_token = 'ExponentPushToken[phone-a]'$$),
  'ok:1', 'the member switches off announcements on their own phone too');
select is(
  pg_temp.run_as(current_setting('push.member_a'), $$select public.register_push_device('ExponentPushToken[phone-a]', 'ios')$$),
  'ok:1', 'the member registers the same phone again');
select is(
  (select row(event_reminders, announcements, messages)::text
     from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'),
  row(false, false, false)::text, 'registering again on the same phone keeps each switch as the member set it');

select is(
  pg_temp.run_as(current_setting('push.member_a2'), $$select public.register_push_device('ExponentPushToken[phone-a]', 'ios')$$),
  'ok:1', 'another member signs in on the same phone');
select is(
  (select row(profile_id, event_reminders, announcements, messages)::text
     from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'),
  row(current_setting('push.member_a2')::uuid, true, true, true)::text,
  'the token moves to the new person with their own choices, not the last one''s');
select is((select count(*)::int from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'),
  1, 'the token is still one row');
select is(pg_temp.visible_tokens(current_setting('push.member_a')), '',
  'the previous person no longer sees the phone');

select is(
  pg_temp.run_as(current_setting('push.member_b'), $$select public.register_push_device('ExponentPushToken[phone-a]', 'ios')$$),
  'ok:1', 'a member of another church signs in on the same phone');
select is(
  (select row(org_id, profile_id)::text from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a]'),
  row(current_setting('push.org_b')::uuid, current_setting('push.member_b')::uuid)::text,
  'the token moves to the new person''s church');

-- ── Unregistration ──────────────────────────────────────────────────────────

do $do$ begin perform pg_temp.run_as(current_setting('push.member_a'), $$select public.unregister_push_device('ExponentPushToken[phone-a2]')$$); end $do$;
select is((select count(*)::int from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a2]'),
  1, 'a member cannot unregister another member''s phone');
do $do$ begin perform pg_temp.run_as(current_setting('push.member_a2'), $$select public.unregister_push_device('ExponentPushToken[phone-a2]')$$); end $do$;
select is((select count(*)::int from public.push_devices where expo_push_token = 'ExponentPushToken[phone-a2]'),
  0, 'a member unregisters their own phone');

-- ── Announcement push record ────────────────────────────────────────────────

select ok(
  not has_table_privilege('authenticated', 'public.announcement_push_sends', 'select')
    and not has_table_privilege('authenticated', 'public.announcement_push_sends', 'insert')
    and not has_table_privilege('anon', 'public.announcement_push_sends', 'select'),
  'members and anonymous callers cannot read or write the announcement push record');
select ok(
  has_table_privilege('service_role', 'public.announcement_push_sends', 'insert')
    and has_table_privilege('service_role', 'public.push_devices', 'delete'),
  'the service key can claim announcements and forget phones');

select ok(
  (select command like '%timeout_milliseconds := 120000%' and schedule = '*/5 * * * *'
     from cron.job where jobname = 'send-announcement-pushes'),
  'announcement pushes run every 5 minutes with the reminders'' timeout');

select * from finish();
rollback;
