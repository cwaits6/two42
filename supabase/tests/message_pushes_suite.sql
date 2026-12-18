-- Message pushes: the notify mark a sender's phone sets on a new text, photo
-- or mention, the request a marked row makes to send-message-pushes, and who
-- message_push_recipients() hands that function. An unmarked row, a row sent
-- by an app version without the mark, and every kind of row but an
-- application message push nothing; the request carries the row's id and
-- org and nothing else.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/message_pushes_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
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

-- As the person: rows:<n> on success, the SQLSTATE on failure.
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

-- Registers a device for the person under <who>_<n> with a key of its own.
create function pg_temp.device(_who text, _n integer default 1) returns text language plpgsql as $$
declare _id uuid := gen_random_uuid(); r text;
begin
  r := pg_temp.ask(pg_temp.fx(_who), format(
    'select public.device_register(%L, decode(%L, %L))', _id, md5(_who || _n) || md5(_who), 'hex'));
  if r = '' then
    insert into fx values (_who || '_' || _n, _id);
  end if;
  return r;
end $$;

-- An application row from the person's device at the given epoch: the
-- sequence number, or the SQLSTATE.

-- An application row through the form with the mark: the sequence number, or the SQLSTATE.
create function pg_temp.send_marked(_who text, _device text, _conversation text, _notify boolean,
                                    _type text default 'application', _id uuid default gen_random_uuid())
  returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.mls_message_send(%L, %L, %L, 0, decode(%L, %L), %L, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(_device), _type, 'c0ffee', 'hex', _id, _notify));
$$;

-- The same, through the form every installed app version calls.
create function pg_temp.send_unmarked(_who text, _device text, _conversation text) returns text language sql as $$
  select pg_temp.ask(pg_temp.fx(_who), format(
    'select public.mls_message_send(%L, %L, %L, 0, decode(%L, %L))',
    pg_temp.fx(_conversation), pg_temp.fx(_device), 'application', 'c0ffee', 'hex'));
$$;

create function pg_temp.notify_of(_conversation text, _seq text) returns boolean language sql stable as $$
  select notify from public.mls_messages where conversation_id = pg_temp.fx(_conversation) and seq = _seq::bigint;
$$;

create function pg_temp.id_of(_conversation text, _seq text) returns uuid language sql stable as $$
  select id from public.mls_messages where conversation_id = pg_temp.fx(_conversation) and seq = _seq::bigint;
$$;

-- The requests made to send-message-pushes since the savepoint.
create function pg_temp.push_requests() returns setof jsonb language sql stable as $$
  select convert_from(q.body, 'utf8')::jsonb
  from net.http_request_queue q
  where q.url like '%/functions/v1/send-message-pushes'
  order by q.id;
$$;

create function pg_temp.recipients(_conversation text, _seq text, _org text default 'org') returns text
  language sql stable as $$
  select coalesce(string_agg(f.key, ',' order by f.key), '')
  from public.message_push_recipients(pg_temp.id_of(_conversation, _seq), pg_temp.fx(_org)) r
  join fx f on f.id = r.profile_id;
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, tia, kim and pending pen are members).
-- Church B: bob, in a group of his own.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
    values (_org, 'Push Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@pushes.test', r)
from (values
  ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('tia', 'org', 'member'), ('kim', 'org', 'member'),
  ('pen', 'org', 'pending'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'tia', 'member'),
  ('org', 'g', 'kim', 'member'), ('org', 'g', 'pen', 'member'), ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

select is(pg_temp.device('lee'), '', 'lee registers a device');
select is(pg_temp.device('mem'), '', 'mem registers a device');
select is(pg_temp.device('bob'), '', 'bob registers a device');

-- The secrets the request is sent with, made up here; any the stack has are
-- put back by the rollback.
delete from vault.secrets where name in ('cron_project_url', 'cron_service_role_key');
select vault.create_secret('http://functions.test', 'cron_project_url');
select vault.create_secret('test-service-key', 'cron_service_role_key');
delete from net.http_request_queue;

-- ── The mark ────────────────────────────────────────────────────────────────
select has_column('public', 'mls_messages', 'notify', 'a row says whether it is worth a notification');
select col_default_is('public', 'mls_messages', 'notify', 'false', 'and it is not, unless the sender says so');
select ok(
  (select col_description('public.mls_messages'::regclass, attnum) like '%never its text, its author in the chat or whom it mentions%'
     from pg_attribute where attrelid = 'public.mls_messages'::regclass and attname = 'notify'),
  'the column says what it reveals');

select is(pg_temp.send_unmarked('lee', 'lee_1', 'gc'), '1', 'the form installed app versions call still stores a row');
select is(pg_temp.notify_of('gc', '1'), false, 'and never marks it');
select is((select count(*)::int from pg_temp.push_requests()), 0, 'so nothing is pushed');

select is(pg_temp.send_marked('lee', 'lee_1', 'gc', false), '2', 'the new form stores an unmarked row');
select is(pg_temp.notify_of('gc', '2'), false, 'unmarked');
select is((select count(*)::int from pg_temp.push_requests()), 0, 'which pushes nothing');

select is(pg_temp.send_marked('lee', 'lee_1', 'gc', true), '3', 'and a marked one');
select is(pg_temp.notify_of('gc', '3'), true, 'marked');
select is((select count(*)::int from pg_temp.push_requests()), 1, 'which asks for one push');
select is(
  (select r from pg_temp.push_requests() r),
  jsonb_build_object('message_id', pg_temp.id_of('gc', '3'), 'org_id', pg_temp.fx('org')),
  'carrying the row''s id and org and nothing else');
select is(
  (select q.headers ->> 'Authorization' from net.http_request_queue q
    where q.url = 'http://functions.test/functions/v1/send-message-pushes'),
  'Bearer test-service-key', 'to send-message-pushes, with the service key');
select is(
  (select count(*)::int from private.message_push_requests m join net.http_request_queue q on q.id = m.request_id),
  1, 'and the request is noted, so the scheduled jobs check leaves its answer out');

select is(pg_temp.send_marked('lee', 'lee_1', 'gc', true, 'proposal'), '4', 'a proposal with the mark is stored');
select is(pg_temp.notify_of('gc', '4'), false, 'without it');
select is((select count(*)::int from pg_temp.push_requests()), 1, 'and pushes nothing');

select is(
  pg_temp.send_marked('lee', 'lee_1', 'gc', true, 'application', pg_temp.id_of('gc', '3')),
  '3', 'sending a marked row again returns its first number');
select is((select count(*)::int from pg_temp.push_requests()), 1, 'and pushes nothing more');

select is(pg_temp.send_marked('mem', 'lee_1', 'gc', true), 'MS003', 'the new form makes the old one''s checks');
select is(pg_temp.send_marked('bob', 'bob_1', 'gc', true), 'MS003', 'another church''s member can''t post with it');

savepoint no_secrets;
delete from vault.secrets where name = 'cron_project_url';
select is(pg_temp.send_marked('mem', 'mem_1', 'gc', true), '5', 'without the secrets a marked row is still stored');
select is((select count(*)::int from pg_temp.push_requests()), 1, 'and no request is made');
rollback to savepoint no_secrets;

-- ── Who it is pushed to ─────────────────────────────────────────────────────
select is(pg_temp.recipients('gc', '3'), 'kim,mem,tia', 'everyone who reads the conversation but its sender and a pending member');
select is(pg_temp.recipients('gc', '2'), '', 'nobody for an unmarked row');
select is(pg_temp.recipients('gc', '4'), '', 'nobody for a proposal');
select is(pg_temp.recipients('gc', '3', 'other_org'), '', 'nobody when asked under another church');

select is(pg_temp.attempt(pg_temp.fx('tia'), format(
  'insert into public.conversation_members (conversation_id, profile_id, muted) values (%L, %L, true)',
  pg_temp.fx('gc'), pg_temp.fx('tia'))), 'rows:1', 'tia mutes the conversation');
select is(pg_temp.recipients('gc', '3'), 'kim,mem', 'a muted conversation isn''t pushed to them');

select is(pg_temp.attempt(pg_temp.fx('kim'), format(
  'insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('kim'), pg_temp.fx('lee'))),
  'rows:1', 'kim blocks lee');
select is(pg_temp.recipients('gc', '3'), 'mem', 'nor is a message from someone they blocked');

delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('mem');
select is(pg_temp.recipients('gc', '3'), '', 'nor one in a group they left');

-- ── Who can call what ───────────────────────────────────────────────────────
select ok(has_function_privilege('authenticated',
  'public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean)', 'execute'), 'a member sends with the mark');
select ok(not has_function_privilege('anon',
  'public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean)', 'execute'), 'a signed-out caller can''t');
select ok(not has_function_privilege('authenticated', 'public.message_push_recipients(uuid, uuid)', 'execute'),
  'no member can ask who a message is pushed to');
select ok(not has_function_privilege('anon', 'public.message_push_recipients(uuid, uuid)', 'execute'),
  'nor can a signed-out caller');
select ok(has_function_privilege('service_role', 'public.message_push_recipients(uuid, uuid)', 'execute'),
  'the push function can');
select ok(not has_function_privilege('authenticated', 'public.mls_messages_push()', 'execute'),
  'no member runs the push trigger''s function');
select ok(not has_table_privilege('authenticated', 'private.message_push_requests', 'select'),
  'no member reads the noted requests');
select is(
  (select count(*)::int from pg_proc p where p.oid = 'public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid)'::regprocedure
     and p.prosrc like '%, false)%'),
  1, 'the old form stores through the new one, unmarked');
select ok(
  (select count(*) from cron.job where jobname = 'prune-message-push-requests') = 1,
  'noted requests are pruned hourly');

select * from finish();
rollback;
