-- Who sees which family link on entries, asked of the server: a link shows only
-- to someone who already sees both people in the directory, a hidden person's
-- links only to that person, their household and church admins, and a request on
-- no entry at all.
--
-- Group one of org A: lea (leader), dan (female), eve, sam, gus, hid (hidden),
-- pen (pending), nob and noc (no account). Group two: out and sam. kin shares
-- hid's household and is in no group. adm is a church admin in no group. far is
-- in org B.
--
-- Run it through the container of the branch's own database (never
-- `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/family_links_visibility_suite.sql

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
-- The links a person sees, as parent>child:gender.
create function pg_temp.seen(_who text) returns text language sql as $$
  select pg_temp.read_as(_who, 'select string_agg(parent_first_name || ''>'' || child_first_name || coalesce('':'' || child_gender, ''''), '' '' order by parent_first_name, child_first_name) from public.visible_family_links()');
$$;
create function pg_temp.seen_by(_what text, _want jsonb) returns setof text language sql as $$
  select is(pg_temp.seen(w.key), w.value, _what || ': ' || w.key) from jsonb_each_text(_want) w order by w.key;
$$;

-- ── Both people are seen ────────────────────────────────────────────────────
select pg_temp.link('eve', 'dan');
select * from pg_temp.seen_by('two people of group one', '{
  "eve": "Eve>Dan:female", "dan": "Eve>Dan:female", "sam": "Eve>Dan:female", "lea": "Eve>Dan:female", "hid": "Eve>Dan:female",
  "adm": "Eve>Dan:female", "out": null, "kin": null, "pen": null, "far": null}');
select pg_temp.fresh();
select pg_temp.link('sam', 'dan');
select * from pg_temp.seen_by('out sees the parent and not the child', '{"out": null, "eve": "Sam>Dan:female"}');
select pg_temp.fresh();
select pg_temp.link('dan', 'sam');
select * from pg_temp.seen_by('out sees the child and not the parent', '{"out": null, "eve": "Dan>Sam"}');
update public.organizations set directory_visibility = 'org' where id = pg_temp.id('org_a');
select * from pg_temp.seen_by('a church that shows everyone', '{"out": "Dan>Sam", "kin": "Dan>Sam", "pen": null, "far": null}');
update public.organizations set directory_visibility = 'shared_groups' where id = pg_temp.id('org_a');
delete from public.group_members where profile_id = pg_temp.id('sam') and group_id = pg_temp.id('one');
select * from pg_temp.seen_by('sam left the group', '{"eve": null, "adm": "Dan>Sam"}');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('one'), pg_temp.id('sam'));
select is(pg_temp.seen('eve'), 'Dan>Sam', 'and came back, with nothing stored changed');

select is(pg_temp.read_as(w, format('select count(*) from public.%I', t)), '42501', format('%s reads no row of %s directly', w, t))
from unnest(array['dan', 'adm']) w, unnest(array['family_links', 'family_link_requests', 'family_link_declines']) t;

-- ── Labels follow the gender ────────────────────────────────────────────────
update public.profiles set gender = 'male' where id = pg_temp.id('sam');
select is(pg_temp.seen('eve'), 'Dan>Sam:male', 'a gender that is set shows at once');
update public.profiles set gender = null where id = pg_temp.id('sam');
select is(pg_temp.seen('eve'), 'Dan>Sam', 'and one that is cleared goes at once');

-- ── Hidden people ───────────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.link('hid', 'dan');
update public.group_members set profile_id = profile_id;
select * from pg_temp.seen_by('the parent is hidden', '{"eve": null, "lea": null, "dan": null, "hid": "Hid>Dan:female", "adm": "Hid>Dan:female", "kin": null}');
update public.organizations set directory_visibility = 'org' where id = pg_temp.id('org_a');
select * from pg_temp.seen_by('a hidden parent in a church that shows everyone', '{"eve": null, "out": null, "dan": null, "hid": "Hid>Dan:female", "adm": "Hid>Dan:female"}');
update public.organizations set directory_visibility = 'shared_groups' where id = pg_temp.id('org_a');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('one'), pg_temp.id('kin'));
select * from pg_temp.seen_by('their household, once it sees the other person', '{"kin": "Hid>Dan:female"}');
update public.profiles set gender = 'male' where id = pg_temp.id('hid');
select pg_temp.fresh();
select pg_temp.link('dan', 'hid');
select * from pg_temp.seen_by('the child is hidden', '{"eve": null, "dan": null, "hid": "Dan>Hid:male", "kin": "Dan>Hid:male"}');
select is(pg_temp.read_as('dan', 'select kind || person_is || coalesce(gender, '' no gender'') || person_hidden || viewer_hidden from public.my_family()'),
  'linkchild no gendertruefalse', 'on My profile the other person keeps the link, says who is hidden, and learns no gender');
select is(pg_temp.read_as('hid', 'select kind || person_is || person_hidden || viewer_hidden from public.my_family()'),
  'linkparentfalsetrue', 'and so does the hidden person');
update public.profiles set is_unlisted = false where id = pg_temp.id('hid');
select is(pg_temp.seen('eve'), 'Dan>Hid:male', 'the link shows again when they stop hiding');

-- ── A shared household ──────────────────────────────────────────────────────
select pg_temp.fresh();
select pg_temp.link('gus', 'dan');
select is(pg_temp.seen('eve'), 'Gus>Dan:female', 'two people in different households');
update public.profiles set family_id = pg_temp.id('home_2') where id = pg_temp.id('dan');
select * from pg_temp.seen_by('they come to share one', '{"eve": null, "dan": null, "gus": null, "adm": null}');
select is(pg_temp.read_as('dan', 'select count(*) from public.my_family()'), '1', 'My profile still lists the link');
update public.profiles set family_id = null where id = pg_temp.id('dan');
select is(pg_temp.seen('eve'), 'Gus>Dan:female', 'and entries show it when one leaves');

-- ── Pending ─────────────────────────────────────────────────────────────────
update public.profiles set role = 'pending' where id = pg_temp.id('dan');
select * from pg_temp.seen_by('one of the two is pending', '{"eve": null, "dan": null, "gus": null, "adm": null}');
update public.profiles set role = 'member' where id = pg_temp.id('dan');
select is(pg_temp.seen('eve'), 'Gus>Dan:female', 'the link comes back with the approval');

-- ── A request is on no entry ────────────────────────────────────────────────
select pg_temp.fresh();
insert into public.family_link_requests (org_id, asker_id, asked_id, asked_is, reach) values
  (pg_temp.id('org_a'), pg_temp.id('dan'), pg_temp.id('eve'), 'parent', 'shown'),
  (pg_temp.id('org_a'), pg_temp.id('dan'), pg_temp.id('sam'), 'parent', 'declined'),
  (pg_temp.id('org_a'), pg_temp.id('dan'), pg_temp.id('gus'), 'child', 'held');
select * from pg_temp.seen_by('waiting, declined and held', '{"dan": null, "eve": null, "sam": null, "gus": null, "lea": null, "adm": null}');

-- ── Another church ──────────────────────────────────────────────────────────
select throws_ok(format('insert into public.family_links (org_id, parent_id, child_id) values (%L, %L, %L)',
  pg_temp.id('org_a'), pg_temp.id('eve'), pg_temp.id('far')), '23503', null, 'no link crosses churches');

select * from finish();
rollback;
