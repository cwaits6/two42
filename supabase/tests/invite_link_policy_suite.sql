-- Invite link policy suite: organizations.invite_link_policy, who may set
-- it, and what group_invite_redeem() does under each value. Under
-- 'ask_admin' a redeemed link must leave a pending access request and no
-- account, membership or setup token; a church admin's approval then admits
-- the person into the link's group at signup.
--
-- group_invite_redeem() is SECURITY DEFINER and service_role only, so the
-- branch inside it is the enforcement and this suite is what pins it. Every
-- "does not" has a paired positive control.
--
-- Run locally (rollback-safe):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/invite_link_policy_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select plan(47);

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A: owner_a is the church admin; leader_a leads A1 and A2 (two groups,
-- so the one-group signup enrolment never fires); member_a is a plain member.
-- Org B: its owner, and one group.
do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  leader_a uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  grp_a1 uuid;
  grp_a2 uuid;
  grp_b1 uuid;
begin
  org_a := public.provision_organization('Invite Policy Org A', 'owner-a@invite-policy.example.test');
  org_b := public.provision_organization('Invite Policy Org B', 'owner-b@invite-policy.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Leader A', 'leader-a@invite-policy.example.test', 'approved'),
    (org_a, 'Member A', 'member-a@invite-policy.example.test', 'approved');

  insert into auth.users (id, email) values
    (owner_a, 'owner-a@invite-policy.example.test'),
    (leader_a, 'leader-a@invite-policy.example.test'),
    (member_a, 'member-a@invite-policy.example.test'),
    (owner_b, 'owner-b@invite-policy.example.test');

  insert into public.groups (org_id, name) values (org_a, 'A1') returning id into grp_a1;
  insert into public.groups (org_id, name) values (org_a, 'A2') returning id into grp_a2;
  insert into public.groups (org_id, name) values (org_b, 'B1') returning id into grp_b1;

  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_a1, leader_a, 'leader'),
    (org_a, grp_a2, leader_a, 'leader'),
    (org_b, grp_b1, owner_b, 'leader');

  perform set_config('ip.org_a', org_a::text, true);
  perform set_config('ip.org_b', org_b::text, true);
  perform set_config('ip.owner_a', owner_a::text, true);
  perform set_config('ip.leader_a', leader_a::text, true);
  perform set_config('ip.member_a', member_a::text, true);
  perform set_config('ip.owner_b', owner_b::text, true);
  perform set_config('ip.grp_a1', grp_a1::text, true);
  perform set_config('ip.grp_a2', grp_a2::text, true);
end $$;

-- ── 1. The column, its default and who may set it ───────────────────────────
select col_not_null('public', 'organizations', 'invite_link_policy', 'invite_link_policy is NOT NULL');
select is(
  (select string_agg(invite_link_policy, ',' order by name) from public.organizations
     where id in (current_setting('ip.org_a')::uuid, current_setting('ip.org_b')::uuid)),
  'join,join', 'a new church starts on join');
select throws_ok(
  format($q$ update public.organizations set invite_link_policy = 'anyone' where id = %L $q$, current_setting('ip.org_a')),
  '23514', null, 'the column takes only join and ask_admin');
select ok(
  not has_function_privilege('anon', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute')
  and not has_function_privilege('authenticated', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute')
  and has_function_privilege('service_role', 'public.group_invite_redeem(uuid, text, text, text, timestamptz)', 'execute'),
  'group_invite_redeem() is still executable by service_role only');
select ok(
  not has_column_privilege('anon', 'public.organizations', 'invite_link_policy', 'select')
  and not has_column_privilege('anon', 'public.organizations', 'invite_link_policy', 'update'),
  'anon can neither read nor set the setting');

do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  org_b uuid := current_setting('ip.org_b')::uuid;
  n int;
  member_err text := 'none';
  member_reads text;
begin
  set local role authenticated;
  perform set_config('request.headers', '{}', true);

  -- A member reads the setting but changes no row.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ip.member_a'))::text, true);
  select invite_link_policy into member_reads from public.organizations where id = org_a;
  begin
    update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
    get diagnostics n = row_count;
    member_err := 'rows:' || n;
  exception when others then
    member_err := sqlstate;
  end;
  perform set_config('ip.member_reads', coalesce(member_reads, 'null'), true);
  perform set_config('ip.member_write', member_err, true);

  -- A leader is not a church admin either.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ip.leader_a'))::text, true);
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  get diagnostics n = row_count;
  perform set_config('ip.leader_rows', n::text, true);

  -- Another church's admin changes no row of org A.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ip.owner_b'))::text, true);
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  get diagnostics n = row_count;
  perform set_config('ip.other_admin_rows', n::text, true);

  -- The church's own admin does (control), and only their own church's row.
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('ip.owner_a'))::text, true);
  update public.organizations set invite_link_policy = 'ask_admin' where id in (org_a, org_b);
  get diagnostics n = row_count;
  perform set_config('ip.admin_rows', n::text, true);

  reset role;
  perform set_config('request.jwt.claims', '', true);
  -- Back to the default for the first redemption below.
  update public.organizations set invite_link_policy = 'join' where id = org_a;
end $$;

select is(current_setting('ip.member_reads'), 'join', 'a member can read the setting');
select is(current_setting('ip.member_write'), 'rows:0', 'a member''s update changes no row');
select is(current_setting('ip.leader_rows'), '0', 'a leader''s update changes no row');
select is(current_setting('ip.other_admin_rows'), '0', 'another church''s admin changes no row of this church');
select is(current_setting('ip.admin_rows'), '1', 'positive control: the church admin changes their own church''s row, and only it');
select is(
  (select invite_link_policy from public.organizations where id = current_setting('ip.org_b')::uuid),
  'join', 'the other church''s setting is untouched');

-- ── 2. join: a link still admits at once ────────────────────────────────────
do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  leader_a uuid := current_setting('ip.leader_a')::uuid;
  link uuid; tok uuid; r record;
begin
  insert into public.group_invites (org_id, group_id, created_by)
    values (org_a, current_setting('ip.grp_a1')::uuid, leader_a)
    returning id, token into link, tok;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', '', true);

  select * into r from public.group_invite_redeem(
    tok, 'Right Away', 'right-away@invite-policy.example.test', 'tok-right-away', now() + interval '7 days');

  perform set_config('ip.link', link::text, true);
  perform set_config('ip.token', tok::text, true);
  perform set_config('ip.join_outcome', r.outcome, true);
  perform set_config('ip.join_request', r.access_request_id::text, true);
end $$;

select is(current_setting('ip.join_outcome'), 'signup_sent', 'under join, redeem returns signup_sent');
select is(
  (select status || ':' || signup_token from public.access_requests where id = current_setting('ip.join_request')::uuid),
  'approved:tok-right-away', 'under join, the request is approved and holds the setup token');
select is(
  (select outcome from public.group_invite_uses where access_request_id = current_setting('ip.join_request')::uuid),
  'signup_sent', 'under join, the use row records signup_sent');

-- ── 3. ask_admin: a link leaves a pending request and nothing else ──────────
do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  leader_a uuid := current_setting('ip.leader_a')::uuid;
  tok uuid := current_setting('ip.token')::uuid;
  link2 uuid; tok2 uuid; capped uuid; capped_tok uuid;
  r record; r2 record; r3 record; r4 record;
  capped_err text := 'none'; capped_again text := 'none'; denied_err text := 'none';
  dead_err text := 'none'; has_account_err text := 'none';
begin
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  insert into public.group_invites (org_id, group_id, created_by)
    values (org_a, current_setting('ip.grp_a2')::uuid, leader_a)
    returning id, token into link2, tok2;
  insert into public.group_invites (org_id, group_id, created_by, max_uses)
    values (org_a, current_setting('ip.grp_a1')::uuid, leader_a, 1)
    returning id, token into capped, capped_tok;

  select * into r from public.group_invite_redeem(
    tok, '  Asks First ', 'Asks-First@Invite-Policy.example.test', 'tok-asks-first', now() + interval '7 days');
  -- The same address again: still one request, still one use.
  select * into r2 from public.group_invite_redeem(
    tok, 'Asks First', 'asks-first@invite-policy.example.test', 'tok-asks-first-b', now() + interval '7 days');
  perform set_config('ip.ask_outcome', r.outcome || ',' || r2.outcome, true);
  perform set_config('ip.ask_request', r.access_request_id::text, true);
  perform set_config('ip.ask_request_again', r2.access_request_id::text, true);
  perform set_config('ip.ask_returns', (r.org_id = org_a)::text || ':' || r.group_name, true);

  -- A pending request follows the latest link it was sent through.
  select * into r3 from public.group_invite_redeem(
    tok, 'Moves Link', 'moves-link@invite-policy.example.test', 'tok-moves-1', now() + interval '7 days');
  select * into r3 from public.group_invite_redeem(
    tok2, 'Moves Link', 'moves-link@invite-policy.example.test', 'tok-moves-2', now() + interval '7 days');
  perform set_config('ip.moves_request', r3.access_request_id::text, true);
  perform set_config('ip.link2', link2::text, true);

  -- Someone already approved keeps the group they were approved for.
  select * into r4 from public.group_invite_redeem(
    tok2, 'Right Away', 'right-away@invite-policy.example.test', 'tok-right-away-b', now() + interval '7 days');
  perform set_config('ip.approved_outcome', r4.outcome, true);
  perform set_config('ip.approved_returns',
    (r4.group_id = current_setting('ip.grp_a1')::uuid)::text || ':' || r4.group_name, true);

  -- Someone approved for no group is told of none.
  insert into public.access_requests (org_id, name, email, status)
    values (org_a, 'No Group', 'no-group@invite-policy.example.test', 'approved');
  select * into r4 from public.group_invite_redeem(
    tok2, 'No Group', 'no-group@invite-policy.example.test', 'tok-no-group', now() + interval '7 days');
  perform set_config('ip.no_group_returns',
    r4.outcome || ':' || (r4.group_id is null)::text || ':' || (r4.group_name is null)::text, true);

  -- A one-use link is spent by a pending request too.
  perform public.group_invite_redeem(
    capped_tok, 'Capped One', 'capped-one@invite-policy.example.test', 'tok-capped-1', now() + interval '7 days');
  begin
    perform public.group_invite_redeem(
      capped_tok, 'Capped Two', 'capped-two@invite-policy.example.test', 'tok-capped-2', now() + interval '7 days');
  exception when others then
    capped_err := sqlstate;
  end;
  begin
    select * into r from public.group_invite_redeem(
      capped_tok, 'Capped One', 'capped-one@invite-policy.example.test', 'tok-capped-1b', now() + interval '7 days');
    capped_again := r.outcome || ':' || (
      select ar.status || ':' || coalesce(ar.signup_token, 'no token')
      from public.access_requests ar where ar.id = r.access_request_id);
  exception when others then
    capped_again := sqlstate;
  end;

  -- The refusals are the same as under join.
  begin
    perform public.group_invite_redeem(
      gen_random_uuid(), 'Nobody', 'nobody@invite-policy.example.test', 'tok-nobody', now() + interval '7 days');
  exception when others then
    dead_err := sqlstate;
  end;
  begin
    perform public.group_invite_redeem(
      tok, 'Has Account', 'member-a@invite-policy.example.test', 'tok-has-account', now() + interval '7 days');
  exception when others then
    has_account_err := sqlstate;
  end;
  insert into public.access_requests (org_id, name, email, status)
    values (org_a, 'Denied', 'denied@invite-policy.example.test', 'denied');
  begin
    perform public.group_invite_redeem(
      tok, 'Denied', 'denied@invite-policy.example.test', 'tok-denied', now() + interval '7 days');
  exception when others then
    denied_err := sqlstate;
  end;

  perform set_config('ip.capped', capped::text, true);
  perform set_config('ip.capped_err', capped_err, true);
  perform set_config('ip.capped_again', capped_again, true);
  perform set_config('ip.dead_err', dead_err, true);
  perform set_config('ip.has_account_err', has_account_err, true);
  perform set_config('ip.denied_err', denied_err, true);
end $$;

select is(current_setting('ip.ask_outcome'), 'requested,requested', 'under ask_admin, redeem returns requested, and again on a repeat');
select is(current_setting('ip.ask_returns'), 'true:A1', 'redeem still returns the invite''s org and group name');
select is(current_setting('ip.ask_request_again'), current_setting('ip.ask_request'),
  'a repeat submission by the same address is the same request');
select is(
  (select status || ':' || name || ':' || email
      || ':' || (group_id = current_setting('ip.grp_a1')::uuid)::text
      || ':' || (group_invite_id = current_setting('ip.link')::uuid)::text
     from public.access_requests where id = current_setting('ip.ask_request')::uuid),
  'pending:Asks First:asks-first@invite-policy.example.test:true:true',
  'the request is pending, names the group and link, and lowers and trims the input');
select is(
  (select count(*)::int from public.access_requests
     where id = current_setting('ip.ask_request')::uuid
       and signup_token is null and token_expires_at is null and reviewed_by is null and reviewed_at is null),
  1, 'the pending request holds no setup token and no reviewer');
select is(
  (select count(*)::int from public.access_requests
     where org_id = current_setting('ip.org_a')::uuid and email = 'asks-first@invite-policy.example.test'),
  1, 'two submissions by one address leave one request');
select is(
  (select string_agg(outcome || ':' || email, ',') from public.group_invite_uses
     where access_request_id = current_setting('ip.ask_request')::uuid),
  'requested:asks-first@invite-policy.example.test', 'two submissions are one use, recorded as requested');
select is(
  (select count(*)::int from public.profiles where lower(email) = 'asks-first@invite-policy.example.test'),
  0, 'no profile was made for the person');
select is(
  (select count(*)::int from auth.users where lower(email) = 'asks-first@invite-policy.example.test'),
  0, 'no account was made for the person');
select is(
  (select count(*)::int from public.group_members where group_id = current_setting('ip.grp_a1')::uuid),
  1, 'the group still has only its leader');
select is(
  (select status || ':' || (group_id = current_setting('ip.grp_a2')::uuid)::text
      || ':' || (group_invite_id = current_setting('ip.link2')::uuid)::text
     from public.access_requests where id = current_setting('ip.moves_request')::uuid),
  'pending:true:true', 'a pending request follows the latest link and stays pending');
select is(current_setting('ip.approved_outcome'), 'signup_sent',
  'someone already approved gets their setup link again');
select is(
  (select status || ':' || signup_token || ':' || (group_id = current_setting('ip.grp_a1')::uuid)::text
      || ':' || (group_invite_id = current_setting('ip.link')::uuid)::text
     from public.access_requests where id = current_setting('ip.join_request')::uuid),
  'approved:tok-right-away-b:true:true',
  'and keeps the group they were approved for: another link does not move them');
select is(current_setting('ip.approved_returns'), 'true:A1',
  'redeem returns the group they were approved for, not the link''s');
select is(current_setting('ip.no_group_returns'), 'signup_sent:true:true',
  'someone approved for no group gets their setup link and no group');
select is(
  (select count(*)::int from public.group_invite_uses
     where invite_id = current_setting('ip.link2')::uuid and email = 'right-away@invite-policy.example.test'),
  0, 'a link spends no use on someone it does not admit');
select is(current_setting('ip.capped_err'), 'GI001', 'a one-use link is used up by a pending request');
select is(current_setting('ip.capped_again'), 'requested:pending:no token',
  'the address that used it can submit again, and still waits for an approval');
select is(
  (select count(*)::int from public.group_invite_uses where invite_id = current_setting('ip.capped')::uuid),
  1, 'the one-use link holds one use');
select is(current_setting('ip.dead_err'), 'GI001', 'an unknown link is still GI001');
select is(current_setting('ip.has_account_err'), 'GI003', 'an address with an account is still GI003');
select is(current_setting('ip.denied_err'), 'GI004', 'a denied address is still GI004');

-- An unapproved signup is refused: the pending request admits nobody.
select throws_ok(
  $q$ insert into auth.users (id, email) values (gen_random_uuid(), 'asks-first@invite-policy.example.test') $q$,
  'TN001', null, 'signing up before the approval is refused');

-- ── 4. The approval admits into the link's group; a revoked link does not ───
do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  owner_a uuid := current_setting('ip.owner_a')::uuid;
  approved int; newcomer uuid := gen_random_uuid();
  revoked_err text := 'none';
begin
  -- The church admin approves both, as the approve route does: as
  -- themselves, under RLS, by address.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  update public.access_requests
    set status = 'approved', reviewed_by = owner_a, reviewed_at = now(),
        signup_token = 'tok-approved-' || id, token_expires_at = now() + interval '7 days'
    where email in ('asks-first@invite-policy.example.test', 'moves-link@invite-policy.example.test')
      and status = 'pending';
  get diagnostics approved = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('ip.approved_rows', approved::text, true);

  insert into auth.users (id, email) values (newcomer, 'asks-first@invite-policy.example.test');
  perform set_config('ip.newcomer', newcomer::text, true);

  -- The second person's link is revoked after the approval.
  update public.group_invites set revoked_at = now() where id = current_setting('ip.link2')::uuid;
  begin
    insert into auth.users (id, email) values (gen_random_uuid(), 'moves-link@invite-policy.example.test');
  exception when others then
    revoked_err := sqlstate;
  end;
  perform set_config('ip.revoked_err', revoked_err, true);
end $$;

select is(current_setting('ip.approved_rows'), '2', 'the church admin can approve the link-made requests');
select is(
  (select role || ':' || (org_id = current_setting('ip.org_a')::uuid)::text
     from public.profiles where id = current_setting('ip.newcomer')::uuid),
  'member:true', 'once approved, the person signs up as a member of the church');
select is(
  (select string_agg(group_id::text || ':' || role || ':' || coalesce(added_by::text, '-'), ',')
     from public.group_members where profile_id = current_setting('ip.newcomer')::uuid),
  current_setting('ip.grp_a1') || ':member:' || current_setting('ip.leader_a'),
  'and lands in exactly the link''s group, added by the link''s creator');
select is(
  (select profile_id from public.group_invite_uses where access_request_id = current_setting('ip.ask_request')::uuid),
  current_setting('ip.newcomer')::uuid, 'signup stamps the use row with the new profile');
select is(current_setting('ip.revoked_err'), 'TN001',
  'an approval made through a link that was then revoked admits nobody');

-- ── 5. Back to join: a pending link request is admitted by the next link ────
do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  tok uuid := current_setting('ip.token')::uuid;
  r record;
begin
  perform public.group_invite_redeem(
    tok, 'Waited', 'waited@invite-policy.example.test', 'tok-waited-1', now() + interval '7 days');
  update public.organizations set invite_link_policy = 'join' where id = org_a;
  select * into r from public.group_invite_redeem(
    tok, 'Waited', 'waited@invite-policy.example.test', 'tok-waited-2', now() + interval '7 days');
  perform set_config('ip.waited_outcome', r.outcome, true);
  perform set_config('ip.waited_request', r.access_request_id::text, true);
end $$;

select is(current_setting('ip.waited_outcome'), 'signup_sent', 'after the church returns to join, the link admits at once');
select is(
  (select status || ':' || signup_token from public.access_requests where id = current_setting('ip.waited_request')::uuid),
  'approved:tok-waited-2', 'and the waiting request is approved with the new setup token');

-- ── 6. ask_admin: an approval through a revoked link waits again ───────────
do $$
declare
  org_a uuid := current_setting('ip.org_a')::uuid;
  leader_a uuid := current_setting('ip.leader_a')::uuid;
  gone uuid; gone_tok uuid; live uuid; live_tok uuid;
  r record;
begin
  insert into public.group_invites (org_id, group_id, created_by)
    values (org_a, current_setting('ip.grp_a1')::uuid, leader_a)
    returning id, token into gone, gone_tok;
  insert into public.group_invites (org_id, group_id, created_by)
    values (org_a, current_setting('ip.grp_a2')::uuid, leader_a)
    returning id, token into live, live_tok;
  perform public.group_invite_redeem(
    gone_tok, 'Link Gone', 'link-gone@invite-policy.example.test', 'tok-gone-1', now() + interval '7 days');
  update public.group_invites set revoked_at = now() where id = gone;
  update public.organizations set invite_link_policy = 'ask_admin' where id = org_a;
  select * into r from public.group_invite_redeem(
    live_tok, 'Link Gone', 'link-gone@invite-policy.example.test', 'tok-gone-2', now() + interval '7 days');
  perform set_config('ip.gone_outcome', r.outcome, true);
  perform set_config('ip.gone_request', r.access_request_id::text, true);
  perform set_config('ip.live', live::text, true);
end $$;

select is(current_setting('ip.gone_outcome'), 'requested',
  'someone approved through a link since revoked waits for a church admin on the next link');
select is(
  (select status || ':' || (group_id = current_setting('ip.grp_a2')::uuid)::text
      || ':' || (group_invite_id = current_setting('ip.live')::uuid)::text
      || ':' || (signup_token is null and token_expires_at is null
                 and reviewed_by is null and reviewed_at is null)::text
     from public.access_requests where id = current_setting('ip.gone_request')::uuid),
  'pending:true:true:true',
  'the request is pending on the live link, with no setup token and no reviewer');
select is(
  (select string_agg(outcome, ',') from public.group_invite_uses
     where invite_id = current_setting('ip.live')::uuid and email = 'link-gone@invite-policy.example.test'),
  'requested', 'and the live link counts the use');

select * from finish();
rollback;
