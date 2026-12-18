-- Messages reports suite: what a report carries beyond the one message, and
-- removing a reported message. Earlier messages are read only by the report's
-- reporter and its reviewers; report photos, whose storage policies no lint
-- reads, only by its reviewers, and stored only by its reporter; a removal is
-- recorded only by report_remove_message(), only for a church admin, and read
-- by the conversation's readers; and what a person sent with their reports
-- goes with their account.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/messages_reports_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(126);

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

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;
create function pg_temp.name_of(_id uuid) returns text language sql stable as $$
  select key from fx where id = _id;
$$;

-- Becomes the person, or someone not signed in when _who is 'anon'.
create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  if _who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;

-- As the person: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.attempt(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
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
create function pg_temp.ask(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- An application message from the person's device, stored under _key.
create function pg_temp.post(_who text, _conversation text, _key text) returns text language plpgsql as $$
declare
  _id uuid := gen_random_uuid();
  r text;
begin
  r := pg_temp.ask(_who, format(
    'select public.mls_message_send(%L, %L, %L, %s, %L::bytea, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(_who || '.device'), 'application',
    (select epoch from public.conversations where id = pg_temp.fx(_conversation)), '\x00ff', _id));
  insert into fx values (_key, _id);
  return r;
end $$;

-- One earlier message as the phone sends it.
create function pg_temp.item(_key text, _text text default null, _has_photo boolean default null) returns jsonb
  language sql stable as $$
  select jsonb_strip_nulls(jsonb_build_object('message_id', pg_temp.fx(_key), 'text', _text, 'has_photo', _has_photo));
$$;

-- A report by the person: the report's id, or the SQLSTATE.
create function pg_temp.report(_who text, _message text, _text text, _earlier jsonb, _photos integer default 0)
  returns text language sql as $$
  select pg_temp.ask(_who, format(
    'select public.message_report(%L, %L, null, %L::jsonb, %s)', pg_temp.fx(_message), _text, _earlier, _photos));
$$;

create function pg_temp.photo_key(_org text, _report text, _file text) returns text language sql stable as $$
  select pg_temp.fx(_org) || '/reports/' || pg_temp.fx(_report) || '/' || _file;
$$;

-- An upload as the person: what the Storage service inserts for them.
create function pg_temp.upload(_who text, _key text, _bucket text default 'report-photos') returns text language sql as $$
  select pg_temp.attempt(_who, format(
    'insert into storage.objects (bucket_id, name, owner, owner_id) values (%L, %L, %L, %L)',
    _bucket, _key, pg_temp.fx(_who), pg_temp.fx(_who)));
$$;

create function pg_temp.sees_file(_who text, _key text) returns text language sql as $$
  select pg_temp.ask(_who, format(
    'select count(*) from storage.objects where bucket_id = ''report-photos'' and name = %L', _key));
$$;

create function pg_temp.context_seen(_who text, _report text) returns text language sql as $$
  select pg_temp.ask(_who, format(
    'select count(*) from public.reported_message_context where report_id = %L', pg_temp.fx(_report)));
$$;

create function pg_temp.removals_seen(_who text) returns text language sql as $$
  select pg_temp.ask(_who, 'select count(*) from public.message_removals');
$$;

create function pg_temp.remove(_who text, _report text) returns text language sql as $$
  select pg_temp.attempt(_who, format('select public.report_remove_message(%L)', pg_temp.fx(_report)));
$$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Church A: group G (lee leads; mem, tom, gil and ivy are members) and group H
-- (out leads). ann and amy are church admins in no group. Church B: bob, in group BG,
-- and its church admin bea.
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid();
  _h uuid := gen_random_uuid();
  _bg uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled)
  values (_org, 'Reports Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'G'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@reports.test', r)
from (values
  ('ann', 'org', 'admin'), ('amy', 'org', 'admin'), ('lee', 'org', 'member'), ('mem', 'org', 'member'), ('tom', 'org', 'member'),
  ('gil', 'org', 'member'), ('ivy', 'org', 'member'), ('out', 'org', 'member'),
  ('bob', 'other_org', 'member'), ('bea', 'other_org', 'admin')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.fx(k), r
from (values
  ('org', 'g', 'lee', 'leader'), ('org', 'g', 'mem', 'member'), ('org', 'g', 'tom', 'member'),
  ('org', 'g', 'gil', 'member'), ('org', 'g', 'ivy', 'member'), ('org', 'h', 'out', 'leader'),
  ('other_org', 'bg', 'bob', 'leader')
) v (o, g, k, r)
on conflict (group_id, profile_id) do update set role = excluded.role;

with made as (
  insert into public.devices (id, org_id, profile_id, credential_key)
  select gen_random_uuid(), p.org_id, p.id, decode(repeat('ab', 32), 'hex')
  from fx join public.profiles p on p.id = fx.id
  returning id, profile_id
)
insert into fx select fx.key || '.device', made.id from made join fx on fx.id = made.profile_id;

insert into fx
select 'gc', id from public.conversations where group_id = pg_temp.fx('g')
union all select 'hc', id from public.conversations where group_id = pg_temp.fx('h')
union all select 'bgc', id from public.conversations where group_id = pg_temp.fx('bg');

-- m1..m3 come before the reported m4, m5 after it. h1 and b1 are elsewhere.
select pg_temp.post(w, c, k)
from (values
  ('mem', 'gc', 'm1'), ('tom', 'gc', 'm2'), ('mem', 'gc', 'm3'), ('mem', 'gc', 'm4'), ('mem', 'gc', 'm5'),
  ('out', 'hc', 'h1'), ('bob', 'bgc', 'b1')
) v (w, c, k);
select is((select count(*)::int from public.mls_messages where id in (select id from fx where key ~ '^[mhb][0-9]$')),
  7, 'the fixture''s messages are stored');

-- ── A report with earlier messages and photos ───────────────────────────────
select is(pg_temp.report('gil', 'm4', null, '[]'), 'MS005', 'a report needs the message''s text or a photo');
select is(pg_temp.report('gil', 'm4', 'said', '[]', 11), 'MS005', 'a report carries at most 10 photos');
select is(pg_temp.report('gil', 'm4', 'said', '[]', -1), 'MS005', 'and never fewer than none');
select is(pg_temp.report('gil', 'm4', 'said', '{}'), 'MS005', 'earlier messages are a list');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(
    pg_temp.item('m1', 'a'), pg_temp.item('m2', 'b'), pg_temp.item('m3', 'c'),
    pg_temp.item('m1', 'd'), pg_temp.item('m2', 'e'), pg_temp.item('m3', 'f'))),
  'MS005', 'a report carries at most 5 earlier messages');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m5', 'later'))),
  'MS005', 'a message from after the reported one isn''t an earlier message');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m4', 'itself'))),
  'MS005', 'nor is the reported message itself');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('h1', 'elsewhere'))),
  'MS005', 'nor a message from another conversation');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('b1', 'elsewhere'))),
  'MS005', 'nor a message from another church');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m1', 'a'), pg_temp.item('m1', 'b'))),
  'MS005', 'an earlier message is sent once');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m1'))),
  'MS005', 'an earlier message needs its text or a photo');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m1', '   '))),
  'MS005', 'and spaces aren''t text');
select is(pg_temp.report('gil', 'm4', 'said', jsonb_build_array(pg_temp.item('m1', repeat('x', 4001)))),
  'MS005', 'an earlier message''s text is at most 4000 characters');
select is(pg_temp.report('gil', 'm4', 'said', '["m1"]'), 'MS005', 'an earlier message is an object');
select is(pg_temp.report('gil', 'm4', 'said', '[{"message_id": "not-an-id", "text": "a"}]'),
  'MS005', 'with a message id');
select is(pg_temp.report('out', 'm4', 'said', jsonb_build_array(pg_temp.item('m1', 'a'))),
  'MS006', 'nobody reports a message they can''t read, earlier messages or not');
select is(
  (select count(*)::int from public.reported_messages where org_id = pg_temp.fx('org'))
  + (select count(*)::int from public.reported_message_context where org_id = pg_temp.fx('org')),
  0, 'none of those stored a report or an earlier message');

-- tom reports m4, a photo with no words, with the three messages before it
-- given newest first; gil reports it too, with one.
insert into fx select 'r1', pg_temp.report('tom', 'm4', null, jsonb_build_array(
  pg_temp.item('m3', ' third ', true), pg_temp.item('m2', null, true), pg_temp.item('m1', 'first')), 2)::uuid;
insert into fx select 'r2', pg_temp.report('gil', 'm4', 'what it said', jsonb_build_array(pg_temp.item('m3', 'third')), 1)::uuid;
select isnt(pg_temp.fx('r1'), null, 'a photo with no words is reported, with earlier messages');
select is(
  (select concat_ws('/', coalesce(reported_text, 'no text'), photo_count, pg_temp.name_of(reporter_id), pg_temp.name_of(sender_profile_id))
     from public.reported_messages where id = pg_temp.fx('r1')),
  'no text/2/tom/mem', 'the report keeps how many photos the message has');
select is(
  (select string_agg(concat_ws('/', position, pg_temp.name_of(message_id), pg_temp.name_of(sender_profile_id),
                               coalesce(body, 'no text'), has_photo), ', ' order by position)
     from public.reported_message_context where report_id = pg_temp.fx('r1')),
  '1/m1/mem/first/f, 2/m2/tom/no text/t, 3/m3/mem/third/t',
  'earlier messages are stored oldest first, each with the sender the server recorded and its trimmed text');
select is(
  (select count(*)::int from public.reported_message_context
    where report_id = pg_temp.fx('r1')
      and (org_id <> pg_temp.fx('org') or conversation_id <> pg_temp.fx('gc'))),
  0, 'each in the report''s own church and conversation');
select is(
  pg_temp.report('tom', 'm4', 'again', jsonb_build_array(pg_temp.item('m1', 'changed')), 5),
  pg_temp.fx('r1')::text, 'reporting the same message twice returns the first report');
select is(
  (select concat_ws('/', coalesce(r.reported_text, 'no text'), r.photo_count,
          (select count(*) from public.reported_message_context c where c.report_id = r.id),
          (select body from public.reported_message_context c where c.report_id = r.id and c.position = 1))
     from public.reported_messages r where r.id = pg_temp.fx('r1')),
  'no text/2/3/first', 'and changes nothing of it');
insert into fx select 'r3', pg_temp.ask('ivy', format(
  'select public.message_report(%L, %L, %L)', pg_temp.fx('m4'), 'said', 'unkind'))::uuid;
select is(
  (select concat_ws('/', r.reported_text, r.note, r.photo_count,
          (select count(*) from public.reported_message_context c where c.report_id = r.id))
     from public.reported_messages r where r.id = pg_temp.fx('r3')),
  'said/unkind/0/0', 'a report with only text and a note is still taken, with no photos or earlier messages');

-- ── Who reads earlier messages ──────────────────────────────────────────────
select is(pg_temp.context_seen('tom', 'r1'), '3', 'the reporter reads their report''s earlier messages');
select is(pg_temp.context_seen('ann', 'r1'), '3', 'a church admin reads them');
select is(pg_temp.context_seen('lee', 'r1'), '3', 'the group''s leader reads them, for a group chat');
select is(pg_temp.context_seen('gil', 'r1'), '0', 'another reporter of the same message reads none of them');
select is(pg_temp.ask('gil', 'select count(*) from public.reported_message_context'),
  '1', 'only their own report''s');
select is(pg_temp.context_seen('mem', 'r1'), '0', 'the reported sender reads none');
select is(pg_temp.context_seen('out', 'r1'), '0', 'another group''s leader reads none');
select is(pg_temp.context_seen('bob', 'r1'), '0', 'another church''s member reads none');
select is(pg_temp.context_seen('bea', 'r1'), '0', 'another church''s admin reads none');
select is(pg_temp.context_seen('anon', 'r1'), '42501', 'someone not signed in is refused');
select is(pg_temp.ask('mem', format('select public.report_readable(%L)', pg_temp.fx('r1'))),
  'false', 'report_readable() says no for the reported sender');
select is(pg_temp.ask('bea', format('select public.report_readable(%L)', pg_temp.fx('r1'))),
  'false', 'and for another church''s admin');
select is(pg_temp.attempt('tom', format(
  'insert into public.reported_message_context (report_id, position, message_id, conversation_id, body)
   values (%L, 4, %L, %L, %L)', pg_temp.fx('r1'), pg_temp.fx('m5'), pg_temp.fx('gc'), 'added')),
  '42501', 'an earlier message is never written straight to the table');
select is(pg_temp.attempt('ann', format(
  'update public.reported_message_context set body = ''changed'' where report_id = %L', pg_temp.fx('r1'))),
  '42501', 'or changed there');
select is(pg_temp.attempt('ann', format(
  'delete from public.reported_message_context where report_id = %L', pg_temp.fx('r1'))),
  '42501', 'or deleted there');
select is((select count(*)::int from public.reported_message_context where org_id = pg_temp.fx('org')),
  4, 'so the four stored are unchanged');

-- ── Report photos ───────────────────────────────────────────────────────────
select is((select concat_ws('/', public, file_size_limit, allowed_mime_types) from storage.buckets where id = 'report-photos'),
  'f/3145728/{image/jpeg}', 'report-photos is private, takes JPEG only, 3 MB at most');
select is(
  (select string_agg(p.cmd, ',' order by p.cmd) from pg_policies p
    where p.schemaname = 'storage' and p.tablename = 'objects' and p.qual || coalesce(p.with_check, '') like '%report-photos%'
       or p.schemaname = 'storage' and p.tablename = 'objects' and p.with_check like '%report-photos%'),
  'INSERT,SELECT', 'the bucket has a read and an upload policy, and none to change or remove a file');

select is(pg_temp.upload('gil', pg_temp.photo_key('org', 'r1', '0.jpg')), '42501', 'nobody uploads to someone else''s report');
select is(pg_temp.upload('ann', pg_temp.photo_key('org', 'r1', '0.jpg')), '42501', 'not even a church admin');
select is(pg_temp.upload('bob', pg_temp.photo_key('org', 'r1', '0.jpg')), '42501', 'nor another church''s member');
select is(pg_temp.upload('anon', pg_temp.photo_key('org', 'r1', '0.jpg')), '42501', 'nor someone not signed in');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', '2.jpg')), '42501', 'a file past the report''s photo count is refused');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', 'a.jpg')), '42501', 'a file not named by its number is refused');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', '0.png')), '42501', 'a file that isn''t .jpg is refused');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', 'deep/0.jpg')), '42501', 'a nested key is refused');
select is(pg_temp.upload('tom', pg_temp.photo_key('other_org', 'r1', '0.jpg')), '42501', 'a key under another church is refused');
select is(pg_temp.upload('tom', pg_temp.fx('org') || '/messages/' || pg_temp.fx('r1') || '/0.jpg'), '42501',
  'a key of another kind is refused in this bucket');
select is(pg_temp.upload('tom', pg_temp.fx('org') || '/reports/' || gen_random_uuid() || '/0.jpg'), '42501',
  'a key for a report that doesn''t exist is refused');
select is(pg_temp.upload('ivy', pg_temp.photo_key('org', 'r3', '0.jpg')), '42501', 'a report with no photos takes none');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', '0.jpg'), 'message-photos'), '42501',
  'a report key is refused in the message-photos bucket');
select is((select count(*)::int from storage.objects where name like pg_temp.fx('org') || '/%' and bucket_id in ('report-photos', 'message-photos')),
  0, 'none of those stored a file');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', '0.jpg')), 'rows:1', 'the reporter uploads their report''s first photo');
select is(pg_temp.upload('gil', pg_temp.photo_key('org', 'r2', '0.jpg')), 'rows:1', 'another reporter uploads theirs');

select is(pg_temp.sees_file('ann', pg_temp.photo_key('org', 'r1', '0.jpg')), '1', 'a church admin views a report''s photo');
select is(pg_temp.sees_file('lee', pg_temp.photo_key('org', 'r1', '0.jpg')), '1', 'the group''s leader views it, for a group chat');
select is(pg_temp.sees_file('tom', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'the reporter doesn''t read the copy back');
select is(pg_temp.sees_file('gil', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'another reporter doesn''t view it');
select is(pg_temp.sees_file('mem', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'the reported sender doesn''t view it');
select is(pg_temp.sees_file('out', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'another group''s leader doesn''t view it');
select is(pg_temp.sees_file('bob', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'another church''s member doesn''t view it');
select is(pg_temp.sees_file('bea', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'another church''s admin doesn''t view it');
select is(pg_temp.sees_file('anon', pg_temp.photo_key('org', 'r1', '0.jpg')), '0', 'someone not signed in doesn''t view it');
select is(pg_temp.ask('ann', 'select count(*) from storage.objects where bucket_id = ''report-photos'''),
  '2', 'a church admin views every report photo of their church');
select is(pg_temp.ask('bea', 'select count(*) from storage.objects where bucket_id = ''report-photos'''),
  '0', 'and another church''s admin none of them');
select is(pg_temp.attempt('ann', format(
  'update storage.objects set name = name || ''x'' where bucket_id = ''report-photos'' and name = %L',
  pg_temp.photo_key('org', 'r1', '0.jpg'))), 'rows:0', 'nobody changes a stored report photo');
-- The Storage service sets this when it deletes; a bare SQL delete is refused without it.
select set_config('storage.allow_delete_query', 'true', true);
select is(pg_temp.attempt('tom', format(
  'delete from storage.objects where bucket_id = ''report-photos'' and name = %L',
  pg_temp.photo_key('org', 'r1', '0.jpg'))), 'rows:0', 'and no client removes one, the reporter included');
select is(pg_temp.attempt('ann', format(
  'delete from storage.objects where bucket_id = ''report-photos'' and name = %L',
  pg_temp.photo_key('org', 'r1', '0.jpg'))), 'rows:0', 'a church admin included');

select is((select provolatile::text from pg_proc where oid = 'public.report_photo_uploadable(uuid, text)'::regprocedure), 'v',
  'the upload check is volatile, since it locks the report');

-- ── Removing a reported message ─────────────────────────────────────────────
-- ivy's report is dismissed first, to show a removal leaves it as it was.
select is(pg_temp.attempt('ann', format('select public.report_dismiss(%L)', pg_temp.fx('r3'))), 'rows:1',
  'a church admin dismisses one of the three reports on the message');

create temp table realtime_before on commit drop as select id from realtime.messages;

select is(pg_temp.remove('tom', 'r1'), 'MS006', 'a reporter can''t remove the message they reported');
select is(pg_temp.remove('mem', 'r1'), 'MS006', 'nor can its sender');
select is(pg_temp.remove('out', 'r1'), 'MS006', 'nor another group''s leader');
select is(pg_temp.remove('lee', 'r1'), 'MS003', 'the group''s leader sees the report but can''t remove the message');
select is(pg_temp.remove('bea', 'r1'), 'MS006', 'another church''s admin can''t remove it');
select is(pg_temp.remove('bob', 'r1'), 'MS006', 'nor another church''s member');
select is(pg_temp.remove('anon', 'r1'), '42501', 'nor someone not signed in');
select is(pg_temp.attempt('ann', format('select public.report_remove_message(%L)', gen_random_uuid())),
  'MS006', 'a report that doesn''t exist is refused');
select is(pg_temp.remove('ann', 'r3'), 'MS006', 'and so is a dismissed report, even for a church admin');
select is(pg_temp.attempt('ann', format(
  'insert into public.message_removals (message_id, conversation_id, removed_by) values (%L, %L, %L)',
  pg_temp.fx('m4'), pg_temp.fx('gc'), pg_temp.fx('ann'))),
  '42501', 'a removal is never written straight to the table, even by a church admin');
select is(pg_temp.attempt('mem', format(
  'insert into public.message_removals (message_id, conversation_id) values (%L, %L)', pg_temp.fx('m5'), pg_temp.fx('gc'))),
  '42501', 'or by someone in the conversation');
select is(
  (select count(*)::int from public.message_removals where org_id = pg_temp.fx('org'))
  + (select count(*)::int from public.reported_messages where org_id = pg_temp.fx('org') and resolution = 'removed'),
  0, 'none of those recorded a removal or closed a report');

select is(pg_temp.remove('ann', 'r1'), 'rows:1', 'a church admin removes a reported message');
select is(
  (select concat_ws('/', count(*), min(pg_temp.name_of(message_id)), min(pg_temp.name_of(removed_by)),
          bool_and(conversation_id = pg_temp.fx('gc') and org_id = pg_temp.fx('org')))
     from public.message_removals where org_id = pg_temp.fx('org')),
  '1/m4/ann/t', 'which records one removal, naming the message and the church admin');
select is(
  (select string_agg(concat_ws('/', pg_temp.name_of(id), resolution, pg_temp.name_of(resolved_by)), ', ' order by pg_temp.name_of(id))
     from public.reported_messages where message_id = pg_temp.fx('m4')),
  'r1/removed/ann, r2/removed/ann, r3/dismissed/ann',
  'and closes every open report on the message as removed, leaving a dismissed one as it was');
select is((select count(*)::int from public.mls_messages where id = pg_temp.fx('m4')), 1,
  'the encrypted row stays, so the conversation''s order is untouched');
select is(pg_temp.remove('ann', 'r2'), 'rows:1', 'removing the same message again is accepted');
select is(
  (select count(*)::int from public.message_removals where org_id = pg_temp.fx('org'))
  + (select count(*)::int from public.reported_messages where message_id = pg_temp.fx('m4') and resolution = 'removed'),
  3, 'and adds no second removal');

-- lee reports m4 after it was removed; amy, another church admin, removes it again through that report.
insert into fx select 'r4', pg_temp.report('lee', 'm4', 'fourth', '[]')::uuid;
select is(pg_temp.remove('amy', 'r4'), 'rows:1', 'a report made after the removal is closed through it');
select is(
  (select concat_ws('/', r.resolution, pg_temp.name_of(r.resolved_by), r.resolved_at = x.removed_at)
     from public.reported_messages r join public.message_removals x on x.message_id = r.message_id
    where r.id = pg_temp.fx('r4')),
  'removed/ann/t', 'with the church admin and time of the removal, not of the later call');

select is(pg_temp.removals_seen('mem'), '1', 'the sender, in the conversation, reads the removal');
select is(pg_temp.removals_seen('tom'), '1', 'so does everyone else in it');
select is(pg_temp.removals_seen('lee'), '1', 'and the group''s leader');
select is(pg_temp.removals_seen('ann'), '1', 'the church admin who made it reads it, in no group');
select is(pg_temp.removals_seen('out'), '0', 'someone in another group reads no removal');
select is(pg_temp.removals_seen('bob'), '0', 'another church''s member reads none');
select is(pg_temp.removals_seen('bea'), '0', 'another church''s admin reads none');
select is(pg_temp.removals_seen('anon'), '42501', 'someone not signed in is refused');
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('ivy');
select is(pg_temp.removals_seen('ivy'), '0', 'leaving the group ends reading its removals');
select is(pg_temp.attempt('ann', 'update public.message_removals set removed_by = null'),
  '42501', 'a removal is never changed');
select is(pg_temp.attempt('ann', 'delete from public.message_removals'), '42501', 'or undone');
select is(pg_temp.upload('tom', pg_temp.photo_key('org', 'r1', '1.jpg')), '42501',
  'a closed report takes no more photos');

-- The trigger's broadcasts since the snapshot: one per person who could read
-- the conversation when the removal was recorded.
select is(
  (select string_agg(pg_temp.name_of(replace(m.topic, 'messages:', '')::uuid), ',' order by pg_temp.name_of(replace(m.topic, 'messages:', '')::uuid))
     from realtime.messages m where m.id not in (select id from realtime_before)),
  'gil,ivy,lee,mem,tom', 'a removal is told to each person who can read the conversation, on their own topic');
select is(
  (select array_agg(distinct k order by k)
     from realtime.messages m, jsonb_object_keys(m.payload) k
    where m.id not in (select id from realtime_before) and m.event = 'rows'),
  array['conversation_id', 'id', 'seq'], 'and carries the conversation, a sequence number and Realtime''s own id, nothing else');
select is(
  (select count(*)::int from realtime.messages m
    where m.id not in (select id from realtime_before)
      and (m.event <> 'rows' or not m.private or m.extension <> 'broadcast'
           or m.payload ->> 'conversation_id' <> pg_temp.fx('gc')::text
           or (m.payload ->> 'seq')::bigint <> (select seq from public.mls_messages where id = pg_temp.fx('m4')))),
  0, 'as the same private event a new message sends, for the removed row');

-- ── Deleting the reporter ───────────────────────────────────────────────────
select is(
  pg_temp.attempt('ann', format('select public.delete_person(%L, %L)', pg_temp.fx('tom'), pg_temp.fx('org'))),
  '42501', 'a church admin can''t call delete_person() themself');
create temp table result (r jsonb) on commit drop;
insert into result select public.delete_person(pg_temp.fx('tom'), pg_temp.fx('org'));
select is((select r -> 'report_photo_keys' from result),
  jsonb_build_array(pg_temp.photo_key('org', 'r1', '0.jpg')),
  'delete_person() returns the photos sent with the person''s reports, and nobody else''s');
select is(
  (select string_agg(bucket || ':' || object_key, ',') from public.storage_cleanup_pending where org_id = pg_temp.fx('org')),
  'report-photos:' || pg_temp.photo_key('org', 'r1', '0.jpg'), 'and lists them to be removed from Storage');
select is((select count(*)::int from public.reported_message_context where report_id = pg_temp.fx('r1')),
  0, 'the earlier messages they sent with their reports are deleted');
select is((select count(*)::int from public.reported_message_context where report_id = pg_temp.fx('r2')),
  1, 'another reporter''s are kept');
select is(
  (select concat_ws('/', coalesce(pg_temp.name_of(reporter_id), 'nobody'), resolution, photo_count)
     from public.reported_messages where id = pg_temp.fx('r1')),
  'nobody/removed/2', 'the report itself stays, with no reporter');
select is((select count(*)::int from public.message_removals where message_id = pg_temp.fx('m4')), 1,
  'and the removal stays');
select is(pg_temp.sees_file('ann', pg_temp.photo_key('org', 'r1', '0.jpg')), '0',
  'a church admin can''t open a photo of a report whose reporter is deleted, while it waits to be removed');
select is(pg_temp.sees_file('ann', pg_temp.photo_key('org', 'r2', '0.jpg')), '1',
  'but still opens another reporter''s');

-- What Storage's uploader can do: write a file after the deletion listed the
-- report's files, for r1, and for a report that no longer exists.
insert into storage.objects (bucket_id, name) values
  ('report-photos', pg_temp.photo_key('org', 'r1', '1.jpg')),
  ('report-photos', pg_temp.fx('org') || '/reports/' || gen_random_uuid() || '/0.jpg');
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');
create temp table settled on commit drop as select public.storage_cleanup_pending_settle(pg_temp.fx('org')) as n;
select is(
  (select count(*)::int from public.storage_cleanup_pending
    where org_id = pg_temp.fx('org') and bucket = 'report-photos'
      and (object_key like '%/' || pg_temp.fx('r1') || '/%' or object_key not similar to '%/(' || pg_temp.fx('r1') || '|' || pg_temp.fx('r2') || ')/%')),
  3, 'the nightly settle queues every stored photo of a report with no reporter, or with no report');
select is(
  (select count(*)::int from public.storage_cleanup_pending
    where org_id = pg_temp.fx('org') and object_key like '%/' || pg_temp.fx('r2') || '/%'),
  0, 'and none of a report whose reporter has an account');

-- mem sent m1 and m3, which gil's report carries a copy of.
delete from result;
insert into result select public.delete_person(pg_temp.fx('mem'), pg_temp.fx('org'));
select is((select r -> 'report_photo_keys' from result), '[]'::jsonb,
  'deleting the reported sender returns no report photos');
select is(
  (select concat_ws('/', coalesce(pg_temp.name_of(sender_profile_id), 'nobody'), body)
     from public.reported_message_context where report_id = pg_temp.fx('r2')),
  'nobody/third', 'and the copy of their earlier message stays, with no sender');

-- ── Deleting the conversation ───────────────────────────────────────────────
delete from public.storage_cleanup_pending where org_id = pg_temp.fx('org');
delete from public.groups where id = pg_temp.fx('g');
select is(
  (select count(*)::int from public.reported_messages where org_id = pg_temp.fx('org'))
  + (select count(*)::int from public.reported_message_context where org_id = pg_temp.fx('org'))
  + (select count(*)::int from public.message_removals where org_id = pg_temp.fx('org')),
  0, 'a deleted group''s reports, earlier messages and removals go with its chat');
select is(
  (select array_agg(bucket || ':' || object_key order by object_key)
     from public.storage_cleanup_pending where org_id = pg_temp.fx('org')),
  (select array_agg('report-photos:' || k order by k)
     from unnest(array[pg_temp.photo_key('org', 'r1', '0.jpg'), pg_temp.photo_key('org', 'r1', '1.jpg'),
                       pg_temp.photo_key('org', 'r2', '0.jpg')]) k),
  'and every photo of those reports is listed to be removed from Storage');
select is(
  pg_temp.attempt('ann', 'select count(*) from public.storage_cleanup_pending'),
  '42501', 'which no client reads');

select * from finish();
rollback;
