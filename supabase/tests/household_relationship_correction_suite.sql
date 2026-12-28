-- Household relationship correction suite: correct_household_primaries() gives
-- a person stored as Primary by mistake the relationship someone entered on
-- their listing, and changes nobody else.
--
-- Proves, by exact row counts, who is corrected and who is left alone, that a
-- household with a Primary keeps one, and what follows for a corrected person:
-- couples on a serving date, the household anniversary, household rights, head
-- counts, and the teams and serving dates they keep.
--
-- The correction is replayed from the statement the Supabase CLI recorded in
-- supabase_migrations.schema_migrations, so what runs here is the migration's
-- own call: the suite fails if the migration stops making it.
--
-- House is Henry, his spouse Chloe and their grown son Eli, stored as Primary
-- and listed by hand as Child. Mixed holds one person for each kind that is
-- left alone or corrected. In Every, each Primary has a listing that says
-- otherwise; Only has one Primary. Org B has a household like House.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/household_relationship_correction_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(48);

-- Whatever the seed holds is corrected first, so the counts below are the fixtures' own.
select lives_ok($$ select public.correct_household_primaries() $$, 'the correction runs on the database as it is');
select is(public.correct_household_primaries(), 0, 'and has nothing left to change there');

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.person(_key text, _org text, _family text, _relationship text, _role text default 'member')
  returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status)
    values (pg_temp.fx(_org), _key, _key || '@correction.example.test', 'approved');
  insert into auth.users (id, email) values (_id, _key || '@correction.example.test');
  update public.profiles
     set role = _role, family_id = pg_temp.fx(_family), relationship = _relationship
   where id = _id;
  insert into fx values (_key, _id);
end $$;

-- The person's own listing, in their household unless another is named.
create function pg_temp.listing(_key text, _relationship text, _by_setup boolean default false, _family text default null)
  returns void language sql as $$
  insert into public.family_members (org_id, family_id, first_name, relationship, claimed_profile_id, setup_key)
  select p.org_id, coalesce(pg_temp.fx(_family), p.family_id), _key, _relationship, p.id,
         case when _by_setup then gen_random_uuid() end
  from public.profiles p where p.id = pg_temp.fx(_key);
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    if _read then
      execute _sql into out;
    else
      execute _sql;
      get diagnostics n = row_count;
      out := n::text;
    end if;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;
create function pg_temp.wrote(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, false); $$;
create function pg_temp.read_as(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, true); $$;

create function pg_temp.stored(_key text) returns text language sql stable as $$
  select relationship from public.profiles where id = pg_temp.fx(_key);
$$;
create function pg_temp.sunday(_n int) returns date language sql stable as $$
  select current_date + 7 * _n + (7 - extract(dow from current_date)::int);
$$;
-- Signs up for the Greeters with others: "1", or the SQLSTATE.
create function pg_temp.serves(_who text, _with text, _week int) returns text language sql as $$
  select pg_temp.wrote(_who, format('select * from public.serving_signup_create(%L, %L, array[%L, %L]::uuid[])',
    pg_temp.fx('team'), pg_temp.sunday(_week), pg_temp.fx(_who), pg_temp.fx(_with)));
$$;
-- "adults/kids" of a date as a member of the group reads it.
create function pg_temp.heads(_event text, _date date) returns text language sql as $$
  select pg_temp.read_as('henry', format('select adults || ''/'' || kids from public.event_head_count_totals(%L, %L)',
    pg_temp.fx(_event), _date));
$$;
-- Runs the migration's own do block and returns how many there were, so an
-- absent one fails instead of passing.
create function pg_temp.replay_correction() returns integer language plpgsql as $$
declare
  _stmt text;
  _n integer := 0;
begin
  for _stmt in
    select s
      from supabase_migrations.schema_migrations m,
           unnest(m.statements) with ordinality as u(s, i)
     where m.version = '20270101150000'
       and s ~* '^\s*do\s'
     order by i
  loop
    execute _stmt;
    _n := _n + 1;
  end loop;
  return _n;
end $$;
create function pg_temp.households_with_primary() returns bigint language sql stable as $$
  select count(distinct family_id) from public.profiles where relationship = 'primary' and family_id is not null;
$$;

-- ── Two churches ────────────────────────────────────────────────────────────
insert into fx values
  ('org', public.provision_organization('Correction Org', 'admin@correction.example.test')),
  ('org_b', public.provision_organization('Correction Org B', 'admin-b@correction.example.test'));
insert into fx select k, gen_random_uuid() from unnest(array[
  'admin', 'house', 'mixed', 'every', 'only', 'elsewhere', 'house_b', 'group', 'team', 'once', 'weekly']) k;
insert into auth.users (id, email) values (pg_temp.fx('admin'), 'admin@correction.example.test');
insert into public.family_units (id, org_id, family_name)
  select pg_temp.fx(k), pg_temp.fx(case k when 'house_b' then 'org_b' else 'org' end), k
  from unnest(array['house', 'mixed', 'every', 'only', 'elsewhere', 'house_b']) k;

select pg_temp.person('henry', 'org', 'house', 'primary');
select pg_temp.person('chloe', 'org', 'house', 'spouse');
select pg_temp.person('eli', 'org', 'house', 'primary');
select pg_temp.person('keeper', 'org', 'mixed', 'primary');
select pg_temp.person('invited', 'org', 'mixed', 'primary');
select pg_temp.person('moved', 'org', 'mixed', 'primary');
select pg_temp.person('listed_primary', 'org', 'mixed', 'primary');
select pg_temp.person('disagree', 'org', 'mixed', 'primary');
select pg_temp.person('spouse_listed_child', 'org', 'mixed', 'spouse');
select pg_temp.person('chose_other', 'org', 'mixed', 'primary');
select pg_temp.person('waiting', 'org', 'mixed', 'primary', 'pending');
select pg_temp.person('twice', 'org', 'mixed', 'primary');
select pg_temp.person('every_a', 'org', 'every', 'primary');
select pg_temp.person('every_b', 'org', 'every', 'primary');
select pg_temp.person('only_one', 'org', 'only', 'primary');
select pg_temp.person('no_household', 'org', null, 'primary');
select pg_temp.person('bea', 'org_b', 'house_b', 'primary');
select pg_temp.person('ben', 'org_b', 'house_b', 'primary');

select pg_temp.listing('eli', 'child');
select pg_temp.listing('invited', 'other');
select pg_temp.listing('moved', 'child', false, 'elsewhere');
select pg_temp.listing('listed_primary', 'primary');
select pg_temp.listing('disagree', 'child');
select pg_temp.listing('disagree', 'sibling');
select pg_temp.listing('spouse_listed_child', 'child');
select pg_temp.listing('chose_other', 'other', true);
select pg_temp.listing('waiting', 'sibling');
select pg_temp.listing('twice', 'parent');
select pg_temp.listing('twice', 'parent');
select pg_temp.listing('every_a', 'spouse');
select pg_temp.listing('every_b', 'child');
select pg_temp.listing('only_one', 'child');
select pg_temp.listing('no_household', 'child', false, 'elsewhere');
select pg_temp.listing('ben', 'child');

-- ── What Eli has before ─────────────────────────────────────────────────────
insert into public.groups (id, org_id, name) values (pg_temp.fx('group'), pg_temp.fx('org'), 'Correction Group');
insert into public.group_members (org_id, group_id, profile_id)
  select pg_temp.fx('org'), pg_temp.fx('group'), pg_temp.fx(k) from unnest(array['henry', 'chloe', 'eli']) k
  on conflict do nothing;
insert into public.teams (id, org_id, group_id, name, is_serving_role)
  values (pg_temp.fx('team'), pg_temp.fx('org'), pg_temp.fx('group'), 'Greeters', true);
insert into public.serving_team_settings (org_id, team_id, enabled) values (pg_temp.fx('org'), pg_temp.fx('team'), true);
insert into public.team_members (org_id, team_id, profile_id)
  select pg_temp.fx('org'), pg_temp.fx('team'), pg_temp.fx(k) from unnest(array['henry', 'chloe', 'eli']) k;
insert into public.events (id, org_id, group_id, title, start_time, ask_head_counts) values
  (pg_temp.fx('once'), pg_temp.fx('org'), pg_temp.fx('group'), 'Picnic', '2031-11-02 10:00-05', true);
insert into public.events (id, org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, ask_head_counts) values
  (pg_temp.fx('weekly'), pg_temp.fx('org'), pg_temp.fx('group'), 'Class', (pg_temp.sunday(0) + time '10:00') at time zone 'America/New_York', 'weekly', 'never', true);
insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
  values (pg_temp.fx('org'), 'rock', 'https://rock.correction.example', 'k1.kid.iv.sealed', '1111', pg_temp.fx('admin'));
insert into public.records_person_links (org_id, connection_id, profile_id, external_person_id)
  select org_id, connection_id, pg_temp.fx('eli'), '900' from public.records_connections where org_id = pg_temp.fx('org');
insert into public.records_household_anniversary (org_id, family_id, connection_id, state)
  select org_id, pg_temp.fx('house'), connection_id, 'records' from public.records_connections where org_id = pg_temp.fx('org');

select is(pg_temp.serves('henry', 'eli', 0), '1', 'before, Eli signs up as half of a couple');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => ''2031-11-02'', _profile_ids => %L, _status => ''yes'')',
    pg_temp.fx('once'), array[pg_temp.fx('henry'), pg_temp.fx('chloe')])), '1', 'the couple are going to one date');
select is(pg_temp.wrote('eli', format('select public.rsvp_set(%L, ''2031-11-02'', ''yes'')', pg_temp.fx('once'))), '1', 'and so is Eli');
select is(pg_temp.wrote(k, format('select public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L, _status => ''yes'')',
    pg_temp.fx('weekly'), array[pg_temp.fx(k)])), '0', k || ' is going to every date, and none refuses them')
  from unnest(array['henry', 'chloe', 'eli']) k;
select is(pg_temp.heads('once', '2031-11-02'), '3/0', 'one date counts three adults');
select is(pg_temp.heads('weekly', pg_temp.sunday(1)), '3/0', 'and so does a date of every date');
select isnt(public.records_anniversary_connection(pg_temp.fx('org'), pg_temp.fx('house')), null,
  'Eli''s church record counts toward the household anniversary');
select is((select count(*) from public.records_household_anniversary where family_id = pg_temp.fx('house')), 1::bigint, 'which was copied');
select is(pg_temp.read_as('eli', 'select public.is_household_manager()::text'), 'true', 'and Eli can change the household');

create temp table kept on commit drop as
  select 'team' as kind, to_jsonb(t) as was from public.team_members t where t.org_id = pg_temp.fx('org')
  union all select 'signup', to_jsonb(s) from public.serving_signups s where s.org_id = pg_temp.fx('org')
  union all select 'serving', to_jsonb(a) from public.serving_signup_attendees a where a.org_id = pg_temp.fx('org')
  union all select 'listing', to_jsonb(f) from public.family_members f where f.org_id in (pg_temp.fx('org'), pg_temp.fx('org_b'));
create temp table before on commit drop as select id, relationship from public.profiles;
select set_config('correction.with_primary', pg_temp.households_with_primary()::text, true);

-- ── The correction ──────────────────────────────────────────────────────────
select is(pg_temp.replay_correction(), 1, 'the migration runs the correction itself');
select is(
  (select count(*) from public.profiles p join before b on b.id = p.id where p.relationship is distinct from b.relationship),
  5::bigint, 'which changes exactly five people');
select is(
  (select string_agg(x.key || ' ' || p.relationship, ', ' order by x.key)
     from public.profiles p join before b on b.id = p.id left join fx x on x.id = p.id
    where p.relationship is distinct from b.relationship),
  'ben child, chose_other other, eli child, twice parent, waiting sibling',
  'to what their listing says: a pending person, an Other chosen at profile setup, two listings that agree and another church too');
select is(pg_temp.stored(k), 'primary', why) from (values
  ('only_one', 'a household''s only Primary stays Primary'),
  ('every_a', 'where every Primary has another relationship listed, the first stays'),
  ('every_b', 'and so does the second'),
  ('keeper', 'a person with no listing stays'),
  ('invited', 'a person whose listing a church admin''s invite wrote as Other stays'),
  ('moved', 'a person whose listing is in another household stays'),
  ('listed_primary', 'a person whose listing says Primary stays'),
  ('disagree', 'a person with two listings that disagree stays'),
  ('no_household', 'a person with no household stays')) t (k, why);
select is(pg_temp.stored('spouse_listed_child'), 'spouse', 'a person not stored as Primary is not touched');
select is(pg_temp.households_with_primary(), current_setting('correction.with_primary')::bigint,
  'every household that had a Primary still has one');
select is(public.correct_household_primaries(), 0, 'nobody is left to correct');

-- ── What follows for a corrected person ─────────────────────────────────────
select is(pg_temp.serves('henry', 'eli', 1), 'SV002', 'Eli can''t be signed up as half of a couple');
select is(pg_temp.serves('henry', 'chloe', 1), '1', 'and the real couple still can');
select is((select count(*) from kept k where k.kind = 'team' and not exists (
    select 1 from public.team_members t where to_jsonb(t) = k.was)), 0::bigint, 'everyone is still on their teams');
select is((select count(*) from kept k where k.kind = 'signup' and not exists (
    select 1 from public.serving_signups s where to_jsonb(s) = k.was)), 0::bigint, 'the date Eli signed up for stays');
select is((select count(*) from kept k where k.kind = 'serving'), 2::bigint, 'which two people were on');
select is((select count(*) from kept k where k.kind = 'serving' and not exists (
    select 1 from public.serving_signup_attendees a where to_jsonb(a) = k.was)), 0::bigint, 'and both still are');
select is((select count(*) from kept k where k.kind = 'listing' and not exists (
    select 1 from public.family_members f where to_jsonb(f) = k.was)), 0::bigint, 'no listing changes');

select is(public.records_anniversary_connection(pg_temp.fx('org'), pg_temp.fx('house')), null,
  'Eli''s record no longer counts toward the household anniversary');
select is((select count(*) from public.records_household_anniversary where family_id = pg_temp.fx('house')), 0::bigint,
  'so the source copied through it goes');

select is(pg_temp.heads('once', '2031-11-02'), '2/1', 'one date counts two adults and a kid, still three people');
select is(pg_temp.heads('weekly', pg_temp.sunday(1)), '2/1', 'and so does a date of every date');

-- ── Household rights ────────────────────────────────────────────────────────
select is(pg_temp.read_as(k, 'select public.is_household_manager()::text'), can, k || ' can change the household: ' || can)
  from (values ('eli', 'false'), ('henry', 'true'), ('chloe', 'true')) t (k, can);
select is(pg_temp.wrote('eli', format('insert into public.family_members (family_id, first_name, relationship) values (%L, ''Kit'', ''child'')',
    pg_temp.fx('house'))), '42501', 'Eli can''t add a person to the household');
select is(pg_temp.wrote('eli', format('update public.profiles set relationship = ''other'' where id = %L', pg_temp.fx('chloe'))), '0',
  'nor change someone else''s relationship');
select is(pg_temp.wrote('chloe', format('insert into public.family_members (family_id, first_name, relationship) values (%L, ''Kit'', ''child'')',
    pg_temp.fx('house'))), '1', 'the spouse still can add one');
select is(pg_temp.wrote('henry', format('update public.profiles set relationship = ''primary'' where id = %L', pg_temp.fx('eli'))), '1',
  'and the Primary can set Eli back to Primary');
select is(pg_temp.stored('eli'), 'primary', 'which is stored');

-- ── Who can run it ──────────────────────────────────────────────────────────
select is(
  (select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.correct_household_primaries()', 'execute')),
  null, 'no role the API can reach can run the correction');

select * from finish();
rollback;
