-- Requests to join a team: who can turn them on, ask, cancel, see and answer,
-- for an ordinary team, the prayer team and a team that gives permissions;
-- what ends a request without an answer; and the notices each step owes.
--
-- Run it through the container of the branch's own database (never
-- `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/team_join_requests_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- Org A, group G. lea leads the group. Greeters is an ordinary team that
-- ava leads; Prayer is the group's prayer team that pia leads; Keys gives a
-- permission and kit leads it; Ushers takes no requests and uma leads it.
-- mgr holds Manage teams. adm is a church admin in the group with no other
-- role. mem, ned, oli, quin, ruth and tia are members on no team. pen is pending.
-- hal is in the church, in another group. far is in org B.
-- Four people in G must not count as able to answer: cal holds only the
-- calendar permission, hma holds Manage teams in Group H alone, htm is on a
-- team of Group H that gives it, and pld is a leader of G who is pending.
do $$
declare
  org_a uuid; org_b uuid; who text; _id uuid; grp uuid; grp_h uuid; grp_b uuid; _org uuid; _grp uuid;
  greeters uuid; prayer uuid; keys uuid; ushers uuid; team_b uuid; office_h uuid;
begin
  org_a := public.provision_organization('Ask Org A', 'owner-a@ask.example.test');
  org_b := public.provision_organization('Ask Org B', 'owner-b@ask.example.test');
  insert into ids values ('org_a', org_a), ('org_b', org_b);
  insert into public.groups (org_id, name) values (org_a, 'Group G') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'Group H') returning id into grp_h;
  insert into public.groups (org_id, name) values (org_b, 'Group B') returning id into grp_b;
  insert into ids values ('grp', grp), ('grp_h', grp_h), ('grp_b', grp_b);
  foreach who in array array['lea', 'ava', 'pia', 'kit', 'uma', 'mgr', 'adm', 'mem', 'ned', 'oli', 'quin', 'ruth', 'tia', 'pen', 'hal', 'far', 'cal', 'hma', 'htm', 'pld'] loop
    _id := gen_random_uuid();
    _org := case who when 'far' then org_b else org_a end;
    _grp := case who when 'far' then grp_b when 'hal' then grp_h else grp end;
    insert into public.access_requests (org_id, name, email, status)
      values (_org, who, who || '@ask.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@ask.example.test');
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (_org, _grp, _id, case when who in ('lea', 'hal', 'far', 'pld') then 'leader' else 'member' end)
      on conflict do nothing;
    insert into ids values (who, _id);
  end loop;
  update public.profiles set first_name = 'Mem', last_name = 'Sample', preferred_name = 'Memmy' where id = pg_temp.id('mem');
  update public.profiles set role = 'admin' where id = pg_temp.id('adm');
  update public.profiles set role = 'pending' where id in (pg_temp.id('pen'), pg_temp.id('pld'));

  insert into public.teams (org_id, group_id, name) values (org_a, grp, 'Greeters') returning id into greeters;
  insert into public.teams (org_id, group_id, name) values (org_a, grp, 'Prayer') returning id into prayer;
  insert into public.teams (org_id, group_id, name) values (org_a, grp, 'Keys') returning id into keys;
  insert into public.teams (org_id, group_id, name, is_serving_role) values (org_a, grp, 'Ushers', true) returning id into ushers;
  insert into public.teams (org_id, group_id, name) values (org_b, grp_b, 'Org B team') returning id into team_b;
  insert into ids values ('greeters', greeters), ('prayer', prayer), ('keys', keys), ('ushers', ushers), ('team_b', team_b);
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, greeters, pg_temp.id('ava'), true),
    (org_a, prayer, pg_temp.id('pia'), true),
    (org_a, keys, pg_temp.id('kit'), true),
    (org_a, ushers, pg_temp.id('uma'), true);
  insert into public.group_settings (org_id, group_id, prayer_team_id) values (org_a, grp, prayer)
    on conflict (group_id) do update set prayer_team_id = excluded.prayer_team_id;
  insert into public.team_permissions (org_id, team_id, group_id, permission) values (org_a, keys, grp, 'calendar');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, pg_temp.id('mgr'), 'teams'), (org_a, grp, pg_temp.id('cal'), 'calendar');

  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_h, pg_temp.id('hma'), 'member'), (org_a, grp_h, pg_temp.id('htm'), 'member');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp_h, pg_temp.id('hma'), 'teams');
  insert into public.teams (org_id, group_id, name) values (org_a, grp_h, 'Group H office') returning id into office_h;
  insert into public.team_permissions (org_id, team_id, group_id, permission) values (org_a, office_h, grp_h, 'teams');
  insert into public.team_members (org_id, team_id, profile_id) values (org_a, office_h, pg_temp.id('htm'));
end $$;

-- Runs one statement as a person: the rows it touched, or the SQLSTATE.
create function pg_temp.run_as(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    execute _sql;
    get diagnostics n = row_count;
    out := n::text;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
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

create function pg_temp.ask(_who text, _team text) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_join_request_ask(%L)', pg_temp.id(_team)));
$$;
-- _asked is when the request on the person's screen was made: now(), for one
-- made in this transaction.
create function pg_temp.cancel(_who text, _team text, _asked timestamptz default now()) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_join_request_cancel(%L, %L)', pg_temp.id(_team), _asked));
$$;
-- The waiting request of a person for a team.
create function pg_temp.waiting(_who text, _team text) returns uuid language sql stable as $$
  select r.id from public.team_join_requests r
  where r.profile_id = pg_temp.id(_who) and r.team_id = pg_temp.id(_team) and r.status = 'pending';
$$;
create function pg_temp.answer(_who text, _request uuid, _approve boolean) returns text language sql as $$
  select pg_temp.read_as(_who, format('select public.team_join_request_answer(%L, %L)', _request, _approve));
$$;
create function pg_temp.set_open(_who text, _team text, _on boolean) returns text language sql as $$
  select pg_temp.run_as(_who, format('select public.team_requests_set(%L, %L)', pg_temp.id(_team), _on));
$$;
-- Who is owed a notice of a kind for a request, in name order.
create function pg_temp.owed(_request uuid, _kind text) returns text language sql stable as $$
  select coalesce(string_agg(i.name, ' ' order by i.name), '-')
  from public.team_join_notices n join ids i on i.id = n.recipient_id
  where n.request_id = _request and n.kind = _kind;
$$;

-- ── Shape ───────────────────────────────────────────────────────────────────
select col_default_is('public', 'teams', 'join_requests_open', 'false', 'a team takes no requests until someone turns it on');
select is((select count(*) from public.teams where join_requests_open), 0::bigint, 'and none that exists does');
select is_definer('public', fn, 'SECURITY DEFINER: ' || fn)
from unnest(array['team_requests_set', 'team_join_request_ask', 'team_join_request_cancel', 'team_join_request_answer',
  'can_answer_team_requests', 'serving_team_access', 'serving_menu_groups', 'team_join_requests_waiting']) fn;
select ok(
  not has_function_privilege('anon', sig, 'execute') and has_function_privilege('authenticated', sig, 'execute'),
  'only a signed-in person may execute ' || sig)
from unnest(array['public.team_requests_set(uuid, boolean)', 'public.team_join_request_ask(uuid)',
  'public.team_join_request_cancel(uuid, timestamp with time zone)', 'public.team_join_request_answer(uuid, boolean)',
  'public.serving_team_access(uuid)', 'public.serving_menu_groups()', 'public.team_join_requests_waiting(uuid)']) sig;
select ok(
  not has_function_privilege('anon', sig, 'execute') and not has_function_privilege('authenticated', sig, 'execute')
  and has_function_privilege('service_role', sig, 'execute'),
  'only the service key may execute ' || sig)
from unnest(array['public.team_request_approvers(uuid)', 'public.team_join_notices_claim(uuid, integer, uuid[])',
  'public.team_join_notices_mark(uuid, uuid[], text, timestamp with time zone)', 'public.team_join_notices_prune(uuid)']) sig;
select ok(
  not has_table_privilege('authenticated', 'public.team_join_requests', 'insert')
  and not has_table_privilege('authenticated', 'public.team_join_requests', 'update')
  and not has_table_privilege('authenticated', 'public.team_join_requests', 'delete')
  and not has_column_privilege('authenticated', 'public.team_join_requests', 'answered_by', 'select')
  and has_column_privilege('authenticated', 'public.team_join_requests', 'answered_at', 'select'),
  'a client writes no request and reads no answerer');
select ok(
  not has_table_privilege('authenticated', 'public.team_join_notices', 'select')
  and not has_table_privilege('anon', 'public.team_join_requests', 'select'),
  'a client reads no notice, and a signed-out caller no request');

-- ── The switch ──────────────────────────────────────────────────────────────
select is(pg_temp.set_open(who, 'greeters', true), '42501', who || ' cannot turn it on for Greeters')
from unnest(array['adm', 'mem', 'uma', 'pen', 'hal', 'far']) who;
select is((select join_requests_open from public.teams where id = pg_temp.id('greeters')), false, 'and it stayed off');
select is(pg_temp.run_as('adm', format('update public.teams set join_requests_open = true where id = %L', pg_temp.id('greeters'))),
  '42501', 'a church admin cannot write the column either');
select is(pg_temp.run_as('adm', format('update public.teams set description = ''Welcomes people'' where id = %L', pg_temp.id('greeters'))),
  '1', 'while a church admin still edits the rest of a team');
select is(pg_temp.run_as('adm', format(
    'insert into public.teams (group_id, name, join_requests_open) values (%L, ''Opened by admin'', true)', pg_temp.id('grp'))),
  '42501', 'and cannot add a team that already takes requests');
select is(pg_temp.set_open('ava', 'greeters', true), '1', 'the team''s lead turns it on');
select is((select join_requests_open from public.teams where id = pg_temp.id('greeters')), true, 'and it is on');
select is(pg_temp.set_open('ava', 'greeters', null), '22004', 'on or off must be said');
select is(pg_temp.set_open('mgr', 'greeters', false), '1', 'someone with Manage teams turns it off');
select is(pg_temp.set_open('lea', 'greeters', true), '1', 'a leader turns it on');
select is(pg_temp.set_open('pia', 'prayer', true), '1', 'the prayer team''s lead turns it on for the prayer team');
select is(pg_temp.set_open('kit', 'keys', true), '1', 'the lead of a team that gives permissions turns it on');
select is(pg_temp.run_as('ava', format('update public.teams set name = ''Renamed'' where id = %L', pg_temp.id('greeters'))),
  '0', 'the switch gives a team lead no way to change the team''s details');
select is(pg_temp.run_as('mgr', format('update public.teams set join_requests_open = true where id = %L', pg_temp.id('greeters'))),
  '1', 'someone with Manage teams may also write the column with the rest of the team');
update public.teams set join_requests_open = true where id = pg_temp.id('team_b');

-- ── Asking ──────────────────────────────────────────────────────────────────
select is(pg_temp.ask('mem', 'ushers'), 'TJ002', 'a team with the setting off takes no request');
select is(pg_temp.ask('mem', 'greeters'), '1', 'a member asks to join a team that is not a serving role and has no sign-ups');
select is((select status from public.team_join_requests where id = pg_temp.waiting('mem', 'greeters')), 'pending', 'the request waits');
select is(pg_temp.owed(pg_temp.waiting('mem', 'greeters'), 'asked'), 'ava lea mgr',
  'a notice is owed to the leader, the team''s lead and the person with Manage teams, and nobody else');
select is(pg_temp.ask('mem', 'greeters'), '1', 'asking twice is no error');
select is((select count(*) from public.team_join_requests where profile_id = pg_temp.id('mem') and team_id = pg_temp.id('greeters')),
  1::bigint, 'and leaves one request');
select is((select count(*) from public.team_join_notices where request_id = pg_temp.waiting('mem', 'greeters')),
  3::bigint, 'with no second notice');
select is(pg_temp.ask('mem', 'prayer'), '1', 'the same person can ask a second team');
select is(pg_temp.owed(pg_temp.waiting('mem', 'prayer'), 'asked'), 'lea pia', 'the prayer team''s request goes to the leader and its lead only');
select is(pg_temp.ask('mem', 'keys'), '1', 'and a third');
select is(pg_temp.owed(pg_temp.waiting('mem', 'keys'), 'asked'), 'lea', 'a request for a team that gives permissions goes to the leader only');
select is(pg_temp.ask('ava', 'greeters'), 'TJ003', 'a person on the team cannot ask');
select is(pg_temp.ask(who, 'greeters'), 'TJ001', who || ' cannot ask to join Greeters')
from unnest(array['pen', 'hal', 'far']) who;
select is(pg_temp.ask('mem', 'team_b'), 'TJ001', 'nobody asks to join a team of another church');
select is(pg_temp.ask('lea', 'greeters'), '1', 'a leader who is not on the team may ask, though no screen offers it');
select is(pg_temp.owed(pg_temp.waiting('lea', 'greeters'), 'asked'), 'ava mgr', 'and is owed no notice of their own request');
select is(pg_temp.cancel('lea', 'greeters'), '1', 'they cancel it');

-- ── Who sees a waiting request ──────────────────────────────────────────────
create function pg_temp.sees(_who text, _team text) returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select count(*) from public.team_join_requests where team_id = %L and status = ''pending''', pg_temp.id(_team)));
$$;
select is(pg_temp.sees(who, 'greeters'), '1', who || ' sees the request for Greeters')
from unnest(array['mem', 'lea', 'ava', 'mgr']) who;
select is(pg_temp.sees(who, 'greeters'), '0', who || ' sees no request for Greeters')
from unnest(array['ned', 'adm', 'uma', 'pia', 'kit', 'pen', 'hal', 'far', 'cal', 'hma', 'htm', 'pld']) who;
select is(pg_temp.sees(who, 'prayer'), '1', who || ' sees the request for the prayer team')
from unnest(array['mem', 'lea', 'pia']) who;
select is(pg_temp.sees(who, 'prayer'), '0', who || ' sees no request for the prayer team')
from unnest(array['mgr', 'ava', 'adm', 'ned']) who;
select is(pg_temp.sees(who, 'keys'), '1', who || ' sees the request for the team that gives permissions')
from unnest(array['mem', 'lea']) who;
select is(pg_temp.sees(who, 'keys'), '0', who || ' sees no request for the team that gives permissions')
from unnest(array['kit', 'mgr', 'adm', 'ned']) who;
select is(pg_temp.read_as('lea', 'select count(*) from (select answered_by from public.team_join_requests) x'), '42501',
  'nobody reads who answered');
select is(pg_temp.read_as('lea', 'select count(*) from (select * from public.team_join_requests) x'), '42501',
  'so a read of every column is refused');
select is(pg_temp.read_as('lea', format('select count(*) from public.team_join_requests_waiting(%L)', pg_temp.id('grp'))), '3',
  'the leader has three requests to answer');
select is(pg_temp.read_as('mgr', format('select count(*) from public.team_join_requests_waiting(%L)', pg_temp.id('grp'))), '1',
  'the person with Manage teams has one');
select is(pg_temp.read_as(who, format('select count(*) from public.team_join_requests_waiting(%L)', pg_temp.id('grp'))), '0',
  who || ' has none, not even their own')
from unnest(array['mem', 'adm', 'uma', 'far']) who;

-- ── Who can answer ──────────────────────────────────────────────────────────
select is(pg_temp.answer(who, pg_temp.waiting('mem', 'greeters'), true), 'TJ004', who || ' cannot answer for Greeters')
from unnest(array['adm', 'uma', 'ned', 'mem', 'pia', 'pen', 'hal', 'far', 'cal', 'hma', 'htm', 'pld']) who;
select is(pg_temp.answer('mgr', pg_temp.waiting('mem', 'prayer'), true), 'TJ004',
  'someone with Manage teams cannot answer for the prayer team');
select is(pg_temp.answer(who, pg_temp.waiting('mem', 'keys'), true), 'TJ004',
  who || ' cannot answer for a team that gives permissions')
from unnest(array['kit', 'mgr']) who;
select is(pg_temp.answer('lea', pg_temp.waiting('mem', 'greeters'), null), '22004', 'approve or decline must be said');
select is((select count(*) from public.team_join_requests where profile_id = pg_temp.id('mem') and status = 'pending'),
  3::bigint, 'and every refused answer left the requests waiting');

-- A pending person's request is hidden and cannot be answered.
update public.profiles set role = 'pending' where id = pg_temp.id('mem');
select is(pg_temp.sees('ava', 'greeters'), '0', 'the request of a person who became pending is hidden');
select is(pg_temp.read_as('lea', format('select count(*) from public.team_join_requests_waiting(%L)', pg_temp.id('grp'))), '0',
  'and is not among the requests to answer');
select is(pg_temp.answer('ava', pg_temp.waiting('mem', 'greeters'), true), 'TJ004', 'and cannot be answered');
update public.profiles set role = 'member' where id = pg_temp.id('mem');
select is(pg_temp.sees('ava', 'greeters'), '1', 'it shows again when they are approved');

-- ── Approve ─────────────────────────────────────────────────────────────────
insert into ids select 'req_mem', pg_temp.waiting('mem', 'greeters');
select is(pg_temp.answer('ava', pg_temp.id('req_mem'), true), 'approved', 'the team''s lead approves');
select is(
  (select is_leader::text || ' ' || (assigned_by = pg_temp.id('ava'))::text from public.team_members
    where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('mem')),
  'false true', 'the person is on the team as a member, never a lead');
select is(
  (select status || ' ' || (answered_at is not null)::text || ' ' || (answered_by = pg_temp.id('ava'))::text
    from public.team_join_requests where id = pg_temp.id('req_mem')),
  'approved true true', 'the request holds the answer, its date and who answered');
select is(pg_temp.owed(pg_temp.id('req_mem'), 'approved'), 'mem', 'and the person is owed the approved notice');
select is(pg_temp.answer('lea', pg_temp.id('req_mem'), false), 'TJ004', 'a second answer finds it no longer waiting');
select is((select status from public.team_join_requests where id = pg_temp.id('req_mem')), 'approved', 'and the first answer stands');
select is(pg_temp.ask('mem', 'greeters'), 'TJ003', 'an approved person cannot ask again');
select is(pg_temp.read_as('mem', format('select count(*) from public.team_join_requests where id = %L', pg_temp.id('req_mem'))), '1',
  'the person reads their answered request');
-- By id and with no status filter, so only the read policy can hide it.
create function pg_temp.reads(_who text, _request text) returns text language sql as $$
  select pg_temp.read_as(_who, format('select count(*) from public.team_join_requests where id = %L', pg_temp.id(_request)));
$$;
select is(pg_temp.reads(who, 'req_mem'), '0', who || ', who could answer it, does not read the approved request')
from unnest(array['ava', 'lea', 'mgr']) who;
select is(pg_temp.answer('pia', pg_temp.waiting('mem', 'prayer'), true), 'approved', 'the prayer team''s lead approves for the prayer team');
select is(pg_temp.answer('lea', pg_temp.waiting('mem', 'keys'), true), 'approved', 'a leader approves for a team that gives permissions');

-- ── Decline, and ask again ──────────────────────────────────────────────────
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks');
insert into ids select 'req_ned', pg_temp.waiting('ned', 'greeters');
select is(pg_temp.answer('mgr', pg_temp.id('req_ned'), false), 'declined', 'someone with Manage teams declines');
select is((select count(*) from public.team_members where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('ned')),
  0::bigint, 'a declined person is not on the team');
select is(pg_temp.owed(pg_temp.id('req_ned'), 'declined'), 'ned', 'and is owed the declined notice');
select is(pg_temp.reads('ned', 'req_ned'), '1', 'the person reads their declined request');
select is(pg_temp.reads(who, 'req_ned'), '0', who || ', who could answer it, does not read the declined request')
from unnest(array['ava', 'lea', 'mgr']) who;
update public.team_join_requests set created_at = now() - interval '1 day', answered_at = now() - interval '1 hour'
  where id = pg_temp.id('req_ned');
select is(pg_temp.read_as('ned', format('select public.team_join_request_ask(%L) = now()', pg_temp.id('greeters'))), 'true',
  'they ask again at once, and are told when the request was made');
select is(pg_temp.read_as('ned', format('select public.team_join_request_ask(%L) = now()', pg_temp.id('greeters'))), 'true',
  'as they are when they ask twice');
select isnt(pg_temp.waiting('ned', 'greeters'), pg_temp.id('req_ned'), 'which is a new request');
select is(pg_temp.owed(pg_temp.waiting('ned', 'greeters'), 'asked'), 'ava lea mgr', 'with its own notices');

-- ── Cancel ──────────────────────────────────────────────────────────────────
insert into ids select 'req_ned2', pg_temp.waiting('ned', 'greeters');
select is(pg_temp.cancel('ava', 'greeters'), '1', 'cancelling with nothing asked is no error');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ned2')), 1::bigint,
  'and nobody cancels another person''s request');
select is(pg_temp.cancel('ned', 'greeters'), '1', 'ned cancels');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ned2')), 0::bigint, 'a cancelled request is deleted');
select is((select count(*) from public.team_join_notices where request_id = pg_temp.id('req_ned2')), 0::bigint,
  'with the notices it owed, so nobody is told');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ned')), 1::bigint, 'the answered one before it is kept');
select is(pg_temp.cancel('ned', 'greeters'), '1', 'cancelling it again is no error, though an older request was answered');
select is(pg_temp.cancel('ned', 'greeters', now() - interval '1 day'), 'TJ005', 'cancelling the request that was answered says so');

-- ── The setting turned off while a request waits ────────────────────────────
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks a third time');
select is(pg_temp.cancel('ned', 'greeters', now() - interval '2 days'), '1', 'a cancel for an earlier request is no error');
select isnt(pg_temp.waiting('ned', 'greeters'), null, 'and leaves the newer one waiting');
select is(pg_temp.set_open('ava', 'greeters', false), '1', 'the setting is turned off');
select is((select status from public.team_join_requests where id = pg_temp.waiting('ned', 'greeters')), 'pending', 'the request still waits');
select is(pg_temp.ask('oli', 'greeters'), 'TJ002', 'no new request can start');

-- What serving_team_access() tells a person about a team, as
-- "signups_on sees_dates can_answer on_team asked can_open", or '-' for no row.
create function pg_temp.access(_who text, _team text, _grp text default 'grp') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    $q$select coalesce((select concat_ws(' ', a.signups_on, a.sees_dates, a.can_answer, a.on_team,
         a.request_asked_at is not null, a.can_open)
       from public.serving_team_access(%L) a where a.team_id = %L), '-')$q$, pg_temp.id(_grp), pg_temp.id(_team)));
$$;
create function pg_temp.menu(_who text, _grp text default 'grp') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select count(*) from public.serving_menu_groups() g where g = %L', pg_temp.id(_grp)));
$$;

select is(pg_temp.access('ned', 'greeters'), 'f f f f t t', 'the person who waits still opens the team''s page');
-- No team takes requests now, so only the waiting request keeps Serving in the menu.
update public.teams set join_requests_open = false where id in (pg_temp.id('prayer'), pg_temp.id('keys'));
select is(pg_temp.menu('ned'), '1', 'and keeps Serving in the menu');
select is(pg_temp.menu('oli'), '0', 'and puts it in nobody else''s, such as a member on no team who has not asked');
select is(pg_temp.cancel('ned', 'greeters'), '1', 'and can cancel');
select is(pg_temp.access('ned', 'greeters'), 'f f f f f f',
  'with sign-ups and the setting off and no request, a member who is not on the team cannot open it');
select is(pg_temp.menu('ned'), '0', 'and with no team that takes requests has no Serving in the menu');
select is(pg_temp.access('mem', 'greeters'), 'f t f t f t', 'an approved person opens the team''s page with both off');
select is(pg_temp.menu('mem'), '1', 'and has Serving in the menu');
select is(pg_temp.access('ava', 'greeters'), 'f t t t f t', 'the team''s lead opens it and can answer');
select is(pg_temp.access('lea', 'greeters'), 'f t t f f t', 'a leader opens it and can answer');
select is(pg_temp.access('mgr', 'greeters'), 'f t t f f t', 'someone with Manage teams opens it and can answer');
select is(pg_temp.access('mgr', 'prayer'), 'f t f f f t', 'and opens the prayer team, where they cannot answer');
select is(pg_temp.menu(who), '1', who || ' has Serving in the menu') from unnest(array['ava', 'lea', 'mgr']) who;
select is(pg_temp.access('adm', 'greeters'), 'f f f f f f', 'a church admin with no other role gets nothing from that role');
select is(pg_temp.menu('adm'), '0', 'and no Serving in the menu');
select is(pg_temp.access(who, 'greeters'), '-', who || ' is told nothing about the group''s teams')
from unnest(array['pen', 'hal', 'far']) who;
select is(pg_temp.menu(who), '0', who || ' has no Serving for the group') from unnest(array['pen', 'hal', 'far']) who;
select is(pg_temp.set_open('lea', 'greeters', true), '1', 'the setting is turned on again');
select is(pg_temp.access('ned', 'greeters'), 'f f f f f t', 'everyone in the group can then open the team''s page');
select is(pg_temp.menu(who), '1', who || ' has Serving in the menu while a team takes requests')
from unnest(array['ned', 'oli', 'adm']) who;
select is(pg_temp.read_as('ned', format('select count(*) from public.team_members where team_id = %L', pg_temp.id('greeters'))), '2',
  'and sees who is on it');
insert into public.serving_team_settings (org_id, team_id, enabled)
  select org_id, id, true from public.teams where id = pg_temp.id('ushers');
select is(pg_temp.access('ned', 'ushers'), 't f f f f t', 'a team with sign-ups on opens for everyone in the group, as before');

-- ── A seat given another way ────────────────────────────────────────────────
select is(pg_temp.ask('oli', 'greeters'), '1', 'oli asks');
insert into ids select 'req_oli', pg_temp.waiting('oli', 'greeters');
select is(pg_temp.run_as('adm', format(
    'insert into public.team_members (team_id, profile_id, is_leader) values (%L, %L, false)', pg_temp.id('greeters'), pg_temp.id('oli'))),
  '1', 'a church admin adds the person who asked to an ordinary team');
select is(
  (select status || ' ' || (answered_by = pg_temp.id('adm'))::text from public.team_join_requests where id = pg_temp.id('req_oli')),
  'approved true', 'which approves the request');
select is(pg_temp.owed(pg_temp.id('req_oli'), 'approved'), 'oli', 'and owes the approved notice');

-- A job on the service key has no caller: the request is approved with no name.
select is(pg_temp.ask('quin', 'greeters'), '1', 'quin asks');
insert into ids select 'req_quin', pg_temp.waiting('quin', 'greeters');
insert into public.team_members (org_id, team_id, profile_id)
  select org_id, id, pg_temp.id('quin') from public.teams where id = pg_temp.id('greeters');
select is(
  (select status || ' ' || (answered_by is null)::text from public.team_join_requests where id = pg_temp.id('req_quin')),
  'approved true', 'a seat given with no caller approves the request, with no answerer');
select is(pg_temp.owed(pg_temp.id('req_quin'), 'approved'), 'quin', 'and still owes the notice');

-- A seat moved from another team is a seat given too.
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks while holding no seat');
insert into ids select 'req_moved', pg_temp.waiting('ned', 'greeters');
insert into public.team_members (org_id, team_id, profile_id)
  select org_id, id, pg_temp.id('ned') from public.teams where id = pg_temp.id('ushers');
update public.team_members set team_id = pg_temp.id('greeters')
  where team_id = pg_temp.id('ushers') and profile_id = pg_temp.id('ned');
select is((select status from public.team_join_requests where id = pg_temp.id('req_moved')), 'approved',
  'moving their seat to the team approves the request');
select is(pg_temp.owed(pg_temp.id('req_moved'), 'approved'), 'ned', 'and owes the approved notice');
delete from public.team_members where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('ned');
delete from public.team_join_requests where id = pg_temp.id('req_moved');

-- ── A person who becomes able to answer ─────────────────────────────────────
select is(pg_temp.ask('ruth', 'greeters'), '1', 'ruth asks');
insert into ids select 'req_ruth', pg_temp.waiting('ruth', 'greeters');
insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
  select org_id, pg_temp.id('grp'), pg_temp.id('ruth'), 'teams' from public.profiles where id = pg_temp.id('ruth');
select is(pg_temp.answer('ruth', pg_temp.id('req_ruth'), true), 'approved', 'a person who now holds Manage teams approves their own request');
select is(pg_temp.owed(pg_temp.id('req_ruth'), 'approved'), '-', 'and is owed no notice about it');
delete from public.team_members where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('ruth');
select is(pg_temp.ask('ruth', 'greeters'), '1', 'off the team again, ruth asks again');
insert into ids select 'req_ruth2', pg_temp.waiting('ruth', 'greeters');
select is(pg_temp.answer('ruth', pg_temp.id('req_ruth2'), false), 'declined', 'and declines their own request');
select is(pg_temp.owed(pg_temp.id('req_ruth2'), 'declined'), '-', 'with no notice either');
delete from public.group_member_permissions where profile_id = pg_temp.id('ruth');

-- A change to the team applies to a request that already waits.
select is(pg_temp.ask('ruth', 'greeters'), '1', 'ruth asks once more');
insert into ids select 'req_ruth3', pg_temp.waiting('ruth', 'greeters');
insert into public.team_permissions (org_id, team_id, group_id, permission)
  select org_id, id, group_id, 'lessons' from public.teams where id = pg_temp.id('greeters');
select is(pg_temp.answer(who, pg_temp.id('req_ruth3'), true), 'TJ004', who || ' can no longer answer once the team gives a permission')
from unnest(array['ava', 'mgr']) who;
select is(pg_temp.sees('ava', 'greeters'), '0', 'nor see the request');
select is(pg_temp.sees('lea', 'greeters'), '1', 'the leader still does');
delete from public.team_permissions where team_id = pg_temp.id('greeters');
select is(pg_temp.sees('ava', 'greeters'), '1', 'and the lead does again when the permission is taken away');

-- Manage teams given by a team counts as much as Manage teams given to a person.
do $$
declare _org uuid := pg_temp.id('org_a'); _office uuid;
begin
  insert into public.teams (org_id, group_id, name) values (_org, pg_temp.id('grp'), 'Office') returning id into _office;
  insert into ids values ('office', _office);
  insert into public.team_permissions (org_id, team_id, group_id, permission) values (_org, _office, pg_temp.id('grp'), 'teams');
  insert into public.team_members (org_id, team_id, profile_id) values (_org, _office, pg_temp.id('tia'));
end $$;
update public.teams set join_requests_open = true where id = pg_temp.id('prayer');
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks Greeters');
select is(pg_temp.ask('ned', 'prayer'), '1', 'and the prayer team');
select is(pg_temp.owed(pg_temp.waiting('ned', 'greeters'), 'asked'), 'ava lea mgr tia',
  'a person whose team gives Manage teams is owed the notice too');
select is(pg_temp.owed(pg_temp.waiting('ned', 'prayer'), 'asked'), 'lea pia', 'but not for the prayer team');
select is(pg_temp.sees('tia', 'greeters'), '2', 'they see the requests for Greeters');
select is(pg_temp.access('tia', 'greeters'), 'f t t f f t', 'and are told they can answer');
select is(pg_temp.read_as('tia', format('select count(*) from public.team_join_requests_waiting(%L)', pg_temp.id('grp'))), '2',
  'with both to answer, and none of the prayer team''s');
select is(pg_temp.sees('tia', 'prayer'), '0', 'they see no request for the prayer team');
select is(pg_temp.answer('tia', pg_temp.waiting('ned', 'prayer'), true), 'TJ004', 'and cannot answer for it');
select is(pg_temp.answer('tia', pg_temp.waiting('ned', 'greeters'), false), 'declined', 'they answer for Greeters');
select is(pg_temp.cancel('ned', 'prayer'), '1', 'ned cancels the other');
update public.teams set join_requests_open = false where id = pg_temp.id('prayer');
delete from public.team_permissions where team_id = pg_temp.id('office');
select is(pg_temp.sees('tia', 'greeters'), '0', 'and see none once their team no longer gives Manage teams');

-- ── What ends a request without an answer ───────────────────────────────────
-- ruth's request waits; ned holds a declined one.
insert into public.group_members (org_id, group_id, profile_id, role)
  values (pg_temp.id('org_a'), pg_temp.id('grp_h'), pg_temp.id('ruth'), 'member');
delete from public.group_members where group_id = pg_temp.id('grp_h') and profile_id = pg_temp.id('ruth');
select is((select status from public.team_join_requests where id = pg_temp.id('req_ruth3')), 'pending',
  'leaving another group leaves the request waiting');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('ruth');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ruth3')), 0::bigint,
  'a waiting request is deleted when the person leaves the group');
select is((select count(*) from public.team_join_requests where id in (pg_temp.id('req_ruth'), pg_temp.id('req_ruth2'))), 2::bigint,
  'the answered ones are kept');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('ned');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ned')), 1::bigint,
  'and a declined one outlives its person''s seat in the group');

-- The team moves to another group.
insert into public.group_members (org_id, group_id, profile_id, role)
  select org_id, pg_temp.id('grp'), pg_temp.id('ned'), 'member' from public.profiles where id = pg_temp.id('ned');
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned, back in the group, asks');
insert into ids select 'req_ned3', pg_temp.waiting('ned', 'greeters');
update public.teams set group_id = pg_temp.id('grp_h') where id = pg_temp.id('greeters');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_ned3')), 0::bigint,
  'a waiting request is deleted when the team moves to another group');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_mem')), 1::bigint, 'an answered one is kept');
update public.teams set group_id = pg_temp.id('grp') where id = pg_temp.id('greeters');
insert into public.team_members (org_id, team_id, profile_id, is_leader)
  select org_id, id, pg_temp.id('ava'), true from public.teams where id = pg_temp.id('greeters')
  on conflict do nothing;

-- ── Sending ─────────────────────────────────────────────────────────────────
-- What a firing is handed for the church, as "kind:recipient" in name order.
create function pg_temp.claim(_org text default 'org_a') returns text language sql as $$
  select coalesce(string_agg(n ->> 'kind' || ':' || i.name, ' ' order by n ->> 'kind', i.name), '-')
  from jsonb_array_elements(public.team_join_notices_claim(pg_temp.id(_org), 50)) n
  join ids i on i.id = (n ->> 'recipient_id')::uuid;
$$;

delete from public.team_join_notices;
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks');
insert into ids select 'req_ned4', pg_temp.waiting('ned', 'greeters');
-- mgr loses Manage teams, and ava becomes pending, before the firing.
delete from public.group_member_permissions where profile_id = pg_temp.id('mgr');
update public.profiles set role = 'pending' where id = pg_temp.id('ava');
select is(pg_temp.claim(), 'asked:lea', 'a firing tells only the people who can still answer, and nobody pending');
select is((select count(*) from public.team_join_notices where request_id = pg_temp.id('req_ned4')), 1::bigint,
  'the notices that should no longer go are dropped');
select is(pg_temp.claim(), '-', 'a notice a firing holds is not handed out again');
select is(pg_temp.claim('org_b'), '-', 'and another church is handed none of it');
update public.profiles set role = 'member' where id = pg_temp.id('ava');
insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
  select org_id, pg_temp.id('grp'), pg_temp.id('mgr'), 'teams' from public.profiles where id = pg_temp.id('mgr');

-- The claim hands over what the push and the email need.
delete from public.team_join_notices;
select is(pg_temp.answer('lea', pg_temp.id('req_ned4'), true), 'approved', 'the leader approves ned');
update public.notification_choices set email_team_requests = false where profile_id = pg_temp.id('ned');
select is(
  (select concat_ws('|', n ->> 'kind', n ->> 'team_name', n ->> 'group_name', n ->> 'team_id' = pg_temp.id('greeters')::text,
      n ->> 'group_id' = pg_temp.id('grp')::text, n ->> 'email', n ->> 'push_on', n ->> 'email_on', n ->> 'can_push', n ->> 'waited')
    from jsonb_array_elements(public.team_join_notices_claim(pg_temp.id('org_a'), 50)) n),
  'approved|Greeters|Group G|t|t|ned@ask.example.test|true|false|true|false',
  'an approved notice carries the team, its group, the address and the person''s two choices');
update public.notification_choices set email_team_requests = true where profile_id = pg_temp.id('ned');

-- An approved email that waits for the daily limit is dropped once the person is off the team.
select public.team_join_notices_mark(pg_temp.id('org_a'),
  array(select id from public.team_join_notices where request_id = pg_temp.id('req_ned4')), 'waiting', now() - interval '1 minute');
select is(pg_temp.claim(), 'approved:ned', 'an email that waited is handed out again');
select public.team_join_notices_mark(pg_temp.id('org_a'),
  array(select id from public.team_join_notices where request_id = pg_temp.id('req_ned4')), 'waiting', now() - interval '1 minute');
delete from public.team_members where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('ned');
select is(pg_temp.claim(), '-', 'and is dropped when the person is off the team before it goes');
select is((select count(*) from public.team_join_notices where request_id = pg_temp.id('req_ned4')), 0::bigint, 'the notice is gone');
select is((select status from public.team_join_requests where id = pg_temp.id('req_ned4')), 'approved', 'the answered request stays');

-- A declined notice is dropped for a person who left the group; a cancelled request tells nobody.
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks');
select is(pg_temp.answer('lea', pg_temp.waiting('ned', 'greeters'), false), 'declined', 'and is declined');
select is(pg_temp.ask('oli', 'ushers'), 'TJ002', 'Ushers still takes none');
select is(pg_temp.set_open('uma', 'ushers', true), '1', 'until its lead turns the setting on');
select is(pg_temp.ask('ned', 'ushers'), '1', 'ned asks Ushers');
select is(pg_temp.cancel('ned', 'ushers'), '1', 'and cancels before any notice goes');
select is(pg_temp.claim(), 'declined:ned', 'the declined notice goes to the person who asked, and nobody is told they asked');
select is(pg_temp.claim(), '-', 'once');
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks again');
select is(pg_temp.answer('lea', pg_temp.waiting('ned', 'greeters'), false), 'declined', 'and is declined again');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('ned');
select is(pg_temp.claim(), '-', 'a declined notice is dropped when the person left the group');

-- A day of tries, and the monthly sweep.
insert into public.group_members (org_id, group_id, profile_id, role)
  select org_id, pg_temp.id('grp'), pg_temp.id('ned'), 'member' from public.profiles where id = pg_temp.id('ned');
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned asks');
update public.team_join_notices set created_at = now() - interval '25 hours' where recipient_id = pg_temp.id('lea');
select is(pg_temp.claim(), 'asked:ava asked:mgr', 'a notice a day old is dropped unsent');
update public.team_join_notices set created_at = now() - interval '36 days';
select is(public.team_join_notices_prune(pg_temp.id('org_b')), 0, 'the sweep of another church deletes none of them');
select is(public.team_join_notices_prune(pg_temp.id('org_a')), 2, 'the sweep deletes the church''s old notices');

-- What a firing is handed, as "kind:recipient push_on can_push waited".
create function pg_temp.handed() returns text language sql as $$
  select coalesce(string_agg(concat_ws(' ', n ->> 'kind' || ':' || i.name, n ->> 'push_on', n ->> 'can_push', n ->> 'waited'),
      ', ' order by n ->> 'kind', i.name), '-')
  from jsonb_array_elements(public.team_join_notices_claim(pg_temp.id('org_a'), 50)) n
  join ids i on i.id = (n ->> 'recipient_id')::uuid;
$$;
create function pg_temp.notices(_request uuid) returns bigint language sql stable as $$
  select count(*) from public.team_join_notices where request_id = _request;
$$;

-- Push off, for a person who can answer and for the person who asked.
select is(pg_temp.cancel('ned', 'greeters'), '1', 'ned cancels');
select is(pg_temp.ask('ned', 'greeters'), '1', 'and asks');
insert into ids select 'req_ned5', pg_temp.waiting('ned', 'greeters');
update public.notification_choices set push_team_requests = false where profile_id in (pg_temp.id('lea'), pg_temp.id('ned'));
select is(pg_temp.handed(), 'asked:ava true true false, asked:lea false true false, asked:mgr true true false',
  'a firing is told whose Push for team requests is off');

-- Answered before a firing: the people who could answer are no longer told.
update public.team_join_notices set claimed_at = null;
select is(pg_temp.answer('lea', pg_temp.id('req_ned5'), true), 'approved', 'the leader approves before the notices go');
select is(pg_temp.handed(), 'approved:ned false true false', 'only the approved notice is left, with ned''s Push off');
select is(pg_temp.notices(pg_temp.id('req_ned5')), 1::bigint, 'and the others are dropped');

-- A push is handed out once, also when a firing stops part way.
select public.team_join_notices_mark(pg_temp.id('org_a'),
  array(select id from public.team_join_notices where request_id = pg_temp.id('req_ned5')), 'pushing');
select is(pg_temp.handed(), '-', 'a push under way is not handed out');
update public.team_join_notices set claimed_at = now() - interval '11 minutes' where request_id = pg_temp.id('req_ned5');
select is(pg_temp.handed(), 'approved:ned false false false', 'one left under way is handed out later, not to push again');
select is((select state from public.team_join_notices where request_id = pg_temp.id('req_ned5')), 'no_push', 'and is marked so');
select public.team_join_notices_mark(pg_temp.id('org_a'),
  array(select id from public.team_join_notices where request_id = pg_temp.id('req_ned5')), 'waiting', now() - interval '1 minute');
select is(pg_temp.handed(), 'approved:ned false false true', 'nor is a notice whose email waited');

-- A person who is pending again is told nothing about their own request.
update public.team_join_notices set state = 'due', claimed_at = null where request_id = pg_temp.id('req_ned5');
update public.profiles set role = 'pending' where id = pg_temp.id('ned');
select is(pg_temp.handed(), '-', 'an approved notice does not go to a pending person');
select is(pg_temp.notices(pg_temp.id('req_ned5')), 0::bigint, 'and is dropped');
update public.profiles set role = 'member' where id = pg_temp.id('ned');
delete from public.team_members where team_id = pg_temp.id('greeters') and profile_id = pg_temp.id('ned');
select is(pg_temp.ask('ned', 'greeters'), '1', 'ned, off the team, asks');
insert into ids select 'req_ned6', pg_temp.waiting('ned', 'greeters');
select is(pg_temp.answer('lea', pg_temp.id('req_ned6'), false), 'declined', 'and is declined');
update public.profiles set role = 'pending' where id = pg_temp.id('ned');
select is(pg_temp.handed(), '-', 'nor does a declined notice');
select is(pg_temp.notices(pg_temp.id('req_ned6')), 0::bigint, 'which is dropped too');
update public.profiles set role = 'member' where id = pg_temp.id('ned');

-- ── What is kept ────────────────────────────────────────────────────────────
-- The person who answered deletes their account.
select is(
  (select (answered_by = pg_temp.id('pia'))::text from public.team_join_requests
    where profile_id = pg_temp.id('mem') and team_id = pg_temp.id('prayer')),
  'true', 'the prayer team''s lead answered mem''s request');
delete from auth.users where id = pg_temp.id('pia');
select is((select count(*) from public.profiles where id = pg_temp.id('pia')), 0::bigint, 'that person''s account is deleted');
select is(
  (select status || ' ' || (answered_by is null)::text || ' ' || (answered_at is not null)::text from public.team_join_requests
    where profile_id = pg_temp.id('mem') and team_id = pg_temp.id('prayer')),
  'approved true true', 'the answered request is kept, without their name');

-- The person who asked, the team and the group.
select is((select count(*) from public.team_join_requests where profile_id = pg_temp.id('oli')), 1::bigint, 'oli has an answered request');
delete from auth.users where id = pg_temp.id('oli');
select is((select count(*) from public.team_join_requests where id = pg_temp.id('req_oli')), 0::bigint,
  'a request is deleted with the account of the person who asked');
select is((select count(*) from public.team_join_requests where team_id = pg_temp.id('keys')), 1::bigint, 'Keys holds a request');
delete from public.team_permissions where team_id = pg_temp.id('keys');
delete from public.teams where id = pg_temp.id('keys');
select is((select count(*) from public.team_join_requests where team_id = pg_temp.id('keys')), 0::bigint, 'which is deleted with the team');
select isnt((select count(*) from public.team_join_requests r join public.teams t on t.id = r.team_id where t.group_id = pg_temp.id('grp')),
  0::bigint, 'the group''s teams hold requests');
delete from public.groups where id = pg_temp.id('grp');
select is((select count(*) from public.team_join_requests r where r.org_id = pg_temp.id('org_a')), 0::bigint,
  'which are deleted with the group');

select * from finish();
rollback;
