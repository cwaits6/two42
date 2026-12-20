-- Group invites suite: the group_invites and group_invite_uses tables, who
-- may mint and revoke a link, the group_invite_redeem() new-person path,
-- the handle_new_user() enrolment it feeds, and the group_invite_join()
-- member path across private, open and approval groups.
--
-- SECURITY DEFINER bypasses RLS, so the org checks inside the functions are
-- the tenant boundary on this surface and no lint sees them; this suite is
-- what pins them. Every "cannot" has a paired positive control so the suite
-- cannot go green by rejecting everything.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/group_invites_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A: owner_a is the founding admin and leads no group. A1 is public
-- under approval, led by leader_a1. A2 is public and open, led by
-- leader_a2. A3 is private, led by leader_a1 as well. member_a is a plain
-- member in no group; pending_a signed up and was demoted to pending. Org B:
-- its owner, who leads B1, and member_b in no group. Org C has exactly one
-- group and no invite, for the one-group fallback control. Users are
-- created before any group so the one-group enrolment never fires here.
do $$
declare
  org_a uuid;
  org_b uuid;
  org_c uuid;
  owner_a uuid := gen_random_uuid();
  leader_a1 uuid := gen_random_uuid();
  leader_a2 uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  pending_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  member_b uuid := gen_random_uuid();
  owner_c uuid := gen_random_uuid();
  grp_a1 uuid;
  grp_a2 uuid;
  grp_a3 uuid;
  grp_b1 uuid;
  grp_c1 uuid;
begin
  org_a := public.provision_organization('Group Invites Org A', 'owner-a@group-invites.example.test');
  org_b := public.provision_organization('Group Invites Org B', 'owner-b@group-invites.example.test');
  org_c := public.provision_organization('Group Invites Org C', 'owner-c@group-invites.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Leader A1', 'leader-a1@group-invites.example.test', 'approved'),
    (org_a, 'Leader A2', 'leader-a2@group-invites.example.test', 'approved'),
    (org_a, 'Member A', 'member-a@group-invites.example.test', 'approved'),
    (org_a, 'Pending A', 'pending-a@group-invites.example.test', 'approved'),
    (org_b, 'Member B', 'member-b@group-invites.example.test', 'approved');

  insert into auth.users (id, email) values
    (owner_a, 'owner-a@group-invites.example.test'),
    (leader_a1, 'leader-a1@group-invites.example.test'),
    (leader_a2, 'leader-a2@group-invites.example.test'),
    (member_a, 'member-a@group-invites.example.test'),
    (pending_a, 'pending-a@group-invites.example.test'),
    (owner_b, 'owner-b@group-invites.example.test'),
    (member_b, 'member-b@group-invites.example.test'),
    (owner_c, 'owner-c@group-invites.example.test');

  update public.profiles set role = 'pending' where id = pending_a;

  insert into public.groups (org_id, name, join_policy, is_private)
    values (org_a, 'A1', 'approval', false) returning id into grp_a1;
  insert into public.groups (org_id, name, join_policy, is_private)
    values (org_a, 'A2', 'open', false) returning id into grp_a2;
  insert into public.groups (org_id, name, join_policy, is_private)
    values (org_a, 'A3', 'approval', true) returning id into grp_a3;
  insert into public.groups (org_id, name)
    values (org_b, 'B1') returning id into grp_b1;
  insert into public.groups (org_id, name)
    values (org_c, 'C1') returning id into grp_c1;

  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_a1, leader_a1, 'leader'),
    (org_a, grp_a2, leader_a2, 'leader'),
    (org_a, grp_a3, leader_a1, 'leader'),
    (org_b, grp_b1, owner_b, 'leader');

  perform set_config('gi.org_a', org_a::text, true);
  perform set_config('gi.org_b', org_b::text, true);
  perform set_config('gi.org_c', org_c::text, true);
  perform set_config('gi.owner_a', owner_a::text, true);
  perform set_config('gi.leader_a1', leader_a1::text, true);
  perform set_config('gi.leader_a2', leader_a2::text, true);
  perform set_config('gi.member_a', member_a::text, true);
  perform set_config('gi.pending_a', pending_a::text, true);
  perform set_config('gi.owner_b', owner_b::text, true);
  perform set_config('gi.member_b', member_b::text, true);
  perform set_config('gi.grp_a1', grp_a1::text, true);
  perform set_config('gi.grp_a2', grp_a2::text, true);
  perform set_config('gi.grp_a3', grp_a3::text, true);
  perform set_config('gi.grp_b1', grp_b1::text, true);
  perform set_config('gi.grp_c1', grp_c1::text, true);
end $$;

select is(
  (select role from public.profiles where id = current_setting('gi.owner_a')::uuid),
  'admin', 'owner_a is the org A admin');
select is(
  (select count(*)::int from public.group_members where profile_id = current_setting('gi.owner_a')::uuid),
  0, 'owner_a leads no group, so every admin-path result below came through the admin arm');
select is(
  (select count(*)::int from public.groups where org_id = current_setting('gi.org_a')::uuid),
  3, 'org A has three groups, so the one-group signup enrolment cannot fire for it');

-- ── 1. Shape and grants ─────────────────────────────────────────────────────
select ok(
  (select pg_get_expr(d.adbin, d.adrelid) in ('app_current_org_id()', 'public.app_current_org_id()')
     from pg_catalog.pg_attrdef d
     join pg_catalog.pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
     where d.adrelid = 'public.group_invites'::regclass and a.attname = 'org_id'),
  'group_invites.org_id defaults to app_current_org_id()');
select col_not_null('public', 'group_invites', 'org_id', 'group_invites.org_id is NOT NULL');
select ok(
  (select pg_get_expr(d.adbin, d.adrelid) in ('app_current_org_id()', 'public.app_current_org_id()')
     from pg_catalog.pg_attrdef d
     join pg_catalog.pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
     where d.adrelid = 'public.group_invite_uses'::regclass and a.attname = 'org_id'),
  'group_invite_uses.org_id defaults to app_current_org_id()');
select col_not_null('public', 'group_invite_uses', 'org_id', 'group_invite_uses.org_id is NOT NULL');
select col_is_null('public', 'group_invites', 'expires_at', 'expires_at is nullable: no expiry unless set');
select col_is_null('public', 'group_invites', 'max_uses', 'max_uses is nullable: unlimited unless set');
select throws_ok(
  format($q$ insert into public.group_invites (org_id, group_id, max_uses) values (%L, %L, 0) $q$,
    current_setting('gi.org_a'), current_setting('gi.grp_a1')),
  '23514', null, 'max_uses refuses zero');
select is(
  (select count(*)::int from unnest(array[
      'group_invites_group_id_fkey',
      'group_invite_uses_invite_id_fkey',
      'group_invite_uses_profile_id_fkey',
      'group_invite_uses_access_request_id_fkey',
      'access_requests_group_id_fkey',
      'access_requests_group_invite_id_fkey']) as c(name)
   where exists (
     select 1 from pg_constraint con
     where con.conname = c.name and con.contype = 'f'
       and exists (
         select 1 from unnest(con.conkey) k(attnum)
         join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
         where a.attname = 'org_id'))),
  6, 'every FK out of the invite tables and the two new access_requests FKs is composite on org_id');
select is(
  (select count(*)::int from pg_constraint con
   where con.conname in ('access_requests_group_id_fkey', 'access_requests_group_invite_id_fkey',
                         'group_invite_uses_profile_id_fkey', 'group_invite_uses_access_request_id_fkey')
     and con.confdeltype = 'n'
     and cardinality(con.confdelsetcols) = 1
     and not exists (
       select 1 from pg_attribute a
       where a.attrelid = con.conrelid and a.attname = 'org_id' and a.attnum = any (con.confdelsetcols))),
  4, 'every SET NULL names a single column list that spares org_id');
select has_unique('public', 'access_requests', 'access_requests carries a unique for the composite parent key');
select is(
  (select count(*)::int from pg_catalog.pg_policies
     where schemaname = 'public' and tablename in ('group_invites', 'group_invite_uses')
       and permissive = 'RESTRICTIVE'),
  2, 'each invite table carries exactly one restrictive isolation policy');
select is(
  (select coalesce(array_agg(cmd order by cmd), '{}') from pg_catalog.pg_policies
     where schemaname = 'public' and tablename = 'group_invites' and permissive = 'PERMISSIVE'),
  array['INSERT', 'SELECT', 'UPDATE', 'UPDATE'],
  'group_invites has SELECT, INSERT and two UPDATE policies (revoke, change approval) and no DELETE');
select is(
  (select coalesce(array_agg(cmd order by cmd), '{}') from pg_catalog.pg_policies
     where schemaname = 'public' and tablename = 'group_invite_uses' and permissive = 'PERMISSIVE'),
  array['SELECT'], 'the only permissive policy on group_invite_uses is the SELECT');

select ok(
  not has_any_column_privilege('anon', 'public.group_invites', 'select')
  and not has_table_privilege('anon', 'public.group_invites', 'insert')
  and not has_table_privilege('anon', 'public.group_invites', 'update')
  and not has_table_privilege('anon', 'public.group_invites', 'delete'),
  'anon holds no privilege on group_invites');
select ok(
  not has_any_column_privilege('anon', 'public.group_invite_uses', 'select')
  and not has_table_privilege('anon', 'public.group_invite_uses', 'insert'),
  'anon holds no privilege on group_invite_uses');
select ok(
  has_table_privilege('authenticated', 'public.group_invites', 'select')
  and has_table_privilege('authenticated', 'public.group_invites', 'insert'),
  'positive control: authenticated holds SELECT and INSERT on group_invites');
select ok(
  not has_table_privilege('authenticated', 'public.group_invites', 'update')
  and has_column_privilege('authenticated', 'public.group_invites', 'revoked_at', 'update')
  and not has_column_privilege('authenticated', 'public.group_invites', 'max_uses', 'update')
  and not has_column_privilege('authenticated', 'public.group_invites', 'expires_at', 'update')
  and not has_column_privilege('authenticated', 'public.group_invites', 'group_id', 'update'),
  'authenticated may UPDATE group_invites.revoked_at and no other column');
select ok(
  not has_table_privilege('authenticated', 'public.group_invites', 'delete'),
  'authenticated holds no DELETE on group_invites');
select ok(
  not has_table_privilege('authenticated', 'public.group_invite_uses', 'insert')
  and not has_table_privilege('authenticated', 'public.group_invite_uses', 'update')
  and not has_table_privilege('authenticated', 'public.group_invite_uses', 'delete'),
  'authenticated holds no INSERT, UPDATE or DELETE on group_invite_uses');

select has_function('public', 'group_invite_redeem', array['uuid', 'text', 'text', 'text', 'timestamp with time zone'],
  'group_invite_redeem(uuid, text, text, text, timestamptz) exists');
select has_function('public', 'group_invite_join', array['uuid'], 'group_invite_join(uuid) exists');
select is_definer('public', 'group_invite_redeem', array['uuid', 'text', 'text', 'text', 'timestamp with time zone'],
  'group_invite_redeem() is SECURITY DEFINER');
select is_definer('public', 'group_invite_join', array['uuid'], 'group_invite_join() is SECURITY DEFINER');
select ok(
  not has_function_privilege('anon', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute'),
  'neither anon nor authenticated can execute group_invite_redeem()');
select ok(
  has_function_privilege('service_role', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute'),
  'positive control: service_role can execute group_invite_redeem()');
select ok(
  not has_function_privilege('anon', 'public.group_invite_join(uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.group_invite_join(uuid)', 'execute'),
  'neither anon nor service_role can execute group_invite_join()');
select ok(
  has_function_privilege('authenticated', 'public.group_invite_join(uuid)', 'execute'),
  'authenticated can execute group_invite_join()');

-- ── 2. Who may mint, see and revoke a link ──────────────────────────────────
do $$
declare
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  member_a uuid := current_setting('gi.member_a')::uuid;
  owner_a uuid := current_setting('gi.owner_a')::uuid;
  owner_b uuid := current_setting('gi.owner_b')::uuid;
  link_a1 uuid; link_a2_admin uuid; token_a1 uuid;
  own_group_err text := 'none'; other_group_err text := 'none'; member_err text := 'none';
  forged_creator_err text := 'none'; pre_revoked_err text := 'none';
  leader_sees text; b_admin_sees bigint;
  revoke_rows int; unrevoke_err text := 'none'; max_uses_err text := 'none';
  member_reads bigint; uses_reads_b bigint;
begin
  set local role authenticated;
  perform set_config('request.headers', '{}', true);

  -- The leader of A1 mints a link for A1 (control), not for A2.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  begin
    insert into public.group_invites (group_id, created_by) values (grp_a1, leader_a1)
      returning id, token into link_a1, token_a1;
  exception when others then
    own_group_err := sqlstate;
  end;
  begin
    insert into public.group_invites (group_id, created_by) values (grp_a2, leader_a1);
  exception when others then
    other_group_err := sqlstate;
  end;
  begin
    insert into public.group_invites (group_id, created_by) values (grp_a1, owner_a);
  exception when others then
    forged_creator_err := sqlstate;
  end;
  begin
    insert into public.group_invites (group_id, created_by, revoked_at) values (grp_a1, leader_a1, now());
  exception when others then
    pre_revoked_err := sqlstate;
  end;

  -- A plain member mints nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', member_a)::text, true);
  begin
    insert into public.group_invites (group_id, created_by) values (grp_a1, member_a);
  exception when others then
    member_err := sqlstate;
  end;
  select count(*) into member_reads from public.group_invites;

  -- The org admin mints for a group they do not lead.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  insert into public.group_invites (group_id, created_by) values (grp_a2, owner_a)
    returning id into link_a2_admin;

  -- The leader of A1 sees A1's links and none of A2's.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  select string_agg(group_id::text, ',') into leader_sees from public.group_invites;

  -- Org B's admin sees nothing of org A's.
  perform set_config('request.jwt.claims', json_build_object('sub', owner_b)::text, true);
  select count(*) into b_admin_sees from public.group_invites;
  select count(*) into uses_reads_b from public.group_invite_uses;

  -- Revoke is a one-row update on revoked_at, and one-way.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  with r as (update public.group_invites set revoked_at = now() where id = link_a1 returning 1)
    select count(*) into revoke_rows from r;
  begin
    update public.group_invites set revoked_at = null where id = link_a1;
  exception when others then
    unrevoke_err := sqlstate;
  end;
  begin
    update public.group_invites set max_uses = 5 where id = link_a1;
  exception when others then
    max_uses_err := sqlstate;
  end;

  reset role;
  perform set_config('gi.link_a1', link_a1::text, true);
  perform set_config('gi.token_a1', token_a1::text, true);
  perform set_config('gi.link_a2_admin', link_a2_admin::text, true);
  perform set_config('gi.s2_own_group_err', own_group_err, true);
  perform set_config('gi.s2_other_group_err', other_group_err, true);
  perform set_config('gi.s2_forged_creator_err', forged_creator_err, true);
  perform set_config('gi.s2_pre_revoked_err', pre_revoked_err, true);
  perform set_config('gi.s2_member_err', member_err, true);
  perform set_config('gi.s2_member_reads', member_reads::text, true);
  perform set_config('gi.s2_leader_sees', coalesce(leader_sees, 'none'), true);
  perform set_config('gi.s2_b_admin_sees', b_admin_sees::text, true);
  perform set_config('gi.s2_uses_reads_b', uses_reads_b::text, true);
  perform set_config('gi.s2_revoke_rows', revoke_rows::text, true);
  perform set_config('gi.s2_unrevoke_err', unrevoke_err, true);
  perform set_config('gi.s2_max_uses_err', max_uses_err, true);
end $$;

select is(current_setting('gi.s2_own_group_err'), 'none',
  'positive control: the leader of A1 mints a link for A1');
select is(current_setting('gi.s2_other_group_err'), '42501',
  'the leader of A1 cannot mint a link for A2 (RLS 42501)');
select is(current_setting('gi.s2_forged_creator_err'), '42501',
  'a link whose created_by is not the caller is refused (RLS 42501)');
select is(current_setting('gi.s2_pre_revoked_err'), '42501',
  'a link cannot be minted already revoked (RLS 42501)');
select is(current_setting('gi.s2_member_err'), '42501',
  'a plain member cannot mint a link (RLS 42501)');
select is(current_setting('gi.s2_member_reads')::int, 0,
  'a plain member reads no links');
select is(current_setting('gi.s2_leader_sees'), current_setting('gi.grp_a1'),
  'the leader of A1 sees exactly A1''s link and not the admin''s A2 link');
select is(current_setting('gi.s2_b_admin_sees')::int, 0,
  'org B''s admin reads none of org A''s links');
select is(current_setting('gi.s2_uses_reads_b')::int, 0,
  'org B''s admin reads none of org A''s use rows');
select is(current_setting('gi.s2_revoke_rows')::int, 1,
  'the leader revokes their own link (one row)');
select is(current_setting('gi.s2_unrevoke_err'), '42501',
  'clearing revoked_at again fails the WITH CHECK: revoke is one-way (RLS 42501)');
select is(current_setting('gi.s2_max_uses_err'), '42501',
  'a leader cannot change max_uses after minting (column grant 42501)');
select ok(
  (select revoked_at is not null from public.group_invites where id = current_setting('gi.link_a1')::uuid),
  'and the link stays revoked');
select throws_ok(
  format($q$ insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome)
           values (%L, %L, %L, 'x@group-invites.example.test', 'accepted') $q$,
    current_setting('gi.org_a'), current_setting('gi.link_a1'), current_setting('gi.grp_a1')),
  '23514', null, 'outcome refuses a value outside signup_sent / joined / requested');
select throws_ok(
  format($q$ insert into public.group_invite_uses (org_id, invite_id, group_id, outcome)
           values (%L, %L, %L, 'signup_sent') $q$,
    current_setting('gi.org_a'), current_setting('gi.link_a1'), current_setting('gi.grp_a1')),
  '23514', null, 'a signup_sent use must carry the address it was sent to');

-- ── 3. The new-person path ──────────────────────────────────────────────────
-- A fresh link into A1 (org A has three groups, so enrolment must come from
-- the invite, never the one-group fallback).
do $$
declare
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  org_a uuid := current_setting('gi.org_a')::uuid;
  link uuid; tok uuid;
  r record;
  r2 record;
  newcomer uuid := gen_random_uuid();
  signed_in_err text := 'none';
  blank_err text := 'none';
  bad_email_err text := 'none';
begin
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a1, leader_a1)
    returning id, token into link, tok;

  -- The service role carries no principal; the earlier block's claims
  -- persist for the transaction, so clear them. Input validation and the
  -- signed-in guard run before any row is written. The guard is exercised
  -- with claims set but as the owner, since authenticated has no EXECUTE.
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  begin
    perform public.group_invite_redeem(tok, '', 'blank@group-invites.example.test', 'tok-blank', now() + interval '7 days');
  exception when others then
    blank_err := sqlstate;
  end;
  begin
    perform public.group_invite_redeem(tok, 'No At', 'not-an-email', 'tok-bad', now() + interval '7 days');
  exception when others then
    bad_email_err := sqlstate;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  begin
    perform public.group_invite_redeem(tok, 'Signed In', 'signed-in@group-invites.example.test', 'tok-signed', now() + interval '7 days');
  exception when others then
    signed_in_err := sqlstate;
  end;
  perform set_config('request.jwt.claims', '', true);

  -- The real redemption, as the service role would run it (no principal).
  select * into r from public.group_invite_redeem(
    tok, '  Newcomer One ', 'Newcomer-One@Group-Invites.example.test', 'tok-newcomer-1', now() + interval '7 days');
  -- The same address again: the token is refreshed, no second use.
  select * into r2 from public.group_invite_redeem(
    tok, 'Newcomer One', 'newcomer-one@group-invites.example.test', 'tok-newcomer-1b', now() + interval '7 days');

  -- The person signs up.
  insert into auth.users (id, email) values (newcomer, 'newcomer-one@group-invites.example.test');

  perform set_config('gi.link_new', link::text, true);
  perform set_config('gi.token_new', tok::text, true);
  perform set_config('gi.newcomer', newcomer::text, true);
  perform set_config('gi.s3_org', r.org_id::text, true);
  perform set_config('gi.s3_group', r.group_id::text, true);
  perform set_config('gi.s3_group_name', r.group_name, true);
  perform set_config('gi.s3_request', r.access_request_id::text, true);
  perform set_config('gi.s3_request_again', r2.access_request_id::text, true);
  perform set_config('gi.s3_signed_in_err', signed_in_err, true);
  perform set_config('gi.s3_blank_err', blank_err, true);
  perform set_config('gi.s3_bad_email_err', bad_email_err, true);
end $$;

select is(current_setting('gi.s3_blank_err'), 'GI002', 'a blank name is GI002');
select is(current_setting('gi.s3_bad_email_err'), 'GI002', 'an address without @ is GI002');
select is(current_setting('gi.s3_signed_in_err'), 'GI006', 'a signed-in caller on the new-person path is GI006');
select is(current_setting('gi.s3_org'), current_setting('gi.org_a'), 'redeem returns the invite''s org');
select is(current_setting('gi.s3_group'), current_setting('gi.grp_a1'), 'redeem returns the invite''s group');
select is(current_setting('gi.s3_group_name'), 'A1', 'redeem returns the group name');
select is(current_setting('gi.s3_request_again'), current_setting('gi.s3_request'),
  'a repeat submission by the same address refreshes the same access request');
select is(
  (select status || ':' || name || ':' || email || ':' || (reviewed_by = current_setting('gi.leader_a1')::uuid)::text
      || ':' || (group_id = current_setting('gi.grp_a1')::uuid)::text
      || ':' || (group_invite_id = current_setting('gi.link_new')::uuid)::text
      || ':' || signup_token || ':' || coalesce(approved_role, 'member-by-default')
     from public.access_requests where id = current_setting('gi.s3_request')::uuid),
  'approved:Newcomer One:newcomer-one@group-invites.example.test:true:true:true:tok-newcomer-1b:member-by-default',
  'the access request is approved, vouched by the link''s creator, names the group and link, carries the latest token, and lowers and trims the input');
select is(
  (select count(*)::int from public.group_invite_uses where invite_id = current_setting('gi.link_new')::uuid),
  1, 'two submissions by one address are one use');
select is(
  (select outcome || ':' || email || ':' || (access_request_id = current_setting('gi.s3_request')::uuid)::text
     from public.group_invite_uses where invite_id = current_setting('gi.link_new')::uuid),
  'signup_sent:newcomer-one@group-invites.example.test:true',
  'the use row records signup_sent, the lower-cased address and the request');
select is(
  (select role || ':' || (org_id = current_setting('gi.org_a')::uuid)::text
     from public.profiles where id = current_setting('gi.newcomer')::uuid),
  'member:true', 'the newcomer signs up as a member of org A');
select is(
  (select string_agg(group_id::text || ':' || role || ':' || coalesce(added_by::text, '-'), ',')
     from public.group_members where profile_id = current_setting('gi.newcomer')::uuid),
  current_setting('gi.grp_a1') || ':member:' || current_setting('gi.leader_a1'),
  'the newcomer lands in exactly the invite''s group, as a member, added by the link''s creator');
select is(
  (select profile_id from public.group_invite_uses where invite_id = current_setting('gi.link_new')::uuid),
  current_setting('gi.newcomer')::uuid, 'signup stamps the use row with the new profile');

-- Dead links, denied addresses and addresses that could never sign up.
do $$
declare
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  org_a uuid := current_setting('gi.org_a')::uuid;
  org_b uuid := current_setting('gi.org_b')::uuid;
  live_token uuid := current_setting('gi.token_new')::uuid;
  revoked_token uuid := (select token from public.group_invites where id = current_setting('gi.link_a1')::uuid);
  expired_token uuid; capped_token uuid;
  unknown_err text := 'none'; revoked_err text := 'none'; expired_err text := 'none';
  cap_first text := 'none'; cap_second_err text := 'none'; cap_resend text := 'none'; cap_uses bigint;
  has_profile_err text := 'none'; approved_elsewhere_err text := 'none'; invited_elsewhere_err text := 'none';
  denied_err text := 'none'; denied_status text;
  _family uuid; _fm uuid;
begin
  insert into public.group_invites (org_id, group_id, created_by, expires_at)
    values (org_a, grp_a1, leader_a1, now() - interval '1 minute') returning token into expired_token;
  insert into public.group_invites (org_id, group_id, created_by, max_uses)
    values (org_a, grp_a1, leader_a1, 1) returning token into capped_token;

  begin
    perform public.group_invite_redeem(gen_random_uuid(), 'Nobody', 'nobody@group-invites.example.test', 'tok-nobody', now() + interval '7 days');
  exception when others then unknown_err := sqlstate; end;
  begin
    perform public.group_invite_redeem(revoked_token, 'Late', 'late@group-invites.example.test', 'tok-late', now() + interval '7 days');
  exception when others then revoked_err := sqlstate; end;
  begin
    perform public.group_invite_redeem(expired_token, 'Later', 'later@group-invites.example.test', 'tok-later', now() + interval '7 days');
  exception when others then expired_err := sqlstate; end;

  -- A one-use link: the first address uses it, a second is refused, the
  -- first may still resend.
  begin
    perform public.group_invite_redeem(capped_token, 'First', 'first@group-invites.example.test', 'tok-first', now() + interval '7 days');
    cap_first := 'ok';
  exception when others then cap_first := sqlstate; end;
  begin
    perform public.group_invite_redeem(capped_token, 'Second', 'second@group-invites.example.test', 'tok-second', now() + interval '7 days');
  exception when others then cap_second_err := sqlstate; end;
  begin
    perform public.group_invite_redeem(capped_token, 'First', 'first@group-invites.example.test', 'tok-first-again', now() + interval '7 days');
    cap_resend := 'ok';
  exception when others then cap_resend := sqlstate; end;
  select count(*) into cap_uses from public.group_invite_uses u
    join public.group_invites gi on gi.id = u.invite_id where gi.token = capped_token;

  -- Addresses a setup link could never serve.
  begin
    perform public.group_invite_redeem(live_token, 'Already', 'leader-a1@group-invites.example.test', 'tok-already', now() + interval '7 days');
  exception when others then has_profile_err := sqlstate; end;
  insert into public.access_requests (org_id, name, email, status)
    values (org_b, 'Elsewhere', 'approved-elsewhere@group-invites.example.test', 'approved');
  begin
    perform public.group_invite_redeem(live_token, 'Elsewhere', 'approved-elsewhere@group-invites.example.test', 'tok-elsewhere', now() + interval '7 days');
  exception when others then approved_elsewhere_err := sqlstate; end;
  insert into public.family_units (org_id, family_name) values (org_b, 'B family') returning id into _family;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_b, _family, 'B spouse', 'spouse') returning id into _fm;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (org_b, _family, _fm, 'invited-elsewhere@group-invites.example.test');
  begin
    perform public.group_invite_redeem(live_token, 'Invited', 'invited-elsewhere@group-invites.example.test', 'tok-invited', now() + interval '7 days');
  exception when others then invited_elsewhere_err := sqlstate; end;

  -- An admin's denial beats a leader's link, and the row stays denied.
  insert into public.access_requests (org_id, name, email, status)
    values (org_a, 'Denied', 'denied@group-invites.example.test', 'denied');
  begin
    perform public.group_invite_redeem(live_token, 'Denied', 'denied@group-invites.example.test', 'tok-denied', now() + interval '7 days');
  exception when others then denied_err := sqlstate; end;
  select status into denied_status from public.access_requests
    where org_id = org_a and email = 'denied@group-invites.example.test';

  perform set_config('gi.s3b_unknown_err', unknown_err, true);
  perform set_config('gi.s3b_revoked_err', revoked_err, true);
  perform set_config('gi.s3b_expired_err', expired_err, true);
  perform set_config('gi.s3b_cap_first', cap_first, true);
  perform set_config('gi.s3b_cap_second_err', cap_second_err, true);
  perform set_config('gi.s3b_cap_resend', cap_resend, true);
  perform set_config('gi.s3b_cap_uses', cap_uses::text, true);
  perform set_config('gi.s3b_has_profile_err', has_profile_err, true);
  perform set_config('gi.s3b_approved_elsewhere_err', approved_elsewhere_err, true);
  perform set_config('gi.s3b_invited_elsewhere_err', invited_elsewhere_err, true);
  perform set_config('gi.s3b_denied_err', denied_err, true);
  perform set_config('gi.s3b_denied_status', denied_status, true);
end $$;

select is(current_setting('gi.s3b_unknown_err'), 'GI001', 'an unknown token is GI001');
select is(current_setting('gi.s3b_revoked_err'), 'GI001', 'a revoked link is GI001, the same code');
select is(current_setting('gi.s3b_expired_err'), 'GI001', 'an expired link is GI001, the same code');
select is(current_setting('gi.s3b_cap_first'), 'ok', 'positive control: the first address uses a one-use link');
select is(current_setting('gi.s3b_cap_second_err'), 'GI001', 'a second address on a used-up link is GI001');
select is(current_setting('gi.s3b_cap_resend'), 'ok', 'the first address can still resend on the used-up link');
select is(current_setting('gi.s3b_cap_uses')::int, 1, 'and the used-up link still holds one use');
select is(
  (select count(*)::int from public.access_requests where email = 'second@group-invites.example.test'),
  0, 'the refused second address left no access request behind');
select is(current_setting('gi.s3b_has_profile_err'), 'GI003', 'an address that already has an account is GI003');
select is(current_setting('gi.s3b_approved_elsewhere_err'), 'GI003', 'an address approved in another org is GI003');
select is(current_setting('gi.s3b_invited_elsewhere_err'), 'GI003', 'an address with an unclaimed family invite in another org is GI003');
select is(current_setting('gi.s3b_denied_err'), 'GI004', 'an address an admin denied is GI004');
select is(current_setting('gi.s3b_denied_status'), 'denied', 'and the denied row stays denied');

-- The one-group fallback still enrols a signup that came through no link.
do $$
declare
  u uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status)
    values (current_setting('gi.org_c')::uuid, 'Plain C', 'plain-c@group-invites.example.test', 'approved');
  insert into auth.users (id, email) values (u, 'plain-c@group-invites.example.test');
  perform set_config('gi.plain_c', u::text, true);
end $$;
select is(
  (select string_agg(group_id::text, ',') from public.group_members where profile_id = current_setting('gi.plain_c')::uuid),
  current_setting('gi.grp_c1'), 'regression control: a one-group org still enrols a plain approved signup');

-- ── 4. The member path ──────────────────────────────────────────────────────
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  grp_a3 uuid := current_setting('gi.grp_a3')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  leader_a2 uuid := current_setting('gi.leader_a2')::uuid;
  member_a uuid := current_setting('gi.member_a')::uuid;
  pending_a uuid := current_setting('gi.pending_a')::uuid;
  member_b uuid := current_setting('gi.member_b')::uuid;
  t_private uuid; t_open uuid; t_approval uuid; t_capped uuid;
  anon_err text := 'none'; pending_err text := 'none'; cross_org_err text := 'none'; revoked_err text := 'none';
  private_result text; private_again text; open_result text; approval_result text; approval_again text;
  capped_result text; capped_second_err text := 'none';
begin
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a3, leader_a1) returning token into t_private;
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a2, leader_a2) returning token into t_open;
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a1, leader_a1) returning token into t_approval;
  insert into public.group_invites (org_id, group_id, created_by, max_uses) values (org_a, grp_a2, leader_a2, 1) returning token into t_capped;

  -- No principal: GI006 before any lookup. Run as the owner, since anon
  -- has no EXECUTE (pinned above) and would stop at 42501 instead.
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  begin
    perform public.group_invite_join(t_open);
  exception when others then anon_err := sqlstate; end;

  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub', pending_a)::text, true);
  begin
    perform public.group_invite_join(t_open);
  exception when others then pending_err := sqlstate; end;

  perform set_config('request.jwt.claims', json_build_object('sub', member_b)::text, true);
  begin
    perform public.group_invite_join(t_open);
  exception when others then cross_org_err := sqlstate; end;

  perform set_config('request.jwt.claims', json_build_object('sub', member_a)::text, true);
  begin
    perform public.group_invite_join((select token from public.group_invites where id = current_setting('gi.link_a1')::uuid));
  exception when others then revoked_err := sqlstate; end;

  private_result := public.group_invite_join(t_private);
  private_again := public.group_invite_join(t_private);
  open_result := public.group_invite_join(t_open);
  approval_result := public.group_invite_join(t_approval);
  approval_again := public.group_invite_join(t_approval);

  -- A one-use link: the first member uses it, a second is refused.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  capped_result := public.group_invite_join(t_capped);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_a'))::text, true);
  begin
    perform public.group_invite_join(t_capped);
  exception when others then capped_second_err := sqlstate; end;

  reset role;
  perform set_config('gi.t_private', t_private::text, true);
  perform set_config('gi.t_open', t_open::text, true);
  perform set_config('gi.t_approval', t_approval::text, true);
  perform set_config('gi.t_capped', t_capped::text, true);
  perform set_config('gi.s4_anon_err', anon_err, true);
  perform set_config('gi.s4_pending_err', pending_err, true);
  perform set_config('gi.s4_cross_org_err', cross_org_err, true);
  perform set_config('gi.s4_revoked_err', revoked_err, true);
  perform set_config('gi.s4_private_result', private_result, true);
  perform set_config('gi.s4_private_again', private_again, true);
  perform set_config('gi.s4_open_result', open_result, true);
  perform set_config('gi.s4_approval_result', approval_result, true);
  perform set_config('gi.s4_approval_again', approval_again, true);
  perform set_config('gi.s4_capped_result', capped_result, true);
  perform set_config('gi.s4_capped_second_err', capped_second_err, true);
end $$;

select is(current_setting('gi.s4_anon_err'), 'GI006', 'an anonymous caller on the member path is GI006');
select is(current_setting('gi.s4_pending_err'), 'GI006', 'a pending-role caller is GI006');
select is(current_setting('gi.s4_cross_org_err'), 'GI001', 'an org B member with an org A token gets GI001, the same as a dead link');
select is(current_setting('gi.s4_revoked_err'), 'GI001', 'a revoked link is GI001 on the member path too');
select is(current_setting('gi.s4_private_result'), 'joined', 'a private group admits the member at once: the link is the approval');
select is(
  (select role || ':' || coalesce(added_by::text, '-') || ':' || (org_id = current_setting('gi.org_a')::uuid)::text
     from public.group_members
     where group_id = current_setting('gi.grp_a3')::uuid and profile_id = current_setting('gi.member_a')::uuid),
  'member:' || current_setting('gi.leader_a1') || ':true',
  'the private-group membership is a member row in org A, added by the link''s creator');
select is(current_setting('gi.s4_private_again'), 'already_member', 'following the same link again is already_member');
select is(current_setting('gi.s4_open_result'), 'joined', 'an open group joins at once through join_group_apply()');
select is(
  (select coalesce(added_by::text, '-') from public.group_members
     where group_id = current_setting('gi.grp_a2')::uuid and profile_id = current_setting('gi.member_a')::uuid),
  current_setting('gi.member_a'), 'the open-group membership carries the core''s added_by = the actor');
select is(current_setting('gi.s4_approval_result'), 'requested', 'an approval group files a request');
select is(current_setting('gi.s4_approval_again'), 'requested', 'following it again is still requested, not a duplicate');
select is(
  (select count(*)::int from public.group_join_requests
     where group_id = current_setting('gi.grp_a1')::uuid and profile_id = current_setting('gi.member_a')::uuid and status = 'pending'),
  1, 'exactly one pending join request was filed');
select is(
  (select string_agg(g.name || ':' || u.outcome || ':' || coalesce(u.email, '-'), ',' order by g.name)
     from public.group_invite_uses u
     join public.group_invites gi on gi.id = u.invite_id
     join public.groups g on g.id = gi.group_id and g.org_id = gi.org_id
     where u.profile_id = current_setting('gi.member_a')::uuid),
  'A1:requested:member-a@group-invites.example.test,'
    || 'A2:joined:member-a@group-invites.example.test,'
    || 'A3:joined:member-a@group-invites.example.test',
  'one use row per link for the member: requested, joined and joined, each with their address');
select is(
  (select count(*)::int from public.group_invite_uses u join public.group_invites gi on gi.id = u.invite_id
     where gi.token = current_setting('gi.t_private')::uuid),
  1, 'already_member wrote no second use row');
select is(current_setting('gi.s4_capped_result'), 'joined', 'positive control: the first member uses a one-use link');
select is(current_setting('gi.s4_capped_second_err'), 'GI001', 'a second member on a used-up link is GI001');
select is(
  (select count(*)::int from public.group_members
     where group_id = current_setting('gi.grp_a2')::uuid and profile_id = current_setting('gi.owner_a')::uuid),
  0, 'and the refused member was not enrolled');

-- ── 5. Cross-org floor on the tables ────────────────────────────────────────
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  owner_b uuid := current_setting('gi.owner_b')::uuid;
  mint_err text := 'none'; revoke_rows int;
begin
  set local role authenticated;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_b)::text, true);
  begin
    insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a1, owner_b);
  exception when others then mint_err := sqlstate; end;
  with r as (update public.group_invites set revoked_at = now() where org_id = org_a returning 1)
    select count(*) into revoke_rows from r;
  reset role;
  perform set_config('gi.s5_mint_err', mint_err, true);
  perform set_config('gi.s5_revoke_rows', revoke_rows::text, true);
end $$;

select is(current_setting('gi.s5_mint_err'), '42501', 'org B''s admin cannot mint a link into an org A group (RLS 42501)');
select is(current_setting('gi.s5_revoke_rows')::int, 0, 'org B''s admin revokes zero org A links');

-- ── 6. A revoked link admits nobody at signup ───────────────────────────────
-- The setup route checks the revoke before it creates the account; the
-- signup trigger is the check a revoke landing after that cannot slip past.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  leader_a2 uuid := current_setting('gi.leader_a2')::uuid;
  link uuid; tok uuid;
  only_revoked uuid := gen_random_uuid();
  also_approved uuid := gen_random_uuid();
  live_after uuid := gen_random_uuid();
  only_revoked_err text := 'none';
  two_orgs uuid := gen_random_uuid();
  two_orgs_err text := 'none';
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a2, leader_a2)
    returning id, token into link, tok;
  perform public.group_invite_redeem(tok, 'Only Revoked', 'only-revoked@group-invites.example.test', 'tok-only-revoked', now() + interval '7 days');
  perform public.group_invite_redeem(tok, 'Also Approved', 'also-approved@group-invites.example.test', 'tok-also-approved', now() + interval '7 days');
  insert into public.access_requests (org_id, name, email, status)
    values (org_a, 'Also Approved', 'also-approved@group-invites.example.test', 'approved');

  update public.group_invites set revoked_at = now() where id = link;

  begin
    insert into auth.users (id, email) values (only_revoked, 'only-revoked@group-invites.example.test');
  exception when others then only_revoked_err := sqlstate; end;
  insert into auth.users (id, email) values (also_approved, 'also-approved@group-invites.example.test');

  -- Positive control: a link that is not revoked still admits its person.
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a2, leader_a2)
    returning id, token into link, tok;
  perform public.group_invite_redeem(tok, 'Live After', 'live-after@group-invites.example.test', 'tok-live-after', now() + interval '7 days');
  insert into auth.users (id, email) values (live_after, 'live-after@group-invites.example.test');

  -- The same email approved in org B too: a signup created for org A must not
  -- land in org B once org A's link is revoked.
  insert into public.group_invites (org_id, group_id, created_by) values (org_a, grp_a2, leader_a2)
    returning id, token into link, tok;
  perform public.group_invite_redeem(tok, 'Two Orgs', 'two-orgs@group-invites.example.test', 'tok-two-orgs', now() + interval '7 days');
  insert into public.access_requests (org_id, name, email, status)
    values (current_setting('gi.org_b')::uuid, 'Two Orgs', 'two-orgs@group-invites.example.test', 'approved');
  update public.group_invites set revoked_at = now() where id = link;
  begin
    insert into auth.users (id, email, raw_app_meta_data)
      values (two_orgs, 'two-orgs@group-invites.example.test', jsonb_build_object('org_id', org_a));
  exception when others then two_orgs_err := sqlstate; end;

  perform set_config('gi.s6_two_orgs', two_orgs::text, true);
  perform set_config('gi.s6_two_orgs_err', two_orgs_err, true);
  perform set_config('gi.s6_only_revoked', only_revoked::text, true);
  perform set_config('gi.s6_only_revoked_err', only_revoked_err, true);
  perform set_config('gi.s6_also_approved', also_approved::text, true);
  perform set_config('gi.s6_live_after', live_after::text, true);
end $$;

select is(current_setting('gi.s6_only_revoked_err'), 'TN001',
  'signup from a revoked link''s only approval is refused like no approval at all (TN001)');
select is(
  (select count(*)::int from public.profiles where id = current_setting('gi.s6_only_revoked')::uuid),
  0, 'and no profile was written for them');
select is(
  (select org_id from public.profiles where id = current_setting('gi.s6_also_approved')::uuid),
  current_setting('gi.org_a')::uuid, 'a person approved another way still signs up');
select is(
  (select count(*)::int from public.group_members
     where group_id = current_setting('gi.grp_a2')::uuid and profile_id = current_setting('gi.s6_also_approved')::uuid),
  0, 'but is not enrolled in the revoked link''s group');
select is(
  (select count(*)::int from public.group_members
     where group_id = current_setting('gi.grp_a2')::uuid and profile_id = current_setting('gi.s6_live_after')::uuid),
  1, 'positive control: a link that is not revoked still enrols its person');

select is(current_setting('gi.s6_two_orgs_err'), 'TN001',
  'a signup created for org A is refused, not moved to org B, once org A''s link is revoked');
select is(
  (select count(*)::int from public.profiles where id = current_setting('gi.s6_two_orgs')::uuid),
  0, 'and no profile was written in either org');

-- ── 7. The one-group fallback never enrols through a revoked link ───────────
do $$
declare
  org_c uuid := current_setting('gi.org_c')::uuid;
  grp_c1 uuid := current_setting('gi.grp_c1')::uuid;
  owner_c uuid := (select id from public.profiles where email = 'owner-c@group-invites.example.test');
  link uuid; tok uuid;
  fallback_revoked uuid := gen_random_uuid();
  fallback_plain uuid := gen_random_uuid();
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  insert into public.group_invites (org_id, group_id, created_by) values (org_c, grp_c1, owner_c)
    returning id, token into link, tok;
  perform public.group_invite_redeem(tok, 'Fallback Revoked', 'fallback-revoked@group-invites.example.test', 'tok-fallback-revoked', now() + interval '7 days');
  insert into public.access_requests (org_id, name, email, status) values
    (org_c, 'Fallback Revoked', 'fallback-revoked@group-invites.example.test', 'approved'),
    (org_c, 'Fallback Plain', 'fallback-plain@group-invites.example.test', 'approved');
  update public.group_invites set revoked_at = now() where id = link;

  insert into auth.users (id, email) values
    (fallback_revoked, 'fallback-revoked@group-invites.example.test'),
    (fallback_plain, 'fallback-plain@group-invites.example.test');

  perform set_config('gi.s7_revoked', fallback_revoked::text, true);
  perform set_config('gi.s7_plain', fallback_plain::text, true);
end $$;

select is(
  (select count(*)::int from public.group_members where profile_id = current_setting('gi.s7_revoked')::uuid),
  0, 'the one-group fallback does not enrol a person into the group their link was revoked from');
select is(
  (select count(*)::int from public.group_members
     where group_id = current_setting('gi.grp_c1')::uuid and profile_id = current_setting('gi.s7_plain')::uuid),
  1, 'positive control: the one-group fallback still enrols an ordinary approved signup');

-- ── 8. Links that ask before letting people in ──────────────────────────────
-- manager_a holds the members permission in A1 without leading it; plain_a is
-- a member of org A in no group. Org A has three groups, so no signup below
-- can be enrolled by the one-group fallback.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  manager_a uuid := gen_random_uuid();
  plain_a uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Manager A', 'manager-a@group-invites.example.test', 'approved'),
    (org_a, 'Plain A', 'plain-a@group-invites.example.test', 'approved');
  insert into auth.users (id, email) values
    (manager_a, 'manager-a@group-invites.example.test'),
    (plain_a, 'plain-a@group-invites.example.test');
  insert into public.group_members (org_id, group_id, profile_id, role)
    values (org_a, grp_a1, manager_a, 'member');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by)
    values (org_a, grp_a1, manager_a, 'members', leader_a1);
  perform set_config('gi.manager_a', manager_a::text, true);
  perform set_config('gi.plain_a', plain_a::text, true);
end $$;

select col_not_null('public', 'group_invites', 'requires_approval', 'requires_approval is NOT NULL');
select col_default_is('public', 'group_invites', 'requires_approval', 'false',
  'requires_approval defaults to off, so new and existing links admit as before');
-- Scoped to this suite's churches: the shared local stack can hold gated
-- links made by other runs.
select is(
  (select count(*)::int from public.group_invites
   where requires_approval
     and org_id in (current_setting('gi.org_a')::uuid, current_setting('gi.org_b')::uuid)),
  0, 'every link made without the setting reads off');
select ok(has_column_privilege('authenticated', 'public.group_invites', 'requires_approval', 'UPDATE'),
  'authenticated may update requires_approval');
select ok(not has_column_privilege('authenticated', 'public.group_invites', 'max_uses', 'UPDATE'),
  'and still no other setting of a link');
select ok(
  has_function_privilege('authenticated', 'public.review_group_access_request(uuid, uuid, boolean)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.review_group_access_request(uuid, uuid, boolean)', 'EXECUTE')
  and not has_function_privilege('service_role', 'public.review_group_access_request(uuid, uuid, boolean)', 'EXECUTE'),
  'review_group_access_request: authenticated only');
select ok(
  has_function_privilege('authenticated', 'public.pending_group_access_requests(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.pending_group_access_requests(uuid)', 'EXECUTE'),
  'pending_group_access_requests: authenticated, not anon');
select ok(
  (select prosecdef and proconfig @> array['search_path=""']
     from pg_proc where oid = 'public.review_group_access_request(uuid, uuid, boolean)'::regprocedure),
  'review_group_access_request is SECURITY DEFINER with an empty search_path');

-- Who may turn it on and off.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  link uuid; tok uuid; made_on uuid;
  leader_rows int; manager_off_rows int; manager_rows int; plain_rows int;
  manager_off_value boolean; b_admin_rows int; other_leader_rows int;
  minted_on boolean;
  revoked_rows int; revoked_toggle_err text; unrevoke_err text;
begin
  set local role authenticated;
  perform set_config('request.headers', '{}', true);

  -- Made with it on.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  insert into public.group_invites (group_id, created_by, requires_approval) values (grp_a1, leader_a1, true)
    returning id into made_on;
  select requires_approval into minted_on from public.group_invites where id = made_on;

  insert into public.group_invites (group_id, created_by) values (grp_a1, leader_a1)
    returning id, token into link, tok;
  with u as (update public.group_invites set requires_approval = true where id = link returning 1)
    select count(*) into leader_rows from u;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.manager_a'))::text, true);
  with u as (update public.group_invites set requires_approval = false where id = link returning 1)
    select count(*) into manager_off_rows from u;
  select requires_approval into manager_off_value from public.group_invites where id = link;
  with u as (update public.group_invites set requires_approval = true where id = link returning 1)
    select count(*) into manager_rows from u;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.plain_a'))::text, true);
  with u as (update public.group_invites set requires_approval = false where id = link returning 1)
    select count(*) into plain_rows from u;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a2'))::text, true);
  with u as (update public.group_invites set requires_approval = false where id = link returning 1)
    select count(*) into other_leader_rows from u;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_b'))::text, true);
  with u as (update public.group_invites set requires_approval = false where id = link returning 1)
    select count(*) into b_admin_rows from u;

  -- A revoked link's setting is left alone, and revoking it stays final.
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  with u as (update public.group_invites set revoked_at = now() where id = made_on returning 1)
    select count(*) into revoked_rows from u;
  begin
    update public.group_invites set requires_approval = false where id = made_on;
    revoked_toggle_err := 'none';
  exception when others then revoked_toggle_err := sqlstate; end;
  begin
    update public.group_invites set revoked_at = null, requires_approval = false where id = made_on;
    unrevoke_err := 'none';
  exception when others then unrevoke_err := sqlstate; end;

  reset role;
  perform set_config('gi.s8_link', link::text, true);
  perform set_config('gi.s8_token', tok::text, true);
  perform set_config('gi.s8_made_on', made_on::text, true);
  perform set_config('gi.s8_minted_on', minted_on::text, true);
  perform set_config('gi.s8_leader_rows', leader_rows::text, true);
  perform set_config('gi.s8_manager_off_rows', manager_off_rows::text, true);
  perform set_config('gi.s8_manager_off_value', manager_off_value::text, true);
  perform set_config('gi.s8_manager_rows', manager_rows::text, true);
  perform set_config('gi.s8_plain_rows', plain_rows::text, true);
  perform set_config('gi.s8_other_leader_rows', other_leader_rows::text, true);
  perform set_config('gi.s8_b_admin_rows', b_admin_rows::text, true);
  perform set_config('gi.s8_revoked_rows', revoked_rows::text, true);
  perform set_config('gi.s8_revoked_toggle_err', revoked_toggle_err, true);
  perform set_config('gi.s8_unrevoke_err', unrevoke_err, true);
end $$;

select is(current_setting('gi.s8_minted_on'), 'true', 'a leader makes a link with it on');
select is(current_setting('gi.s8_leader_rows')::int, 1, 'the leader turns it on for an existing link (one row)');
select is(current_setting('gi.s8_manager_off_rows')::int, 1,
  'someone with the members permission, not leading the group, turns it off (one row)');
select is(current_setting('gi.s8_manager_off_value'), 'false', 'and the link no longer asks first');
select is(current_setting('gi.s8_manager_rows')::int, 1,
  'and turns it back on (one row)');
select is(current_setting('gi.s8_plain_rows')::int, 0, 'a plain member changes no link');
select is(current_setting('gi.s8_other_leader_rows')::int, 0, 'another group''s leader changes no link');
select is(current_setting('gi.s8_b_admin_rows')::int, 0, 'another church''s admin changes no link');
select is(current_setting('gi.s8_revoked_rows')::int, 1, 'positive control: the leader revokes the link made with it on');
select is(current_setting('gi.s8_revoked_toggle_err'), '42501', 'a revoked link''s setting cannot be changed');
select is(current_setting('gi.s8_unrevoke_err'), '42501', 'nor can the link be revived while changing it');
select is(
  (select requires_approval::text || ':' || (revoked_at is not null)::text
     from public.group_invites where id = current_setting('gi.s8_made_on')::uuid),
  'true:true', 'the revoked link keeps its setting and stays revoked');
select throws_ok(
  format($q$ update public.group_invites set revoked_at = null where id = %L $q$, current_setting('gi.s8_made_on')),
  '42501', null, 'even the owner cannot clear revoked_at: revoking is final');

-- Someone new to two42 through a gated link: a request waits, nothing is mailed.
do $$
declare
  tok uuid := current_setting('gi.s8_token')::uuid;
  r record; r2 record;
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  capped uuid; capped_tok uuid; capped_err text := 'none';
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.group_invite_redeem(tok, 'Asker One', 'asker-one@group-invites.example.test', 'tok-asker-1', now() + interval '7 days');
  select * into r2 from public.group_invite_redeem(tok, 'Asker One', 'asker-one@group-invites.example.test', 'tok-asker-1b', now() + interval '7 days');
  perform public.group_invite_redeem(tok, 'Asker Two', 'asker-two@group-invites.example.test', 'tok-asker-2', now() + interval '7 days');
  perform public.group_invite_redeem(tok, 'Asker Three', 'asker-three@group-invites.example.test', 'tok-asker-3', now() + interval '7 days');

  -- A request is a use: a one-use gated link takes one request.
  insert into public.group_invites (org_id, group_id, created_by, max_uses, requires_approval)
    values (org_a, grp_a1, leader_a1, 1, true) returning id, token into capped, capped_tok;
  perform public.group_invite_redeem(capped_tok, 'Capped One', 'capped-one@group-invites.example.test', 'tok-capped-1', now() + interval '7 days');
  begin
    perform public.group_invite_redeem(capped_tok, 'Capped Two', 'capped-two@group-invites.example.test', 'tok-capped-2', now() + interval '7 days');
  exception when others then capped_err := sqlstate; end;

  perform set_config('gi.s8_outcome', r.outcome, true);
  perform set_config('gi.s8_group', r.group_id::text, true);
  perform set_config('gi.s8_request', r.access_request_id::text, true);
  perform set_config('gi.s8_request_again', r2.access_request_id::text, true);
  perform set_config('gi.s8_again_outcome', r2.outcome, true);
  perform set_config('gi.s8_capped', capped::text, true);
  perform set_config('gi.s8_capped_err', capped_err, true);
end $$;

select is(current_setting('gi.s8_outcome'), 'awaiting_leader', 'a gated link answers awaiting_leader');
select is(current_setting('gi.s8_group'), current_setting('gi.grp_a1'), 'and names the link''s group');
select is(current_setting('gi.s8_again_outcome') || ':' || (current_setting('gi.s8_request_again') = current_setting('gi.s8_request'))::text,
  'awaiting_leader:true', 'sending the form again keeps the same waiting request');
select is(
  (select status || ':' || coalesce(signup_token, 'no-token') || ':' || coalesce(reviewed_by::text, 'nobody')
      || ':' || (group_id = current_setting('gi.grp_a1')::uuid)::text
      || ':' || (group_invite_id = current_setting('gi.s8_link')::uuid)::text
     from public.access_requests where id = current_setting('gi.s8_request')::uuid),
  'awaiting_leader:no-token:nobody:true:true',
  'the request waits for a leader, holds no setup token, and names the group and link');
select is(
  (select string_agg(outcome, ',') from public.group_invite_uses
     where invite_id = current_setting('gi.s8_link')::uuid and email = 'asker-one@group-invites.example.test'),
  'requested', 'one use, recorded as requested');
select is(current_setting('gi.s8_capped_err'), 'GI001', 'a one-use gated link stops after one request');

-- Who sees the waiting requests.
do $$
declare
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_n int; manager_n int; plain_n int; other_leader_n int; b_admin_n int; admin_n int;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a1'))::text, true);
  select count(*) into leader_n from public.pending_group_access_requests(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.manager_a'))::text, true);
  select count(*) into manager_n from public.pending_group_access_requests(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_a'))::text, true);
  select count(*) into admin_n from public.pending_group_access_requests(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.plain_a'))::text, true);
  select count(*) into plain_n from public.pending_group_access_requests(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a2'))::text, true);
  select count(*) into other_leader_n from public.pending_group_access_requests(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_b'))::text, true);
  select count(*) into b_admin_n from public.pending_group_access_requests(grp_a1);
  reset role;
  perform set_config('gi.s8_seen', format('%s:%s:%s:%s:%s:%s', leader_n, manager_n, admin_n, plain_n, other_leader_n, b_admin_n), true);
end $$;

select is(current_setting('gi.s8_seen'), '4:4:4:0:0:0',
  'the leader, a members-permission holder and the church admin see the four waiting; a plain member, another group''s leader and another church''s admin see none');
select is(
  (select count(*)::int from public.access_requests
     where org_id = current_setting('gi.org_a')::uuid and status = 'pending'
       and group_id = current_setting('gi.grp_a1')::uuid),
  0, 'nothing reaches the church admin queue (status pending)');

-- Turning the setting off leaves waiting requests waiting.
update public.group_invites set requires_approval = false where id = current_setting('gi.s8_link')::uuid;
select is(
  (select status from public.access_requests where id = current_setting('gi.s8_request')::uuid),
  'awaiting_leader', 'turning the setting off leaves the request waiting');

-- Sending the form again on the now-open link keeps that request waiting for
-- its leaders under either church setting; someone new is let in at once.
do $$
declare
  tok uuid := current_setting('gi.s8_token')::uuid;
  org_a uuid := current_setting('gi.org_a')::uuid;
  join_r record; ask_r record; new_r record;
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  select * into join_r from public.group_invite_redeem(tok, 'Asker One', 'asker-one@group-invites.example.test', 'tok-asker-1c', now() + interval '7 days');
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  select * into ask_r from public.group_invite_redeem(tok, 'Asker One', 'asker-one@group-invites.example.test', 'tok-asker-1d', now() + interval '7 days');
  update public.organizations set invite_link_policy = 'join' where id = org_a;
  select * into new_r from public.group_invite_redeem(tok, 'Open Now', 'open-now@group-invites.example.test', 'tok-open-now', now() + interval '7 days');
  perform set_config('gi.s8_off_join', join_r.outcome || ':' || (join_r.access_request_id = current_setting('gi.s8_request')::uuid)::text, true);
  perform set_config('gi.s8_off_ask', ask_r.outcome || ':' || (ask_r.access_request_id = current_setting('gi.s8_request')::uuid)::text, true);
  perform set_config('gi.s8_off_new', new_r.outcome, true);
end $$;
select is(current_setting('gi.s8_off_join'), 'awaiting_leader:true',
  'under join, sending the form again after the setting is off keeps the same request waiting');
select is(current_setting('gi.s8_off_ask'), 'awaiting_leader:true',
  'and under ask_admin too');
select is(
  (select status || ':' || coalesce(signup_token, 'no-token') || ':' || coalesce(reviewed_by::text, 'nobody')
     from public.access_requests where id = current_setting('gi.s8_request')::uuid),
  'awaiting_leader:no-token:nobody', 'the request still holds no setup token and nobody approved it');
select is(current_setting('gi.s8_off_new'), 'signup_sent', 'someone new through the now-open link is let in');
delete from public.group_invite_uses where email = 'open-now@group-invites.example.test';
delete from public.access_requests where email = 'open-now@group-invites.example.test';

update public.group_invites set requires_approval = true where id = current_setting('gi.s8_link')::uuid;

-- Deciding them.
do $$
declare
  req uuid := current_setting('gi.s8_request')::uuid;
  two uuid := (select id from public.access_requests where email = 'asker-two@group-invites.example.test');
  three uuid := (select id from public.access_requests where email = 'asker-three@group-invites.example.test');
  plain_err text := 'none'; other_leader_err text := 'none'; b_admin_err text := 'none';
  wrong_group_err text := 'none'; again_err text := 'none'; null_err text := 'none';
  r record; d record; m record;
  asker uuid := gen_random_uuid();
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.plain_a'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, true);
  exception when others then plain_err := sqlstate; end;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a2'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, true);
  exception when others then other_leader_err := sqlstate; end;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_b'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, true);
  exception when others then b_admin_err := sqlstate; end;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a1'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, null);
  exception when others then null_err := sqlstate; end;
  -- The church admin may decide in every group, so only the group check refuses this.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_a'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a2')::uuid, req, true);
  exception when others then wrong_group_err := sqlstate; end;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a1'))::text, true);
  select * into r from public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, false);
  exception when others then again_err := sqlstate; end;

  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.manager_a'))::text, true);
  select * into d from public.review_group_access_request(current_setting('gi.grp_a1')::uuid, two, false);
  select * into m from public.review_group_access_request(current_setting('gi.grp_a1')::uuid, three, true);
  reset role;
  perform set_config('gi.s8_approved_state', (select status || ':' || coalesce(signup_token, 'no-token')
      || ':' || (token_expires_at > now() + interval '6 days')::text
    from public.access_requests where id = req), true);

  -- The route stores the token it minted, then the approved person finishes setup.
  update public.access_requests set signup_token = 'tok-asker-approved' where id = req;
  insert into auth.users (id, email) values (asker, 'asker-one@group-invites.example.test');

  perform set_config('gi.s8_asker', asker::text, true);
  perform set_config('gi.s8_two', two::text, true);
  perform set_config('gi.s8_three', three::text, true);
  perform set_config('gi.s8_plain_err', plain_err, true);
  perform set_config('gi.s8_other_leader_err', other_leader_err, true);
  perform set_config('gi.s8_b_admin_err', b_admin_err, true);
  perform set_config('gi.s8_null_err', null_err, true);
  perform set_config('gi.s8_wrong_group_err', wrong_group_err, true);
  perform set_config('gi.s8_again_err', again_err, true);
  perform set_config('gi.s8_approve', format('%s:%s:%s:%s', r.outcome, r.org_id = current_setting('gi.org_a')::uuid, r.group_name, r.email), true);
  perform set_config('gi.s8_decline', d.outcome, true);
  perform set_config('gi.s8_manager_approve', m.outcome, true);
end $$;

select is(current_setting('gi.s8_plain_err'), 'GJ004', 'a plain member cannot decide a request');
select is(current_setting('gi.s8_other_leader_err'), 'GJ004', 'another group''s leader cannot decide it');
select is(current_setting('gi.s8_b_admin_err'), 'GJ004', 'another church''s admin cannot decide it');
select is(current_setting('gi.s8_null_err'), '22004', 'a null decision is refused');
select is(current_setting('gi.s8_wrong_group_err'), 'GJ004', 'a request is not decided through another group''s page');
select is(current_setting('gi.s8_approved_state'), 'approved:no-token:true',
  'approval sets the expiry but no setup token: the caller never chooses one');
select is(current_setting('gi.s8_approve'),
  'signup_sent:t:A1:asker-one@group-invites.example.test',
  'the leader approves: outcome signup_sent, with the org, group and address the email goes to');
select is(current_setting('gi.s8_again_err'), 'GJ004', 'a decided request cannot be decided again');
select is(
  (select status || ':' || signup_token || ':' || (reviewed_by = current_setting('gi.leader_a1')::uuid)::text
      || ':' || (group_approved_by = current_setting('gi.leader_a1')::uuid)::text
     from public.access_requests where id = current_setting('gi.s8_request')::uuid),
  'approved:tok-asker-approved:true:true', 'approval stores the setup token and who approved');
select is(
  (select string_agg(group_id::text || ':' || role, ',') from public.group_members
     where profile_id = current_setting('gi.s8_asker')::uuid),
  current_setting('gi.grp_a1') || ':member', 'finishing setup puts them in the link''s group');
select is(current_setting('gi.s8_decline'), 'declined', 'a members-permission holder declines');
select is(
  (select status || ':' || coalesce(signup_token, 'no-token')
     from public.access_requests where id = current_setting('gi.s8_two')::uuid),
  'leader_declined:no-token', 'a decline holds no token and is not a church-wide denial');
select is(current_setting('gi.s8_manager_approve'), 'signup_sent', 'a members-permission holder approves');

-- A declined person may ask again through the link.
select set_config('request.jwt.claims', '', true);
select is(
  (select outcome from public.group_invite_redeem(current_setting('gi.s8_token')::uuid, 'Asker Two',
     'asker-two@group-invites.example.test', 'tok-asker-2b', now() + interval '7 days')),
  'awaiting_leader', 'a leader''s decline does not refuse the address');

-- A household invite sent from another church after the request is refused
-- at approval too, so no setup link that signup would reject is mailed.
do $$
declare
  org_b uuid := current_setting('gi.org_b')::uuid;
  req uuid; _family uuid; _fm uuid; err text := 'none';
begin
  perform set_config('request.jwt.claims', '', true);
  perform public.group_invite_redeem(current_setting('gi.s8_token')::uuid, 'Asker Four',
    'asker-four@group-invites.example.test', 'tok-asker-4', now() + interval '7 days');
  select id into req from public.access_requests where email = 'asker-four@group-invites.example.test';
  insert into public.family_units (org_id, family_name) values (org_b, 'B family four') returning id into _family;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_b, _family, 'B four', 'spouse') returning id into _fm;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (org_b, _family, _fm, 'asker-four@group-invites.example.test');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a1'))::text, true);
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, req, true);
  exception when others then err := sqlstate; end;
  reset role;
  perform set_config('gi.s8_invited_elsewhere_err', err, true);
  perform set_config('gi.s8_four', req::text, true);
end $$;
select is(current_setting('gi.s8_invited_elsewhere_err'), 'GI003',
  'approval refuses an address with an unclaimed household invite in another church');
select is(
  (select status from public.access_requests where id = current_setting('gi.s8_four')::uuid),
  'awaiting_leader', 'and the request stays waiting');

-- A revoked link's waiting requests leave Requests and cannot be approved.
do $$
declare
  two uuid := current_setting('gi.s8_two')::uuid;
  seen int; err text := 'none';
begin
  update public.group_invites set revoked_at = now() where id = current_setting('gi.s8_link')::uuid;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.leader_a1'))::text, true);
  select count(*) into seen from public.pending_group_access_requests(current_setting('gi.grp_a1')::uuid)
    where id = two;
  begin perform public.review_group_access_request(current_setting('gi.grp_a1')::uuid, two, true);
  exception when others then err := sqlstate; end;
  reset role;
  perform set_config('gi.s8_revoked_seen', seen::text, true);
  perform set_config('gi.s8_revoked_err', err, true);
end $$;
select is(current_setting('gi.s8_revoked_seen')::int, 0, 'a revoked link''s request leaves Requests');
select is(current_setting('gi.s8_revoked_err'), 'GJ004', 'and cannot be approved');

-- A signed-in member through a gated link asks, even into a private group.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  grp_a3 uuid := current_setting('gi.grp_a3')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  leader_a2 uuid := current_setting('gi.leader_a2')::uuid;
  plain_a uuid := current_setting('gi.plain_a')::uuid;
  t_private uuid; t_open uuid; private_link uuid;
  private_result text; private_again text; open_result text;
  listed text; req uuid; review text;
begin
  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a3, leader_a1, true) returning id, token into private_link, t_private;
  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a2, leader_a2, true) returning token into t_open;

  set local role authenticated;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', plain_a)::text, true);
  private_result := public.group_invite_join(t_private);
  private_again := public.group_invite_join(t_private);
  open_result := public.group_invite_join(t_open);

  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  select string_agg(r.from_invite::text, ','), max(r.id::text)::uuid into listed, req
    from public.pending_group_join_requests(grp_a3) r;
  review := public.review_group_join_request(req, true);
  reset role;

  perform set_config('gi.s8_private_link', private_link::text, true);
  perform set_config('gi.s8_private_result', private_result, true);
  perform set_config('gi.s8_private_again', private_again, true);
  perform set_config('gi.s8_open_result', open_result, true);
  perform set_config('gi.s8_listed', coalesce(listed, 'none'), true);
  perform set_config('gi.s8_review', review, true);
end $$;

select is(current_setting('gi.s8_private_result'), 'requested',
  'a signed-in member asks to join a private group through a gated link, instead of joining');
select is(current_setting('gi.s8_private_again'), 'requested', 'following it again files no second request');
select is(current_setting('gi.s8_open_result'), 'requested',
  'a gated link into an open group asks too, whatever the group''s own rule');
select is(
  (select count(*)::int from public.group_members
     where profile_id = current_setting('gi.plain_a')::uuid and group_id = current_setting('gi.grp_a2')::uuid),
  0, 'nobody joins through a gated link before a leader approves');
select is(
  (select count(*)::int || ':' || string_agg(outcome, ',') from public.group_invite_uses
     where invite_id = current_setting('gi.s8_private_link')::uuid),
  '1:requested', 'the request is one use of the link');
select is(current_setting('gi.s8_listed'), 'true', 'Requests marks it as from an invite link');
select is(current_setting('gi.s8_review'), 'approved', 'the leader approves it through review_group_join_request()');
select is(
  (select count(*)::int from public.group_members
     where profile_id = current_setting('gi.plain_a')::uuid and group_id = current_setting('gi.grp_a3')::uuid),
  1, 'and the member is in the private group');

-- A member's request through a link since revoked leaves Requests and is not
-- decided; following a live gated link again brings it back.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a2 uuid := current_setting('gi.grp_a2')::uuid;
  leader_a2 uuid := current_setting('gi.leader_a2')::uuid;
  plain_a uuid := current_setting('gi.plain_a')::uuid;
  req uuid; old_link uuid; new_tok uuid;
  before_n int; after_n int; again_n int;
  approve_err text := 'none'; decline_err text := 'none'; review text;
begin
  select r.id, r.group_invite_id into req, old_link from public.group_join_requests r
    where r.group_id = grp_a2 and r.profile_id = plain_a and r.status = 'pending';

  set local role authenticated;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a2)::text, true);
  select count(*) into before_n from public.pending_group_join_requests(grp_a2) where id = req;
  reset role;
  update public.group_invites set revoked_at = now() where id = old_link;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a2)::text, true);
  select count(*) into after_n from public.pending_group_join_requests(grp_a2) where id = req;
  begin perform public.review_group_join_request(req, true);
  exception when others then approve_err := sqlstate; end;
  begin perform public.review_group_join_request(req, false);
  exception when others then decline_err := sqlstate; end;
  reset role;

  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a2, leader_a2, true) returning token into new_tok;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', plain_a)::text, true);
  perform public.group_invite_join(new_tok);
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a2)::text, true);
  select count(*) into again_n from public.pending_group_join_requests(grp_a2) where id = req;
  review := public.review_group_join_request(req, true);
  reset role;

  perform set_config('gi.s8_rv_req', coalesce(req::text, 'none'), true);
  perform set_config('gi.s8_rv_counts', format('%s:%s:%s', before_n, after_n, again_n), true);
  perform set_config('gi.s8_rv_approve_err', approve_err, true);
  perform set_config('gi.s8_rv_decline_err', decline_err, true);
  perform set_config('gi.s8_rv_review', review, true);
end $$;
select isnt(current_setting('gi.s8_rv_req'), 'none', 'positive control: the member''s gated request exists');
select is(split_part(current_setting('gi.s8_rv_counts'), ':', 1), '1', 'it is in Requests while its link is live');
select is(split_part(current_setting('gi.s8_rv_counts'), ':', 2), '0', 'and leaves Requests once the link is revoked');
select is(current_setting('gi.s8_rv_approve_err'), 'GJ004', 'a request through a revoked link cannot be approved');
select is(current_setting('gi.s8_rv_decline_err'), 'GJ004', 'nor declined');
select is(split_part(current_setting('gi.s8_rv_counts'), ':', 3), '1',
  'following a live gated link again puts the same request back in Requests');
select is(current_setting('gi.s8_rv_review'), 'approved', 'and then it can be approved');

-- Asking again through Find a group drops a revoked link from a hidden
-- request, so it is listed and decided; a live link's request keeps its link.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  hidden_m uuid := gen_random_uuid();
  live_m uuid := gen_random_uuid();
  gone_link uuid; gone_tok uuid; live_link uuid; live_tok uuid;
  req uuid; live_req uuid;
  hidden_n int; again_result text; listed_n int; review text; live_after uuid;
begin
  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Hidden M', 'hidden-m@group-invites.example.test', 'approved'),
    (org_a, 'Live M', 'live-m@group-invites.example.test', 'approved');
  insert into auth.users (id, email) values
    (hidden_m, 'hidden-m@group-invites.example.test'),
    (live_m, 'live-m@group-invites.example.test');
  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a1, leader_a1, true) returning id, token into gone_link, gone_tok;
  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a1, leader_a1, true) returning id, token into live_link, live_tok;

  set local role authenticated;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', hidden_m)::text, true);
  perform public.group_invite_join(gone_tok);
  perform set_config('request.jwt.claims', json_build_object('sub', live_m)::text, true);
  perform public.group_invite_join(live_tok);
  reset role;
  select id into req from public.group_join_requests
    where group_id = grp_a1 and profile_id = hidden_m and status = 'pending';
  select id into live_req from public.group_join_requests
    where group_id = grp_a1 and profile_id = live_m and status = 'pending';
  update public.group_invites set revoked_at = now() where id = gone_link;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  select count(*) into hidden_n from public.pending_group_join_requests(grp_a1) where id = req;
  perform set_config('request.jwt.claims', json_build_object('sub', hidden_m)::text, true);
  again_result := public.join_group(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', live_m)::text, true);
  perform public.join_group(grp_a1);
  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  select count(*) into listed_n from public.pending_group_join_requests(grp_a1) where id = req;
  review := public.review_group_join_request(req, true);
  reset role;
  select group_invite_id into live_after from public.group_join_requests where id = live_req;

  perform set_config('gi.s8_fg_hidden_m', hidden_m::text, true);
  perform set_config('gi.s8_fg_hidden_n', hidden_n::text, true);
  perform set_config('gi.s8_fg_again', coalesce(again_result, 'none'), true);
  perform set_config('gi.s8_fg_req_link', coalesce((select group_invite_id::text from public.group_join_requests where id = req), 'none'), true);
  perform set_config('gi.s8_fg_listed_n', listed_n::text, true);
  perform set_config('gi.s8_fg_review', review, true);
  perform set_config('gi.s8_fg_live_kept', (live_after = live_link)::text, true);
end $$;
select is(current_setting('gi.s8_fg_hidden_n')::int, 0, 'a member''s request on a revoked link is hidden from Requests');
select is(current_setting('gi.s8_fg_again'), 'requested', 'asking again through Find a group answers requested');
select is(current_setting('gi.s8_fg_req_link'), 'none', 'and the request no longer names the revoked link');
select is(current_setting('gi.s8_fg_listed_n')::int, 1, 'so it is listed in Requests again');
select is(current_setting('gi.s8_fg_review'), 'approved', 'and can be approved');
select is(
  (select count(*)::int from public.group_members
     where profile_id = current_setting('gi.s8_fg_hidden_m')::uuid and group_id = current_setting('gi.grp_a1')::uuid),
  1, 'and the member is in the group');
select is(current_setting('gi.s8_fg_live_kept'), 'true',
  'a request on a live link keeps its link when the member asks through Find a group');

-- Under ask_admin: the leader first, then a church admin, then the setup link.
do $$
declare
  org_a uuid := current_setting('gi.org_a')::uuid;
  grp_a1 uuid := current_setting('gi.grp_a1')::uuid;
  leader_a1 uuid := current_setting('gi.leader_a1')::uuid;
  tok uuid; r record; l record; req uuid;
  early_admin_rows int; admin_rows int; repeat_outcome text;
begin
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  insert into public.group_invites (org_id, group_id, created_by, requires_approval)
    values (org_a, grp_a1, leader_a1, true) returning token into tok;

  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);
  select * into r from public.group_invite_redeem(tok, 'Two Step', 'two-step@group-invites.example.test', 'tok-two-step', now() + interval '7 days');
  req := r.access_request_id;

  set local role authenticated;
  -- The church admin's approval writes status = 'pending' rows only, so it
  -- cannot skip the leader.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_a'))::text, true);
  with u as (
    update public.access_requests set status = 'approved', signup_token = 'tok-early'
    where id = req and status = 'pending' returning 1)
  select count(*) into early_admin_rows from u;

  perform set_config('request.jwt.claims', json_build_object('sub', leader_a1)::text, true);
  select * into l from public.review_group_access_request(grp_a1, req, true);

  reset role;
  perform set_config('request.jwt.claims', '', true);
  select outcome into repeat_outcome from public.group_invite_redeem(tok, 'Two Step', 'two-step@group-invites.example.test', 'tok-two-step-b', now() + interval '7 days');
  perform set_config('gi.s8_two_step_state', (select status || ':' || coalesce(signup_token, 'no-token')
      || ':' || (group_id = grp_a1)::text || ':' || (group_approved_by = leader_a1)::text
    from public.access_requests where id = req), true);

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('gi.owner_a'))::text, true);
  with u as (
    update public.access_requests set status = 'approved', signup_token = 'tok-admin', token_expires_at = now() + interval '7 days',
      reviewed_by = current_setting('gi.owner_a')::uuid, reviewed_at = now()
    where id = req and status = 'pending' returning 1)
  select count(*) into admin_rows from u;
  reset role;

  update public.organizations set invite_link_policy = 'join' where id = org_a;
  perform set_config('gi.s8_two_step_first', r.outcome, true);
  perform set_config('gi.s8_early_admin_rows', early_admin_rows::text, true);
  perform set_config('gi.s8_leader_outcome', l.outcome, true);
  perform set_config('gi.s8_repeat_outcome', repeat_outcome, true);
  perform set_config('gi.s8_admin_rows', admin_rows::text, true);
end $$;

select is(current_setting('gi.s8_two_step_first'), 'awaiting_leader',
  'under ask_admin a gated link waits for the leader first, not the church admin');
select is(current_setting('gi.s8_early_admin_rows')::int, 0, 'the church admin''s approval cannot come first');
select is(current_setting('gi.s8_leader_outcome'), 'church_admin', 'the leader''s approval hands it to a church admin');
select is(current_setting('gi.s8_two_step_state'), 'pending:no-token:true:true',
  'it now waits in the church admin queue, naming the group and the approving leader, with no setup link yet');
select is(current_setting('gi.s8_repeat_outcome'), 'requested',
  'sending the form again does not put it back in front of the leader');
select is(current_setting('gi.s8_admin_rows')::int, 1, 'then the church admin approves it (one row)');

select * from finish();
rollback;
