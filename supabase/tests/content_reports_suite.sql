-- Reports on prayer requests, prayer comments, announcement comments and
-- profiles. Pins that a member reports only what they can read and didn't
-- write; that a report keeps its copy after the row goes; that one person's
-- second report of a row adds nothing; that a member reads only their own
-- reports and the reported person none; that reports never cross churches;
-- that only a church admin dismisses or deletes, and a delete takes exactly
-- the reported row (or a profile's photo, never the name) and closes every
-- report on it; and that the prayer entry point is the service key's alone.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/content_reports_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(75);

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated, anon;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.claims(_who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    case when _who is null then '' else json_build_object('sub', _who, 'role', 'authenticated')::text end, true);
end $$;

-- Runs the statement as the person under RLS: rows:<n> or the SQLSTATE.
create function pg_temp.run(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.claims(pg_temp.fx(_who));
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

-- The first column of the statement's one row as text, or the SQLSTATE.
create function pg_temp.val(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.claims(pg_temp.fx(_who));
  set local role authenticated;
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  perform pg_temp.claims(null);
  return r;
end $$;

create function pg_temp.reports(_who text, _kind text, _target text, _note text default null) returns text language sql as $$
  select pg_temp.val(_who, format('select public.content_report(%L, %L, %L)', _kind, pg_temp.fx(_target), _note));
$$;

create function pg_temp.prayer_reports(_who text, _kind text, _target text) returns text language plpgsql as $$
declare r text;
begin
  begin
    r := public.prayer_content_report(pg_temp.fx(_who), _kind, pg_temp.fx(_target));
  exception when others then
    r := sqlstate;
  end;
  return r;
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A, Group G: lead leads it, admin is the church admin, ann, ben and cal
-- are members. Ben has a photo, a named request, an anonymous one, a prayer
-- comment and an announcement comment. Org B: owner_b (its church admin) and
-- bea, with a comment of her own.
do $$
declare
  org_a uuid;
  org_b uuid;
  _person text;
  _id uuid;
begin
  org_a := public.provision_organization('Content Reports Org A', 'admin@content-reports.example.test');
  org_b := public.provision_organization('Content Reports Org B', 'owner-b@content-reports.example.test');
  insert into fx values ('org_a', org_a), ('org_b', org_b);

  foreach _person in array array['admin', 'lead', 'ann', 'ben', 'cal', 'owner-b', 'bea'] loop
    _id := gen_random_uuid();
    if _person not in ('admin', 'owner-b') then
      insert into public.access_requests (org_id, name, email, status)
        values (case when _person = 'bea' then org_b else org_a end, _person,
          _person || '@content-reports.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _person || '@content-reports.example.test');
    insert into fx values (replace(_person, '-', '_'), _id);
  end loop;

  update public.profiles set first_name = 'Ben', last_name = 'Baker',
    avatar_url = 'http://127.0.0.1:54321/storage/v1/object/public/avatars/' || org_a || '/profiles/' || pg_temp.fx('ben') || '/a.jpg'
  where id = pg_temp.fx('ben');

  insert into fx values ('g', gen_random_uuid()), ('gx', gen_random_uuid()),
    ('r_named', gen_random_uuid()), ('r_anon', gen_random_uuid()), ('r_cal', gen_random_uuid()),
    ('pc_ben', gen_random_uuid()), ('ann_pub', gen_random_uuid()), ('ac_ben', gen_random_uuid()),
    ('ac_ann', gen_random_uuid()), ('x_pub', gen_random_uuid()), ('ac_bea', gen_random_uuid());
  insert into public.groups (id, org_id, name) values
    (pg_temp.fx('g'), org_a, 'Group G'), (pg_temp.fx('gx'), org_b, 'Group X');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, pg_temp.fx('g'), pg_temp.fx('lead'), 'leader'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('ann'), 'member'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('ben'), 'member'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('cal'), 'member'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('owner_b'), 'leader'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('bea'), 'member');

  insert into public.prayer_requests (id, org_id, group_id, author_id, author_hash, body, body_ciphertext, is_anonymous) values
    (pg_temp.fx('r_named'), org_a, pg_temp.fx('g'), pg_temp.fx('ben'), null, null, 'v1.k.named.sealed', false),
    (pg_temp.fx('r_anon'), org_a, pg_temp.fx('g'), null, 'h1.k.ben', 'Unnamed request', null, true),
    (pg_temp.fx('r_cal'), org_a, pg_temp.fx('g'), pg_temp.fx('cal'), null, 'Cal''s request', null, false);
  insert into public.prayer_comments (id, org_id, request_id, writer_id, writer_hash, body_ciphertext, only_asker, hide_name) values
    (pg_temp.fx('pc_ben'), org_a, pg_temp.fx('r_cal'), pg_temp.fx('ben'), null, 'v1.k.comment.sealed', false, false);

  insert into public.announcements (id, org_id, group_id, title, content, is_published, published_at, author_id) values
    (pg_temp.fx('ann_pub'), org_a, pg_temp.fx('g'), 'Potluck', 'body', true, now(), pg_temp.fx('lead')),
    (pg_temp.fx('x_pub'), org_b, pg_temp.fx('gx'), 'Other church', 'body', true, now(), pg_temp.fx('owner_b'));
  insert into public.announcement_comments (id, org_id, announcement_id, author_id, body) values
    (pg_temp.fx('ac_ben'), org_a, pg_temp.fx('ann_pub'), pg_temp.fx('ben'), 'Something unkind'),
    (pg_temp.fx('ac_ann'), org_a, pg_temp.fx('ann_pub'), pg_temp.fx('ann'), 'See you there'),
    (pg_temp.fx('ac_bea'), org_b, pg_temp.fx('x_pub'), pg_temp.fx('bea'), 'Other church comment');
end $$;

-- ── Privileges ──────────────────────────────────────────────────────────────
select is(has_function_privilege('authenticated', 'public.prayer_content_report(uuid, text, uuid, text)', 'execute'),
  false, 'a signed-in person can''t call the prayer entry point, which takes a reporter');
select is(has_function_privilege('anon', 'public.content_report(text, uuid, text)', 'execute'),
  false, 'anon can''t report');
select is(has_function_privilege('authenticated', 'public.content_report_file(uuid, text, uuid, text)', 'execute'),
  false, 'nobody but the two entry points files a report');
select is(has_function_privilege('service_role', 'public.prayer_content_report(uuid, text, uuid, text)', 'execute'),
  true, 'the service key reaches the prayer entry point');
select is(pg_temp.run('ann', format(
  'insert into public.content_reports (org_id, kind, target_id, reporter_id) values (%L, ''profile'', %L, %L)',
  pg_temp.fx('org_a'), pg_temp.fx('ben'), pg_temp.fx('ann'))), '42501', 'nobody writes a report row directly');

-- ── Reporting ───────────────────────────────────────────────────────────────
select isnt(pg_temp.reports('ann', 'announcement_comment', 'ac_ben', 'Not kind'), null,
  'a member reports someone else''s announcement comment');
select is(pg_temp.reports('cal', 'announcement_comment', 'ac_ben') ~ '^[0-9a-f-]{36}$', true,
  'a second member reports the same comment');
select is(pg_temp.reports('ann', 'announcement_comment', 'ac_ben'),
  (select id::text from public.content_reports where reporter_id = pg_temp.fx('ann') and target_id = pg_temp.fx('ac_ben')),
  'reporting it again returns the first report');
select is((select count(*)::int from public.content_reports where target_id = pg_temp.fx('ac_ben')), 2,
  'the repeat adds no row');
select is(pg_temp.reports('ann', 'announcement_comment', 'ac_ann'), 'CR004', 'nobody reports their own comment');
insert into public.blocked_people (org_id, blocker_id, blocked_id) values
  (pg_temp.fx('org_a'), pg_temp.fx('cal'), pg_temp.fx('ben')),
  (pg_temp.fx('org_a'), pg_temp.fx('lead'), pg_temp.fx('ben'));
select is(pg_temp.reports('cal', 'announcement_comment', 'ac_ben'), 'CR006',
  'a comment hidden by a block can''t be reported');
select is(pg_temp.reports('lead', 'announcement_comment', 'ac_ben') ~ '^[0-9a-f-]{36}$', true,
  'a leader who blocked the writer still reports the comment');
delete from public.content_reports where reporter_id = pg_temp.fx('lead');
delete from public.blocked_people where blocked_id = pg_temp.fx('ben');
select is(pg_temp.reports('ann', 'profile', 'ben') ~ '^[0-9a-f-]{36}$', true, 'a member reports another person''s profile');
select is(pg_temp.reports('ann', 'profile', 'ann'), 'CR004', 'nobody reports their own page');

-- A hidden person: reportable by whoever sees their name, and nobody else. Dee
-- is in no group; the savepoint takes these reports back.
savepoint hidden;
do $$
declare dee uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status)
    values (pg_temp.fx('org_a'), 'dee', 'dee@content-reports.example.test', 'approved');
  insert into auth.users (id, email) values (dee, 'dee@content-reports.example.test');
  insert into fx values ('dee', dee);
  delete from public.group_members where profile_id = dee;
  delete from public.content_reports where target_id = pg_temp.fx('ben') and kind = 'profile';
  update public.profiles set is_unlisted = true where id = pg_temp.fx('ben');
end $$;
select is(pg_temp.reports('ann', 'profile', 'ben') ~ '^[0-9a-f-]{36}$', true,
  'someone in the group reports a hidden person''s page');
select is(pg_temp.reports('dee', 'profile', 'ben'), 'CR006', 'a member who shares no group can''t');
update public.organizations set directory_visibility = 'org' where id = pg_temp.fx('org_a');
select is(pg_temp.reports('dee', 'profile', 'ben'), 'CR006', 'nor when the church''s directory is open to everyone');
select is(pg_temp.reports('bea', 'profile', 'ben'), 'CR006', 'nor can another church');
select is(pg_temp.reports('ben', 'profile', 'ben'), 'CR004', 'nor the hidden person themselves');
select is(pg_temp.reports('admin', 'profile', 'ben') ~ '^[0-9a-f-]{36}$', true, 'a church admin still reports them');
insert into public.family_units (id, org_id, family_name) values ('00000000-0000-4000-8000-0000000000f1', pg_temp.fx('org_a'), 'Baker');
update public.profiles set family_id = '00000000-0000-4000-8000-0000000000f1' where id in (pg_temp.fx('ben'), pg_temp.fx('dee'));
select is(pg_temp.reports('dee', 'profile', 'ben') ~ '^[0-9a-f-]{36}$', true, 'so does someone in their household');
update public.profiles set role = 'pending' where id = pg_temp.fx('cal');
select is(pg_temp.reports('cal', 'profile', 'ben'), 'CR006', 'a pending person in the group can''t');
delete from public.group_members where profile_id = pg_temp.fx('ben');
delete from public.content_reports where target_id = pg_temp.fx('ben') and kind = 'profile';
select is(pg_temp.reports('ann', 'profile', 'ben'), 'CR006', 'nor someone whose last shared group they left');
rollback to savepoint hidden;

select is(pg_temp.reports('ann', 'prayer_request', 'r_named'), 'CR005',
  'prayer kinds go only through the server''s entry point');
select is(pg_temp.reports('ann', 'profile', 'cal', repeat('x', 1001)), 'CR005', 'a note over 1000 characters is refused');

select is(pg_temp.prayer_reports('ann', 'prayer_request', 'r_named') ~ '^[0-9a-f-]{36}$', true,
  'the server reports a named request for a member');
select is(pg_temp.prayer_reports('ben', 'prayer_request', 'r_named'), 'CR004',
  'the server''s entry point refuses the named author too');
select is(pg_temp.prayer_reports('ann', 'prayer_comment', 'pc_ben') ~ '^[0-9a-f-]{36}$', true,
  'the server reports a prayer comment');
select is(pg_temp.prayer_reports('cal', 'prayer_request', 'r_anon') ~ '^[0-9a-f-]{36}$', true,
  'the server reports an anonymous request');
select is(pg_temp.prayer_reports('ann', 'announcement_comment', 'ac_ben'), 'CR005',
  'the prayer entry point takes prayer kinds only');

-- ── The copy ────────────────────────────────────────────────────────────────
select is(
  (select kind || '|' || copy_body || '|' || parent_title || '|' || (group_id = pg_temp.fx('g'))::text
          || '|' || (author_profile_id = pg_temp.fx('ben'))::text || '|' || note
     from public.content_reports where reporter_id = pg_temp.fx('ann') and target_id = pg_temp.fx('ac_ben')),
  'announcement_comment|Something unkind|Potluck|true|true|Not kind',
  'a comment report keeps the text, the announcement, the group, the writer and the note');
select is(
  (select copy_ciphertext || '|' || coalesce(copy_body, 'none') from public.content_reports
    where reporter_id = pg_temp.fx('ann') and target_id = pg_temp.fx('r_named')),
  'v1.k.named.sealed|none', 'a sealed request is copied sealed');
select is(
  (select coalesce(author_profile_id::text, 'none') || '|' || copy_is_anonymous::text || '|' || copy_body
     from public.content_reports where target_id = pg_temp.fx('r_anon')),
  'none|true|Unnamed request', 'an anonymous request''s report names no writer');
select is(
  (select copy_body || '|' || (copy_avatar_url like '%/profiles/' || pg_temp.fx('ben') || '/a.jpg')::text
     from public.content_reports where kind = 'profile' and target_id = pg_temp.fx('ben')),
  'Ben Baker|true', 'a profile report keeps the name and the photo as they were');

-- ── Reading reports ─────────────────────────────────────────────────────────
select is(pg_temp.run('ann', 'select 1 from public.content_reports'), 'rows:4', 'a member reads their own reports');
select is(pg_temp.run('cal', format('select 1 from public.content_reports where reporter_id <> %L', pg_temp.fx('cal'))),
  'rows:0', 'a member reads nobody else''s reports');
select is(pg_temp.run('ben', 'select 1 from public.content_reports'), 'rows:0',
  'the person reported reads no report about them');
select is(pg_temp.run('lead', 'select 1 from public.content_reports'), 'rows:0', 'a leader reads no content reports');
select is(pg_temp.run('admin', 'select 1 from public.content_reports'), 'rows:6', 'a church admin reads every report');
select is(pg_temp.run('owner_b', 'select 1 from public.content_reports'), 'rows:0',
  'another church''s admin reads none of them');

-- ── Other churches ──────────────────────────────────────────────────────────
select is(pg_temp.reports('ann', 'announcement_comment', 'ac_bea'), 'CR006',
  'a comment in another church can''t be reported');
select is(pg_temp.reports('ann', 'profile', 'bea'), 'CR006', 'a profile in another church can''t be reported');
select is(pg_temp.prayer_reports('bea', 'prayer_request', 'r_cal'), 'CR006',
  'the server''s entry point refuses a reporter from another church');

-- ── Dismissing ──────────────────────────────────────────────────────────────
insert into fx select 'rep_profile', id from public.content_reports where kind = 'profile' and target_id = pg_temp.fx('ben');
select is(pg_temp.run('cal', format('select public.content_report_dismiss(%L)', pg_temp.fx('rep_profile'))), 'CR003',
  'a member can''t dismiss');
select is(pg_temp.run('owner_b', format('select public.content_report_dismiss(%L)', pg_temp.fx('rep_profile'))), 'CR006',
  'another church''s admin can''t dismiss it');
select is(pg_temp.run('admin', format('select public.content_report_dismiss(%L)', pg_temp.fx('rep_profile'))), 'rows:1',
  'a church admin dismisses');
select is((select resolution || '|' || (resolved_by = pg_temp.fx('admin'))::text from public.content_reports
            where id = pg_temp.fx('rep_profile')), 'dismissed|true', 'the dismissal is recorded with who did it');
select is(pg_temp.run('admin', format('select public.content_report_delete(%L)', pg_temp.fx('rep_profile'))), 'CR006',
  'a dismissed report is no reason to delete');

-- ── Deleting ────────────────────────────────────────────────────────────────
insert into fx select 'rep_comment', id from public.content_reports
  where reporter_id = pg_temp.fx('ann') and target_id = pg_temp.fx('ac_ben');
select is(pg_temp.run('lead', format('select public.content_report_delete(%L)', pg_temp.fx('rep_comment'))), 'CR003',
  'a leader can''t delete from the reports queue');
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_comment'))),
  '{"deleted": true, "photo_url": null}', 'a church admin deletes the reported comment: exactly one row');
select is(
  (select count(*)::int from public.announcement_comments where id = pg_temp.fx('ac_ben'))
    || '|' || (select count(*)::int from public.announcement_comments where announcement_id = pg_temp.fx('ann_pub')),
  '0|1', 'only the reported comment went');
select is(
  (select string_agg(resolution || '/' || coalesce(announcement_comment_id::text, 'gone') || '/' || copy_body, ',')
     from public.content_reports where target_id = pg_temp.fx('ac_ben')),
  'deleted/gone/Something unkind,deleted/gone/Something unkind',
  'both reports on the comment close, and each keeps its copy');

create function pg_temp.avatar(_who text, _file text) returns text language sql stable as $$
  select 'http://127.0.0.1:54321/storage/v1/object/public/avatars/' || pg_temp.fx('org_a') || '/profiles/'
    || pg_temp.fx(_who) || '/' || _file;
$$;

-- A profile: the photo goes, the name stays.
delete from public.content_reports where id = pg_temp.fx('rep_profile');
select lives_ok(format('select public.prayer_content_report(%L, ''prayer_request'', %L)',
  pg_temp.fx('cal'), pg_temp.fx('r_named')), 'a second report on the request');
insert into fx select 'rep_profile2', public.content_report_file(pg_temp.fx('cal'), 'profile', pg_temp.fx('ben'), null);
select is(
  pg_temp.val('admin', format('select public.content_report_delete(%L) ->> ''photo_url''', pg_temp.fx('rep_profile2'))),
  'http://127.0.0.1:54321/storage/v1/object/public/avatars/' || pg_temp.fx('org_a') || '/profiles/' || pg_temp.fx('ben') || '/a.jpg',
  'deleting a profile''s photo returns its stored URL for the file to be removed');
select is((select coalesce(avatar_url, 'none') || '|' || first_name from public.profiles where id = pg_temp.fx('ben')),
  'none|Ben', 'the photo is cleared and the name stays');
update public.profiles set avatar_url = pg_temp.avatar('ben', 'new.jpg')
  where id = pg_temp.fx('ben');
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_profile2'))),
  '{"deleted": false, "photo_url": null}', 'deleting again on a closed report changes nothing');
select is((select avatar_url from public.profiles where id = pg_temp.fx('ben')),
  pg_temp.avatar('ben', 'new.jpg'), 'a photo uploaded since stays');
insert into fx select 'rep_profile3', public.content_report_file(pg_temp.fx('cal'), 'profile', pg_temp.fx('ben'), null);
select isnt(pg_temp.fx('rep_profile3'), pg_temp.fx('rep_profile2'), 'once a report is closed, reporting the row again opens a new one');
update public.profiles set avatar_url = pg_temp.avatar('ben', 'newer.jpg')
  where id = pg_temp.fx('ben');
insert into fx select 'rep_profile4', public.content_report_file(pg_temp.fx('ann'), 'profile', pg_temp.fx('ben'), null);
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_profile3'))),
  '{"deleted": false, "photo_url": null}', 'a photo changed since the report isn''t the one deleted');
select is((select avatar_url from public.profiles where id = pg_temp.fx('ben')),
  pg_temp.avatar('ben', 'newer.jpg'), 'the newer photo stays');
select is(
  (select string_agg(coalesce(resolution, 'open'), ',' order by reporter_id = pg_temp.fx('cal') desc)
     from public.content_reports where id in (pg_temp.fx('rep_profile3'), pg_temp.fx('rep_profile4'))),
  'deleted,open', 'the report of the old photo closes; the report of the photo the profile has stays open');

-- A new upload to the same key: Storage gives it a new version, so it is a
-- different photo from the one reported.
update public.profiles set avatar_url = pg_temp.avatar('ben', 'avatar.jpg') where id = pg_temp.fx('ben');
insert into storage.objects (bucket_id, name, version) values
  ('avatars', pg_temp.fx('org_a') || '/profiles/' || pg_temp.fx('ben') || '/avatar.jpg', 'v1'),
  ('avatars', pg_temp.fx('org_a') || '/profiles/' || pg_temp.fx('ann') || '/avatar.jpg', 'a1');
insert into fx select 'rep_v1', public.content_report_file(pg_temp.fx('lead'), 'profile', pg_temp.fx('ben'), null);
select is((select copy_avatar_version from public.content_reports where id = pg_temp.fx('rep_v1')), 'v1',
  'a profile report keeps the version of the photo it saw');
select is(pg_temp.val('admin', format('select public.has_reported_photo(r) from public.content_reports r where r.id = %L',
  pg_temp.fx('rep_v1'))), 'true', 'the Reports page sees the reported photo is still there');
update storage.objects set version = 'v2'
  where bucket_id = 'avatars' and name = pg_temp.fx('org_a') || '/profiles/' || pg_temp.fx('ben') || '/avatar.jpg';
select is(pg_temp.val('admin', format('select public.has_reported_photo(r) from public.content_reports r where r.id = %L',
  pg_temp.fx('rep_v1'))), 'false', 'a replacement uploaded to the same key isn''t the reported photo');
insert into fx select 'rep_v2', public.content_report_file(pg_temp.fx('cal'), 'profile', pg_temp.fx('ben'), null);
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_v1'))),
  '{"deleted": false, "photo_url": null}', 'deleting a report of a replaced photo removes nothing');
select is((select avatar_url from public.profiles where id = pg_temp.fx('ben')), pg_temp.avatar('ben', 'avatar.jpg'),
  'the replacement stays on the profile');
select is(
  (select string_agg(coalesce(resolution, 'open'), ',' order by id = pg_temp.fx('rep_v1') desc)
     from public.content_reports where id in (pg_temp.fx('rep_v1'), pg_temp.fx('rep_v2'))),
  'deleted,open', 'the report of the replaced photo closes; the report of the replacement stays open');
select is(pg_temp.val('admin', format('select public.content_report_delete(%L) ->> ''photo_url''', pg_temp.fx('rep_v2'))),
  pg_temp.avatar('ben', 'avatar.jpg'), 'the replacement, once reported, is the one deleted');

-- A URL naming another member's photo, held from before profiles were kept to
-- their own folder: cleared from this profile, never removed.
alter table public.profiles disable trigger profiles_photo_own_folder;
update public.profiles set avatar_url = pg_temp.avatar('ann', 'avatar.jpg') where id = pg_temp.fx('cal');
alter table public.profiles enable trigger profiles_photo_own_folder;
insert into fx select 'rep_foreign', public.content_report_file(pg_temp.fx('ben'), 'profile', pg_temp.fx('cal'), null);
select is((select coalesce(copy_avatar_version, 'none') from public.content_reports where id = pg_temp.fx('rep_foreign')),
  'none', 'another member''s object has no version on this profile''s report');
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_foreign'))),
  '{"deleted": true, "photo_url": null}', 'a photo outside the profile''s own folder is never handed back for removal');
select is(
  (select coalesce(avatar_url, 'none') from public.profiles where id = pg_temp.fx('cal'))
    || '|' || (select resolution from public.content_reports where id = pg_temp.fx('rep_foreign')),
  'none|deleted', 'the profile no longer shows it and the report closes');
select is(
  public.profile_photo_key(pg_temp.fx('org_a'), pg_temp.fx('cal'),
    'http://127.0.0.1:54321/storage/v1/object/public/avatars/' || pg_temp.fx('org_a') || '/profiles/'
      || pg_temp.fx('cal') || '/../' || pg_temp.fx('ann') || '/avatar.jpg'),
  null, 'a key that climbs out of the profile''s folder isn''t its own');
select is(
  public.profile_photo_key(pg_temp.fx('org_b'), pg_temp.fx('ben'), pg_temp.avatar('ben', 'avatar.jpg')),
  null, 'a key under another church isn''t the profile''s own');

-- A request: its comments go with it; every report on it closes and keeps its copy.
insert into fx select 'rep_request', id from public.content_reports
  where reporter_id = pg_temp.fx('ann') and target_id = pg_temp.fx('r_named');
select is(pg_temp.val('admin', format('select public.content_report_delete(%L)::text', pg_temp.fx('rep_request'))),
  '{"deleted": true, "photo_url": null}', 'a church admin deletes the reported request');
select is(
  (select count(*)::int from public.prayer_requests where id = pg_temp.fx('r_named'))
    || '|' || (select string_agg(resolution || '/' || coalesce(prayer_request_id::text, 'gone') || '/' || copy_ciphertext, ',')
                from public.content_reports where target_id = pg_temp.fx('r_named')),
  '0|deleted/gone/v1.k.named.sealed,deleted/gone/v1.k.named.sealed',
  'the request is gone; both reports close with their copies');

select * from finish();
rollback;
