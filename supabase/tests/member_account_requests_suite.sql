-- Turning a member without an account into an account: who may invite one or
-- ask an account to take one over, which addresses an invite refuses, that
-- only the account holder's confirmation moves anything, what moves, and that
-- none of it crosses a church. Every refusal is proved by its SQLSTATE and by
-- the rows it left untouched.
--
-- Lena leads group one, Mona holds Manage members in it and Pat is a plain
-- member with an account. Otto leads group two, and Leo leads both. Quin has
-- an account and is in no group. Nora and Ned are members without an account
-- in group one; Ned is in group two as well. Org B has its own owner, who is
-- also Bea's church.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/member_account_requests_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(165);

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  bea uuid := gen_random_uuid();
  lena uuid := gen_random_uuid();
  mona uuid := gen_random_uuid();
  pat uuid := gen_random_uuid();
  otto uuid := gen_random_uuid();
  leo uuid := gen_random_uuid();
  quin uuid := gen_random_uuid();
  nora uuid := gen_random_uuid();
  ned uuid := gen_random_uuid();
  g1 uuid;
  g2 uuid;
  gb uuid;
  greeters uuid;
  ushers uuid;
  label uuid;
  ned_g1 uuid;
  alone uuid;
  shared uuid;
  question uuid;
  choice uuid;
  weekly uuid;
  every_series uuid;
  both_host uuid;
  made uuid;
  away uuid;
  other_church uuid;
begin
  org_a := public.provision_organization('Member Account Org A', 'owner-a@macct.example.test');
  org_b := public.provision_organization('Member Account Org B', 'owner-b@macct.example.test');

  insert into public.access_requests (org_id, name, email, status) values
    (org_a, 'Lena', 'lena@macct.example.test', 'approved'),
    (org_a, 'Mona', 'mona@macct.example.test', 'approved'),
    (org_a, 'Pat', 'pat@macct.example.test', 'approved'),
    (org_a, 'Otto', 'otto@macct.example.test', 'approved'),
    (org_a, 'Leo', 'leo@macct.example.test', 'approved'),
    (org_a, 'Quin', 'quin@macct.example.test', 'approved'),
    (org_b, 'Bea', 'bea@macct.example.test', 'approved'),
    (org_a, 'Ivy', 'waiting@macct.example.test', 'pending'),
    (org_a, 'Dan', 'declined@macct.example.test', 'denied'),
    (org_b, 'Abe', 'elsewhere@macct.example.test', 'approved');
  insert into auth.users (id, email) values
    (owner_a, 'owner-a@macct.example.test'),
    (owner_b, 'owner-b@macct.example.test'),
    (bea, 'bea@macct.example.test'),
    (lena, 'lena@macct.example.test'),
    (mona, 'mona@macct.example.test'),
    (pat, 'pat@macct.example.test'),
    (otto, 'otto@macct.example.test'),
    (leo, 'leo@macct.example.test'),
    (quin, 'quin@macct.example.test');

  update public.profiles set first_name = 'Lena', last_name = 'Lead' where id = lena;
  update public.profiles set first_name = 'Leo', last_name = 'Long' where id = leo;

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into g1;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into g2;
  insert into public.groups (org_id, name) values (org_b, 'group b') returning id into gb;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, g1, lena, 'leader'), (org_a, g1, mona, 'member'), (org_a, g1, pat, 'member'),
    (org_a, g2, otto, 'leader'), (org_a, g1, leo, 'leader'), (org_a, g2, leo, 'leader'),
    (org_b, gb, owner_b, 'leader'), (org_b, gb, bea, 'member');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, g1, mona, 'members');

  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (nora, org_a, g1, 'Nora', 'Nolan', lena), (ned, org_a, g1, 'Ned', 'Nash', lena);
  insert into auth.users (id, email) values
    (nora, 'no-login-' || gen_random_uuid() || '@no-login.invalid'),
    (ned, 'no-login-' || gen_random_uuid() || '@no-login.invalid');
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, g2, ned, 'member');

  -- Ned and Pat share the Greeters, where Ned alone is marked as its lead, and
  -- Ned alone is an Usher. Ned holds one date alone and one with Pat.
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, g1, 'Greeters', true) returning id into greeters;
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, g1, 'Ushers', true) returning id into ushers;
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, greeters, ned, true), (org_a, greeters, pat, false), (org_a, ushers, ned, false),
    (org_a, greeters, nora, false);
  insert into public.serving_signups (org_id, team_id, service_date, created_by, assigned_by)
    values (org_a, ushers, date '2030-01-06', ned, lena) returning id into alone;
  insert into public.serving_signups (org_id, team_id, service_date, created_by, assigned_by)
    values (org_a, greeters, date '2030-01-13', ned, lena) returning id into shared;
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id) values
    (org_a, alone, ned), (org_a, shared, ned), (org_a, shared, pat);
  insert into public.serving_signups (org_id, team_id, service_date, created_by, assigned_by)
    values (org_a, greeters, date '2030-01-20', nora, lena);
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select org_a, s.id, nora from public.serving_signups s where s.created_by = nora;

  -- Ned answered two dates of an event, and Pat the second of them too.
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode)
    values (org_a, g1, 'Weekly', '2030-01-06 10:00Z', 'weekly', 'never') returning id into weekly;
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values
    (org_a, weekly, ned, 'yes', '2030-01-06'), (org_a, weekly, ned, 'yes', '2030-01-13'),
    (org_a, weekly, pat, 'no', '2030-01-13'), (org_a, weekly, lena, 'yes', '2030-01-06');
  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs) values
    (org_a, weekly, '2030-01-06', ned, 'No milk'), (org_a, weekly, '2030-01-13', ned, 'No eggs'),
    (org_a, weekly, '2030-01-06', lena, 'Not the member''s');
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
    values (org_a, weekly, 'choice', 'Meal', 1) returning id into question;
  insert into public.event_question_choices (org_id, question_id, label, position)
    values (org_a, question, 'Chicken', 1) returning id into choice;
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
    select org_a, weekly, question, choice, d, ned from unnest(array['2030-01-06', '2030-01-13']::date[]) d
    union all select org_a, weekly, question, choice, '2030-01-06', lena;

  -- Ned is Going to every date of another event, and Pat answered one of them.
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, recurrence_count)
    values (org_a, g1, 'Every', now() + interval '1 day', 'weekly', 'count', 3) returning id into every_series;
  perform set_config('ma.every', every_series::text, true);
  insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
    values (org_a, every_series, g1, ned, 'yes', '2029-12-01Z');
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs) values (org_a, every_series, ned, 'No milk');
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select org_a, every_series, pat, 'no', max(d.occurrence_date) from public.event_open_dates(every_series) d;
  perform public.event_series_fill(every_series);

  -- Ned co-hosts four events: the weekly one, one Pat co-hosts too, one Pat made,
  -- and one in group two, where Pat is not a member. Each place has its own
  -- time, because now() is the same for the whole transaction.
  insert into public.events (org_id, group_id, title, start_time, created_by)
    values (org_a, g1, 'Both co-host', '2030-01-07 10:00Z', lena) returning id into both_host;
  insert into public.events (org_id, group_id, title, start_time, created_by)
    values (org_a, g1, 'Pat made', '2030-01-08 10:00Z', pat) returning id into made;
  insert into public.events (org_id, group_id, title, start_time, created_by)
    values (org_a, g2, 'Away', '2030-01-09 10:00Z', otto) returning id into away;
  insert into public.events (org_id, group_id, title, start_time, created_by)
    values (org_b, gb, 'Other church', '2030-01-10 10:00Z', owner_b) returning id into other_church;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id, created_at) values
    (org_a, weekly, g1, mona, '2029-12-01Z'), (org_a, weekly, g1, ned, '2029-12-02Z'), (org_a, weekly, g1, leo, '2029-12-03Z'),
    (org_a, both_host, g1, ned, '2029-12-01Z'), (org_a, both_host, g1, mona, '2029-12-02Z'), (org_a, both_host, g1, pat, '2029-12-03Z'),
    (org_a, made, g1, ned, '2029-12-01Z'), (org_a, made, g1, mona, '2029-12-02Z'),
    (org_a, away, g2, ned, '2029-12-01Z'),
    (org_b, other_church, gb, bea, '2029-12-01Z');

  insert into public.group_labels (org_id, group_id, name) values (org_a, g1, 'Newcomer') returning id into label;
  select gm.id into ned_g1 from public.group_members gm where gm.group_id = g1 and gm.profile_id = ned;
  insert into public.group_member_labels (org_id, group_id, group_member_id, label_id)
    values (org_a, g1, ned_g1, label);

  perform set_config('ma.org_a', org_a::text, true);
  perform set_config('ma.org_b', org_b::text, true);
  perform set_config('ma.owner_a', owner_a::text, true);
  perform set_config('ma.owner_b', owner_b::text, true);
  perform set_config('ma.bea', bea::text, true);
  perform set_config('ma.lena', lena::text, true);
  perform set_config('ma.mona', mona::text, true);
  perform set_config('ma.pat', pat::text, true);
  perform set_config('ma.otto', otto::text, true);
  perform set_config('ma.leo', leo::text, true);
  perform set_config('ma.quin', quin::text, true);
  perform set_config('ma.nora', nora::text, true);
  perform set_config('ma.ned', ned::text, true);
  perform set_config('ma.g1', g1::text, true);
  perform set_config('ma.g2', g2::text, true);
  perform set_config('ma.greeters', greeters::text, true);
  perform set_config('ma.ushers', ushers::text, true);
  perform set_config('ma.alone', alone::text, true);
  perform set_config('ma.shared', shared::text, true);
  perform set_config('ma.weekly', weekly::text, true);
  perform set_config('ma.both', both_host::text, true);
  perform set_config('ma.made', made::text, true);
  perform set_config('ma.away', away::text, true);
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('ma.' || _name)::uuid;
$$;

create function pg_temp.hash(_token text) returns text language sql immutable as $$
  select encode(extensions.digest(_token, 'sha256'), 'hex');
$$;

create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- rows:<n> or the SQLSTATE. The write is undone unless _keep.
create function pg_temp.try(_who text, _sql text, _keep boolean default false) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
    if not _keep then
      raise exception using errcode = 'P0U01';
    end if;
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- The same, as the server's service role.
create function pg_temp.serve(_sql text) returns text language plpgsql as $$
declare r text := 'done';
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin
    execute _sql;
  exception when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.invite_sql(_group text, _who text, _email text) returns text language sql stable as $$
  select format('select * from public.member_without_account_invite(%L, %L, %L)',
    pg_temp.id(_group), pg_temp.id(_who), _email);
$$;

create function pg_temp.open_invite(_who text) returns uuid language sql stable as $$
  select id from public.member_account_requests
  where member_id = pg_temp.id(_who) and kind = 'invite' and used_at is null;
$$;

-- The server setting the emailed token's hash on a member's open invite.
create function pg_temp.arm(_who text, _token text) returns text language sql as $$
  select pg_temp.serve(format('select public.member_account_invite_arm(%L, %L, %L)',
    pg_temp.open_invite(_who), pg_temp.id('org_a'), pg_temp.hash(_token)));
$$;

-- How many of a request's rows are left once _who has withdrawn it. Undone afterwards.
create function pg_temp.left_after_withdraw(_who text, _request uuid) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform pg_temp.enter(_who);
  begin
    perform public.member_account_request_withdraw(_request);
    set local role none;
    select count(*) into n from public.member_account_requests where id = _request;
    raise exception using errcode = 'P0U01';
  exception when sqlstate 'P0U01' then null;
  end;
  set local role none;
  return n;
end $$;

-- A setup's hold on a member's open invite, taken with _token: the claim, or the SQLSTATE.
create function pg_temp.claim(_token text, _org text default 'org_a') returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  set local role service_role;
  begin
    select c.claim::text into r
    from public.member_account_invite_claim(pg_temp.id('invite'), pg_temp.id(_org), pg_temp.hash(_token)) c;
  exception when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.complete(_claim text, _org text default 'org_a') returns text language sql as $$
  select pg_temp.serve(format('select public.member_account_invite_complete(%L, %L, %L)',
    pg_temp.id('invite'), pg_temp.id(_org), _claim));
$$;

-- How many requests are left once _who has opened a fresh invite and withdrawn it. Undone afterwards.
create function pg_temp.left_after_fresh_withdraw(_who text, _group text, _member text, _email text)
  returns bigint language plpgsql as $$
declare n bigint; req uuid;
begin
  perform pg_temp.enter(_who);
  begin
    execute pg_temp.invite_sql(_group, _member, _email) into req;
    perform public.member_account_request_withdraw(req);
    set local role none;
    select count(*) into n from public.member_account_requests where id = req;
    raise exception using errcode = 'P0U01';
  exception when sqlstate 'P0U01' then null;
  end;
  set local role none;
  return n;
end $$;

-- A link request made answerable by _who, as the route does once its email has left.
create function pg_temp.link_arm_sql(_token text) returns text language sql stable as $$
  select format('select public.member_account_link_arm(%L)',
    (select id from public.member_account_requests where token_hash = pg_temp.hash(_token)));
$$;

-- The members without an account in _group whom _who may invite or link.
create function pg_temp.convertible(_who text, _group text) returns uuid[] language plpgsql as $$
declare r uuid[];
begin
  perform pg_temp.enter(_who);
  select coalesce(array_agg(x order by x), '{}') into r
  from public.member_without_account_convertible(pg_temp.id(_group)) x;
  set local role none;
  return r;
end $$;

create function pg_temp.link_sql(_group text, _who text, _account text, _token text) returns text language sql stable as $$
  select format('select * from public.member_without_account_link_request(%L, %L, %L, %L)',
    pg_temp.id(_group), pg_temp.id(_who), pg_temp.id(_account), pg_temp.hash(_token));
$$;

create function pg_temp.confirm_sql(_token text) returns text language sql stable as $$
  select format('select * from public.member_without_account_link_confirm(%L)', pg_temp.hash(_token));
$$;

-- Everything attached to a person, as one comparable value.
create function pg_temp.holdings(_who text) returns text language sql stable as $$
  select concat_ws(' ',
    'groups:' || (select count(*) from public.group_members where profile_id = pg_temp.id(_who)),
    'teams:' || (select count(*) from public.team_members where profile_id = pg_temp.id(_who)),
    'dates:' || (select count(*) from public.serving_signup_attendees where profile_id = pg_temp.id(_who)),
    'booked:' || (select count(*) from public.serving_signups where created_by = pg_temp.id(_who)),
    'co-hosts:' || (select count(*) from public.event_hosts where profile_id = pg_temp.id(_who)));
$$;

-- An event's co-hosts in the order they are shown.
create function pg_temp.co_hosts(_event text) returns uuid[] language sql stable as $$
  select array_agg(profile_id order by created_at, profile_id) from public.event_hosts where event_id = pg_temp.id(_event);
$$;

-- Every co-host place in both churches, or every one that is neither Ned's nor Pat's.
create function pg_temp.places(_others_only boolean default false) returns text language sql stable as $$
  select string_agg(h::text, ' ' order by h.event_id, h.profile_id) from public.event_hosts h
  where not _others_only or h.profile_id not in (pg_temp.id('ned'), pg_temp.id('pat'));
$$;

-- What _who may do to an event: can_manage_event(), then can_delete_event().
create function pg_temp.event_rights(_who text, _event text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  select row(public.can_manage_event(pg_temp.id(_event)), public.can_delete_event(pg_temp.id(_event)))::text into r;
  set local role none;
  return r;
end $$;

create function pg_temp.requests() returns bigint language sql stable as $$
  select count(*) from public.member_account_requests where org_id = pg_temp.id('org_a');
$$;

-- ── The table is closed to clients ──────────────────────────────────────────
select ok(
  not has_table_privilege('authenticated', 'public.member_account_requests', 'select')
    and not has_table_privilege('authenticated', 'public.member_account_requests', 'insert')
    and not has_table_privilege('authenticated', 'public.member_account_requests', 'update')
    and not has_table_privilege('authenticated', 'public.member_account_requests', 'delete')
    and not has_table_privilege('anon', 'public.member_account_requests', 'select'),
  'no client role holds a privilege on member_account_requests');
select is(pg_temp.try('lena', 'select 1 from public.member_account_requests'), '42501',
  'a leader cannot read the requests directly');
select ok(
  not has_function_privilege('anon', 'public.member_without_account_invite(uuid, uuid, text)', 'execute')
    and not has_function_privilege('anon', 'public.member_without_account_link_request(uuid, uuid, uuid, text)', 'execute')
    and not has_function_privilege('anon', 'public.member_without_account_link_confirm(text, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.member_without_account_link_decline(text)', 'execute')
    and not has_function_privilege('anon', 'public.member_account_request_withdraw(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.member_account_invite_complete(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('anon', 'public.member_account_invite_arm(uuid, uuid, text)', 'execute')
    and not has_function_privilege('anon', 'public.member_account_link_arm(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.member_without_account_convertible(uuid)', 'execute'),
  'a signed-out visitor can call none of the functions');
select ok(
  not has_function_privilege('authenticated', 'public.member_account_invite_complete(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_account_invite_arm(uuid, uuid, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_account_invite_claim(uuid, uuid, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_account_invite_fence(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_account_invite_release(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_account_link_resolve(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.member_without_account_caller_holds_all_groups(uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.member_account_invite_complete(uuid, uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.member_account_invite_claim(uuid, uuid, text)', 'execute')
    and has_function_privilege('service_role', 'public.member_account_invite_fence(uuid, uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.member_account_invite_release(uuid, uuid, uuid)', 'execute')
    and has_function_privilege('service_role', 'public.member_account_invite_arm(uuid, uuid, text)', 'execute'),
  'only the server gives an invite its link, holds it or finishes it, and no client resolves a link on its own');

-- ── Who may invite ──────────────────────────────────────────────────────────
select is(pg_temp.try('pat', pg_temp.invite_sql('g1', 'nora', 'nora@macct.example.test')), 'MA001',
  'a plain member cannot invite');
select is(pg_temp.try('otto', pg_temp.invite_sql('g1', 'nora', 'nora@macct.example.test')), 'MA001',
  'the leader of another group cannot invite this group''s member');
select is(pg_temp.try('owner_b', pg_temp.invite_sql('g1', 'nora', 'nora@macct.example.test')), 'MA001',
  'another church''s admin cannot invite');
select is(pg_temp.try('otto', pg_temp.invite_sql('g2', 'nora', 'nora@macct.example.test')), 'MA002',
  'a leader cannot invite a member who is not in their group');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'pat', 'pat2@macct.example.test')), 'MA002',
  'a person who already has an account cannot be invited');

-- ── A member in more than one group ─────────────────────────────────────────
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'ned', 'ned@macct.example.test')), 'MA001',
  'a leader of only one of the member''s two groups cannot invite them, and is told only that it is not allowed');
select is(pg_temp.try('mona', pg_temp.invite_sql('g1', 'ned', 'ned@macct.example.test')), 'MA001',
  'nor can Manage members in only one of them');
select is(pg_temp.try('leo', pg_temp.invite_sql('g1', 'ned', 'ned@macct.example.test')), 'rows:1',
  'a leader of both groups can invite them');
select is(pg_temp.try('owner_a', pg_temp.invite_sql('g1', 'ned', 'ned@macct.example.test')), 'rows:1',
  'and so can a church admin');
select is(pg_temp.convertible('lena', 'g1'), array[pg_temp.id('nora')],
  'a leader of one group is offered the actions only for the members in no other group');
select is(pg_temp.convertible('leo', 'g1'),
  (select array_agg(x order by x) from unnest(array[pg_temp.id('nora'), pg_temp.id('ned')]) x),
  'a leader of every group the members are in is offered them for both');
select is(pg_temp.convertible('owner_a', 'g1'),
  (select array_agg(x order by x) from unnest(array[pg_temp.id('nora'), pg_temp.id('ned')]) x),
  'and so is a church admin');
select is(pg_temp.convertible('pat', 'g1'), '{}'::uuid[], 'a plain member is offered nothing');
select is(pg_temp.convertible('owner_b', 'g1'), '{}'::uuid[], 'nor is another church''s admin');

-- ── Which addresses an invite refuses ───────────────────────────────────────
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'not an address')), 'MA004',
  'an invite needs an address');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'Pat@macct.example.test')), 'MA003',
  'an address that already has an account in this church is refused, whatever its letter case');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'bea@macct.example.test')), 'MA008',
  'an address that has an account in another church is refused, with an answer of its own');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'elsewhere@macct.example.test')), 'MA008',
  'an address approved in another church is refused the same way');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'declined@macct.example.test')), 'MA005',
  'an address a church admin declined stays refused');
select is(pg_temp.try('owner_a', pg_temp.invite_sql('g1', 'nora', 'declined@macct.example.test')), 'MA005',
  'and the invite does not undo it for a church admin either');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'waiting@macct.example.test')), 'MA006',
  'an address with a request waiting in this church is refused');
select is(
  (select email from public.profiles where id = pg_temp.id('nora')), null,
  'a refused invite saves no address');
select is(pg_temp.requests(), 0::bigint, 'and no refusal leaves a request behind');

-- ── An invite ───────────────────────────────────────────────────────────────
select is(pg_temp.try('owner_a', pg_temp.invite_sql('g1', 'nora', 'nora@macct.example.test')), 'rows:1',
  'a church admin can invite');
select is(pg_temp.try('mona', pg_temp.invite_sql('g1', 'nora', 'nora@macct.example.test'), true), 'rows:1',
  'a member with Manage members can invite');
select set_config('ma.first_invite', pg_temp.open_invite('nora')::text, true);
select set_config('ma.unarmed_hash',
  (select token_hash from public.member_account_requests where id = pg_temp.id('first_invite')), true);

-- ── Only the server gives the invite a link that works ──────────────────────
select is(
  pg_temp.try('mona', format('select public.member_account_invite_arm(%L, %L, %L)',
    pg_temp.id('first_invite'), pg_temp.id('org_a'), pg_temp.hash('t-chosen'))),
  '42501', 'whoever invited cannot set the link''s token themselves');
select is(
  pg_temp.serve(format('select public.member_account_invite_arm(%L, %L, %L)',
    pg_temp.id('first_invite'), pg_temp.id('org_b'), pg_temp.hash('t-mona'))),
  'MC002', 'the server cannot set it under another church''s id');
select is(
  pg_temp.serve(format('select public.member_account_invite_arm(%L, %L, %L)',
    pg_temp.id('first_invite'), pg_temp.id('org_a'), 'not-a-hash')),
  'MC002', 'and it must be a token hash');
select is(
  (select token_hash from public.member_account_requests where id = pg_temp.id('first_invite')),
  current_setting('ma.unarmed_hash'), 'no refusal changed the request');
select is(pg_temp.arm('nora', 't-mona'), 'done', 'the server sets the hash of the token it emailed');
select is(
  (select row(kind, member_id, group_id, email, account_id, used_at, created_by)::text
     from public.member_account_requests where token_hash = pg_temp.hash('t-mona')),
  format('(invite,%s,%s,nora@macct.example.test,,,%s)', pg_temp.id('nora'), pg_temp.id('g1'), pg_temp.id('mona')),
  'the request names the member, the group, the address and who asked');
select ok(
  (select expires_at between now() + interval '13 days' and now() + interval '15 days'
     from public.member_account_requests where token_hash = pg_temp.hash('t-mona')),
  'the link lasts two weeks, set by the database');
select is(
  (select row(email, has_login)::text from public.profiles where id = pg_temp.id('nora')),
  '(nora@macct.example.test,f)',
  'the address is saved on the member, who still has no sign-in');
select is(
  (select count(*) from public.member_account_requests where token_hash = 't-mona'), 0::bigint,
  'the token itself is not stored');

-- ── Inviting again ──────────────────────────────────────────────────────────
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'Nora@macct.example.test'), true), 'rows:1',
  'a leader can send the invite again to the same address');
select is(
  (select array_agg(token_hash) from public.member_account_requests where member_id = pg_temp.id('nora')),
  array[pg_temp.hash('t-mona')],
  'and the link already sent keeps working until the new email has left');
select is(pg_temp.arm('nora', 't-resent'), 'done', 'the server then sets the new link''s hash');
select is(
  (select array_agg(token_hash) from public.member_account_requests where id = pg_temp.id('first_invite')),
  array[pg_temp.hash('t-resent')],
  'which ends the earlier link on the same request');

select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'nora.nolan@macct.example.test'), true), 'rows:1',
  'a leader can invite again at a corrected address');
select is(
  (select count(*) from public.member_account_requests
    where member_id = pg_temp.id('nora')
      and (id = pg_temp.id('first_invite') or token_hash = pg_temp.hash('t-resent'))),
  0::bigint, 'which replaces the earlier request and ends its link at once');
select is(pg_temp.requests(), 1::bigint, 'leaving one open request');
select is(pg_temp.arm('nora', 't-lena'), 'done', 'the corrected invite gets its own link');

-- ── Withdrawing ─────────────────────────────────────────────────────────────
select is(
  pg_temp.try('mona', format('select public.member_account_request_withdraw(%L)',
    (select id from public.member_account_requests where token_hash = pg_temp.hash('t-lena'))), true),
  'rows:1', 'withdrawing someone else''s request raises nothing');
select is(pg_temp.requests(), 1::bigint, 'and leaves it in place');
select is(
  pg_temp.try('owner_b', format('select public.member_account_request_withdraw(%L)',
    (select id from public.member_account_requests where token_hash = pg_temp.hash('t-lena'))), true),
  'rows:1', 'another church withdrawing it raises nothing');
select is(pg_temp.requests(), 1::bigint, 'and leaves it in place too');
select is(pg_temp.left_after_withdraw('mona', pg_temp.open_invite('nora')), 1::bigint,
  'measured the same way, someone else''s withdrawal removes nothing');
select is(pg_temp.left_after_withdraw('lena', pg_temp.open_invite('nora')), 1::bigint,
  'a request whose link has been sent cannot be withdrawn, even by whoever opened it');
select is(pg_temp.left_after_fresh_withdraw('owner_a', 'g1', 'ned', 'ned@macct.example.test'), 0::bigint,
  'whoever opened a request whose email never left can withdraw it');

-- ── Finishing an invite ─────────────────────────────────────────────────────
select set_config('ma.invite',
  (select id::text from public.member_account_requests where token_hash = pg_temp.hash('t-lena')), true);
select set_config('ma.nora_before', pg_temp.holdings('nora'), true);
select set_config('ma.people_before', (select count(*)::text from public.profiles), true);

select is(
  pg_temp.try('lena', format('select * from public.member_account_invite_claim(%L, %L, %L)',
    pg_temp.id('invite'), pg_temp.id('org_a'), pg_temp.hash('t-lena'))),
  '42501', 'a leader cannot start a setup themselves');
select is(pg_temp.claim('t-lena', 'org_b'), 'MC001', 'the server cannot hold the invite under another church''s id');
select is(pg_temp.claim('t-mona'), 'MC001', 'nor with a link that was replaced');
update public.profiles set email = 'someone.else@macct.example.test' where id = pg_temp.id('nora');
select is(pg_temp.claim('t-lena'), 'MC001', 'nor once the member''s address has been changed');
update public.profiles set email = 'nora.nolan@macct.example.test' where id = pg_temp.id('nora');

select set_config('ma.held', pg_temp.claim('t-lena'), true);
select ok(current_setting('ma.held') ~ '^[0-9a-f-]{36}$', 'the server holds the invite with the emailed link');
select is(pg_temp.claim('t-lena'), 'MC003', 'a second setup cannot start while one holds it');
select is(pg_temp.arm('nora', 't-swap'), 'MC002', 'the invite cannot be given a new link while held');
select is(
  (select token_hash from public.member_account_requests where id = pg_temp.id('invite')), pg_temp.hash('t-lena'),
  'so the link that was validated is the one being set up');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'nora.nolan@macct.example.test')), 'MA007',
  'nor sent again');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'nora.new@macct.example.test')), 'MA007',
  'nor sent to another address');
select is(
  pg_temp.try('lena', format('select public.group_member_without_account_update(%L, %L, %L, %L, %L, %L)',
    pg_temp.id('g1'), pg_temp.id('nora'), 'Nora', 'Nolan', 'nora.edit@macct.example.test', '')),
  'MA007', 'and the member''s address cannot be changed while the setup writes it to the sign-in');
select is(
  pg_temp.try('lena', format('select public.member_account_invite_complete(%L, %L, %L)',
    pg_temp.id('invite'), pg_temp.id('org_a'), current_setting('ma.held'))),
  '42501', 'a leader cannot finish an invite themselves');
select is(pg_temp.complete(current_setting('ma.held'), 'org_b'), 'MC001',
  'the server cannot finish it under another church''s id');
select is(pg_temp.complete(gen_random_uuid()::text), 'MC001', 'nor under a claim that does not hold it');

select set_config('ma.fence',
  (select pg_temp.serve(format('select set_config(%L, public.member_account_invite_fence(%L, %L, %L)::text, true)',
     'ma.fenced', pg_temp.id('invite'), pg_temp.id('org_a'), current_setting('ma.held')))), true);
select ok(current_setting('ma.fenced') ~ '^[0-9a-f-]{36}$', 'a failing setup fences the invite before it takes the sign-in back');
select is(pg_temp.complete(current_setting('ma.held')), 'MC001',
  'after which a completion under the old claim cannot land');
select is(pg_temp.claim('t-lena'), 'MC003', 'and no other setup can start before the sign-in is taken back');
select is(
  pg_temp.serve(format('select public.member_account_invite_release(%L, %L, %L)',
    pg_temp.id('invite'), pg_temp.id('org_a'), current_setting('ma.fenced'))),
  'done', 'the setup then lets the invite go');
select is(
  (select row(claim_id, claimed_at, used_at)::text from public.member_account_requests where id = pg_temp.id('invite')),
  '(,,)', 'leaving it unused and free for the link to be opened again');
select is((select has_login from public.profiles where id = pg_temp.id('nora')), false,
  'and the member still has no sign-in');

select set_config('ma.stale', pg_temp.claim('t-lena'), true);
update public.member_account_requests set claimed_at = claimed_at - interval '6 minutes' where id = pg_temp.id('invite');
select set_config('ma.held', pg_temp.claim('t-lena'), true);
select ok(current_setting('ma.held') ~ '^[0-9a-f-]{36}$', 'a hold lapses, so a setup that died holding one does not block the link for good');
select is(pg_temp.complete(current_setting('ma.stale')), 'MC001', 'and the lapsed setup can no longer finish');

select is(pg_temp.complete(current_setting('ma.held')), 'done', 'the server finishes the invite under its hold');
select is(
  (select row(has_login, email_event_reminders, email_supper_club, org_id)::text
     from public.profiles where id = pg_temp.id('nora')),
  format('(t,f,t,%s)', pg_temp.id('org_a')),
  'the same profile now has a sign-in, with Supper club email on and event reminder email at its starting value');
select is(pg_temp.holdings('nora'), current_setting('ma.nora_before'),
  'and keeps its group, team and serving date');
select is((select count(*)::text from public.profiles), current_setting('ma.people_before'),
  'no second person is made');
select isnt(
  (select used_at from public.member_account_requests where id = pg_temp.id('invite')), null,
  'the invite is used up');
select is(pg_temp.complete(current_setting('ma.held')), 'done',
  'finishing it a second time under the same hold changes nothing and raises nothing');
update public.profiles set email_supper_club = false where id = pg_temp.id('nora');
select is(pg_temp.complete(current_setting('ma.held')), 'done',
  'nor does finishing it again after the person turned Supper club email off');
select is(
  (select email_supper_club from public.profiles where id = pg_temp.id('nora')), false,
  'which stays off');
select is(
  pg_temp.serve(format('select set_config(%L, coalesce(public.member_account_invite_fence(%L, %L, %L)::text, %L), true)',
    'ma.after', pg_temp.id('invite'), pg_temp.id('org_a'), current_setting('ma.held'), 'finished')),
  'done', 'a fence after the setup finished raises nothing');
select is(current_setting('ma.after'), 'finished', 'and says the setup finished, so nothing is taken back');
select is(pg_temp.claim('t-lena'), 'MC004', 'a used invite cannot be held again');
select is(
  pg_temp.serve(format('select public.member_account_invite_arm(%L, %L, %L)',
    pg_temp.id('invite'), pg_temp.id('org_a'), pg_temp.hash('t-late'))),
  'MC002', 'and a used invite cannot be given a new link');
select is(pg_temp.try('lena', pg_temp.invite_sql('g1', 'nora', 'again@macct.example.test')), 'MA002',
  'and the person cannot be invited again, because they have an account');

-- ── Who may ask an account to take a member over ────────────────────────────
select is(pg_temp.try('mona', pg_temp.link_sql('g1', 'ned', 'pat', 'l-mona')), 'ML002',
  'Manage members is not enough to link');
select is(pg_temp.try('pat', pg_temp.link_sql('g1', 'ned', 'pat', 'l-pat')), 'ML002',
  'a plain member cannot link, even to their own account');
select is(pg_temp.try('owner_b', pg_temp.link_sql('g1', 'ned', 'bea', 'l-b')), 'ML002',
  'another church''s admin cannot link');
select is(pg_temp.try('lena', pg_temp.link_sql('g2', 'ned', 'pat', 'l-lena')), 'ML002',
  'a leader cannot link through a group they do not lead');
select is(pg_temp.try('lena', pg_temp.link_sql('g1', 'ned', 'pat', 'l-lena')), 'ML002',
  'a leader of only one of the member''s two groups cannot link them');
select is(pg_temp.try('otto', pg_temp.link_sql('g2', 'nora', 'pat', 'l-otto')), 'ML003',
  'a leader cannot link a person who is not a member without an account in their group');
select is(pg_temp.try('lena', pg_temp.link_sql('g1', 'pat', 'quin', 'l-lena')), 'ML003',
  'a person with an account cannot be linked away');
select is(pg_temp.try('leo', pg_temp.link_sql('g1', 'ned', 'bea', 'l-leo')), 'ML004',
  'a leader cannot link to an account in another church');
select is(pg_temp.try('owner_a', pg_temp.link_sql('g1', 'ned', 'bea', 'l-admin')), 'ML004',
  'and neither can a church admin');
select is(pg_temp.try('leo', pg_temp.link_sql('g1', 'ned', 'ned', 'l-leo')), 'ML004',
  'a member without an account is not an account to link to');
select is(pg_temp.requests(), 1::bigint, 'no refusal leaves a request behind');

-- ── A link request moves nothing ────────────────────────────────────────────
select set_config('ma.ned_before', pg_temp.holdings('ned'), true);
select set_config('ma.pat_before', pg_temp.holdings('pat'), true);
select set_config('ma.places_before', pg_temp.places(), true);
select set_config('ma.others_before', pg_temp.places(true), true);
select is(pg_temp.try('owner_a', pg_temp.link_sql('g1', 'ned', 'quin', 'l-admin')), 'rows:1',
  'a church admin can ask');
select is(pg_temp.try('leo', pg_temp.link_sql('g1', 'ned', 'pat', 'l-first'), true), 'rows:1',
  'a leader of every group the member is in can ask');
select is(pg_temp.holdings('ned'), current_setting('ma.ned_before'), 'asking moves nothing off the member');
select is(pg_temp.holdings('pat'), current_setting('ma.pat_before'), 'and nothing onto the account');
select ok(
  (select kind = 'link' and account_id = pg_temp.id('pat') and email is null
      and expires_at between now() + interval '6 days' and now() + interval '8 days'
     from public.member_account_requests where token_hash = pg_temp.hash('l-first')),
  'the request names the account and lasts a week');

-- ── A request is answerable once its email has left ─────────────────────────
select is(
  pg_temp.try('pat', format('select * from public.member_without_account_link_preview(%L)', pg_temp.hash('l-first'))),
  'ML001', 'the account holder cannot answer a request whose email has not left');
select is(pg_temp.try('lena', pg_temp.link_arm_sql('l-first')), 'ML006',
  'only whoever asked can make it answerable');
select is(pg_temp.try('leo', pg_temp.link_arm_sql('l-first'), true), 'rows:1',
  'whoever asked makes it answerable once the email has left');

-- ── Only the account holder answers ─────────────────────────────────────────
select is(pg_temp.try('leo', pg_temp.confirm_sql('l-first')), 'ML001',
  'the leader who asked cannot confirm it');
select is(pg_temp.try('owner_a', pg_temp.confirm_sql('l-first')), 'ML001',
  'a church admin who is not the account holder cannot confirm it');
select is(pg_temp.try('mona', pg_temp.confirm_sql('l-first')), 'ML001',
  'another member of the church cannot confirm it');
select is(pg_temp.try('bea', pg_temp.confirm_sql('l-first')), 'ML001',
  'an account in another church cannot confirm it');
select is(pg_temp.try('pat', pg_temp.confirm_sql('l-unknown')), 'ML001',
  'a token nobody issued is refused the same way');
select is(
  pg_temp.try('lena', format('select public.member_without_account_link_decline(%L)', pg_temp.hash('l-first'))),
  'ML001', 'and nobody but the account holder can decline it');

select is(
  pg_temp.try('lena', format('select * from public.member_without_account_link_preview(%L)', pg_temp.hash('l-first'))),
  'ML001', 'or read what it asks');
select is(
  pg_temp.try('bea', format('select * from public.member_without_account_link_preview(%L)', pg_temp.hash('l-first'))),
  'ML001', 'and an account in another church reads nothing of it');
select pg_temp.enter('pat');
select is(
  (select row(member_name, group_name, requester_name)::text
     from public.member_without_account_link_preview(pg_temp.hash('l-first'))),
  '("Ned Nash","group one","Leo Long")',
  'the account holder is shown the member, the group and who asked');
set local role none;

update public.member_account_requests set expires_at = now() - interval '1 minute'
  where token_hash = pg_temp.hash('l-first');
select is(pg_temp.try('pat', pg_temp.confirm_sql('l-first')), 'ML001', 'an expired link is refused');
update public.member_account_requests set expires_at = now() + interval '7 days'
  where token_hash = pg_temp.hash('l-first');

select is(pg_temp.holdings('ned'), current_setting('ma.ned_before'), 'no refusal moved anything off the member');
select is(pg_temp.holdings('pat'), current_setting('ma.pat_before'), 'or onto the account');
select is(pg_temp.places(), current_setting('ma.places_before'), 'and asking, a refusal and an expired link leave every co-host in place');

-- ── Declining ───────────────────────────────────────────────────────────────
select is(
  pg_temp.try('pat', format('select public.member_without_account_link_decline(%L)', pg_temp.hash('l-first')), true),
  'rows:1', 'the account holder can decline');
select is(pg_temp.try('pat', pg_temp.confirm_sql('l-first')), 'ML001', 'a declined link cannot be confirmed afterwards');
select is(pg_temp.holdings('ned'), current_setting('ma.ned_before'), 'declining moves nothing');
select is(pg_temp.places(), current_setting('ma.places_before'), 'and leaves every co-host in place');

-- ── Confirming ──────────────────────────────────────────────────────────────
select is(pg_temp.try('leo', pg_temp.link_sql('g1', 'ned', 'pat', 'l-old'), true), 'rows:1', 'the leader asks again');
select is(pg_temp.try('leo', pg_temp.link_arm_sql('l-old'), true), 'rows:1', 'and the email leaves');
select is(pg_temp.try('leo', pg_temp.link_sql('g1', 'ned', 'pat', 'l-second'), true), 'rows:1', 'and asks once more');
select is(
  pg_temp.try('pat', format('select * from public.member_without_account_link_preview(%L)', pg_temp.hash('l-old'))),
  'rows:1', 'until the new email has left, the link already delivered still works');
select is(pg_temp.left_after_withdraw('leo', (select id from public.member_account_requests where token_hash = pg_temp.hash('l-old'))),
  1::bigint, 'and a failed resend cannot withdraw it');
select is(pg_temp.try('leo', pg_temp.link_arm_sql('l-second'), true), 'rows:1', 'the new email leaves');
select is(pg_temp.try('pat', pg_temp.confirm_sql('l-old')), 'ML001', 'and the replaced link no longer works');

select set_config('ma.people_before', (select count(*)::text from public.profiles), true);
select is(pg_temp.try('pat', pg_temp.confirm_sql('l-second'), true), 'rows:1', 'the account holder confirms');

select is(
  (select count(*) from public.profiles where id = pg_temp.id('ned'))
    + (select count(*) from auth.users where id = pg_temp.id('ned')),
  0::bigint, 'the member without an account is gone');
select is((select count(*)::text from public.profiles),
  (current_setting('ma.people_before')::int - 1)::text, 'and nobody else is');
select is(
  (select array_agg(g.name order by g.name) from public.group_members gm
     join public.groups g on g.id = gm.group_id where gm.profile_id = pg_temp.id('pat')),
  array['group one', 'group two'],
  'the account is in the group both were in once, and in the group only the member was in');
select is(
  (select count(*) from public.group_member_labels l
     join public.group_members gm on gm.id = l.group_member_id
    where gm.profile_id = pg_temp.id('pat') and gm.group_id = pg_temp.id('g1')),
  1::bigint, 'the member''s label comes along');
select is(
  (select array_agg(t.name || ':' || tm.is_leader order by t.name) from public.team_members tm
     join public.teams t on t.id = tm.team_id where tm.profile_id = pg_temp.id('pat')),
  array['Greeters:false', 'Ushers:false'],
  'the account is on the shared team once, as it was, and on the member''s other team');
select is(
  (select array_agg(profile_id) from public.serving_signup_attendees where signup_id = pg_temp.id('alone')),
  array[pg_temp.id('pat')], 'the date the member held alone is the account''s');
select is(
  (select array_agg(profile_id) from public.serving_signup_attendees where signup_id = pg_temp.id('shared')),
  array[pg_temp.id('pat')], 'the date both held keeps one attendee');
select is(
  (select count(*) from public.serving_signups
    where id in (pg_temp.id('alone'), pg_temp.id('shared')) and created_by = pg_temp.id('pat')),
  2::bigint, 'and neither date was lost with the member');
select is(
  (select array_agg(r.occurrence_date || ':' || r.status order by r.occurrence_date) from public.rsvps r
    where r.user_id = pg_temp.id('pat') and r.event_id = pg_temp.id('weekly')),
  array['2030-01-06:yes', '2030-01-13:no'],
  'the member''s event reply moves, and on the date both answered the account''s own stays');
select is(
  (select array_agg(f.occurrence_date || ':' || f.food_needs) from public.event_answer_food_needs f
    where f.profile_id = pg_temp.id('pat') and f.event_id = pg_temp.id('weekly')),
  array['2030-01-06:No milk'], 'its food needs move with it, and none onto the account''s own reply');
select is(
  (select array_agg(a.occurrence_date) from public.event_choice_answers a where a.profile_id = pg_temp.id('pat')),
  array['2030-01-06'::date], 'and so does its choice');
select is(
  (select a.status || ' ' || (a.created_at = '2029-12-01Z') || ' ' || f.food_needs from public.event_series_answers a
     join public.event_series_food_needs f using (event_id, profile_id) where a.profile_id = pg_temp.id('pat')),
  'yes true No milk', 'its answer for every date moves too, with its place in line and its food needs');
select is(
  (select string_agg(r.status || ':' || r.from_series, ' ' order by r.occurrence_date) from public.rsvps r
    where r.event_id = pg_temp.id('every') and r.user_id = pg_temp.id('pat')),
  'yes:true yes:true no:false', 'with the dates it filled, and the one the account answered stays theirs');

-- ── Co-host places ──────────────────────────────────────────────────────────
select is(pg_temp.co_hosts('weekly'), array[pg_temp.id('mona'), pg_temp.id('pat'), pg_temp.id('leo')],
  'the account co-hosts the repeating event in the member''s place');
select is(
  (select created_at from public.event_hosts where event_id = pg_temp.id('weekly') and profile_id = pg_temp.id('pat')),
  '2029-12-02Z'::timestamptz, 'which keeps the time the member became a co-host');
select is(pg_temp.co_hosts('both'), array[pg_temp.id('mona'), pg_temp.id('pat')],
  'where both were co-hosts the account is one once, in its own place');
select is(
  (select created_at from public.event_hosts where event_id = pg_temp.id('both') and profile_id = pg_temp.id('pat')),
  '2029-12-03Z'::timestamptz, 'which keeps its own time');
select is(pg_temp.co_hosts('made'), array[pg_temp.id('mona')],
  'an event the account made does not list its maker as a co-host');
select is((select created_by from public.events where id = pg_temp.id('made')), pg_temp.id('pat'),
  'and the account is still who made it');
select is(pg_temp.co_hosts('away'), array[pg_temp.id('pat')],
  'the account co-hosts the event in the group only the member was in');
select is(pg_temp.places(true), current_setting('ma.others_before'),
  'nobody else''s place changes, in this church or another');

select is(pg_temp.event_rights('pat', 'weekly'), '(t,f)', 'the account edits the repeating event and cannot delete it');
select is(pg_temp.event_rights('pat', 'away'), '(t,f)', 'nor the event in the other group');
select is(pg_temp.event_rights('pat', 'made'), '(t,t)', 'and still does both with the event they made');
select is(pg_temp.try('pat', format('update public.events set title = %L where id = %L', 'Saved', pg_temp.id(e))), 'rows:1',
  'the account saves a change to the event: ' || e)
from unnest(array['weekly', 'away']) e;
select is(pg_temp.try('pat', format(
  'insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date) values (%L, %L, %L, %L, %L, %L)',
  pg_temp.id('org_a'), pg_temp.id('g1'), 'One date', '2030-01-13 11:00Z', pg_temp.id('weekly'), '2030-01-13 10:00Z')), 'rows:1',
  'and saves one date of the repeating event');
select is(pg_temp.try('pat', format('delete from public.events where id = %L', pg_temp.id('weekly'))), 'rows:0',
  'but deletes nothing');
select is(pg_temp.try('pat', format(
  'insert into public.event_hosts (org_id, event_id, group_id, profile_id) values (%L, %L, %L, %L)',
  pg_temp.id('org_a'), pg_temp.id('weekly'), pg_temp.id('g1'), pg_temp.id('lena'))), '42501',
  'adds no co-host');
select is(pg_temp.try('pat', format('delete from public.event_hosts where event_id = %L and profile_id = %L',
  pg_temp.id('weekly'), pg_temp.id('mona'))), 'rows:0', 'and removes none');

select is(pg_temp.try('pat', pg_temp.confirm_sql('l-second')), 'ML001', 'a confirmed link cannot be used again');
select is(
  (select count(*) from public.member_account_requests where kind = 'link'), 0::bigint,
  'no link request outlives the member');
select is(pg_temp.holdings('nora'), current_setting('ma.nora_before'),
  'another person in the same group is untouched');

select * from finish();
rollback;
