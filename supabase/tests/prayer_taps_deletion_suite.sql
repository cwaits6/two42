-- Prayer taps on account deletion: what delete_person() leaves of the
-- "I'm praying" taps (prayer_responses) a person made and received.
--
-- delete_person() never names the table. The person's own taps go with their
-- profile and the taps on their requests go with those requests, both by
-- foreign key, so this file pins the keys and the outcome together.
--
-- Everyone deleted is created below, and the whole file rolls back.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/prayer_taps_deletion_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.new_person(_org uuid, _email text) returns uuid language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  return _id;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated;

create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.r(_n int) returns uuid language sql immutable as $$
  select ('b0000000-0000-4000-8000-' || lpad(_n::text, 12, '0'))::uuid;
$$;

-- The count a signed-in member is shown on a request; null when they can't read it.
create function pg_temp.count_shown(_viewer text, _request int) returns int language plpgsql as $$
declare n int;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.fx(_viewer), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select praying_count into n from public.prayer_wall where id = pg_temp.r(_request);
  set local role none;
  return n;
end $$;

create function pg_temp.taps_on(_request int) returns bigint language sql stable as $$
  select count(*) from public.prayer_responses where request_id = pg_temp.r(_request);
$$;

create function pg_temp.taps_by(_who text) returns bigint language sql stable as $$
  select count(*) from public.prayer_responses where profile_id = pg_temp.fx(_who);
$$;

-- ── Fixture: two churches ───────────────────────────────────────────────────
do $$
declare
  _org uuid := gen_random_uuid();
  _other uuid := gen_random_uuid();
  _group uuid := gen_random_uuid();
  _other_group uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name) values (_org, 'Taps Church'), (_other, 'Other Taps Church');
  insert into public.groups (id, org_id, name) values
    (_group, _org, 'Taps Group'), (_other_group, _other, 'Other Taps Group');
  insert into fx values ('org', _org), ('other_org', _other), ('group', _group), ('other_group', _other_group);
end $$;

insert into fx values
  ('leaving', pg_temp.new_person(pg_temp.fx('org'), 'leaving@taps.test')),
  ('staying', pg_temp.new_person(pg_temp.fx('org'), 'staying@taps.test')),
  ('friend', pg_temp.new_person(pg_temp.fx('org'), 'friend@taps.test')),
  ('outsider', pg_temp.new_person(pg_temp.fx('other_org'), 'outsider@taps.test'));

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx(k), 'member'
from (values ('leaving'), ('staying'), ('friend')) v(k)
on conflict (group_id, profile_id) do update set role = excluded.role;
insert into public.group_members (org_id, group_id, profile_id, role)
values (pg_temp.fx('other_org'), pg_temp.fx('other_group'), pg_temp.fx('outsider'), 'member')
on conflict (group_id, profile_id) do update set role = excluded.role;

insert into public.prayer_requests (id, org_id, group_id, author_id, author_hash, body_ciphertext, is_anonymous)
values
  -- staying's, by name
  (pg_temp.r(1), pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx('staying'), null, 'v1.k.a.b', false),
  -- leaving's, by name: goes with their profile
  (pg_temp.r(2), pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx('leaving'), null, 'v1.k.a.b', false),
  -- leaving's, anonymous: no foreign key reaches it, so the app passes its id
  (pg_temp.r(3), pg_temp.fx('org'), pg_temp.fx('group'), null, 'h1.k.leaving', 'v1.k.a.b', true),
  -- staying's, anonymous, and not passed in
  (pg_temp.r(4), pg_temp.fx('org'), pg_temp.fx('group'), null, 'h1.k.staying', 'v1.k.a.b', true),
  -- another church's
  (pg_temp.r(5), pg_temp.fx('other_org'), pg_temp.fx('other_group'), pg_temp.fx('outsider'), null, 'v1.k.a.b', false);

insert into public.prayer_responses (org_id, group_id, request_id, profile_id)
select pg_temp.fx(o), pg_temp.fx(g), pg_temp.r(n), pg_temp.fx(who)
from (values
  ('org', 'group', 1, 'leaving'), ('org', 'group', 1, 'friend'),
  ('org', 'group', 2, 'staying'), ('org', 'group', 2, 'friend'), ('org', 'group', 2, 'leaving'),
  ('org', 'group', 3, 'staying'), ('org', 'group', 3, 'leaving'),
  ('org', 'group', 4, 'leaving'), ('org', 'group', 4, 'staying'),
  ('other_org', 'other_group', 5, 'outsider')
) v(o, g, n, who);

-- ── The foreign keys that do the work ───────────────────────────────────────
select is(
  (select array_agg(c.confdeltype::text order by c.confrelid::regclass::text)
   from pg_constraint c
   where c.conrelid = 'public.prayer_responses'::regclass and c.contype = 'f'
     and c.confrelid in ('public.profiles'::regclass, 'public.prayer_requests'::regclass)),
  array['c', 'c'],
  'a tap goes with the profile that made it and with the request it is on');

select ok(
  (select p.prosrc !~* 'prayer_responses' from pg_proc p
   where p.oid = 'public.delete_person(uuid, uuid, uuid[], uuid[])'::regprocedure),
  'delete_person() leaves taps to those foreign keys');

-- ── Before ──────────────────────────────────────────────────────────────────
select is(pg_temp.taps_by('leaving'), 4::bigint, 'the person leaving has four taps');
select is(pg_temp.count_shown('staying', 1), 2, 'two people are praying for staying''s by-name request');
select is(pg_temp.count_shown('staying', 4), 2, 'two people are praying for staying''s anonymous request');
select is(pg_temp.count_shown('staying', 2), 3, 'three people are praying for leaving''s by-name request');

-- ── Deleting the account ────────────────────────────────────────────────────
-- Called as the service role, as the app does. The ids are read first: the
-- service role holds nothing on this file's temp objects.
create function pg_temp.delete_leaving() returns text language plpgsql as $$
declare
  _id uuid := pg_temp.fx('leaving');
  _org uuid := pg_temp.fx('org');
  _anonymous uuid[] := array[pg_temp.r(3)];
begin
  set local role service_role;
  perform public.delete_person(_id, _org, _anonymous);
  set local role none;
  return 'deleted';
exception when others then
  set local role none;
  return sqlstate;
end $$;

select is(pg_temp.delete_leaving(), 'deleted', 'the account is deleted');
select is((select count(*) from public.profiles where id = pg_temp.fx('leaving')), 0::bigint,
  'their profile is gone');

-- Their own taps.
select is(pg_temp.taps_by('leaving'), 0::bigint, 'none of their taps is left');
select is(pg_temp.count_shown('staying', 1), 1,
  'the count on someone else''s by-name request drops by their one tap');
select is(pg_temp.count_shown('staying', 4), 1,
  'the count on someone else''s anonymous request drops by their one tap');

-- Taps other people left on their requests.
select is((select count(*) from public.prayer_requests where id in (pg_temp.r(2), pg_temp.r(3))), 0::bigint,
  'their by-name request and the anonymous request passed in are gone');
select is(pg_temp.taps_on(2), 0::bigint, 'taps on their by-name request went with it');
select is(pg_temp.taps_on(3), 0::bigint, 'taps on their anonymous request went with it');

-- Everyone else's.
select is((select array_agg(request_id order by request_id) from public.prayer_responses
           where profile_id = pg_temp.fx('friend')),
  array[pg_temp.r(1)], 'another member keeps their tap on a request that stayed');
select is((select array_agg(request_id order by request_id) from public.prayer_responses
           where profile_id = pg_temp.fx('staying')),
  array[pg_temp.r(4)], 'a member keeps the tap on their own request');
select is((select count(*) from public.prayer_requests where id in (pg_temp.r(1), pg_temp.r(4))), 2::bigint,
  'other people''s requests stay');
select is(pg_temp.taps_on(5), 1::bigint, 'a tap in another church is untouched');
select is((select count(*) from public.prayer_responses
           where org_id in (pg_temp.fx('org'), pg_temp.fx('other_org'))), 3::bigint,
  'three taps are left of ten');

select * from finish();
rollback;
