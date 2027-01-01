-- Deleting a Supper club rotation at any stage: who may, who the function
-- says to tell, that everything the rotation holds goes and nothing else does,
-- and that an installed app's direct delete still reaches a draft only.
-- lib/supperClub/rotationDelete.test.ts holds the same cases for the words of
-- the confirmation.
--
-- The row locks that keep a sign-up or a withdrawal from landing between the
-- read of the people and the delete are not proven here: one session cannot
-- race itself. Dropping them leaves this suite green, so a change to them
-- needs two sessions tried by hand.
--
-- Run locally through a stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/supper_rotation_delete_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('rd.' || _name)::uuid;
$$;

create function pg_temp.keep(_name text, _value uuid) returns uuid language sql as $$
  select set_config('rd.' || _name, _value::text, true)::uuid;
$$;

-- One value a signed-in person reads, as text, or the SQLSTATE.
create function pg_temp.as_(_who text, _sql text) returns text language plpgsql as $$
declare out text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('rd.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    execute _sql into out;
  exception when others then
    out := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- How many rows a signed-in person's own delete takes, as an installed app sends it.
create function pg_temp.direct_delete(_who text, _rotation uuid) returns text language sql as $$
  select pg_temp.as_(_who, format(
    'with gone as (delete from public.supper_rotations where id = %L returning id) select count(*) from gone', _rotation));
$$;

-- Who the function says to tell, "name:notice" in name order, or the SQLSTATE.
create function pg_temp.told(_who text, _rotation uuid, _status text) returns text language plpgsql as $$
declare r text := pg_temp.as_(_who, format('select public.supper_rotation_delete(%L, %L)', _rotation, _status));
begin
  if r not like '{%' then return r; end if;
  return coalesce((
    select string_agg(split_part(p.email, '@', 1) || ':' || (x ->> 'notice'), ' ' order by p.email)
    from jsonb_array_elements(r::jsonb -> 'people') x
    join public.profiles p on p.id = (x ->> 'profile_id')::uuid), '');
end $$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Org A, group G: l leads, m holds Manage Supper club, pend is a leader not
-- approved yet, a to h are members. ol leads group O of the same church,
-- admin is the church admin and in no group, xl leads a group in org B.
do $$
declare
  org_a uuid := public.provision_organization('Rotation delete A', 'admin@rotation-delete.example.test');
  org_b uuid := public.provision_organization('Rotation delete B', 'xl@rotation-delete.example.test');
  who text;
  grp uuid;
  grp_o uuid;
  grp_b uuid;
begin
  foreach who in array array['l', 'm', 'pend', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'ol'] loop
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@rotation-delete.example.test', 'approved');
  end loop;
  foreach who in array array['l', 'm', 'pend', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'ol', 'admin', 'xl'] loop
    perform pg_temp.keep(who, gen_random_uuid());
    insert into auth.users (id, email) values (pg_temp.id(who), who || '@rotation-delete.example.test');
  end loop;
  insert into public.groups (org_id, name) values (org_a, 'G') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'O') returning id into grp_o;
  insert into public.groups (org_id, name) values (org_b, 'B') returning id into grp_b;
  foreach who in array array['l', 'm', 'pend', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] loop
    insert into public.group_members (org_id, group_id, profile_id, role)
      values (org_a, grp, pg_temp.id(who), case when who in ('l', 'pend') then 'leader' else 'member' end);
  end loop;
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, grp_o, pg_temp.id('ol'), 'leader'), (org_b, grp_b, pg_temp.id('xl'), 'leader');
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, pg_temp.id('m'), 'supper_club');
  update public.profiles set role = 'pending' where id = pg_temp.id('pend');
  insert into public.group_settings (org_id, group_id, supper_club_enabled) values (org_a, grp, true);
  perform pg_temp.keep('org_a', org_a);
  perform pg_temp.keep('grp', grp);
end $$;

create function pg_temp.rotation(_title text, _status text, _format text default 'same_table_one_host', _previous uuid default null)
returns uuid language sql as $$
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on, repeat_kind,
                                       repeat_weeks, weekday, signup_closes_on, previous_rotation_id)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), _title, _format, _status, current_date - 60, current_date + 60, 'weeks',
          4, 6, current_date - 61, _previous)
  returning id;
$$;

create function pg_temp.date_on(_rotation uuid, _days integer) returns uuid language sql as $$
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
  values (pg_temp.id('org_a'), _rotation, pg_temp.id('grp'), now() + make_interval(days => _days)) returning id;
$$;

create function pg_temp.party(_rotation uuid, _who text[], _status text default 'signed_up') returns uuid language plpgsql as $$
declare p uuid;
begin
  insert into public.supper_parties (org_id, rotation_id, group_id, status)
    values (pg_temp.id('org_a'), _rotation, pg_temp.id('grp'), _status) returning id into p;
  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id)
    select pg_temp.id('org_a'), p, pg_temp.id(w), _rotation, pg_temp.id('grp') from unnest(_who) w;
  return p;
end $$;

-- A table and these parties at it; _date only when tables change each supper.
create function pg_temp.table_for(_rotation uuid, _parties uuid[], _date uuid default null) returns uuid language plpgsql as $$
declare t uuid;
begin
  insert into public.supper_tables (org_id, rotation_id, group_id, rotation_date_id, position)
    values (pg_temp.id('org_a'), _rotation, pg_temp.id('grp'), _date, 0) returning id into t;
  insert into public.supper_seats (org_id, table_id, party_id, rotation_id, group_id)
    select pg_temp.id('org_a'), t, p, _rotation, pg_temp.id('grp') from unnest(_parties) p;
  return t;
end $$;

create function pg_temp.supper(_table uuid, _date uuid, _host uuid default null, _starts timestamptz default null)
returns uuid language sql as $$
  insert into public.suppers (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
  select d.org_id, d.rotation_id, d.group_id, _table, d.id, coalesce(_starts, d.starts_at), _host
  from public.supper_rotation_dates d where d.id = _date
  returning id;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
select ok(has_function_privilege('authenticated', 'public.supper_rotation_delete(uuid, text)', 'execute')
    and not has_function_privilege('anon', 'public.supper_rotation_delete(uuid, text)', 'execute')
    and not has_function_privilege('service_role', 'public.supper_rotation_delete(uuid, text)', 'execute'),
  'only a signed-in person may call the delete, which checks who they are');

-- ── Who may ─────────────────────────────────────────────────────────────────
select pg_temp.keep('r', pg_temp.rotation('Guarded', 'open'));
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select is(pg_temp.told(who, pg_temp.id('r'), 'open'), 'SC001', why)
from (values
  ('a', 'a plain member cannot delete a rotation'),
  ('ol', 'nor the leader of another group'),
  ('admin', 'nor a church admin outside the group'),
  ('pend', 'nor a leader not approved yet'),
  ('xl', 'nor a leader in another church')) v(who, why);
select is(pg_temp.told('l', gen_random_uuid(), 'open'), 'SC001', 'a rotation that does not exist is refused the same way');
select is(pg_temp.told('a', pg_temp.id('r'), 'draft'), 'SC001', 'and someone who may not delete never learns the stage');
update public.group_settings set supper_club_enabled = false where group_id = pg_temp.id('grp');
select is(pg_temp.told('l', pg_temp.id('r'), 'open'), 'SC001', 'nobody deletes while the Supper club is off');
update public.group_settings set supper_club_enabled = true where group_id = pg_temp.id('grp');

-- ── A changed stage ─────────────────────────────────────────────────────────
select is(pg_temp.told('l', pg_temp.id('r'), stage), 'SC003', 'a rotation taking sign-ups confirmed as ' || stage || ' is refused')
from unnest(array['draft', 'published', 'ended']) stage;
select is(pg_temp.as_('l', format('select public.supper_rotation_delete(%L, null)', pg_temp.id('r'))), 'SC003',
  'so is one confirmed at no stage');
select is((select count(*)::int from public.supper_party_members where rotation_id = pg_temp.id('r')), 1,
  'every refusal leaves the rotation and its sign-ups as they were');

-- ── An installed app's own delete ───────────────────────────────────────────
select is(pg_temp.direct_delete('l', pg_temp.id('r')), '0', 'a direct delete does not reach a rotation taking sign-ups');
update public.supper_rotations set status = 'published' where id = pg_temp.id('r');
select is(pg_temp.direct_delete('l', pg_temp.id('r')), '0', 'nor a published one');
update public.supper_rotations set status = 'ended' where id = pg_temp.id('r');
select is(pg_temp.direct_delete('l', pg_temp.id('r')), '0', 'nor an ended one');
select is(pg_temp.direct_delete('l', pg_temp.rotation('Old app', 'draft')), '1', 'and still deletes a draft');

-- ── Draft and ended: nobody ─────────────────────────────────────────────────
select is(pg_temp.told('l', pg_temp.id('r'), 'ended'), '', 'an ended rotation is deleted and nobody is told');
select pg_temp.keep('r', pg_temp.rotation('Draft', 'draft'));
select pg_temp.date_on(pg_temp.id('r'), 10);
select is(pg_temp.told('m', pg_temp.id('r'), 'draft'), '', 'a member with Manage Supper club deletes a draft, and nobody is told');
select is((select count(*)::int from public.supper_rotations where group_id = pg_temp.id('grp')), 0, 'and both are gone');
select is(pg_temp.told('l', pg_temp.id('r'), 'draft'), 'SC001', 'a second delete of the same rotation is refused, so nobody is told twice');

-- ── Taking sign-ups: everyone signed up ─────────────────────────────────────
-- The fixture's sign-ups closed 61 days ago.
select pg_temp.keep('r', pg_temp.rotation('Open', 'open'));
select pg_temp.keep('next', pg_temp.rotation('Next', 'draft', 'new_tables', pg_temp.id('r')));
select pg_temp.date_on(pg_temp.id('next'), 20);
select pg_temp.party(pg_temp.id('r'), array['l', 'a']);
select pg_temp.party(pg_temp.id('r'), array['b', 'c']);
select pg_temp.party(pg_temp.id('r'), array['d'], 'withdrawn');
select is(pg_temp.as_('l', format(
    'with x as (update public.supper_rotations set status = ''open'' where id = %L returning id) select count(*) from x', pg_temp.id('next'))),
  '23505', 'another rotation cannot take sign-ups beside it');
select is(pg_temp.told('l', pg_temp.id('r'), 'open'), 'a:signed_up b:signed_up c:signed_up',
  'after the close date everyone signed up is told, the deleter''s partner too, and not the deleter or a party that withdrew');
select is(pg_temp.as_('l', format(
    'with x as (update public.supper_rotations set status = ''open'' where id = %L returning id) select count(*) from x', pg_temp.id('next'))),
  '1', 'afterwards the other rotation opens sign-ups');

-- ── Published, tables that stay the same ────────────────────────────────────
-- The rotation started from this one is the one just opened.
update public.supper_rotations set status = 'draft' where id = pg_temp.id('next');
select pg_temp.keep('r', pg_temp.rotation('Published', 'published'));
update public.supper_rotations set previous_rotation_id = pg_temp.id('r') where id = pg_temp.id('next');
select pg_temp.keep('next_party', pg_temp.party(pg_temp.id('next'), array['a', 'b']));
select pg_temp.keep('next_table', pg_temp.table_for(pg_temp.id('next'), array[pg_temp.id('next_party')],
  (select id from public.supper_rotation_dates where rotation_id = pg_temp.id('next'))));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.keep('d2', pg_temp.date_on(pg_temp.id('r'), 10));
select pg_temp.keep('d3', pg_temp.date_on(pg_temp.id('r'), 40));
select pg_temp.keep('pab', pg_temp.party(pg_temp.id('r'), array['a', 'b']));
select pg_temp.keep('plc', pg_temp.party(pg_temp.id('r'), array['l', 'c']));
select pg_temp.keep('pd', pg_temp.party(pg_temp.id('r'), array['d']));
select pg_temp.keep('pg', pg_temp.party(pg_temp.id('r'), array['g']));
select pg_temp.party(pg_temp.id('r'), array['e'], 'waitlisted');
select pg_temp.party(pg_temp.id('r'), array['f']);
select pg_temp.keep('ph', pg_temp.party(pg_temp.id('r'), array['h']));
select pg_temp.keep('t1', pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pab'), pg_temp.id('plc'), pg_temp.id('pg'), pg_temp.id('ph')]));
select pg_temp.keep('t2', pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pd')]));
select pg_temp.supper(pg_temp.id('t1'), pg_temp.id('d1'), pg_temp.id('pab'));
select pg_temp.keep('s2', pg_temp.supper(pg_temp.id('t1'), pg_temp.id('d2'), pg_temp.id('pab')));
select pg_temp.supper(pg_temp.id('t1'), pg_temp.id('d3'));
select pg_temp.supper(pg_temp.id('t2'), pg_temp.id('d1'));
-- g was moved off the table and is still signed up; h withdrew.
update public.supper_seats set left_at = now() where party_id = pg_temp.id('pg');
update public.supper_parties set status = 'withdrawn' where id = pg_temp.id('ph');
-- One row of everything else a rotation holds.
insert into public.supper_party_addresses (org_id, party_id, rotation_id, group_id, address_line1)
  values (pg_temp.id('org_a'), pg_temp.id('pab'), pg_temp.id('r'), pg_temp.id('grp'), '1 Fixture Lane');
insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
  values (pg_temp.id('org_a'), pg_temp.id('pab'), pg_temp.id('r'), pg_temp.id('grp'), 'No nuts');
insert into public.supper_party_unavailable_dates (org_id, party_id, rotation_date_id, rotation_id, group_id)
  values (pg_temp.id('org_a'), pg_temp.id('pab'), pg_temp.id('d3'), pg_temp.id('r'), pg_temp.id('grp'));
update public.supper_parties set preferred_rotation_date_id = pg_temp.id('d2') where id = pg_temp.id('pab');
-- An unpublished change that would seat e: it changes nobody's notice.
insert into public.supper_drafts (org_id, rotation_id, group_id, body)
  values (pg_temp.id('org_a'), pg_temp.id('r'), pg_temp.id('grp'), '{"version": 1, "seed": 1, "tables": []}');
insert into public.supper_replies (org_id, supper_id, profile_id, status)
  values (pg_temp.id('org_a'), pg_temp.id('s2'), pg_temp.id('a'), 'not_going');
insert into public.supper_contributions (org_id, supper_id, party_id, rotation_id, group_id, table_id, item)
  values (pg_temp.id('org_a'), pg_temp.id('s2'), pg_temp.id('plc'), pg_temp.id('r'), pg_temp.id('grp'), pg_temp.id('t1'), 'Bread');
insert into public.supper_reminder_passes (org_id, supper_id, supper_date)
  values (pg_temp.id('org_a'), pg_temp.id('s2'), current_date + 10);
insert into public.supper_reminder_sends (org_id, supper_id, supper_date, profile_id)
  values (pg_temp.id('org_a'), pg_temp.id('s2'), current_date + 10, pg_temp.id('a'));

-- Every table whose rows belong to a rotation or a supper, from the catalog, so a new one is counted too.
create function pg_temp.held(_rotation uuid, _suppers uuid[]) returns jsonb language plpgsql as $$
declare t record; n bigint; out jsonb := '{}';
begin
  for t in
    select c.table_name,
      bool_or(c.column_name = 'rotation_id') as by_rotation
    from information_schema.columns c
    join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.table_name like 'supper%' and c.column_name in ('rotation_id', 'supper_id')
    group by c.table_name
  loop
    execute format('select count(*) from public.%I where %s', t.table_name,
      case when t.by_rotation then 'rotation_id = $1 and $2 is not null' else 'supper_id = any ($2) and $1 is not null' end)
      into n using _rotation, _suppers;
    out := out || jsonb_build_object(t.table_name, n);
  end loop;
  return out;
end $$;
select set_config('rd.suppers', (select array_agg(id) from public.suppers where rotation_id = pg_temp.id('r'))::text, true);
select is((select string_agg(key, ' ' order by key) from jsonb_each_text(pg_temp.held(pg_temp.id('r'), current_setting('rd.suppers')::uuid[])) where value = '0'),
  null, 'non-vacuity: the rotation holds a row in every Supper club table');

select is(pg_temp.told('l', pg_temp.id('r'), 'published'),
  'a:supper b:supper c:supper e:waiting f:waiting g:waiting',
  'each person with a supper still to come is told once, though they had two; so is everyone waiting; not the deleter, d, whose suppers have happened, or h, who withdrew');
select is((select string_agg(key, ' ' order by key) from jsonb_each_text(pg_temp.held(pg_temp.id('r'), current_setting('rd.suppers')::uuid[])) where value <> '0'),
  null, 'and everything the rotation held is gone, reminder records included');
select is((select previous_rotation_id from public.supper_rotations where id = pg_temp.id('next')), null,
  'a rotation started from it stays, with its link cleared');
select is((select count(*)::int from public.supper_rotation_dates where rotation_id = pg_temp.id('next'))
    || ':' || (select count(*) from public.supper_party_members where rotation_id = pg_temp.id('next'))
    || ':' || (select count(*) from public.supper_seats where rotation_id = pg_temp.id('next')), '1:2:1',
  'and keeps its dates, sign-ups and tables');
select is((select count(*)::int from public.group_members where group_id = pg_temp.id('grp')), 11, 'nobody leaves the group');
select is(pg_temp.as_('l', format(
    'with x as (update public.supper_rotations set status = ''open'' where id = %L returning id) select count(*) from x', pg_temp.id('next'))),
  '1', 'and it can take sign-ups once the published one is gone');
delete from public.supper_rotations where id = pg_temp.id('next');

-- ── Published, every supper has happened ────────────────────────────────────
select pg_temp.keep('r', pg_temp.rotation('Done', 'published'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.keep('pab', pg_temp.party(pg_temp.id('r'), array['a', 'b']));
select pg_temp.party(pg_temp.id('r'), array['c'], 'waitlisted');
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pab')]), pg_temp.id('d1'));
select is(pg_temp.told('m', pg_temp.id('r'), 'published'), 'c:waiting',
  'a supper that has happened does not block the delete, and only the waiting list is told');

-- ── Published, new tables each supper ───────────────────────────────────────
select pg_temp.keep('r', pg_temp.rotation('Changing', 'published', 'new_tables'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.keep('d2', pg_temp.date_on(pg_temp.id('r'), 10));
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select pg_temp.keep('pb', pg_temp.party(pg_temp.id('r'), array['b']));
select pg_temp.keep('pc', pg_temp.party(pg_temp.id('r'), array['c']));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa'), pg_temp.id('pb')], pg_temp.id('d1')), pg_temp.id('d1'));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa')], pg_temp.id('d2')), pg_temp.id('d2'));
-- A date added after publishing, with no suppers yet: a waits for it too, and has a supper.
select pg_temp.date_on(pg_temp.id('r'), 40);
select is(pg_temp.told('l', pg_temp.id('r'), 'published'), 'a:supper b:waiting c:waiting',
  'a party with no table for a date still to come is waiting, and a person with a supper to come hears only about suppers');

-- Seated on the past date, and b left the seat they had on the date to come.
select pg_temp.keep('r', pg_temp.rotation('Left', 'published', 'new_tables'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.keep('d2', pg_temp.date_on(pg_temp.id('r'), 10));
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select pg_temp.keep('pb', pg_temp.party(pg_temp.id('r'), array['b']));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa'), pg_temp.id('pb')], pg_temp.id('d1')), pg_temp.id('d1'));
select pg_temp.keep('t2', pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa'), pg_temp.id('pb')], pg_temp.id('d2')));
select pg_temp.supper(pg_temp.id('t2'), pg_temp.id('d2'));
update public.supper_seats set left_at = now() where table_id = pg_temp.id('t2') and party_id = pg_temp.id('pb');
select is(pg_temp.told('l', pg_temp.id('r'), 'published'), 'a:supper b:waiting',
  'a party that left its table for the date to come is waiting, though it keeps a seat at a past one');

-- The only date to come has no suppers yet, so its own start says it is to come.
select pg_temp.keep('r', pg_temp.rotation('Added', 'published', 'new_tables'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.date_on(pg_temp.id('r'), 10);
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa')], pg_temp.id('d1')), pg_temp.id('d1'));
select is(pg_temp.told('l', pg_temp.id('r'), 'published'), 'a:waiting',
  'a party seated only in the past is waiting for a date added with no suppers yet');

-- b had a seat on the first date; the second has passed, but a's supper on it was moved to come.
select pg_temp.keep('r', pg_temp.rotation('Moved on', 'published', 'new_tables'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -20));
select pg_temp.keep('d2', pg_temp.date_on(pg_temp.id('r'), -5));
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select pg_temp.keep('pb', pg_temp.party(pg_temp.id('r'), array['b']));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pb')], pg_temp.id('d1')), pg_temp.id('d1'));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa')], pg_temp.id('d2')), pg_temp.id('d2'), null, now() + interval '5 days');
select is(pg_temp.told('l', pg_temp.id('r'), 'published'), 'a:supper b:waiting',
  'a date whose supper was moved to come is still to come for a party with no table on it');

-- A host moved one table's supper past its date; the other table's has happened.
select pg_temp.keep('r', pg_temp.rotation('Moved', 'published', 'new_tables'));
select pg_temp.keep('d1', pg_temp.date_on(pg_temp.id('r'), -5));
select pg_temp.keep('pa', pg_temp.party(pg_temp.id('r'), array['a']));
select pg_temp.keep('pb', pg_temp.party(pg_temp.id('r'), array['b']));
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pa')], pg_temp.id('d1')), pg_temp.id('d1'), null, now() + interval '5 days');
select pg_temp.supper(pg_temp.table_for(pg_temp.id('r'), array[pg_temp.id('pb')], pg_temp.id('d1')), pg_temp.id('d1'));
select is(pg_temp.told('l', pg_temp.id('r'), 'published'), 'a:supper', 'a moved supper counts by its own time');

-- ── What it answers ─────────────────────────────────────────────────────────
select pg_temp.keep('r', pg_temp.rotation('Answer', 'open'));
select pg_temp.party(pg_temp.id('r'), array['a']);
select is(pg_temp.as_('l', format('select public.supper_rotation_delete(%L, ''open'')', pg_temp.id('r')))::jsonb,
  jsonb_build_object('group_id', pg_temp.id('grp'), 'title', 'Answer',
    'people', jsonb_build_array(jsonb_build_object('profile_id', pg_temp.id('a'), 'notice', 'signed_up'))),
  'the answer names the group, the title and the people, and nothing else');

select * from finish();
rollback;
