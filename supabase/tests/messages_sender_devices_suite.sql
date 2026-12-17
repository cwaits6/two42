-- Messages sender devices suite: conversation_devices(), which tells a phone
-- the person each device in a conversation is registered to, so it can check
-- the person an MLS credential names. Someone who can read the conversation
-- gets every current reader's devices and every device that stored a row in
-- it, so a person who has left still resolves as the sender of what they
-- wrote. Anyone else, in the same church or another, gets nothing.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_sender_devices_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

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
  perform set_config('request.jwt.claims',
    json_build_object('sub', _id, 'role', 'authenticated')::text, true);
  set local role authenticated;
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
grant select on fx to authenticated;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- The fixture key of every device the person is told about, with its owner's key.
create function pg_temp.devices_for(_who text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select coalesce(string_agg(dk.key || ''='' || pk.key, '','' order by dk.key), '''')
       from public.conversation_devices(%L) d
       join pg_temp.fx dk on dk.id = d.device_id
       join pg_temp.fx pk on pk.id = d.profile_id',
    pg_temp.fx('chat')));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G with ann, ben, cat, dee and eli; pen is pending. Church B:
-- bob. ann starts a chat with ben, cat and dee; eli is not in it.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Sender Church', true), (_other, 'Other Sender Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@sender.test', r)
from (values
  ('ann', 'org', 'member'), ('ben', 'org', 'member'), ('cat', 'org', 'member'), ('dee', 'org', 'member'),
  ('eli', 'org', 'member'), ('pen', 'org', 'pending'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), 'member'
from (values
  ('org', 'g', 'ann'), ('org', 'g', 'ben'), ('org', 'g', 'cat'), ('org', 'g', 'dee'), ('org', 'g', 'eli'),
  ('org', 'g', 'pen'), ('other_org', 'bg', 'bob')
) v (o, g, k)
on conflict (group_id, profile_id) do nothing;

-- One device each, named <who>_1.
do $$
declare _who text; _id uuid;
begin
  foreach _who in array array['ann', 'ben', 'cat', 'dee', 'eli', 'bob'] loop
    _id := gen_random_uuid();
    perform pg_temp.ask(pg_temp.fx(_who), format(
      'select public.device_register(%L, decode(%L, %L))', _id, md5(_who) || md5(_who || 'key'), 'hex'));
    insert into fx values (_who || '_1', _id);
  end loop;
end $$;

insert into fx values ('chat', pg_temp.ask(pg_temp.fx('ann'), format(
  'select public.conversation_start_chat(array[%L, %L, %L]::uuid[])',
  pg_temp.fx('ben'), pg_temp.fx('cat'), pg_temp.fx('dee')))::uuid);

select isnt(
  pg_temp.ask(pg_temp.fx('ann'), format(
    'select public.conversation_commit(%L, %L, 0, decode(%L, %L))', pg_temp.fx('chat'), pg_temp.fx('ann_1'), 'c0', 'hex')),
  null, 'the chat gets its first commit');
select is(
  pg_temp.ask(pg_temp.fx('cat'), format(
    'select public.mls_message_send(%L, %L, %L, 1, decode(%L, %L))',
    pg_temp.fx('chat'), pg_temp.fx('cat_1'), 'application', 'c0ffee', 'hex')) ~ '^[0-9]+$',
  true, 'cat sends a message in it');

-- ── Someone in the conversation ─────────────────────────────────────────────
select is(pg_temp.devices_for('ann'), 'ann_1=ann,ben_1=ben,cat_1=cat,dee_1=dee',
  'a reader gets every current reader''s device and the person it is registered to');
select is(pg_temp.devices_for('ben'), 'ann_1=ann,ben_1=ben,cat_1=cat,dee_1=dee',
  'so does someone who has sent nothing');

select is(pg_temp.ask(pg_temp.fx('cat'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))), '',
  'cat leaves the chat');
select is(pg_temp.ask(pg_temp.fx('dee'), format('select public.conversation_leave(%L)', pg_temp.fx('chat'))), '',
  'dee, who sent nothing, leaves too');
select is(pg_temp.devices_for('ann'), 'ann_1=ann,ben_1=ben,cat_1=cat',
  'someone who left still resolves as the sender of what they sent; someone who sent nothing does not');

-- ── Anyone else ─────────────────────────────────────────────────────────────
select is(pg_temp.devices_for('cat'), '', 'someone who left gets nothing');
select is(pg_temp.devices_for('eli'), '', 'someone in the church who isn''t in the conversation gets nothing');
select is(pg_temp.devices_for('bob'), '', 'another church''s member gets nothing');
select is(pg_temp.devices_for('pen'), 'MS003', 'a pending person is refused');

select is(
  (select has_function_privilege('anon', 'public.conversation_devices(uuid)', 'execute')),
  false, 'anon can''t call it');

select * from finish();
rollback;
