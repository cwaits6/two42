-- Gender, title and suffix on profiles, a child's graduation year on
-- family_members, and a work email, website, social profiles and how to say a
-- name on profiles: the checks each column refuses, the column grants, the read
-- paths that carry them, that a child's grade reaches only someone who can
-- already see the household, and that another church reads none of them.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/profile_fields_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

create function pg_temp.as_text(_actor uuid, _query text) returns text
  language plpgsql as $$
declare _result text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _actor, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  set local role authenticated;
  execute _query into _result;
  reset role;
  return _result;
end $$;

-- 'ok' for a write that ran, else the SQLSTATE it raised.
create function pg_temp.writes(_query text) returns text
  language plpgsql as $$
begin
  execute _query;
  return 'ok';
exception when others then
  return sqlstate;
end $$;

-- Rows an authenticated person's own write reached: a policy that filters a
-- write out raises nothing, so the count is the proof.
create function pg_temp.rows_as(_actor uuid, _query text) returns int
  language plpgsql as $$
declare _count int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', _actor, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
  set local role authenticated;
  execute _query;
  get diagnostics _count = row_count;
  reset role;
  return _count;
end $$;

create function pg_temp.id(_name text) returns uuid
  language sql as $$ select current_setting('pf.' || _name)::uuid $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
do $$
declare
  org_a uuid; org_b uuid;
  owner_a uuid := gen_random_uuid(); owner_b uuid := gen_random_uuid();
  parent uuid := gen_random_uuid(); sharer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid(); b_member uuid := gen_random_uuid();
  grp uuid; fam uuid; kid uuid;
begin
  org_a := public.provision_organization('Profile Fields Org A', 'owner-a@profile-fields.example.test');
  org_b := public.provision_organization('Profile Fields Org B', 'owner-b@profile-fields.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Parent', 'parent@profile-fields.example.test', 'approved'),
    (org_a, 'Sharer', 'sharer@profile-fields.example.test', 'approved'),
    (org_a, 'Outsider', 'outsider@profile-fields.example.test', 'approved'),
    (org_b, 'B Member', 'b-member@profile-fields.example.test', 'approved');

  insert into auth.users (id, email) values
    (owner_a, 'owner-a@profile-fields.example.test'),
    (owner_b, 'owner-b@profile-fields.example.test'),
    (parent, 'parent@profile-fields.example.test'),
    (sharer, 'sharer@profile-fields.example.test'),
    (outsider, 'outsider@profile-fields.example.test'),
    (b_member, 'b-member@profile-fields.example.test');

  insert into public.family_units (org_id, family_name) values (org_a, 'Fieldton') returning id into fam;
  update public.profiles
     set family_id = fam, relationship = 'primary', first_name = 'Bill', last_name = 'Fieldton',
         gender = 'male', title = 'Dr.', suffix = 'Jr.'
   where id = parent;

  insert into public.groups (org_id, name) values (org_a, 'Shared') returning id into grp;
  delete from public.group_members where org_id = org_a;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp, parent, 'member'),
    (org_a, grp, sharer, 'member');

  -- A birth year on a child without an account is cleared by its trigger.
  insert into public.family_members (org_id, family_id, first_name, relationship, birth_year, graduation_year)
    values (org_a, fam, 'Kit', 'child', 2016, 2035) returning id into kid;

  perform set_config('pf.org_a', org_a::text, true);
  perform set_config('pf.parent', parent::text, true);
  perform set_config('pf.sharer', sharer::text, true);
  perform set_config('pf.outsider', outsider::text, true);
  perform set_config('pf.b_member', b_member::text, true);
  perform set_config('pf.fam', fam::text, true);
  perform set_config('pf.kid', kid::text, true);
  perform set_config('pf.grp', grp::text, true);
end $$;

update public.organizations set directory_visibility = 'shared_groups' where id = pg_temp.id('org_a');

-- ── The checks ──────────────────────────────────────────────────────────────
select is(pg_temp.writes(format($q$update public.profiles set gender = 'other' where id = %L$q$, pg_temp.id('parent'))),
  '23514', 'gender is male or female only');
select is(pg_temp.writes(format($q$update public.profiles set gender = 'female' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'gender takes female');
select is(pg_temp.writes(format($q$update public.profiles set gender = null where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'gender clears to null');
select is(pg_temp.writes(format($q$update public.profiles set title = %L where id = %L$q$, repeat('t', 41), pg_temp.id('sharer'))),
  '23514', 'a title is 40 characters or fewer');
select is(pg_temp.writes(format($q$update public.profiles set title = %L where id = %L$q$, repeat('t', 40), pg_temp.id('sharer'))),
  'ok', 'a title of 40 characters is kept');
select is(pg_temp.writes(format($q$update public.profiles set title = '' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'an empty title is null, not empty text');
select is(pg_temp.writes(format($q$update public.profiles set title = ' Dr.' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a title is stored trimmed');
select is(pg_temp.writes(format($q$update public.profiles set suffix = %L where id = %L$q$, repeat('s', 21), pg_temp.id('sharer'))),
  '23514', 'a suffix is 20 characters or fewer');
select is(pg_temp.writes(format($q$update public.profiles set suffix = 'III ' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a suffix is stored trimmed');
select is(pg_temp.writes(format($q$update public.profiles set suffix = 'III' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'a suffix is kept');
select is(pg_temp.writes(format($q$update public.family_members set graduation_year = 1999 where id = %L$q$, pg_temp.id('kid'))),
  '23514', 'a graduation year is 2000 or later');
select is(pg_temp.writes(format($q$update public.family_members set graduation_year = 2101 where id = %L$q$, pg_temp.id('kid'))),
  '23514', 'a graduation year is 2100 or earlier');

select is(
  (select concat_ws('|', coalesce(birth_year::text, '-'), graduation_year::text) from public.family_members where id = pg_temp.id('kid')),
  '-|2035', 'a child without an account keeps a graduation year and never a birth year');

-- ── Grants ──────────────────────────────────────────────────────────────────
select ok(has_column_privilege('authenticated', 'public.profiles', c, 'select'), 'authenticated reads profiles.' || c)
from unnest(array['gender', 'title', 'suffix']) c;
select ok(not has_column_privilege('authenticated', 'public.profiles', 'email', 'select'),
  'profiles.email stays without a column grant');

-- ── Read paths ──────────────────────────────────────────────────────────────
select hasnt_column('public', 'profiles_directory', 'title', 'the directory never carries a title');
select hasnt_column('public', 'families_directory_full', 'graduation_year', 'the grade is inside the household people, not a column');
select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select concat_ws('|', suffix, gender) from public.profiles_directory where id = %L$q$, pg_temp.id('parent'))),
  'Jr.|male', 'a member sharing a group reads the suffix and gender from the directory');
select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select m->>'suffix' from public.families_directory_full f, jsonb_array_elements(f.members) m
        where f.id = %L and m->>'id' = %L$q$, pg_temp.id('fam'), pg_temp.id('parent'))),
  'Jr.', 'the household''s people with an account carry their suffix');
select has_column('public', 'prayer_wall', 'suffix', 'prayer_wall carries the author''s suffix');
select is(
  (select pg_get_function_result('public.pending_group_join_requests(uuid)'::regprocedure)),
  'TABLE(id uuid, created_at timestamp with time zone, first_name text, last_name text, preferred_name text, email text, suffix text, from_invite boolean)',
  'pending_group_join_requests() keeps the suffix after email, ahead of from_invite');
select ok(not has_function_privilege('anon', 'public.pending_group_join_requests(uuid)', 'execute'),
  'anon still cannot run pending_group_join_requests()');
select ok(has_function_privilege('authenticated', 'public.pending_group_join_requests(uuid)', 'execute'),
  'authenticated still runs pending_group_join_requests()');
select is_definer('public', 'pending_group_join_requests', array['uuid'], 'pending_group_join_requests() stays SECURITY DEFINER');

-- ── A child's grade reaches only someone who can see the household ──────────
select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select p->>'graduation_year' from public.families_directory_full f, jsonb_array_elements(f.family_members_list) p
        where f.id = %L and p->>'id' = %L$q$, pg_temp.id('fam'), pg_temp.id('kid'))),
  '2035', 'a member sharing a group reads the child''s graduation year');
select is(
  pg_temp.as_text(pg_temp.id('outsider'), format(
    'select count(*)::text from public.families_directory_full where id = %L', pg_temp.id('fam'))),
  '0', 'a member of the church sharing no group gets no household row');
select is(
  pg_temp.as_text(pg_temp.id('outsider'), format(
    'select public.family_directory_people(%L)::text', pg_temp.id('fam'))),
  '[]', 'a direct call gives them none of the household''s people');
select is(
  pg_temp.as_text(pg_temp.id('outsider'), format(
    'select count(*)::text from public.family_members where id = %L', pg_temp.id('kid'))),
  '0', 'nor does the table');
select is(
  pg_temp.as_text(pg_temp.id('b_member'), format(
    'select public.family_directory_people(%L)::text', pg_temp.id('fam'))),
  '[]', 'another church''s member gets none of them');

-- ── Work email, website, social profiles, how to say a name ────────────────
update public.profiles
   set phonetic_first_name = 'BILL', phonetic_last_name = 'FEELD-tun',
       work_email = 'bill@work.example.test',
       website_url = 'https://fieldton.example.test/shop', website_kind = 'business',
       social_profiles = '{"pinterest": "bill_f", "facebook": "bill.fieldton", "instagram": "bill.f", "linkedin": "bill-fieldton",
                          "x": "bill_f", "youtube": "BillF", "tiktok": "bill.f", "threads": "bill.f", "snapchat": "bill-f"}'
 where id = pg_temp.id('parent');

select is(pg_temp.writes(format($q$update public.profiles set website_url = 'http://example.test' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a website must be https');
select is(pg_temp.writes(format($q$update public.profiles set website_url = 'https://exa mple.test' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a website has no spaces');
select is(pg_temp.writes(format($q$update public.profiles set website_url = 'javascript:alert(1)' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a website is never another scheme');
select is(pg_temp.writes(format($q$update public.profiles set website_url = 'https://sharer.example.test/about?x=1' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'an https website is kept');
select is(pg_temp.writes(format($q$update public.profiles set website_url = 'https://sharer.example.test:99999/' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a website port is at most 65535');
select is(pg_temp.writes(format($q$update public.profiles set website_url = 'https://sharer.example.test:8443/about' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'a website with a valid port is kept');
select is(pg_temp.writes(format($q$update public.profiles set website_kind = 'business' where id = %L$q$, pg_temp.id('outsider'))),
  '23514', 'Shown as needs a website');
select is(pg_temp.writes(format($q$update public.profiles set website_kind = 'shop' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'Shown as is website or business');
select is(pg_temp.writes(format($q$update public.profiles set work_email = 'nope' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a work email is an address');
select is(pg_temp.writes(format($q$update public.profiles set work_email = 'sharer@work.example.test' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'a work email is kept');
select is(pg_temp.writes(format($q$update public.profiles set phonetic_first_name = ' shi-VAWN' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'how to say a name is stored trimmed');
select is(pg_temp.writes(format($q$update public.profiles set phonetic_last_name = '' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'an empty half of how to say a name is null, not empty text');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"myspace": "tom"}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile is on one of the nine services');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"facebook": "evil.example/x"}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile username holds no slash');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"x": "https://evil.example"}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile is never a link');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"instagram": "a@b"}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile username holds no @');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"instagram": ".."}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile username is not only dots');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '"bill"' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'social profiles are an object');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'no social profiles is null, not an empty object');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"x": 5}' where id = %L$q$, pg_temp.id('sharer'))),
  '23514', 'a social profile username is text');
select is(pg_temp.writes(format($q$update public.profiles set social_profiles = '{"x": "sharer_x"}' where id = %L$q$, pg_temp.id('sharer'))),
  'ok', 'a social profile username is kept');

select ok(has_column_privilege('authenticated', 'public.profiles', c, 'select'), 'authenticated reads profiles.' || c)
from unnest(array['phonetic_first_name', 'phonetic_last_name', 'work_email', 'website_url', 'website_kind', 'social_profiles']) c;

select is(
  pg_temp.rows_as(pg_temp.id('sharer'), format(
    $q$update public.profiles set phonetic_first_name = 'SHARE-er', work_email = null, website_url = null,
         website_kind = null, social_profiles = null where id = %L$q$, pg_temp.id('sharer'))),
  1, 'a member changes and removes their own details');

select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select concat_ws('|', phonetic_first_name, phonetic_last_name, work_email, website_url, website_kind)
         from public.profiles_directory where id = %L$q$, pg_temp.id('parent'))),
  'BILL|FEELD-tun|bill@work.example.test|https://fieldton.example.test/shop|business',
  'a member sharing a group reads how to say the name, the work email and the website from the directory');
select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select string_agg(s->>'name' || '=' || (s->>'url'), ' ' order by ord)
         from public.profiles_directory d, jsonb_array_elements(d.social_profiles) with ordinality as e(s, ord)
        where d.id = %L$q$, pg_temp.id('parent'))),
  'Facebook=https://www.facebook.com/bill.fieldton Instagram=https://www.instagram.com/bill.f '
  'LinkedIn=https://www.linkedin.com/in/bill-fieldton X=https://x.com/bill_f YouTube=https://www.youtube.com/@BillF '
  'TikTok=https://www.tiktok.com/@bill.f Threads=https://www.threads.com/@bill.f Snapchat=https://www.snapchat.com/add/bill-f '
  'Pinterest=https://www.pinterest.com/bill_f',
  'the directory builds each link on the service''s own domain, spelled as the service spells it, in the fixed order');
select is(
  pg_temp.as_text(pg_temp.id('sharer'), format(
    $q$select social_profiles::text from public.profiles_directory where id = %L$q$, pg_temp.id('sharer'))),
  '[]', 'no social profiles read as an empty list');
select is(
  pg_temp.as_text(pg_temp.id('b_member'), format(
    $q$select count(*)::text from public.profiles where id = %L and work_email is not null$q$, pg_temp.id('parent'))),
  '0', 'another church''s member reads none of them from the table');
select is(
  pg_temp.as_text(pg_temp.id('b_member'), format(
    $q$select count(*)::text from public.profiles_directory where id = %L$q$, pg_temp.id('parent'))),
  '0', 'nor from the directory');

select * from finish();
rollback;
