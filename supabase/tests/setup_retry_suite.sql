-- First-time setup adds the people a member lists with
-- `insert … on conflict (org_id, family_id, setup_key) do nothing`, so a save
-- that is sent twice adds each person once. Pins the repeat as a no-op by row
-- count, that rows without a key behave as before, that another church's rows
-- are untouched, and that the insert policy still decides who may write.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/setup_retry_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  family_a uuid;
  neighbor_a uuid;
  family_b uuid;
begin
  org_a := public.provision_organization('Setup Retry Org A', 'owner-a@setup-retry.example.test');
  org_b := public.provision_organization('Setup Retry Org B', 'owner-b@setup-retry.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Member A', 'member-a@setup-retry.example.test', 'approved');

  insert into auth.users (id, email) values
    (owner_a, 'owner-a@setup-retry.example.test'),
    (owner_b, 'owner-b@setup-retry.example.test'),
    (member_a, 'member-a@setup-retry.example.test');

  insert into public.family_units (org_id, family_name)
    values (org_a, 'Retry Family') returning id into family_a;
  insert into public.family_units (org_id, family_name)
    values (org_a, 'Neighbor Family') returning id into neighbor_a;
  insert into public.family_units (org_id, family_name)
    values (org_b, 'Other Church Family') returning id into family_b;

  update public.profiles set family_id = family_a, relationship = 'primary' where id = member_a;

  -- The other church already holds a person under the key the member will send.
  insert into public.family_members (org_id, family_id, first_name, relationship, setup_key)
    values (org_b, family_b, 'Untouched', 'child', '11111111-1111-4111-8111-111111111111');

  perform set_config('retry.org_a', org_a::text, true);
  perform set_config('retry.org_b', org_b::text, true);
  perform set_config('retry.member_a', member_a::text, true);
  perform set_config('retry.family_a', family_a::text, true);
  perform set_config('retry.neighbor_a', neighbor_a::text, true);
  perform set_config('retry.family_b', family_b::text, true);
end $$;

-- Saves the listed people as the member, the way setup does, and returns how
-- many rows the statement wrote, or the SQLSTATE when it is refused.
-- `_people` is a JSON array of {key, first_name}; a null key sends none.
create function pg_temp.save_as_member(_family uuid, _people jsonb) returns text
  language plpgsql as $$
declare
  _written bigint;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', current_setting('retry.member_a'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into public.family_members (family_id, first_name, relationship, is_class_member, setup_key)
    select _family, p->>'first_name', 'child', false, (p->>'key')::uuid
      from jsonb_array_elements(_people) p
    on conflict (org_id, family_id, setup_key) do nothing;
    get diagnostics _written = row_count;
  exception when others then
    reset role;
    return sqlstate;
  end;
  reset role;
  return _written::text;
end $$;

create function pg_temp.people_in(_family text) returns int
  language sql as $$
  select count(*)::int from public.family_members where family_id = current_setting(_family)::uuid
$$;

-- ── Shape ───────────────────────────────────────────────────────────────────

select has_column('public', 'family_members', 'setup_key', 'family_members has a setup_key column');
select col_is_null('public', 'family_members', 'setup_key', 'setup_key is optional');
select index_is_unique('public', 'family_members', 'family_members_setup_key_unique',
  'a household holds each setup key once');

-- ── The same list saved twice ───────────────────────────────────────────────

\set list '[{"key":"11111111-1111-4111-8111-111111111111","first_name":"Ava"},{"key":"22222222-2222-4222-8222-222222222222","first_name":"Ben"}]'

select is(pg_temp.save_as_member(current_setting('retry.family_a')::uuid, :'list'::jsonb), '2',
  'the first save writes both listed people');
select is(pg_temp.save_as_member(current_setting('retry.family_a')::uuid, :'list'::jsonb), '0',
  'the same list saved again writes no row');
select is(pg_temp.people_in('retry.family_a'), 2,
  'the household holds one row per listed person');
select is(
  (select array_agg(first_name order by first_name) from public.family_members
    where family_id = current_setting('retry.family_a')::uuid),
  array['Ava', 'Ben'],
  'and they are the people listed');
select is(
  (select count(*)::int from public.family_members
    where family_id = current_setting('retry.family_a')::uuid
      and org_id = current_setting('retry.org_a')::uuid),
  2,
  'each row carries the member''s own church');

-- A retry after the member lists one more person adds only that person.
select is(
  pg_temp.save_as_member(current_setting('retry.family_a')::uuid,
    (:'list'::jsonb) || '[{"key":"33333333-3333-4333-8333-333333333333","first_name":"Cal"}]'::jsonb),
  '1',
  'a list with one new person writes only that person');
select is(pg_temp.people_in('retry.family_a'), 3,
  'the household then holds three people');

-- ── Rows without a key ──────────────────────────────────────────────────────

select is(
  pg_temp.save_as_member(current_setting('retry.family_a')::uuid,
    '[{"first_name":"Dee"},{"first_name":"Dee"}]'::jsonb),
  '2',
  'two people sent without a key are both written');
select is(
  pg_temp.save_as_member(current_setting('retry.family_a')::uuid, '[{"first_name":"Dee"}]'::jsonb),
  '1',
  'and a third without a key is written too');

-- ── Another church, another household ───────────────────────────────────────

select is(pg_temp.people_in('retry.family_b'), 1,
  'the other church''s household still holds its one row');
select is(
  (select first_name || '|' || org_id::text from public.family_members
    where family_id = current_setting('retry.family_b')::uuid
      and setup_key = '11111111-1111-4111-8111-111111111111'),
  'Untouched|' || current_setting('retry.org_b'),
  'and that row is unchanged though it shares a key with the member''s list');

select is(pg_temp.save_as_member(current_setting('retry.family_b')::uuid, :'list'::jsonb), '42501',
  'the member cannot save people into another church''s household');
select is(pg_temp.save_as_member(current_setting('retry.neighbor_a')::uuid, :'list'::jsonb), '42501',
  'nor into another household in their own church');
select is(
  pg_temp.people_in('retry.family_b') + pg_temp.people_in('retry.neighbor_a'), 1,
  'neither refused save wrote a row');

select * from finish();
rollback;
