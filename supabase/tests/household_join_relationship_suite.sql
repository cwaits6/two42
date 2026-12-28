-- Joining a household suite: what each relationship a person joins with lets
-- them do, and what listed_as_adult keeps for an adult a church admin invited.
--
-- House is Henry, its Primary, and Chloe, his spouse. Five new accounts join it
-- as profile setup writes it, one per relationship, and one joins the way an
-- installed app does, with no relationship. Sky is the adult a church admin's
-- invite listed; Kit is a child the household listed itself. Org B is another
-- church.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/household_join_relationship_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;

create function pg_temp.person(_key text, _org text, _family text, _relationship text, _role text default 'member')
  returns void language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status)
    values (pg_temp.fx(_org), _key, _key || '@joining.example.test', 'approved');
  insert into auth.users (id, email) values (_id, _key || '@joining.example.test');
  update public.profiles
     set role = _role, family_id = pg_temp.fx(_family), relationship = coalesce(_relationship, relationship)
   where id = _id;
  insert into fx values (_key, _id);
end $$;

-- As a signed-in person: rows changed or the value read, or the SQLSTATE.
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

-- On the service role, as the church admin's invite writes: "ok" or the SQLSTATE.
create function pg_temp.served(_sql text) returns text language plpgsql as $$
declare out text := 'ok';
begin
  set local role service_role;
  begin
    execute _sql;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  return out;
end $$;

create function pg_temp.join_as(_who text, _relationship text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.profiles set family_id = %L%s where id = %L',
    pg_temp.fx('house'), case when _relationship is null then '' else format(', relationship = %L', _relationship) end, pg_temp.fx(_who)));
$$;
create function pg_temp.relabel(_who text, _listing text, _relationship text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.family_members set relationship = %L where id = %L',
    _relationship, pg_temp.fx(_listing)));
$$;
create function pg_temp.open_invites(_listing text) returns bigint language sql stable as $$
  select count(*) from public.family_invites where family_member_id = pg_temp.fx(_listing) and accepted_at is null;
$$;
-- The rows lib/members/invite.ts writes together, at one moment.
create function pg_temp.admin_invite(_listing text, _token uuid, _at timestamptz default now()) returns text language sql as $$
  select pg_temp.served(format($q$
    insert into public.family_invites (org_id, family_id, family_member_id, invite_email, token, created_by, created_at)
      select org_id, family_id, id, %1$L, %2$L, %3$L, %4$L from public.family_members where id = %5$L;
    insert into public.access_requests (org_id, name, email, status, approved_role, invite_token, signup_token, token_expires_at,
                                        reviewed_by, reviewed_at, created_at)
      select org_id, first_name, %1$L, 'approved', 'member', %2$L, %6$L, %4$L::timestamptz + interval '14 days', %3$L, %4$L, %4$L
      from public.family_members where id = %5$L;$q$,
    _listing || '@invited.example.test', _token, pg_temp.fx('admin'), _at, pg_temp.fx(_listing), replace(_token::text, '-', '')));
$$;

-- ── Two churches ────────────────────────────────────────────────────────────
insert into fx values
  ('org', public.provision_organization('Joining Org', 'admin@joining.example.test')),
  ('org_b', public.provision_organization('Joining Org B', 'admin-b@joining.example.test'));
insert into fx select k, gen_random_uuid() from unnest(array[
  'admin', 'house', 'apart', 'house_b', 'group', 'team', 'sky', 'kit', 'early', 'own', 'late', 'slow', 'quick', 'taken', 'apart_listing']) k;
insert into auth.users (id, email) values (pg_temp.fx('admin'), 'admin@joining.example.test');
insert into public.family_units (id, org_id, family_name)
  select pg_temp.fx(k), pg_temp.fx(case k when 'house_b' then 'org_b' else 'org' end), k
  from unnest(array['house', 'apart', 'house_b']) k;
select pg_temp.person('henry', 'org', 'house', 'primary');
select pg_temp.person('chloe', 'org', 'house', 'spouse');
select pg_temp.person('neighbour', 'org', 'apart', 'primary');
select pg_temp.person('bea', 'org_b', 'house_b', 'primary');
select pg_temp.person('join_' || k, 'org', null, null)
  from unnest(array['child', 'spouse', 'parent', 'sibling', 'other', 'unsaid']) k;

insert into public.groups (id, org_id, name) values (pg_temp.fx('group'), pg_temp.fx('org'), 'Joining Group');
insert into public.group_members (org_id, group_id, profile_id)
  select pg_temp.fx('org'), pg_temp.fx('group'), id from fx where key in ('henry', 'chloe', 'neighbour', 'join_child')
  on conflict do nothing;
insert into public.teams (id, org_id, group_id, name, is_serving_role)
  values (pg_temp.fx('team'), pg_temp.fx('org'), pg_temp.fx('group'), 'Greeters', true);
insert into public.serving_team_settings (org_id, team_id, enabled) values (pg_temp.fx('org'), pg_temp.fx('team'), true);
insert into public.team_members (org_id, team_id, profile_id)
  select pg_temp.fx('org'), pg_temp.fx('team'), id from fx where key in ('henry', 'chloe', 'join_child');

-- ── Joining in profile setup ────────────────────────────────────────────────
select is(pg_temp.join_as('join_' || k, k), '1', 'a new account joins the household as ' || k)
  from unnest(array['child', 'spouse', 'parent', 'sibling', 'other']) k;
select is((select relationship from public.profiles where id = pg_temp.fx('join_' || k)), k, 'and is stored as ' || k)
  from unnest(array['child', 'spouse', 'parent', 'sibling', 'other']) k;
select is((select count(*) from public.profiles where family_id = pg_temp.fx('house') and relationship = 'primary'), 1::bigint,
  'the household still has one Primary');
select is(pg_temp.read_as('join_' || k, 'select public.is_household_manager()::text'), (k = 'spouse')::text,
  'can someone who joined as ' || k || ' change the household: ' || (k = 'spouse'))
  from unnest(array['child', 'spouse', 'parent', 'sibling', 'other']) k;
select is(pg_temp.wrote('join_' || k, format('insert into public.family_members (family_id, first_name, relationship) values (%L, ''Pip'', ''child'')',
    pg_temp.fx('house'))), case when k = 'spouse' then '1' else '42501' end, k || ' adding a person to the household')
  from unnest(array['child', 'spouse', 'parent', 'sibling', 'other']) k;
select is(pg_temp.wrote('henry', format('select * from public.serving_signup_create(%L, %L, array[%L, %L]::uuid[])',
    pg_temp.fx('team'), current_date + 7 + (7 - extract(dow from current_date)::int), pg_temp.fx('henry'), pg_temp.fx('join_child'))),
  'SV002', 'someone who joined as Child is not signed up to serve as half of a couple');
select is(pg_temp.wrote('henry', format('select * from public.serving_signup_create(%L, %L, array[%L, %L]::uuid[])',
    pg_temp.fx('team'), current_date + 7 + (7 - extract(dow from current_date)::int), pg_temp.fx('henry'), pg_temp.fx('chloe'))),
  '1', 'and the couple still is');

select is(pg_temp.wrote('neighbour', format('update public.profiles set relationship = ''other'' where id = %L', pg_temp.fx('chloe'))), '0',
  'a member can''t change the relationship of someone in another household');
select is(pg_temp.join_as('join_unsaid', null), '1', 'an installed app joins with no relationship');
select is((select relationship from public.profiles where id = pg_temp.fx('join_unsaid')), 'primary', 'and is stored as Primary, as before');

-- ── A church admin changes the relationship of a person with an account ─────
select is(pg_temp.wrote('admin', format('update public.profiles set relationship = ''child'' where id = %L', pg_temp.fx('join_unsaid'))), '1',
  'a church admin changes them from Primary to Child');
select is(pg_temp.read_as('join_unsaid', 'select public.is_household_manager()::text'), 'false', 'who then can''t change the household');
select is(pg_temp.wrote('admin', format('update public.profiles set relationship = ''primary'' where id = %L', pg_temp.fx('join_unsaid'))), '1',
  'and back to Primary');
select is(pg_temp.read_as('join_unsaid', 'select public.is_household_manager()::text'), 'true', 'who then can');

-- ── Who can mark a listing as an adult's ────────────────────────────────────
insert into public.family_members (id, org_id, family_id, first_name, preferred_name, relationship)
  values (pg_temp.fx('kit'), pg_temp.fx('org'), pg_temp.fx('house'), 'Christopher', 'Kit', 'child');
select is(pg_temp.wrote(k, format('update public.family_members set listed_as_adult = true where id = %L', pg_temp.fx('kit'))), '42501',
  k || ' can''t mark a listing as an adult''s')
  from unnest(array['henry', 'chloe', 'admin']) k;
select is(pg_temp.wrote('henry', format(
    'insert into public.family_members (family_id, first_name, relationship, listed_as_adult) values (%L, ''Pat'', ''child'', true)', pg_temp.fx('house'))),
  '42501', 'or list someone new as one');
select is(pg_temp.served(format($q$insert into public.family_members
    (id, org_id, family_id, first_name, preferred_name, relationship, birth_year, listed_as_adult)
    values (%L, %L, %L, 'Skylar', 'Sky', 'child', 1985, true)$q$, pg_temp.fx('sky'), pg_temp.fx('org'), pg_temp.fx('house'))), 'ok',
  'the church admin''s invite lists an adult as Child on the service role');
select is(pg_temp.wrote('henry', format('update public.family_members set listed_as_adult = false where id = %L', pg_temp.fx('sky'))), '42501',
  'and the household can''t unmark them');

-- ── What the mark keeps ─────────────────────────────────────────────────────
select is((select birth_year::int from public.family_members where id = pg_temp.fx('sky')), 1985, 'their birth year is stored');
select is(pg_temp.admin_invite('sky', gen_random_uuid()), 'ok', 'a church admin''s invite works for a Child it listed');
select is(pg_temp.relabel('henry', 'sky', k), '1', 'the household changes them to ' || k)
  from unnest(array['spouse', 'parent', 'sibling', 'other', 'child']) k;
select is(pg_temp.open_invites('sky'), 1::bigint, 'back at Child, the invite is still there');
select is((select status from public.access_requests where email = 'sky@invited.example.test'), 'approved', 'and so is its setup link');
select is((select birth_year::int from public.family_members where id = pg_temp.fx('sky')), 1985, 'and their birth year');
select is(pg_temp.wrote('henry', format('update public.family_members set birth_year = 1986 where id = %L', pg_temp.fx('sky'))), '1',
  'which the household can still change');
select is((select birth_year::int from public.family_members where id = pg_temp.fx('sky')), 1986, 'and it is stored');
select is(pg_temp.wrote('henry', format(
    'insert into public.family_invites (family_id, family_member_id, invite_email, created_by) values (%L, %L, ''sky.again@invited.example.test'', %L)',
    pg_temp.fx('house'), pg_temp.fx('sky'), pg_temp.fx('henry'))), '1', 'the household can invite them again as Child');
select is(pg_temp.wrote('henry', format(
    'insert into public.family_invites (family_id, family_member_id, invite_email, created_by) values (%L, %L, ''kit@invited.example.test'', %L)',
    pg_temp.fx('house'), pg_temp.fx('kit'), pg_temp.fx('henry'))), 'HP002', 'but not a child they listed themselves');
select is((public.family_members_retire_child_details() ->> 'child_birth_year')::int, 0, 'a clean-up of children''s details leaves them alone');

create function pg_temp.entry(_listing text) returns jsonb language sql as $$
  select pg_temp.read_as('henry', format(
    'select p::text from jsonb_array_elements(public.family_directory_people(%L)) p where p ->> ''id'' = %L',
    pg_temp.fx('house'), pg_temp.fx(_listing)))::jsonb;
$$;
select is(pg_temp.entry('sky') ->> 'first_name', 'Skylar', 'the directory has their first name, as for any adult');
select is(pg_temp.entry('sky') -> 'listed_as_adult', 'true'::jsonb, 'and says they are an adult');
select is(pg_temp.entry('kit') ->> 'first_name', 'Kit', 'a child without an account is still read by preferred name only');
select is(pg_temp.entry('kit') -> 'listed_as_adult', 'false'::jsonb, 'and isn''t marked');

-- ── A household's own invite is still withdrawn ─────────────────────────────
insert into public.family_members (id, org_id, family_id, first_name, relationship, birth_year)
  select pg_temp.fx(k), pg_temp.fx('org'), pg_temp.fx('house'), k, 'other', 1990 from unnest(array['early', 'own', 'late', 'slow', 'quick', 'taken']) k;
select is(pg_temp.wrote('henry', format(
    'insert into public.family_invites (family_id, family_member_id, invite_email, created_by) values (%L, %L, ''own@invited.example.test'', %L)',
    pg_temp.fx('house'), pg_temp.fx('own'), pg_temp.fx('henry'))), '1', 'the household invites an adult they listed');

-- ── The one-time marking of earlier invites ─────────────────────────────────
-- Early: a church admin's invite from before the mark existed.
select is(pg_temp.admin_invite('early', gen_random_uuid(), now() - interval '3 days'), 'ok', 'an earlier church admin''s invite');
-- Late: invited by the household, asked for two days later and approved at once.
insert into public.family_invites (org_id, family_id, family_member_id, invite_email, token, created_by, created_at)
  select pg_temp.fx('org'), pg_temp.fx('house'), pg_temp.fx(k), k || '@invited.example.test', gen_random_uuid(), pg_temp.fx('henry'), now() - interval '5 days'
  from unnest(array['late', 'slow']) k;
insert into public.access_requests (org_id, name, email, status, invite_token, reviewed_by, reviewed_at, created_at)
  select i.org_id, 'late', i.invite_email, 'approved', i.token, pg_temp.fx('admin'), now() - interval '3 days', now() - interval '3 days'
  from public.family_invites i where i.family_member_id = pg_temp.fx('late');
-- Slow: asked for within the minute, approved the next day.
insert into public.access_requests (org_id, name, email, status, invite_token, reviewed_by, reviewed_at, created_at)
  select i.org_id, 'slow', i.invite_email, 'approved', i.token, pg_temp.fx('admin'), now() - interval '4 days', i.created_at + interval '30 seconds'
  from public.family_invites i where i.family_member_id = pg_temp.fx('slow');
-- Quick: invited, asked for and approved by one church admin within a minute, with an approval's 7-day link.
insert into public.family_invites (org_id, family_id, family_member_id, invite_email, token, created_by, created_at)
  select pg_temp.fx('org'), pg_temp.fx('house'), pg_temp.fx('quick'), 'quick@invited.example.test', gen_random_uuid(), pg_temp.fx('admin'), now() - interval '40 seconds';
insert into public.access_requests (org_id, name, email, status, invite_token, signup_token, token_expires_at, reviewed_by, reviewed_at, created_at)
  select i.org_id, 'quick', i.invite_email, 'approved', i.token, 'quick-setup', now() + interval '168 hours', pg_temp.fx('admin'), now(), now() - interval '20 seconds'
  from public.family_invites i where i.family_member_id = pg_temp.fx('quick');
select public.mark_invited_listings_as_adult();
select is(
  (select string_agg(x.key, ',' order by x.key) from public.family_members m join fx x on x.id = m.id where m.listed_as_adult),
  'early,sky', 'marks the listing a church admin''s invite wrote, and none a household''s invite is for');
select is(public.mark_invited_listings_as_adult(), 0, 'and has nothing left to mark');
select is(
  (select string_agg(r, ',') from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.mark_invited_listings_as_adult()', 'execute')),
  null, 'no role the API can reach can run it');

select is(pg_temp.relabel('henry', 'own', 'child'), '1', 'the household changes the adult it invited itself to Child');
select is(pg_temp.open_invites('own') || '/' || coalesce((select birth_year from public.family_members where id = pg_temp.fx('own'))::text, 'none'),
  '0/none', 'which withdraws the invite and deletes the birth year, as before');

select * from finish();
rollback;
