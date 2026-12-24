-- Event chat suite: who is in an event's chat after each change of answer, host,
-- group membership or setting; when it closes; what the phones are told; what
-- the functions around it say, and to whom; and what is left when the event or
-- its group is deleted.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_chat_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.new_person(_org uuid, _email text, _role text default 'member') returns uuid
  language plpgsql as $$
declare _id uuid := gen_random_uuid();
begin
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _email, _email, 'approved', 'member', now());
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', _email,
            'x', jsonb_build_object('org_id', _org), '{}', now(), now());
  update public.profiles set role = _role where id = _id;
  return _id;
end $$;

create temp table fx (key text primary key, id uuid) on commit drop;
create function pg_temp.fx(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;
create function pg_temp.name_of(_id uuid) returns text language sql stable as $$
  select key from fx where id = _id;
$$;

-- Becomes the person, or someone not signed in when _who is 'anon'.
create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  if _who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    set local role anon;
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.fx(_who), 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
end $$;

-- As the person: rows:<n> on success, the SQLSTATE on failure.
create function pg_temp.attempt(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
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

-- As the person: the query's one value as text, or the SQLSTATE.
create function pg_temp.ask(_who text, _sql text) returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql into r;
  exception when others then
    r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

-- An application message from the person's device, stored under _key.
create function pg_temp.post(_who text, _conversation text, _key text) returns text language plpgsql as $$
declare
  _id uuid := gen_random_uuid();
  r text;
begin
  r := pg_temp.ask(_who, format(
    'select public.mls_message_send(%L, %L, %L, %s, %L::bytea, %L)',
    pg_temp.fx(_conversation), pg_temp.fx(_who || '.device'), 'application',
    (select epoch from public.conversations where id = pg_temp.fx(_conversation)), '\x00ff', _id));
  insert into fx values (_key, _id);
  return r;
end $$;

-- Everyone who can read the conversation, by name.
create function pg_temp.readers(_conversation text default 'ec') returns text language sql as $$
  select coalesce(string_agg(f.key, ',' order by f.key), '')
  from public.conversation_readers(pg_temp.fx(_conversation)) r join fx f on f.id = r;
$$;

-- What the person reads through the API: conversations/messages/list/people/event_chats().
create function pg_temp.sees(_who text, _conversation text default 'ec') returns text language sql as $$
  select pg_temp.ask(_who, format(
    'select (select count(*) from public.conversations where id = %1$L) || ''/'' ||
            (select count(*) from public.mls_messages where conversation_id = %1$L) || ''/'' ||
            (select count(*) from public.conversation_list() where conversation_id = %1$L) || ''/'' ||
            (select count(*) from public.conversation_people(%1$L)) || ''/'' ||
            (select count(*) from public.event_chats() where conversation_id = %1$L)',
    pg_temp.fx(_conversation)));
$$;

-- The last row stored before the person came into the chat, as their phone reads it.
create function pg_temp.since(_who text) returns text language sql as $$
  select pg_temp.ask(_who, format('select since_seq from public.event_chats() where conversation_id = %L', pg_temp.fx('ec')));
$$;

-- The changes waiting for a phone to commit, oldest first.
create function pg_temp.queued() returns text language sql as $$
  select coalesce(string_agg(p.change || ' ' || f.key, ',' order by p.created_at, p.change desc, f.key), '')
  from public.conversation_pending_changes p join fx f on f.id = p.profile_id
  where p.conversation_id = pg_temp.fx('ec');
$$;
create function pg_temp.settle() returns void language sql as $$
  delete from public.conversation_pending_changes where conversation_id = pg_temp.fx('ec');
$$;

create function pg_temp.answer(_who text, _status text, _for text default null, _event text default 'ev') returns text language sql as $$
  select pg_temp.attempt(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L, _status => %L)',
    pg_temp.fx(_event), (select (e.start_time at time zone o.timezone)::date from public.events e join public.organizations o on o.id = e.org_id where e.id = pg_temp.fx(_event)),
    array[pg_temp.fx(coalesce(_for, _who))], _status));
$$;

create function pg_temp.put(_set text, _event text default 'ev') returns void language plpgsql as $$
begin
  execute format('update public.events set %s where id = %L', _set, pg_temp.fx(_event));
end $$;

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Group G: lee leads it, cal has Manage calendar, tea has it through a team, mak
-- made the event and coh co-hosts it. goi and may will answer Going and Maybe,
-- non never answers, wai will wait for a spot, par is the parent of kid, who has
-- no account, and pen is Pending. ann is a church admin in no group, adm one in
-- the group, out is in group H, and bob is in another church.
do $$
declare
  _org uuid := gen_random_uuid(); _other uuid := gen_random_uuid();
  _g uuid := gen_random_uuid(); _h uuid := gen_random_uuid(); _bg uuid := gen_random_uuid();
  _t uuid := gen_random_uuid();
begin
  insert into public.organizations (id, name, messages_enabled) values (_org, 'Chat Church', true), (_other, 'Other Church', true);
  insert into public.groups (id, org_id, name) values (_g, _org, 'Harvest'), (_h, _org, 'H'), (_bg, _other, 'BG');
  insert into public.teams (id, org_id, group_id, name) values (_t, _org, _g, 'Planners');
  insert into fx values ('org', _org), ('other_org', _other), ('g', _g), ('h', _h), ('bg', _bg), ('t', _t);
end $$;

insert into fx
select k, pg_temp.new_person(pg_temp.fx(o), k || '@eventchat.test', r)
from (values
  ('ann', 'org', 'admin'), ('adm', 'org', 'admin'), ('lee', 'org', 'member'), ('cal', 'org', 'member'), ('tea', 'org', 'member'),
  ('mak', 'org', 'member'), ('coh', 'org', 'member'), ('goi', 'org', 'member'), ('may', 'org', 'member'),
  ('non', 'org', 'member'), ('wai', 'org', 'member'), ('par', 'org', 'member'), ('kid', 'org', 'member'),
  ('pen', 'org', 'member'), ('out', 'org', 'member'), ('bob', 'other_org', 'member')
) v (k, o, r);

insert into public.group_members (org_id, group_id, profile_id, role)
select pg_temp.fx(case k when 'bob' then 'other_org' else 'org' end),
       pg_temp.fx(case k when 'bob' then 'bg' when 'out' then 'h' else 'g' end), pg_temp.fx(k),
       case when k = 'lee' then 'leader' else 'member' end
from unnest(array['adm', 'lee', 'cal', 'tea', 'mak', 'coh', 'goi', 'may', 'non', 'wai', 'par', 'kid', 'pen', 'out', 'bob']) k
on conflict (group_id, profile_id) do update set role = excluded.role;

with home as (insert into public.family_units (org_id, family_name) values (pg_temp.fx('org'), 'Par') returning id)
update public.profiles set family_id = home.id from home where profiles.id in (pg_temp.fx('par'), pg_temp.fx('kid'));
update public.profiles set relationship = 'child', has_login = false where id = pg_temp.fx('kid');

insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('cal'), 'calendar');
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx('tea'));
insert into public.team_permissions (org_id, team_id, group_id, permission)
values (pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx('g'), 'calendar');

insert into fx select k || '.device', gen_random_uuid()
from unnest(array['ann', 'adm', 'lee', 'cal', 'tea', 'mak', 'coh', 'goi', 'may', 'non', 'wai', 'par', 'pen', 'out', 'bob']) k;
insert into public.devices (id, org_id, profile_id, credential_key)
select d.id, p.org_id, p.id, decode(repeat('ab', 32), 'hex')
from fx d join fx w on d.key = w.key || '.device' join public.profiles p on p.id = w.id;

insert into fx values ('ev', gen_random_uuid()), ('rep', gen_random_uuid());
insert into public.events (id, org_id, group_id, title, start_time, end_time, is_rsvp_enabled, created_by)
values (pg_temp.fx('ev'), pg_temp.fx('org'), pg_temp.fx('g'), 'Chili night', '2031-11-02 23:00+00', '2031-11-03 01:00+00', true, pg_temp.fx('mak'));
insert into public.event_hosts (org_id, event_id, group_id, profile_id)
values (pg_temp.fx('org'), pg_temp.fx('ev'), pg_temp.fx('g'), pg_temp.fx('coh'));

-- ── The setting ─────────────────────────────────────────────────────────────
select is((select chat_enabled from public.events where id = pg_temp.fx('ev')), false, 'a new event has its chat off');
select is((select count(*)::int from public.conversations where event_id = pg_temp.fx('ev')), 0, 'and no conversation');
select is(pg_temp.attempt('non', format('update public.events set chat_enabled = true where id = %L', pg_temp.fx('ev'))),
  'rows:0', 'someone who doesn''t host the event can''t turn it on');
select is(pg_temp.attempt('coh', format('update public.events set chat_enabled = true where id = %L', pg_temp.fx('ev'))),
  'rows:1', 'a co-host without Manage calendar turns it on');
insert into fx select 'ec', id from public.conversations where event_id = pg_temp.fx('ev');
select is((select kind from public.conversations where id = pg_temp.fx('ec')), 'event', 'which makes the event''s chat');
select is(pg_temp.readers(), 'cal,coh,lee,mak,tea', 'with every kind of host in it, though none has answered');
select is(pg_temp.attempt('coh', format('update public.events set chat_enabled = false where id = %L', pg_temp.fx('ev'))), 'rows:1', 'a co-host turns it off');
select is(pg_temp.readers(), '', 'and nobody reads it');
select is(pg_temp.attempt('coh', format('update public.events set chat_enabled = true where id = %L', pg_temp.fx('ev'))), 'rows:1', 'and on again');
select is((select array_agg(id) from public.conversations where event_id = pg_temp.fx('ev')), array[pg_temp.fx('ec')], 'which brings back the same conversation');
select is(pg_temp.attempt('lee', format(
  'update public.events set title = ''Chili night'', description = ''Bring a bowl'', location = ''Hall'', start_time = ''2031-11-02 23:00+00'',
     end_time = ''2031-11-03 01:00+00'', is_rsvp_enabled = true, show_attendee_list = true where id = %L', pg_temp.fx('ev'))), 'rows:1', 'an app version that knows no chat setting saves the event');
select is((select chat_enabled from public.events where id = pg_temp.fx('ev')), true, 'and the chat stays on');

-- ── Answers ─────────────────────────────────────────────────────────────────
select is(pg_temp.answer('goi', 'yes'), 'rows:1', 'goi answers Going');
select is(pg_temp.answer('may', 'maybe'), 'rows:1', 'may answers Maybe');
select is(pg_temp.answer('non', 'no'), 'rows:1', 'non answers Can''t go');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,tea', 'Going and Maybe are in, Can''t go is not');
-- An answer is stored for the event's day at the church, not the UTC day, which is
-- already 3 November here.
savepoint evening;
select pg_temp.put('start_time = ''2031-11-03 01:00+00'', end_time = ''2031-11-03 03:00+00''');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,tea', 'an event at 8 PM keeps everyone Going or Maybe');
select is(pg_temp.sees('goi'), '1/0/1/7/1', 'and they still find it in the list');
rollback to savepoint evening;
select is(pg_temp.sees('goi'), '1/0/1/7/1', 'someone Going finds it in the list, with its people');
select is(pg_temp.sees('non'), '0/0/0/0/0', 'someone who can''t go reads nothing of it through any path');
select is(pg_temp.sees('wai'), '0/0/0/0/0', 'nor does someone who never answered');
select is(pg_temp.sees('ann'), '0/0/0/0/0', 'nor a church admin outside the group');
select is(pg_temp.sees('adm'), '0/0/0/0/0', 'nor a church admin in the group who hasn''t answered');
select is(pg_temp.sees('out'), '0/0/0/0/0', 'nor someone in another group');
select is(pg_temp.sees('bob'), '0/0/0/0/0', 'nor another church');
select is(pg_temp.post('goi', 'ec', 'm1'), '1', 'someone Going posts');
select is(pg_temp.post('non', 'ec', 'x1'), 'MS003', 'someone who can''t go is refused');
select is(pg_temp.post('ann', 'ec', 'x2'), 'MS003', 'and so is a church admin');
select is(pg_temp.answer('lee', 'no'), 'rows:1', 'a host answers Can''t go');
select is(pg_temp.sees('lee'), '1/1/1/7/1', 'and stays in');

-- Cancelling the event says nothing to its chat.
create function pg_temp.chat_now() returns text language sql as $$
  select concat_ws('|', pg_temp.readers(), pg_temp.queued(), pg_temp.sees('goi'), public.event_chat_closes_at(pg_temp.fx('ev')),
    (select string_agg(p.profile_id || ':' || p.since_seq, ',' order by p.profile_id) from public.event_chat_people p where p.conversation_id = pg_temp.fx('ec')));
$$;
savepoint cancelled;
select set_config('ec.chat', pg_temp.chat_now(), true);
select is(pg_temp.attempt('coh', format('select public.event_cancel(%L)', pg_temp.fx('ev'))), 'rows:1', 'a host cancels the event');
select is(pg_temp.chat_now(), current_setting('ec.chat'), 'the same people stay, their messages stay, and it closes when it would have');
select is(pg_temp.post('goi', 'ec', 'm_off'), '2', 'and they still post');
select set_config('ec.chat', pg_temp.chat_now(), true);
select is(pg_temp.attempt('coh', format('select public.event_restore(%L)', pg_temp.fx('ev'))), 'rows:1', 'it is restored');
select is(pg_temp.chat_now(), current_setting('ec.chat'), 'and nothing in the chat changed');
rollback to savepoint cancelled;

select is(pg_temp.answer('goi', 'no'), 'rows:1', 'goi changes to Can''t go');
select is(pg_temp.sees('goi'), '0/0/0/0/0', 'and is out at once');
select is(pg_temp.since('goi'), null, 'with nothing said of where their stay began');
select is(pg_temp.answer('goi', 'maybe'), 'rows:1', 'goi changes to Maybe');
select is(pg_temp.sees('goi'), '1/1/1/7/1', 'and is back');
select is(pg_temp.since('goi'), '1', 'from after the message already sent');
savepoint stay;
select is(pg_temp.answer('goi', 'yes'), 'rows:1', 'goi changes to Going');
select is(pg_temp.post('goi', 'ec', 'm2'), '2', 'and posts');
select is(pg_temp.answer('goi', 'maybe'), 'rows:1', 'then goes back to Maybe');
select is(pg_temp.since('goi') || pg_temp.since('may'), '10', 'which moves nobody''s start');
rollback to savepoint stay;
delete from public.rsvps where event_id = pg_temp.fx('ev') and user_id = pg_temp.fx('may');
select is(pg_temp.sees('may'), '0/0/0/0/0', 'a cleared answer is out at once');
select is(pg_temp.answer('may', 'maybe'), 'rows:1', 'may answers again');

select is(pg_temp.answer('par', 'yes', 'kid'), 'rows:1', 'a parent answers Going for a child without an account');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,tea', 'which lets neither of them in');
select is(pg_temp.answer('par', 'maybe'), 'rows:1', 'the parent answers Maybe themselves');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,par,tea', 'and is in');

-- ── Hosts ───────────────────────────────────────────────────────────────────
select is(
  (select string_agg(k || ':' || pg_temp.ask(k, format('select public.can_manage_event(%L)', pg_temp.fx('ev'))), ',' order by k)
     from unnest(array['ann', 'adm', 'lee', 'cal', 'tea', 'mak', 'coh', 'goi', 'may', 'non', 'out', 'bob']) k),
  (select string_agg(k || ':' || public.event_chat_host(pg_temp.fx('ev'), pg_temp.fx(k)), ',' order by k)
     from unnest(array['ann', 'adm', 'lee', 'cal', 'tea', 'mak', 'coh', 'goi', 'may', 'non', 'out', 'bob']) k),
  'event_chat_host() and can_manage_event() agree on everyone');
select is(pg_temp.ask('goi', format('select string_agg(f, '','' order by f) from (select h::text as f from public.event_chat_hosts(%L, %L) h) x',
    pg_temp.fx('ec'), array[pg_temp.fx('coh'), pg_temp.fx('goi')])), pg_temp.fx('coh')::text, 'someone in the chat learns who of two people hosts');
select is(pg_temp.ask('non', format('select count(*) from public.event_chat_hosts(%L, %L)', pg_temp.fx('ec'), array[pg_temp.fx('coh')])), 'MS006', 'someone outside it doesn''t');
update public.profiles set role = 'pending' where id = pg_temp.fx('coh');
select is(pg_temp.ask('goi', format('select count(*) from public.event_chat_hosts(%L, %L)', pg_temp.fx('ec'), array[pg_temp.fx('coh')])), '0', 'and a host who is Pending counts as none');
update public.profiles set role = 'member' where id = pg_temp.fx('coh');
delete from public.event_hosts where event_id = pg_temp.fx('ev');
select is(pg_temp.sees('coh'), '0/0/0/0/0', 'a co-host taken off is out at once');
insert into public.event_hosts (org_id, event_id, group_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('ev'), pg_temp.fx('g'), pg_temp.fx('coh'));
delete from public.group_member_permissions where profile_id = pg_temp.fx('cal');
delete from public.team_members where profile_id = pg_temp.fx('tea');
select is(pg_temp.readers(), 'coh,goi,lee,mak,may,par', 'so are people who lose Manage calendar, their own or their team''s');
insert into public.group_member_permissions (org_id, group_id, profile_id, permission) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('cal'), 'calendar');
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx('tea'));
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,par,tea', 'and back in with it');

-- ── The group, and Pending ──────────────────────────────────────────────────
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('goi');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.fx('ev') and user_id = pg_temp.fx('goi') and status = 'maybe'), 1, 'someone who leaves the group keeps their answer');
select is(pg_temp.sees('goi'), '0/0/0/0/0', 'but is out of the chat at once');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('goi'));
select is(pg_temp.answer('pen', 'yes'), 'rows:1', 'pen is Going');
update public.profiles set role = 'pending' where id = pg_temp.fx('pen');
select is(pg_temp.sees('pen'), '0/0/0/0/0', 'made Pending, they read nothing');
select is(pg_temp.ask('pen', format('select public.event_chat_mine(%L)', pg_temp.fx('ec'))), 'true', 'but their phone isn''t told they left');
update public.profiles set role = 'member' where id = pg_temp.fx('pen');
select is(pg_temp.sees('pen'), '1/1/1/9/1', 'approved, they are back');

-- ── The waiting list ────────────────────────────────────────────────────────
select pg_temp.put('spot_limit = (select public.event_spots_taken(id, ''2031-11-02'') from public.events where id = pg_temp.fx(''ev''))');
select is(pg_temp.answer('wai', 'yes'), 'rows:1', 'wai answers Going on a full event');
select isnt((select waiting_order from public.rsvps where event_id = pg_temp.fx('ev') and user_id = pg_temp.fx('wai')), null, 'and waits');
select is(pg_temp.sees('wai'), '0/0/0/0/0', 'so is not in the chat');
select is(pg_temp.answer('may', 'yes'), 'rows:1', 'may goes from Maybe to Going on the full event');
select is(pg_temp.sees('may'), '0/0/0/0/0', 'joins the waiting list, and leaves the chat');
select is(pg_temp.answer('pen', 'no'), 'rows:1', 'someone gives up their spot');
select is(pg_temp.sees('wai'), '1/1/1/8/1', 'and the first in line is in the chat');
select is(pg_temp.sees('may'), '0/0/0/0/0', 'the next still waits');
select is(pg_temp.answer('cal', 'yes'), 'rows:1', 'a host joins the waiting list');
select is(pg_temp.sees('cal'), '1/1/1/8/1', 'and stays in');
select pg_temp.put('spot_limit = null');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,may,par,tea,wai', 'with no limit, everyone waiting is in');

-- ── What hides it ───────────────────────────────────────────────────────────
select is(pg_temp.sees('goi'), '1/1/1/9/1', 'before a setting changes, goi reads it');
select pg_temp.put('show_attendee_list = false');
select is(pg_temp.readers(), '', 'with "Let the group see who''s coming" off, nobody reads it, hosts included');
select is(pg_temp.sees('mak'), '0/0/0/0/0', 'through any path');
select is(pg_temp.post('mak', 'ec', 'x3'), 'MS003', 'or posts');
select is(pg_temp.ask('goi', format('select count(*) from public.event_chat_hosts(%L, %L)', pg_temp.fx('ec'), array[pg_temp.fx('coh')])), 'MS006', 'or learns who hosts it');
select is(pg_temp.ask('goi', format('select public.event_chat_mine(%L)', pg_temp.fx('ec'))), 'true', 'a phone is told it is switched off, not left');
select is(pg_temp.ask('non', format('select public.event_chat_mine(%L)', pg_temp.fx('ec'))), 'false', 'and someone who isn''t in it, that they left');
select is((select chat_enabled from public.events where id = pg_temp.fx('ev')), true, 'the saved choice stays');
select pg_temp.put('show_attendee_list = true');
select is(pg_temp.sees('goi'), '1/1/1/9/1', 'back on, the chat and its messages are back');
select pg_temp.put('is_rsvp_enabled = false');
select is(pg_temp.readers(), '', '"Ask for RSVPs" off hides it');
select pg_temp.put('is_rsvp_enabled = true');
update public.organizations set messages_enabled = false where id = pg_temp.fx('org');
select is(pg_temp.sees('mak'), '0/0/0/0/0', 'Messages off for the church hides it');
select is(pg_temp.ask('goi', format('select public.event_chat_mine(%L)', pg_temp.fx('ec'))), 'true', 'without telling a phone they left');
update public.organizations set messages_enabled = true where id = pg_temp.fx('org');
insert into public.group_settings (org_id, group_id, chat_enabled) values (pg_temp.fx('org'), pg_temp.fx('g'), false);
select is(pg_temp.sees('goi'), '1/1/1/9/1', 'the group''s own chat switch changes nothing');
select pg_temp.put('chat_enabled = false');
select is(pg_temp.sees('goi'), '0/0/0/0/0', 'the chat turned off is gone for everyone');
select pg_temp.put('chat_enabled = true');
select is(pg_temp.sees('goi'), '1/1/1/9/1', 'and back with its messages');

select pg_temp.put('recurrence_frequency = ''weekly'', recurrence_interval = 1');
select is(pg_temp.readers(), '', 'an event that repeats has no chat, whatever is saved');
select pg_temp.put('recurrence_frequency = null, recurrence_interval = 1');
select is(pg_temp.sees('goi'), '1/1/1/9/1', 'one that stops repeating has it again');

select pg_temp.put('recurrence_frequency = ''weekly'', recurrence_interval = 1');
select is(pg_temp.attempt('non', format('select public.rsvp_set_every_date(_event_id => %L, _profile_ids => %L, _status => ''yes'')',
  pg_temp.fx('ev'), array[pg_temp.fx('non')])), 'rows:0', 'non answers every date while it repeats');
select is(pg_temp.readers(), '', 'which opens no chat');
select pg_temp.put('recurrence_frequency = null, recurrence_interval = 1');
select is(pg_temp.sees('non'), '1/1/1/10/1', 'once it stops repeating, that answer puts them in');
select is(pg_temp.answer('non', null), 'rows:1', 'non clears it');
select is(pg_temp.sees('non'), '0/0/0/0/0', 'and is out: no answer for every date brings it back');

insert into public.events (id, org_id, group_id, title, start_time, is_rsvp_enabled, created_by, recurrence_frequency, recurrence_interval, chat_enabled)
values (pg_temp.fx('rep'), pg_temp.fx('org'), pg_temp.fx('g'), 'Weekly', '2031-11-05 23:00+00', true, pg_temp.fx('mak'), 'weekly', 1, true);
insert into public.events (org_id, group_id, title, start_time, is_rsvp_enabled, series_id, series_occurrence_date, chat_enabled)
values (pg_temp.fx('org'), pg_temp.fx('g'), 'Weekly, moved', '2031-11-13 23:00+00', true, pg_temp.fx('rep'), '2031-11-12 23:00+00', true);
select is((select count(*)::int from public.conversations c join public.events e on e.id = c.event_id where e.title like 'Weekly%'), 0,
  'a repeating event and one of its dates never get a conversation');

savepoint stopped;
select pg_temp.put('recurrence_frequency = null', 'rep');
select is((select count(*)::int from public.conversations where event_id = pg_temp.fx('rep')), 1, 'one saved with its chat on gets it when it stops repeating');
rollback to savepoint stopped;

select throws_ok(format('insert into public.conversations (org_id, kind, event_id) values (%L, ''event'', %L)', pg_temp.fx('other_org'), pg_temp.fx('rep')),
  '23503', null, 'a conversation can''t belong to another church''s event');

-- ── What the phones are told ────────────────────────────────────────────────
select is(pg_temp.queued(), '', 'before the first commit nothing is queued');
update public.conversations set epoch = 1 where id = pg_temp.fx('ec');
select is(pg_temp.answer('goi', 'no'), 'rows:1', 'goi leaves');
select is(pg_temp.queued(), 'remove goi', 'which is queued');
select is(pg_temp.answer('goi', 'yes'), 'rows:1', 'goi comes back before a phone committed that');
select is((select string_agg(change, ',' order by change) from public.conversation_pending_changes where conversation_id = pg_temp.fx('ec')), 'add,remove', 'they are still taken out, then let in, so the gap stays closed to them');
select is(pg_temp.answer('goi', 'no'), 'rows:1', 'goi leaves again');
select is(pg_temp.queued(), 'remove goi', 'one removal is left');
select pg_temp.settle();
select is(pg_temp.answer('goi', 'yes'), 'rows:1', 'goi comes back once out');
select is(pg_temp.queued(), 'add goi', 'one add');
select is(pg_temp.answer('goi', 'no'), 'rows:1', 'and leaves before anyone let them in');
select is(pg_temp.queued(), '', 'the add is taken back, and no removal waits to put them out later');
select is(pg_temp.answer('goi', 'maybe'), 'rows:1', 'goi answers Maybe');
select pg_temp.settle();
select is(pg_temp.answer('goi', 'yes'), 'rows:1', 'goi goes from Maybe to Going with room');
select is(pg_temp.queued(), '', 'which moves nobody');
select pg_temp.put('chat_enabled = false');
select is(pg_temp.answer('may', 'no'), 'rows:1', 'may leaves while the chat is off');
select is(pg_temp.queued(), 'remove may', 'and it is queued all the same');
select pg_temp.settle();
select pg_temp.put('chat_enabled = true');
select is(pg_temp.queued(), '', 'turning it on again tells nobody anything');
delete from public.event_hosts where event_id = pg_temp.fx('ev');
select is(pg_temp.queued(), 'remove coh', 'a co-host taken off is queued');
insert into public.event_hosts (org_id, event_id, group_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('ev'), pg_temp.fx('g'), pg_temp.fx('coh'));
select pg_temp.settle();
delete from public.team_members where profile_id = pg_temp.fx('tea');
select is(pg_temp.queued(), 'remove tea', 'so is someone leaving a team with Manage calendar');
select pg_temp.settle();
insert into public.team_members (org_id, team_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('t'), pg_temp.fx('tea'));
select is(pg_temp.queued(), 'add tea', 'and joining it lets them in');
select pg_temp.settle();
delete from public.team_permissions where team_id = pg_temp.fx('t');
select is(pg_temp.queued(), 'remove tea', 'so is a team losing Manage calendar');
select pg_temp.settle();
delete from public.group_members where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('wai');
select is(pg_temp.queued(), 'remove wai', 'and leaving the group');
select pg_temp.settle();
delete from public.rsvps where event_id = pg_temp.fx('ev') and user_id = pg_temp.fx('cal');
select is(pg_temp.queued(), '', 'a host who clears their answer moves nobody');
delete from public.group_member_permissions where profile_id = pg_temp.fx('cal');
select is(pg_temp.queued(), 'remove cal', 'and losing Manage calendar');
select pg_temp.settle();
insert into public.group_member_permissions (org_id, group_id, profile_id, permission) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('cal'), 'calendar');
select is(pg_temp.queued(), 'add cal', 'being given it lets them in');
select pg_temp.settle();
update public.group_members set role = 'leader' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('non');
select is(pg_temp.queued(), 'add non', 'so does becoming a leader');
select pg_temp.settle();
update public.group_members set role = 'member' where group_id = pg_temp.fx('g') and profile_id = pg_temp.fx('non');
select is(pg_temp.queued(), 'remove non', 'and no longer being one takes them out');
select pg_temp.settle();
savepoint maker;
select pg_temp.put(format('created_by = %L', pg_temp.fx('non')));
select is((select string_agg(q, ',' order by q) from unnest(string_to_array(pg_temp.queued(), ',')) q), 'add non,remove mak', 'an event with a new maker lets them in and takes the old one out');
rollback to savepoint maker;
savepoint account;
update public.profiles set has_login = true where id = pg_temp.fx('kid');
select is(pg_temp.queued(), 'add kid', 'someone Going without an account is let in when they get one');
rollback to savepoint account;
savepoint spots;
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('wai')) on conflict do nothing;
delete from public.rsvps where event_id = pg_temp.fx('ev') and user_id in (pg_temp.fx('wai'), pg_temp.fx('may'));
select is(pg_temp.answer('may', 'maybe'), 'rows:1', 'may is Maybe');
select pg_temp.put('spot_limit = (select public.event_spots_taken(id, ''2031-11-02'') from public.events where id = pg_temp.fx(''ev''))');
select pg_temp.settle();
select is(pg_temp.answer('wai', 'yes'), 'rows:1', 'wai answers Going on a full event');
select is(pg_temp.queued(), '', 'and waits, so no phone is told');
select is(pg_temp.answer('may', 'yes'), 'rows:1', 'may goes from Maybe to Going on it');
select is(pg_temp.queued(), 'remove may', 'and is taken out to wait');
select pg_temp.settle();
select is(pg_temp.answer('goi', 'no'), 'rows:1', 'goi gives up their spot');
select is((select string_agg(q, ',' order by q) from unnest(string_to_array(pg_temp.queued(), ',')) q), 'add wai,remove goi', 'which lets in the first in line');
rollback to savepoint spots;
insert into fx values ('goi.two', gen_random_uuid());
insert into public.devices (id, org_id, profile_id, credential_key)
values (pg_temp.fx('goi.two'), pg_temp.fx('org'), pg_temp.fx('goi'), decode(repeat('cd', 32), 'hex')),
       (gen_random_uuid(), pg_temp.fx('org'), pg_temp.fx('non'), decode(repeat('ef', 32), 'hex'));
select is(pg_temp.queued(), 'add goi', 'a second phone is queued for someone in it, and not for someone who isn''t');
select pg_temp.settle();
select pg_temp.put('start_time = ''2031-11-02 21:00+00''');
select is(pg_temp.queued(), '', 'a move within the day keeps everyone');
savepoint moved;
select pg_temp.put('start_time = ''2031-11-09 23:00+00'', end_time = ''2031-11-10 01:00+00''');
select is(pg_temp.readers(), 'cal,coh,lee,mak', 'answers are for a day, so a move to another leaves only the hosts');
select is((select string_agg(q, ',' order by q) from unnest(string_to_array(pg_temp.queued(), ',')) q), 'remove goi,remove par', 'and the phones are told to take out everyone else');
rollback to savepoint moved;
-- The event is on 2 November in New York and 3 November in Tokyo.
savepoint zone;
update public.organizations set timezone = 'Asia/Tokyo' where id = pg_temp.fx('org');
select is(pg_temp.readers(), 'cal,coh,lee,mak', 'a new time zone that moves the event''s day leaves only the hosts');
select is((select string_agg(q, ',' order by q) from unnest(string_to_array(pg_temp.queued(), ',')) q), 'remove goi,remove par', 'and the phones are told to take out everyone else');
select pg_temp.settle();
select is(pg_temp.post('mak', 'ec', 'gap'), '2', 'a message is sent while they are out');
update public.organizations set timezone = 'America/New_York' where id = pg_temp.fx('org');
select is((select string_agg(q, ',' order by q) from unnest(string_to_array(pg_temp.queued(), ',')) q), 'add goi,add par', 'the old time zone lets them in again');
select is(pg_temp.since('goi'), (select last_seq::text from public.conversations where id = pg_temp.fx('ec')), 'from after what was sent without them');
rollback to savepoint zone;
select is((select count(*)::int from pg_policies where tablename = 'event_chat_people' and permissive = 'PERMISSIVE'), 0, 'nobody reads the list last told to the phones');
select is(pg_temp.ask('mak', 'select count(*) from public.event_chat_people'), '42501', 'not even a host');

-- ── Pushes ──────────────────────────────────────────────────────────────────
select is(pg_temp.ask('mak', format('select public.mls_message_send(%L, %L, ''application'', 1, ''\x01''::bytea, %L, true)',
  pg_temp.fx('ec'), pg_temp.fx('mak.device'), '00000000-0000-4000-8000-0000000000aa')), '2', 'a host posts a message worth a push');
create function pg_temp.pushed() returns text language sql as $$
  select coalesce(string_agg(f.key, ',' order by f.key), '')
  from public.message_push_recipients('00000000-0000-4000-8000-0000000000aa', pg_temp.fx('org')) r join fx f on f.id = r.profile_id;
$$;
select is(pg_temp.pushed(), 'cal,coh,goi,lee,par', 'it goes to everyone else in the chat');
select is(pg_temp.attempt('par', format('insert into public.conversation_members (conversation_id, profile_id, muted) values (%L, %L, true)', pg_temp.fx('ec'), pg_temp.fx('par'))), 'rows:1', 'par mutes it');
select is(pg_temp.attempt('cal', format('insert into public.blocked_people (blocker_id, blocked_id) values (%L, %L)', pg_temp.fx('cal'), pg_temp.fx('mak'))), 'rows:1', 'cal blocks mak');
select is(pg_temp.attempt('goi', format('update public.profiles set email_event_reminders = false, email_group_announcements = false,
  email_announcements = false, email_supper_club = false where id = %L', pg_temp.fx('goi'))), 'rows:1', 'goi turns off every email about events');
insert into public.push_devices (org_id, profile_id, expo_push_token, platform, event_reminders, announcements)
values (pg_temp.fx('org'), pg_temp.fx('goi'), 'ExponentPushToken[event-chat-goi]', 'ios', false, false);
select is(pg_temp.pushed(), 'coh,goi,lee', 'mute and a block stop it; switches for other notices don''t');
select is(pg_temp.sees('cal'), '1/2/1/6/1', 'the blocker stays in the chat');

-- ── The close ───────────────────────────────────────────────────────────────
select is(public.event_chat_closes_at(pg_temp.fx('ev')), '2031-11-10 01:00+00'::timestamptz, 'it closes 168 hours after the end');
select is(public.event_chat_closed(pg_temp.fx('ev'), '2031-11-10 00:59:59.999999+00'), false, 'open until then');
select is(public.event_chat_closed(pg_temp.fx('ev'), '2031-11-10 01:00+00'), true, 'closed on the instant');
select pg_temp.put('end_time = null');
select is(public.event_chat_closes_at(pg_temp.fx('ev')), '2031-11-09 23:00+00'::timestamptz, 'with no end, two hours after the start and 168 more');
-- New York's clocks go back on 2 November 2031.
select is(public.event_chat_closes_at(pg_temp.fx('ev')) - (select start_time from public.events where id = pg_temp.fx('ev')),
  interval '170 hours', 'in hours, whatever the clocks do');

create function pg_temp.key(_file text) returns text language sql stable as $$
  select pg_temp.fx('org') || '/messages/' || pg_temp.fx('ec') || '/' || _file;
$$;
create function pg_temp.upload(_who text, _file text) returns text language sql as $$
  select pg_temp.attempt(_who, format('insert into storage.objects (bucket_id, name, owner, owner_id) values (''message-photos'', %L, %L, %L)', pg_temp.key(_file), pg_temp.fx(_who), pg_temp.fx(_who)));
$$;
create function pg_temp.sees_file(_who text, _file text) returns text language sql as $$
  select pg_temp.ask(_who, format('select count(*) from storage.objects where bucket_id = ''message-photos'' and name = %L', pg_temp.key(_file)));
$$;
select set_config('storage.allow_delete_query', 'true', true);
create function pg_temp.unstore(_who text, _file text) returns text language sql as $$
  select pg_temp.attempt(_who, format('delete from storage.objects where bucket_id = ''message-photos'' and name = %L', pg_temp.key(_file)));
$$;
select is(pg_temp.upload('goi', 'one'), 'rows:1', 'while it is open, someone in it stores a photo');
select is(pg_temp.upload('non', 'two'), '42501', 'someone outside it can''t');
select is(pg_temp.sees_file('lee', 'one') || pg_temp.sees_file('non', 'one'), '10', 'and only people in it read the photo');

-- The answers are for 2 November; the day of the event is what they follow, so
-- each move of the event moves them too.
create function pg_temp.move(_start timestamptz, _end timestamptz) returns void language plpgsql as $$
begin
  update public.rsvps r set occurrence_date = (_start at time zone o.timezone)::date
  from public.organizations o where o.id = r.org_id and r.event_id = pg_temp.fx('ev');
  update public.events set start_time = _start, end_time = _end where id = pg_temp.fx('ev');
end $$;
-- Closed moments ago: the clock is past the close by less than a second.
select pg_temp.move(clock_timestamp() - interval '170 hours', clock_timestamp() - interval '168 hours');
select is(pg_temp.readers(), 'cal,coh,goi,lee,mak,par', 'after the close everyone still reads it');
select is(pg_temp.sees('goi'), '1/2/1/6/1', 'with its messages');
select is(pg_temp.sees_file('goi', 'one'), '1', 'and its photos');
select is(pg_temp.post('goi', 'ec', 'x4'), 'MS003', 'nobody posts');
select is(pg_temp.post('mak', 'ec', 'x5'), 'MS003', 'a host included');
select is(pg_temp.ask('mak', format('select public.conversation_commit(%L, %L, 1, ''\x01''::bytea)', pg_temp.fx('ec'), pg_temp.fx('mak.device'))), 'MS003', 'or commits');
select is(pg_temp.ask('mak', format('select count(*) from public.key_packages_claim(%L, %L)', pg_temp.fx('ec'), pg_temp.fx('goi'))), 'MS003', 'or claims a key package');
select is(pg_temp.upload('goi', 'three'), '42501', 'or stores a photo');
select is(pg_temp.unstore('goi', 'one'), 'rows:0', 'or deletes one of their own');
set local role service_role;
select throws_ok(format('insert into public.mls_messages (org_id, conversation_id, seq, content_type, epoch, ciphertext) values (%L, %L, 99, ''application'', 1, ''\x01'')',
  (select org_id from public.conversations where event_id = (select id from public.events where title = 'Chili night' order by created_at desc limit 1)),
  (select c.id from public.conversations c join public.events e on e.id = c.event_id where e.title = 'Chili night' order by e.created_at desc limit 1)),
  'MS003', null, 'the insert itself is refused, for every role');
reset role;
select is(pg_temp.attempt('goi', format('insert into public.conversation_members (conversation_id, profile_id, last_read_seq) values (%L, %L, 2)', pg_temp.fx('ec'), pg_temp.fx('goi'))), 'rows:1', 'a read point still moves');
select is(pg_temp.ask('goi', format('select closes_at <= clock_timestamp() from public.event_chats() where conversation_id = %L', pg_temp.fx('ec'))), 'true', 'the phone reads when it closed');
select is(length(pg_temp.ask('goi', format('select public.message_report(%L, ''rude'')', '00000000-0000-4000-8000-0000000000aa'))), 36, 'a message can still be reported');
select is(pg_temp.attempt('adm', format('select public.report_remove_message(%L)', (select id from public.reported_messages where message_id = '00000000-0000-4000-8000-0000000000aa'))), 'rows:1', 'and a church admin removes it');
select pg_temp.move(clock_timestamp() - interval '169 hours 59 minutes', clock_timestamp() - interval '167 hours 59 minutes');
select is(pg_temp.post('goi', 'ec', 'm3'), '3', 'a minute before the close people post');
select pg_temp.move(clock_timestamp() - interval '400 hours', null);
select is(pg_temp.post('goi', 'ec', 'x6'), 'MS003', 'moved to the past, it is closed');
select pg_temp.move('2031-11-02 23:00+00', null);
select is(pg_temp.post('goi', 'ec', 'm4'), '4', 'moved to the future, it opens again');
select is(pg_temp.unstore('goi', 'one'), 'rows:1', 'and people delete their own photos');

-- ── Reports ─────────────────────────────────────────────────────────────────
select is(length(pg_temp.ask('lee', format('select public.message_report(%L, ''hurtful'', ''please look'', %L, 1)', pg_temp.fx('m4'),
  jsonb_build_array(jsonb_build_object('message_id', pg_temp.fx('m3'), 'text', 'before it'))))), 36, 'a leader reports a message, with an earlier one and a photo');
insert into fx select 'r1', id from public.reported_messages where message_id = pg_temp.fx('m4');
insert into fx select 'r0', id from public.reported_messages where message_id = '00000000-0000-4000-8000-0000000000aa';
create function pg_temp.report_seen(_who text) returns text language sql as $$
  select pg_temp.ask(_who, format('select (select count(*) from public.reported_messages where id = %1$L) || ''/'' ||
    (select count(*) from public.reported_message_context where report_id = %1$L) || ''/'' ||
    (select count(*) from storage.objects where bucket_id = ''report-photos'' and name like ''%%/reports/%2$s/%%'')', pg_temp.fx('r1'), pg_temp.fx('r1')));
$$;
insert into storage.objects (bucket_id, name) values ('report-photos', pg_temp.fx('org') || '/reports/' || pg_temp.fx('r1') || '/0.jpg');
insert into public.group_members (org_id, group_id, profile_id, role) values (pg_temp.fx('org'), pg_temp.fx('g'), pg_temp.fx('out'), 'leader');
select is(pg_temp.report_seen('ann'), '1/1/1', 'a church admin sees it, its earlier message and its photo');
select is(pg_temp.report_seen('out'), '0/0/0', 'another leader of the group, no church admin, doesn''t');
select is(pg_temp.report_seen('lee'), '1/1/0', 'its reporter sees what they sent');
select is(pg_temp.report_seen('bob'), '0/0/0', 'another church sees nothing');
select is(pg_temp.ask('ann', format('select public.message_deleted(r) from public.reported_messages r where id = %L', pg_temp.fx('r1'))), 'false', 'its message is still there');

-- ── Deleting the event ──────────────────────────────────────────────────────
select is(pg_temp.upload('goi', 'four'), 'rows:1', 'goi stores another photo');
savepoint whole;
select is(pg_temp.attempt('coh', format('delete from public.events where id = %L', pg_temp.fx('ev'))), 'rows:0', 'a co-host can''t delete the event');
select is(pg_temp.attempt('lee', format('delete from public.events where id = %L', pg_temp.fx('ev'))), 'rows:1', 'a leader does');
select is((select count(*)::int from public.conversations where id = pg_temp.fx('ec')) + (select count(*)::int from public.mls_messages where conversation_id = pg_temp.fx('ec'))
  + (select count(*)::int from public.event_chat_people where conversation_id = pg_temp.fx('ec')), 0, 'the chat and its messages are gone');
select is((select count(*)::int from public.storage_cleanup_pending where object_key = pg_temp.key('four')), 1, 'its photos are queued for removal');
select is(pg_temp.ask('goi', format('select public.event_chat_mine(%L)', pg_temp.fx('ec'))), 'false', 'each phone is told to delete its copy');
select is(pg_temp.report_seen('ann'), '1/1/1', 'the report stays, with its copies and its photo');
select is(pg_temp.report_seen('adm'), '1/1/1', 'for every church admin');
select is(pg_temp.report_seen('out'), '0/0/0', 'and still not for a leader');
select is(pg_temp.report_seen('bob'), '0/0/0', 'or another church');
select is((select count(*)::int from public.storage_cleanup_pending where bucket = 'report-photos'), 0, 'and its photo isn''t queued for removal');
select is(pg_temp.ask('ann', format('select public.message_deleted(r) from public.reported_messages r where id = %L', pg_temp.fx('r1'))), 'true', 'it says its message is gone');
select is(pg_temp.ask('ann', format('select resolution from public.reported_messages where id = %L', pg_temp.fx('r0'))), 'removed', 'a message removed before stays listed as removed');
select is(pg_temp.attempt('ann', format('select public.report_remove_message(%L)', pg_temp.fx('r1'))), 'MS006', 'there is nothing left to remove');
select is(pg_temp.attempt('out', format('select public.report_dismiss(%L)', pg_temp.fx('r1'))), 'MS006', 'a leader can''t dismiss it');
select is(pg_temp.attempt('ann', format('select public.report_dismiss(%L)', pg_temp.fx('r1'))), 'rows:1', 'a church admin dismisses it');
select is((select resolution from public.reported_messages where id = pg_temp.fx('r1')), 'dismissed', 'which is stored');
rollback to savepoint whole;
delete from public.groups where id = pg_temp.fx('g');
select is((select count(*)::int from public.conversations where id = pg_temp.fx('ec')), 0, 'deleting the group takes the chat too');
select is(pg_temp.report_seen('ann'), '1/1/1', 'and leaves the report');
rollback to savepoint whole;

-- A report from any other chat still goes with its message.
insert into fx select 'gc', id from public.conversations where group_id = pg_temp.fx('g');
update public.group_settings set chat_enabled = true where group_id = pg_temp.fx('g');
select is(pg_temp.post('goi', 'gc', 'g1'), '1', 'goi posts in the group''s chat');
select is(length(pg_temp.ask('lee', format('select public.message_report(%L, ''hm'')', pg_temp.fx('g1')))), 36, 'lee reports it');
delete from public.groups where id = pg_temp.fx('g');
select is((select count(*)::int from public.reported_messages where message_id = pg_temp.fx('g1')), 0, 'that report goes with the group');
rollback to savepoint whole;

-- ── Deleting a person ───────────────────────────────────────────────────────
select pg_temp.settle();
select lives_ok(format('select public.delete_person(%L, %L)', pg_temp.fx('goi'), pg_temp.fx('org')), 'someone in the chat deletes their account');
select is((select count(*)::int from public.mls_messages where id = pg_temp.fx('m4') and sender_device_id is null), 1, 'their message stays, with no sender');
select ok((select count(*) from public.conversation_pending_changes where conversation_id = pg_temp.fx('ec') and profile_id = pg_temp.fx('goi') and change = 'remove') > 0, 'and the phones are told to take them out');
delete from public.organizations where id = pg_temp.fx('org');
select is((select count(*)::int from public.reported_messages where id = pg_temp.fx('r1')), 0, 'the report goes with the church');

-- ── Who can call what ───────────────────────────────────────────────────────
select is(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'event_chat%' or p.proname in ('conversation_closed', 'message_deleted'))
      and has_function_privilege('authenticated', p.oid, 'execute')),
  'conversation_closed,event_chat_hosts,event_chat_mine,event_chats,message_deleted', 'a signed-in person runs only the functions made for them');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'event_chat%' or p.proname in ('conversation_closed', 'message_deleted'))
      and has_function_privilege('anon', p.oid, 'execute')), 0, 'someone signed out runs none');

select * from finish();
rollback;
