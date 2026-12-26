-- "What's needed" on an event: the number needed, sign-ups by a person and by a
-- household, who can change what, who sees names, every-date items on a
-- repeating event, what goes with an answer or a membership, the notice owed
-- to an assigned person, and what another church cannot do.
--
-- House is Henry, Chloe and their kid Kit, who has no account, and Olga, who is
-- in another group. Gus, also in that other group, is alone in a second
-- household named House. Two households are both named Smith Family: Dana and Ramon,
-- and Sam and Sue. Everyone else has no household: Lee leads the group, Maker
-- made each event and Cohost co-hosts it, Sol and Isa are members, Nia has no
-- account, and Penny becomes pending.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_items_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

do $$
declare
  org_a uuid;
  org_b uuid;
  lee uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  who text;
  person uuid;
  house uuid;
  house_2 uuid;
  smith_1 uuid;
  smith_2 uuid;
  grp uuid;
  grp_2 uuid;
  grp_b uuid;
begin
  org_a := public.provision_organization('Items Org A', 'lee@items.example.test');
  org_b := public.provision_organization('Items Org B', 'owner-b@items.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@items.example.test'), (owner_b, 'owner-b@items.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  update public.profiles set first_name = 'owner_b', family_id = null where id = owner_b;
  perform set_config('it.org_a', org_a::text, true);
  perform set_config('it.org_b', org_b::text, true);
  perform set_config('it.lee', lee::text, true);
  perform set_config('it.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.groups (org_id, name) values (org_b, 'group b') returning id into grp_b;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_b, grp_b, owner_b, 'leader');
  perform set_config('it.grp', grp::text, true);
  perform set_config('it.grp_2', grp_2::text, true);
  perform set_config('it.grp_b', grp_b::text, true);

  foreach who in array array['henry', 'chloe', 'olga', 'gus', 'dana', 'ramon', 'sam', 'sue', 'sol', 'isa', 'maker', 'cohost', 'penny'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@items.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@items.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who in ('olga', 'gus') then grp_2 else grp end, person);
    perform set_config('it.' || who, person::text, true);
  end loop;

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house_2;
  insert into public.family_units (org_id, family_name) values (org_a, 'Smith Family') returning id into smith_1;
  insert into public.family_units (org_id, family_name) values (org_a, 'Smith Family') returning id into smith_2;
  perform set_config('it.house', house::text, true);
  perform set_config('it.smith_1', smith_1::text, true);
  perform set_config('it.smith_2', smith_2::text, true);
  foreach who in array array['kit', 'nia'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set first_name = who where id = person;
    perform set_config('it.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'child' where id = current_setting('it.kit')::uuid;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('it.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('it.chloe')::uuid;
  update public.profiles set family_id = house, relationship = 'parent' where id = current_setting('it.olga')::uuid;
  update public.profiles set family_id = house_2, relationship = 'primary' where id = current_setting('it.gus')::uuid;
  update public.profiles set family_id = smith_1, relationship = 'spouse' where id = current_setting('it.dana')::uuid;
  update public.profiles set family_id = smith_1, relationship = 'primary' where id = current_setting('it.ramon')::uuid;
  update public.profiles set family_id = smith_2, relationship = 'primary' where id = current_setting('it.sam')::uuid;
  update public.profiles set family_id = smith_2, relationship = 'spouse' where id = current_setting('it.sue')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('it.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('it.' || _who))::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    if _read then
      execute _sql into out;
    else
      execute _sql;
      get diagnostics n = row_count;
      out := n::text;
    end if;
  exception when others then
    get stacked diagnostics said = pg_exception_detail;
    out := sqlstate || case when sqlstate = 'IT002' then ':' || said else '' end;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- One statement as a signed-in person: 1 when it ran, or the SQLSTATE, with the
-- count and date when the number needed refused it.
create function pg_temp.wrote(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, false); $$;
create function pg_temp.read_as(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, true); $$;

-- A one-time event on 2 November 2031, or a weekly one from then.
create function pg_temp.event(_name text, _weekly boolean default false, _starts timestamptz default '2031-11-02 10:00-05')
  returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, _starts,
            case when _weekly then 'weekly' end, case when _weekly then 'never' end, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('it.' || _name, made::text, true);
end $$;

-- The day key of an event's date, _n weeks after its first.
create function pg_temp.day(_event text, _n int default 0) returns date language sql stable as $$
  select (e.start_time at time zone o.timezone)::date + 7 * _n
  from public.events e join public.organizations o on o.id = e.org_id
  where e.id = pg_temp.id(_event);
$$;

-- The live item of that name on an event.
create function pg_temp.item(_event text, _name text) returns uuid language sql stable as $$
  select i.id from public.event_items i
  where i.event_id = pg_temp.id(_event) and i.name = _name and i.closed_at is null
  order by i.created_at desc limit 1;
$$;

-- The sign-up of a person or a household on an item on a date.
create function pg_temp.signup(_event text, _item text, _holder text, _n int default 0) returns uuid language sql stable as $$
  select s.id from public.event_item_signups s
  where s.item_id = pg_temp.item(_event, _item) and s.occurrence_date = pg_temp.day(_event, _n)
    and pg_temp.id(_holder) in (s.profile_id, s.family_id);
$$;

create function pg_temp.add(_who text, _event text, _name text, _needed int default 1, _every boolean default false,
                            _n int default 0, _household boolean default false, _note text default null)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_add(%L, %L, %L, %L, %L, %L, %L)',
    pg_temp.id(_event), pg_temp.day(_event, _n), _name, _needed, _every, _household, _note));
$$;

create function pg_temp.take(_who text, _event text, _item text, _n int default 0, _household boolean default false,
                             _note text default null)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_sign_up(%L, %L, %L, %L)',
    pg_temp.item(_event, _item), pg_temp.day(_event, _n), _household, _note));
$$;

create function pg_temp.note(_who text, _event text, _item text, _holder text, _note text, _n int default 0)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_note_set(%L, %L)', pg_temp.signup(_event, _item, _holder, _n), _note));
$$;

create function pg_temp.give_back(_who text, _event text, _item text, _holder text, _n int default 0)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_signup_remove(%L)', pg_temp.signup(_event, _item, _holder, _n)));
$$;

create function pg_temp.change(_who text, _event text, _item text, _name text, _needed int, _every boolean default false,
                               _n int default 0)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_change(%L, %L, %L, %L, %L)',
    pg_temp.item(_event, _item), pg_temp.day(_event, _n), _name, _needed, _every));
$$;

create function pg_temp.remove(_who text, _event text, _item text, _every boolean default false, _n int default 0)
  returns text language sql as $$
  -- As confirmed by someone who was shown every sign-up.
  select pg_temp.wrote(_who, format('select public.event_item_delete(%L, %L, %L, 99)',
    pg_temp.item(_event, _item), pg_temp.day(_event, _n), _every));
$$;

create function pg_temp.assign(_who text, _event text, _item text, _to text, _n int default 0)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.event_item_assign(%L, %L, %L)',
    pg_temp.item(_event, _item), pg_temp.day(_event, _n), pg_temp.id(_to)));
$$;

create function pg_temp.answer(_who text, _for text[], _status text, _event text, _n int default 0)
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L, _status => %L)',
    pg_temp.id(_event), pg_temp.day(_event, _n), (select array_agg(pg_temp.id(w)) from unnest(_for) w), _status));
$$;

create function pg_temp.list(_who text, _event text, _n int default 0) returns jsonb language sql as $$
  select pg_temp.read_as(_who, format('select public.event_items_list(%L, %L)', pg_temp.id(_event), pg_temp.day(_event, _n)))::jsonb;
$$;

-- "Dessert 2/2: henry, sol (Lasagna); Cups 0/1": what one person reads of a
-- date's list. A household reads as its name, with [first names] when another
-- household shares it, or [~signer] when it has no adult to name.
create function pg_temp.shows(_who text, _event text, _n int default 0) returns text language sql as $$
  select coalesce(string_agg(
      concat(i ->> 'name', ' ', i ->> 'taken', '/', i ->> 'needed', ': ' || s.who), '; ' order by ord), '')
  from jsonb_array_elements(pg_temp.list(_who, _event, _n) -> 'items') with ordinality as x (i, ord)
  left join lateral (
    select string_agg(
      coalesce(
        g ->> 'first_name',
        concat(g -> 'household' ->> 'name',
          case when (g -> 'household' ->> 'is_shared_name')::boolean then
            case when jsonb_array_length(g -> 'household' -> 'adults') > 0
              then '[' || (select string_agg(a, '+' order by n) from jsonb_array_elements_text(g -> 'household' -> 'adults') with ordinality as t (a, n)) || ']'
              else '[~' || coalesce(g -> 'household' ->> 'signer', '') || ']' end
          end))
      || coalesce(' (' || (g ->> 'note') || ')', ''), ', ' order by gord) as who
    from jsonb_array_elements(pg_temp.list(_who, _event, _n) -> 'signups') with ordinality as y (g, gord)
    where g ->> 'item_id' = i ->> 'id'
  ) s on true;
$$;

create function pg_temp.rows_of(_event text) returns text language sql stable as $$
  select concat(
    (select count(*) from public.event_items where event_id = pg_temp.id(_event)), ' items, ',
    (select count(*) from public.event_item_signups where event_id = pg_temp.id(_event)), ' sign-ups');
$$;

-- ── The number needed ───────────────────────────────────────────────────────
select pg_temp.event('once');
select is(pg_temp.list('sol', 'once') ->> 'items', '[]', 'an event starts with an empty list');
select is(pg_temp.add('sol', 'once', 'Chips'), '42501', 'a member cannot add an item while the switch is off');
select is(pg_temp.add('maker', 'once', 'Dessert', 2), '1', 'the person who made the event adds an item');
select is(pg_temp.add('cohost', 'once', 'Cups'), '1', 'so does a co-host');
select is(pg_temp.add('lee', 'once', 'Setup crew', 3), '1', 'and someone with Manage calendar');
select is(pg_temp.add('maker', 'once', '   ', 1), '22023', 'an item needs a name');
select is(pg_temp.add('maker', 'once', repeat('x', 61), 1), '22023', 'of 60 characters at most');
select is(pg_temp.add('maker', 'once', E'two\nlines', 1), '22023', 'on one line');
select is(pg_temp.add('maker', 'once', 'None', 0), '22023', 'needing 1 at least');
select is(pg_temp.add('maker', 'once', 'Lots', 100), '22023', 'and 99 at most');
select is(pg_temp.shows('sol', 'once'), 'Dessert 0/2; Cups 0/1; Setup crew 0/3', 'a member reads the items and how many each has');

select is(pg_temp.take('sol', 'once', 'Dessert'), '1', 'a member takes an item');
select is(pg_temp.take('sol', 'once', 'Dessert'), '1', 'a second tap is not refused');
select is((select count(*)::int from public.event_item_signups where item_id = pg_temp.item('once', 'Dessert')), 1, 'and adds nothing');
select is(pg_temp.take('isa', 'once', 'Dessert'), '1', 'a second member takes it');
select is(pg_temp.take('henry', 'once', 'Dessert'), 'IT001', 'a third is refused once it has the number needed');
select is(pg_temp.shows('henry', 'once'), 'Dessert 2/2: sol, isa; Cups 0/1; Setup crew 0/3', 'and reads that it is full');
set local role service_role;
select throws_ok(
  format('insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
          values (%L, %L, %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('once'),
          pg_temp.item('once', 'Dessert'), pg_temp.day('once'), pg_temp.id('henry')),
  'IT001', null, 'the service role cannot go over the number needed either');
reset role;

-- Two sessions can't meet inside one transaction, so this proves a sign-up
-- holds its item's row until the transaction ends. The sign-up's foreign key
-- takes a key-share lock on the same row, which makes nobody wait, so the mode
-- is what counts.
create extension if not exists pgrowlocks with schema extensions;
create function pg_temp.holds(_event text, _item text) returns boolean language sql as $$
  select exists (
    select 1
    from public.event_items i
    join extensions.pgrowlocks('public.event_items') l on l.locked_row = i.ctid
    where i.id = pg_temp.item(_event, _item)
      and 'For Update' = any(l.modes));
$$;
select ok(not pg_temp.holds('once', 'Cups'), 'an item nobody signed up for is not held');
select is(pg_temp.take('sol', 'once', 'Cups'), '1', 'a sign-up for the last one needed');
select ok(pg_temp.holds('once', 'Cups'), 'holds the item, so a second at the same time waits and is then refused');

-- The same, for the event's row, which a cancel takes for update.
select pg_temp.event('held');
insert into public.event_items (org_id, group_id, event_id, occurrence_date, name)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('held'), pg_temp.day('held'), 'Ice');
create function pg_temp.shares(_event text) returns boolean language sql as $$
  select exists (
    select 1
    from public.events e
    join extensions.pgrowlocks('public.events') l on l.locked_row = e.ctid
    where e.id = pg_temp.id(_event)
      and ('For Share' = any(l.modes) or 'Share' = any(l.modes)));
$$;
select ok(not pg_temp.shares('held'), 'an event nobody signed up on is not held');
select is(pg_temp.take('sol', 'held', 'Ice'), '1', 'a sign-up on it');
select ok(pg_temp.shares('held'), 'holds the event, so a cancel waits for it, or it waits and is then refused');

select is(pg_temp.note('sol', 'once', 'Dessert', 'sol', 'Lasagna'), '1', 'a member adds a note to their sign-up');
select is(pg_temp.shows('henry', 'once'), 'Dessert 2/2: sol (Lasagna), isa; Cups 1/1: sol; Setup crew 0/3', 'the list shows it');
select is(pg_temp.note('sol', 'once', 'Dessert', 'sol', repeat('x', 61)), '22023', 'a note has 60 characters at most');
select is(pg_temp.note('isa', 'once', 'Dessert', 'sol', 'Mine'), '42501', 'nobody else changes it');
select is(pg_temp.note('maker', 'once', 'Dessert', 'sol', 'Mine'), '42501', 'not even a host');
select is(pg_temp.note('sol', 'once', 'Dessert', 'sol', '  '), '1', 'an empty note clears it');
select is(pg_temp.give_back('isa', 'once', 'Cups', 'sol'), '42501', 'nobody else takes a member off');
select is(pg_temp.give_back('sol', 'once', 'Cups', 'sol'), '1', 'a member gives an item back');
select is(pg_temp.shows('henry', 'once'), 'Dessert 2/2: sol, isa; Cups 0/1; Setup crew 0/3', 'and it is open again');

select is(pg_temp.change('maker', 'once', 'Dessert', 'Dessert', 1), 'IT002:{"date": null, "count": 2}', 'a host cannot set the number needed below the sign-ups');
select is(pg_temp.give_back('maker', 'once', 'Dessert', 'isa'), '1', 'a host removes a sign-up');
select is(pg_temp.change('maker', 'once', 'Dessert', 'Pie', 1), '1', 'and then changes the name and the number');
select is(pg_temp.shows('henry', 'once'), 'Pie 1/1: sol; Cups 0/1; Setup crew 0/3', 'which the list shows');
select is(pg_temp.change('sol', 'once', 'Pie', 'Cake', 1), '42501', 'a member changes no item a host added');
select is(pg_temp.remove('sol', 'once', 'Pie'), '42501', 'and deletes none');
select is(pg_temp.read_as('maker', format('select public.event_item_signup_count(%L, %L)', pg_temp.item('once', 'Pie'), pg_temp.day('once'))), '1', 'a host reads how many sign-ups a delete removes');
select is(pg_temp.wrote('maker', format('select public.event_item_delete(%L, %L)', pg_temp.item('once', 'Pie'), pg_temp.day('once'))),
  'IT004', 'a delete that would take a sign-up nobody confirmed is refused');
select is(pg_temp.shows('henry', 'once'), 'Pie 1/1: sol; Cups 0/1; Setup crew 0/3', 'and removes nothing');
select is(pg_temp.wrote('maker', format('select public.event_item_delete(%L, %L, false, 1)', pg_temp.item('once', 'Pie'), pg_temp.day('once'))),
  '1', 'a host deletes an item');
select is(pg_temp.shows('henry', 'once'), 'Cups 0/1; Setup crew 0/3', 'with its sign-ups');

-- ── A household ─────────────────────────────────────────────────────────────
select is(pg_temp.add('maker', 'once', 'Main dish', 3), '1', 'an item needing three');
select is(pg_temp.list('sol', 'once') ->> 'my_household', null, 'a member with no household has no household to choose');
select is(pg_temp.list('henry', 'once') -> 'my_household' ->> 'name', 'House', 'a member in one reads its name as stored');
select is(pg_temp.take('sol', 'once', 'Main dish', 0, true), '42501', 'a member with no household cannot sign one up');
select is(pg_temp.take('chloe', 'once', 'Main dish', 0, true, 'Lasagna'), '1', 'a member signs their household up');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 1/3: House (Lasagna)', 'it shows under the household''s name and counts once');
select is(pg_temp.take('henry', 'once', 'Main dish', 0, true), '1', 'a second person of the household is not refused');
select is((select count(*)::int from public.event_item_signups where item_id = pg_temp.item('once', 'Main dish')), 1, 'and the household still has one sign-up');
select is(pg_temp.take('henry', 'once', 'Main dish'), '1', 'that person can still take it in their own name');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: House (Lasagna), henry', 'which is a sign-up of its own');
select is(pg_temp.note('henry', 'once', 'Main dish', 'house', 'Two lasagnas'), '1', 'another person of the household changes its note');
select is(pg_temp.note('olga', 'once', 'Main dish', 'house', 'Mine'), '42501', 'someone of the household who is not in the group cannot');
select is(pg_temp.give_back('olga', 'once', 'Main dish', 'house'), '42501', 'nor take the household off');
select is(pg_temp.note('sol', 'once', 'Main dish', 'house', 'Mine'), '42501', 'nor can someone of no household');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: House (Two lasagnas), henry', 'the note is the household''s');
select is(pg_temp.give_back('henry', 'once', 'Main dish', 'house'), '1', 'that other person takes the household off');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 1/3: henry', 'and only their own sign-up is left');
select is(pg_temp.give_back('henry', 'once', 'Main dish', 'henry'), '1', 'which they give back');

-- Two households of one name.
select is(pg_temp.take('dana', 'once', 'Main dish', 0, true), '1', 'one Smith Family signs up');
select is(pg_temp.take('sue', 'once', 'Main dish', 0, true), '1', 'and the other');
select is(pg_temp.take('chloe', 'once', 'Main dish', 0, true), '1', 'and a household whose name nobody shares');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 3/3: Smith Family[ramon+dana], Smith Family[sam+sue], House',
  'households of one name come with their adults'' first names in the directory''s order; the other with none');
select is(pg_temp.list('dana', 'once') -> 'my_household' ->> 'adults', '["ramon", "dana"]', 'the choice of who signs up names the same adults');
select is(pg_temp.list('dana', 'once') -> 'my_household' ->> 'is_shared_name', 'true', 'and knows the name is shared');
select is(pg_temp.list('henry', 'once') -> 'my_household' ->> 'is_shared_name', 'false', 'a name shared only with a household outside the group is not');
select is(pg_temp.list('henry', 'once') -> 'my_household' ->> 'adults', '["henry", "chloe"]', 'adults in the group only: no child, nobody of another group');
update public.profiles set role = 'pending' where id = pg_temp.id('chloe');
select is(pg_temp.list('henry', 'once') -> 'my_household' ->> 'adults', '["henry"]', 'and nobody who is pending');
select is(public.event_item_household(pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('house'), pg_temp.id('chloe')) ->> 'signer',
  null, 'not as the person who signed the household up either');
update public.profiles set role = 'member' where id = pg_temp.id('chloe');
update public.profiles set is_unlisted = true where id = pg_temp.id('ramon');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 3/3: Smith Family[dana], Smith Family[sam+sue], House',
  'someone hidden from the directory is not named with their household');
update public.profiles set relationship = 'child' where id = pg_temp.id('dana');
select is(pg_temp.shows('sol', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 3/3: Smith Family[~dana], Smith Family[sam+sue], House',
  'with no adult to name, the person who signed the household up is named');
update public.profiles set is_unlisted = false, relationship = 'primary' where id = pg_temp.id('ramon');
update public.profiles set relationship = 'spouse' where id = pg_temp.id('dana');
select is(pg_temp.give_back('maker', 'once', 'Main dish', 'smith_2'), '1', 'a host removes a household''s sign-up');
select is(pg_temp.give_back('ramon', 'once', 'Main dish', 'smith_1'), '1', 'and a household takes itself off');
select is(pg_temp.give_back('chloe', 'once', 'Main dish', 'house'), '1', 'as does the other');

-- ── Assigning ───────────────────────────────────────────────────────────────
select is(pg_temp.assign('sol', 'once', 'Cups', 'isa'), '42501', 'a member cannot assign');
select is(pg_temp.read_as('sol', format('select count(*) from public.event_item_assign_choices(%L, %L, %L)', pg_temp.id('once'), pg_temp.item('once', 'Cups'), pg_temp.day('once'))), '0', 'and reads nobody to assign');
select is(pg_temp.assign('maker', 'once', 'Setup crew', 'isa'), '1', 'a host assigns a member');
select is(pg_temp.shows('isa', 'once'), 'Cups 0/1; Setup crew 1/3: isa; Main dish 0/3', 'who sees their name on the item');
select is((pg_temp.list('isa', 'once') -> 'signups' -> 0 ->> 'is_assigned'), 'true', 'marked as assigned');
select is((select concat(n.state, ' ', r.first_name, ' ', h.first_name) from public.event_item_notices n
           join public.profiles r on r.id = n.recipient_id join public.profiles h on h.id = n.host_id), 'due isa maker', 'one notice is owed to them');
select is(pg_temp.assign('maker', 'once', 'Setup crew', 'isa'), '1', 'a second try is not refused');
select is((select count(*)::int from public.event_item_notices), 1, 'and owes no second notice');
select is(pg_temp.assign('maker', 'once', 'Setup crew', 'maker'), '1', 'a host assigns themself');
select is(pg_temp.assign('maker', 'once', 'Setup crew', 'nia'), '1', 'and a member with no account');
select is((select count(*)::int from public.event_item_notices), 1, 'neither is owed a notice');
select is(pg_temp.assign('maker', 'once', 'Cups', 'olga'), '22023', 'someone outside the group cannot be assigned');
select is(pg_temp.assign('maker', 'once', 'Cups', 'owner_b'), '22023', 'nor someone of another church');
select is(pg_temp.read_as('maker', format('select string_agg(first_name, '' '' order by first_name) from public.event_item_assign_choices(%L, %L, %L)', pg_temp.id('once'), pg_temp.item('once', 'Setup crew'), pg_temp.day('once'))),
  'chloe cohost dana henry kit lee penny ramon sam sol sue', 'a host chooses among the group''s members who are not on the item yet');
select is(pg_temp.note('isa', 'once', 'Setup crew', 'isa', 'Chairs'), '1', 'an assigned person adds a note');
select is(pg_temp.give_back('isa', 'once', 'Setup crew', 'isa'), '1', 'and can give the item back');
select is((select count(*)::int from public.event_item_notices), 0, 'the notice goes with the sign-up');
select is(pg_temp.give_back('maker', 'once', 'Setup crew', 'nia'), '1', 'a host takes the member with no account off');
select is(pg_temp.give_back('maker', 'once', 'Setup crew', 'maker'), '1', 'and themself');

-- ── Items that members add ──────────────────────────────────────────────────
select is(pg_temp.wrote('sol', format('select public.event_members_add_items_set(%L, true)', pg_temp.id('once'))), '42501', 'a member cannot turn the switch on');
select is(pg_temp.wrote('maker', format('select public.event_members_add_items_set(%L, true)', pg_temp.id('once'))), '1', 'a host can');
select is(pg_temp.list('sol', 'once') ->> 'members_add_items', 'true', 'and members read that it is on');
select is(pg_temp.add('sol', 'once', 'Chips', 2), '22023', 'an item a member adds needs 1');
select is(pg_temp.add('sol', 'once', 'Chips', 1, false, 0, false, 'Salted'), '1', 'a member adds an item');
select is(pg_temp.add('henry', 'once', 'Salsa', 1, false, 0, true), '1', 'another adds one for their household');
select is(pg_temp.shows('isa', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 0/3; Chips 1/1: sol (Salted); Salsa 1/1: House', 'each has its adder''s sign-up');
select is(pg_temp.change('sol', 'once', 'Chips', 'Crisps', 1), '1', 'the member who added an item renames it');
select is(pg_temp.change('sol', 'once', 'Crisps', 'Crisps', 2), '42501', 'but does not change the number needed');
select is(pg_temp.change('chloe', 'once', 'Salsa', 'Dip', 1), '42501', 'someone else of the adder''s household changes nothing');
select is(pg_temp.remove('isa', 'once', 'Crisps'), '42501', 'nor does another member');
select is(pg_temp.change('maker', 'once', 'Crisps', 'Crisps', 2), '1', 'a host changes it at any time');
select is(pg_temp.take('isa', 'once', 'Crisps'), '1', 'once someone else is on it');
select is(pg_temp.change('sol', 'once', 'Crisps', 'Chips', 2), '42501', 'its adder cannot change it');
select is(pg_temp.remove('sol', 'once', 'Crisps'), '42501', 'or delete it');
select is(pg_temp.give_back('isa', 'once', 'Crisps', 'isa'), '1', 'until that sign-up is gone');
select is(pg_temp.remove('sol', 'once', 'Crisps'), '1', 'then the adder deletes it');
select is(pg_temp.wrote('maker', format('select public.event_members_add_items_set(%L, false)', pg_temp.id('once'))), '1', 'the host turns the switch off');
select is(pg_temp.add('sol', 'once', 'Chips'), '42501', 'members add no more');
select is(pg_temp.shows('isa', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 0/3; Salsa 1/1: House', 'what they added stays');
select is(pg_temp.remove('henry', 'once', 'Salsa'), '1', 'and its adder can still delete it');

-- ── Who sees names ──────────────────────────────────────────────────────────
select is(pg_temp.take('sol', 'once', 'Cups', 0, false, 'Red ones'), '1', 'sol takes an item');
select is(pg_temp.take('chloe', 'once', 'Main dish', 0, true, 'Lasagna'), '1', 'House takes one');
select is(pg_temp.take('dana', 'once', 'Main dish', 0, true, 'Stew'), '1', 'and a Smith Family');
update public.events set show_attendee_list = false where id = pg_temp.id('once');
select is(pg_temp.shows('isa', 'once'), 'Cups 1/1; Setup crew 0/3; Main dish 2/3', 'while the event keeps names back, a member reads counts');
select ok(pg_temp.list('isa', 'once')::text !~ 'sol|House|Smith|Lasagna|Stew|Red ones', 'and no name, household name or note of anyone else');
select is(pg_temp.list('isa', 'once') ->> 'sees_names', 'false', 'and is told so');
select is(pg_temp.shows('sol', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3', 'a member still reads their own sign-up');
select is(pg_temp.shows('henry', 'once'), 'Cups 1/1; Setup crew 0/3; Main dish 2/3: House (Lasagna)', 'and their household''s');
select is(pg_temp.note('henry', 'once', 'Main dish', 'house', 'Two lasagnas'), '1', 'whose note they can change');
select is(pg_temp.shows('maker', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'a host reads every name and note');
select is(pg_temp.shows('cohost', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'as does a co-host');
update public.events set show_attendee_list = true, is_rsvp_enabled = false where id = pg_temp.id('once');
select is(pg_temp.shows('isa', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'an event with no RSVPs has a list, and its names show by the same setting');
update public.events set is_rsvp_enabled = true where id = pg_temp.id('once');

select is(pg_temp.read_as('olga', format('select public.event_items_list(%L, %L)', pg_temp.id('once'), pg_temp.day('once'))), null, 'someone outside the group reads no list');
update public.profiles set role = 'pending' where id = pg_temp.id('penny');
select is(pg_temp.read_as('penny', format('select public.event_items_list(%L, %L)', pg_temp.id('once'), pg_temp.day('once'))), null, 'a pending person reads no list');
select is(pg_temp.take('penny', 'once', 'Setup crew'), '42501', 'and takes nothing');
select is(pg_temp.assign('maker', 'once', 'Setup crew', 'penny'), '22023', 'a host cannot assign a pending person');
select is(pg_temp.read_as('maker', format('select string_agg(first_name, '' '' order by first_name) from public.event_item_assign_choices(%L, %L, %L)', pg_temp.id('once'), pg_temp.item('once', 'Setup crew'), pg_temp.day('once'))),
  'chloe cohost dana henry isa kit lee maker nia ramon sam sol sue', 'and is not offered one');
select is(pg_temp.read_as('owner_b', format('select public.event_items_list(%L, %L)', pg_temp.id('once'), pg_temp.day('once'))), null, 'another church reads no list');
select is(concat_ws(' ',
    pg_temp.take('owner_b', 'once', 'Setup crew'),
    pg_temp.add('owner_b', 'once', 'Theirs'),
    pg_temp.change('owner_b', 'once', 'Cups', 'Theirs', 1),
    pg_temp.remove('owner_b', 'once', 'Cups'),
    pg_temp.assign('owner_b', 'once', 'Cups', 'owner_b'),
    pg_temp.note('owner_b', 'once', 'Cups', 'sol', 'Theirs'),
    pg_temp.wrote('owner_b', format('select public.event_members_add_items_set(%L, true)', pg_temp.id('once'))),
    pg_temp.read_as('owner_b', format('select public.event_item_signup_count(%L, %L)', pg_temp.item('once', 'Cups'), pg_temp.day('once'))),
    pg_temp.read_as('owner_b', format('select count(*) from public.event_item_assign_choices(%L, %L, %L)', pg_temp.id('once'), pg_temp.item('once', 'Cups'), pg_temp.day('once')))),
  '42501 42501 42501 42501 42501 42501 42501 42501 0', 'and changes nothing');
select is(pg_temp.give_back('owner_b', 'once', 'Cups', 'sol'), '1', 'a removal from another church reads as done');
select is(pg_temp.shows('maker', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'and removed nothing');
select is(concat_ws(' ',
    pg_temp.read_as('sol', 'select count(*) from public.event_items'),
    pg_temp.read_as('sol', 'select count(*) from public.event_item_dates'),
    pg_temp.read_as('sol', 'select count(*) from public.event_item_signups'),
    pg_temp.read_as('sol', 'select count(*) from public.event_item_notices')),
  '42501 42501 42501 42501', 'no member reads the tables themselves');
select is(pg_temp.wrote('sol', format('update public.events set members_add_items = true where id = %L', pg_temp.id('once'))), '0', 'or sets the switch on the event''s row');

-- ── When an answer changes ──────────────────────────────────────────────────
select is(pg_temp.answer('sol', array['sol'], 'yes', 'once'), '1', 'sol answers Going');
select is(pg_temp.shows('maker', 'once'), 'Cups 1/1: sol (Red ones); Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'which changes no sign-up');
select is(pg_temp.answer('sol', array['sol'], 'no', 'once'), '1', 'sol answers Can''t go');
select is(pg_temp.shows('maker', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'their own sign-up is gone and the item is open');
select is(pg_temp.take('sol', 'once', 'Cups'), '1', 'a sign-up made after Can''t go');
select is(pg_temp.answer('sol', array['sol'], 'no', 'once'), '1', 'and the same answer again');
select is(pg_temp.shows('maker', 'once'), 'Cups 1/1: sol; Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'stays');
select is(pg_temp.give_back('sol', 'once', 'Cups', 'sol'), '1', 'sol gives it back');

select is(pg_temp.answer('henry', array['henry', 'chloe'], 'yes', 'once'), '1', 'two of House answer Going');
select is(pg_temp.take('henry', 'once', 'Setup crew'), '1', 'and Henry takes a job in his own name');
select is(pg_temp.answer('chloe', array['chloe'], 'maybe', 'once'), '1', 'Chloe changes to Maybe');
select is(pg_temp.answer('chloe', array['henry'], 'no', 'once'), '1', 'and answers Can''t go for Henry');
select is(pg_temp.shows('maker', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)',
  'his own sign-up goes whoever set the answer; the household''s stays while Chloe is Maybe');
select is(pg_temp.answer('henry', array['henry'], 'yes', 'once'), '1', 'Henry is Going again');
select is(pg_temp.answer('henry', array['chloe'], 'no', 'once'), '1', 'and Chloe Can''t go');
select is(pg_temp.shows('maker', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: House (Two lasagnas), Smith Family[ramon+dana] (Stew)', 'it stays while Henry is Going');
select is(pg_temp.answer('henry', array['henry'], 'no', 'once'), '1', 'Henry answers Can''t go too');
select is(pg_temp.shows('maker', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 1/3: Smith Family[ramon+dana] (Stew)', 'the household''s sign-up is gone');
select is(pg_temp.take('chloe', 'once', 'Main dish', 0, true), '1', 'a household that signs up after everyone answered Can''t go');
select is(pg_temp.shows('maker', 'once'), 'Cups 0/1; Setup crew 0/3; Main dish 2/3: Smith Family[ramon+dana] (Stew), House', 'keeps its sign-up');
select is(pg_temp.shows('maker', 'once') ~ 'Smith Family', true, 'a household where nobody answered keeps its sign-up');

-- ── A repeating event ───────────────────────────────────────────────────────
select pg_temp.event('weekly', true);
select is(pg_temp.add('sol', 'weekly', 'Coffee', 1, true), '42501', 'a member adds nothing to every date');
select is(pg_temp.add('maker', 'weekly', 'Coffee', 2, true), '1', 'a host adds an item to every date');
select is(pg_temp.add('maker', 'weekly', 'Cake', 1, false, 1), '1', 'and one to the second date only');
select is(pg_temp.list('sol', 'weekly') ->> 'repeats', 'true', 'the list says the event repeats');
select is(pg_temp.shows('sol', 'weekly', 0), 'Coffee 0/2', 'the first date has the every-date item');
select is(pg_temp.shows('sol', 'weekly', 1), 'Coffee 0/2; Cake 0/1', 'the second has both');
select is(pg_temp.shows('sol', 'weekly', 60), 'Coffee 0/2', 'a date far ahead has the every-date item too');
select is(pg_temp.take('sol', 'weekly', 'Coffee', 1), '1', 'a sign-up on one date');
select is(pg_temp.take('isa', 'weekly', 'Cake', 0), '22023', 'an item is taken only on a date it is on');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 1), pg_temp.shows('isa', 'weekly', 2)),
  'Coffee 0/2 | Coffee 1/2: sol; Cake 0/1 | Coffee 0/2', 'shows on that date and leaves the others open');
select is(pg_temp.add('sol', 'weekly', 'Mine', 1, true), '42501', 'still no member item while the switch is off');
update public.events set members_add_items = true where id = pg_temp.id('weekly');
select is(pg_temp.add('sol', 'weekly', 'Tea', 1, true, 2), '1', 'an item a member adds');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 1), pg_temp.shows('isa', 'weekly', 2)),
  'Coffee 1/2: sol; Cake 0/1 | Coffee 0/2; Tea 1/1: sol', 'is for that date only, whatever was asked');

select is(pg_temp.change('maker', 'weekly', 'Coffee', 'Decaf', 3, false, 1), '1', 'a host renames the every-date item for one date');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 1)),
  'Coffee 0/2 | Decaf 1/3: sol; Cake 0/1', 'the other dates keep the old name, and the sign-up stays');
select is(pg_temp.take('isa', 'weekly', 'Coffee', 1), '1', 'a second sign-up on that date');
select is(pg_temp.take('henry', 'weekly', 'Coffee', 1), '1', 'and a third, by that date''s own number');
select is(pg_temp.take('isa', 'weekly', 'Coffee', 2), '1', 'one sign-up on the third date');
select is(pg_temp.take('henry', 'weekly', 'Coffee', 2), '1', 'and a second');
select is(pg_temp.change('maker', 'weekly', 'Coffee', 'Hot drinks', 1, true, 0),
  format('IT002:{"date": "%s", "count": 2}', pg_temp.day('weekly', 2)), 'a change for every date names the first date with too many sign-ups, and skips the date on its own');
select is(pg_temp.change('maker', 'weekly', 'Coffee', 'Hot drinks', 2, true, 0), '1', 'a change for every date that fits');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 1), pg_temp.shows('isa', 'weekly', 2), pg_temp.shows('isa', 'weekly', 9)),
  'Hot drinks 0/2 | Decaf 3/3: sol, isa, henry; Cake 0/1 | Hot drinks 2/2: isa, henry; Tea 1/1: sol | Hot drinks 0/2',
  'reaches each date with its sign-ups, and not the date on its own');
select is((select count(*)::int from public.event_items where event_id = pg_temp.id('weekly') and closed_at is not null), 0, 'with no ended date, no copy is kept');

select is(pg_temp.remove('maker', 'weekly', 'Hot drinks', false, 2), '1', 'a host deletes the every-date item from one date');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 2)), 'Hot drinks 0/2 | Tea 1/1: sol', 'the other dates still show it');
set local role service_role;
select throws_ok(
  format('insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
          values (%L, %L, %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('weekly'),
          pg_temp.item('weekly', 'Hot drinks'), pg_temp.day('weekly', 2), pg_temp.id('sol')),
  '22023', null, 'no writer signs anyone up on a date the item was deleted from');
reset role;
select is(pg_temp.change('maker', 'weekly', 'Hot drinks', 'Drinks', 2, true, 0), '1', 'a later change for every date');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 2)), 'Drinks 0/2 | Tea 1/1: sol', 'does not bring it back to that date');
select is(pg_temp.read_as('maker', format('select public.event_item_signup_count(%L, %L, true)', pg_temp.item('weekly', 'Drinks'), pg_temp.day('weekly'))), '3', 'a host reads the sign-ups on every date to come');

-- Cancelled, restored and deleted dates.
select is(pg_temp.take('isa', 'weekly', 'Drinks', 3), '1', 'a sign-up on the fourth date');
select is(pg_temp.wrote('maker', format('select public.event_cancel(%L, %L)', pg_temp.id('weekly'), pg_temp.day('weekly', 3))), '1', 'a host cancels that date');
select is(pg_temp.shows('sol', 'weekly', 3), 'Drinks 1/2: isa', 'its list still shows');
select is(pg_temp.list('sol', 'weekly', 3) ->> 'can_change', 'false', 'and says it cannot change');
select is(concat_ws(' ',
    pg_temp.take('sol', 'weekly', 'Drinks', 3),
    pg_temp.give_back('isa', 'weekly', 'Drinks', 'isa', 3),
    pg_temp.note('isa', 'weekly', 'Drinks', 'isa', 'Tea', 3),
    pg_temp.add('maker', 'weekly', 'More', 1, false, 3),
    pg_temp.change('maker', 'weekly', 'Drinks', 'More', 2, false, 3),
    pg_temp.remove('maker', 'weekly', 'Drinks', false, 3),
    pg_temp.assign('maker', 'weekly', 'Drinks', 'sol', 3)),
  'IT003 IT003 IT003 IT003 IT003 IT003 IT003', 'nobody changes it from that date');
select is(pg_temp.change('maker', 'weekly', 'Drinks', 'Drinks', 1, true, 0), '1', 'a change for every date reaches the cancelled date');
select is(pg_temp.wrote('maker', format('select public.event_restore(%L, %L)', pg_temp.id('weekly'), pg_temp.day('weekly', 3))), '1', 'the host restores the date');
select is(pg_temp.shows('sol', 'weekly', 3), 'Drinks 1/1: isa', 'it has the sign-up it had, and the item as last set for every date');
select is(pg_temp.list('sol', 'weekly', 3) ->> 'can_change', 'true', 'and can change again');
select is(pg_temp.add('maker', 'weekly', 'Flowers', 1, false, 3), '1', 'an item of that date only');
select is(pg_temp.wrote('maker', format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, is_cancelled)
    values (%L, %L, ''gone'', %L, %L, %L, true)', pg_temp.id('org_a'), pg_temp.id('grp'),
    timestamptz '2031-11-02 10:00-05' + interval '21 days', pg_temp.id('weekly'), timestamptz '2031-11-02 10:00-05' + interval '21 days')), '1', 'the host deletes the date');
select is((select count(*)::int from public.event_item_signups where event_id = pg_temp.id('weekly') and occurrence_date = pg_temp.day('weekly', 3))
  + (select count(*)::int from public.event_items where event_id = pg_temp.id('weekly') and occurrence_date = pg_temp.day('weekly', 3)), 0, 'its sign-ups and its own items are deleted');
select isnt(pg_temp.item('weekly', 'Drinks'), null, 'the every-date item stays for the other dates');

select is(pg_temp.remove('maker', 'weekly', 'Drinks', true, 0), '1', 'a host deletes the every-date item from every date');
select is(concat_ws(' | ', pg_temp.shows('isa', 'weekly', 0), pg_temp.shows('isa', 'weekly', 1), pg_temp.shows('isa', 'weekly', 2)),
  ' | Cake 0/1 | Tea 1/1: sol', 'no date shows it, the date where it was on its own included');
select is(pg_temp.rows_of('weekly'), '2 items, 1 sign-ups', 'and nothing of it is kept while no date has ended');

-- ── Dates that have ended ───────────────────────────────────────────────────
-- A weekly event whose first three dates are over. The item was on every one.
select pg_temp.event('old', true, date_trunc('day', now()) - interval '15 days' + interval '17 hours');
insert into public.event_items (org_id, group_id, event_id, name, needed, added_by, opened_at, created_at)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('old'), 'Snacks', 2, pg_temp.id('maker'), now() - interval '30 days', now() - interval '30 days');
insert into public.event_items (org_id, group_id, event_id, name, needed, added_by, occurrence_date, created_at)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('old'), 'Candles', 1, pg_temp.id('maker'), pg_temp.day('old', 1), now() - interval '29 days');
insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
  select pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('old'), pg_temp.item('old', 'Snacks'), pg_temp.day('old', n), pg_temp.id(w)
  from (values (1, 'sol'), (1, 'isa'), (3, 'isa'), (4, 'isa'), (4, 'henry')) v (n, w);
select is(concat_ws(' | ', pg_temp.shows('sol', 'old', 1), pg_temp.shows('sol', 'old', 3)), 'Snacks 2/2: sol, isa; Candles 0/1 | Snacks 1/2: isa', 'an ended date and a date to come show the item');
select is(pg_temp.list('sol', 'old', 1) ->> 'can_change', 'false', 'after a date ends its list still shows and cannot change');
select is(concat_ws(' ',
    pg_temp.give_back('sol', 'old', 'Snacks', 'sol', 1),
    pg_temp.take('henry', 'old', 'Candles', 1),
    pg_temp.give_back('maker', 'old', 'Snacks', 'sol', 1),
    pg_temp.change('maker', 'old', 'Snacks', 'Late', 2, false, 1),
    pg_temp.remove('maker', 'old', 'Candles', false, 1)),
  'IT003 IT003 IT003 IT003 IT003', 'nobody changes it, a host included');
-- The first date was renamed on its own before it ended.
insert into public.event_item_dates (item_id, org_id, group_id, event_id, occurrence_date, name, needed)
  values (pg_temp.item('old', 'Snacks'), pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('old'), pg_temp.day('old', 0), 'Early snacks', 2);
select is(pg_temp.change('maker', 'old', 'Snacks', 'Fruit', 1, true, 3),
  format('IT002:{"date": "%s", "count": 2}', pg_temp.day('old', 4)), 'a change for every date counts only dates that have not ended');
select is(pg_temp.change('maker', 'old', 'Snacks', 'Fruit', 2, true, 3), '1', 'a host renames the item for every date');
select is(concat_ws(' | ', pg_temp.shows('sol', 'old', 0), pg_temp.shows('sol', 'old', 1), pg_temp.shows('sol', 'old', 3), pg_temp.shows('sol', 'old', 4)),
  'Early snacks 0/2 | Snacks 2/2: sol, isa; Candles 0/1 | Fruit 1/2: isa | Fruit 2/2: isa, henry',
  'dates that have ended keep the name each had, its own included, and their sign-ups; the others have the new name with theirs');
select is(pg_temp.remove('maker', 'old', 'Fruit', true, 3), '1', 'a host deletes the item from every date');
select is(concat_ws(' | ', pg_temp.shows('sol', 'old', 0), pg_temp.shows('sol', 'old', 1), pg_temp.shows('sol', 'old', 3), pg_temp.shows('sol', 'old', 4)),
  'Early snacks 0/2 | Snacks 2/2: sol, isa; Candles 0/1 |  | ', 'dates that have ended still show it with its sign-ups; no other date does');

-- Deleted for every date with no change for every date before it.
select pg_temp.event('past', true, date_trunc('day', now()) - interval '15 days' + interval '17 hours');
insert into public.event_items (org_id, group_id, event_id, name, needed, added_by, opened_at, created_at)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('past'), 'Plates', 2, pg_temp.id('maker'), now() - interval '30 days', now() - interval '30 days');
insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
  select pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('past'), pg_temp.item('past', 'Plates'), pg_temp.day('past', n), pg_temp.id(w)
  from (values (1, 'sol'), (3, 'isa')) v (n, w);
select is(pg_temp.change('maker', 'past', 'Plates', 'Big plates', 2, false, 4), '1', 'an every-date item changed for one date to come');
select set_config('it.plates', pg_temp.item('past', 'Plates')::text, true);
select is(pg_temp.remove('maker', 'past', 'Plates', true, 3), '1', 'and deleted from every date');
select is(concat_ws(' | ', pg_temp.shows('sol', 'past', 1), pg_temp.shows('sol', 'past', 3), pg_temp.shows('sol', 'past', 4)),
  'Plates 1/2: sol |  | ', 'the date that ended still shows it with its sign-up; the dates to come do not');
select is(concat(
    (select count(*) from public.event_item_signups where item_id = pg_temp.id('plates')), ' sign-ups, ',
    (select count(*) from public.event_item_dates where item_id = pg_temp.id('plates')), ' changed dates'),
  '1 sign-ups, 0 changed dates', 'and the sign-ups and changes of the dates to come are deleted');
set local role service_role;
select throws_ok(
  format('insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
          values (%L, %L, %L, %L, %L, %L)', pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('past'),
          pg_temp.id('plates'), pg_temp.day('past', 3), pg_temp.id('sol')),
  '22023', null, 'no writer signs anyone up for an item deleted from every date');
reset role;

-- An answer for every date, on dates near enough for it to fill.
select is(pg_temp.add('maker', 'old', 'Water', 2, true, 3), '1', 'an item on every date to come');
select is(pg_temp.take('sol', 'old', 'Water', 3), '1', 'sol signs up on one date');
select is(pg_temp.take('sol', 'old', 'Water', 4), '1', 'and on the next');
select is(pg_temp.take('dana', 'old', 'Water', 4, true), '1', 'a Smith Family signs up on that one too');
select is(pg_temp.wrote('dana', format('select public.rsvp_set_every_date(%L, %L, ''yes'')', pg_temp.id('old'), array[pg_temp.id('dana')])), '0', 'Dana answers Going for every date');
select is(pg_temp.wrote('ramon', format('select public.rsvp_set_every_date(%L, %L, ''no'')', pg_temp.id('old'), array[pg_temp.id('ramon')])), '0', 'and Ramon Can''t go');
select is(pg_temp.shows('maker', 'old', 4), 'Water 2/2: sol, Smith Family[ramon+dana]', 'the household keeps its sign-up while one of them is Going');
select is(pg_temp.wrote('sol', format('select public.rsvp_set_every_date(%L, %L, ''no'')', pg_temp.id('old'), array[pg_temp.id('sol')])), '0', 'sol answers Can''t go for every date');
select is(concat_ws(' | ', pg_temp.shows('maker', 'old', 1), pg_temp.shows('maker', 'old', 3), pg_temp.shows('maker', 'old', 4)),
  'Snacks 2/2: sol, isa; Candles 0/1 | Water 0/2 | Water 1/2: Smith Family[ramon+dana]',
  'their own sign-ups are gone on each date to come, and stay on a date that ended');
select is(pg_temp.wrote('dana', format('select public.rsvp_set_every_date(%L, %L, ''no'')', pg_temp.id('old'), array[pg_temp.id('dana')])), '0', 'Dana answers Can''t go for every date too');
select is(pg_temp.shows('maker', 'old', 4), 'Water 0/2', 'and the household''s sign-up is gone');
select is(pg_temp.remove('maker', 'old', 'Water', true, 3), '1', 'the host deletes the item');

-- A restored date gets a household's every-date answers one person at a time,
-- oldest first.
insert into public.event_items (org_id, group_id, event_id, name, needed, added_by, opened_at, created_at)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('past'), 'Forks', 2, pg_temp.id('maker'), now() - interval '29 days', now() - interval '29 days');
select is(pg_temp.take('chloe', 'past', 'Forks', 3, true), '1', 'House signs up on one date');
select is(pg_temp.wrote('maker', format('select public.event_cancel(%L, %L)', pg_temp.id('past'), pg_temp.day('past', 3))), '1', 'which the host cancels');
select is(pg_temp.wrote('henry', format('select public.rsvp_set_every_date(%L, %L, ''no'')', pg_temp.id('past'), array[pg_temp.id('henry')])), '0', 'Henry answers Can''t go for every date');
select is(pg_temp.wrote('chloe', format('select public.rsvp_set_every_date(%L, %L, ''yes'')', pg_temp.id('past'), array[pg_temp.id('chloe')])), '0', 'and Chloe, later, Going');
update public.event_series_answers set created_at = created_at + interval '1 minute'
  where event_id = pg_temp.id('past') and profile_id = pg_temp.id('chloe');
select is(pg_temp.wrote('maker', format('select public.event_restore(%L, %L)', pg_temp.id('past'), pg_temp.day('past', 3))), '1', 'the host restores the date');
select is((select string_agg(concat(p.first_name, '=', r.status), ' ' order by p.first_name) from public.rsvps r join public.profiles p on p.id = r.user_id
           where r.event_id = pg_temp.id('past') and r.occurrence_date = pg_temp.day('past', 3)), 'chloe=yes henry=no', 'it has both answers');
select is(pg_temp.shows('maker', 'past', 3), 'Forks 1/2: House', 'and the household keeps its sign-up, since one of them is Going');
select is(pg_temp.give_back('chloe', 'past', 'Forks', 'house', 3), '1', 'House gives it back');

-- ── When a membership changes ───────────────────────────────────────────────
select is(pg_temp.add('maker', 'old', 'Chairs', 3, false, 3), '1', 'an item on a date to come');
select is(pg_temp.take('isa', 'old', 'Chairs', 3), '1', 'isa signs up');
select is(pg_temp.take('henry', 'old', 'Chairs', 3, true), '1', 'and House');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('isa');
select is(concat_ws(' | ', pg_temp.shows('maker', 'old', 1), pg_temp.shows('maker', 'old', 3)), 'Snacks 2/2: sol, isa; Candles 0/1 | Chairs 1/3: House',
  'someone who leaves the group is off the items of dates to come, and stays on those that ended');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('henry');
select is(pg_temp.shows('maker', 'old', 3), 'Chairs 1/3: House', 'a household''s sign-up stays when the person who took it leaves, while another can act for it');
update public.profiles set role = 'pending' where id = pg_temp.id('chloe');
select is(pg_temp.shows('maker', 'old', 3), 'Chairs 1/3: House', 'and when the people who can act for it become pending');
update public.profiles set role = 'member' where id = pg_temp.id('chloe');
update public.profiles set family_id = null where id = pg_temp.id('kit');
select is(pg_temp.shows('maker', 'old', 3), 'Chairs 1/3: House', 'and when one of them leaves the household');
update public.profiles set family_id = null where id = pg_temp.id('chloe');
select is(pg_temp.shows('maker', 'old', 3), 'Chairs 0/3', 'it goes once nobody of the household is left in the group');
update public.profiles set family_id = pg_temp.id('house') where id = pg_temp.id('chloe');
select is(pg_temp.take('chloe', 'old', 'Chairs', 3, true), '1', 'House signs up again');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('chloe');
select is(pg_temp.shows('maker', 'old', 3), 'Chairs 0/3', 'and goes again when its last person leaves the group');

-- A household on a date that ended and on a date to come.
insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, family_id)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('past'), pg_temp.item('past', 'Forks'), pg_temp.day('past', 1), pg_temp.id('smith_1'));
select is(pg_temp.take('dana', 'past', 'Forks', 3, true), '1', 'a Smith Family signs up on a date to come');
update public.profiles set family_id = null where id = pg_temp.id('ramon');
update public.profiles set family_id = null where id = pg_temp.id('dana');
select is(concat_ws(' | ', pg_temp.shows('maker', 'past', 1), pg_temp.shows('maker', 'past', 3)), 'Plates 1/2: sol; Forks 1/2: Smith Family[~] | Forks 0/2',
  'when its last person leaves the household, its sign-up on the date that ended stays');
update public.profiles set family_id = pg_temp.id('smith_1') where id = pg_temp.id('dana');
select is(pg_temp.take('dana', 'past', 'Forks', 3, true), '1', 'it signs up again');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('dana');
select is(concat_ws(' | ', pg_temp.shows('maker', 'past', 1), pg_temp.shows('maker', 'past', 3)), 'Plates 1/2: sol; Forks 1/2: Smith Family[~] | Forks 0/2',
  'and when its last person leaves the group');

-- ── The notice ──────────────────────────────────────────────────────────────
-- What the five-minute job is handed, and what it never is.
create function pg_temp.claim(_org text default 'org_a') returns text language plpgsql as $$
declare out text;
begin
  set local role service_role;
  select coalesce(string_agg(concat_ws(' ', n ->> 'first_name', n ->> 'host_first_name', n ->> 'item', n ->> 'title',
      'push=' || (n ->> 'push_on'), 'email=' || (n ->> 'email_on'), 'can_push=' || (n ->> 'can_push')), '; '), '')
    into out
  from jsonb_array_elements(public.event_item_notices_claim(pg_temp.id(_org), 50)) n;
  reset role;
  return out;
end $$;
create function pg_temp.free_claims() returns void language sql as $$
  update public.event_item_notices set claimed_at = null;
$$;

select is(pg_temp.assign('maker', 'weekly', 'Cake', 'sue', 1), '1', 'a host assigns Sue');
select is(pg_temp.claim('org_b'), '', 'another church''s firing is handed nothing');
select is(pg_temp.claim(), 'sue maker Cake weekly push=true email=true can_push=true', 'the firing is handed who, by whom, the item and the event, with both switches on');
select is(pg_temp.claim(), '', 'a claimed notice is not handed out twice');
select pg_temp.free_claims();
update public.notification_choices set push_item_assignments = false where profile_id = pg_temp.id('sue');
select is(pg_temp.claim(), 'sue maker Cake weekly push=false email=true can_push=true', 'the person''s choices are read as they are now');
select pg_temp.free_claims();
update public.notification_choices set email_item_assignments = false where profile_id = pg_temp.id('sue');
select is(pg_temp.claim(), 'sue maker Cake weekly push=false email=false can_push=true', 'with Email off too, both are handed over as off');
update public.notification_choices set email_item_assignments = true where profile_id = pg_temp.id('sue');
set local role service_role;
select public.event_item_notices_mark(pg_temp.id('org_a'), array[pg_temp.signup('weekly', 'Cake', 'sue', 1)], 'emailed');
reset role;
select pg_temp.free_claims();
select is(pg_temp.claim(), '', 'a notice that went is never handed out again');
select is(pg_temp.give_back('sue', 'weekly', 'Cake', 'sue', 1), '1', 'Sue gives the item back');
select is(pg_temp.assign('maker', 'weekly', 'Cake', 'sue', 1), '1', 'and is assigned again');
select is(pg_temp.claim(), 'sue maker Cake weekly push=false email=true can_push=true', 'a new assignment owes a new notice');
set local role service_role;
select public.event_item_notices_mark(pg_temp.id('org_a'), array[pg_temp.signup('weekly', 'Cake', 'sue', 1)], 'waiting', now() - interval '1 minute');
reset role;
select is(pg_temp.claim(), 'sue maker Cake weekly push=false email=true can_push=false', 'an email that waited for the daily limit is handed out again, with no push');
select pg_temp.free_claims();
select is(pg_temp.wrote('maker', format('select public.event_cancel(%L, %L)', pg_temp.id('weekly'), pg_temp.day('weekly', 1))), '1', 'the date is cancelled before the notice goes');
select is(pg_temp.claim(), '', 'so it does not go');
select is((select count(*)::int from public.event_item_notices), 0, 'and is dropped');
select is(pg_temp.wrote('maker', format('select public.event_restore(%L, %L)', pg_temp.id('weekly'), pg_temp.day('weekly', 1))), '1', 'the date is restored');
select is(pg_temp.give_back('maker', 'weekly', 'Cake', 'sue', 1), '1', 'Sue is taken off');
select is(pg_temp.assign('maker', 'weekly', 'Cake', 'sam', 1), '1', 'and Sam assigned');
update public.profiles set role = 'pending' where id = pg_temp.id('sam');
select is(pg_temp.claim(), '', 'a person who became pending gets no notice');
select is(pg_temp.shows('maker', 'weekly', 1), 'Cake 1/1: sam', 'and keeps the sign-up');
update public.profiles set role = 'member' where id = pg_temp.id('sam');
select is(pg_temp.give_back('maker', 'weekly', 'Cake', 'sam', 1), '1', 'Sam is taken off');
select is(pg_temp.assign('maker', 'weekly', 'Cake', 'sue', 1), '1', 'and Sue assigned once more');
update public.event_item_notices set created_at = now() - interval '36 days';
set local role service_role;
select is(public.event_item_notices_prune(pg_temp.id('org_b')), 0, 'another church''s cleanup deletes nothing');
select is(public.event_item_notices_prune(pg_temp.id('org_a')), 1, 'the cleanup deletes a notice made over 35 days ago');
reset role;
select is(concat_ws(' ',
    pg_temp.read_as('maker', format('select public.event_item_notices_claim(%L, 50)', pg_temp.id('org_a'))),
    pg_temp.wrote('maker', format('select public.event_item_notices_mark(%L, ''{}'', ''none'')', pg_temp.id('org_a'))),
    pg_temp.wrote('maker', format('select public.event_item_notices_prune(%L)', pg_temp.id('org_a')))),
  '42501 42501 42501', 'no signed-in person runs the sender''s functions');

-- ── Deleting the event ──────────────────────────────────────────────────────
delete from public.events where id in (pg_temp.id('old'), pg_temp.id('past'));
select is(concat_ws('; ', pg_temp.rows_of('old'), pg_temp.rows_of('past')), '0 items, 0 sign-ups; 0 items, 0 sign-ups', 'a deleted event deletes its list and its sign-ups');

select * from finish();
rollback;
