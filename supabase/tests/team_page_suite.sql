-- A team's page: who reads and who changes its About, its links and PDFs and
-- the stored files, the limits, what opens the page and the menu, and that a
-- deleted PDF's file is always listed for removal.
--
-- Run it through the container of the branch's own database (never
-- `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/team_page_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- Org A, group G, team Greeters with sign-ups off and no requests taken. ava
-- leads the team and mem is on it. lea leads the group and mgr holds Manage
-- teams; neither is on the team. adm is a church admin in the group with no
-- other role. out is a member on no team. pen is pending and a lead of the
-- team. oth leads group H and is not in G. far leads a team in org B.
do $$
declare
  org_a uuid; org_b uuid; who text; _id uuid; grp uuid; grp_h uuid; grp_b uuid; team uuid; team_b uuid; _org uuid;
begin
  org_a := public.provision_organization('Page Org A', 'owner-a@page.example.test');
  org_b := public.provision_organization('Page Org B', 'owner-b@page.example.test');
  insert into ids values ('org_a', org_a), ('org_b', org_b);
  insert into public.groups (org_id, name) values (org_a, 'Group G') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'Group H') returning id into grp_h;
  insert into public.groups (org_id, name) values (org_b, 'Group B') returning id into grp_b;
  insert into ids values ('grp', grp), ('grp_h', grp_h), ('grp_b', grp_b);
  foreach who in array array['lea', 'ava', 'mem', 'mgr', 'adm', 'out', 'pen', 'oth', 'far'] loop
    _id := gen_random_uuid();
    _org := case who when 'far' then org_b else org_a end;
    insert into public.access_requests (org_id, name, email, status)
      values (_org, who, who || '@page.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@page.example.test');
    insert into ids values (who, _id);
  end loop;
  -- The sign-up trigger seats people in a group by itself, so the seats are set after.
  delete from public.group_members where profile_id in (select i.id from ids i);
  insert into public.group_members (org_id, group_id, profile_id, role)
    select case i.name when 'far' then org_b else org_a end,
           case i.name when 'far' then grp_b when 'oth' then grp_h else grp end,
           i.id,
           case when i.name in ('lea', 'oth', 'far') then 'leader' else 'member' end
    from ids i where i.name in ('lea', 'ava', 'mem', 'mgr', 'adm', 'out', 'pen', 'oth', 'far');
  update public.profiles set role = 'admin' where id = pg_temp.id('adm');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, pg_temp.id('mgr'), 'teams');

  insert into public.teams (org_id, group_id, name) values (org_a, grp, 'Greeters') returning id into team;
  insert into public.teams (org_id, group_id, name) values (org_b, grp_b, 'Org B team') returning id into team_b;
  insert into ids values ('team', team), ('team_b', team_b);
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, team, pg_temp.id('ava'), true),
    (org_a, team, pg_temp.id('mem'), false),
    (org_a, team, pg_temp.id('pen'), true),
    (org_b, team_b, pg_temp.id('far'), true);
  update public.profiles set role = 'pending' where id = pg_temp.id('pen');
end $$;

-- What one query answers a person: its single value as text, or the SQLSTATE.
create function pg_temp.read_as(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql into out;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- Runs one statement as a person: ok, or the SQLSTATE.
create function pg_temp.run_as(_who text, _sql text) returns text language plpgsql as $$
declare out text := 'ok';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

create function pg_temp.about(_who text, _text text, _team text default 'team') returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_about_save(%L, %L)', pg_temp.id(_team), _text));
$$;
create function pg_temp.link(_who text, _title text, _url text default 'https://slides.example.test/1', _team text default 'team')
  returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_link_add(%L, %L, %L)', pg_temp.id(_team), _title, _url));
$$;
-- What a person reads of the team's page, as "Abouts, items".
create function pg_temp.reads(_who text, _team text default 'team') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    $q$select concat_ws(' ', (select count(*) from public.team_pages where team_id = %1$L),
                             (select count(*) from public.team_page_items where team_id = %1$L))$q$, pg_temp.id(_team)));
$$;
create function pg_temp.opens(_who text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select can_open from public.serving_team_access(%L) where team_id = %L', pg_temp.id('grp'), pg_temp.id('team'))), 'none');
$$;
create function pg_temp.in_menu(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select exists (select 1 from public.serving_menu_groups() g where g = %L)', pg_temp.id('grp')));
$$;
create function pg_temp.titles() returns text language sql as $$
  select string_agg(title, ',' order by position, created_at, id) from public.team_page_items where team_id = pg_temp.id('team');
$$;
create function pg_temp.key(_item uuid, _team text default 'team', _org text default 'org_a') returns text language sql as $$
  select pg_temp.id(_org) || '/teams/' || pg_temp.id(_team) || '/' || _item || '.pdf';
$$;
create function pg_temp.upload(_who text, _key text) returns text language sql as $$
  select pg_temp.run_as(_who, format(
    'insert into storage.objects (bucket_id, name, owner, owner_id) values (''team-files'', %L, %L, %L)',
    _key, pg_temp.id(_who), pg_temp.id(_who)));
$$;
create function pg_temp.files(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select count(*) from storage.objects where bucket_id = ''team-files''');
$$;
-- As the web app's server calls it, on the service key.
create function pg_temp.list_pdf(_item uuid, _title text, _team text default 'team', _org text default 'org_a') returns text
  language plpgsql as $$
declare out text := 'ok'; _o uuid := pg_temp.id(_org); _t uuid := pg_temp.id(_team);
begin
  set local role service_role;
  begin
    perform public.team_pdf_add(_o, _t, _item, _title);
  exception when others then out := sqlstate;
  end;
  reset role;
  return out;
end $$;
create function pg_temp.queued(_item uuid) returns bigint language sql as $$
  select count(*) from public.storage_cleanup_pending where bucket = 'team-files' and object_key like '%/' || _item || '.pdf';
$$;

-- ── The functions ───────────────────────────────────────────────────────────
select ok(
  (select bool_and(p.prosecdef and p.proconfig = array['search_path=""'])
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('can_read_team_page', 'can_edit_team_page', 'can_read_team_file', 'can_add_team_file',
     'team_page_lock', 'team_about_save', 'team_link_add', 'team_item_rename', 'team_items_reorder', 'team_item_delete', 'team_file_queue_cleanup')),
  'each definer function pins an empty search_path');
select ok(not has_function_privilege('anon', f, 'execute') and has_function_privilege('authenticated', f, 'execute'),
  f || ' is for signed-in people only')
from unnest(array['public.can_read_team_page(uuid)', 'public.can_edit_team_page(uuid)', 'public.can_read_team_file(text)',
  'public.can_add_team_file(text)', 'public.team_about_save(uuid, text)', 'public.team_link_add(uuid, text, text)',
  'public.team_item_rename(uuid, text)', 'public.team_items_reorder(uuid, uuid[])', 'public.team_item_delete(uuid)']) f;
select ok(not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'),
  f || ' is for no client')
from unnest(array['public.team_page_lock(uuid)', 'public.team_file_queue_cleanup()', 'public.team_has_reading(uuid, uuid)',
  'public.team_pdf_add(uuid, uuid, uuid, text)']) f;

-- ── Two editors at once ─────────────────────────────────────────────────────
-- Two sessions can't meet inside one transaction, so this proves that adding an
-- item holds its team's row until the transaction ends. The lock lasts as long
-- as the transaction, so each function gets a team nothing has changed yet.
-- Other locks on the row make nobody wait, so the mode is what counts.
create extension if not exists pgrowlocks with schema extensions;
create function pg_temp.holds(_team text) returns boolean language sql as $$
  select exists (
    select 1
    from public.teams t
    join extensions.pgrowlocks('public.teams') l on l.locked_row = t.ctid
    where t.id = pg_temp.id(_team) and 'For No Key Update' = any(l.modes));
$$;
savepoint locks;
insert into ids select n, gen_random_uuid() from unnest(array['team_link', 'team_pdf', 'held_pdf']) n;
insert into public.teams (id, org_id, group_id, name)
  select pg_temp.id(n), pg_temp.id('org_a'), pg_temp.id('grp_h'), n from unnest(array['team_link', 'team_pdf']) n;
select ok(not pg_temp.holds('team_link'), 'a team nobody changes is not held');
select is(pg_temp.link('oth', 'Held', 'https://a.test', 'team_link'), 'ok', 'adding a link');
select ok(pg_temp.holds('team_link'), 'holds the team, so a second add at the same time waits and then counts the first');
select is(pg_temp.upload('oth', pg_temp.key(pg_temp.id('held_pdf'), 'team_pdf')), 'ok', 'a file is stored');
select ok(not pg_temp.holds('team_pdf'), 'which does not hold its team');
select is(pg_temp.list_pdf(pg_temp.id('held_pdf'), 'Held', 'team_pdf'), 'ok', 'listing the PDF');
select ok(pg_temp.holds('team_pdf'), 'does');
rollback to locks;

-- ── With nothing to read ────────────────────────────────────────────────────
select is(pg_temp.opens(who), 'true', who || ' can open an empty page of a team with sign-ups off')
from unnest(array['ava', 'mem', 'lea', 'mgr']) who;
select is(pg_temp.opens(who), 'false', who || ' cannot open it') from unnest(array['adm', 'out']) who;
select is(pg_temp.opens(who), 'none', who || ' is told nothing of it') from unnest(array['pen', 'oth', 'far']) who;
select is(pg_temp.in_menu('out'), 'false', 'a member on no team has no Serving in the menu');

-- ── Who changes About ───────────────────────────────────────────────────────
select is(pg_temp.about(who, 'By ' || who), 'ok', who || ' saves About') from unnest(array['ava', 'lea', 'mgr']) who;
select is(pg_temp.about(who, 'no'), 'TP001', who || ' cannot save About')
from unnest(array['mem', 'adm', 'out', 'pen', 'oth', 'far']) who;
select is((select about from public.team_pages where team_id = pg_temp.id('team')), 'By mgr', 'the last save wins');
select is(pg_temp.about('lea', 'no', 'team_b'), 'TP001', 'a leader changes nothing in another church');

-- ── Reading opens the page, the menu and the text to the group ──────────────
select is(pg_temp.reads(who), '1 0', who || ' reads About') from unnest(array['ava', 'mem', 'lea', 'mgr', 'adm', 'out']) who;
select is(pg_temp.reads(who), '0 0', who || ' reads nothing') from unnest(array['pen', 'oth', 'far']) who;
select is(pg_temp.opens(who), 'true', who || ' can open the page now') from unnest(array['adm', 'out']) who;
select is(pg_temp.opens(who), 'none', who || ' still cannot') from unnest(array['pen', 'oth', 'far']) who;
select is(pg_temp.in_menu(who), 'true', who || ' has Serving in the menu') from unnest(array['adm', 'out']) who;
select is(pg_temp.in_menu(who), 'false', who || ' does not') from unnest(array['pen', 'oth', 'far']) who;
select is(pg_temp.read_as('out', format('select sees_dates from public.serving_team_access(%L)', pg_temp.id('grp'))),
  'false', 'something to read gives nobody the team''s dates');

-- ── About's limits ──────────────────────────────────────────────────────────
select is(pg_temp.about('ava', repeat('é', 5000)), 'ok', '5,000 characters save, however many bytes they take');
select is(pg_temp.about('ava', repeat('a', 5001)), '23514', '5,001 do not');
select is(pg_temp.about('ava', E'  One.\n\nTwo.\n '), 'ok', 'paragraphs save');
select is((select about from public.team_pages where team_id = pg_temp.id('team')), E'One.\n\nTwo.', 'and stay, without the space around them');
select is(pg_temp.about('ava', E' \n '), 'ok', 'blank text saves');
select is((select count(*)::int from public.team_pages where team_id = pg_temp.id('team')), 0, 'and clears About');
select is(pg_temp.opens('out'), 'false', 'which closes the page again');
select is(pg_temp.in_menu('out'), 'false', 'and takes Serving out of the menu');

-- ── Links: who, and the limits ──────────────────────────────────────────────
select is(pg_temp.link(who, 'L-' || who), 'ok', who || ' adds a link') from unnest(array['ava', 'lea', 'mgr']) who;
select is(pg_temp.link(who, 'no'), 'TP001', who || ' cannot add a link')
from unnest(array['mem', 'adm', 'out', 'pen', 'oth', 'far']) who;
select is(pg_temp.titles(), 'L-ava,L-lea,L-mgr', 'a new link goes at the end');
select is(pg_temp.opens('out'), 'true', 'a link alone opens the page');
select is(pg_temp.reads('out'), '0 3', 'and a member on no team reads the links');
select is(pg_temp.reads(who), '0 0', who || ' reads none') from unnest(array['pen', 'oth', 'far']) who;

select is(pg_temp.link('ava', repeat('é', 80)), 'ok', 'a title of 80 characters saves');
select is(pg_temp.link('ava', repeat('a', 81)), '23514', 'one of 81 does not');
select is(pg_temp.link('ava', t), '23514', 'nor does an empty one') from unnest(array['', '   ']) t;
select is(pg_temp.link('ava', 'T', u), '23514', 'refused: ' || coalesce(nullif(u, ''), 'an empty link'))
from unnest(array['', 'http://example.test', 'example.test', 'javascript:alert(1)', 'https://', 'https:///x', 'https://a b.test',
  'HTTP://https://x.test', 'x https://a.test']) u;
select is(pg_temp.link('ava', 'Long', 'https://a.test/' || repeat('a', 2048 - 15)), 'ok', 'a link of 2,048 characters saves');
select is(pg_temp.link('ava', 'Longer', 'https://a.test/' || repeat('a', 2049 - 15)), '23514', 'one of 2,049 does not');
delete from public.team_page_items where title in (repeat('é', 80), 'Long');

-- ── Nothing skips the functions ─────────────────────────────────────────────
insert into ids select 'l_ava', id from public.team_page_items where title = 'L-ava';
insert into ids select 'l_lea', id from public.team_page_items where title = 'L-lea';
insert into ids select 'l_mgr', id from public.team_page_items where title = 'L-mgr';
select is(pg_temp.run_as(who, format('update public.team_page_items set url = ''https://evil.test'' where id = %L', pg_temp.id('l_ava'))),
  '42501', who || ' cannot change a link''s address') from unnest(array['ava', 'lea', 'mgr', 'adm', 'out']) who;
select is(pg_temp.run_as('ava', format('insert into public.team_page_items (team_id, kind, title, position) values (%L, ''pdf'', ''Fake'', 1)', pg_temp.id('team'))),
  '42501', 'nobody lists a PDF without the check');
select is(pg_temp.run_as('ava', format('select public.team_pdf_add(%L, %L, gen_random_uuid(), ''Fake'')', pg_temp.id('org_a'), pg_temp.id('team'))),
  '42501', 'nor by the server''s function');
select is(pg_temp.run_as('ava', format('delete from public.team_page_items where id = %L', pg_temp.id('l_ava'))), '42501', 'nor deletes a row directly');
select is(pg_temp.run_as('ava', format('insert into public.team_pages (team_id, about) values (%L, ''x'')', pg_temp.id('team'))),
  '42501', 'nor writes About directly');

-- ── Titles ──────────────────────────────────────────────────────────────────
create function pg_temp.rename(_who text, _item uuid, _title text) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_item_rename(%L, %L)', _item, _title));
$$;
select is(pg_temp.rename(who, pg_temp.id('l_lea'), 'R-' || who), 'ok', who || ' changes a title') from unnest(array['ava', 'lea', 'mgr']) who;
select is(pg_temp.rename(who, pg_temp.id('l_lea'), 'no'), 'TP001', who || ' cannot') from unnest(array['mem', 'adm', 'out', 'pen', 'oth', 'far']) who;
select is(pg_temp.titles(), 'L-ava,R-mgr,L-mgr', 'the last title wins and the item keeps its place');
select is((select url from public.team_page_items where id = pg_temp.id('l_lea')), 'https://slides.example.test/1', 'and its address');
select is(pg_temp.rename('ava', pg_temp.id('l_lea'), repeat('a', 80)), 'ok', 'a new title of 80 characters saves');
select is(pg_temp.rename('ava', pg_temp.id('l_lea'), repeat('a', 81)), '23514', 'one of 81 does not');
select is(pg_temp.rename('ava', pg_temp.id('l_lea'), ' '), '23514', 'nor does an empty one');
select is(pg_temp.rename('ava', gen_random_uuid(), 'x'), 'TP001', 'an item that is gone says so');
select is(pg_temp.rename('ava', pg_temp.id('l_lea'), 'L-lea'), 'ok', 'named back');
-- An item deleted while the rename waited for the team is one its update no
-- longer finds. A trigger that skips the row gives the same here.
create function pg_temp.skip_row() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger gone_meanwhile before update on public.team_page_items for each row execute function pg_temp.skip_row();
select is(pg_temp.rename('ava', pg_temp.id('l_lea'), 'x'), 'TP001', 'so does one deleted while the rename waited');
drop trigger gone_meanwhile on public.team_page_items;

-- ── Order ───────────────────────────────────────────────────────────────────
create function pg_temp.reorder(_who text, _ids uuid[]) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_items_reorder(%L, %L)', pg_temp.id('team'), _ids));
$$;
select is(pg_temp.reorder(who, array[pg_temp.id('l_mgr')]), 'TP001', who || ' cannot reorder') from unnest(array['mem', 'adm', 'out', 'pen', 'oth', 'far']) who;
select is(pg_temp.reorder('lea', array[pg_temp.id('l_mgr'), pg_temp.id('l_ava'), pg_temp.id('l_lea')]), 'ok', 'a leader reorders');
select is(pg_temp.titles(), 'L-mgr,L-ava,L-lea', 'to the order given');
select is(pg_temp.reorder('mgr', array[pg_temp.id('l_lea'), gen_random_uuid()]), 'ok', 'an order that misses items and names one that is gone saves');
select is(pg_temp.titles(), 'L-lea,L-mgr,L-ava', 'and loses none');

-- A team of the same church that ava can't change.
insert into ids select n, gen_random_uuid() from unnest(array['team_h', 'h_first', 'h_second']) n;
insert into public.teams (id, org_id, group_id, name) values (pg_temp.id('team_h'), pg_temp.id('org_a'), pg_temp.id('grp_h'), 'Group H team');
insert into public.team_page_items (id, org_id, team_id, kind, title, url, position) values
  (pg_temp.id('h_first'), pg_temp.id('org_a'), pg_temp.id('team_h'), 'link', 'First', 'https://a.test', 1),
  (pg_temp.id('h_second'), pg_temp.id('org_a'), pg_temp.id('team_h'), 'link', 'Second', 'https://b.test', 2);
select is(pg_temp.reorder('ava', array[pg_temp.id('h_second'), pg_temp.id('l_lea'), pg_temp.id('l_mgr'), pg_temp.id('l_ava')]), 'ok',
  'an order that names another team''s item saves');
select is((select string_agg(title || ' ' || position, ',' order by title) from public.team_page_items where team_id = pg_temp.id('team_h')),
  'First 1,Second 2', 'and leaves the other team''s order alone');
select is(pg_temp.titles(), 'L-lea,L-mgr,L-ava', 'with the caller''s own as given');

-- ── The bucket and an upload ────────────────────────────────────────────────
select is((select concat_ws(' ', public, file_size_limit, allowed_mime_types) from storage.buckets where id = 'team-files'),
  'f 10485760 {application/pdf}', 'team-files is private and takes PDFs of 10 MB at most');

insert into ids select 'pdf' || n, gen_random_uuid() from generate_series(1, 12) n;
select is(pg_temp.upload(who, pg_temp.key(pg_temp.id('pdf1'))), '42501', who || ' cannot upload a file')
from unnest(array['mem', 'adm', 'out', 'pen', 'oth', 'far']) who;
select is(pg_temp.upload('ava', k), '42501', 'refused key: ' || k)
from unnest(array[
  pg_temp.id('org_a') || '/teams/' || pg_temp.id('team') || '/notes.pdf',
  pg_temp.id('org_a') || '/teams/' || pg_temp.id('team') || '/' || pg_temp.id('pdf1') || '.html',
  pg_temp.id('org_a') || '/teams/' || pg_temp.id('team') || '/x/' || pg_temp.id('pdf1') || '.pdf',
  pg_temp.id('org_a') || '/events/' || pg_temp.id('team') || '/' || pg_temp.id('pdf1') || '.pdf',
  pg_temp.id('org_b') || '/teams/' || pg_temp.id('team_b') || '/' || pg_temp.id('pdf1') || '.pdf',
  pg_temp.key(pg_temp.id('l_ava'))]) k;
select is(pg_temp.upload('ava', pg_temp.key(pg_temp.id('pdf1'))), 'ok', 'a team lead uploads a file');
select is(pg_temp.upload('lea', pg_temp.key(pg_temp.id('pdf2'))), 'ok', 'so does a leader');
select is(pg_temp.upload('mgr', pg_temp.key(pg_temp.id('pdf3'))), 'ok', 'and someone with Manage teams');
select is(pg_temp.files(who), '0', who || ' cannot open a file nobody has checked') from unnest(array['ava', 'lea', 'mgr', 'out']) who;

select is(pg_temp.list_pdf(pg_temp.id('pdf4'), 'No file'), 'TP001', 'a PDF with no stored file is not listed');
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), 'Slides', 'team', 'org_b'), 'TP001', 'nor one of a team in another church');
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), t), '23514', 'nor one with a title that is empty or too long') from unnest(array[' ', repeat('a', 81)]) t;
savepoint stale;
update storage.objects set created_at = now() - interval '23 hours' where name = pg_temp.key(pg_temp.id('pdf1'));
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), 'Late'), 'TP001', 'a file the nightly job may be taking is not listed');
rollback to stale;
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), 'Slids'), 'ok', 'a checked file is listed');
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), 'Slides'), 'ok', 'a repeat is no error');
select is(pg_temp.titles(), 'L-lea,L-mgr,L-ava,Slides', 'once, at the end, with the title sent last');

-- ── Who opens the file ──────────────────────────────────────────────────────
select is(pg_temp.files(who), '1', who || ' opens the listed PDF') from unnest(array['ava', 'mem', 'lea', 'mgr', 'adm', 'out']) who;
select is(pg_temp.files(who), '0', who || ' does not') from unnest(array['pen', 'oth', 'far']) who;
select set_config('storage.allow_delete_query', 'true', true);
create function pg_temp.touched(_who text, _sql text) returns text language sql as $$
  select pg_temp.read_as(_who, 'with t as (' || _sql || ' returning 1) select count(*) from t');
$$;
select is(pg_temp.touched('ava', 'update storage.objects set metadata = ''{}'' where bucket_id = ''team-files'''), '0', 'an editor replaces no file');
select is(pg_temp.touched('ava', 'delete from storage.objects where bucket_id = ''team-files'''), '0', 'and removes none directly');
select is(pg_temp.upload('ava', pg_temp.key(pg_temp.id('pdf1'))), '42501', 'nor uploads over a listed one');
select is(pg_temp.rename('ava', pg_temp.id('pdf1'), 'Deck'), 'ok', 'a PDF''s title changes');
select is(pg_temp.files('out'), '1', 'and it still opens');

-- ── Ten at most ─────────────────────────────────────────────────────────────
select is(pg_temp.link('ava', 'n' || n), 'ok', 'item ' || n) from generate_series(5, 10) n;
select is(pg_temp.link('lea', 'n11'), 'TP002', 'an 11th link is refused');
select is(pg_temp.list_pdf(pg_temp.id('pdf2'), 'n11'), 'TP002', 'so is an 11th PDF');
select is(pg_temp.upload('ava', pg_temp.key(pg_temp.id('pdf4'))), '42501', 'and no file is taken for one');
select is((select count(*)::int from public.team_page_items where team_id = pg_temp.id('team')), 10, 'the team has 10');
delete from public.team_page_items where title ~ '^n[0-9]+$';

-- Uploads nobody finished are bounded too: pdf2 and pdf3 wait already.
select is(pg_temp.upload('ava', pg_temp.key(pg_temp.id('pdf' || n))), 'ok', 'unlisted file ' || (n - 1)) from generate_series(4, 11) n;
select is(pg_temp.upload('ava', pg_temp.key(pg_temp.id('pdf12'))), '42501', 'an 11th unlisted file is refused');

-- ── Deleting ────────────────────────────────────────────────────────────────
create function pg_temp.del(_who text, _item uuid) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_item_delete(%L)', _item));
$$;
select is(pg_temp.del(who, pg_temp.id('pdf1')), 'TP001', who || ' cannot delete an item') from unnest(array['mem', 'adm', 'out', 'pen', 'oth']) who;
select is(pg_temp.del('far', pg_temp.id('pdf1')), 'ok', 'an id of another church is no error');
select is((select count(*)::int from public.team_page_items where id = pg_temp.id('pdf1')), 1, 'and nothing is deleted');
select is(pg_temp.queued(pg_temp.id('pdf1')), 0::bigint, 'no file waits to be removed');
select is(pg_temp.del('ava', pg_temp.id('pdf1')), 'ok', 'a team lead deletes the PDF');
select is(pg_temp.del('ava', pg_temp.id('pdf1')), 'ok', 'twice is no error');
select is(pg_temp.files(who), '0', who || ' cannot open it any more, though its file is still stored') from unnest(array['ava', 'lea', 'out']) who;
select is(pg_temp.queued(pg_temp.id('pdf1')), 1::bigint, 'and its file waits to be removed');
select is(pg_temp.list_pdf(pg_temp.id('pdf1'), 'Back'), 'TP001', 'a file on its way out is not listed again');
select is(pg_temp.del('lea', pg_temp.id('l_ava')), 'ok', 'a leader deletes a link');
select is(pg_temp.del('mgr', pg_temp.id('l_lea')), 'ok', 'so does someone with Manage teams');
select is(pg_temp.opens('out'), 'true', 'one item still keeps the page open');
select is(pg_temp.del('mgr', pg_temp.id('l_mgr')), 'ok', 'the last item goes');
select is(pg_temp.opens('out'), 'false', 'and the page closes to a member who is not on the team');
select is(pg_temp.opens('mem'), 'true', 'not to one who is');

-- ── The person who added it goes; the page stays ────────────────────────────
select is(pg_temp.about('mgr', 'Written by a manager'), 'ok', 'someone with Manage teams writes About');
select is(pg_temp.list_pdf(pg_temp.id('pdf2'), 'By mgr'), 'ok', 'and has a PDF listed');
delete from public.group_members where profile_id = pg_temp.id('mgr');
select is(pg_temp.files('mgr'), '0', 'gone from the group, they cannot open it');
select is(pg_temp.files('out'), '1', 'the group still can');
select lives_ok(format('select public.delete_person(%L, %L, ''{}'', ''{}'')', pg_temp.id('mgr'), pg_temp.id('org_a')), 'their account is deleted');
select is(pg_temp.reads('out'), '1 1', 'About and the PDF stay');
select is(pg_temp.files('out'), '1', 'and it still opens');
select is(pg_temp.queued(pg_temp.id('pdf2')), 0::bigint, 'its file does not wait to be removed');

-- ── The team moves to another group ─────────────────────────────────────────
savepoint moved;
update public.teams set group_id = pg_temp.id('grp_h') where id = pg_temp.id('team');
select is(pg_temp.reads('oth') || ' ' || pg_temp.files('oth'), '1 1 1', 'the new group reads About and opens the PDF');
select is(pg_temp.reads('out') || ' ' || pg_temp.files('out'), '0 0 0', 'the old group does not');
rollback to moved;

-- ── The nightly settle ──────────────────────────────────────────────────────
update storage.objects set created_at = now() - interval '2 days' where name = pg_temp.key(pg_temp.id('pdf3'));
update storage.objects set created_at = now() - interval '2 days' where name = pg_temp.key(pg_temp.id('pdf2'));
select public.storage_cleanup_pending_settle(pg_temp.id('org_b'));
select is(pg_temp.queued(pg_temp.id('pdf3')), 0::bigint, 'another church''s run queues nothing here');
select public.storage_cleanup_pending_settle(pg_temp.id('org_a'));
select is(pg_temp.queued(pg_temp.id('pdf3')), 1::bigint, 'an upload nobody finished is queued after a day');
select is(pg_temp.queued(pg_temp.id('pdf4')), 0::bigint, 'one from today is not');
select is(pg_temp.queued(pg_temp.id('pdf2')), 0::bigint, 'and a listed PDF never is');
select is(pg_temp.queued(pg_temp.id('pdf1')), 1::bigint, 'the deleted one still waits, for its file is still stored');

-- ── The team or its group is deleted ────────────────────────────────────────
savepoint whole;
select is(pg_temp.touched('ava', format('delete from public.teams where id = %L', pg_temp.id('team'))), '0', 'a team lead deletes no team');
select is(pg_temp.touched('lea', format('delete from public.teams where id = %L', pg_temp.id('team'))), '1',
  'an installed app''s delete of the team works as before');
select is(pg_temp.queued(pg_temp.id('pdf2')), 1::bigint, 'and lists its PDF for removal');
select is(pg_temp.files('out'), '0', 'which nobody can open');
select is((select count(*)::int from public.team_pages where team_id = pg_temp.id('team')), 0, 'About goes with the team');
rollback to whole;
delete from public.groups where id = pg_temp.id('grp');
select is(pg_temp.queued(pg_temp.id('pdf2')), 1::bigint, 'deleting the group lists the PDF too');

select * from finish();
rollback;
