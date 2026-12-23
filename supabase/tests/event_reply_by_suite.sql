-- The reply-by time of an event: what a member can still change after it, by
-- every path, and what a host still can, run as a leader, a member with Manage
-- calendar, the person who made the event and a co-host.
--
-- The people are those of event_spots_suite.sql.
--
-- Run locally on the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/event_reply_by_suite.sql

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

create function pg_temp.close(_event text) returns void language sql as $$
  update public.events set reply_by = now() - interval '1 hour' where id = pg_temp.id(_event);
$$;

-- "henry yes, kit no": every stored answer.
create function pg_temp.answers(_event text) returns text language sql stable as $$
  select coalesce(string_agg(p.first_name || ' ' || r.status, ', ' order by p.first_name), '')
  from public.rsvps r join public.profiles p on p.id = r.user_id
  where r.event_id = pg_temp.id(_event) and p.first_name !~ '^n\d';
$$;

create function pg_temp.insert_answer(_who text, _status text, _event text) returns text language sql as $$
  select pg_temp.wrote(_who, format(
    'insert into public.rsvps (event_id, user_id, status, occurrence_date) values (%L, %L, %L, ''2031-11-02'')',
    pg_temp.id(_event), pg_temp.id(_who), _status));
$$;
create function pg_temp.update_answer(_who text, _status text, _event text) returns text language sql as $$
  select pg_temp.wrote(_who, format('update public.rsvps set status = %L where event_id = %L and user_id = %L',
    _status, pg_temp.id(_event), pg_temp.id(_who)));
$$;

-- ── The column ──────────────────────────────────────────────────────────────
select pg_temp.event('column', null);
select is(pg_temp.wrote('lee', format('update public.events set reply_by = start_time where id = %L', pg_temp.id('column'))), '23514', 'the time must be before the event starts');
select is(pg_temp.wrote('cohost', format('update public.events set reply_by = start_time - interval ''1 hour'' where id = %L', pg_temp.id('column'))), '1', 'a co-host can set it');
select is(pg_temp.wrote('lee', format('update public.events set start_time = start_time - interval ''2 hours'' where id = %L', pg_temp.id('column'))), '23514',
  'an app that does not know it cannot move the start before it');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_frequency = ''weekly'', recurrence_end_mode = ''never'' where id = %L', pg_temp.id('column'))), '23514',
  'or make the event repeat');
select is(pg_temp.wrote('lee', format('update public.events set recurrence_frequency = ''weekly'', recurrence_end_mode = ''never'', reply_by = null where id = %L', pg_temp.id('column'))), '1',
  'which clears it first');

-- ── No new Going or Maybe ───────────────────────────────────────────────────
select pg_temp.event('late', null);
select is(pg_temp.answer('sol', 'maybe', 'late'), '1', 'Maybe before the time');
select is(pg_temp.answer('sid', 'yes', 'late'), '1', 'Going');
select is(pg_temp.answer('n1', 'no', 'late'), '1', 'and Can''t go');
select pg_temp.close('late');
select is(pg_temp.answer('n2', 'yes', 'late'), 'RC001', 'a new Going is refused');
select is(pg_temp.answer('n2', 'maybe', 'late'), 'RC001', 'and a new Maybe');
select is(pg_temp.insert_answer('n2', 'yes', 'late'), 'RC001', 'and one written directly');
select is(pg_temp.save('n2', array['n2'], 'yes', 'late'), 'RC001', 'and through the household save');
select is(pg_temp.answer('n1', 'maybe', 'late'), 'RC001', 'Can''t go cannot become Maybe');
select is(pg_temp.answer('sol', 'yes', 'late'), 'RC001', 'Maybe cannot become Going');
select is(pg_temp.update_answer('sol', 'yes', 'late'), 'RC001', 'nor directly');
select is(pg_temp.answers('late'), 'sid yes, sol maybe', 'and nothing changed');
select is(pg_temp.answer('n2', 'no', 'late'), '1', 'a new Can''t go saves');
select is(pg_temp.answer('sid', 'yes', 'late'), '1', 'the same Going again saves');
select is(pg_temp.answer('sol', 'maybe', 'late'), '1', 'and the same Maybe');
select is(pg_temp.save('sid', array['sid'], 'yes', 'late'), '1', 'and through the household save');
select is(pg_temp.update_answer('sid', 'yes', 'late'), '1', 'and directly');
select is(pg_temp.answer('sid', 'maybe', 'late'), '1', 'Going to Maybe is not refused');
select is(pg_temp.answer('sol', 'no', 'late'), '1', 'Can''t go saves');
select is(pg_temp.answer('sid', null, 'late'), '1', 'and clearing');
select is(pg_temp.answers('late'), 'sol no', 'as asked');
select is(pg_temp.wrote('n2', format(
    'update public.rsvps set occurrence_date = ''2031-11-03'' where event_id = %L and user_id = %L', pg_temp.id('late'), pg_temp.id('n2'))), '1', 'a Can''t go moved to another day');
select is(pg_temp.wrote('n2', format(
    'update public.rsvps set occurrence_date = ''2031-11-02'', status = ''yes'' where event_id = %L and user_id = %L', pg_temp.id('late'), pg_temp.id('n2'))), 'RC001', 'cannot come back as Going');

-- ── A household ─────────────────────────────────────────────────────────────
select pg_temp.event('home', 6);
select pg_temp.crowd('home', 2);
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'home', array[1, 0, 0]), '1', 'a household of 3 with 1 other');
select is(pg_temp.answer('pat', 'yes', 'home'), '1', 'one waits');
select is(pg_temp.save('dana', array['dana', 'sam'], 'yes', 'home'), '1', 'and two behind them');
select pg_temp.close('home');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit', 'kim'], 'yes', 'home', array[1, 0, 0]), 'RC001', 'nobody can be added');
select is(pg_temp.answers('home'), 'chloe yes, dana yes, henry yes, kit yes, pat yes, sam yes', 'and the whole save is refused');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'home', array[2, 0, 0]), 'RC002', 'others cannot go up');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'home', array[1, 0, 1]), 'RC002', 'nor childcare');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'home', array[0, 1, 0]), 'RC002', 'nor kids in place of adults');
select throws_ok(format('update public.event_answer_counts set others_adults = 2 where event_id = %L', pg_temp.id('home')), 'RC002', null, 'nor by a direct write');
select is(pg_temp.sets('home'), '1/0/0', 'nothing changed');
select is(pg_temp.save('henry', array['henry', 'chloe', 'kit'], 'yes', 'home', array[1, 0, 0]), '1', 'the same answer again saves');
select is(pg_temp.save('henry', array['henry'], 'yes', 'home', array[0, 0, 0]), '1', 'others go down');
select is(pg_temp.state('home'), 'chloe henry kit pat | 1 dana+sam', 'and the freed spot goes to the next that fits');
select is(pg_temp.notices('home'), 'pat>pat', 'who is told');
select is(pg_temp.save('dana', array['sam'], 'no', 'home'), '1', 'someone on the list takes their kid off it');
select is(pg_temp.save('henry', array['kit'], 'no', 'home'), '1', 'a kid''s Can''t go saves');
select is(pg_temp.state('home'), 'chloe dana henry pat', 'and moves the next in');
select is(pg_temp.save('henry', array['chloe'], null, 'home'), '1', 'clearing someone else''s answer saves');
select is(pg_temp.save('henry', array['kit'], 'yes', 'home'), 'RC001', 'but a new Going for anyone is refused');
select is(pg_temp.save('henry', array['kit'], 'maybe', 'home'), 'RC001', 'and a new Maybe');

-- ── What is said with an answer ─────────────────────────────────────────────
select pg_temp.event('words', null);
update public.events set ask_food_needs = true where id = pg_temp.id('words');
with asked as (
  insert into public.event_questions (org_id, event_id, kind, prompt, position, is_required)
    values (pg_temp.id('org_a'), pg_temp.id('words'), 'choice', 'Meal', 1, true) returning id
)
insert into public.event_question_choices (org_id, question_id, label, position)
  select pg_temp.id('org_a'), id, label, n from asked, (values ('soup', 1), ('stew', 2)) c (label, n);
select set_config('sp.' || label, id::text, true), set_config('sp.meal', question_id::text, true)
  from public.event_question_choices where org_id = pg_temp.id('org_a') and label in ('soup', 'stew');

create function pg_temp.say(_who text, _for text[], _status text, _food text, _choice text) returns text language sql as $$
  select pg_temp.wrote(_who, format('select public.rsvp_answer_set(%L, ''2031-11-02'', %L, %L, %L, ''[]'', %L)',
    pg_temp.id('words'), (select array_agg(pg_temp.id(w)) from unnest(_for) w), _status, 'note ' || _food,
    (select json_agg(json_build_object('profile_id', pg_temp.id(w), 'food_needs', _food,
       'choices', json_build_array(json_build_object('question_id', pg_temp.id('meal'), 'choice_id', pg_temp.id(_choice))))) from unnest(_for) w)));
$$;
create function pg_temp.said() returns text language sql stable as $$
  select string_agg(concat_ws(' ', p.first_name, f.food_needs, c.label), ', ' order by p.first_name)
    || ' / ' || (select string_agg(n.note, ', ') from public.event_answer_notes n where n.event_id = pg_temp.id('words'))
  from public.rsvps r
  join public.profiles p on p.id = r.user_id
  left join public.event_answer_food_needs f on f.event_id = r.event_id and f.profile_id = r.user_id
  left join public.event_choice_answers a on a.event_id = r.event_id and a.profile_id = r.user_id
  left join public.event_question_choices c on c.id = a.choice_id
  where r.event_id = pg_temp.id('words');
$$;
select is(pg_temp.say('henry', array['henry', 'chloe'], 'yes', 'nuts', 'soup'), '1', 'one saves for two');
select is(pg_temp.said(), 'chloe nuts soup, henry nuts soup / note nuts', 'with food needs and a choice for each');
select pg_temp.close('words');
select is(pg_temp.say('henry', array['henry', 'chloe'], 'yes', 'milk', 'stew'), '1', 'after the time they save new ones for both');
select is(pg_temp.said(), 'chloe nuts soup, henry milk stew / note milk', 'and only their own change');
delete from public.event_choice_answers where profile_id = pg_temp.id('chloe');
select is(pg_temp.say('henry', array['henry', 'chloe'], 'yes', 'eggs', 'soup'), '1', 'what the other person has not chosen does not stop it');
delete from public.rsvps where event_id = pg_temp.id('words');
delete from public.event_answer_notes where event_id = pg_temp.id('words');
update public.events set reply_by = null where id = pg_temp.id('words');
select is(pg_temp.say('sol', array['sol'], 'maybe', 'nuts', 'soup'), '1', 'someone on Maybe');
select pg_temp.close('words');
select is(pg_temp.say('sol', array['sol'], 'maybe', 'milk', 'stew'), '1', 'can still change what they said');
select is(pg_temp.said(), 'sol milk stew / note milk', 'as given');

-- ── A host ──────────────────────────────────────────────────────────────────
-- Each host in turn is Henry's household's third adult, so the cases are the same.
create function pg_temp.host_cases(_host text) returns setof text language plpgsql as $$
declare
  _event text := 'host_' || _host;
begin
  update public.profiles set family_id = pg_temp.id('house'), relationship = 'other' where id = pg_temp.id(_host);
  perform pg_temp.event(_event, 8);
  perform pg_temp.answer(_host, 'maybe', _event);
  perform pg_temp.answer('sol', 'maybe', _event);
  perform pg_temp.close(_event);
  return next is(pg_temp.save(_host, array['kit'], 'yes', _event), 'RC001', _host || ', not chosen, cannot answer Going for their kid');
  return next is(pg_temp.save(_host, array['kit'], 'maybe', _event), 'RC001', _host || ' or Maybe');
  return next is(pg_temp.answers(_event), _host || ' maybe, sol maybe', 'and neither answer changes');
  return next is(pg_temp.save(_host, array[_host, 'kit'], 'yes', _event, array[1, 0, 0]), '1', _host || ' answers Going with their kid chosen');
  return next is(pg_temp.answers(_event), _host || ' yes, sol maybe', 'which covers only the host');
  return next is(pg_temp.sets(_event), '1/0/0', 'and the others of their household');
  return next is(pg_temp.save(_host, array[_host], 'yes', _event, array[2, 1, 1]), '1', _host || ' raises their household''s counts');
  return next is(pg_temp.sets(_event), '2/1/1', 'as given');
  return next is(pg_temp.save(_host, array['kit'], 'no', _event), '1', _host || ' answers Can''t go for the kid');
  return next is(pg_temp.save('henry', array['kit'], 'yes', _event), 'RC001', 'the rest of the household is not exempt');
  return next is(pg_temp.save(_host, array['sol'], 'yes', _event), '42501', _host || ' cannot answer for anyone outside it');
  return next is(pg_temp.wrote(_host, format('update public.rsvps set status = ''yes'' where event_id = %L and user_id = %L', pg_temp.id(_event), pg_temp.id('sol'))), '0',
    'nor directly');
  return next is(pg_temp.answer(_host, 'maybe', _event), '1', _host || ' changes to Maybe');
  return next is(pg_temp.answer(_host, 'yes', _event), '1', 'and back to Going, as an installed app saves it');
  return next is(pg_temp.answer(_host, null, _event), '1', 'clears it');
  return next is(pg_temp.insert_answer(_host, 'yes', _event), '1', 'and writes it directly');
  perform pg_temp.wrote('lee', format('update public.events set reply_by = null where id = %L', pg_temp.id(_event)));
  perform pg_temp.save(_host, array['kim'], 'yes', _event, array[1, 0, 0]);
  perform pg_temp.close(_event);
  return next is(pg_temp.save(_host, array['kim'], 'yes', _event, array[2, 0, 0]), 'RC002', _host || ', not chosen, cannot raise the counts');
  return next is(pg_temp.save(_host, array['kim'], 'yes', _event, array[0, 0, 0]), '1', 'but can lower them');
  update public.profiles set family_id = null where id = pg_temp.id(_host);
end $$;
select pg_temp.host_cases(who) from unnest(array['lee', 'pat', 'maker', 'cohost']) who;

-- A host's late answer is still weighed.
select pg_temp.event('full', 1);
select is(pg_temp.answer('n1', 'yes', 'full'), '1', 'a full event');
select pg_temp.close('full');
select is(pg_temp.answer('lee', 'yes', 'full'), '1', 'a host answers after the time');
select is(pg_temp.state('full'), ' | 1 lee', 'and waits like anyone');
select is(pg_temp.answer('n1', 'no', 'full'), '1', 'a spot given up after the time');
select is(pg_temp.state('full'), 'lee', 'still moves the next in');

select * from finish();
rollback;
