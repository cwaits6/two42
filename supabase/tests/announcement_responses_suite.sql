-- Reactions and comments on announcements. Pins that whoever can't read an
-- announcement (another group's member, a pending person, another church, a
-- member looking at a draft) reads and adds nothing on it; that a person
-- changes only their own reactions and comments; that a leader or whoever
-- manages announcements removes a comment only in their own group; the one
-- reaction per person per emoji and the emoji cap; that the org, the writer
-- and the times are never the client's to set; and that the push record is
-- service key only.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/announcement_responses_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(65);

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated, anon;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- The claims alone name the actor: auth.uid() reads them under any role.
create function pg_temp.claims(_who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    case when _who is null then '' else json_build_object('sub', _who, 'role', 'authenticated')::text end, true);
end $$;

-- Runs the statement as the person under RLS (as anon when the person is
-- null): rows:<n> or the SQLSTATE.
create function pg_temp.run(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.claims(pg_temp.fx(_who));
  if _who is null then
    set local role anon;
  else
    set local role authenticated;
  end if;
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

-- How many rows of the table the person reads on the announcement.
create function pg_temp.reads(_who text, _table text, _announcement text) returns text language sql as $$
  select pg_temp.run(_who, format('select 1 from public.%I where announcement_id = %L',
    _table, pg_temp.fx(_announcement)));
$$;

create function pg_temp.reacts(_who text, _announcement text, _emoji text default '👍') returns text language sql as $$
  select pg_temp.run(_who, format('insert into public.announcement_reactions (announcement_id, emoji) values (%L, %L)',
    pg_temp.fx(_announcement), _emoji));
$$;

create function pg_temp.comments(_who text, _announcement text, _body text default 'See you there') returns text language sql as $$
  select pg_temp.run(_who, format('insert into public.announcement_comments (announcement_id, body) values (%L, %L)',
    pg_temp.fx(_announcement), _body));
$$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A: lead_b leads Group B, where mgr holds only Manage announcements, ann
-- and ben are members and ned is pending. lead_c leads Group C, where cal is
-- a member. Org B: owner_b leads its group and bea is a member.
do $$
declare
  org_a uuid;
  org_b uuid;
  _person text;
  _id uuid;
begin
  org_a := public.provision_organization('Announcement Responses Org A', 'admin@announcement-responses.example.test');
  org_b := public.provision_organization('Announcement Responses Org B', 'owner-b@announcement-responses.example.test');
  insert into fx values ('org_a', org_a), ('org_b', org_b);

  foreach _person in array array['lead-b', 'lead-c', 'mgr', 'ann', 'ben', 'ned', 'cal', 'owner-b', 'bea'] loop
    _id := gen_random_uuid();
    if _person <> 'owner-b' then
      insert into public.access_requests (org_id, name, email, status)
        values (case when _person = 'bea' then org_b else org_a end, _person,
          _person || '@announcement-responses.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _person || '@announcement-responses.example.test');
    insert into fx values (replace(_person, '-', '_'), _id);
  end loop;

  insert into fx values ('gb', gen_random_uuid()), ('gc', gen_random_uuid()), ('gx', gen_random_uuid()),
    ('pub', gen_random_uuid()), ('draft', gen_random_uuid()), ('c_pub', gen_random_uuid()),
    ('x_pub', gen_random_uuid());
  insert into public.groups (id, org_id, name) values
    (pg_temp.fx('gb'), org_a, 'Group B'), (pg_temp.fx('gc'), org_a, 'Group C'), (pg_temp.fx('gx'), org_b, 'Group X');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, pg_temp.fx('gb'), pg_temp.fx('lead_b'), 'leader'),
    (org_a, pg_temp.fx('gb'), pg_temp.fx('mgr'), 'member'),
    (org_a, pg_temp.fx('gb'), pg_temp.fx('ann'), 'member'),
    (org_a, pg_temp.fx('gb'), pg_temp.fx('ben'), 'member'),
    (org_a, pg_temp.fx('gb'), pg_temp.fx('ned'), 'member'),
    (org_a, pg_temp.fx('gc'), pg_temp.fx('lead_c'), 'leader'),
    (org_a, pg_temp.fx('gc'), pg_temp.fx('cal'), 'member'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('owner_b'), 'leader'),
    (org_b, pg_temp.fx('gx'), pg_temp.fx('bea'), 'member');
  update public.profiles set role = 'pending' where id = pg_temp.fx('ned');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, pg_temp.fx('gb'), pg_temp.fx('mgr'), 'announcements');

  insert into public.announcements (id, org_id, group_id, title, content, is_published, published_at, author_id) values
    (pg_temp.fx('pub'), org_a, pg_temp.fx('gb'), 'Potluck', 'body', true, now(), pg_temp.fx('lead_b')),
    (pg_temp.fx('draft'), org_a, pg_temp.fx('gb'), 'Draft', 'body', false, null, pg_temp.fx('lead_b')),
    (pg_temp.fx('c_pub'), org_a, pg_temp.fx('gc'), 'Retreat', 'body', true, now(), pg_temp.fx('lead_c')),
    (pg_temp.fx('x_pub'), org_b, pg_temp.fx('gx'), 'Other church', 'body', true, now(), pg_temp.fx('owner_b'));
end $$;

-- ── Adding ──────────────────────────────────────────────────────────────────
select is(pg_temp.reacts('ann', 'pub'), 'rows:1', 'a member reacts to their group''s announcement');
select is(pg_temp.reacts('ben', 'pub'), 'rows:1', 'a second member reacts with the same emoji');
select is(pg_temp.reacts('ann', 'pub', '❤️'), 'rows:1', 'a member adds a second emoji');
select is(pg_temp.comments('ann', 'pub'), 'rows:1', 'a member comments on their group''s announcement');
select is(pg_temp.comments('ben', 'pub', 'Count me in'), 'rows:1', 'a second member comments');
select is(pg_temp.reacts('mgr', 'draft'), 'rows:1', 'whoever manages announcements reacts to a draft');
select is(pg_temp.comments('lead_b', 'draft', 'Check the date'), 'rows:1', 'a leader comments on a draft');

select is(
  (select array_agg(distinct org_id::text || '/' || (profile_id = pg_temp.fx('ann'))::text)
     from public.announcement_reactions where announcement_id = pg_temp.fx('pub') and emoji = '❤️'),
  array[pg_temp.fx('org_a')::text || '/true'],
  'a reaction takes its org and person from the caller');
select is(
  (select array_agg(org_id::text || '/' || (author_id = pg_temp.fx('ben'))::text || '/' || (edited_at is null)::text)
     from public.announcement_comments where body = 'Count me in'),
  array[pg_temp.fx('org_a')::text || '/true/true'],
  'a comment takes its org and writer from the caller, and starts unedited');

insert into fx
  select 'ann_comment', id from public.announcement_comments
    where announcement_id = pg_temp.fx('pub') and author_id = pg_temp.fx('ann')
  union all
  select 'ben_comment', id from public.announcement_comments
    where announcement_id = pg_temp.fx('pub') and author_id = pg_temp.fx('ben')
  union all
  select 'draft_comment', id from public.announcement_comments where announcement_id = pg_temp.fx('draft');

-- ── Reading follows the announcement ────────────────────────────────────────
select is(pg_temp.reads('ben', 'announcement_reactions', 'pub'), 'rows:3', 'a group member reads every reaction');
select is(pg_temp.reads('ben', 'announcement_comments', 'pub'), 'rows:2', 'a group member reads every comment');
select is(pg_temp.reads('lead_b', 'announcement_comments', 'draft'), 'rows:1', 'a leader reads a draft''s comments');
select is(pg_temp.reads('mgr', 'announcement_reactions', 'draft'), 'rows:1',
  'whoever manages announcements reads a draft''s reactions');

select is(pg_temp.reads('ann', 'announcement_reactions', 'draft'), 'rows:0', 'a member reads no reactions on a draft');
select is(pg_temp.reads('ann', 'announcement_comments', 'draft'), 'rows:0', 'a member reads no comments on a draft');
select is(pg_temp.reads('cal', 'announcement_reactions', 'pub'), 'rows:0',
  'another group''s member reads no reactions');
select is(pg_temp.reads('cal', 'announcement_comments', 'pub'), 'rows:0',
  'another group''s member reads no comments');
select is(pg_temp.reads('lead_c', 'announcement_comments', 'pub'), 'rows:0',
  'another group''s leader reads no comments');
select is(pg_temp.reads('ned', 'announcement_reactions', 'pub'), 'rows:0', 'a pending person reads no reactions');
select is(pg_temp.reads('ned', 'announcement_comments', 'pub'), 'rows:0', 'a pending person reads no comments');
select is(pg_temp.reads('bea', 'announcement_reactions', 'pub'), 'rows:0',
  'another church''s member reads no reactions');
select is(pg_temp.reads('bea', 'announcement_comments', 'pub'), 'rows:0',
  'another church''s member reads no comments');
select is(pg_temp.reads(null, 'announcement_reactions', 'pub'), '42501', 'a signed-out caller cannot read reactions');
select is(pg_temp.reads(null, 'announcement_comments', 'pub'), '42501', 'a signed-out caller cannot read comments');

-- ── Adding follows the announcement ─────────────────────────────────────────
select is(pg_temp.reacts('cal', 'pub'), '42501', 'another group''s member cannot react');
select is(pg_temp.comments('cal', 'pub'), '42501', 'another group''s member cannot comment');
select is(pg_temp.reacts('ned', 'pub'), '42501', 'a pending person cannot react');
select is(pg_temp.comments('ned', 'pub'), '42501', 'a pending person cannot comment');
select is(pg_temp.reacts('bea', 'pub'), '42501', 'another church''s member cannot react');
select is(pg_temp.comments('bea', 'pub'), '42501', 'another church''s member cannot comment');
select is(pg_temp.reacts('ann', 'draft'), '42501', 'a member cannot react to a draft');
select is(pg_temp.comments('ann', 'draft'), '42501', 'a member cannot comment on a draft');
select is(pg_temp.reacts(null, 'pub'), '42501', 'a signed-out caller cannot react');
select is(pg_temp.comments(null, 'pub'), '42501', 'a signed-out caller cannot comment');

-- ── What the client may not set ─────────────────────────────────────────────
select is(
  pg_temp.run('ann', format(
    'insert into public.announcement_reactions (announcement_id, emoji, profile_id) values (%L, %L, %L)',
    pg_temp.fx('pub'), '🎉', pg_temp.fx('ben'))),
  '42501', 'a reaction cannot name another person');
select is(
  pg_temp.run('ann', format(
    'insert into public.announcement_comments (announcement_id, body, author_id) values (%L, %L, %L)',
    pg_temp.fx('pub'), 'As Ben', pg_temp.fx('ben'))),
  '42501', 'a comment cannot name another writer');
select is(
  pg_temp.run('bea', format(
    'insert into public.announcement_comments (announcement_id, body, org_id) values (%L, %L, %L)',
    pg_temp.fx('pub'), 'From outside', pg_temp.fx('org_a'))),
  '42501', 'a comment cannot name an org');
select is(
  pg_temp.run('ann', format('update public.announcement_comments set author_id = %L where id = %L',
    pg_temp.fx('ben'), pg_temp.fx('ann_comment'))),
  '42501', 'a comment''s writer cannot be changed');
select is(
  pg_temp.run('ann', format('update public.announcement_comments set edited_at = null where id = %L',
    pg_temp.fx('ann_comment'))),
  '42501', 'a comment''s edited time cannot be written');
select is(
  pg_temp.run('ann', format('update public.announcement_reactions set emoji = %L where profile_id = %L',
    '🎉', pg_temp.fx('ann'))),
  '42501', 'a reaction cannot be changed in place');

-- ── One per person per emoji, and the caps ──────────────────────────────────
select is(pg_temp.reacts('ann', 'pub'), '23505', 'the same person cannot add the same emoji twice');
select is(pg_temp.reacts('ann', 'pub', '👨‍👩‍👧‍👦'), 'rows:1', 'a family emoji sequence fits');
select is(pg_temp.reacts('ann', 'pub', 'I will be there!!'), '23514', 'seventeen characters do not fit');
select is(pg_temp.reacts('ann', 'pub', ''), '23514', 'an empty reaction is refused');
select is(pg_temp.comments('ann', 'pub', '   '), '23514', 'a blank comment is refused');
select is(pg_temp.comments('ann', 'pub', E'\n\t\r\n'), '23514', 'a comment of only line breaks and tabs is refused');
select is(pg_temp.comments('ann', 'pub', repeat('a', 501)), '23514', 'a comment over 500 characters is refused');
select is(pg_temp.comments('ann', 'pub', repeat('a', 500) || repeat(' ', 501)), '23514',
  'a comment padded past 500 characters is refused');

-- ── Editing ─────────────────────────────────────────────────────────────────
select is(
  pg_temp.run('ben', format('update public.announcement_comments set body = %L where id = %L',
    'Not mine', pg_temp.fx('ann_comment'))),
  'rows:0', 'a member cannot edit someone else''s comment');
select is(
  pg_temp.run('lead_b', format('update public.announcement_comments set body = %L where id = %L',
    'Not mine', pg_temp.fx('ann_comment'))),
  'rows:0', 'a leader cannot edit someone else''s comment');
select is(
  pg_temp.run('ann', format('update public.announcement_comments set body = %L where id = %L',
    'See you at six', pg_temp.fx('ann_comment'))),
  'rows:1', 'a member edits their own comment');
select is(
  (select body || '/' || (edited_at is not null)::text from public.announcement_comments
    where id = pg_temp.fx('ann_comment')),
  'See you at six/true', 'the edit is kept and marked as edited');
select is(
  pg_temp.run('ann', format('update public.announcement_comments set body = %L where id = %L',
    repeat('a', 500) || repeat(' ', 501), pg_temp.fx('ann_comment'))),
  '23514', 'an edit padded past 500 characters is refused');

-- ── Removing ────────────────────────────────────────────────────────────────
select is(
  pg_temp.run('ben', format('delete from public.announcement_reactions where announcement_id = %L and profile_id = %L',
    pg_temp.fx('pub'), pg_temp.fx('ann'))),
  'rows:0', 'a member cannot remove someone else''s reaction');
select is(
  pg_temp.run('lead_b', format('delete from public.announcement_reactions where announcement_id = %L and profile_id = %L',
    pg_temp.fx('pub'), pg_temp.fx('ann'))),
  'rows:0', 'a leader cannot remove someone else''s reaction');
select is(
  pg_temp.run('ann', format('delete from public.announcement_reactions where announcement_id = %L and emoji = %L',
    pg_temp.fx('pub'), '👍')),
  'rows:1', 'a member removes only their own reaction');

select is(
  pg_temp.run('ben', format('delete from public.announcement_comments where id = %L', pg_temp.fx('ann_comment'))),
  'rows:0', 'a member cannot delete someone else''s comment');
select is(
  pg_temp.run('lead_c', format('delete from public.announcement_comments where id = %L', pg_temp.fx('ann_comment'))),
  'rows:0', 'another group''s leader cannot remove the comment');
select is(
  pg_temp.run('owner_b', format('delete from public.announcement_comments where id = %L', pg_temp.fx('ann_comment'))),
  'rows:0', 'another church''s leader cannot remove the comment');
select is(
  pg_temp.run('lead_b', format('delete from public.announcement_comments where id = %L', pg_temp.fx('ann_comment'))),
  'rows:1', 'a leader removes a member''s comment in their own group');
select is(
  pg_temp.run('mgr', format('delete from public.announcement_comments where id = %L', pg_temp.fx('draft_comment'))),
  'rows:1', 'whoever manages announcements removes a comment in their group');
select is(
  pg_temp.run('ben', format('delete from public.announcement_comments where id = %L', pg_temp.fx('ben_comment'))),
  'rows:1', 'a member deletes their own comment');

-- ── Going with the announcement ─────────────────────────────────────────────
select is(pg_temp.comments('ben', 'pub', 'One more'), 'rows:1', 'a comment to go with the announcement');
delete from public.announcements where id = pg_temp.fx('pub');
select is(
  (select count(*)::int from public.announcement_reactions where org_id = pg_temp.fx('org_a'))
    + (select count(*)::int from public.announcement_comments where org_id = pg_temp.fx('org_a')),
  1, 'deleting an announcement takes its reactions and comments, and leaves the draft''s');

-- ── The push record ─────────────────────────────────────────────────────────
select ok(
  not has_table_privilege('authenticated', 'public.announcement_comment_push_sends', 'select')
    and not has_table_privilege('authenticated', 'public.announcement_comment_push_sends', 'insert')
    and not has_table_privilege('anon', 'public.announcement_comment_push_sends', 'select')
    and has_table_privilege('service_role', 'public.announcement_comment_push_sends', 'insert'),
  'the comment push record is service key only');

select * from finish();
rollback;
