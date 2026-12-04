-- Church records household change suite: a linked person who was already
-- copied is asked for a full copy whenever their household changes, whichever
-- way it changed: a church admin changing it on their profile, the person
-- choosing or adding one in profile setup, their household being deleted, a
-- service-role write as the invite and Add a member routes make it, and
-- confirming a household. The full copy is a first fill: it brings in the new
-- household's anniversary and keeps a date the new household entered. A
-- change in one church touches nothing in another.
--
-- That a null copied_at makes a person due, and what a first fill plans, is
-- proven in supabase/functions/tests/records-copy_test.ts.
--
-- Orgs are provisioned fresh; this suite never touches the seeded org.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/church_records_household_change_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

-- ── Helpers ─────────────────────────────────────────────────────────────────
create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to anon, authenticated, service_role;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

-- rows:<n> for a signed-in person's statement, or the SQLSTATE it raises.
create function pg_temp.attempt(_key text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.fx(_key), 'role', 'authenticated')::text, true);
  set local role authenticated;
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

create function pg_temp.as_service(_sql text) returns text language plpgsql as $$
declare r text;
begin
  set local role service_role;
  execute _sql into r;
  set local role none;
  return r;
end $$;

create function pg_temp.date(_month int, _day int, _year int) returns jsonb language sql immutable as $$
  select jsonb_build_object('anniversary_month', _month, 'anniversary_day', _day, 'anniversary_year', _year);
$$;

-- 'copied', 'full copy' once a full copy is asked for, or 'no state'.
create function pg_temp.state(_key text) returns text language sql stable as $$
  select coalesce((select case when s.copied_at is null then 'full copy' else 'copied' end
                     from public.records_person_state s where s.profile_id = pg_temp.fx(_key)), 'no state');
$$;

create function pg_temp.family(_key text) returns uuid language sql stable as $$
  select family_id from public.profiles where id = pg_temp.fx(_key);
$$;

-- A household's anniversary month and its source, as month/state:church month.
create function pg_temp.household(_key text) returns text language sql stable as $$
  select coalesce(f.anniversary_month::text, 'none') || '/'
         || coalesce((select h.state || ':' || coalesce(h.church_value ->> 'anniversary_month', 'none')
                        from public.records_household_anniversary h where h.family_id = f.id), 'no source')
    from public.family_units f where f.id = pg_temp.fx(_key);
$$;

-- What a person's plan was read from, as the refresh sends it, with the
-- household's linked primary's and spouse's church anniversaries in _reads.
create function pg_temp.expected(_key text, _reads jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'person', (select l.external_person_id from public.records_person_links l
                where l.profile_id = p.id and l.org_id = p.org_id),
    'family', p.family_id,
    'profile', public.records_pick(to_jsonb(p), array[
      'first_name', 'last_name', 'preferred_name', 'title', 'suffix', 'gender', 'phone_mobile',
      'phone_work', 'birth_month', 'birth_day', 'birth_year', 'avatar_url']),
    'household', (select public.records_pick(to_jsonb(f), array['anniversary_month', 'anniversary_day', 'anniversary_year'])
                    from public.family_units f where f.id = p.family_id and f.org_id = p.org_id),
    'grade', null,
    'states', jsonb_build_object('anniversary', (
      select h.state from public.records_household_anniversary h where h.family_id = p.family_id and h.org_id = p.org_id)),
    'anniversaries', _reads)
  from public.profiles p where p.id = pg_temp.fx(_key);
$$;

-- A person's copy from a plan: the household columns it writes, and the
-- anniversary source it records.
create function pg_temp.copy(_key text, _expected jsonb, _household jsonb, _state text, _church jsonb)
  returns text language sql as $$
  select pg_temp.as_service(format('select public.records_apply_copy(%L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.fx('org'), pg_temp.fx(_key), _expected, '{}', _household, '{}',
    jsonb_build_array(jsonb_build_object('field', 'anniversary', 'state', _state, 'church_value', _church)),
    case when _household <> '{}'::jsonb then '{anniversary}' else '{}' end));
$$;

-- Everything another church holds that a household change here could reach.
create function pg_temp.other_church() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'state', (select jsonb_agg(to_jsonb(s) order by s.profile_id) from public.records_person_state s
               where s.org_id = pg_temp.fx('other_org')),
    'anniversary', (select jsonb_agg(to_jsonb(h) order by h.family_id) from public.records_household_anniversary h
                     where h.org_id = pg_temp.fx('other_org')),
    'profiles', (select jsonb_agg(to_jsonb(p) order by p.id) from public.profiles p
                  where p.org_id = pg_temp.fx('other_org')),
    'households', (select jsonb_agg(to_jsonb(f) order by f.id) from public.family_units f
                    where f.org_id = pg_temp.fx('other_org')));
$$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- A church connected to its records, with a person for each way a household
-- changes, and another connected church whose one linked person stays put.
do $$
declare
  _org uuid;
  _other uuid;
  _connection uuid;
  _other_connection uuid;
  _id uuid;
  _key text;
  _n int := 0;
begin
  _org := public.provision_organization('Household Change Church', 'admin@household-change.example.test');
  _other := public.provision_organization('Household Change Boundary', 'owner@household-boundary.example.test');
  insert into fx values ('org', _org), ('other_org', _other);

  foreach _key in array array['admin', 'mover', 'host', 'chooser', 'maker', 'gone', 'gone_child', 'invitee',
                              'confirmee', 'unlinked', 'fresh', 'still', 'drifter'] loop
    _id := gen_random_uuid();
    if _key <> 'admin' then
      insert into public.access_requests (org_id, name, email, status)
        values (_org, initcap(_key) || ' Change', _key || '@household-change.example.test', 'approved');
    end if;
    insert into auth.users (id, email) values (_id, _key || '@household-change.example.test');
    insert into fx values (_key, _id);
  end loop;
  update public.profiles set role = 'admin' where id = pg_temp.fx('admin');

  foreach _key in array array['old', 'entered', 'changed', 'doomed', 'cleared', 'from', 'to', 'stay'] loop
    insert into public.family_units (org_id, family_name) values (_org, initcap(_key) || ' Household')
      returning id into _id;
    insert into fx values (_key || '_household', _id);
  end loop;

  update public.profiles p set family_id = pg_temp.fx(t.h || '_household'), relationship = t.r
    from (values ('mover', 'old', 'spouse'), ('unlinked', 'old', 'child'), ('host', 'entered', 'primary'),
                 ('gone', 'doomed', 'primary'), ('gone_child', 'doomed', 'child'),
                 ('confirmee', 'from', 'primary'), ('fresh', 'from', 'child'), ('still', 'stay', 'primary'),
                 ('drifter', 'old', 'child')) as t(k, h, r)
   where p.id = pg_temp.fx(t.k);

  update public.family_units set anniversary_month = 6, anniversary_day = 1, anniversary_year = 2001
   where id in (pg_temp.fx('old_household'), pg_temp.fx('stay_household'));
  update public.family_units set anniversary_month = 5, anniversary_day = 5, anniversary_year = 2005
   where id = pg_temp.fx('entered_household');
  update public.family_units set anniversary_month = 4, anniversary_day = 4, anniversary_year = 2004
   where id = pg_temp.fx('changed_household');

  insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
    values (_org, 'rock', 'https://rock.household-change.example', 'k1.kid.iv.sealed', '9012', pg_temp.fx('admin'))
    returning connection_id into _connection;
  insert into fx values ('connection', _connection);
  foreach _key in array array['mover', 'chooser', 'maker', 'gone', 'invitee', 'confirmee', 'fresh', 'still', 'drifter'] loop
    _n := _n + 1;
    insert into public.records_person_links (org_id, connection_id, profile_id, external_person_id)
      values (_org, _connection, pg_temp.fx(_key), (100 + _n)::text);
    if _key <> 'fresh' then
      insert into public.records_person_state (org_id, profile_id, copied_at)
        values (_org, pg_temp.fx(_key), '2026-01-01 00:00:00+00');
    end if;
  end loop;
  insert into public.records_field_settings (org_id, field, mode) values (_org, 'anniversary', 'member');
  insert into public.records_household_anniversary (org_id, family_id, connection_id, state, church_value) values
    (_org, pg_temp.fx('old_household'), _connection, 'records', pg_temp.date(6, 1, 2001)),
    (_org, pg_temp.fx('stay_household'), _connection, 'records', pg_temp.date(6, 1, 2001)),
    (_org, pg_temp.fx('changed_household'), _connection, 'changed', pg_temp.date(3, 3, 2003)),
    (_org, pg_temp.fx('cleared_household'), _connection, 'cleared', pg_temp.date(2, 2, 2002));
  insert into public.records_household_suggestions
    (org_id, connection_id, external_family_id, target_family_id, people, ready)
  values (_org, _connection, 'F1', pg_temp.fx('to_household'),
    jsonb_build_array(jsonb_build_object('profile_id', pg_temp.fx('confirmee'),
      'from_family_id', pg_temp.fx('from_household'), 'from_relationship', 'primary', 'relationship', 'spouse')),
    true);
  insert into fx select 'suggestion', id from public.records_household_suggestions where org_id = _org;

  _id := gen_random_uuid();
  insert into auth.users (id, email) values (_id, 'owner@household-boundary.example.test');
  insert into fx values ('other_owner', _id);
  insert into public.family_units (org_id, family_name) values (_other, 'Boundary Household') returning id into _id;
  insert into fx values ('other_household', _id);
  update public.family_units set anniversary_month = 6, anniversary_day = 1, anniversary_year = 2001 where id = _id;
  update public.profiles set role = 'admin', family_id = _id, relationship = 'primary'
   where id = pg_temp.fx('other_owner');
  insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
    values (_other, 'rock', 'https://rock.household-boundary.example', 'k1.kid.iv.sealed', '1111', pg_temp.fx('other_owner'))
    returning connection_id into _other_connection;
  insert into public.records_person_links (org_id, connection_id, profile_id, external_person_id)
    values (_other, _other_connection, pg_temp.fx('other_owner'), '900');
  insert into public.records_person_state (org_id, profile_id, copied_at)
    values (_other, pg_temp.fx('other_owner'), '2026-01-01 00:00:00+00');
  insert into public.records_household_anniversary (org_id, family_id, connection_id, state, church_value)
    values (_other, _id, _other_connection, 'records', pg_temp.date(6, 1, 2001));
end $$;

create temp table other_before on commit drop as select pg_temp.other_church() as held;

-- Plans read before the move, as a refresh already under way holds them.
create temp table plans on commit drop as
  select k as key, pg_temp.expected(k, jsonb_build_object(pg_temp.fx(k), pg_temp.date(7, 7, 2007))) as expected
    from unnest(array['mover', 'chooser', 'drifter']) k;

select is(
  (select count(*)::int from public.records_person_state
    where org_id = pg_temp.fx('org') and copied_at = '2026-01-01 00:00:00+00'),
  8, 'non-vacuity: eight linked people here were already copied');
select is(pg_temp.state('other_owner'), 'copied', 'non-vacuity: and one in the other church');
select is(pg_temp.state('fresh') || ', ' || pg_temp.state('unlinked'), 'no state, no state',
  'non-vacuity: someone linked but never copied, and someone not linked, have no copy state');
select is(pg_temp.household('old_household'), '6/records:6',
  'non-vacuity: the household the mover leaves follows the church''s anniversary');
select is(pg_temp.household('entered_household'), '5/no source',
  'non-vacuity: the household the mover joins entered its own anniversary');

-- ── Shape and grants ────────────────────────────────────────────────────────
select has_trigger('public', 'profiles', 'records_household_changed',
  'profiles carries the household change trigger');
select is_definer('public', 'records_household_changed', array[]::text[],
  'records_household_changed is SECURITY DEFINER');
select ok(
  (select 'search_path=""' = any (proconfig) from pg_proc
    where oid = 'public.records_household_changed()'::regprocedure),
  'records_household_changed pins an empty search_path');
select ok(not has_function_privilege('anon', 'public.records_household_changed()', 'execute')
          and not has_function_privilege('authenticated', 'public.records_household_changed()', 'execute'),
  'neither anon nor authenticated may execute records_household_changed');
select ok(
  not exists (
    select 1 from pg_proc p, aclexplode(p.proacl) a
     where p.oid = 'public.records_household_changed()'::regprocedure
       and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC has no execute grant on records_household_changed');
select is(
  pg_temp.attempt('mover', format('update public.records_person_state set copied_at = null where profile_id = %L',
    pg_temp.fx('mover'))),
  '42501', 'a signed-in person cannot ask for their own full copy directly');

-- ── A change that is not a household change ─────────────────────────────────
update public.profiles set preferred_name = 'Stilly' where id = pg_temp.fx('still');
select is(pg_temp.state('still'), 'copied', 'changing another detail asks for no full copy');
select is(
  pg_temp.attempt('admin', format('update public.profiles set family_id = %L where id = %L',
    pg_temp.fx('stay_household'), pg_temp.fx('still'))),
  'rows:1', 'a church admin saves a person''s profile with the household they were already in');
select is(pg_temp.state('still'), 'copied', 'which asks for no full copy either');

-- ── A church admin changes a person's household ─────────────────────────────
select is(
  pg_temp.attempt('admin', format('update public.profiles set family_id = %L where id = %L',
    pg_temp.fx('entered_household'), pg_temp.fx('mover'))),
  'rows:1', 'a church admin moves a person to another household');
select is(pg_temp.family('mover'), pg_temp.fx('entered_household'), 'the person is in the household they were moved to');
select is(pg_temp.state('mover'), 'full copy', 'and is copied in full at the next refresh');
select is(pg_temp.household('old_household'), '6/no source',
  'the household they left, with no linked spouse in it, no longer follows the church''s anniversary');
select is(pg_temp.household('entered_household'), '5/no source',
  'the move itself leaves the new household''s anniversary and its source alone');

select is(
  pg_temp.copy('mover', (select expected from plans where key = 'mover'), '{}', 'changed', pg_temp.date(7, 7, 2007)),
  'stale', 'a copy planned before the move is refused');
select is(pg_temp.state('mover'), 'full copy', 'and the full copy is still owed');
-- The first fill of a household that entered its own date, as the planner
-- sends it: nothing to write, and the church's date recorded as changed.
select is(
  pg_temp.copy('mover', pg_temp.expected('mover', jsonb_build_object(pg_temp.fx('mover'), pg_temp.date(7, 7, 2007))),
               '{}', 'changed', pg_temp.date(7, 7, 2007)),
  'applied', 'the full copy after the move is applied');
select is(pg_temp.household('entered_household'), '5/changed:7',
  'and keeps the date the new household entered');
select is(pg_temp.state('mover'), 'copied', 'the person is copied again');

-- Someone not linked to the church's records moves the same way.
select is(
  pg_temp.attempt('admin', format('update public.profiles set family_id = %L where id = %L',
    pg_temp.fx('entered_household'), pg_temp.fx('unlinked'))),
  'rows:1', 'a church admin moves a person who is not linked');
select is(pg_temp.state('unlinked'), 'no state', 'and no copy state is made for them');
select is(
  pg_temp.attempt('admin', format('update public.profiles set family_id = %L where id = %L',
    pg_temp.fx('entered_household'), pg_temp.fx('fresh'))),
  'rows:1', 'a church admin moves a linked person who was never copied');
select is(pg_temp.state('fresh'), 'no state', 'and no copy state is made for them');

-- A plan with no anniversary work, read before a move between households
-- whose anniversaries match, passes every value check; only the household
-- itself shows it is out of date.
select is(
  pg_temp.attempt('admin', format('update public.profiles set family_id = %L, relationship = %L where id = %L',
    pg_temp.fx('stay_household'), 'spouse', pg_temp.fx('drifter'))),
  'rows:1', 'a church admin moves a person to a household with the same anniversary');
select is(
  pg_temp.as_service(format('select public.records_apply_copy(%L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.fx('org'), pg_temp.fx('drifter'), (select expected - 'anniversaries' - 'states' from plans where key = 'drifter'),
    '{}', '{}', '{}', '[]', '{}')),
  'stale', 'a copy read in the old household is refused, though nothing it compares changed');
select is(pg_temp.state('drifter'), 'full copy', 'and the full copy is still owed');

-- ── Profile setup: choosing a household ─────────────────────────────────────
select is(
  pg_temp.attempt('chooser', format('update public.profiles set family_id = %L, relationship = %L where id = %L',
    pg_temp.fx('changed_household'), 'spouse', pg_temp.fx('chooser'))),
  'rows:1', 'a person chooses their household in profile setup');
select is(pg_temp.family('chooser'), pg_temp.fx('changed_household'), 'the person is in the household they chose');
select is(pg_temp.state('chooser'), 'full copy', 'and is copied in full at the next refresh');
select is(pg_temp.household('changed_household'), '4/changed:3',
  'the anniversary the household changed, and its source, are as they were');
select is(
  pg_temp.copy('chooser', (select expected from plans where key = 'chooser'), '{}', 'changed', pg_temp.date(7, 7, 2007)),
  'stale', 'a copy planned while they had no household is refused');
select is(
  pg_temp.copy('chooser', pg_temp.expected('chooser', jsonb_build_object(pg_temp.fx('chooser'), pg_temp.date(7, 7, 2007))),
               pg_temp.date(7, 7, 2007), 'records', pg_temp.date(7, 7, 2007)),
  'applied', 'a full copy that would write the church''s date is applied');
select is(pg_temp.household('changed_household'), '4/changed:7',
  'without replacing the anniversary the household changed');

-- ── Profile setup: adding a household ───────────────────────────────────────
select is(
  pg_temp.attempt('maker', 'select public.create_own_household(''Maker Household'')'),
  'rows:1', 'a person adds their household in profile setup');
insert into fx select 'maker_household', pg_temp.family('maker');
select isnt(pg_temp.fx('maker_household'), null, 'the person is in the household they added');
select is(pg_temp.state('maker'), 'full copy', 'and is copied in full at the next refresh');
update public.profiles set relationship = 'primary' where id = pg_temp.fx('maker');
select is(
  pg_temp.copy('maker', pg_temp.expected('maker', jsonb_build_object(pg_temp.fx('maker'), pg_temp.date(8, 8, 2008))),
               pg_temp.date(8, 8, 2008), 'records', pg_temp.date(8, 8, 2008)),
  'applied', 'the full copy after it is applied');
select is(pg_temp.household('maker_household'), '8/records:8',
  'and brings in the anniversary for a household that had none');
select is(pg_temp.state('maker'), 'copied', 'the person is copied again');

-- ── Deleting a household ────────────────────────────────────────────────────
select is(
  pg_temp.attempt('admin', format('delete from public.family_units where id = %L', pg_temp.fx('doomed_household'))),
  'rows:1', 'a church admin deletes a household');
select is(
  (select count(*)::int from public.profiles
    where id in (pg_temp.fx('gone'), pg_temp.fx('gone_child')) and family_id is null),
  2, 'everyone who was in it has no household');
select is(pg_temp.state('gone'), 'full copy', 'the linked person who was in it is copied in full at the next refresh');
select is(pg_temp.state('gone_child'), 'no state', 'and no copy state is made for the one who is not linked');

-- ── An invite or Add a member: a service-role write ─────────────────────────
select is(
  pg_temp.as_service(format(
    'with moved as (update public.profiles set family_id = %L, relationship = %L
                     where id = %L and org_id = %L and family_id is null returning 1)
     select count(*)::text from moved',
    pg_temp.fx('cleared_household'), 'spouse', pg_temp.fx('invitee'), pg_temp.fx('org'))),
  '1', 'a person with no household is put in one, as the invite and Add a member routes write it');
select is(pg_temp.state('invitee'), 'full copy', 'the write alone asks for their full copy');
select is(pg_temp.household('cleared_household'), 'none/cleared:2',
  'the anniversary the household cleared, and its source, are as they were');
select is(
  pg_temp.as_service(format(
    'with asked as (update public.records_person_state set copied_at = null
                     where org_id = %L and profile_id = %L and copied_at is not null returning 1)
     select count(*)::text from asked',
    pg_temp.fx('org'), pg_temp.fx('invitee'))),
  '0', 'so the routes'' own request afterwards finds nothing left to change');
select is(
  pg_temp.copy('invitee', pg_temp.expected('invitee', jsonb_build_object(pg_temp.fx('invitee'), pg_temp.date(7, 7, 2007))),
               pg_temp.date(7, 7, 2007), 'records', pg_temp.date(7, 7, 2007)),
  'applied', 'a full copy that would write the church''s date is applied');
select is(pg_temp.household('cleared_household'), 'none/cleared:7',
  'without refilling the anniversary the household cleared');

-- ── Confirming a household ──────────────────────────────────────────────────
select is(
  pg_temp.as_service(format('select public.records_confirm_household(%L, %L, %L)',
    pg_temp.fx('org'), pg_temp.fx('suggestion'), pg_temp.fx('admin'))),
  'confirmed', 'a household is confirmed from the church''s records');
select is(pg_temp.family('confirmee'), pg_temp.fx('to_household'), 'the person it moves is in the confirmed household');
select is(pg_temp.state('confirmee'), 'full copy', 'and is copied in full at the next refresh');

-- ── Nobody else, in this church or another ──────────────────────────────────
select is(pg_temp.state('still'), 'copied', 'a person whose household never changed keeps their copy');
select is(pg_temp.household('stay_household'), '6/records:6', 'and their household still follows the church''s anniversary');
select is(
  (select array_agg(f.key order by f.key) from public.records_person_state s join fx f on f.id = s.profile_id
    where s.org_id = pg_temp.fx('org') and s.copied_at is null),
  array['confirmee', 'drifter', 'gone'],
  'only the people whose household changed, and who were not copied since, are owed a full copy');

select is(pg_temp.other_church(), (select held from other_before),
  'nothing another church holds was touched by any of it');
select is(pg_temp.state('other_owner'), 'copied', 'and its linked person keeps their copy');

select * from finish();
rollback;
