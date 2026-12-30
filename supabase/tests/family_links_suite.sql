-- Family links: asking, accepting, declining, cancelling and removing, by each
-- of the two people and by a church admin for a member without an account; what
-- the person who asked can never tell; the suggestions, the search, setup and
-- the download; the notices each step owes; and joining a member without an
-- account to an account.
--
-- Group one of org A: lea (leader), dan (female), eve, sam, gus, hid (hidden),
-- pen (pending), nob and noc (no account). Group two: out and sam. kin shares
-- hid's household, gus has one of his own, the others have none. adm is a church
-- admin in no group. far is in org B. Everyone's last name is Sample.
--
-- Run it through the container of the branch's own database (never
-- `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/family_links_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

do $$
declare
  org_a uuid; org_b uuid; who text; _id uuid; grp uuid; grp_2 uuid; grp_b uuid; home uuid; home_2 uuid; _org uuid;
begin
  org_a := public.provision_organization('Family Org A', 'adm@kin.example.test');
  org_b := public.provision_organization('Family Org B', 'far@kin.example.test');
  insert into public.groups (org_id, name) values (org_a, 'Group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'Group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'Group B') returning id into grp_b;
  insert into ids values ('org_a', org_a), ('org_b', org_b), ('one', grp), ('two', grp_2);
  update public.organizations set directory_visibility = 'shared_groups' where id in (org_a, org_b);
  foreach who in array array['adm', 'far', 'lea', 'dan', 'eve', 'sam', 'gus', 'hid', 'kin', 'pen', 'out', 'nob', 'noc'] loop
    _id := gen_random_uuid();
    _org := case who when 'far' then org_b else org_a end;
    if who not in ('adm', 'far', 'nob', 'noc') then
      insert into public.access_requests (org_id, name, email, status)
        values (_org, who, who || '@kin.example.test', 'approved');
    end if;
    if who in ('nob', 'noc') then
      insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
        values (_id, org_a, grp, who, 'Sample', pg_temp.id('adm'));
      insert into auth.users (id, email) values (_id, 'no-login-' || _id || '@no-login.invalid');
    else
      insert into auth.users (id, email) values (_id, who || '@kin.example.test');
    end if;
    update public.profiles set first_name = initcap(who), last_name = 'Sample', family_id = null where id = _id;
    insert into ids values (who, _id);
  end loop;
  delete from public.group_members where org_id in (org_a, org_b);
  insert into public.group_members (org_id, group_id, profile_id, role)
  select org_a, grp, pg_temp.id(w), case w when 'lea' then 'leader' else 'member' end
  from unnest(array['lea', 'dan', 'eve', 'sam', 'gus', 'hid', 'pen', 'nob', 'noc']) w;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_2, pg_temp.id('out'), 'member'), (org_a, grp_2, pg_temp.id('sam'), 'member'),
    (org_b, grp_b, pg_temp.id('far'), 'member');
  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into home;
  insert into public.family_units (org_id, family_name) values (org_a, 'Second home') returning id into home_2;
  insert into ids values ('home', home), ('home_2', home_2);
  update public.profiles set family_id = home where id in (pg_temp.id('hid'), pg_temp.id('kin'));
  update public.profiles set family_id = home_2, relationship = 'spouse' where id = pg_temp.id('gus');
  update public.profiles set is_unlisted = true where id = pg_temp.id('hid');
  update public.profiles set role = 'pending' where id = pg_temp.id('pen');
  update public.profiles set gender = 'female' where id = pg_temp.id('dan');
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
create function pg_temp.name_of(_id uuid) returns text language sql stable as $$ select name from ids where id = _id $$;
grant select on ids to authenticated;

create function pg_temp.fresh() returns void language sql as $$
  delete from public.family_links where org_id in (pg_temp.id('org_a'), pg_temp.id('org_b'));
  delete from public.family_link_requests where org_id in (pg_temp.id('org_a'), pg_temp.id('org_b'));
  delete from public.family_link_declines where org_id in (pg_temp.id('org_a'), pg_temp.id('org_b'));
  delete from public.blocked_people where org_id = pg_temp.id('org_a');
$$;
create function pg_temp.link(_parent text, _child text) returns void language sql as $$
  insert into public.family_links (org_id, parent_id, child_id) values (pg_temp.id('org_a'), pg_temp.id(_parent), pg_temp.id(_child));
$$;
create function pg_temp.ask(_who text, _person text, _is text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.family_link_ask(%L, %L)', pg_temp.id(_person), _is));
$$;
create function pg_temp.request(_asker text, _asked text) returns uuid language sql stable as $$
  select id from public.family_link_requests where asker_id = pg_temp.id(_asker) and asked_id = pg_temp.id(_asked);
$$;
create function pg_temp.act(_who text, _what text, _id uuid) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.family_link_%s(%L)', _what, _id));
$$;
create function pg_temp.reach(_asker text, _asked text) returns text language sql stable as $$
  select reach from public.family_link_requests where asker_id = pg_temp.id(_asker) and asked_id = pg_temp.id(_asked);
$$;
create function pg_temp.links() returns text language sql stable as $$
  select string_agg(pg_temp.name_of(parent_id) || '>' || pg_temp.name_of(child_id), ' '
      order by pg_temp.name_of(parent_id), pg_temp.name_of(child_id))
  from public.family_links where org_id = pg_temp.id('org_a');
$$;
-- A person's rows on My profile: kind, who, and what they are.
create function pg_temp.mine(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select string_agg(kind || '':'' || first_name || '':'' || person_is, '' '' order by kind, first_name) from public.my_family()');
$$;
-- The same rows as a church admin reads them in Edit member.
create function pg_temp.admin_rows(_who text, _of text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select string_agg(kind || '':'' || first_name || '':'' || person_is, '' '' order by kind, first_name) from public.admin_person_family(%L)', pg_temp.id(_of)));
$$;
create function pg_temp.owed() returns text language sql stable as $$
  select string_agg(kind || ':' || pg_temp.name_of(subject_id) || '>' || pg_temp.name_of(recipient_id), ' '
      order by kind, pg_temp.name_of(subject_id), pg_temp.name_of(recipient_id))
  from public.family_link_notices;
$$;
create function pg_temp.block(_who text, _person text) returns void language sql as $$
  insert into public.blocked_people (org_id, blocker_id, blocked_id) values (pg_temp.id('org_a'), pg_temp.id(_who), pg_temp.id(_person));
$$;
create function pg_temp.names(_who text, _from text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select string_agg(first_name, '' '') from %s', _from));
$$;
create function pg_temp.set_role_of(_who text, _role text) returns void language sql as $$
  update public.profiles set role = _role where id = pg_temp.id(_who);
$$;

-- ── Shape ───────────────────────────────────────────────────────────────────
select ok(not exists (
    select 1 from unnest(array['select', 'insert', 'update', 'delete']) p, unnest(array['anon', 'authenticated']) r
    where has_table_privilege(r, 'public.' || t, p)),
  'no client role reads or writes ' || t)
from unnest(array['family_links', 'family_link_requests', 'family_link_declines', 'family_link_notices']) t;
select ok(
  not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'),
  'not for clients: ' || p.proname)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
  'family_people_seen', 'family_link_refusal', 'family_link_lock', 'family_link_make', 'family_link_request', 'family_link_refuse',
  'family_link_request_to_answer', 'family_rows', 'family_name_matches', 'family_links_move',
  'family_link_notices_claim', 'family_link_notices_mark', 'family_link_notices_prune');
select ok(
  not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute'),
  'only a signed-in person may execute ' || p.proname)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
  'my_family_refusal', 'family_link_ask', 'family_link_ask_in_setup', 'family_link_accept', 'family_link_decline',
  'family_link_cancel', 'family_link_remove', 'my_family', 'visible_family_links', 'family_link_search',
  'family_link_suggestions', 'setup_households', 'admin_person_family', 'admin_family_link_add',
  'admin_family_link_search', 'admin_family_requests_waiting', 'admin_family_requests_count', 'family_links_export');
select ok(pg_get_function_result(p.oid) !~ 'reach|held|declined',
  'names no column that tells a declined or held request apart: ' || p.proname)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
  'my_family', 'family_link_search', 'family_link_suggestions', 'setup_households', 'admin_person_family', 'admin_family_requests_waiting');
select isnt(p.prosecdef, true, 'row security applies inside ' || p.proname)
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('setup_households', 'family_link_ask_in_setup');

-- ── Ask and accept ──────────────────────────────────────────────────────────
create temp table before as select id, family_id, relationship from public.profiles;
select is(pg_temp.ask('dan', 'eve', 'parent'), '', 'a person in no household asks another');
select is(pg_temp.mine('dan'), 'sent:Eve:parent', 'the asker sees the request they sent');
select is(pg_temp.mine('eve'), 'got:Dan:child', 'the person asked sees who asked and what they would be');
select is(pg_temp.owed(), 'asked:dan>eve', 'one notice is owed, to the person asked');
select is(pg_temp.links(), null, 'nothing is linked yet');
select is(pg_temp.ask('dan', 'eve', 'parent'), 'FL004', 'asking twice is refused');
select is(pg_temp.ask('dan', 'eve', 'child'), 'FL004', 'also the other way round');
select is(pg_temp.act('dan', 'accept', pg_temp.request('dan', 'eve')), 'false', 'the asker cannot accept their own request');
select is(pg_temp.act('lea', 'accept', pg_temp.request('dan', 'eve')), 'false', 'nor can a leader');
select is(pg_temp.act('adm', 'accept', pg_temp.request('dan', 'eve')), 'false', 'nor a church admin, for a person with an account');
select is(pg_temp.act('far', 'accept', pg_temp.request('dan', 'eve')), 'false', 'nor someone in another church');
select is(coalesce(pg_temp.admin_rows('adm', 'dan'), pg_temp.admin_rows('adm', 'eve')), null, 'who sees neither person''s requests in Edit member');
select pg_temp.act('adm', 'cancel', pg_temp.request('dan', 'eve'));
select isnt(pg_temp.request('dan', 'eve'), null, 'and cannot cancel one, for an asker with an account');
select is(pg_temp.act('eve', 'accept', pg_temp.request('dan', 'eve')), 'true', 'the person asked accepts');
select is(pg_temp.links(), 'eve>dan', 'the link says who the parent is');
select is(pg_temp.owed(), 'accepted:eve>dan', 'the asker is owed the accepted notice, and the first one went with the request');
select is(pg_temp.mine('dan') || ' / ' || pg_temp.mine('eve'), 'link:Eve:parent / link:Dan:child', 'each sees the link on My profile');
select is(pg_temp.read_as('eve', 'select gender from public.my_family()'), 'female', 'with the gender the label follows');
select is(pg_temp.ask('eve', 'dan', 'child'), 'FL002', 'someone in the family cannot be asked');
select is((select count(*) from before b join public.profiles p using (id)
    where (p.family_id, p.relationship) is distinct from (b.family_id, b.relationship)), 0::bigint,
  'a link changes no household and no relationship');
select throws_ok(format('insert into public.family_links (org_id, parent_id, child_id) values (%L, %L, %L)',
    pg_temp.id('org_a'), pg_temp.id('dan'), pg_temp.id('eve')), '23505', null, 'a person cannot be both the parent and the child of another');

-- ── Remove ──────────────────────────────────────────────────────────────────
create function pg_temp.link_id() returns uuid language sql stable as $$ select id from public.family_links limit 1 $$;
select lives_ok($$ select pg_temp.act(w, 'remove', pg_temp.link_id()) from unnest(array['sam', 'lea', 'far']) w $$, 'someone else tries to remove it');
select is(pg_temp.links(), 'eve>dan', 'and nothing goes');
select is(pg_temp.act('dan', 'remove', pg_temp.link_id()), null, 'one of the two removes it');
select is(pg_temp.links(), null, 'the link is gone');
select is(pg_temp.owed(), null, 'and nobody is told');
select is(pg_temp.ask('eve', 'dan', 'child'), '', 'either can ask again');
select is(pg_temp.reach('eve', 'dan'), 'shown', 'and reaches the other');

-- ── Who can be asked ────────────────────────────────────────────────────────
select pg_temp.fresh();
select is(pg_temp.ask(who, person, 'parent'), want, what) from (values
  ('dan', 'dan', 'FL001', 'nobody asks themself'),
  ('dan', 'out', 'FL001', 'nor someone they cannot see'),
  ('dan', 'far', 'FL001', 'nor someone in another church'),
  ('dan', 'pen', 'FL001', 'nor a pending person'),
  ('pen', 'dan', 'FL001', 'a pending person cannot ask'),
  ('kin', 'hid', 'FL003', 'nobody asks someone in their household'),
  ('dan', 'hid', '', 'a hidden person seen by name can be asked'),
  ('hid', 'eve', '', 'and a hidden person can ask'),
  ('gus', 'dan', '', 'a person in a household asks one in none')
) c(who, person, want, what);
select is(pg_temp.read_as('dan', format('select public.family_link_ask(%L, null)', pg_temp.id('eve'))), '22023', 'the direction is required');
select is(pg_temp.read_as('eve', 'select first_name || person_is || person_hidden from public.my_family()'), 'Hidchildtrue',
  'the person asked learns the name and direction of a hidden asker');

select pg_temp.fresh();
select pg_temp.link('eve', 'dan'), pg_temp.link('out', 'dan');
update public.profiles set avatar_url = 'https://db.example.test/storage/v1/object/public/avatars/' || org_id || '/profiles/' || id || '/photo.jpg', gender = 'male' where id in (pg_temp.id('eve'), pg_temp.id('out'));
select is(pg_temp.read_as('dan', 'select string_agg(concat_ws('':'', first_name, right(avatar_url, 9), gender), '' '' order by first_name) from public.my_family()'), 'Eve:photo.jpg:male Out',
  'a link with someone the person can no longer see keeps the name, without a photo or a gender');
update public.profiles set avatar_url = null, gender = null where id in (pg_temp.id('eve'), pg_temp.id('out'));

-- ── Decline ─────────────────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
create temp table asker_sees (step text, rows text, search text, suggested text, refusal text, export text);
create function pg_temp.note(_step text) returns void language sql as $$
  insert into asker_sees values (_step,
    pg_temp.read_as('dan', 'select string_agg(to_jsonb(f)::text, '''' order by f.person_id) from (select kind, person_id, person_is, first_name, has_login, person_hidden, viewer_hidden, avatar_url, gender from public.my_family()) f'),
    pg_temp.read_as('dan', 'select string_agg(first_name || coalesce(refusal, ''-''), '' '' order by first_name) from public.family_link_search(''sample'')'),
    pg_temp.names('dan', 'public.family_link_suggestions()'),
    pg_temp.read_as('dan', format('select public.my_family_refusal(%L)', pg_temp.id('eve'))),
    pg_temp.read_as('dan', 'select string_agg(kind || person_is || first_name || status, '' '') from public.family_links_export()'));
$$;
select pg_temp.note('waiting');
select is(pg_temp.act('eve', 'decline', pg_temp.request('dan', 'eve')), 'true', 'the person asked declines');
select is(pg_temp.mine('eve'), null, 'the request leaves their list');
select is(pg_temp.mine('dan'), 'sent:Eve:parent', 'the asker still sees it as waiting');
select pg_temp.note('declined');
select is(pg_temp.act('eve', 'accept', pg_temp.request('dan', 'eve')), 'false', 'a declined request cannot be accepted');
select is(pg_temp.act('eve', 'decline', pg_temp.request('dan', 'eve')), 'false', 'and declining again does nothing');
select is(pg_temp.read_as('dan', 'select string_agg(status, '' '') from public.family_links_export()'), 'waiting', 'the asker''s download says waiting');
select is(pg_temp.read_as('eve', 'select string_agg(kind || '' '' || status || '' '' || person_is, '' '') from public.family_links_export()'), 'got declined child', 'the other person''s says declined');

select is(pg_temp.act('eve', 'cancel', pg_temp.request('dan', 'eve')), '', 'the person asked cannot cancel it');
select isnt(pg_temp.request('dan', 'eve'), null, 'and it stays');
select is(pg_temp.act('dan', 'cancel', pg_temp.request('dan', 'eve')), '', 'the asker cancels');
select is(pg_temp.request('dan', 'eve'), null, 'the request is gone');
select is(position('Eve' in pg_temp.names('dan', 'public.family_link_suggestions()')) > 0, true, 'the person who declined is suggested as anyone else');
select is(pg_temp.ask('dan', 'eve', 'parent'), '', 'asking again answers as any ask does');
select is(pg_temp.reach('dan', 'eve'), 'held', 'the second request reaches nobody');
select is(pg_temp.mine('eve'), null, 'the person who declined sees nothing');
select is(pg_temp.owed(), null, 'and is owed no notice');
select is(pg_temp.read_as('eve', 'select count(*) from public.family_links_export()'), '0', 'nor does their download hold it');
select pg_temp.note('held after a decline');

select is(pg_temp.ask('eve', 'dan', 'child'), '', 'the person who declined asks back in the same direction');
select is(pg_temp.links(), 'eve>dan', 'which makes the link at once');
select is(pg_temp.owed(), 'accepted:eve>dan', 'the first asker gets the accepted notice');
select is((select count(*) from public.family_link_declines), 0::bigint, 'and the decline is forgotten');
select is((select count(*) from public.family_link_requests), 0::bigint, 'with both requests');

-- ── Blocks ──────────────────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.block('eve', 'dan');
select is(position('Eve' in pg_temp.names('dan', 'public.family_link_suggestions()')) > 0, true, 'someone who blocked the person is suggested');
select is(pg_temp.ask('dan', 'eve', 'parent'), '', 'asking someone who blocked you answers as any ask does');
select is(pg_temp.reach('dan', 'eve') || coalesce(pg_temp.mine('eve'), ' unseen') || coalesce(pg_temp.owed(), ' untold'), 'held unseen untold',
  'the request is held, unseen, with no notice');
select pg_temp.note('held by a block');
select is((select count(distinct (rows, search, suggested, refusal, export)) from asker_sees), 1::bigint,
  'every answer to the asker is the same for a waiting, declined and held request');
select is((select count(*) from asker_sees where rows is null or search is null or suggested is null or refusal is null or export is null), 0::bigint, 'and none of them is empty');
delete from public.blocked_people where blocker_id = pg_temp.id('eve');
select is(pg_temp.mine('eve'), null, 'an unblock does not bring the request back');
select pg_temp.act('dan', 'cancel', pg_temp.request('dan', 'eve'));
select pg_temp.ask('dan', 'eve', 'parent');
select is(pg_temp.mine('eve'), 'got:Dan:child', 'a new request after the unblock is shown');
select pg_temp.block('eve', 'dan');
select is(pg_temp.mine('eve'), 'got:Dan:child', 'a block made later leaves a request that was shown');
select pg_temp.block('dan', 'eve');
select is(pg_temp.act('eve', 'accept', pg_temp.request('dan', 'eve')), 'true', 'which can be accepted, also when the asker blocked too');
select is(pg_temp.links(), 'eve>dan', 'a link stays after a block');
select pg_temp.fresh();
select pg_temp.block('dan', 'eve');
select is(pg_temp.ask('dan', 'eve', 'parent'), 'FL005', 'nobody asks someone they blocked');
select is(pg_temp.read_as('dan', 'select refusal from public.family_link_search(''eve'')'), 'blocked', 'and the search says why');

-- ── Each asks the other ─────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
select is(pg_temp.ask('eve', 'dan', 'parent'), '', 'the second request names the other direction');
select is(pg_temp.mine('dan') || ' / ' || pg_temp.mine('eve'), 'got:Eve:child / sent:Dan:parent', 'it replaces the first and waits');
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
select pg_temp.block('dan', 'eve');
select pg_temp.ask('eve', 'dan', 'parent');
select is(pg_temp.reach('dan', 'eve') || ' ' || pg_temp.reach('eve', 'dan'), 'held held',
  'one that cannot reach the first asker leaves the first request in place');
select is(pg_temp.mine('dan') || ' / ' || pg_temp.mine('eve'), 'sent:Eve:parent / sent:Dan:parent', 'so each sees only their own as waiting');

-- ── Pending ─────────────────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent'), pg_temp.link('sam', 'dan');
select pg_temp.set_role_of('dan', 'pending');
select is(pg_temp.mine('dan'), null, 'a pending person has no family rows');
select is(pg_temp.mine('eve'), null, 'the request of an asker who is pending is not shown');
select is(pg_temp.mine('sam'), null, 'nor is a link with them');
select is(pg_temp.act('eve', 'accept', pg_temp.request('dan', 'eve')), 'false', 'nor can it be accepted');
select pg_temp.act('dan', 'cancel', pg_temp.request('dan', 'eve')), pg_temp.act('dan', 'remove', pg_temp.link_id());
select isnt(pg_temp.request('dan', 'eve'), null, 'a pending person cancels nothing');
select is(pg_temp.links(), 'sam>dan', 'and removes nothing');
create function pg_temp.claim(_limit integer default 50) returns jsonb language sql as $$
  select public.family_link_notices_claim(pg_temp.id('org_a'), _limit);
$$;
select is(pg_temp.claim(), '[]'::jsonb, 'their notice is dropped');
select pg_temp.set_role_of('dan', 'member');
select is(pg_temp.mine('eve'), 'got:Dan:child', 'the request shows again after the approval');
select is(pg_temp.mine('sam'), 'link:Dan:child', 'and so does the link');
select is(pg_temp.owed(), null, 'with no second notice');
select pg_temp.set_role_of('eve', 'pending');
select is(pg_temp.mine('dan'), 'link:Sam:parent sent:Eve:parent', 'a request to someone now pending stays, so it can be cancelled');
select pg_temp.set_role_of('eve', 'member');
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
select pg_temp.set_role_of('eve', 'pending');
select is(pg_temp.claim(), '[]'::jsonb, 'a notice to someone now pending is dropped');
select pg_temp.set_role_of('eve', 'member');
create function pg_temp.download(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select string_agg(kind || '':'' || first_name || '':'' || status, '' '' order by kind, first_name, status) from public.family_links_export()');
$$;
select pg_temp.fresh();
select pg_temp.link('sam', 'dan'), pg_temp.ask('lea', 'dan', 'parent'), pg_temp.ask('eve', 'dan', 'parent');
select pg_temp.act('dan', 'decline', pg_temp.request('eve', 'dan'));
select is(pg_temp.download('dan'), 'got:Eve:declined got:Lea:waiting link:Sam:accepted', 'the download holds links and requests');
select pg_temp.set_role_of(w, 'pending') from unnest(array['eve', 'lea', 'sam']) w;
select is(pg_temp.download('dan'), null, 'and leaves out those of someone now pending');
select pg_temp.set_role_of(w, 'member') from unnest(array['eve', 'lea', 'sam']) w;

-- ── Search and suggestions ──────────────────────────────────────────────────
select pg_temp.fresh();
select is(pg_temp.names('dan', 'public.family_link_suggestions()'), 'Eve Gus Hid Lea Nob',
  'five people with the same last name at most, by first name, with and without a household');
update public.profiles set last_name = ' SAMPLE' where id = pg_temp.id('eve');
update public.profiles set last_name = 'Other' where id = pg_temp.id('gus');
update public.profiles set preferred_name = 'Aaa' where id = pg_temp.id('nob');
select is(pg_temp.names('dan', 'public.family_link_suggestions()'), 'Nob Eve Hid Lea Noc',
  'the case of a last name does not matter, another last name does, and the name shown sets the order');
select pg_temp.link('eve', 'dan');
select pg_temp.ask('dan', 'lea', 'child');
select is(pg_temp.names('dan', 'public.family_link_suggestions()'), 'Nob Hid Noc Sam', 'without family and the people already asked');
select is(pg_temp.names('kin', 'public.family_link_suggestions()'), null, 'nobody from the household');
select is(pg_temp.names('pen', 'public.family_link_suggestions()'), null, 'and none for a pending person');
select is(pg_temp.read_as('dan', 'select string_agg(first_name || '':'' || coalesce(refusal, ''-''), '' '' order by first_name) from public.family_link_search(''sample'')'),
  'Eve:family Hid:- Lea:asked Nob:- Noc:- Sam:-', 'the search says why someone cannot be asked');
select is(pg_temp.read_as('kin', 'select first_name || refusal from public.family_link_search(''hid sam'')'), 'Hidhousehold', 'a first and last name typed together match');
update public.profiles set preferred_name = 'Hank', last_name = 'Mockingham', suffix = 'Jr.' where id = pg_temp.id('gus');
select is(pg_temp.names('dan', format('public.family_link_search(%L)', q)), 'Gus', 'the whole name matches with its suffix: ' || q)
from unnest(array['hank mockingham jr.', 'Gus Mockingham Jr']) q;
select is(pg_temp.names('adm', format('public.admin_family_link_search(%L, ''Hank Mockingham Jr.'')', pg_temp.id('nob'))), 'Gus', 'in Edit member too');
update public.profiles set suffix = null where id = pg_temp.id('gus');
select is(pg_temp.names('dan', 'public.family_link_search(''e'')'), null, 'one letter searches nothing');
select is(pg_temp.names('dan', 'public.family_link_search(''%%'')'), null, 'and a wildcard is only a character');
select is(pg_temp.names('dan', 'public.family_link_search(''out'')'), null, 'nobody the person cannot see');
update public.profiles set last_name = 'Sample', preferred_name = null where org_id = pg_temp.id('org_a');

-- ── A member without an account ─────────────────────────────────────────────
select pg_temp.fresh();
create function pg_temp.count_as(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select public.admin_family_requests_count()');
$$;
create function pg_temp.admin_add(_who text, _for text, _person text, _is text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.admin_family_link_add(%L, %L, %L)', pg_temp.id(_for), pg_temp.id(_person), _is));
$$;
select is(pg_temp.ask('dan', 'nob', 'parent'), '', 'a member asks a member without an account');
select is(pg_temp.owed(), null, 'nobody is told');
select is(pg_temp.read_as('dan', 'select has_login from public.my_family()'), 'false', 'the asker''s row says they have no account');
select pg_temp.ask('sam', 'eve', 'parent');
select is(pg_temp.count_as('adm'), '1', 'the count holds that request, and not one to a person with an account');
select is(pg_temp.read_as('adm', 'select asker_first_name || '' '' || asker_last_name || '' '' || asked_first_name || '' '' || asked_last_name || '' '' || asked_is from public.admin_family_requests_waiting()'),
  'Dan Sample Nob Sample parent', 'the row names both people in full');
select is(pg_temp.count_as(w), '0', w || ' reads none of them') from unnest(array['lea', 'dan', 'far', 'pen']) w;
select is(pg_temp.admin_rows('lea', 'nob'), null, 'a leader reads nobody''s family rows');
select is(pg_temp.admin_rows('adm', 'nob'), 'got:Dan:child', 'Edit member shows the request');
select pg_temp.set_role_of('dan', 'pending');
select is(pg_temp.count_as('adm') || coalesce(pg_temp.admin_rows('adm', 'nob'), ' unlisted'), '0 unlisted', 'a pending asker''s request is not counted, nor listed in Edit member');
select pg_temp.set_role_of('dan', 'member');
select pg_temp.set_role_of('nob', 'pending');
select is(pg_temp.admin_rows('adm', 'nob'), null, 'nor does Edit member list a request to someone pending');
select pg_temp.set_role_of('nob', 'member');
select is(pg_temp.act('lea', 'accept', pg_temp.request('dan', 'nob')), 'false', 'a leader cannot answer');
select is(pg_temp.act('far', w, pg_temp.request('dan', 'nob')) || ' ' || pg_temp.reach('dan', 'nob'), 'false shown', 'nor can another church''s admin ' || w)
from unnest(array['accept', 'decline']) w;
select is(pg_temp.act('adm', 'accept', pg_temp.request('dan', 'nob')), 'true', 'a church admin accepts for them');
select is(pg_temp.links() || ' ' || pg_temp.count_as('adm') || ' ' || coalesce((select kind || pg_temp.name_of(recipient_id) from public.family_link_notices where kind = 'accepted'), ''),
  'nob>dan 0 accepteddan', 'the link shows, the count drops and the asker is told');
select is(pg_temp.act('adm', 'accept', gen_random_uuid()), 'false', 'a request someone else settled says so');
select is(pg_temp.act('adm', 'remove', pg_temp.link_id()), null, 'a church admin removes any link');
select is(pg_temp.links(), null, 'and it is gone');

select pg_temp.fresh();
select pg_temp.ask('dan', 'nob', 'parent');
select is(pg_temp.act('adm', 'decline', pg_temp.request('dan', 'nob')), 'true', 'a church admin declines for them');
select is(pg_temp.mine('dan') || ' ' || pg_temp.count_as('adm') || coalesce(pg_temp.admin_rows('adm', 'nob'), ' gone'), 'sent:Nob:parent 0 gone', 'the asker reads waiting, the count drops and Edit member drops it');
select pg_temp.act('dan', 'cancel', pg_temp.request('dan', 'nob'));
select pg_temp.ask('dan', 'nob', 'parent');
select is(pg_temp.count_as('adm'), '0', 'and asking again reaches nobody');

select pg_temp.fresh();
select is(pg_temp.admin_add('lea', 'nob', 'dan', 'child'), '42501', 'a leader adds no family for someone');
select is(pg_temp.admin_add('adm', 'eve', 'dan', 'child'), 'FL001', 'nor a church admin for a member with an account');
select is(pg_temp.admin_add('adm', 'nob', 'far', 'child'), 'FL001', 'nor with someone in another church');
select is(pg_temp.admin_add('adm', 'nob', 'pen', 'child'), 'FL001', 'nor with someone pending');
select is(pg_temp.admin_add('adm', 'nob', 'dan', 'child'), '', 'a church admin adds one for a member without an account');
select is(pg_temp.mine('dan') || ' ' || pg_temp.owed() || ' ' || coalesce(pg_temp.links(), 'unlinked') || ' ' || pg_temp.count_as('adm'),
  'got:Nob:parent asked:nob>dan unlinked 0', 'the other person gets the notice and must accept');
select pg_temp.act('far', 'cancel', pg_temp.request('nob', 'dan'));
select is(pg_temp.reach('nob', 'dan'), 'shown', 'another church''s admin cannot cancel it');
select pg_temp.act('dan', 'decline', pg_temp.request('nob', 'dan'));
select is(pg_temp.admin_rows('adm', 'nob'), 'sent:Dan:child', 'after they decline, Edit member still reads waiting');
select is(pg_temp.act('adm', 'cancel', pg_temp.request('nob', 'dan')), '', 'a church admin cancels it');
select is(pg_temp.admin_rows('adm', 'nob'), null, 'and it is gone');
select is(pg_temp.admin_add('adm', 'nob', 'noc', 'parent'), '', 'neither person has an account');
select is(pg_temp.links() || ' ' || pg_temp.count_as('adm') || coalesce(pg_temp.owed(), ' untold'), 'noc>nob 0 untold', 'so the link shows at once');
select is(pg_temp.names('adm', format('public.admin_family_link_search(%L, ''sample'')', pg_temp.id('nob'))), 'Adm Dan Eve Gus Hid Kin Lea Out Sam', 'the search leaves out family and pending people');
select is(pg_temp.names('lea', format('public.admin_family_link_search(%L, ''sample'')', pg_temp.id('nob'))), null, 'and answers only a church admin');
select is(pg_temp.names('adm', format('public.admin_family_link_search(%L, ''sample'')', pg_temp.id('eve'))), null, 'for a member without an account');
select pg_temp.link('eve', 'pen');
select is(pg_temp.admin_rows('adm', 'pen'), 'link:Eve:parent', 'a church admin sees a pending member''s links');

-- A member who gets an account answers for themself.
select pg_temp.fresh();
select pg_temp.ask('dan', 'nob', 'parent');
savepoint gets_account;
update public.profiles set has_login = true where id = pg_temp.id('nob');
select is(pg_temp.count_as('adm') || ' ' || pg_temp.mine('nob'), '0 got:Dan:child', 'their request leaves the count and shows on My profile');
select is(pg_temp.act('nob', 'accept', pg_temp.request('dan', 'nob')), 'true', 'where they accept it');
rollback to savepoint gets_account;

-- ── Setup ───────────────────────────────────────────────────────────────────
select pg_temp.fresh();
create function pg_temp.found(_who text, _last text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select string_agg(family_name || '':'' || first_name, '' '') from public.setup_households(%L)', _last));
$$;
update public.profiles set last_name = 'Finch' where id = pg_temp.id('gus');
select is(pg_temp.found('dan', 'fINCH '), 'Second home:Gus', 'a household is found by the last name of a person in it, in any case');
select is(pg_temp.found('dan', 'Second home'), null, 'and not by the rest of its name');
update public.family_units set family_name = 'Rowe Family' where id = pg_temp.id('home_2');
select is(pg_temp.found('dan', 'rowe'), 'Rowe Family:Gus', 'or by its own name, as before');
update public.profiles set last_name = 'Rowe' where id in (pg_temp.id('hid'), pg_temp.id('kin'));
select is(pg_temp.found('dan', 'rowe'), 'Rowe Family:Gus', 'never by someone hidden or in no shared group');
update public.profiles set family_id = pg_temp.id('home_2') where id = pg_temp.id('pen');
select is(pg_temp.found('adm', 'rowe'), 'Rowe Family:Gus Home:Hid Home:Kin', 'who sees more finds more, the household name first, and nobody a pending person');
update public.profiles set family_id = null where id = pg_temp.id('pen');
select is(pg_temp.found('pen', 'rowe'), null, 'a pending person finds nothing');
select is(pg_temp.found('dan', ' '), null, 'nor does a blank name');
do $$
declare h uuid; p uuid; n int;
begin
  for n in 1 .. 6 loop
    insert into public.family_units (org_id, family_name) values (pg_temp.id('org_a'), 'Many ' || n) returning id into h;
    insert into public.access_requests (org_id, name, email, status) values (pg_temp.id('org_a'), 'm', 'm' || n || '@kin.example.test', 'approved');
    p := gen_random_uuid();
    insert into auth.users (id, email) values (p, 'm' || n || '@kin.example.test');
    update public.profiles set first_name = 'M' || n, last_name = 'Many', family_id = h where id = p;
    insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('one'), p) on conflict do nothing;
    insert into ids values ('m' || n, p);
  end loop;
end $$;
select is(pg_temp.found('dan', 'many'), 'Many 1:M1 Many 2:M2 Many 3:M3 Many 4:M4 Many 5:M5', 'five households at most');

create function pg_temp.setup_ask(_who text, _person text, _is text, _last text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.family_link_ask_in_setup(%L, %L, %L)', pg_temp.id(_person), _is, _last));
$$;
create function pg_temp.flags(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select can_link || '' '' || in_family from public.setup_households(''rowe'') where first_name = ''Gus''');
$$;
select is(pg_temp.flags('dan'), 'true false', 'a person the list names can be chosen');
select is(pg_temp.setup_ask('dan', 'eve', 'parent', 'rowe'), 'FL001', 'setup refuses someone the list does not name');
select is(pg_temp.request('dan', 'eve'), null, 'and stores nothing');
select is(pg_temp.setup_ask('dan', 'm6', 'parent', 'many'), '', 'but not someone in a sixth household, who may have been on the list before');
select pg_temp.fresh();
select is(pg_temp.setup_ask('dan', 'gus', 'parent', 'rowe'), '', 'and asks someone it names');
select is(pg_temp.flags('dan'), 'true false', 'who stays on the list while the request waits');
select is(pg_temp.setup_ask('dan', 'gus', 'parent', 'rowe'), '', 'a retry counts as saved');
select is(pg_temp.owed(), 'asked:dan>gus', 'and owes no second notice');
select is(pg_temp.setup_ask('dan', 'gus', 'child', 'rowe'), '', 'the other direction replaces the request');
select is(pg_temp.mine('gus'), 'got:Dan:parent', 'and the person asked sees the new one');
select is(pg_temp.act('gus', 'decline', pg_temp.request('dan', 'gus')), 'true', 'they decline');
select is(pg_temp.flags('dan'), 'true false', 'which the list does not show');
select is(pg_temp.setup_ask('dan', 'gus', 'child', 'rowe'), '', 'nor does another try');
select pg_temp.fresh();
select pg_temp.block('gus', 'dan');
select is(pg_temp.flags('dan'), 'true false', 'nor does it show a block');
select pg_temp.fresh();
select pg_temp.ask('gus', 'dan', 'child');
select is(pg_temp.setup_ask('dan', 'gus', 'parent', 'rowe'), '', 'a choice that agrees with a request to the person');
select is(pg_temp.links(), 'gus>dan', 'makes the link');
select is(pg_temp.flags('dan'), 'false true', 'and then the person is left out');
select is(pg_temp.setup_ask('dan', 'gus', 'parent', 'rowe'), '', 'a retry of that one counts as saved too');
select is(pg_temp.setup_ask('dan', 'nob', 'parent', 'sample'), 'FL001', 'someone in no household is never named by the list');
update public.profiles set family_id = pg_temp.id('home_2') where id = pg_temp.id('nob');
select is(pg_temp.count_as('adm'), '0', 'nothing waits on the Requests page before setup sends');
select is(pg_temp.setup_ask('dan', 'nob', 'parent', 'rowe'), '', 'a setup request to a member without an account');
select is(pg_temp.count_as('adm'), '1', 'waits on the Requests page at once');
update public.profiles set family_id = null where id = pg_temp.id('nob');

-- ── The notices ─────────────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
select is(pg_temp.claim() #>> '{0,kind}', 'asked', 'a firing claims the notice');
select is(pg_temp.claim(), '[]'::jsonb, 'and no other firing takes it meanwhile');
update public.family_link_notices set claimed_at = null;
select is(public.family_link_notices_claim(pg_temp.id('org_a'), 50, array(select id from public.family_link_notices)), '[]'::jsonb, 'nor does the same one take a notice it tried already');
select is((select c ->> 'recipient_is' || (c ->> 'push_on') || (c ->> 'email_on') || (c ->> 'can_push') || (c ->> 'person_first_name') || (c ->> 'email')
  from jsonb_array_elements(pg_temp.claim()) c), 'parenttruetruetrueDaneve@kin.example.test', 'with both choices on and what the email says');
insert into public.notification_choices (org_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('eve')) on conflict do nothing;
update public.notification_choices set push_family_requests = false, email_family_requests = false where profile_id = pg_temp.id('eve');
update public.family_link_notices set claimed_at = null;
select is((select c ->> 'push_on' || (c ->> 'email_on') from jsonb_array_elements(pg_temp.claim()) c), 'falsefalse', 'each choice is read when the notice goes');
select is(pg_temp.mine('eve'), 'got:Dan:child', 'with both off the request still shows');
select public.family_link_notices_mark(pg_temp.id('org_b'), array(select id from public.family_link_notices), 'pushed');
select is((select state from public.family_link_notices), 'due', 'a mark for another church changes nothing');
select public.family_link_notices_mark(pg_temp.id('org_a'), array(select id from public.family_link_notices), 'no_push');
select is(pg_temp.claim() #>> '{0,can_push}', 'false', 'a push that may have gone is not sent again');
select public.family_link_notices_mark(pg_temp.id('org_a'), array(select id from public.family_link_notices), 'waiting', now() + interval '1 hour');
select is(pg_temp.claim(), '[]'::jsonb, 'an email waits for the daily limit');
select public.family_link_notices_mark(pg_temp.id('org_a'), array(select id from public.family_link_notices), 'due');
select pg_temp.act('eve', 'decline', pg_temp.request('dan', 'eve'));
select is(pg_temp.claim(), '[]'::jsonb, 'a notice about a declined request is dropped');
select is((select count(*) from public.family_link_notices), 0::bigint, 'for good');
select pg_temp.fresh();
select pg_temp.ask('dan', 'eve', 'parent');
select pg_temp.act('dan', 'cancel', pg_temp.request('dan', 'eve'));
select is(pg_temp.owed(), null, 'a cancelled request takes its notice along');
select pg_temp.ask('dan', 'eve', 'parent');
select pg_temp.act('eve', 'accept', pg_temp.request('dan', 'eve'));
update public.family_link_notices set created_at = now() - interval '25 hours', state = 'waiting', email_after = now();
select is(jsonb_array_length(pg_temp.claim()), 1, 'an email that waited for the daily limit goes after more than a day');
savepoint a_day_old;
update public.family_link_notices set state = 'due', claimed_at = null;
select is(pg_temp.claim(), '[]'::jsonb, 'and any other notice is dropped after a day');
rollback to savepoint a_day_old;
update public.family_link_notices set created_at = now(), state = 'due', claimed_at = null;
select is(pg_temp.claim() #>> '{0,email_on}', 'false', 'an accepted notice never has an email');
update public.family_link_notices set created_at = now() - interval '36 days', state = 'pushed';
select is(public.family_link_notices_prune(pg_temp.id('org_b')), 0, 'a prune for another church takes nothing');
select is(public.family_link_notices_prune(pg_temp.id('org_a')), 1, 'an old notice is pruned');

-- ── Joining a member without an account to an account ───────────────────────
create function pg_temp.asks(_asker text, _asked text, _is text, _reach text) returns void language sql as $$
  insert into public.family_link_requests (org_id, asker_id, asked_id, asked_is, reach)
  values (pg_temp.id('org_a'), pg_temp.id(_asker), pg_temp.id(_asked), _is, _reach);
$$;
create function pg_temp.state() returns text language sql stable as $$
  select concat_ws(' | ', pg_temp.links(),
    (select string_agg(pg_temp.name_of(asker_id) || '?' || pg_temp.name_of(asked_id) || ':' || asked_is || ':' || reach, ' ' order by pg_temp.name_of(asker_id), pg_temp.name_of(asked_id)) from public.family_link_requests),
    (select string_agg(pg_temp.name_of(asker_id) || '!' || pg_temp.name_of(decliner_id), ' ' order by pg_temp.name_of(asker_id)) from public.family_link_declines));
$$;
create function pg_temp.join_account() returns text language sql as $$
  insert into public.member_account_requests (org_id, group_id, kind, member_id, account_id, created_by, token_hash, expires_at, armed_at)
  values (pg_temp.id('org_a'), pg_temp.id('one'), 'link', pg_temp.id('nob'), pg_temp.id('dan'), pg_temp.id('adm'), repeat('a', 64), now() + interval '1 day', now());
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('dan'), 'role', 'authenticated')::text, true);
  select 1 from public.member_without_account_link_confirm(repeat('a', 64));
  select set_config('request.jwt.claims', '', true);
$$;
select pg_temp.fresh();
savepoint joining;
-- eve is the member's parent; sam asked the member; the member asked gus; lea
-- declined the member; something between the two people themselves.
select pg_temp.link('eve', 'nob'), pg_temp.asks('sam', 'nob', 'parent', 'shown'), pg_temp.asks('nob', 'gus', 'child', 'shown'),
  pg_temp.asks('nob', 'lea', 'child', 'declined'), pg_temp.asks('dan', 'nob', 'child', 'shown');
insert into public.family_link_declines (org_id, asker_id, decliner_id) values (pg_temp.id('org_a'), pg_temp.id('nob'), pg_temp.id('lea'));
insert into public.family_link_notices (org_id, kind, recipient_id, subject_id, request_id)
  values (pg_temp.id('org_a'), 'asked', pg_temp.id('gus'), pg_temp.id('nob'), pg_temp.request('nob', 'gus'));
select lives_ok('select pg_temp.join_account()', 'a member without an account is joined to an account');
select is(pg_temp.state(), 'eve>dan | dan?gus:child:shown dan?lea:child:declined sam?dan:parent:shown | dan!lea',
  'the account takes the links, requests and declines, and nothing between the two is left');
select is(pg_temp.owed(), 'asked:dan>gus', 'and the notice that still has to go');
rollback to savepoint joining;
-- The account's own rows with the same person stay, and a link settles a request.
select pg_temp.link('dan', 'eve'), pg_temp.link('eve', 'nob'), pg_temp.asks('dan', 'sam', 'parent', 'shown'), pg_temp.asks('sam', 'nob', 'child', 'shown'),
  pg_temp.link('lea', 'nob'), pg_temp.asks('lea', 'dan', 'child', 'declined'), pg_temp.asks('gus', 'nob', 'child', 'shown');
insert into public.family_link_declines (org_id, asker_id, decliner_id) values (pg_temp.id('org_a'), pg_temp.id('lea'), pg_temp.id('dan'));
select pg_temp.block('dan', 'gus');
select lives_ok('select pg_temp.join_account()', 'both have rows with the same people');
select is(pg_temp.state(), 'dan>eve lea>dan | dan?sam:parent:shown gus?dan:child:held',
  'the account''s row stays, a moved link settles what it had asked or declined, and a block of its own holds a moved request');

-- No rollback to a savepoint here: finish() would lose the count of the tests above.
select * from finish();
rollback;
