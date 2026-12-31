-- Signing in with a passkey: every passkey that opens a Messages backup, kept
-- in step with the one an older app knows; what deleting a passkey leaves; the
-- offer each person sees once; and the queue behind the "passkey added" email.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/passkey_sign_in_suite.sql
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

-- A passkey as Supabase Auth keeps it; its credential id is the bytes of the name.
create function pg_temp.add_passkey(_who text, _name text) returns void language sql as $$
  insert into auth.webauthn_credentials (user_id, credential_id, public_key)
  values (pg_temp.fx(_who), convert_to(_name, 'utf8'), '\x01');
$$;

-- The same id as the app writes it: base64url without padding.
create function pg_temp.b64(_name text) returns text language sql immutable as $$
  select translate(encode(convert_to(_name, 'utf8'), 'base64'), E'+/=\n', '-_');
$$;

create function pg_temp.state(_who text, _field text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format('select public.own_passkey_state() ->> %L', _field));
$$;

create function pg_temp.opens(_who text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who),
    'select string_agg(p ->> ''opens_backup'', '','' order by p ->> ''created_at'', p ->> ''id'')
       from jsonb_array_elements(public.own_passkey_state() -> ''passkeys'') p');
$$;

create function pg_temp.claim(_who text, _here boolean default false) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format('select public.passkey_offer_claim(%L)', _here));
$$;

-- A stored backup and its copies, as text, to compare before and after.
create function pg_temp.backup(_who text) returns text language sql as $$
  select (select b::text from public.messages_backups b where b.profile_id = pg_temp.fx(_who)) || '|' ||
         coalesce((select string_agg(p::text, ';' order by p.passkey_id)
                   from public.messages_backup_passkeys p where p.profile_id = pg_temp.fx(_who)), '');
$$;

create function pg_temp.copies(_who text) returns text language sql as $$
  select coalesce(string_agg(p.passkey_id || ':' || encode(p.sealed_key, 'hex'), ',' order by p.passkey_id), '')
  from public.messages_backup_passkeys p where p.profile_id = pg_temp.fx(_who);
$$;

create function pg_temp.replace(_who text, _key uuid, _passkeys jsonb, _over uuid[] default '{}') returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.messages_backup_replace(%L, %L, %L, %L)', _key, '\xaa', _passkeys, _over));
$$;

create function pg_temp.add_copy(_who text, _key uuid, _passkey text, _sealed text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.messages_backup_passkey_add(%L, %L, %L)', _key, _passkey, _sealed));
$$;

\set k1 '\'11111111-1111-4111-8111-111111111111\''
\set k2 '\'22222222-2222-4222-8222-222222222222\''
\set k3 '\'33333333-3333-4333-8333-333333333333\''

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: ann, ben, cat and dot, members; pen, still pending. Church B: bob.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Passkey Church', true), (_other, 'Other Church', true);
  insert into fx values ('org', _org), ('other_org', _other);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@passkeys.test', r)
from (values
  ('ann', 'org', 'member'), ('ben', 'org', 'member'), ('cat', 'org', 'member'), ('dot', 'org', 'member'),
  ('pen', 'org', 'pending'), ('bob', 'other_org', 'member')
) v (k, o, r);

-- ── An older app knows one passkey ──────────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'insert into public.messages_backups (profile_id, key_id, ciphertext, passkey_id, passkey_sealed_key) values (%L, %L, %L, %L, %L)',
  pg_temp.fx('ann'), :k1, '\xaa', pg_temp.b64('one'), '\x01')),
  'rows:1', 'an older app turns on backup with its passkey');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':01', 'and the passkey joins the list');
select is((select org_id from public.messages_backup_passkeys where profile_id = pg_temp.fx('ann')), pg_temp.fx('org'),
  'in ann''s church');

select is(pg_temp.add_copy('ann', :k1, pg_temp.b64('two'), '\x02'), 'true', 'a newer app lets a second passkey open it');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':01,' || pg_temp.b64('two') || ':02',
  'and the first keeps its copy');
select is((select passkey_id from public.messages_backups where profile_id = pg_temp.fx('ann')), pg_temp.b64('one'),
  'the older app still finds the passkey it knows');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set ciphertext = %L where profile_id = %L and key_id = %L', '\xab', pg_temp.fx('ann'), :k1)),
  'rows:1', 'a phone keeps the backup current');
select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set passkey_id = %L, passkey_sealed_key = %L where profile_id = %L and key_id = %L',
  pg_temp.b64('one'), '\x01', pg_temp.fx('ann'), :k1)),
  'rows:1', 'an older app puts its copy back');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':01,' || pg_temp.b64('two') || ':02', 'and neither drops a passkey');

select is(pg_temp.attempt(pg_temp.fx('ann'), format(
  'update public.messages_backups set key_id = %L, ciphertext = %L, passkey_id = %L, passkey_sealed_key = %L where profile_id = %L',
  :k2, '\xac', pg_temp.b64('one'), '\x11', pg_temp.fx('ann'))),
  'rows:1', 'an older app makes a new key with the passkey it knows');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':11', 'and the copies of the old key go');

-- ── Storing a backup and its passkeys together ──────────────────────────────
select is(pg_temp.replace('ann', :k3, jsonb_build_array(
    jsonb_build_object('id', pg_temp.b64('one'), 'sealed', '\x31'),
    jsonb_build_object('id', pg_temp.b64('two'), 'sealed', '\x32')), array[:k1]::uuid[]),
  'changed', 'a backup under a key nobody named stays');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':11', 'with its passkeys');

select is(pg_temp.replace('ann', :k3, jsonb_build_array(
    jsonb_build_object('id', pg_temp.b64('one'), 'sealed', '\x31'),
    jsonb_build_object('id', pg_temp.b64('two'), 'sealed', '\x32')), array[:k2]::uuid[]),
  'saved', 'a new key takes the place of the one it names');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':31,' || pg_temp.b64('two') || ':32', 'with every confirmed passkey');
select is((select passkey_id || ':' || encode(passkey_sealed_key, 'hex') from public.messages_backups where profile_id = pg_temp.fx('ann')),
  pg_temp.b64('one') || ':31', 'and one for an older app');

select is(pg_temp.add_copy('ann', :k3, pg_temp.b64('three'), '\x33'), 'true', 'a third passkey is added');
select is(pg_temp.replace('ann', :k3, '[]'), 'saved', 'a write tried again finds its own key');
select is(pg_temp.copies('ann'), pg_temp.b64('one') || ':31,' || pg_temp.b64('three') || ':33,' || pg_temp.b64('two') || ':32',
  'and leaves the passkeys there');

select is(pg_temp.replace('ann', :k1, jsonb_build_array(jsonb_build_object('id', pg_temp.b64('two'), 'sealed', '\x42')), array[:k3]::uuid[]),
  'saved', 'a new key confirmed with one passkey alone');
select is(pg_temp.copies('ann'), pg_temp.b64('two') || ':42', 'stops the others opening the backup');

select is(pg_temp.replace('ann', :k2, jsonb_build_array(jsonb_build_object('id', 'not base64url!', 'sealed', '\x42')), array[:k1]::uuid[]),
  '23514', 'a passkey id that can''t be one is refused');
select is((select key_id::text from public.messages_backups where profile_id = pg_temp.fx('ann')), :k1,
  'and the backup is as it was');

select is(pg_temp.ask(pg_temp.fx('ann'), format(
  'select public.messages_backup_replace(%L, %L, %L, %L, %L)', :k3, '\xaa', '[]', array[:k1]::uuid[], '{}'::text[])),
  'changed', 'a backup with a passkey the person wasn''t asked for stays');
select is(pg_temp.copies('ann'), pg_temp.b64('two') || ':42', 'and so does that passkey');
select is(pg_temp.ask(pg_temp.fx('ann'), format(
  'select public.messages_backup_replace(%L, %L, %L, %L, %L)', :k3,  '\xaa',
  jsonb_build_array(jsonb_build_object('id', pg_temp.b64('two'), 'sealed', '\x42')), array[:k1]::uuid[], array[pg_temp.b64('two')])),
  'saved', 'it goes once they were asked for each');
select is(pg_temp.replace('ann', :k1, jsonb_build_array(jsonb_build_object('id', pg_temp.b64('two'), 'sealed', '\x42')), array[:k3]::uuid[]),
  'saved', 'and back again');

select is(pg_temp.replace('ben', :k1, '[]'), 'saved', 'a first backup needs no passkey');
select is(pg_temp.copies('ben'), '', 'and lists none');
select is(pg_temp.add_copy('ben', :k2, pg_temp.b64('b'), '\x01'), 'false', 'a phone holding another key adds nothing');
select is(pg_temp.add_copy('ben', :k1, pg_temp.b64('b'), '\x01'), 'true', 'a backup with a key alone gains a passkey');
select is((select passkey_id from public.messages_backups where profile_id = pg_temp.fx('ben')), pg_temp.b64('b'),
  'which an older app can use too');
select is(pg_temp.add_copy('cat', :k1, pg_temp.b64('c'), '\x01'), 'false', 'nothing is added where there is no backup');

insert into public.messages_backup_passkeys (profile_id, org_id, key_id, passkey_id, sealed_key)
select pg_temp.fx('ben'), pg_temp.fx('org'), :k1, 'more-' || n, '\x01' from generate_series(1, 49) n;
select is(pg_temp.add_copy('ben', :k1, 'one-too-many', '\x01'), 'false', 'a person has at most 50');
select is(pg_temp.add_copy('ben', :k1, pg_temp.b64('b'), '\x02'), 'true', 'and one already there can still change');
delete from public.messages_backup_passkeys where profile_id = pg_temp.fx('ben') and passkey_id like 'more-%';

-- ── Nobody else's ───────────────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.fx(who), 'select count(*)::text from public.messages_backup_passkeys where profile_id = ' || quote_literal(pg_temp.fx('ann'))),
  '0', who || ' reads none of ann''s')
from (values ('ben'), ('bob')) v (who);
select is(pg_temp.attempt(pg_temp.fx(who), format('delete from public.messages_backup_passkeys where profile_id = %L', pg_temp.fx('ann'))),
  'rows:0', who || ' deletes none of ann''s')
from (values ('ben'), ('bob')) v (who);
select is(pg_temp.attempt(pg_temp.fx(who), format('update public.messages_backup_passkeys set sealed_key = %L where profile_id = %L', '\xbb', pg_temp.fx('ann'))),
  'rows:0', who || ' changes none of ann''s')
from (values ('ben'), ('bob')) v (who);
select is(pg_temp.attempt(pg_temp.fx(who), format(
  'insert into public.messages_backup_passkeys (profile_id, key_id, passkey_id, sealed_key) values (%L, %L, %L, %L)',
  pg_temp.fx('ann'), :k1, 'x', '\xbb')),
  why, who || ' adds none for ann')
from (values ('ben', '42501'), ('bob', 'MS010')) v (who, why);
select is(pg_temp.attempt(null, 'select * from public.messages_backup_passkeys'), '42501', 'anon can''t read the table');
select is(pg_temp.ask(null, sql), '42501', 'anon can''t call ' || split_part(split_part(sql, 'public.', 2), '(', 1))
from (values
  ('select public.messages_backup_replace(gen_random_uuid(), ''\x01'', ''[]'', ''{}'')'),
  ('select public.messages_backup_passkey_add(gen_random_uuid(), ''x'', ''\x01'')::text'),
  ('select public.own_passkey_state()::text'),
  ('select public.passkey_offer_claim(true)::text')) v (sql);

-- ── What a person reads of their passkeys ───────────────────────────────────
select is(pg_temp.opens('ann'), null, 'ann has no passkey on her account');
select is(pg_temp.state('ann', 'deleted_opens_backup'), 'true', 'so the one that opens her backup is gone from it');
select pg_temp.add_passkey('ann', 'other');
select is(pg_temp.opens('ann'), 'false', 'a passkey that opens nothing says so');
select is(pg_temp.state('ann', 'deleted_opens_backup'), 'true', 'and doesn''t end the warning');
select pg_temp.add_passkey('ann', 'two');
select is(pg_temp.opens('ann'), (select string_agg((convert_from(credential_id, 'utf8') = 'two')::text, ',' order by id)
    from auth.webauthn_credentials where user_id = pg_temp.fx('ann')), 'the one that opens the backup says so');
select is(pg_temp.state('ann', 'deleted_opens_backup'), 'false', 'and ends the warning');
select is(pg_temp.add_copy('ann', :k1, pg_temp.b64('gone'), '\x77'), 'true', 'a deleted one opens it as well');
select is(pg_temp.state('ann', 'deleted_opens_backup'), 'false', 'which matters to nobody while another on the account does');
select is(pg_temp.state('ben', 'passkeys'), '[]', 'ben sees none of ann''s passkeys');
select is(pg_temp.state('cat', 'deleted_opens_backup'), 'false', 'no backup, no warning');

-- ── Deleting a passkey leaves the backup alone ──────────────────────────────
create temp table before_delete on commit drop as select pg_temp.backup('ann') as was;
delete from auth.webauthn_credentials where user_id = pg_temp.fx('ann');
select is(pg_temp.backup('ann'), (select was from before_delete), 'the backup and every copy are as they were');
select is(pg_temp.state('ann', 'deleted_opens_backup'), 'true', 'and the warning is back');

-- ── The offer ───────────────────────────────────────────────────────────────
select is(pg_temp.state('cat', 'offer_due'), 'true', 'cat was never offered a passkey');
select is(pg_temp.claim('cat'), 'true', 'the offer is hers to show');
select is(pg_temp.claim('cat'), 'false', 'once, on whichever phone or browser asks next');
select is(pg_temp.state('cat', 'offer_due'), 'false', 'and is no longer due');
select is(pg_temp.claim('pen'), 'true', 'a person waiting for approval gets it too');

select pg_temp.add_passkey('dot', 'dots');
select is(pg_temp.state('dot', 'offer_due'), 'false', 'someone with a passkey is due none');
select is(pg_temp.claim('dot'), 'false', 'and gets none');
select is((select count(*)::int from private.passkey_offers where user_id = pg_temp.fx('dot')), 0, 'without it being used up');

select is(pg_temp.claim('ann'), 'false', 'none while a deleted passkey opens a backup that isn''t on here');
select is(pg_temp.state('ann', 'offer_due'), 'true', 'and it isn''t used up');
select is(pg_temp.claim('ann', true), 'true', 'a phone with backup on still makes it');

-- ── Telling a deleted passkey from another failure ──────────────────────────
select is(pg_temp.ask(null, format('select public.passkey_registered(%L)', pg_temp.b64('dots'))), 'true', 'a passkey on an account is known');
select is(pg_temp.ask(null, format('select public.passkey_registered(%L)', v.id)), 'false', v.what)
from (values
  (pg_temp.b64('two'), 'a deleted one is not'), ('', 'nor nothing'), ('not base64url!', 'nor text that is no id'),
  ('a', 'nor half an id'), (repeat('a', 1401), 'nor one too long')) v (id, what);

-- ── The email ───────────────────────────────────────────────────────────────
select is((select count(*)::int from private.passkey_notices where user_id = pg_temp.fx('dot')), 1, 'each passkey queues one email');
select is((select count(*)::int from private.passkey_notices where user_id = pg_temp.fx('ann')), 2, 'for every one added, deleted since or not');

select is(pg_temp.ask(pg_temp.fx('ann'), sql), '42501', 'nobody signed in can call ' || split_part(split_part(sql, 'public.', 2), '(', 1))
from (values ('select count(*)::text from public.passkey_notices_claim(10)'),
             ('select public.passkey_notice_settle(gen_random_uuid(), ''sent'')::text')) v (sql);
select is(pg_temp.ask(pg_temp.fx('ann'), 'select count(*)::text from private.' || t), '42501', 'nor read ' || t)
from (values ('passkey_notices'), ('passkey_offers')) v (t);

delete from private.passkey_notices where user_id <> pg_temp.fx('dot');
create temp table claimed on commit drop as select * from public.passkey_notices_claim(10);
select is((select email from claimed), 'dot@passkeys.test', 'a run gets the sign-in address');
select is((select count(*)::int from public.passkey_notices_claim(10)), 0, 'and the next run nothing');

update private.passkey_notices set claimed_at = now() - interval '11 minutes';
select is((select count(*)::int from public.passkey_notices_claim(10)), 1, 'a claim whose run stopped is taken over');

select public.passkey_notice_settle((select id from claimed), 'retry');
select ok((select claimed_at is null and attempts = 1 and send_after = now() + interval '5 minutes' from private.passkey_notices),
  'one Resend refused waits 5 minutes');
select is((select count(*)::int from public.passkey_notices_claim(10)), 0, 'and is not due before that');
select public.passkey_notice_settle((select id from claimed), 'later', now() + interval '3 hours');
select ok((select attempts = 1 and send_after = now() + interval '3 hours' from private.passkey_notices), 'the quota counts as no try');

update private.passkey_notices set send_after = now(), created_at = now() - interval '36 days';
select is((select count(*)::int from public.passkey_notices_claim(10)), 0, 'after 35 days it is not sent');
select is((select count(*)::int from private.passkey_notices), 0, 'and is gone');

select pg_temp.add_passkey('cat', 'cats');
select public.passkey_notice_settle((select id from public.passkey_notices_claim(10)), 'sent');
select is((select count(*)::int from private.passkey_notices), 0, 'a sent one is gone');

-- A queue that fails never refuses the passkey.
alter table private.passkey_notices add constraint broken check (false) not valid;
select lives_ok($$ select pg_temp.add_passkey('cat', 'second') $$, 'a passkey is added even when its email can''t be queued');
alter table private.passkey_notices drop constraint broken;

-- ── Going with the person and the backup ────────────────────────────────────
select is(pg_temp.attempt(pg_temp.fx('ann'), format('delete from public.messages_backups where profile_id = %L', pg_temp.fx('ann'))),
  'rows:1', 'ann turns backup off');
select is(pg_temp.copies('ann'), '', 'and its passkey copies go');
delete from public.profiles where id = pg_temp.fx('ben');
select is(pg_temp.copies('ben'), '', 'they go with the profile too');
delete from auth.users where id = pg_temp.fx('cat');
select is((select count(*)::int from private.passkey_offers where user_id = pg_temp.fx('cat')), 0, 'and the offer with the account');

select * from finish();
rollback;
