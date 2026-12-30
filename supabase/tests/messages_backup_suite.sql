-- Messages backup: each person reads, writes and deletes only their own
-- backup row, in their own church; nobody reads the ciphertext straight from
-- the table; and messages_backup_fetch() hands it out at most five times an
-- hour, then says when the next try can be made. The key sealed for a passkey
-- is the owner's alone too, and goes when a new key replaces the one it holds.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_backup_suite.sql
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

create function pg_temp.enter(_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  if _id is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', _id, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;

-- As the person (null for anon): rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.attempt(_id uuid, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_id);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- As the person: the query's one value as text, or the SQLSTATE.
create function pg_temp.ask(_id uuid, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_id);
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

-- One fetch as the person: 'data' with the ciphertext, 'wait' with a time, 'none' with no row, or the SQLSTATE.
create function pg_temp.fetch(_who text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who),
    'select coalesce((select case when ciphertext is not null then ''data:'' || encode(ciphertext, ''hex'')
                                  else ''wait'' end
                      from public.messages_backup_fetch()), ''none'')');
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: ann and ben, members; pen, still pending. Church B: bob.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Backup Church', true), (_other, 'Other Church', true);
  insert into fx values ('org', _org), ('other_org', _other);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@backups.test', r)
from (values
  ('ann', 'org', 'member'), ('ben', 'org', 'member'), ('pen', 'org', 'pending'), ('bob', 'other_org', 'member')
) v (k, o, r);

-- ── Owner-only writes ───────────────────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext) values (%L, %L, %L)', pg_temp.fx('ann'), '11111111-1111-4111-8111-111111111111', '\xaa01')),
  'rows:1', 'ann adds her own backup');

select is((select org_id from public.messages_backups where profile_id = pg_temp.fx('ann')), pg_temp.fx('org'),
  'the backup is in ann''s church without naming it');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext) values (%L, %L, %L)', pg_temp.fx('ann'), '11111111-1111-4111-8111-111111111111', '\xaa02')),
  '23505', 'a person has one backup row');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set key_id = %L, ciphertext = %L where profile_id = %L',
  '11111111-1111-4111-8111-111111111111', '\xaa02', pg_temp.fx('ann'))),
  'rows:1', 'ann replaces her backup');

select is(encode((select ciphertext from public.messages_backups where profile_id = pg_temp.fx('ann')), 'hex'), 'aa02',
  'the update replaced the ciphertext');

-- A phone keeps the backup current only while the row is sealed with its key.
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set ciphertext = %L where profile_id = %L and key_id = %L',
  '\xee', pg_temp.fx('ann'), '22222222-2222-4222-8222-222222222222')),
  'rows:0', 'a phone holding another key writes nothing');

select is(pg_temp.ask(pg_temp.fx('ann'), 'select key_id::text from public.messages_backups'),
  '11111111-1111-4111-8111-111111111111', 'ann reads which key her backup is sealed with');

select is(pg_temp.attempt(pg_temp.fx('ben'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext) values (%L, %L, %L)', pg_temp.fx('ann'), '11111111-1111-4111-8111-111111111111', '\xbb')),
  '42501', 'ben can''t add a backup for ann');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'insert into public.messages_backups (profile_id, org_id, key_id, ciphertext) values (%L, %L, %L, %L)',
  pg_temp.fx('ann'), pg_temp.fx('other_org'), '11111111-1111-4111-8111-111111111111', '\xbb')),
  '42501', 'nobody names the church of their backup');

select is(pg_temp.attempt(pg_temp.fx('ben'), format(
  'update public.messages_backups set ciphertext = %L where profile_id = %L', '\xbb', pg_temp.fx('ann'))),
  'rows:0', 'ben changes no row of ann''s');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set profile_id = %L where profile_id = %L', pg_temp.fx('ben'), pg_temp.fx('ann'))),
  '42501', 'ann can''t hand her backup to ben');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set updated_at = %L where profile_id = %L', '2000-01-01', pg_temp.fx('ann'))),
  '42501', 'the phone never sets when the backup was saved');

select is(pg_temp.attempt(pg_temp.fx('ben'), format(
  'delete from public.messages_backups where profile_id = %L', pg_temp.fx('ann'))),
  'rows:0', 'ben deletes no row of ann''s');

select is(pg_temp.attempt(pg_temp.fx('bob'), format(
  'delete from public.messages_backups where profile_id = %L', pg_temp.fx('ann'))),
  'rows:0', 'bob, in another church, deletes nothing');

select is(pg_temp.attempt(null, 'select * from public.messages_backups'),
  '42501', 'anon can''t read the table');

-- ── Owner-only reads, never the ciphertext ──────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*)::text from public.messages_backups'),
  '1', 'ann sees her own row');

select is(pg_temp.ask(pg_temp.fx('ann'), 'select ciphertext::text from public.messages_backups'),
  '42501', 'ann can''t read the ciphertext from the table');

select is(pg_temp.ask(pg_temp.fx('ben'), 'select count(*)::text from public.messages_backups'),
  '0', 'ben sees no row of ann''s');

select is(pg_temp.ask(pg_temp.fx('bob'), 'select count(*)::text from public.messages_backups'),
  '0', 'bob, in another church, sees nothing');

select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*)::text from public.messages_backup_tries'),
  '42501', 'nobody reads the tries table');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'delete from public.messages_backup_tries where profile_id = %L', pg_temp.fx('ann'))),
  '42501', 'nobody clears their own tries');

-- ── Fetching: five tries an hour ────────────────────────────────────────────
select is(pg_temp.fetch('ben'), 'none', 'ben has no backup, so nothing comes back');
select is((select count(*)::int from public.messages_backup_tries where profile_id = pg_temp.fx('ben')), 0,
  'a fetch with no backup is not a try');

select is(pg_temp.fetch('ann'), 'data:aa02', 'try 1 returns the ciphertext');
select is(pg_temp.fetch('ann'), 'data:aa02', 'try 2 returns the ciphertext');
select is(pg_temp.fetch('ann'), 'data:aa02', 'try 3 returns the ciphertext');
select is(pg_temp.fetch('ann'), 'data:aa02', 'try 4 returns the ciphertext');
select is(pg_temp.fetch('ann'), 'data:aa02', 'try 5 returns the ciphertext');
select is(pg_temp.fetch('ann'), 'wait', 'the sixth try in an hour waits');

select is(pg_temp.ask(pg_temp.fx('ann'),
  'select (wait_until = now() + interval ''1 hour'')::text from public.messages_backup_fetch()'),
  'true', 'the wait ends an hour after the oldest try');

select is((select count(*)::int from public.messages_backup_tries where profile_id = pg_temp.fx('ann')), 5,
  'a try that waits is not counted');

select is(pg_temp.fetch('ben'), 'none', 'ann''s tries don''t count against ben');

update public.messages_backup_tries set tried_at = now() - interval '61 minutes'
where id = (select id from public.messages_backup_tries where profile_id = pg_temp.fx('ann') limit 1);

select is(pg_temp.fetch('ann'), 'data:aa02', 'a try more than an hour old no longer counts');
select is(pg_temp.fetch('ann'), 'wait', 'and the next one waits again');

select is(pg_temp.ask(pg_temp.fx('ann'), 'select (count(*) = 0)::text from public.messages_backup_tries'),
  '42501', 'the tries stay unreadable to their own person');

select is(pg_temp.fetch('pen'), 'MS003', 'a pending person can''t fetch');
select is(pg_temp.ask(null, 'select count(*)::text from public.messages_backup_fetch()'),
  '42501', 'anon can''t fetch');

-- ── Other church ────────────────────────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('bob'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext) values (%L, %L, %L)', pg_temp.fx('bob'), '11111111-1111-4111-8111-111111111111', '\xcc')),
  'rows:1', 'bob adds his own backup in his church');

select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*)::text from public.messages_backups'),
  '1', 'ann still sees only her own row');

select is(pg_temp.fetch('bob'), 'data:cc', 'bob fetches his own backup');
select is(pg_temp.ask(pg_temp.fx('bob'), 'select key_id::text from public.messages_backup_fetch()'),
  '11111111-1111-4111-8111-111111111111', 'a fetch names the key the backup is sealed with');

-- ── The key sealed for a passkey ────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx('ann'),
  'select (passkey_id is null and passkey_sealed_key is null)::text from public.messages_backups'),
  'true', 'a backup with a key alone names no passkey');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set key_id = %L, ciphertext = %L, passkey_id = %L, passkey_sealed_key = %L where profile_id = %L',
  '33333333-3333-4333-8333-333333333333', '\xaa03', 'cred_A-1', '\x5ea1', pg_temp.fx('ann'))),
  'rows:1', 'ann stores a backup and its key sealed for her passkey in one write');

select is(pg_temp.ask(pg_temp.fx('ann'),
  'select passkey_id || '':'' || encode(passkey_sealed_key, ''hex'') from public.messages_backups'),
  'cred_A-1:5ea1', 'ann reads the passkey and the sealed key back');

select is(pg_temp.attempt(pg_temp.fx('bob'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext, passkey_id, passkey_sealed_key) values (%L, %L, %L, %L, %L)',
  pg_temp.fx('ann'), '11111111-1111-4111-8111-111111111111', '\xbb', 'x', '\xbb')),
  '42501', 'bob can''t add a sealed key for ann');

select is(pg_temp.attempt(pg_temp.fx('ben'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext, passkey_id, passkey_sealed_key) values (%L, %L, %L, %L, %L)',
  pg_temp.fx('ben'), '11111111-1111-4111-8111-111111111111', '\xbe', 'cred_B', '\xbe')),
  'rows:1', 'ben''s first backup can carry a passkey too');

select is(pg_temp.ask(pg_temp.fx(who), format(
  'select count(passkey_sealed_key)::text from public.messages_backups where profile_id = %L', pg_temp.fx('ann'))),
  '0', who || ' reads no sealed key of ann''s')
from (values ('ben'), ('bob')) v (who);

select is(pg_temp.attempt(pg_temp.fx(who), format(
  'update public.messages_backups set passkey_id = %L, passkey_sealed_key = %L where profile_id = %L',
  'x', '\xbb', pg_temp.fx('ann'))),
  'rows:0', who || ' changes no sealed key of ann''s')
from (values ('ben'), ('bob')) v (who);

select is(pg_temp.attempt(null, 'select passkey_sealed_key from public.messages_backups'),
  '42501', 'anon can''t read a sealed key');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set passkey_id = null where profile_id = %L', pg_temp.fx('ann'))),
  '23514', 'a sealed key without its passkey is refused');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set passkey_sealed_key = null where profile_id = %L', pg_temp.fx('ann'))),
  '23514', 'a passkey without its sealed key is refused');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set passkey_id = %L where profile_id = %L', id, pg_temp.fx('ann'))),
  '23514', 'a passkey id that is ' || what || ' is refused')
from (values ('', 'empty'), ('not base64url!', 'not base64url'), (repeat('a', 1401), 'too long')) v (id, what);

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set passkey_sealed_key = %L where profile_id = %L',
  '\x' || repeat('00', 1025), pg_temp.fx('ann'))),
  '23514', 'a sealed key that is too long is refused');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set ciphertext = %L where profile_id = %L and key_id = %L',
  '\xaa04', pg_temp.fx('ann'), '33333333-3333-4333-8333-333333333333')),
  'rows:1', 'ann''s phone keeps the backup current');
select is((select passkey_id || ':' || encode(passkey_sealed_key, 'hex') from public.messages_backups
           where profile_id = pg_temp.fx('ann')),
  'cred_A-1:5ea1', 'and the sealed key stays');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set key_id = %L, ciphertext = %L, passkey_id = %L, passkey_sealed_key = %L where profile_id = %L',
  '44444444-4444-4444-8444-444444444444', '\xaa05', 'cred_A-1', '\x5ea2', pg_temp.fx('ann'))),
  'rows:1', 'ann makes a new key and seals it for the same passkey');
select is((select passkey_id || ':' || encode(passkey_sealed_key, 'hex') from public.messages_backups
           where profile_id = pg_temp.fx('ann')),
  'cred_A-1:5ea2', 'and the new sealed key is kept');

-- As app version 0.42.0 does it: nothing said of the passkey.
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set key_id = %L, ciphertext = %L where profile_id = %L',
  '55555555-5555-4555-8555-555555555555', '\xaa06', pg_temp.fx('ann'))),
  'rows:1', 'an app that knows nothing of passkeys makes a new key');
select ok((select passkey_id is null and passkey_sealed_key is null from public.messages_backups
           where profile_id = pg_temp.fx('ann')),
  'and the old key''s sealed copy goes with it');

-- ── Deleting ────────────────────────────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'delete from public.messages_backups where profile_id = %L', pg_temp.fx('ann'))),
  'rows:1', 'ann deletes her own backup');

select is(pg_temp.fetch('ann'), 'none', 'with no backup, a fetch returns nothing');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext) values (%L, %L, %L)', pg_temp.fx('ann'), '11111111-1111-4111-8111-111111111111', '\xdd')),
  'rows:1', 'ann adds a backup again');

delete from public.profiles where id = pg_temp.fx('ann');

select is((select count(*)::int from public.messages_backups where profile_id = pg_temp.fx('ann')), 0,
  'the backup goes with the profile');
select is((select count(*)::int from public.messages_backup_tries where profile_id = pg_temp.fx('ann')), 0,
  'and so do the tries');

select * from finish();
rollback;
