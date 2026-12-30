-- Phones that were signed out: only the owner notes when one was, the first
-- date stays, using the phone again clears it, and 90 days later the nightly
-- job removes the phone and queues that in its conversations. A phone's
-- notifications are tied to the sign-in that registered them, and anyone's
-- phone can ask whether its own sign-in ended, in one word.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_signed_out_phones_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.new_person(_org uuid, _email text, _role text default 'member') returns uuid
  language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  update public.profiles set role = _role where id = _id;
  return _id;
end $$;

-- As the person (null for anon), in the sign-in _session: the query's one value as text, or the SQLSTATE.
create function pg_temp.ask(_id uuid, _sql text, _session uuid default null) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.headers', '{}', true);
  if _id is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_strip_nulls(json_build_object('sub', _id, 'role', 'authenticated', 'session_id', _session))::text, true);
    set local role authenticated;
  end if;
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;
create function pg_temp.signed_out(_key text) returns timestamptz language sql stable as $$
  select signed_out_at from public.devices where id = pg_temp.fx(_key);
$$;
create function pg_temp.note(_who text, _phone text, _at timestamptz) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format('select public.device_set_signed_out(%L, %L)', pg_temp.fx(_phone), _at));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: ann and ben, in one direct message; pen, still pending. Church B: bob.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Locked Church', true), (_other, 'Other Church', true);
  insert into fx values ('org', _org), ('other_org', _other),
    ('ann_phone', gen_random_uuid()), ('ann_tablet', gen_random_uuid()), ('ben_phone', gen_random_uuid()),
    ('session', gen_random_uuid()), ('second_session', gen_random_uuid()), ('timed_out', gen_random_uuid());
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@signed-out.test', r)
from (values
  ('ann', 'org', 'member'), ('ben', 'org', 'member'), ('pen', 'org', 'pending'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.devices (id, org_id, profile_id, credential_key)
values (pg_temp.fx('ann_phone'), pg_temp.fx('org'), pg_temp.fx('ann'), decode(repeat('aa', 32), 'hex')),
       (pg_temp.fx('ann_tablet'), pg_temp.fx('org'), pg_temp.fx('ann'), decode(repeat('ab', 32), 'hex')),
       (pg_temp.fx('ben_phone'), pg_temp.fx('org'), pg_temp.fx('ben'), decode(repeat('bb', 32), 'hex'));

with made as (
  insert into public.conversations (org_id, kind, created_by, epoch)
  values (pg_temp.fx('org'), 'chat', pg_temp.fx('ann'), 3)
  returning id
)
insert into fx select 'chat', id from made;
insert into public.conversation_members (org_id, conversation_id, profile_id)
values (pg_temp.fx('org'), pg_temp.fx('chat'), pg_temp.fx('ann')),
       (pg_temp.fx('org'), pg_temp.fx('chat'), pg_temp.fx('ben'));
delete from public.conversation_pending_changes where org_id = pg_temp.fx('org');

-- ── Who may note it ─────────────────────────────────────────────────────────
select is(pg_temp.note('ben', 'ann_phone', now()), 'MS006', 'another member can''t mark ann''s phone signed out');
select is(pg_temp.note('bob', 'ann_phone', now()), 'MS006', 'nor can someone in another church');
select is(pg_temp.note('pen', 'ann_phone', now()), 'MS003', 'nor someone still pending');
select is(pg_temp.ask(null, format('select public.device_set_signed_out(%L, now())', pg_temp.fx('ann_phone'))),
  '42501', 'nor anyone signed out');
select is(pg_temp.signed_out('ann_phone'), null, 'and none of them changed it');

-- ── The date ────────────────────────────────────────────────────────────────
select is(pg_temp.note('ann', 'ann_phone', now() + interval '1 year'), '', 'ann marks her phone signed out');
select is(pg_temp.signed_out('ann_phone'), now(), 'a phone whose clock is ahead counts from now');
select is(pg_temp.signed_out('ann_tablet'), null, 'her other phone is still in use');

select pg_temp.note('ann', 'ann_phone', now() - interval '10 days');
select is(pg_temp.signed_out('ann_phone'), now() - interval '10 days', 'messages locked earlier count from when they were');
select pg_temp.note('ann', 'ann_phone', now());
select is(pg_temp.signed_out('ann_phone'), now() - interval '10 days', 'signing out again while still locked doesn''t restart the days');

select pg_temp.note('ann', 'ann_phone', null);
select is(pg_temp.signed_out('ann_phone'), null, 'coming back clears it');

update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.note('ann', 'ann_phone', now()), '', 'it works while the church has Messages off');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');

select is(pg_temp.ask(pg_temp.fx('ann'), format('select public.device_register(%L, %L)',
  pg_temp.fx('ann_phone'), decode(repeat('aa', 32), 'hex'))), '', 'the phone registers again as it opens');
select is(pg_temp.signed_out('ann_phone'), null, 'and is in use again');

-- ── After 90 days ───────────────────────────────────────────────────────────
update public.devices set signed_out_at = now() - interval '89 days 23 hours' where id = pg_temp.fx('ann_phone');
select private.remove_signed_out_devices();
select ok(exists (select 1 from public.devices where id = pg_temp.fx('ann_phone')), 'a phone signed out for less than 90 days stays');
select is((select count(*) from public.conversation_pending_changes where org_id = pg_temp.fx('org')), 0::bigint,
  'and nothing is queued');

update public.devices set signed_out_at = now() - interval '90 days' where id = pg_temp.fx('ann_phone');
select private.remove_signed_out_devices();
select ok(not exists (select 1 from public.devices where id = pg_temp.fx('ann_phone')), 'after 90 days it is removed');
select is(
  (select string_agg(change || ' ' || device_id, ', ') from public.conversation_pending_changes
    where org_id = pg_temp.fx('org') and conversation_id = pg_temp.fx('chat')),
  'remove ' || pg_temp.fx('ann_phone'), 'and its removal is queued in the chat');
select is((select count(*) from public.devices where org_id = pg_temp.fx('org')), 2::bigint, 'phones in use stay');

select is((select schedule from cron.job where jobname = 'remove-signed-out-devices-nightly'), '0 7 * * *',
  'the job runs each night');
select ok(not has_function_privilege('authenticated', 'private.remove_signed_out_devices()', 'execute')
  and not has_function_privilege('anon', 'private.remove_signed_out_devices()', 'execute'),
  'and nobody else can run it');

-- ── Which sign-in a phone's notifications belong to ─────────────────────────
insert into auth.sessions (id, user_id, created_at, updated_at, not_after)
values (pg_temp.fx('session'), pg_temp.fx('ann'), now(), now(), null),
       (pg_temp.fx('second_session'), pg_temp.fx('ann'), now(), now(), null),
       (pg_temp.fx('timed_out'), pg_temp.fx('ben'), now(), now(), now() - interval '1 minute');

create function pg_temp.live(_org text default 'org') returns text language sql as $$
  select coalesce(string_agg(t, ', ' order by t), '')
  from public.push_devices_signed_in(pg_temp.fx(_org), array['ExponentPushToken[ann]', 'ExponentPushToken[old]', 'ExponentPushToken[ben]']) t;
$$;

select pg_temp.ask(pg_temp.fx('ann'), $$select public.register_push_device('ExponentPushToken[ann]', 'ios')$$, pg_temp.fx('session'));
select pg_temp.ask(pg_temp.fx('ben'), $$select public.register_push_device('ExponentPushToken[ben]', 'ios')$$, pg_temp.fx('timed_out'));
select is((select session_id from public.push_devices where expo_push_token = 'ExponentPushToken[ann]'), pg_temp.fx('session'),
  'a phone''s notifications belong to the sign-in that registered it');
insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
values (pg_temp.fx('org'), pg_temp.fx('ann'), 'ExponentPushToken[old]', 'ios');

select is(pg_temp.live(), 'ExponentPushToken[ann], ExponentPushToken[old]',
  'a live sign-in and a phone not registered since count; one past its end does not');
select is(pg_temp.live('other_org'), '', 'another church''s phones are never named');

delete from auth.sessions where id = pg_temp.fx('session');
select is(pg_temp.live(), 'ExponentPushToken[old]', 'a phone whose own sign-in ended doesn''t count while she is signed in on another');
select pg_temp.ask(pg_temp.fx('ann'), $$select public.register_push_device('ExponentPushToken[ann]', 'ios')$$, pg_temp.fx('second_session'));
select is(pg_temp.live(), 'ExponentPushToken[ann], ExponentPushToken[old]', 'registering again moves it to the new sign-in');
delete from auth.sessions where id = pg_temp.fx('second_session');
select is(pg_temp.live(), '', 'once her sign-ins have ended, neither phone counts');

select ok(not has_function_privilege('authenticated', 'public.push_devices_signed_in(uuid, text[])', 'execute')
  and not has_function_privilege('anon', 'public.push_devices_signed_in(uuid, text[])', 'execute')
  and has_function_privilege('service_role', 'public.push_devices_signed_in(uuid, text[])', 'execute'),
  'only the service role asks');

-- ── Whether a sign-in ended ─────────────────────────────────────────────────
insert into auth.sessions (id, user_id, created_at, updated_at) values (pg_temp.fx('session'), pg_temp.fx('ann'), now(), now());

create function pg_temp.state(_who uuid, _session uuid, _as uuid default null) returns text language sql as $$
  select pg_temp.ask(_as, format('select public.sign_in_state(%L, %L)', _who, _session));
$$;

select is(pg_temp.state(pg_temp.fx('ann'), pg_temp.fx('session')), 'active', 'a live sign-in is active, asked while signed out');
select is(pg_temp.state(pg_temp.fx('ann'), pg_temp.fx('session'), pg_temp.fx('bob')), 'active', 'and asked while someone else is signed in');
select is(pg_temp.state(pg_temp.fx('ann'), gen_random_uuid()), 'ended', 'a sign-in that is gone has ended');
select is(pg_temp.state(pg_temp.fx('ben'), pg_temp.fx('timed_out')), 'ended', 'so has one past its end');
select is(pg_temp.state(pg_temp.fx('ben'), pg_temp.fx('session')), 'ended', 'and another person''s sign-in doesn''t stand in');
select is(pg_temp.state(pg_temp.fx('ann'), null), 'active', 'a phone that never kept its sign-in''s id gets no reason to delete');
select is(pg_temp.state(null, null), 'active', 'nor does a question about nobody');
delete from auth.users where id = pg_temp.fx('ann');
select is(pg_temp.state(pg_temp.fx('ann'), pg_temp.fx('session')), 'no_account', 'a deleted account is told apart');
select is(pg_temp.state(pg_temp.fx('ann'), null), 'no_account', 'with or without the sign-in''s id');

select * from finish();
rollback;
