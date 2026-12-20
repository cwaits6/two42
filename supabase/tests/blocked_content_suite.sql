-- Blocking hides a person's posts outside Messages. Pins that once a member
-- blocks someone they read none of that person's named prayer requests,
-- prayer comments or announcement comments; that another member, and the
-- blocked person, read them all as before; that a leader who blocked still
-- reads what they look after, and a church admin who is only a member does not; that an anonymous request
-- stays; that unblocking brings everything back; and that a block never
-- names a person in another church.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/blocked_content_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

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

-- How many of ben's posts the person reads: requests/prayer comments/announcement comments.
create function pg_temp.sees(_who text) returns text language sql as $$
  select pg_temp.run(_who, format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_named')))
    || '/' || pg_temp.run(_who, format('select 1 from public.prayer_comments where id in (%L, %L)',
                 pg_temp.fx('pc_ben'), pg_temp.fx('pc_ben_on_lead')))
    || '/' || pg_temp.run(_who, format('select 1 from public.announcement_comments where id = %L', pg_temp.fx('ac_ben')));
$$;

create function pg_temp.blocks(_who text, _whom text) returns text language sql as $$
  select pg_temp.run(_who, format('insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)',
    pg_temp.fx(_who), pg_temp.fx(_whom)));
$$;

create function pg_temp.unblocks(_who text, _whom text) returns text language sql as $$
  select pg_temp.run(_who, format('delete from public.blocked_people where blocker_id = %L and blocked_id = %L',
    pg_temp.fx(_who), pg_temp.fx(_whom)));
$$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A, Group G: lead leads it, admin is the church admin and a member, ann,
-- ben and cal are members. Ben posts a named request, an anonymous one, a
-- comment on cal's request, a comment on lead's request and a comment on an
-- announcement. Org B: owner_b and bea.
do $$
declare
  org_a uuid;
  org_b uuid;
  _person text;
  _id uuid;
begin
  org_a := public.provision_organization('Blocked Content Org A', 'admin@blocked-content.example.test');
  org_b := public.provision_organization('Blocked Content Org B', 'owner-b@blocked-content.example.test');
  insert into fx values ('org_a', org_a), ('org_b', org_b);

  foreach _person in array array['admin', 'lead', 'ann', 'ben', 'cal', 'owner-b', 'bea'] loop
    _id := gen_random_uuid();
    if _person not in ('admin', 'owner-b') then
      insert into public.access_requests (org_id, name, email, status)
        values (case when _person = 'bea' then org_b else org_a end, _person,
          _person || '@blocked-content.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _person || '@blocked-content.example.test');
    insert into fx values (replace(_person, '-', '_'), _id);
  end loop;

  insert into fx values ('g', gen_random_uuid()), ('gx', gen_random_uuid()),
    ('r_named', gen_random_uuid()), ('r_anon', gen_random_uuid()), ('r_cal', gen_random_uuid()),
    ('r_lead', gen_random_uuid()), ('r_bea', gen_random_uuid()),
    ('pc_ben', gen_random_uuid()), ('pc_ben_on_lead', gen_random_uuid()), ('pc_cal', gen_random_uuid()),
    ('ann_pub', gen_random_uuid()), ('ac_ben', gen_random_uuid()), ('ac_cal', gen_random_uuid());
  insert into public.groups (id, org_id, name) values
    (pg_temp.fx('g'), org_a, 'Group G'), (pg_temp.fx('gx'), org_b, 'Group X');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, pg_temp.fx('g'), pg_temp.fx('lead'), 'leader'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('admin'), 'member'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('ann'), 'member'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('ben'), 'member'),
    (org_a, pg_temp.fx('g'), pg_temp.fx('cal'), 'member'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('owner_b'), 'leader'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('bea'), 'member');

  insert into public.prayer_requests (id, org_id, group_id, author_id, author_hash, body, is_anonymous) values
    (pg_temp.fx('r_named'), org_a, pg_temp.fx('g'), pg_temp.fx('ben'), null, 'Ben''s request', false),
    (pg_temp.fx('r_anon'), org_a, pg_temp.fx('g'), null, 'h1.k.ben', 'Unnamed request', true),
    (pg_temp.fx('r_cal'), org_a, pg_temp.fx('g'), pg_temp.fx('cal'), null, 'Cal''s request', false),
    (pg_temp.fx('r_lead'), org_a, pg_temp.fx('g'), pg_temp.fx('lead'), null, 'Lead''s request', false),
    (pg_temp.fx('r_bea'), org_b, pg_temp.fx('gx'), pg_temp.fx('bea'), null, 'Bea''s request', false);
  insert into public.prayer_comments (id, org_id, request_id, writer_id, writer_hash, body_ciphertext, only_asker, hide_name) values
    (pg_temp.fx('pc_ben'), org_a, pg_temp.fx('r_cal'), pg_temp.fx('ben'), null, 'v1.k.a.b', false, false),
    (pg_temp.fx('pc_ben_on_lead'), org_a, pg_temp.fx('r_lead'), pg_temp.fx('ben'), null, 'v1.k.a.b', false, false),
    (pg_temp.fx('pc_cal'), org_a, pg_temp.fx('r_cal'), pg_temp.fx('cal'), null, 'v1.k.a.b', false, false);
  insert into fx values ('pc_hidden', gen_random_uuid());
  insert into public.prayer_comments (id, org_id, request_id, writer_id, writer_hash, body_ciphertext, only_asker, hide_name) values
    (pg_temp.fx('pc_hidden'), org_a, pg_temp.fx('r_cal'), null, 'h1.k.ben', 'v1.k.a.b', false, true);

  insert into public.announcements (id, org_id, group_id, title, content, is_published, published_at, author_id) values
    (pg_temp.fx('ann_pub'), org_a, pg_temp.fx('g'), 'Potluck', 'body', true, now(), pg_temp.fx('lead'));
  insert into public.announcement_comments (id, org_id, announcement_id, author_id, body) values
    (pg_temp.fx('ac_ben'), org_a, pg_temp.fx('ann_pub'), pg_temp.fx('ben'), 'Ben here'),
    (pg_temp.fx('ac_cal'), org_a, pg_temp.fx('ann_pub'), pg_temp.fx('cal'), 'Cal here');
end $$;

-- ── Before anyone blocks ────────────────────────────────────────────────────
select is(pg_temp.sees('ann'), 'rows:1/rows:2/rows:1', 'non-vacuity: ann reads ben''s request and comments');
select is(pg_temp.sees('cal'), 'rows:1/rows:2/rows:1', 'non-vacuity: cal reads them too');

-- ── Hidden to the blocker ───────────────────────────────────────────────────
select is(pg_temp.blocks('ann', 'ben'), 'rows:1', 'ann blocks ben');
select is(pg_temp.sees('ann'), 'rows:0/rows:0/rows:0',
  'the blocker reads none of ben''s named request, prayer comments or announcement comments');
select is(pg_temp.run('ann', format('select 1 from public.prayer_wall where id = %L', pg_temp.fx('r_named'))), 'rows:0',
  'the blocked request is not on the blocker''s prayer wall');
select is(pg_temp.run('ann', format('select 1 from public.prayer_comments where request_id = %L', pg_temp.fx('r_cal'))),
  'rows:2', 'the blocker still reads cal''s comment and the hidden-name one: no gap, no placeholder row');
select is(pg_temp.run('ann', format('select 1 from public.announcement_comments where announcement_id = %L',
  pg_temp.fx('ann_pub'))), 'rows:1', 'the blocker''s comment count on the announcement drops to what they read');
select is(pg_temp.run('ann', format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_anon'))),
  'rows:1', 'an anonymous request stays: its writer is never a name the blocker sees');
select is(pg_temp.run('ann', format('select 1 from public.prayer_comments where id = %L', pg_temp.fx('pc_hidden'))),
  'rows:1', 'a hidden-name comment stays for the same reason');
select is(pg_temp.run('ann', format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_cal'))),
  'rows:1', 'the blocker still reads other people''s requests');

-- ── Visible to others ───────────────────────────────────────────────────────
select is(pg_temp.sees('cal'), 'rows:1/rows:2/rows:1', 'another member still reads all of ben''s posts');
select is(pg_temp.sees('ben'), 'rows:1/rows:2/rows:1', 'the blocked person sees no change');
select is(pg_temp.run('ben', format('select 1 from public.blocked_people where blocked_id = %L', pg_temp.fx('ben'))),
  'rows:0', 'the blocked person can''t read that they were blocked');

-- ── Leaders still see; a church admin is a member here ──────────────────────
select is(pg_temp.blocks('lead', 'ben'), 'rows:1', 'the group''s leader blocks ben');
select is(pg_temp.sees('lead'), 'rows:1/rows:2/rows:1', 'a leader who blocked still reads every post in their group');
select is(pg_temp.blocks('admin', 'ben'), 'rows:1', 'the church admin blocks ben');
select is(pg_temp.sees('admin'), 'rows:0/rows:0/rows:0',
  'a church admin who is a member of the group and blocked reads none of ben''s posts, like any member');

-- ── Unblocking ──────────────────────────────────────────────────────────────
select is(pg_temp.unblocks('ann', 'ben'), 'rows:1', 'ann unblocks ben');
select is(pg_temp.sees('ann'), 'rows:1/rows:2/rows:1', 'unblocking shows every post again');

-- ── Other churches ──────────────────────────────────────────────────────────
select is(pg_temp.blocks('ann', 'bea'), '23503', 'a block naming a person in another church is refused');
select is(pg_temp.run('bea', format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_named'))),
  'rows:0', 'another church''s member reads none of org A''s posts');
select is(pg_temp.blocks('bea', 'owner_b'), 'rows:1', 'bea blocks someone in her own church');
select is(pg_temp.run('ann', format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_cal'))),
  'rows:1', 'another church''s block changes nothing for org A');
select is(pg_temp.run('admin', 'select 1 from public.blocked_people'), 'rows:1',
  'a church admin reads only their own blocks, never another church''s');
select is(pg_temp.run('bea', format('select 1 from public.prayer_requests where id = %L', pg_temp.fx('r_bea'))),
  'rows:1', 'bea still reads her own church''s posts');

-- ── Messages are untouched ──────────────────────────────────────────────────
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'blocked_people'),
  4, 'blocked_people keeps its four policies');

-- ── Policies stay InitPlans ─────────────────────────────────────────────────
select ok(
  (select qual from pg_policies where schemaname = 'public' and tablename = 'prayer_requests'
     and policyname = 'Group members can view prayer requests')
    like '%viewer_blocked(author_id, ( SELECT auth.uid() AS uid))%',
  'prayer request read policy passes the viewer as (select auth.uid())');
select ok(
  (select qual from pg_policies where schemaname = 'public' and tablename = 'prayer_comments'
     and policyname = 'Readers of a request read its comments')
    like '%viewer_blocked(writer_id, ( SELECT auth.uid() AS uid))%',
  'prayer comment read policy passes the viewer as (select auth.uid())');
select ok(
  (select qual from pg_policies where schemaname = 'public' and tablename = 'announcement_comments'
     and policyname = 'Readers of an announcement read its comments')
    like '%viewer_blocked(announcement_comments.author_id, ( SELECT auth.uid() AS uid))%',
  'announcement comment read policy passes the viewer as (select auth.uid())');
select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and policyname in ('Group members can view prayer requests',
      'Readers of a request read its comments', 'Readers of an announcement read its comments')
      and qual ~ 'is_admin\('),
  0, 'no read policy that hides a blocked person''s posts names is_admin()');
select is(
  (select provolatile::text || '/' || prosecdef::text || '/' || coalesce(array_to_string(proconfig, ','), '')
     from pg_proc where oid = 'public.viewer_blocked(uuid, uuid)'::regprocedure),
  's/false/', 'viewer_blocked is stable, security invoker and inlinable');

select * from finish();
rollback;
