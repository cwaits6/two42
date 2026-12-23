-- Spots at an event and the waiting list: who gets a spot and who waits, how an
-- answer grows, who moves in when spots open and who is told, answers for every
-- date, who reads the list, and what a direct write cannot do.
--
-- House is Henry, Chloe and their kids Kit and Kim, who have no account. Reyes
-- is Dana, Ramon and their kid Sam, who has none either. Everyone else has no
-- household: Lee leads the group, Pat has Manage calendar, Maker made each event
-- and Cohost co-hosts it, Otto is in another group, and n1 to n9 fill dates.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_spots_suite.sql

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
  reyes uuid;
  grp uuid;
  grp_2 uuid;
begin
  org_a := public.provision_organization('Spots Org A', 'lee@spots.example.test');
  org_b := public.provision_organization('Spots Org B', 'owner-b@spots.example.test');
  insert into auth.users (id, email) values
    (lee, 'lee@spots.example.test'), (owner_b, 'owner-b@spots.example.test');
  update public.profiles set first_name = 'lee', family_id = null where id = lee;
  perform set_config('sp.org_a', org_a::text, true);
  perform set_config('sp.org_b', org_b::text, true);
  perform set_config('sp.lee', lee::text, true);
  perform set_config('sp.owner_b', owner_b::text, true);

  insert into public.groups (org_id, name) values (org_a, 'group one') returning id into grp;
  insert into public.groups (org_id, name) values (org_a, 'group two') returning id into grp_2;
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_a, grp, lee, 'leader');
  perform set_config('sp.grp', grp::text, true);
  perform set_config('sp.grp_2', grp_2::text, true);

  foreach who in array array['henry', 'chloe', 'dana', 'ramon', 'sol', 'sid', 'pat', 'maker', 'cohost', 'otto',
                             'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9'] loop
    person := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, who, who || '@spots.example.test', 'approved');
    insert into auth.users (id, email) values (person, who || '@spots.example.test');
    update public.profiles set family_id = null, first_name = who where id = person;
    insert into public.group_members (org_id, group_id, profile_id)
      values (org_a, case when who = 'otto' then grp_2 else grp end, person);
    perform set_config('sp.' || who, person::text, true);
  end loop;
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission)
    values (org_a, grp, current_setting('sp.pat')::uuid, 'calendar');

  insert into public.family_units (org_id, family_name) values (org_a, 'House') returning id into house;
  insert into public.family_units (org_id, family_name) values (org_a, 'Reyes') returning id into reyes;
  perform set_config('sp.house', house::text, true);
  perform set_config('sp.reyes', reyes::text, true);
  foreach who in array array['kit', 'kim', 'sam'] loop
    person := gen_random_uuid();
    insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
      values (person, org_a, grp, who, 'House', lee);
    insert into auth.users (id, email) values (person, 'no-login-' || person || '@no-login.invalid');
    update public.profiles set family_id = case who when 'sam' then reyes else house end, relationship = 'child' where id = person;
    perform set_config('sp.' || who, person::text, true);
  end loop;
  update public.profiles set family_id = house, relationship = 'primary' where id = current_setting('sp.henry')::uuid;
  update public.profiles set family_id = house, relationship = 'spouse' where id = current_setting('sp.chloe')::uuid;
  update public.profiles set family_id = reyes, relationship = 'primary' where id = current_setting('sp.dana')::uuid;
  update public.profiles set family_id = reyes, relationship = 'spouse' where id = current_setting('sp.ramon')::uuid;
end $$;

create function pg_temp.id(_name text) returns uuid language sql stable as $$
  select current_setting('sp.' || _name)::uuid;
$$;

create function pg_temp.act(_who text, _sql text, _read boolean) returns text language plpgsql as $$
declare n bigint; out text; said text;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('sp.' || _who))::text, true);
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
    out := sqlstate || case when sqlstate = 'SP001' then ':' || said else '' end;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return out;
end $$;

-- One statement as a signed-in person: the rows it wrote, or the SQLSTATE, with
-- the spots left when that is what refused it.
create function pg_temp.wrote(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, false); $$;
create function pg_temp.read_as(_who text, _sql text) returns text language sql as $$ select pg_temp.act(_who, _sql, true); $$;

-- A save as the app makes it. _counts is others adults, others kids, childcare; a null is left out.
create function pg_temp.save(_who text, _for text[], _status text, _event text, _counts int[] default null,
                             _date date default '2031-11-02')
  returns text language plpgsql as $$
begin
  return pg_temp.wrote(_who, format('select public.rsvp_set_for(_event_id => %L, _occurrence_date => %L, _profile_ids => %L',
      pg_temp.id(_event), _date, (select array_agg(pg_temp.id(w)) from unnest(_for) w))
    || case when _status is null then '' else format(', _status => %L', _status) end
    || coalesce(format(', _others_adults => %L', _counts[1]), '')
    || coalesce(format(', _others_kids => %L', _counts[2]), '')
    || coalesce(format(', _childcare_kids => %L', _counts[3]), '') || ')');
end $$;

-- The save every app version makes for one person.
create function pg_temp.answer(_who text, _status text, _event text, _date date default '2031-11-02')
  returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_set(%L, %L, %L)', pg_temp.id(_event), _date, _status));
$$;

-- A one-time event on 2 November 2031, or a weekly one from then.
create function pg_temp.event(_name text, _limit int, _weekly boolean default false) returns void language plpgsql as $$
declare made uuid;
begin
  insert into public.events (org_id, group_id, title, start_time, recurrence_frequency, recurrence_end_mode, spot_limit,
                             ask_head_counts, allow_others, others_limit, ask_childcare, created_by)
    values (pg_temp.id('org_a'), pg_temp.id('grp'), _name, '2031-11-02 10:00-05',
            case when _weekly then 'weekly' end, case when _weekly then 'never' end, _limit, true, true, 5, true, pg_temp.id('maker'))
    returning id into made;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (pg_temp.id('org_a'), made, pg_temp.id('grp'), pg_temp.id('cohost'));
  perform set_config('sp.' || _name, made::text, true);
end $$;

-- The first _count of n1 to n9 answer Going.
create function pg_temp.crowd(_event text, _count int, _date date default '2031-11-02') returns void language sql as $$
  select pg_temp.answer('n' || n, 'yes', _event, _date) from generate_series(1, _count) n;
$$;

-- "henry sol | 1 dana+ramon | 2 sid": who has a spot, n1 to n9 left out, then each waiting answer.
create function pg_temp.state(_event text, _date date default '2031-11-02') returns text language sql stable as $$
  select concat_ws(' | ',
    coalesce((select string_agg(p.first_name, ' ' order by p.first_name)
     from public.rsvps r join public.profiles p on p.id = r.user_id
     where r.event_id = pg_temp.id(_event) and r.occurrence_date = _date and r.status = 'yes'
       and r.waiting_order is null and p.first_name !~ '^n\d'), ''),
    (select string_agg(w.place || ' ' || w.names, ' | ' order by w.place)
     from (select dense_rank() over (order by r.waiting_order) as place, string_agg(p.first_name, '+' order by p.first_name) as names
           from public.rsvps r join public.profiles p on p.id = r.user_id
           where r.event_id = pg_temp.id(_event) and r.occurrence_date = _date and r.waiting_order is not null
           group by r.waiting_order) w));
$$;

-- "7 taken, 2 waiting", as a member reads it.
create function pg_temp.spots(_event text, _date date default '2031-11-02', _who text default 'sol') returns text language sql as $$
  select pg_temp.read_as(_who, format(
    'select taken || '' taken, '' || waiting || '' waiting'' from public.event_spots(array[%L::uuid], %L, %L)', pg_temp.id(_event), _date, _date));
$$;

-- "henry 1, kit 2": where someone's household stands, as they read it.
create function pg_temp.positions(_who text, _event text) returns text language sql as $$
  select coalesce(pg_temp.read_as(_who, format(
    'select string_agg(first_name || '' '' || "position", '', '' order by "position", first_name) from public.my_waiting_positions(array[%L::uuid])',
    pg_temp.id(_event))), '');
$$;

-- "dana>dana, sam>dana": who moved in > who is told, for notices not sent yet.
create function pg_temp.notices(_event text) returns text language sql stable as $$
  select coalesce(string_agg(m.first_name || '>' || t.first_name, ', ' order by m.first_name, t.first_name), '')
  from public.event_spot_notices n
  join public.profiles m on m.id = n.profile_id
  join public.profiles t on t.id = n.recipient_id
  where n.event_id = pg_temp.id(_event) and n.attempted_at is null;
$$;

-- "adults/kids/childcare" of each stored set.
create function pg_temp.sets(_event text) returns text language sql stable as $$
  select coalesce(string_agg(concat_ws('/', c.others_adults, c.others_kids, c.childcare_kids), ', ' order by c.family_id nulls last), '')
  from public.event_answer_counts c where c.event_id = pg_temp.id(_event);
$$;

-- Every number a waiting answer must stay out of, as a host reads them:
-- "going/adults/kids/childcare/choices/food needs".
create function pg_temp.numbers(_event text) returns text language sql as $$
  select pg_temp.read_as('lee', format($q$
    select concat_ws('/',
      (select going from public.event_reply_counts(%1$L, '2031-11-02')),
      t.adults, t.kids, t.childcare_kids,
      (select coalesce(sum(people), 0) from public.event_choice_totals(%1$L, '2031-11-02')),
      (select count(*) from public.event_food_needs(%1$L, '2031-11-02')))
    from public.event_head_count_totals(%1$L, '2031-11-02') t$q$, pg_temp.id(_event)));
$$;

-- An answer to one date written as an answer for every date.
create function pg_temp.every_date(_for text[], _event text, _date date, _write text default 'series') returns text language plpgsql as $$
begin
  perform set_config('app.event_series_write', _write, true);
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select pg_temp.id('org_a'), pg_temp.id(_event), pg_temp.id(w), 'yes', _date from unnest(_for) w
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  perform set_config('app.event_series_write', '', true);
  return pg_temp.state(_event, _date);
end $$;

-- ── A full date ─────────────────────────────────────────────────────────────
select pg_temp.event('full', 10);
select pg_temp.crowd('full', 9);
select is(pg_temp.answer('sol', 'yes', 'full'), '1', 'the 10th answer saves');
select is(pg_temp.state('full'), 'sol', 'and has the last spot');
select is(pg_temp.answer('sid', 'yes', 'full'), '1', 'the 11th saves too');
select is(pg_temp.state('full'), 'sol | 1 sid', 'and is first on the waiting list');
select is(pg_temp.positions('sid', 'full'), 'sid 1', 'which is what they read');
select is((select status from public.rsvps where event_id = pg_temp.id('full') and user_id = pg_temp.id('sid')), 'yes',
  'its status stays yes, which an installed app shows as Going');
select is(pg_temp.spots('full'), '10 taken, 1 waiting', 'any member reads the spots taken and the size of the list');
select is(pg_temp.answer('pat', 'maybe', 'full'), '1', 'Maybe is open on a full date');
select is(pg_temp.state('full'), 'sol | 1 sid', 'and is not on the list');
select is(pg_temp.answer('pat', 'yes', 'full'), '1', 'changing it to Going');
select is(pg_temp.state('full'), 'sol | 1 sid | 2 pat', 'joins the end');
select is(pg_temp.answer('sid', 'yes', 'full'), '1', 'saving the same answer again');
select is(pg_temp.state('full'), 'sol | 1 sid | 2 pat', 'keeps its position');
select is(pg_temp.answer('sid', 'maybe', 'full'), '1', 'a change to Maybe');
select is(pg_temp.state('full'), 'sol | 1 pat', 'leaves the list');
select is(pg_temp.answer('sid', 'yes', 'full'), '1', 'and answering Going again');
select is(pg_temp.state('full'), 'sol | 1 pat | 2 sid', 'starts from the end');
select is(pg_temp.answer('pat', null, 'full'), '1', 'clearing a waiting answer');
select is(pg_temp.state('full'), 'sol | 1 sid', 'leaves the list too');

-- ── What an answer takes ────────────────────────────────────────────────────
select pg_temp.event('sizes', 10);
select pg_temp.crowd('sizes', 4);
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'sizes', array[1, 0, 0]), '1',
  'someone answers with 2 household members and 1 other');
select is(pg_temp.spots('sizes'), '8 taken, 0 waiting', 'which takes 4 spots');
select is(pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'sizes'), '1', '3 people answer with 2 spots free');
select is(pg_temp.state('sizes'), 'chloe henry kit | 1 dana+ramon+sam', 'and wait together');
select is(pg_temp.spots('sizes'), '8 taken, 1 waiting', 'the count stays at 8, and the list is 1 long');
select is(pg_temp.positions('dana', 'sizes'), 'dana 1, ramon 1, sam 1', 'each of them reads the same number');
select is(pg_temp.save('henry', array['henry'], 'yes', 'sizes', array[0, 0, 0]), '1', 'the other household brings nobody else');
select is(pg_temp.state('sizes'), 'chloe dana henry kit ramon sam', 'which lets the three in');
select is(pg_temp.notices('sizes'), 'dana>dana, ramon>ramon, sam>dana, sam>ramon',
  'each member is told, and both are told about the one without an account');

-- ── Moving in, in order ─────────────────────────────────────────────────────
select pg_temp.event('order', 6);
select pg_temp.crowd('order', 5);
select is(pg_temp.answer('sol', 'yes', 'order'), '1', 'the date fills up');
update public.profiles set email_event_reminders = false where id = pg_temp.id('sid');
select is(pg_temp.save('dana', array['dana', 'ramon', 'sam'], 'yes', 'order'), '1', 'a household of 3 waits');
select is(pg_temp.answer('sid', 'yes', 'order'), '1', 'and one person behind them');
select is(pg_temp.answer('sol', 'no', 'order'), '1', 'someone changes to Can''t go');
select is(pg_temp.state('order'), 'sid | 1 dana+ramon+sam', 'the first answer that fits moves in and the bigger one stays first');
select is(pg_temp.notices('order'), 'sid>sid', 'told with event reminders off');
select is(pg_temp.answer('pat', 'yes', 'order'), '1', 'another answer joins');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 7 where id = %L', pg_temp.id('order'))), '1', 'the limit goes up by one');
select is(pg_temp.state('order'), 'pat sid | 1 dana+ramon+sam', 'and lets one in at once');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 4 where id = %L', pg_temp.id('order'))), '1', 'the limit goes below the spots taken');
select is(pg_temp.spots('order'), '7 taken, 1 waiting', 'and nobody loses a spot');
select is(pg_temp.answer('n1', 'no', 'order'), '1', 'one spot is given up');
select is(pg_temp.answer('sol', 'yes', 'order'), '1', 'and a new answer');
select is(pg_temp.state('order'), 'pat sid | 1 dana+ramon+sam | 2 sol', 'still waits');
select is(pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = false where id = %L', pg_temp.id('order'))), '1', 'RSVPs are turned off');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 20 where id = %L', pg_temp.id('order'))), '1', 'and the limit raised');
select is(pg_temp.answer('n2', 'no', 'order'), '1', 'and a spot given up');
select is(pg_temp.state('order'), 'pat sid | 1 dana+ramon+sam | 2 sol', 'nobody moves in while they are off');
select is(pg_temp.answer('chloe', 'yes', 'order'), '1', 'a new Going then');
select is(pg_temp.state('order'), 'chloe pat sid | 1 dana+ramon+sam | 2 sol', 'is not put on the list');
select is(pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = true where id = %L', pg_temp.id('order'))), '1', 'turned on again');
select is(pg_temp.state('order'), 'chloe dana pat ramon sam sid sol', 'everyone who fits moves in');

select pg_temp.event('cleared', 1);
select is(pg_temp.answer('sol', 'yes', 'cleared'), '1', 'one spot is taken');
select is(pg_temp.save('dana', array['dana', 'ramon'], 'yes', 'cleared'), '1', 'two answers');
select is(pg_temp.answer('sid', 'yes', 'cleared'), '1', 'wait');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = null where id = %L', pg_temp.id('cleared'))), '1', 'the limit is cleared');
select is(pg_temp.state('cleared'), 'dana ramon sid sol', 'and everyone moves in');
select is(pg_temp.notices('cleared'), 'dana>dana, ramon>ramon, sid>sid', 'and is told');

select pg_temp.event('started', 1);
select is(pg_temp.answer('sol', 'yes', 'started'), '1', 'the spot is taken');
select is(pg_temp.answer('sid', 'yes', 'started'), '1', 'and one waits');
-- Earlier today where the church is, so the answers still name this event's day.
update public.events set start_time = now() - interval '1 second' where id = pg_temp.id('started');
update public.rsvps set occurrence_date = (now() at time zone 'America/New_York')::date
  where event_id = pg_temp.id('started') and user_id = pg_temp.id('sol');
update public.rsvps set occurrence_date = (now() at time zone 'America/New_York')::date
  where event_id = pg_temp.id('started') and user_id = pg_temp.id('sid');
select is(pg_temp.state('started', (now() at time zone 'America/New_York')::date), 'sol | 1 sid', 'an answer moved to another day is weighed there');
select is(pg_temp.answer('sol', 'no', 'started', (now() at time zone 'America/New_York')::date), '1', 'once the date has started a spot opens');
select is(pg_temp.state('started', (now() at time zone 'America/New_York')::date), ' | 1 sid', 'and nobody moves in');
select is(pg_temp.notices('started'), '', 'or is told');

-- ── Who is told ─────────────────────────────────────────────────────────────
select pg_temp.event('told', 1);
select is(pg_temp.answer('n1', 'yes', 'told'), '1', 'the date is full');
select is(pg_temp.save('dana', array['sam'], 'yes', 'told'), '1', 'Sam, who has no account, waits');
delete from public.group_members where profile_id = pg_temp.id('ramon') and group_id = pg_temp.id('grp');
select is(pg_temp.answer('n1', 'no', 'told'), '1', 'a spot opens');
select is(pg_temp.notices('told'), 'sam>dana', 'only the household member in the group is told');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('ramon'));

select pg_temp.event('nobody', 1);
select is(pg_temp.answer('n1', 'yes', 'nobody'), '1', 'full again');
select is(pg_temp.save('dana', array['sam'], 'yes', 'nobody'), '1', 'Sam waits');
update public.profiles set role = 'pending' where id in (pg_temp.id('dana'), pg_temp.id('ramon'));
select is(pg_temp.answer('n1', 'no', 'nobody'), '1', 'a spot opens while the rest of the household is Pending');
select is(pg_temp.state('nobody'), 'sam', 'Sam moves in all the same');
select is(pg_temp.notices('nobody'), '', 'and nobody is told');
update public.profiles set role = 'member' where id in (pg_temp.id('dana'), pg_temp.id('ramon'));

-- ── People the list skips ───────────────────────────────────────────────────
select pg_temp.event('skips', 1);
select is(pg_temp.answer('n1', 'yes', 'skips'), '1', 'full');
select is(pg_temp.answer('sol', 'yes', 'skips'), '1', 'one waits');
select is(pg_temp.save('dana', array['dana', 'sam'], 'yes', 'skips'), '1', 'then two together');
select is(pg_temp.answer('sid', 'yes', 'skips'), '1', 'then one more');
delete from public.group_members where profile_id = pg_temp.id('sol') and group_id = pg_temp.id('grp');
select is(pg_temp.state('skips'), ' | 1 sol | 2 dana+sam | 3 sid', 'someone who leaves the group keeps their number');
select is(pg_temp.positions('sid', 'skips'), 'sid 3', 'and the numbers behind them stand');
select is(pg_temp.answer('n1', 'no', 'skips'), '1', 'a spot opens');
select is(pg_temp.state('skips'), 'sid | 1 sol | 2 dana+sam', 'the next answer that fits moves in, not theirs');
select is(pg_temp.notices('skips'), 'sid>sid', 'and they are not told');
update public.profiles set role = 'pending' where id = pg_temp.id('dana');
select is(pg_temp.answer('sid', 'no', 'skips'), '1', 'with one of the two Pending, a spot opens');
select is(pg_temp.state('skips'), 'sam | 1 sol | 2 dana', 'and the other moves in alone');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = null where id = %L', pg_temp.id('skips'))), '1', 'the limit is cleared');
select is(pg_temp.state('skips'), 'sam | 1 sol | 2 dana', 'and both are still skipped');
update public.profiles set role = 'member' where id = pg_temp.id('dana');
select is(pg_temp.state('skips'), 'dana sam | 1 sol', 'no longer Pending, one moves in');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sol'));
select is(pg_temp.state('skips'), 'dana sam sol', 'and back in the group, so does the other');

-- ── Someone who left for another group ──────────────────────────────────────
insert into public.group_members (org_id, group_id, profile_id)
  select pg_temp.id('org_a'), pg_temp.id('grp_2'), pg_temp.id(w) from unnest(array['sol', 'ramon', 'dana']) w;
select pg_temp.event('moved_on', 1);
select is(pg_temp.answer('n1', 'yes', 'moved_on'), '1', 'full');
select is(pg_temp.answer('sol', 'yes', 'moved_on'), '1', 'one waits');
delete from public.group_members where profile_id = pg_temp.id('sol') and group_id = pg_temp.id('grp');
select is(pg_temp.answer('n1', 'no', 'moved_on'), '1', 'a spot opens once they are only in another group');
select is(pg_temp.state('moved_on') || ', ' || pg_temp.notices('moved_on'), ' | 1 sol, ', 'and they don''t move in and are not told');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('sol'));

select pg_temp.event('told_here', 1);
select is(pg_temp.answer('n1', 'yes', 'told_here'), '1', 'full');
select is(pg_temp.save('dana', array['sam'], 'yes', 'told_here'), '1', 'Sam, who has no account, waits');
delete from public.group_members where profile_id = pg_temp.id('ramon') and group_id = pg_temp.id('grp');
select is(pg_temp.answer('n1', 'no', 'told_here'), '1', 'a spot opens with one of the household only in another group');
select is(pg_temp.state('told_here') || ', ' || pg_temp.notices('told_here'), 'sam, sam>dana', 'and the one in this group is told');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('ramon'));

-- ── Counts and totals ───────────────────────────────────────────────────────
select pg_temp.event('totals', 2);
update public.events set ask_food_needs = true where id = pg_temp.id('totals');
with asked as (
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
    values (pg_temp.id('org_a'), pg_temp.id('totals'), 'choice', 'Meal', 1) returning id
), chosen as (
  insert into public.event_question_choices (org_id, question_id, label, position)
    select pg_temp.id('org_a'), id, 'Soup', 1 from asked returning id, question_id
)
select set_config('sp.question', question_id::text, true), set_config('sp.soup', id::text, true) from chosen;
select is(pg_temp.answer('n1', 'yes', 'totals'), '1', 'one of two spots is taken');
select is(pg_temp.wrote('henry', format(
    'select public.rsvp_answer_set(%L, ''2031-11-02'', %L, ''yes'', null, ''[]'', %L, 1::smallint, 0::smallint, 1::smallint, %L)',
    pg_temp.id('totals'), array[pg_temp.id('henry'), pg_temp.id('kit')],
    json_build_array(
      json_build_object('profile_id', pg_temp.id('henry'), 'food_needs', 'No nuts',
        'choices', json_build_array(json_build_object('question_id', pg_temp.id('question'), 'choice_id', pg_temp.id('soup')))),
      json_build_object('profile_id', pg_temp.id('kit'), 'food_needs', 'No milk',
        'choices', json_build_array(json_build_object('question_id', pg_temp.id('question'), 'choice_id', pg_temp.id('soup'))))),
    json_build_array(json_build_object('choice_id', pg_temp.id('soup'), 'people', 1)))), '1',
  'a household of 2 with 1 other, childcare, food needs and choices');
select is(pg_temp.state('totals'), ' | 1 henry+kit', 'waits');
select is(pg_temp.sets('totals'), '1/0/1', 'and keeps its others coming and childcare');
select is(pg_temp.numbers('totals'), '1/1/0/0/0/0', 'and adds nothing to any count or total');
select is(pg_temp.read_as('lee', format(
    'select others_adults || ''/'' || childcare_kids || '' under '' || waiting_order || '' '' || (family_id is not null) from public.event_attendee_counts(%L, ''2031-11-02'')',
    pg_temp.id('totals'))), '1/1 under 1 true', 'a host is handed its counts under its waiting answer');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 4 where id = %L', pg_temp.id('totals'))), '1', 'it moves in');
select is(pg_temp.sets('totals'), '1/0/1', 'with its childcare as saved');
select is(pg_temp.numbers('totals'), '3/3/1/1/3/2', 'and every one of them counts it');
select is(pg_temp.read_as('lee', format(
    'select coalesce(waiting_order::text, ''none'') from public.event_attendee_counts(%L, ''2031-11-02'')', pg_temp.id('totals'))), 'none',
  'and its counts are under Going');

select pg_temp.event('room', 10);
select is(pg_temp.save('henry', array['henry', 'kit'], 'yes', 'room', array[0, 0, 1]), '1', 'with room, a new answer with a kid and childcare saves');
select is(pg_temp.numbers('room'), '2/1/1/1/0/0', 'and the childcare total counts it');

-- ── Growing an answer ───────────────────────────────────────────────────────
select pg_temp.event('grow', 10);
select pg_temp.crowd('grow', 7);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'grow', array[0, 0, 0]), '1', 'a household holds 2 of 9 spots');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'grow', array[0, 0, 1]), '1', 'it adds a kid');
select is(pg_temp.state('grow') || ', ' || pg_temp.spots('grow'), 'chloe henry kit, 10 taken, 0 waiting', 'who has the last spot');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit', 'kim'], 'yes', 'grow', array[0, 0, 2]), '1', 'it adds another');
select is(pg_temp.state('grow'), 'chloe henry kit | 1 kim', 'who waits, and the household keeps its spots');
select is(pg_temp.positions('henry', 'grow'), 'kim 1', 'and the member reads the kid''s number');
select is(pg_temp.sets('grow'), '0/0/1', 'childcare drops to the kid with a spot');
select is(pg_temp.answer('n1', 'no', 'grow'), '1', 'a spot opens');
select is(pg_temp.state('grow'), 'chloe henry kim kit', 'and the kid moves in');

select pg_temp.event('rise', 10);
select pg_temp.crowd('rise', 7);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'rise', array[0, 0, 0]), '1', '9 of 10 are taken');
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'rise', array[2, 0, 0]), 'SP001:1', 'others up by 2 with 1 left is refused, saying 1');
select is(pg_temp.sets('rise'), '0/0/0', 'and nothing changed');
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'rise', array[1, 0, 0]), '1', 'up by 1 fits');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'rise', array[4, 0, 0]), 'SP001:0', 'a kid and more others on a full date');
select is(pg_temp.state('rise') || ', ' || pg_temp.sets('rise'), 'chloe henry, 1/0/0', 'are refused as one');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('rise') and user_id = pg_temp.id('kit')), 0, 'with no answer for the kid');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'rise', array[1, 0, 0]), '1', 'the kid alone');
select is(pg_temp.state('rise') || ', ' || pg_temp.spots('rise'), 'chloe henry | 1 kit, 10 taken, 1 waiting', 'waits');
select is(pg_temp.save('henry', array['henry'], 'yes', 'rise', array[0, 0, 0]), '1', 'lowering the others');
select is(pg_temp.state('rise'), 'chloe henry kit', 'moves in the first that fits');

select pg_temp.event('list', 2);
select pg_temp.crowd('list', 2);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'list', array[0, 0, 0]), '1', 'a household waits');
select is(pg_temp.answer('sol', 'yes', 'list'), '1', 'with someone behind it');
select is(pg_temp.save('henry', array['kit'], 'yes', 'list'), '1', 'it adds a kid to that one date');
select is(pg_temp.state('list'), ' | 1 chloe+henry+kit | 2 sol', 'who joins the answer');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'list', array[1, 1, 2]), '1', 'its others and childcare go up');
select is(pg_temp.state('list') || ', ' || pg_temp.sets('list'), ' | 1 chloe+henry+kit | 2 sol, 1/1/2', 'and it keeps its position');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 6 where id = %L', pg_temp.id('list'))), '1', 'the limit leaves 4 spots');
select is(pg_temp.state('list'), 'sol | 1 chloe+henry+kit', 'too few for 3 people and 2 others');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 8 where id = %L', pg_temp.id('list'))), '1', 'and then enough');
select is(pg_temp.state('list') || ', ' || pg_temp.sets('list'), 'chloe henry kit sol, 1/1/2', 'it moves in as a whole, childcare and all');

select pg_temp.event('joins_whole', 5);
select pg_temp.crowd('joins_whole', 4);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'joins_whole'), '1', 'a household of 2 answers with 1 spot free');
select is(pg_temp.state('joins_whole'), ' | 1 chloe+henry', 'and waits beside it');
select is(pg_temp.save('henry', array['kit'], 'yes', 'joins_whole'), '1', 'it adds a kid, who alone would fit');
select is(pg_temp.state('joins_whole') || ', ' || pg_temp.notices('joins_whole'), ' | 1 chloe+henry+kit, ', 'who waits with them, and nobody is told anything');
select is(pg_temp.answer('n1', 'no', 'joins_whole') || pg_temp.answer('n2', 'no', 'joins_whole'), '11', 'two more spots open');
select is(pg_temp.state('joins_whole'), 'chloe henry kit', 'and all three move in');

-- A household with two answers on the list and others coming.
select pg_temp.event('twice', 3);
select is(pg_temp.save('henry', array['henry', 'chloe'], 'yes', 'twice', array[1, 0, 0]), '1', 'a household fills the date with 1 other');
select is(pg_temp.save('henry', array['kit'], 'yes', 'twice'), '1', 'adds a kid');
select is(pg_temp.save('henry', array['kim'], 'yes', 'twice'), '1', 'and another');
select is(pg_temp.state('twice'), 'chloe henry | 1 kit | 2 kim', 'each an answer of their own');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 1 where id = %L', pg_temp.id('twice'))), '1', 'the limit goes down to 1');
select is(pg_temp.save('henry', array['henry', 'chloe'], 'no', 'twice'), '1', 'both with spots come off');
select is(pg_temp.state('twice') || ', ' || pg_temp.spots('twice'), ' | 1 kit | 2 kim, 0 taken, 2 waiting', 'the other left the count, and the first needs room for both');
select is(pg_temp.sets('twice'), '1/0/0', 'the others stay saved');
select is(pg_temp.save('henry', array['chloe'], 'yes', 'twice'), '1', 'someone added now');
select is(pg_temp.state('twice'), ' | 1 chloe+kit | 2 kim', 'joins the earlier one');
select is(pg_temp.save('henry', array['chloe'], 'no', 'twice'), '1', 'and leaves again');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 2 where id = %L', pg_temp.id('twice'))), '1', 'two spots');
select is(pg_temp.state('twice'), 'kit | 1 kim', 'let in the first with the other');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 3 where id = %L', pg_temp.id('twice'))), '1', 'and one more');
select is(pg_temp.state('twice'), 'kim kit', 'the second alone');

-- ── Each date of a repeating event ──────────────────────────────────────────
select pg_temp.event('weekly', 2, true);
select pg_temp.crowd('weekly', 2);
select is(pg_temp.answer('sol', 'yes', 'weekly'), '1', 'the first date is full');
select is(pg_temp.answer('sol', 'yes', 'weekly', '2031-11-09'), '1', 'the second is not');
select is(pg_temp.state('weekly') || ' / ' || pg_temp.state('weekly', '2031-11-09'), ' | 1 sol / sol', 'each has its own count and list');
insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('grp'), 'weekly, moved', '2031-11-03 10:00-05', pg_temp.id('weekly'), '2031-11-02 10:00-05');
select is(pg_temp.answer('n1', 'no', 'weekly'), '1', 'with the first date edited on its own');
select is(pg_temp.state('weekly'), 'sol', 'its list still moves under the series'' limit');
select is(pg_temp.answer('n1', 'yes', 'weekly'), '1', 'someone waits again');
select is(pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = false where series_id = %L', pg_temp.id('weekly'))), '1', 'that one date stops asking for RSVPs');
select is(pg_temp.answer('n2', 'no', 'weekly'), '1', 'a spot opens on it');
select is((select waiting_order from public.rsvps where event_id = pg_temp.id('weekly') and user_id = pg_temp.id('n1') and occurrence_date = '2031-11-02'), 1,
  'and nobody moves in');
select is(pg_temp.wrote('lee', format('update public.events set is_rsvp_enabled = true where series_id = %L', pg_temp.id('weekly'))), '1', 'until it asks again');
select is((select waiting_order from public.rsvps where event_id = pg_temp.id('weekly') and user_id = pg_temp.id('n1') and occurrence_date = '2031-11-02'), null,
  'and then they do');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 3 where series_id = %L', pg_temp.id('weekly'))), '23514', 'one date cannot have a limit of its own');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 0 where id = %L', pg_temp.id('weekly'))), '23514', 'and a limit is 1 or more');

-- ── Going to every date ─────────────────────────────────────────────────────
select pg_temp.event('every', 2, true);
select pg_temp.crowd('every', 2, '2031-11-02');
select is(pg_temp.every_date(array['sol'], 'every', '2031-11-02'), ' | 1 sol', 'on a full date an answer for every date waits');
select is(pg_temp.every_date(array['sol'], 'every', '2031-11-09'), 'sol', 'and on one with room it has a spot');
select is(pg_temp.read_as('sol', format('select from_series::text from public.my_waiting_positions(array[%L::uuid])', pg_temp.id('every'))), 'true',
  'its position says where it came from');
select is(pg_temp.answer('n1', 'no', 'every'), '1', 'a spot opens');
select is(pg_temp.state('every') || ', ' || pg_temp.notices('every'), 'sol, sol>sol', 'they move in and are told');
select is(pg_temp.answer('n1', 'yes', 'every'), '1', 'someone else waits');
delete from public.rsvps where event_id = pg_temp.id('every') and user_id = pg_temp.id('sol') and from_series;
select is(pg_temp.spots('every') || pg_temp.state('every', '2031-11-09'), '2 taken, 0 waiting', 'the answer for every date ends, and its spot goes to the next');
select is(pg_temp.every_date(array['sid'], 'every', '2031-11-02'), ' | 1 sid', 'another waits from every date');
delete from public.rsvps where event_id = pg_temp.id('every') and user_id = pg_temp.id('sid') and from_series;
select is(pg_temp.state('every'), '', 'and clearing it leaves the list');

select pg_temp.crowd('every', 2, '2031-11-16');
select is(pg_temp.answer('dana', 'yes', 'every', '2031-11-16'), '1', 'someone waits through their own answer');
select is(pg_temp.every_date(array['dana', 'ramon'], 'every', '2031-11-16', 'convert'), ' | 1 dana | 2 ramon',
  'going to every date keeps their position, and their spouse waits alone behind them');
select is(pg_temp.answer('n1', 'no', 'every', '2031-11-16'), '1', 'one spot');
select is(pg_temp.state('every', '2031-11-16'), 'dana | 1 ramon', 'lets in the first alone');

select pg_temp.crowd('every', 2, '2031-11-23');
select is(pg_temp.answer('dana', 'yes', 'every', '2031-11-23'), '1', 'someone waits on their own answer');
select is(pg_temp.every_date(array['ramon', 'sam'], 'every', '2031-11-23'), ' | 1 dana | 2 ramon | 3 sam',
  'when they were not chosen, each person added from every date still waits alone');
select pg_temp.crowd('every', 1, '2031-11-30');
select is(pg_temp.answer('dana', 'yes', 'every', '2031-11-30'), '1', 'someone has the last spot on their own answer');
select is(pg_temp.every_date(array['ramon', 'sam'], 'every', '2031-11-30'), 'dana | 1 ramon | 2 sam', 'and beside it each waits alone too');
select pg_temp.crowd('every', 2, '2031-12-07');
select is(pg_temp.every_date(array['dana', 'ramon'], 'every', '2031-12-07'), ' | 1 dana+ramon', 'with no answer of their own they wait together');
select is(pg_temp.every_date(array['sam'], 'every', '2031-12-07'), ' | 1 dana+ramon+sam', 'joined by someone added later');
select is(pg_temp.answer('ramon', 'yes', 'every', '2031-12-07'), '1', 'answering that date alone');
select is(pg_temp.state('every', '2031-12-07'), ' | 1 dana+ramon+sam', 'keeps the position');
select is((select from_series from public.rsvps where event_id = pg_temp.id('every') and user_id = pg_temp.id('ramon') and occurrence_date = '2031-12-07'),
  false, 'as an answer of their own');

-- Keeping spots when a limit is set: only for an insert made by a trigger.
create table pg_temp.dates_written (person uuid, day date);
create function pg_temp.write_date() returns trigger language plpgsql as $$
begin
  perform set_config('app.event_series_write', 'keep', true);
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (pg_temp.id('org_a'), pg_temp.id('every'), new.person, 'yes', new.day);
  perform set_config('app.event_series_write', '', true);
  return null;
end $$;
create trigger write_date after insert on pg_temp.dates_written for each row execute function pg_temp.write_date();
select pg_temp.crowd('every', 2, '2031-12-14');
insert into pg_temp.dates_written values (pg_temp.id('sol'), '2031-12-14');
select is(pg_temp.state('every', '2031-12-14') || ', ' || pg_temp.spots('every', '2031-12-14'), 'sol, 3 taken, 0 waiting', 'written so by a trigger, an answer keeps its spot past the limit');
select is(pg_temp.every_date(array['sid'], 'every', '2031-12-14', 'keep'), 'sol | 1 sid', 'outside one it is weighed as usual');

-- ── A direct write ──────────────────────────────────────────────────────────
select is(pg_temp.wrote('pat', format(
    'insert into public.rsvps (event_id, user_id, status, occurrence_date, waiting_order, from_series) values (%L, %L, ''yes'', ''2031-12-14'', null, true)',
    pg_temp.id('every'), pg_temp.id('pat'))), '1', 'a member writes their own row, asking for a spot and the every-date mark');
select is(pg_temp.state('every', '2031-12-14'), 'sol | 1 sid | 2 pat', 'and is weighed like anyone');
select is((select from_series from public.rsvps where event_id = pg_temp.id('every') and user_id = pg_temp.id('pat') and occurrence_date = '2031-12-14'), false, 'without the mark');
select is(pg_temp.wrote('pat', format(
    'update public.rsvps set waiting_order = null, from_series = true where event_id = %L and user_id = %L', pg_temp.id('every'), pg_temp.id('pat'))), '1', 'taking a spot');
select is(pg_temp.state('every', '2031-12-14'), 'sol | 1 sid | 2 pat', 'changes nothing');
select is(pg_temp.wrote('pat', format(
    'update public.rsvps set waiting_order = 1 where event_id = %L and user_id = %L', pg_temp.id('every'), pg_temp.id('pat'))), '1', 'nor does moving up the list');
select is(pg_temp.state('every', '2031-12-14'), 'sol | 1 sid | 2 pat', 'at all');
select pg_temp.answer('pat', 'yes', 'every', '2031-12-21');
select is(pg_temp.wrote('pat', format(
    'update public.rsvps set occurrence_date = ''2031-11-23'' where event_id = %L and user_id = %L and occurrence_date = ''2031-12-21''', pg_temp.id('every'), pg_temp.id('pat'))), '1',
  'moving an answer with a spot to a full date');
select is(pg_temp.state('every', '2031-11-23'), ' | 1 dana | 2 ramon | 3 sam | 4 pat', 'puts it on that date''s list');
select is(pg_temp.wrote('pat', format('select public.event_fill_spots(%L, ''2031-12-14'')', pg_temp.id('every'))), '42501', 'no member can move people in');
select is(pg_temp.wrote('pat', 'select * from public.event_spot_notices'), '42501', 'or read who was told');

-- ── Who reads the list ──────────────────────────────────────────────────────
select pg_temp.event('hidden', 1);
update public.events set show_attendee_list = false where id = pg_temp.id('hidden');
select is(pg_temp.answer('n1', 'yes', 'hidden'), '1', 'the list of names is off and the date full');
select is(pg_temp.answer('sol', 'yes', 'hidden'), '1', 'one waits');
select is(pg_temp.save('henry', array['kit'], 'yes', 'hidden'), '1', 'and a member''s kid behind them');
select is(pg_temp.positions('sol', 'hidden'), 'sol 1', 'a member reads their own position');
select is(pg_temp.positions('henry', 'hidden'), 'kit 2', 'and their kid''s');
select is(pg_temp.positions('sid', 'hidden'), '', 'someone not on it reads none');
select is(pg_temp.read_as('sid', format('select count(*)::text from public.rsvps where event_id = %L', pg_temp.id('hidden'))), '0', 'and no other answer');
select is(pg_temp.read_as('sol', format('select count(*)::text from public.rsvps where event_id = %L', pg_temp.id('hidden'))), '1', 'someone on it reads only their own');
select is(pg_temp.spots('hidden', '2031-11-02', 'sid'), '1 taken, 2 waiting', 'everyone reads its size');
select is(pg_temp.read_as('lee', format(
    'select string_agg(p.first_name, '' '' order by r.waiting_order) from public.rsvps r join public.event_group_people(r.event_id) p on p.id = r.user_id where r.event_id = %L and r.waiting_order is not null',
    pg_temp.id('hidden'))), 'sol kit', 'a host reads all of it, in order');
select is(pg_temp.positions('otto', 'hidden') || coalesce(pg_temp.spots('hidden', '2031-11-02', 'otto'), ''), '', 'someone outside the group reads neither');
select is(pg_temp.positions('owner_b', 'hidden') || coalesce(pg_temp.spots('hidden', '2031-11-02', 'owner_b'), ''), '', 'and nor does another church');

-- ── Others coming that don't fit ────────────────────────────────────────────
select pg_temp.event('others', 10);
select pg_temp.crowd('others', 8);
select is(pg_temp.save('henry', array['henry'], 'yes', 'others', array[2, 0, 0]), '1', 'one person who fits brings 2 others who don''t');
select is(pg_temp.state('others') || ', ' || pg_temp.sets('others') || ', ' || pg_temp.spots('others'),
  ' | 1 henry, 2/0/0, 8 taken, 1 waiting', 'so the whole answer waits');

-- ── Joining an answer the list skips ────────────────────────────────────────
select pg_temp.event('joins_left', 3);
select pg_temp.event('joins_pending', 3);
select pg_temp.crowd(e, 3), pg_temp.answer('henry', 'yes', e) from unnest(array['joins_left', 'joins_pending']) e;
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp_2'), pg_temp.id('henry'));
delete from public.group_members where profile_id = pg_temp.id('henry') and group_id = pg_temp.id('grp');
select pg_temp.answer('n' || n, null, 'joins_left') from generate_series(1, 3) n;
select is(pg_temp.state('joins_left') || ', ' || pg_temp.spots('joins_left'), ' | 1 henry, 0 taken, 1 waiting', 'someone who left the group for another waits beside free spots');
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'joins_left', array[3, 0, 0]), '1', 'their household answers with too many others');
select is(pg_temp.state('joins_left'), ' | 1 chloe+henry', 'and joins them');
select is(pg_temp.answer('chloe', null, 'joins_left'), '1', 'answers again');
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'joins_left', array[1, 0, 0]), '1', 'with others who fit');
select is(pg_temp.state('joins_left') || ', ' || pg_temp.spots('joins_left'), 'chloe | 1 henry, 2 taken, 1 waiting', 'and has a spot at once');
select is(pg_temp.notices('joins_left'), '', 'with no notice for someone who just answered');
insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('henry'));
select is(pg_temp.state('joins_left'), 'chloe henry', 'the one who left moves in once back');

update public.profiles set role = 'pending' where id = pg_temp.id('henry');
select pg_temp.answer('n' || n, null, 'joins_pending') from generate_series(1, 3) n;
select is(pg_temp.save('chloe', array['chloe'], 'yes', 'joins_pending'), '1', 'beside someone Pending');
select is(pg_temp.state('joins_pending') || ', ' || pg_temp.notices('joins_pending'), 'chloe | 1 henry, ', 'their household has a spot at once too');
update public.profiles set role = 'member' where id = pg_temp.id('henry');

-- ── Days an event no longer falls on ────────────────────────────────────────
select pg_temp.event('shifted', 1, true);
select is(pg_temp.answer('n1', 'yes', 'shifted'), '1', 'a weekly date is full');
select is(pg_temp.answer('sol', 'yes', 'shifted'), '1', 'and one waits');
select is(pg_temp.wrote('lee', format('update public.events set start_time = ''2031-11-04 10:00-05'' where id = %L', pg_temp.id('shifted'))), '1', 'every date moves to Tuesday');
select is(pg_temp.wrote('lee', format('update public.events set spot_limit = 5 where id = %L', pg_temp.id('shifted'))), '1', 'and the limit goes up');
select is(pg_temp.state('shifted') || ', ' || pg_temp.notices('shifted'), ' | 1 sol, ', 'nobody moves in on the old day, or is told');
select is(pg_temp.answer('n2', 'yes', 'shifted'), 'RC003', 'the old day takes no new Going');
select is(pg_temp.answer('n2', 'maybe', 'shifted'), 'RC003', 'or Maybe');
select is(pg_temp.state('shifted'), ' | 1 sol', 'and nothing is saved');
select is(pg_temp.answer('sol', 'yes', 'shifted', '2031-11-11'), '1', 'a new day');
select is(pg_temp.spots('shifted', '2031-11-11'), '1 taken, 0 waiting', 'takes answers');
select is(pg_temp.wrote('lee', format('update public.events set start_time = ''2031-11-02 10:00-05'' where id = %L', pg_temp.id('shifted'))), '1', 'moved back');
select is(pg_temp.state('shifted'), 'sol', 'the list moves again');

create function pg_temp.falls_on(_start timestamptz, _frequency text, _every int, _end text, _count int, _until timestamptz, _days date[])
  returns text language plpgsql as $$
declare out text;
begin
  update public.events set start_time = _start, recurrence_frequency = _frequency, recurrence_interval = _every,
    recurrence_end_mode = _end, recurrence_count = _count, recurrence_until = _until
  where id = pg_temp.id('rule');
  select string_agg(to_char(d, 'YYYY-MM-DD'), ' ' order by d) into out from unnest(_days) d where public.event_falls_on(pg_temp.id('rule'), d);
  return coalesce(out, '');
end $$;
select pg_temp.event('rule', null, true);
select is(pg_temp.falls_on('2031-11-02 23:30-05', null, 1, null, null, null, array['2031-11-02', '2031-11-03']::date[]), '2031-11-02',
  'a one-time event is on its own day in the church''s zone');
select is(pg_temp.falls_on('2031-11-02 10:00-05', 'daily', 3, 'never', null, null, array['2031-10-30', '2031-11-02', '2031-11-04', '2031-11-05']::date[]),
  '2031-11-02 2031-11-05', 'every third day, from the start only');
select is(pg_temp.falls_on('2031-10-26 10:00-04', 'weekly', 2, 'count', 3, null, array['2031-10-19', '2031-10-26', '2031-11-02', '2031-11-09', '2031-11-10', '2031-11-23', '2031-12-07']::date[]),
  '2031-10-26 2031-11-09 2031-11-23', 'every other week, three times, over a clock change');
select is(pg_temp.falls_on('2031-01-31 10:00-05', 'monthly', 1, 'until', null, '2031-04-30 10:00-04', array['2031-02-28', '2031-03-03', '2031-03-31', '2031-04-30', '2031-05-31']::date[]),
  '2031-02-28 2031-03-31 2031-04-30', 'a short month takes its last day, and the last date is the one at the end time');
select is(pg_temp.falls_on('2028-02-29 10:00-05', 'yearly', 1, 'never', null, null, array['2029-02-28', '2029-03-01', '2030-01-29', '2032-02-29']::date[]),
  '2029-02-28 2032-02-29', 'as does a year without the day');
select is(pg_temp.falls_on('2031-11-02 10:00-05', 'weekly', 0, 'never', null, null, array['2031-11-02', '2031-11-09']::date[]), '',
  'a rule that never steps has no dates');

-- ── What else opens spots, or doesn't ───────────────────────────────────────
create function pg_temp.edited(_series text, _columns text, _values text) returns void language plpgsql as $$
begin
  execute format('insert into public.events (org_id, group_id, title, start_time, series_id, series_occurrence_date, %s)
    values (%L, %L, ''edited'', ''2031-11-02 10:00-05'', %L, ''2031-11-02 10:00-05'', %s)',
    _columns, pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id(_series), _values);
end $$;
select pg_temp.event('off_date', 1, true);
select pg_temp.answer('n1', 'yes', 'off_date'), pg_temp.answer('sol', 'yes', 'off_date');
select pg_temp.edited('off_date', 'is_cancelled', 'true');
select is(pg_temp.answer('n1', 'no', 'off_date'), '1', 'a spot opens on a cancelled date');
select is(pg_temp.state('off_date') || ', ' || pg_temp.notices('off_date'), ' | 1 sol, ', 'and nobody moves in or is told');

select pg_temp.event('date_on', 1, true);
select pg_temp.answer('n1', 'yes', 'date_on'), pg_temp.answer('sol', 'yes', 'date_on');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('date_on');
select is(pg_temp.answer('n1', 'no', 'date_on'), '1', 'a spot opens while the series asks for no RSVPs');
select is(pg_temp.state('date_on'), ' | 1 sol', 'and nobody moves in');
select pg_temp.edited('date_on', 'is_rsvp_enabled', 'true');
select is(pg_temp.state('date_on'), 'sol', 'until that date is edited to ask for them');

select pg_temp.event('date_off', 1, true);
select pg_temp.answer('n1', 'yes', 'date_off'), pg_temp.answer('sol', 'yes', 'date_off');
select pg_temp.edited('date_off', 'is_rsvp_enabled', 'false');
select is(pg_temp.answer('n1', 'no', 'date_off'), '1', 'a spot opens on a date edited to ask for no RSVPs');
select is(pg_temp.state('date_off'), ' | 1 sol', 'and nobody moves in');
delete from public.events where series_id = pg_temp.id('date_off');
select is(pg_temp.state('date_off'), 'sol', 'until the date follows its series again');

select pg_temp.event('counts_gone', 2);
select pg_temp.save('henry', array['henry'], 'yes', 'counts_gone', array[1, 0, 0]), pg_temp.answer('sol', 'yes', 'counts_gone');
select is(pg_temp.state('counts_gone'), 'henry | 1 sol', 'one person and 1 other fill a date');
delete from public.event_answer_counts where event_id = pg_temp.id('counts_gone');
select is(pg_temp.state('counts_gone'), 'henry sol', 'and their counts going lets the next in');

select pg_temp.event('no_others', 2);
select pg_temp.event('no_counts', 2);
select pg_temp.save('henry', array['henry'], 'yes', e, array[1, 0, 0]), pg_temp.answer('sol', 'yes', e) from unnest(array['no_others', 'no_counts']) e;
select is(pg_temp.wrote('lee', format('update public.events set allow_others = false where id = %L', pg_temp.id('no_others'))), '1', 'a host stops asking for others');
select is(pg_temp.state('no_others') || ', ' || pg_temp.spots('no_others'), 'henry sol, 2 taken, 0 waiting', 'who no longer take spots');
select is(pg_temp.wrote('lee', format('update public.events set ask_head_counts = false where id = %L', pg_temp.id('no_counts'))), '1', 'or stops asking for head counts');
select is(pg_temp.state('no_counts') || ', ' || pg_temp.spots('no_counts'), 'henry sol, 2 taken, 0 waiting', 'which does the same');

-- ── One answer at a time ────────────────────────────────────────────────────
-- Two sessions can't meet inside one transaction, so this proves every write
-- holds its date until the transaction ends. Each uses a date nothing locked yet.
create function pg_temp.holds(_event text, _date date) returns boolean language sql as $$
  select exists (
    select 1 from pg_locks l
    where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.mode = 'ExclusiveLock' and l.objsubid = 2
      and l.classid = (hashtext('public.event_answer_counts:' || pg_temp.id(_event) || ':' || _date)::bigint & 4294967295)::oid and l.objid = 0);
$$;
select pg_temp.event('locks', 5, true);
alter table public.rsvps disable trigger user;
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select pg_temp.id('org_a'), pg_temp.id('locks'), pg_temp.id('sol'), 'yes', d from unnest(array['2031-11-23', '2031-11-30']::date[]) d;
alter table public.rsvps enable trigger user;
select is((select count(*)::int from generate_series(date '2031-11-02', '2031-11-30', '7 days') d where pg_temp.holds('locks', d::date)), 0, 'no date is held yet');
select is(pg_temp.answer('sol', 'yes', 'locks', '2031-11-02'), '1', 'one person''s save');
select ok(pg_temp.holds('locks', '2031-11-02'), 'holds its date');
select is(pg_temp.save('sol', array['sol'], 'yes', 'locks', null, '2031-11-09'), '1', 'a household''s save');
select ok(pg_temp.holds('locks', '2031-11-09'), 'holds its date');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date) values (pg_temp.id('org_a'), pg_temp.id('locks'), pg_temp.id('sol'), 'yes', '2031-11-16');
select ok(pg_temp.holds('locks', '2031-11-16'), 'so does a direct write');
-- Before its row goes: the triggers that run after it hold the date too, but too late.
create function pg_temp.probe_delete() returns trigger language plpgsql as $$
begin
  perform set_config('sp.held_first', pg_temp.holds('locks', old.occurrence_date)::text, true);
  return old;
end $$;
create trigger zz_probe before delete on public.rsvps for each row execute function pg_temp.probe_delete();
delete from public.rsvps where event_id = pg_temp.id('locks') and occurrence_date = '2031-11-23';
drop trigger zz_probe on public.rsvps;
select is(current_setting('sp.held_first'), 'true', 'a delete, before its row goes');
insert into public.event_answer_counts (org_id, event_id, occurrence_date, profile_id, others_adults) values (pg_temp.id('org_a'), pg_temp.id('locks'), '2031-11-30', pg_temp.id('sol'), 1);
select ok(pg_temp.holds('locks', '2031-11-30'), 'and a write of others coming');
select matches((select prosrc from pg_proc where oid = 'public.event_date_lock(uuid, date)'::regprocedure),
  'from public\.events e where e\.id = _event_id for share', 'and with the date goes the event''s row, which a changed limit also needs');

-- ── A member without an account gets one ────────────────────────────────────
select pg_temp.event('linked', 1);
select is(pg_temp.answer('n1', 'yes', 'linked'), '1', 'full');
select is(pg_temp.save('dana', array['sam'], 'yes', 'linked'), '1', 'Sam waits');
select is(pg_temp.answer('sid', 'yes', 'linked'), '1', 'with someone behind');
select pg_temp.event('linked_late', 1);
select is(pg_temp.save('dana', array['sam'], 'yes', 'linked_late'), '1', 'and has a spot at an event');
update public.events set reply_by = now() - interval '1 hour' where id = pg_temp.id('linked_late');
insert into public.member_account_requests (org_id, kind, member_id, account_id, group_id, token_hash, expires_at, armed_at)
  values (pg_temp.id('org_a'), 'link', pg_temp.id('sam'), pg_temp.id('n9'), pg_temp.id('grp'),
          encode(extensions.digest('spots-link', 'sha256'), 'hex'), now() + interval '1 day', now());
select is(pg_temp.wrote('n9', format('select * from public.member_without_account_link_confirm(%L)', encode(extensions.digest('spots-link', 'sha256'), 'hex'))), '1',
  'their account takes over their answers');
select is(pg_temp.positions('n9', 'linked') || ', ' || pg_temp.positions('sid', 'linked'), 'n9 1, sid 2', 'with the same position');
select is(pg_temp.spots('linked_late'), '1 taken, 0 waiting', 'and the same spot, though replies are closed there');

-- ── The notices the job claims ──────────────────────────────────────────────
create function pg_temp.claim(_org text default 'org_a') returns text language plpgsql as $$
declare out text;
begin
  set local role service_role;
  select string_agg(concat_ws(' ', c.title, c.moved_first_name, '>', c.first_name, c.about_recipient, c.email), '; ' order by c.title, c.moved_first_name, c.first_name)
    into out from public.event_spot_notices_claim(pg_temp.id(_org)) c;
  reset role;
  return coalesce(out, '');
end $$;
delete from public.event_spot_notices;
select pg_temp.event('claim', 1);
select is(pg_temp.answer('n1', 'yes', 'claim'), '1', 'full');
select is(pg_temp.answer('dana', 'yes', 'claim'), '1', 'one waits');
select is(pg_temp.answer('n1', 'no', 'claim'), '1', 'and moves in');
select is(pg_temp.claim('org_b'), '', 'another church''s run claims nothing');
select is(pg_temp.claim(), 'claim dana > dana t dana@spots.example.test', 'the job claims the notice');
select is(pg_temp.claim(), '', 'once');
update public.event_spot_notices set claimed_at = now() - interval '11 minutes';
select isnt(pg_temp.claim(), '', 'and again when the firing that had it is gone');
update public.event_spot_notices set claimed_at = null, emailed_at = now(), created_at = now() - interval '19 hours';
select isnt(pg_temp.claim(), '', 'and again when the push failed after the email was queued');
update public.event_spot_notices set claimed_at = null, created_at = now() - interval '21 hours';
select is(pg_temp.claim(), '', 'but not once a second email could go out');
update public.event_spot_notices set attempted_at = now(), claimed_at = now() - interval '11 minutes', emailed_at = null;
select is(pg_temp.claim(), '', 'but never once it was attempted');
update public.event_spot_notices set attempted_at = now() - interval '36 days';
select pg_temp.claim();
select is((select count(*)::int from public.event_spot_notices), 0, 'an old one is deleted');
select is(pg_temp.answer('sol', 'yes', 'claim'), '1', 'another waits');
select is(pg_temp.answer('dana', 'no', 'claim'), '1', 'and moves in');
select is(pg_temp.answer('sol', 'no', 'claim'), '1', 'but gives the spot up before the job runs');
select is(pg_temp.claim(), '', 'and is told nothing');
select is((select count(*)::int from public.event_spot_notices), 0, 'then or later');

-- What changes between the move-in and the job.
create function pg_temp.stale(_event text, _change text) returns text language plpgsql as $$
declare said text;
begin
  perform pg_temp.event(_event, 1, true);
  perform pg_temp.edited(_event, 'is_rsvp_enabled', 'true');
  perform pg_temp.answer('n1', 'yes', _event), pg_temp.answer('dana', 'yes', _event), pg_temp.answer('n1', 'no', _event);
  said := pg_temp.notices(_event);
  execute replace(_change, '$event', quote_literal(pg_temp.id(_event)));
  said := said || ' / ' || pg_temp.claim();
  -- Its own statement, to see what the claim deleted.
  said := said || ' / ' || (select count(*) from public.event_spot_notices where event_id = pg_temp.id(_event));
  update public.profiles set role = 'member' where id = pg_temp.id('dana');
  insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('dana'))
    on conflict do nothing;
  return said;
end $$;
delete from public.event_spot_notices;
select is(pg_temp.stale('stale_none', 'select 1'), 'dana>dana / edited dana > dana t dana@spots.example.test / 1', 'someone who moved in is told');
delete from public.event_spot_notices;
select is(pg_temp.stale('stale_left', format('delete from public.group_members where profile_id = %L and group_id = %L', pg_temp.id('dana'), pg_temp.id('grp'))), 'dana>dana /  / 0', 'unless they left the group, though still in another');
select is(pg_temp.stale('stale_pending', format('update public.profiles set role = ''pending'' where id = %L', pg_temp.id('dana'))), 'dana>dana /  / 0', 'are Pending');
select is(pg_temp.stale('stale_cancelled', 'update public.events set is_cancelled = true where series_id = $event'), 'dana>dana /  / 0', 'the date was cancelled');
select is(pg_temp.stale('stale_started', 'update public.events set start_time = now() - interval ''1 second'' where series_id = $event'), 'dana>dana /  / 0', 'it started');
select is(pg_temp.stale('stale_shifted', 'with gone as (delete from public.events where series_id = $event) update public.events set start_time = ''2031-11-04 10:00-05'' where id = $event'),
  'dana>dana /  / 0', 'or every date moved to another day');

-- ── Reminders ───────────────────────────────────────────────────────────────
select pg_temp.event('remind', 1);
select is(pg_temp.answer('sol', 'yes', 'remind'), '1', 'one has the spot');
select is(pg_temp.answer('pat', 'yes', 'remind'), '1', 'one waits');
select is((select string_agg(first_name, ' ') from public.event_reminder_claim(pg_temp.id('org_a'), pg_temp.id('remind'), '2031-11-02', null)), 'sol',
  'the reminder leaves the waiting list out');

-- ── Another church ──────────────────────────────────────────────────────────
select is(pg_temp.answer('owner_b', 'yes', 'full'), '42501', 'another church cannot answer');
select is(pg_temp.wrote('owner_b', format('select public.event_answers_lock(%L, ''2031-11-02'', ''{}'')', pg_temp.id('full'))), '42501', 'or hold a date');
select is(pg_temp.wrote('otto', format('select public.event_answers_lock(%L, ''2031-11-02'', ''{}'')', pg_temp.id('full'))), '42501', 'nor can another group');
select is(pg_temp.wrote('lee', format('select public.event_spot_notices_claim(%L)', pg_temp.id('org_a'))), '42501', 'and no member claims notices');

select * from finish();
rollback;
