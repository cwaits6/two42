-- The invitation to a new event: what starts one and what never does, who is
-- listed, what a firing is handed and when, what closes it, and that no client
-- role reaches the record.
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/event_invitations_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp table ids (name text primary key, id uuid not null);
grant select on ids to service_role;
create function pg_temp.id(_name text) returns uuid language sql stable as $$ select id from ids where name = _name $$;

-- sam has no account and lives with house; sam_b is the same in the other church.
-- kit is as sam, but is not in the group.
do $$
declare
  org_a uuid; org_b uuid; grp uuid; grp_b uuid; who text; _id uuid; fam uuid; fam_b uuid;
begin
  org_a := public.provision_organization('Invitations Org A', 'owner-a@invitations.example.test');
  org_b := public.provision_organization('Invitations Org B', 'owner-b@invitations.example.test');
  update public.organizations set timezone = 'America/Chicago' where id in (org_a, org_b);
  insert into public.groups (org_id, name) values (org_a, 'Invitations group') returning id into grp;
  insert into public.groups (org_id, name) values (org_b, 'Invitations group B') returning id into grp_b;
  insert into ids values ('org_a', org_a), ('org_b', org_b), ('grp', grp), ('grp_b', grp_b);

  foreach who in array array['lead', 'mem', 'house', 'hidden', 'pend', 'out', 'late', 'admin', 'co'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (org_a, initcap(who) || ' Test', who || '@invitations.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@invitations.example.test');
    update public.profiles set first_name = initcap(who), last_name = 'Test' where id = _id;
    insert into ids values (who, _id);
    if who in ('out', 'late', 'admin', 'co') then
      -- A church's only group takes every new member.
      delete from public.group_members where profile_id = _id;
    else
      insert into public.group_members (org_id, group_id, profile_id, role)
        values (org_a, grp, _id, case who when 'lead' then 'leader' else 'member' end)
        on conflict (group_id, profile_id) do update set role = excluded.role;
    end if;
  end loop;
  update public.profiles set role = 'admin' where id = pg_temp.id('admin');

  _id := gen_random_uuid();
  insert into public.access_requests (org_id, name, email, status)
    values (org_b, 'Bea Test', 'bea@invitations.example.test', 'approved');
  insert into auth.users (id, email) values (_id, 'bea@invitations.example.test');
  insert into public.group_members (org_id, group_id, profile_id, role) values (org_b, grp_b, _id, 'leader')
    on conflict (group_id, profile_id) do update set role = excluded.role;
  insert into ids values ('bea', _id);

  insert into public.family_units (org_id, family_name) values (org_a, 'Home') returning id into fam;
  insert into public.family_units (org_id, family_name) values (org_b, 'Home B') returning id into fam_b;
  update public.profiles set family_id = fam where id = pg_temp.id('house');
  update public.profiles set family_id = fam_b where id = pg_temp.id('bea');

  foreach who in array array['sam', 'sam_b', 'kit'] loop
    _id := gen_random_uuid();
    insert into public.access_requests (org_id, name, email, status)
      values (case who when 'sam_b' then org_b else org_a end, who, who || '@invitations.example.test', 'approved');
    insert into auth.users (id, email) values (_id, who || '@invitations.example.test');
    alter table public.profiles disable trigger profiles_keep_has_login;
    update public.profiles set has_login = false, first_name = initcap(who),
      family_id = case who when 'sam_b' then fam_b else fam end
    where id = _id;
    alter table public.profiles enable trigger profiles_keep_has_login;
    if who = 'kit' then
      delete from public.group_members where profile_id = _id;
    else
      insert into public.group_members (org_id, group_id, profile_id)
        values (case who when 'sam_b' then org_b else org_a end, case who when 'sam_b' then grp_b else grp end, _id)
        on conflict do nothing;
    end if;
    insert into ids values (who, _id);
  end loop;

  update public.profiles set role = 'pending' where id = pg_temp.id('pend');
  update public.profiles set is_unlisted = true where id = pg_temp.id('hidden');
end $$;

-- Runs one statement as a person: the rows it touched, or the SQLSTATE.
create function pg_temp.run_as(_who text, _sql text) returns text language plpgsql as $$
declare n bigint; out text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  perform set_config('request.headers', '{}', true);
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

-- Saves an event as the form does. _tell null calls event_add() as an installed app does.
create function pg_temp.save(_who text, _name text, _tell boolean, _more jsonb default '{}') returns text language plpgsql as $$
declare _event jsonb;
begin
  insert into ids values (_name, gen_random_uuid()) on conflict do nothing;
  _event := jsonb_build_object('id', pg_temp.id(_name), 'title', _name, 'start_time', '2031-05-10T12:00:00-05:00',
    'created_by', pg_temp.id(_who), 'group_id', pg_temp.id(case _who when 'bea' then 'grp_b' else 'grp' end)) || _more;
  if _tell is null then
    return pg_temp.run_as(_who, format('select public.event_add(%L, %L)', _event, '[]'));
  end if;
  return pg_temp.run_as(_who, format('select public.event_add_and_tell(%L, %L, %L)', _event, '[]', _tell));
end $$;

-- One date of a repeating event with a row of its own, as the form saves it.
create function pg_temp.date_row(_name text, _series text, _day timestamptz, _start timestamptz, _more jsonb default '{}')
  returns text language plpgsql as $$
begin
  insert into ids values (_name, gen_random_uuid()) on conflict do nothing;
  return pg_temp.run_as('lead', format(
    'insert into public.events (id, group_id, created_by, series_id, series_occurrence_date, start_time, title, location, is_cancelled)
     select %L, %L, %L, %L, %L, %L, r.title, r.location, r.is_cancelled
     from jsonb_to_record(%L) as r (title text, location text, is_cancelled boolean)',
    pg_temp.id(_name), pg_temp.id('grp'), pg_temp.id('lead'), pg_temp.id(_series), _day, _start,
    jsonb_build_object('title', _name, 'is_cancelled', false) || _more));
end $$;

create function pg_temp.invited(_name text) returns integer language sql stable as $$
  select count(*)::int from public.event_invitations where event_id = pg_temp.id(_name);
$$;

-- "who:PE>names" for each person handed over: P or p for Push, E or e for Email,
-- ! when no push may go, ~ for an email that waited. The event's facts go to `last`.
create temp table last (event jsonb, person jsonb);
grant all on last to service_role;
create function pg_temp.claim(_event text, _limit integer default 100, _skip text[] default '{}', _org text default 'org_a')
  returns text language plpgsql as $$
declare got jsonb; out text; failed text;
begin
  set local role service_role;
  begin
    got := public.event_invitation_claim(pg_temp.id(_org), pg_temp.id(_event), _limit,
      array(select pg_temp.id(s) from unnest(_skip) s));
    delete from last;
    insert into last values (got -> 'event', got -> 'people' -> 0);
    select string_agg(i.name || ':'
        || case when (p ->> 'push_on')::boolean then 'P' else 'p' end
        || case when (p ->> 'email_on')::boolean then 'E' else 'e' end
        || case when (p ->> 'can_push')::boolean then '' else '!' end
        || case when (p ->> 'waited')::boolean then '~' else '' end
        || coalesce('>' || nullif((select string_agg(coalesce(a ->> 'name', '?'), '+') from jsonb_array_elements(p -> 'about') a), ''), ''),
      ' ' order by i.name) into out
    from jsonb_array_elements(got -> 'people') p
    left join ids i on i.id = (p ->> 'profile_id')::uuid;
  exception when others then failed := sqlstate;
  end;
  reset role;
  return coalesce(failed, out, '-');
end $$;

create function pg_temp.mark(_event text, _who text[], _state text, _email_after timestamptz default null)
  returns void language plpgsql as $$
begin
  set local role service_role;
  perform public.event_invitation_mark(pg_temp.id('org_a'), pg_temp.id(_event),
    array(select pg_temp.id(w) from unnest(_who) w), _state, _email_after);
  reset role;
end $$;

-- Volatile, so each reads what a claim in the same statement wrote.
create function pg_temp.states(_event text) returns text language sql volatile as $$
  select coalesce(string_agg(i.name || ':' || x.state, ' ' order by i.name), '-')
  from public.event_invitation_people x join ids i on i.id = x.profile_id
  where x.event_id = pg_temp.id(_event);
$$;

create function pg_temp.finished(_event text) returns boolean language sql volatile as $$
  select finished_at is not null from public.event_invitations where event_id = pg_temp.id(_event);
$$;

-- The events the job finds open for a church.
create function pg_temp.open(_org text) returns text language plpgsql as $$
declare out text;
begin
  set local role service_role;
  select coalesce(string_agg(i.name, ' ' order by i.name), '-') into out
  from public.event_invitations_open(pg_temp.id(_org)) e join ids i on i.id = e;
  reset role;
  return out;
end $$;

-- ── What starts an invitation ───────────────────────────────────────────────
select is(pg_temp.save('lead', 'quiet', false), '1', 'an event is saved with the switch off');
select is(pg_temp.invited('quiet'), 0, 'and nobody is to be told');
select is(pg_temp.save('lead', 'quiet', true), '1', 'saving it again with the switch on is an edit');
select is(pg_temp.invited('quiet'), 0, 'which tells nobody');
select is(pg_temp.run_as('lead', format('update public.events set title = %L where id = %L', 'Quiet, later', pg_temp.id('quiet'))), '1', 'a later edit');
select is(pg_temp.invited('quiet'), 0, 'tells nobody either');

select is(pg_temp.save('lead', 'old_app', null), '1', 'an installed app version adds an event as before');
select is(pg_temp.invited('old_app'), 0, 'and nobody is told');

select is(pg_temp.save('lead', 'past', true, jsonb_build_object('start_time', now() - interval '1 minute')), '1', 'an event whose start has passed is saved');
select is(pg_temp.invited('past'), 0, 'and tells nobody, whatever the form sent');

select is(pg_temp.save('mem', 'not_mine', true), '42501', 'a member who cannot add an event adds none this way');
select is(pg_temp.invited('not_mine'), 0, 'and starts no invitation');
select is(pg_temp.run_as('lead', format($$select public.event_add_and_tell(%L, '[]', true)$$,
  jsonb_build_object('id', gen_random_uuid(), 'title', 'Elsewhere', 'start_time', '2031-05-10T12:00:00-05:00', 'group_id', pg_temp.id('grp_b')))),
  '42501', 'nor does a leader in another church''s group');

select is(pg_temp.save('lead', 'supper', true), '1', 'a leader adds an event with the switch on');
select is(pg_temp.invited('supper'), 1, 'one invitation is started');
select is((select added_by from public.event_invitations where event_id = pg_temp.id('supper')), pg_temp.id('lead'), 'which knows who added the event');
select is((select org_id from public.event_invitations where event_id = pg_temp.id('supper')), pg_temp.id('org_a'), 'in the event''s church');
select is(pg_temp.save('lead', 'supper', true), '1', 'a save tried again after a dropped connection');
select is(pg_temp.invited('supper'), 1, 'still has one invitation');
select is(coalesce(current_setting('app.event_tell_group', true), ''), '', 'the choice does not outlast the save');

select is(pg_temp.save('lead', 'monthly', true, jsonb_build_object('recurrence_frequency', 'monthly', 'recurrence_end_mode', 'never')), '1', 'a monthly event is added');
select is((select count(*)::int from public.event_invitations i join public.events e on e.id = i.event_id where e.title = 'monthly'), 1, 'with one invitation in all');
select is(pg_temp.save('lead', 'monthly_date', true, jsonb_build_object('series_id', pg_temp.id('monthly'),
  'series_occurrence_date', '2031-06-10T12:00:00-05:00', 'start_time', '2031-06-10T13:00:00-05:00')), '42501', 'one of its dates cannot be saved through the function');
select is(pg_temp.date_row('monthly_date', 'monthly', '2031-06-10T12:00:00-05:00', '2031-06-10T13:00:00-05:00'), '1', 'and saved on its own as the form does');
select is((select count(*)::int from public.event_invitations i join public.events e on e.id = i.event_id where e.group_id = pg_temp.id('grp')), 2,
  'it is not a new event');

select is(pg_temp.save('lead', 'off_then_back', false), '1', 'another event with the switch off');
select is(pg_temp.run_as('lead', format('select public.event_cancel(%L)', pg_temp.id('off_then_back')))
  || pg_temp.run_as('lead', format('select public.event_restore(%L)', pg_temp.id('off_then_back'))), '11', 'is cancelled and restored');
select is(pg_temp.invited('off_then_back'), 0, 'a restored event tells nobody');

-- ── Nobody reads the record ─────────────────────────────────────────────────
select is(pg_temp.run_as(w, 'select 1 from public.event_invitations') || pg_temp.run_as(w, 'select 1 from public.event_invitation_people'),
  '4250142501', format('%s reads no record of who was told', w))
from unnest(array['mem', 'lead', 'admin']) w;
select is(pg_temp.run_as('lead', format('insert into public.event_invitations (event_id, org_id) values (%L, %L)', pg_temp.id('quiet'), pg_temp.id('org_a'))),
  '42501', 'and a leader starts none by hand');
select is(pg_temp.run_as('lead', format('insert into public.event_invitation_people (event_id, org_id, profile_id) values (%L, %L, %L)',
  pg_temp.id('supper'), pg_temp.id('org_a'), pg_temp.id('out'))), '42501', 'or adds a person to one');
select is((select string_agg(has_function_privilege(r, f, 'execute')::text, ' ')
  from unnest(array['anon', 'authenticated']) r,
  unnest(array['public.event_invitations_open(uuid)', 'public.event_invitation_claim(uuid,uuid,integer,uuid[])',
    'public.event_invitation_mark(uuid,uuid,uuid[],text,timestamptz)', 'public.events_start_invitation()']) f),
  'false false false false false false false false', 'no client role runs the sender''s functions or the trigger');
select ok(not has_function_privilege('anon', 'public.event_add_and_tell(jsonb,jsonb,boolean)', 'execute'), 'and someone signed out adds no event');

-- ── Who is listed ───────────────────────────────────────────────────────────
select is(pg_temp.open('org_a'), 'monthly supper', 'the job finds the open invitations of its church');

update public.group_settings set event_reminders_enabled = false where group_id = pg_temp.id('grp');
insert into public.group_settings (org_id, group_id, event_reminders_enabled)
  select pg_temp.id('org_a'), pg_temp.id('grp'), false
  where not exists (select 1 from public.group_settings where group_id = pg_temp.id('grp'));

select is(pg_temp.claim('supper', 100, '{}', 'org_b'), 'ER001', 'another church claims nothing of it');
select is(pg_temp.states('supper'), '-', 'and lists nobody');
select is(pg_temp.claim('supper'), 'hidden:PE house:PE>Sam mem:PE',
  'each member with an account is listed, the hidden one too, and Sam is named to their household, but not Kit, who is outside the group; the adder, a pending person, someone outside the group, someone without an account and another church are not, and the group''s reminder switch changes nothing');
select is((select event ->> 'title' || '|' || (event ->> 'group_name') || '|' || (event ->> 'asks') || '|' || coalesce(event ->> 'reply_by', '-')
  || '|' || coalesce(event ->> 'recurrence_frequency', '-') || '|' || coalesce(event ->> 'date_event_id', '-') from last),
  'supper|Invitations group|true|-|-|-', 'with the event as it is');
select is((select string_agg(k, ' ' order by k) from last, jsonb_object_keys(event) k),
  'asks date_event_id group_id group_name id location recurrence_frequency recurrence_interval reply_by starts_at title',
  'and nothing of who added it, its meeting link or its passcode');
select is((select string_agg(k, ' ' order by k) from last, jsonb_object_keys(person) k),
  'about can_push email email_on first_name preferred_name profile_id push_on waited',
  'each person comes with their own name, address and choices, and nobody else''s');
select is((select (event ->> 'starts_at')::timestamptz from last), '2031-05-10 12:00-05'::timestamptz, 'and its start');
select is(pg_temp.claim('supper'), '-', 'a second firing at the same time is handed nobody');
select is(pg_temp.finished('supper'), false, 'while the first still works on them');

insert into public.group_members (org_id, group_id, profile_id) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('late'));
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('supper');
select is(pg_temp.claim('supper'), 'hidden:PE house:PE>Sam mem:PE', 'someone who joins after the list was made gets none');

-- ── The switches as they are when it goes ───────────────────────────────────
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('supper');
update public.notification_choices set push_new_events = false where profile_id = pg_temp.id('mem');
update public.notification_choices set email_new_events = false where profile_id = pg_temp.id('hidden');
create temp table pages on commit drop as select pg_temp.claim('supper', 2) as page;
insert into pages select pg_temp.claim('supper', 2);
select is((select string_agg(array_length(string_to_array(page, ' '), 1)::text, ' ' order by array_length(string_to_array(page, ' '), 1) desc) from pages),
  '2 1', 'a page of two, then the rest');
select is((select string_agg(person, ' ' order by person) from pages, unnest(string_to_array(page, ' ')) person),
  'hidden:Pe house:PE>Sam mem:pE', 'each person once, with their choices as they are now');

-- ── Push first, and never twice ─────────────────────────────────────────────
select pg_temp.mark('supper', array['hidden', 'house'], 'pushing');
select pg_temp.mark('supper', array['hidden'], 'pushed');
select pg_temp.mark('supper', array['mem'], 'due');
select is(pg_temp.states('supper'), 'hidden:pushed house:pushing mem:due', 'what became of each is written down');
select is(pg_temp.claim('supper', 100, array['mem']), '-', 'someone whose push is under way is left alone, and so is one handed back in this firing');
update public.event_invitation_people set claimed_at = now() - interval '11 minutes' where event_id = pg_temp.id('supper') and state = 'pushing';
select is(pg_temp.claim('supper'), 'house:PE!>Sam mem:pE', 'a push a stopped firing left under way is never sent again: only the email is left');
select is(pg_temp.states('supper'), 'hidden:pushed house:no_push mem:due', 'and it is written down so');

-- ── An email that waits for the daily limit ─────────────────────────────────
select pg_temp.mark('supper', array['house', 'mem'], 'waiting', now() + interval '3 hours');
select is(pg_temp.claim('supper'), '-', 'a waiting email is not handed over before the limit resets');
select is(pg_temp.finished('supper'), false, 'and the invitation stays open for it');
update public.event_invitations set created_at = now() - interval '2 days' where event_id = pg_temp.id('supper');
update public.event_invitation_people set email_after = now() - interval '1 minute' where event_id = pg_temp.id('supper') and profile_id = pg_temp.id('house');
select is(pg_temp.claim('supper'), 'house:PE!~>Sam', 'after the reset it is, without a push, even past the one day of tries');

-- The event changes while mem's email waits.
update public.events set start_time = '2031-05-11 18:30-05', location = 'The barn', is_rsvp_enabled = false where id = pg_temp.id('supper');
update public.event_invitation_people set email_after = now() - interval '1 minute' where event_id = pg_temp.id('supper') and profile_id = pg_temp.id('mem');
select is(pg_temp.claim('supper'), 'mem:pE!~', 'the other waiting email goes later');
select is((select (event ->> 'starts_at')::timestamptz::text || '|' || (event ->> 'location') || '|' || (event ->> 'asks') from last),
  '2031-05-11 18:30-05'::timestamptz::text || '|The barn|false', 'and shows the new time, the new location and that RSVPs are now off');
select pg_temp.mark('supper', array['house', 'mem'], 'emailed');
select is(pg_temp.claim('supper'), '-', 'with everyone told, nothing is left');
select is(pg_temp.finished('supper'), true, 'and the invitation is finished');
update public.event_invitations set created_at = now() where event_id = pg_temp.id('supper');
select pg_temp.mark('supper', array['hidden'], 'no_push');
select is(pg_temp.finished('supper'), false, 'a push whose receipt says it reached nobody opens it again');
select is(pg_temp.claim('supper'), 'hidden:Pe!', 'for the email rule alone');
select pg_temp.mark('supper', array['hidden'], 'none');
select is(pg_temp.claim('supper') || '|' || pg_temp.finished('supper'), '-|true', 'and it is finished again');

-- ── The household member without an account ─────────────────────────────────
select is(pg_temp.save('lead', 'picnic', true, jsonb_build_object('reply_by', '2031-05-01T12:00:00-05:00')), '1', 'an event with a reply-by date');
select is(pg_temp.claim('picnic'), 'hidden:Pe house:PE>Sam late:PE mem:pE', 'names Sam to their household');
select is((select (event ->> 'reply_by')::timestamptz from last), '2031-05-01 12:00-05'::timestamptz, 'and carries the reply-by date');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('picnic');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('picnic'), pg_temp.id('sam'), 'no', '2031-05-10');
select is(pg_temp.claim('picnic'), 'hidden:Pe house:PE late:PE mem:pE', 'not once Sam has an answer');
delete from public.rsvps where event_id = pg_temp.id('picnic');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('picnic');
update public.events set is_rsvp_enabled = false where id = pg_temp.id('picnic');
select is(pg_temp.claim('picnic'), 'hidden:Pe house:PE late:PE mem:pE', 'nor when the event does not ask for RSVPs');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('picnic');
alter table public.events disable trigger user;
update public.events set is_rsvp_enabled = true, reply_by = now() - interval '1 hour' where id = pg_temp.id('picnic');
alter table public.events enable trigger user;
select is(pg_temp.claim('picnic'), 'hidden:Pe house:PE late:PE mem:pE', 'nor after the reply-by date');
select is((select (event ->> 'asks') || '|' || coalesce(event ->> 'reply_by', '-') from last), 'false|-', 'when the invitation leaves the date out and asks for no answer');

select is(pg_temp.save('bea', 'b_event', true), '1', 'the other church adds an event');
select is(pg_temp.open('org_b'), 'b_event', 'its job finds that one alone');
select ok(pg_temp.open('org_a') !~ 'b_event' and pg_temp.open('org_a') ~ 'picnic', 'and this church''s job finds its own, never that one');
select is(pg_temp.claim('b_event', 100, '{}', 'org_b'), '-', 'whose only member added it, so nobody is told about its Sam');
select is(pg_temp.claim('b_event'), 'ER001', 'and this church claims nothing of it');

-- ── Who left before it went ─────────────────────────────────────────────────
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('picnic');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('late');
update public.profiles set role = 'pending' where id = pg_temp.id('hidden');
select is(pg_temp.claim('picnic'), 'house:PE mem:pE', 'someone who left the group or became pending gets none');
select is(pg_temp.states('picnic'), 'hidden:lapsed house:due late:lapsed mem:due', 'and is not tried again');
update public.profiles set role = 'member' where id = pg_temp.id('hidden');


-- ── A request to answer still follows ───────────────────────────────────────
alter table public.events disable trigger user;
update public.events set reply_by = null where id = pg_temp.id('picnic');
alter table public.events enable trigger user;
select pg_temp.mark('picnic', array['house', 'mem'], 'emailed');
insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  values (pg_temp.id('org_a'), pg_temp.id('picnic'), pg_temp.id('mem'), 'maybe', '2031-05-10');
set local role service_role;
create temp table asked on commit drop as
  select c.profile_id, c.message
  from public.event_notice_claim(pg_temp.id('org_a'), pg_temp.id('picnic'), '2031-05-10', null, false, true, null, 100) c;
reset role;
select is((select string_agg(i.name || ':' || a.message, ' ' order by i.name) from asked a join ids i on i.id = a.profile_id),
  'hidden:request house:request lead:request', 'an invitation is not an answer: who has none is still asked, and who answered from it is not');
select is((select count(*)::int from public.rsvps where event_id = pg_temp.id('picnic')), 1, 'and it saved no answer of its own');

-- ── One day of tries ────────────────────────────────────────────────────────
select is(pg_temp.save('lead', 'stuck', true), '1', 'an event whose sends keep failing');
select is(pg_temp.claim('stuck'), 'hidden:Pe house:PE>Sam mem:pE', 'is tried');
select pg_temp.mark('stuck', array['house'], 'waiting', now() + interval '1 hour');
select pg_temp.mark('stuck', array['mem'], 'due');
select pg_temp.mark('stuck', array['hidden'], 'no_push');
update public.event_invitations set created_at = now() - interval '25 hours' where event_id = pg_temp.id('stuck');
select is(pg_temp.claim('stuck'), '-', 'and after one day no more');
select is(pg_temp.states('stuck'), 'hidden:lapsed house:waiting mem:lapsed', 'but an email that waits for the daily limit still waits');

select is(pg_temp.save('lead', 'never_ran', true), '1', 'an event the job never reached');
update public.event_invitations set created_at = now() - interval '25 hours' where event_id = pg_temp.id('never_ran');
select is(pg_temp.claim('never_ran') || '|' || pg_temp.states('never_ran') || '|' || pg_temp.finished('never_ran'), '-|-|true', 'tells nobody after a day');

-- ── What closes an invitation ───────────────────────────────────────────────
-- The start passes while house's email waits.
update public.events set start_time = now() - interval '1 minute' where id = pg_temp.id('stuck');
select is(pg_temp.claim('stuck'), '-', 'once the event has started nobody is handed over');
select is(pg_temp.states('stuck') || '|' || pg_temp.finished('stuck'), 'hidden:lapsed house:lapsed mem:lapsed|true', 'and a waiting email is dropped');

select is(pg_temp.save('lead', 'called_off', true), '1', 'an event');
select is(pg_temp.run_as('lead', format('select public.event_cancel(%L)', pg_temp.id('called_off'))), '1', 'cancelled before its invitation goes');
select is(pg_temp.claim('called_off') || '|' || pg_temp.finished('called_off'), '-|true', 'tells nobody');
select is(pg_temp.run_as('lead', format('select public.event_restore(%L)', pg_temp.id('called_off'))), '1', 'and restored');
select is(pg_temp.claim('called_off') || '|' || pg_temp.states('called_off'), '-|-', 'still tells nobody');

select is(pg_temp.save('lead', 'deleted', true), '1', 'an event');
select is(pg_temp.claim('deleted'), 'hidden:Pe house:PE>Sam mem:pE', 'whose invitation is under way');
select pg_temp.mark('deleted', array['house'], 'waiting', now() + interval '1 hour');
delete from public.events where id = pg_temp.id('deleted');
select is((select count(*)::int from public.event_invitations where event_id = pg_temp.id('deleted'))
  + (select count(*)::int from public.event_invitation_people where event_id = pg_temp.id('deleted')), 0,
  'is deleted, and the record and the waiting email go with it');
select is(pg_temp.claim('deleted'), 'ER001', 'so there is nothing to claim');

-- ── A repeating event: its first date ───────────────────────────────────────
select is(pg_temp.claim('monthly'), 'hidden:Pe house:PE>Sam mem:pE', 'a monthly event invites once, for its first date');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('monthly');
insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status)
  values (pg_temp.id('org_a'), pg_temp.id('monthly'), pg_temp.id('grp'), pg_temp.id('sam'), 'yes');
select is(pg_temp.claim('monthly'), 'hidden:Pe house:PE mem:pE', 'Sam is not named once they have an answer for every date');
delete from public.event_series_answers where event_id = pg_temp.id('monthly');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('monthly');
select is(pg_temp.claim('monthly'), 'hidden:Pe house:PE>Sam mem:pE', 'and is again without it');
select is((select (event ->> 'recurrence_frequency') || '|' || (event ->> 'recurrence_interval') || '|' || coalesce(event ->> 'date_event_id', '-')
  || '|' || ((event ->> 'starts_at')::timestamptz = '2031-05-10 12:00-05') from last), 'monthly|1|-|true', 'and says how it repeats');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('monthly');
select is(pg_temp.date_row('first_own', 'monthly', '2031-05-10T12:00:00-05:00', '2031-05-10T15:00:00-05:00',
  jsonb_build_object('title', 'First, moved', 'location', 'Room 2')), '1',
  'the first date gets a time of its own');
select is(pg_temp.claim('monthly'), 'hidden:Pe house:PE>Sam mem:pE', 'the invitation still goes');
select is((select (event ->> 'title') || '|' || (event ->> 'location') || '|' || ((event ->> 'starts_at')::timestamptz = '2031-05-10 15:00-05')
  || '|' || ((event ->> 'date_event_id')::uuid = pg_temp.id('first_own')) from last), 'First, moved|Room 2|true|true',
  'and shows and opens that date as it is now');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('monthly');
select is(pg_temp.run_as('lead', format('select public.event_cancel(%L, %L)', pg_temp.id('monthly'), '2031-05-10')), '1', 'only the first date is cancelled');
select is(pg_temp.claim('monthly') || '|' || pg_temp.finished('monthly'), '-|true', 'and the invitation is not sent');
select is(pg_temp.states('monthly'), 'hidden:lapsed house:lapsed mem:lapsed', 'for anyone');

select is(pg_temp.save('lead', 'weekly', true, jsonb_build_object('recurrence_frequency', 'weekly', 'recurrence_end_mode', 'never')), '1', 'a weekly event told on purpose');
select is(pg_temp.date_row('weekly_gone', 'weekly', '2031-05-10T12:00:00-05:00', '2031-05-10T12:00:00-05:00',
  jsonb_build_object('is_cancelled', true)), '1', 'has its first date deleted on its own');
select is(pg_temp.claim('weekly') || '|' || pg_temp.finished('weekly'), '-|true', 'and the invitation is not sent');

-- ── The person who added it leaves ──────────────────────────────────────────
insert into public.group_members (org_id, group_id, profile_id, role) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('co'), 'leader');
select is(pg_temp.save('co', 'leaves', true), '1', 'a second leader adds an event');
delete from public.group_members where group_id = pg_temp.id('grp') and profile_id = pg_temp.id('co');
select is(pg_temp.claim('leaves'), 'hidden:Pe house:PE>Sam lead:PE mem:pE', 'and leaves the group before it goes: it still goes, and not to them');
insert into public.group_members (org_id, group_id, profile_id, role) values (pg_temp.id('org_a'), pg_temp.id('grp'), pg_temp.id('co'), 'leader');

-- ── Gone with the person ────────────────────────────────────────────────────
select is(pg_temp.save('lead', 'keeps', true), '1', 'one more event');
select is(pg_temp.claim('keeps'), 'co:PE hidden:Pe house:PE>Sam mem:pE', 'is under way');
select pg_temp.mark('keeps', array['mem'], 'waiting', now() + interval '1 hour');
do $$ begin
  perform public.delete_person(_org_id => pg_temp.id('org_a'), _person_id => pg_temp.id('mem'));
  perform public.delete_person(_org_id => pg_temp.id('org_a'), _person_id => pg_temp.id('lead'));
end $$;
select is((select count(*)::int from public.event_invitation_people where profile_id = pg_temp.id('mem')), 0, 'deleting a person deletes their record and their waiting email');
select is((select (added_by is null)::text from public.event_invitations where event_id = pg_temp.id('keeps')), 'true', 'deleting the person who added the event keeps the invitation');
update public.event_invitation_people set claimed_at = null where event_id = pg_temp.id('keeps');
select is(pg_temp.claim('keeps'), 'co:PE hidden:Pe house:PE>Sam', 'and it still goes to the others');

select * from finish();
rollback;
