-- The note sent with a team's open dates: who reads the newest one through
-- serving_team_note(), how long it shows, what the column accepts, and who
-- the open dates can reach by push or by email.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/serving_team_note_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- Org A, group G, team Greeters with sign-ups on: ava leads the team, mem is
-- on it, pen is on it and pending, pho is on it with no address, mgr holds
-- Manage teams and is not on it, out is in the group and not on it. far leads
-- a team in org B.
do $$
declare
  org_a uuid; org_b uuid; who text; _id uuid; grp uuid; grp_b uuid; team uuid; team_b uuid;
begin
  org_a := public.provision_organization('Note Org A', 'owner-a@note.example.test');
  org_b := public.provision_organization('Note Org B', 'owner-b@note.example.test');
  update public.organizations set timezone = 'America/Chicago' where id = org_a;
  insert into ids values ('org_a', org_a), ('org_b', org_b);
  insert into public.groups (org_id, name) values (org_a, 'group A') returning id into grp;
  insert into public.groups (org_id, name) values (org_b, 'group B') returning id into grp_b;
  foreach who in array array['ava', 'mem', 'pen', 'pho', 'mgr', 'out', 'far'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (case who when 'far' then org_b else org_a end, who, who || '@note.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@note.example.test');
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (case who when 'far' then org_b else org_a end, case who when 'far' then grp_b else grp end, _id, 'member')
      on conflict do nothing;
    insert into ids values (who, _id);
  end loop;
  update public.profiles set first_name = 'Ava', last_name = 'Sampleton', preferred_name = 'Avie', suffix = 'Jr.'
    where id = pg_temp.id('ava');
  update public.profiles set email = null where id = pg_temp.id('pho');

  insert into public.teams (org_id, group_id, name, is_serving_role) values (org_a, grp, 'Greeters', true) returning id into team;
  insert into public.teams (org_id, group_id, name, is_serving_role) values (org_b, grp_b, 'Org B team', true) returning id into team_b;
  insert into public.serving_team_settings (org_id, team_id, enabled) values (org_a, team, true), (org_b, team_b, true);
  insert into public.team_members (org_id, team_id, profile_id, is_leader) values
    (org_a, team, pg_temp.id('ava'), true),
    (org_a, team, pg_temp.id('mem'), false),
    (org_a, team, pg_temp.id('pen'), false),
    (org_a, team, pg_temp.id('pho'), false),
    (org_b, team_b, pg_temp.id('far'), true);
  update public.profiles set role = 'pending' where id = pg_temp.id('pen');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, pg_temp.id('mgr'), 'teams');
  insert into ids values ('team', team), ('team_b', team_b);
end $$;

-- Today on the church's calendar, which is the day a note stops showing after.
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'America/Chicago')::date;
$$;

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

-- The note a person reads for a team: '-' for no row, or the SQLSTATE.
create function pg_temp.note_as(_who text, _team text default 'team') returns text language plpgsql as $$
declare out text; team uuid := pg_temp.id(_team);
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    select coalesce(string_agg(n.note, '|'), '-') into out from public.serving_team_note(team) n;
  exception when others then out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- A send as the route stores it, made by the service key so its time can be set.
create function pg_temp.sent(_name text, _note text, _ago interval, _dates date[], _team text default 'team', _by text default 'ava')
returns void language sql as $$
  with b as (
    insert into public.serving_broadcasts (org_id, team_id, sent_by, subject, open_dates, note, created_at)
    select t.org_id, t.id, pg_temp.id(_by), 'Open dates', _dates, _note, now() - _ago
    from public.teams t where t.id = pg_temp.id(_team)
    returning id
  )
  insert into ids select _name, b.id from b;
$$;

-- ── Who may call it ─────────────────────────────────────────────────────────
select is_definer('public', 'serving_team_note', array['uuid'], 'serving_team_note is SECURITY DEFINER');
select ok(
  not has_function_privilege('anon', 'public.serving_team_note(uuid)', 'execute')
  and not has_function_privilege('public', 'public.serving_team_note(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.serving_team_note(uuid)', 'execute'),
  'only a signed-in person may execute it');
select is(
  (select array_to_string(p.proconfig, ',') from pg_proc p where p.oid = 'public.serving_team_note(uuid)'::regprocedure),
  'search_path=""', 'and it runs with an empty search path');

select is(pg_temp.note_as('mem'), '-', 'a team with no send has no note');

-- ── Who reads the note ──────────────────────────────────────────────────────
select pg_temp.sent('first', 'Nursery is short this month.', interval '3 days', array[pg_temp.today() + 7, pg_temp.today() + 14]);
select is(pg_temp.note_as(who), 'Nursery is short this month.', who || ' reads the note')
from unnest(array['mem', 'ava', 'mgr', 'pho']) who;
select is(pg_temp.note_as(who), '-', who || ' reads no note')
from unnest(array['out', 'pen', 'far']) who;
select is(pg_temp.note_as('ava', 'team_b'), '-', 'a team lead reads no note of another church''s team');

select pg_temp.sent('theirs', 'Org B needs ushers.', interval '1 day', array[pg_temp.today() + 7], 'team_b', 'far');
select is(pg_temp.note_as('far', 'team_b'), 'Org B needs ushers.', 'the other church reads its own');
select is(pg_temp.note_as('mem'), 'Nursery is short this month.', 'and this church still reads only its own');
select is(pg_temp.note_as('mem', 'team_b'), '-', 'never the other''s');

-- Signed out: the grant refuses the call before the body runs.
create function pg_temp.note_signed_out() returns text language plpgsql as $$
declare out text; team uuid := pg_temp.id('team');
begin
  set local role anon;
  begin
    select coalesce(string_agg(n.note, '|'), '-') into out from public.serving_team_note(team) n;
  exception when others then out := sqlstate;
  end;
  reset role;
  return out;
end $$;
select is(pg_temp.note_signed_out(), '42501', 'someone signed out is refused');

-- The table itself stays closed to the team: the function is the only way in.
select is(pg_temp.run_as('mem', format('select 1 from public.serving_broadcasts where team_id = %L', pg_temp.id('team'))), '0',
  'a team member reads no row of serving_broadcasts');
select is(pg_temp.run_as('ava', format('select 1 from public.serving_broadcasts where team_id = %L', pg_temp.id('team'))), '1',
  'the team lead, who can send, does');

-- ── What it returns ─────────────────────────────────────────────────────────
create function pg_temp.row_as(_who text) returns text language plpgsql as $$
declare out text; team uuid := pg_temp.id('team');
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select concat_ws('/', n.note, coalesce(n.sender_first_name, '~'), coalesce(n.sender_last_name, '~'),
      coalesce(n.sender_preferred_name, '~'), coalesce(n.sender_suffix, '~'), n.sent_at = now() - interval '3 days')
    into out from public.serving_team_note(team) n;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;
select is(pg_temp.row_as('mem'), 'Nursery is short this month./Ava/Sampleton/Avie/Jr./t',
  'the note comes with its sender''s name and when it was sent');
select is(
  (select string_agg(a.name, ',' order by a.ord)
     from pg_proc p, unnest(p.proargnames, p.proargmodes) with ordinality as a(name, mode, ord)
    where p.oid = 'public.serving_team_note(uuid)'::regprocedure and a.mode = 't'),
  'note,sent_at,sender_first_name,sender_last_name,sender_preferred_name,sender_suffix',
  'and with nothing else of the send: no subject, dates, count or sender id');

-- The sender's row is gone, as after their account is deleted.
update public.serving_broadcasts set sent_by = null where id = pg_temp.id('first');
select is(pg_temp.row_as('mem'), 'Nursery is short this month./~/~/~/~/t', 'a note whose sender is gone still shows, with no name');
update public.serving_broadcasts set sent_by = pg_temp.id('ava') where id = pg_temp.id('first');

-- ── The newest note ─────────────────────────────────────────────────────────
select pg_temp.sent('plain', null, interval '2 days', array[pg_temp.today() + 7]);
select is(pg_temp.note_as('mem'), 'Nursery is short this month.', 'a later send without a note leaves the last note showing');
select pg_temp.sent('second', 'Two more needed for the 9:00 service.', interval '1 day', array[pg_temp.today() + 7]);
select is(pg_temp.note_as('mem'), 'Two more needed for the 9:00 service.', 'a later send with a note replaces it');

-- ── How long it shows ───────────────────────────────────────────────────────
update public.serving_broadcasts set open_dates = array[pg_temp.today() - 14, pg_temp.today()] where id = pg_temp.id('second');
select is(pg_temp.note_as('mem'), 'Two more needed for the 9:00 service.', 'a note shows through the last of its dates, on the church''s calendar');
update public.serving_broadcasts set open_dates = array[pg_temp.today() - 14, pg_temp.today() - 1] where id = pg_temp.id('second');
select is(pg_temp.note_as(who), '-', who || ' reads no note once every date of the newest one has passed, and no older note comes back')
from unnest(array['mem', 'ava', 'mgr']) who;
update public.serving_broadcasts set open_dates = '{}' where id = pg_temp.id('second');
select is(pg_temp.note_as('mem'), '-', 'a note sent with no dates never shows');
update public.serving_broadcasts set open_dates = array[pg_temp.today() + 7] where id = pg_temp.id('second');

-- ── Sign-ups off ────────────────────────────────────────────────────────────
update public.serving_team_settings set enabled = false where team_id = pg_temp.id('team');
select is(pg_temp.note_as(who), '-', who || ' reads no note while sign-ups are off')
from unnest(array['mem', 'ava', 'mgr']) who;
delete from public.serving_team_settings where team_id = pg_temp.id('team');
select is(pg_temp.note_as('mem'), '-', 'nor on a team that never had them on');
insert into public.serving_team_settings (org_id, team_id, enabled) values (pg_temp.id('org_a'), pg_temp.id('team'), true);
select is(pg_temp.note_as('mem'), 'Two more needed for the 9:00 service.', 'and it shows again when they are back on');

-- ── Leaving the team ────────────────────────────────────────────────────────
delete from public.team_members where team_id = pg_temp.id('team') and profile_id = pg_temp.id('mem');
select is(pg_temp.note_as('mem'), '-', 'someone taken off the team stops reading it');
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('team'), pg_temp.id('mem'));
delete from public.group_member_permissions where profile_id = pg_temp.id('mgr');
select is(pg_temp.note_as('mgr'), '-', 'so does someone who no longer manages teams');

-- ── What the column accepts ─────────────────────────────────────────────────
create function pg_temp.send_as(_who text, _note text) returns text language sql as $$
  select pg_temp.run_as(_who, format(
    'insert into public.serving_broadcasts (team_id, sent_by, subject, open_dates, note) values (%L, %L, ''Open dates'', %L, %L)',
    pg_temp.id('team'), pg_temp.id(_who), array[pg_temp.today() + 7], _note));
$$;
select is(pg_temp.send_as('ava', ''), '23514', 'an empty note is refused');
select is(pg_temp.send_as('ava', repeat('é', 1001)), '23514', 'so is one of 1,001 characters');
select is(pg_temp.send_as('ava', repeat('é', 1000)), '1', 'one of 1,000 is kept');
select is(pg_temp.send_as('ava', null), '1', 'and a send needs no note');
select is(pg_temp.send_as('mem', 'Mine.'), '42501', 'a team member cannot store a send');
select is(char_length(pg_temp.note_as('mem')), 1000, 'the team reads the note as written');
select is(
  pg_temp.run_as('ava', format('update public.serving_broadcasts set note = ''Changed.'' where team_id = %L', pg_temp.id('team'))),
  '0', 'nobody signed in changes a note once it is sent, the sender included');
select is(
  pg_temp.run_as('ava', format('delete from public.serving_broadcasts where team_id = %L', pg_temp.id('team'))),
  '0', 'or deletes one');

-- ── Who the open dates can reach ────────────────────────────────────────────
-- The number the sender sees before sending: each person once, by push or by email.
create function pg_temp.reach(_who text default 'ava') returns text language plpgsql as $$
declare out text; team uuid := pg_temp.id('team');
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select coalesce(public.serving_team_email_count(team)::text, 'null') into out;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;
create function pg_temp.phone(_who text, _name text, _paused boolean default false) returns void language sql as $$
  insert into public.push_devices (org_id, profile_id, expo_push_token, platform, is_paused)
  select p.org_id, p.id, 'ExponentPushToken[note-' || _name || ']', 'ios', _paused from public.profiles p where p.id = pg_temp.id(_who);
$$;

select is(pg_temp.reach(), '2', 'the team lead and the member with an address count; the pending member and the one with no address or phone do not');
select is(pg_temp.reach('mem'), 'null', 'a team member gets no count');
select is(pg_temp.reach('far'), 'null', 'nor does another church');

select pg_temp.phone('pho', 'pho-1');
select is(pg_temp.reach(), '3', 'a member with no address counts once a phone of theirs has notifications on');
update public.push_devices set is_paused = true where profile_id = pg_temp.id('pho');
select is(pg_temp.reach(), '2', 'a phone with notifications off does not count');
select pg_temp.phone('pho', 'pho-2');
select is(pg_temp.reach(), '3', 'a second phone with them on does, and the person counts once');
update public.notification_choices set push_serving = false where profile_id = pg_temp.id('pho');
select is(pg_temp.reach(), '2', 'with the serving Push choice off they do not count');
update public.notification_choices set push_serving = true where profile_id = pg_temp.id('pho');
delete from public.notification_choices where profile_id = pg_temp.id('pho');
select is(pg_temp.reach(), '3', 'someone with no saved choices has the starting value, on');

select pg_temp.phone('mem', 'mem-1');
select is(pg_temp.reach(), '3', 'a member a push and an email can both reach counts once');
update public.profiles set email_announcements = false where id = pg_temp.id('mem');
select is(pg_temp.reach(), '3', 'with the serving email off the phone still counts them');
update public.push_devices set is_paused = true where profile_id = pg_temp.id('mem');
select is(pg_temp.reach(), '2', 'and with neither they do not count');

select pg_temp.phone('pen', 'pen-1');
select is(pg_temp.reach(), '2', 'a pending member''s phone counts nobody');
select pg_temp.phone('far', 'far-1');
select pg_temp.phone('out', 'out-1');
select is(pg_temp.reach(), '2', 'nor does the phone of someone not on the team, in this church or another');

alter table public.profiles disable trigger profiles_keep_has_login;
update public.profiles set has_login = false where id = pg_temp.id('pho');
alter table public.profiles enable trigger profiles_keep_has_login;
select is(pg_temp.reach(), '1', 'a member without an account and without an address cannot be reached, whatever phone row is left');

select * from finish();
rollback;
