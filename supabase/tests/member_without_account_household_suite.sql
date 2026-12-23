-- A member without an account in a household: who may put them in, move them or
-- take them out; that saying they are the person a household lists sets the
-- household and the tie together or not at all; and that an invite or a link
-- carries the household as the confirm page said and no further.
--
-- Eli has no account and is in group one, on a team, with a serving date and an
-- event reply. Pia is the Okafor household's Primary and Sam its Spouse. Lena
-- leads group one. Pat has an account and no household, Quin an account in the
-- Nash household. Org B has its own church admin and household.
--
-- Run locally through the branch's own stack (never `supabase test db`):
--
--   docker exec -i supabase_db_<project_id> \
--     psql -U postgres -d postgres -f - < supabase/tests/member_without_account_household_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select plan(66);

create temp table fx (key text primary key, id uuid) on commit drop;
grant select on fx to authenticated, service_role;

create function pg_temp.id(_key text) returns uuid language sql stable as $$
  select id from fx where key = _key;
$$;
create function pg_temp.key(_id uuid) returns text language sql stable as $$
  select coalesce((select key from fx where id = _id), '-');
$$;

do $$
declare
  org_a uuid := public.provision_organization('Member Household Org A', 'owner-a@mhouse.example.test');
  org_b uuid := public.provision_organization('Member Household Org B', 'owner-b@mhouse.example.test');
  k text;
begin
  insert into fx values ('org_a', org_a), ('org_b', org_b);
  insert into fx select u, gen_random_uuid() from unnest(array[
    'owner_a', 'owner_b', 'lena', 'pia', 'sam', 'pat', 'quin', 'eli', 'g1', 'team', 'signup', 'event', 'meal', 'soup',
    'okafor', 'nash', 'b_house', 'l_eli', 'l_other', 'l_nash', 'l_b']) u;

  insert into public.access_requests (org_id, name, email, status)
    select org_a, u, u || '@mhouse.example.test', 'approved' from unnest(array['lena', 'pia', 'sam', 'pat', 'quin']) u;
  insert into auth.users (id, email) values
    (pg_temp.id('owner_a'), 'owner-a@mhouse.example.test'), (pg_temp.id('owner_b'), 'owner-b@mhouse.example.test');
  foreach k in array array['lena', 'pia', 'sam', 'pat', 'quin'] loop
    insert into auth.users (id, email) values (pg_temp.id(k), k || '@mhouse.example.test');
  end loop;

  insert into public.family_units (id, org_id, family_name) values
    (pg_temp.id('okafor'), org_a, 'The Okafor Family'), (pg_temp.id('nash'), org_a, 'Nash'),
    (pg_temp.id('b_house'), org_b, 'Elsewhere');
  update public.profiles set family_id = pg_temp.id('okafor'), relationship = 'primary' where id = pg_temp.id('pia');
  update public.profiles set family_id = pg_temp.id('okafor'), relationship = 'spouse' where id = pg_temp.id('sam');
  update public.profiles set family_id = pg_temp.id('nash'), relationship = 'sibling' where id = pg_temp.id('quin');

  insert into public.groups (id, org_id, name) values (pg_temp.id('g1'), org_a, 'group one');
  insert into public.group_members (org_id, group_id, profile_id, role) values
    (org_a, pg_temp.id('g1'), pg_temp.id('lena'), 'leader'), (org_a, pg_temp.id('g1'), pg_temp.id('pia'), 'member');

  insert into public.member_without_account_adds (id, org_id, group_id, first_name, last_name, created_by)
    values (pg_temp.id('eli'), org_a, pg_temp.id('g1'), 'Elijah', 'Okafor', pg_temp.id('lena'));
  insert into auth.users (id, email) values
    (pg_temp.id('eli'), 'no-login-' || gen_random_uuid() || '@no-login.invalid');

  insert into public.teams (id, org_id, group_id, name, is_serving_role)
    values (pg_temp.id('team'), org_a, pg_temp.id('g1'), 'Greeters', true);
  insert into public.team_members (org_id, team_id, profile_id) values (org_a, pg_temp.id('team'), pg_temp.id('eli'));
  insert into public.serving_signups (id, org_id, team_id, service_date, created_by, assigned_by)
    values (pg_temp.id('signup'), org_a, pg_temp.id('team'), date '2030-01-06', pg_temp.id('eli'), pg_temp.id('lena'));
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    values (org_a, pg_temp.id('signup'), pg_temp.id('eli'));
  insert into public.events (id, org_id, group_id, title, start_time)
    values (pg_temp.id('event'), org_a, pg_temp.id('g1'), 'Picnic', '2030-01-06 10:00Z');
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (org_a, pg_temp.id('event'), pg_temp.id('eli'), 'yes', '2030-01-06');
  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
    values (org_a, pg_temp.id('event'), '2030-01-06', pg_temp.id('eli'), 'No milk');
  insert into public.event_questions (id, org_id, event_id, kind, prompt, position)
    values (pg_temp.id('meal'), org_a, pg_temp.id('event'), 'choice', 'Meal', 1);
  insert into public.event_question_choices (id, org_id, question_id, label, position)
    values (pg_temp.id('soup'), org_a, pg_temp.id('meal'), 'Soup', 1);
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
    values (org_a, pg_temp.id('event'), pg_temp.id('meal'), pg_temp.id('soup'), '2030-01-06', pg_temp.id('eli'));

  insert into public.family_members (id, org_id, family_id, first_name, last_name, relationship, birth_month, birth_day, claimed_profile_id) values
    (pg_temp.id('l_eli'), org_a, pg_temp.id('okafor'), 'Eli', null, 'child', 3, 14, null),
    (pg_temp.id('l_other'), org_a, pg_temp.id('okafor'), 'Sam', 'Okafor', 'spouse', null, null, pg_temp.id('sam')),
    (pg_temp.id('l_nash'), org_a, pg_temp.id('nash'), 'Elijah', 'Okafor', 'other', null, null, null),
    (pg_temp.id('l_b'), org_b, pg_temp.id('b_house'), 'Elijah', 'Okafor', 'child', null, null, null);
end $$;

create function pg_temp.enter(_who text) returns void language plpgsql as $$
begin
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.id(_who), 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

-- rows:<n>, since a filtered update is silent, or the SQLSTATE. Undone unless _keep.
create function pg_temp.try(_who text, _sql text, _keep boolean default false) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.enter(_who);
  begin
    execute _sql;
    get diagnostics n = row_count;
    r := 'rows:' || n;
    if not _keep then raise exception using errcode = 'P0U01'; end if;
  exception
    when sqlstate 'P0U01' then null;
    when others then r := sqlstate;
  end;
  set local role none;
  return r;
end $$;

create function pg_temp.put_sql(_household text, _relationship text default 'child') returns text language sql stable as $$
  select format('update public.profiles set family_id = %L, relationship = %L where id = %L',
    pg_temp.id(_household), _relationship, pg_temp.id('eli'));
$$;
create function pg_temp.out_sql() returns text language sql stable as $$
  select format('update public.profiles set family_id = null where id = %L', pg_temp.id('eli'));
$$;
create function pg_temp.same_sql(_member text, _listing text, _relationship text, _household text default 'okafor')
  returns text language sql stable as $$
  select format('select public.place_member_as_listing(%L, %L, %L, %L)',
    pg_temp.id(_member), pg_temp.id(_listing), pg_temp.id(_household), _relationship);
$$;

-- household:relationship of a person.
create function pg_temp.place(_who text) returns text language sql stable as $$
  select pg_temp.key(p.family_id) || ':' || p.relationship from public.profiles p where p.id = pg_temp.id(_who);
$$;
create function pg_temp.tie(_listing text) returns text language sql stable as $$
  select pg_temp.key(claimed_profile_id) from public.family_members where id = pg_temp.id(_listing);
$$;
create function pg_temp.holdings(_who text) returns text language sql stable as $$
  select concat_ws(' ',
    'groups:' || (select count(*) from public.group_members where profile_id = pg_temp.id(_who)),
    'teams:' || (select count(*) from public.team_members where profile_id = pg_temp.id(_who)),
    'dates:' || (select count(*) from public.serving_signup_attendees where profile_id = pg_temp.id(_who)),
    'replies:' || (select count(*) from public.rsvps where user_id = pg_temp.id(_who)));
$$;

-- ── Who can put them in, move them or take them out ─────────────────────────
select set_config('mh.before', pg_temp.holdings('eli'), true);
select is(pg_temp.try('lena', pg_temp.put_sql('okafor')), 'rows:0', 'a leader cannot put them in a household');
select is(pg_temp.try('pia', pg_temp.put_sql('okafor')), 'rows:0', 'nor can the household''s Primary');
select is(pg_temp.try('sam', pg_temp.put_sql('okafor')), 'rows:0', 'nor its Spouse');
select is(pg_temp.try('owner_b', pg_temp.put_sql('b_house')), 'rows:0', 'nor another church''s church admin');
select isnt(pg_temp.try('owner_a', pg_temp.put_sql('b_house')), 'rows:1', 'nor can they go into another church''s household');
select is(pg_temp.try('owner_a', pg_temp.put_sql('okafor'), true), 'rows:1', 'a church admin of their church can');
select is(pg_temp.place('eli'), 'okafor:child', 'and the household and relationship are saved');
select is(
  (select count(*) from public.profiles where family_id = pg_temp.id('okafor') and relationship = 'primary'), 1::bigint,
  'the household still has one Primary');

select is(pg_temp.try('lena', pg_temp.put_sql('nash')), 'rows:0', 'a leader cannot move them');
select is(pg_temp.try('pia', pg_temp.put_sql('nash')), '42501', 'nor can the Primary');
select is(pg_temp.try('sam', pg_temp.put_sql('nash')), '42501', 'nor the Spouse');
select is(pg_temp.try('owner_b', pg_temp.put_sql('b_house')), 'rows:0', 'nor another church''s church admin');
select is(pg_temp.try('owner_a', pg_temp.put_sql('nash')), 'rows:1', 'a church admin can');
select is(pg_temp.try('lena', pg_temp.out_sql()), 'rows:0', 'a leader cannot take them out');
select is(pg_temp.try('pia', pg_temp.out_sql()), '42501', 'nor can the Primary');
select is(pg_temp.try('sam', pg_temp.out_sql()), '42501', 'nor the Spouse');
select is(pg_temp.try('owner_b', pg_temp.out_sql()), 'rows:0', 'nor another church''s church admin');
select is(pg_temp.try('pia', pg_temp.put_sql('okafor', 'sibling')), 'rows:1', 'the Primary can change the relationship');
select is(pg_temp.try('sam', pg_temp.put_sql('okafor', 'sibling')), 'rows:1', 'and so can the Spouse');
select is(pg_temp.try('owner_a', pg_temp.out_sql(), true), 'rows:1', 'a church admin can take them out');
select is(pg_temp.place('eli'), '-:child', 'which leaves them in no household');
select is(pg_temp.holdings('eli'), current_setting('mh.before'), 'with their group, team, serving date and event reply');

-- ── The same person ─────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.place_member_as_listing(uuid, uuid, uuid, text)', 'execute'),
  'a signed-out visitor cannot call place_member_as_listing()');
select ok(not (select prosecdef from pg_proc where oid = 'public.place_member_as_listing(uuid, uuid, uuid, text)'::regprocedure),
  'which runs under the caller''s own policies');
select is(pg_temp.try('lena', pg_temp.same_sql('eli', 'l_eli', 'child')), '42501', 'a leader cannot say who a listing is');
select is(pg_temp.try('pia', pg_temp.same_sql('eli', 'l_eli', 'child')), '42501', 'nor can the Primary');
select is(pg_temp.try('sam', pg_temp.same_sql('eli', 'l_eli', 'child')), '42501', 'nor the Spouse');
select is(pg_temp.try('owner_b', pg_temp.same_sql('eli', 'l_eli', 'child')), 'HP004', 'another church''s church admin reaches neither');
select is(pg_temp.try('owner_b', pg_temp.same_sql('eli', 'l_b', 'child')), 'HP004', 'nor takes the member into their own church');
select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_b', 'child')), 'HP004', 'a listing in another church is refused');
select is(pg_temp.try('owner_a', pg_temp.same_sql('pat', 'l_eli', 'child')), 'HP004', 'a person with an account is refused');
select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_eli', null)), '22023', 'no relationship is refused');
select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_eli', 'primary')), '22023', 'and so is Primary');
select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_other', 'child'), true), 'HP004', 'a listing already tied to a person is refused');
select is(pg_temp.place('eli') || ' ' || pg_temp.tie('l_other'), '-:child sam', 'and changes neither the household nor the tie');

select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_eli', 'child', 'nash'), true), 'HP004',
  'a listing that has left the household asked about is refused');
select is(pg_temp.place('eli') || ' ' || pg_temp.tie('l_eli'), '-:child -', 'and places the member nowhere');

-- The tie is the second write, so a failure there must take the first back.
create function pg_temp.refuse() returns trigger language plpgsql as $$
begin raise exception using errcode = 'P0U02'; end $$;
grant execute on function pg_temp.refuse() to authenticated;
create trigger zz_refuse before update of claimed_profile_id on public.family_members
  for each row execute function pg_temp.refuse();
select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_eli', 'sibling'), true), 'P0U02', 'when the tie fails to save');
select is(pg_temp.place('eli') || ' ' || pg_temp.tie('l_eli'), '-:child -', 'the household does not save either');
drop trigger zz_refuse on public.family_members;

select is(pg_temp.try('owner_a', pg_temp.same_sql('eli', 'l_eli', 'sibling'), true), 'rows:1', 'a church admin says they are the same person');
select is(pg_temp.place('eli') || ' ' || pg_temp.tie('l_eli'), 'okafor:sibling eli', 'and the household, relationship and tie save together');
select is(
  (select row(first_name, last_name, relationship, birth_month, birth_day)::text from public.family_members where id = pg_temp.id('l_eli')),
  '(Eli,,child,3,14)', 'the listing is kept as it was');
select is((select birth_month from public.profiles where id = pg_temp.id('eli')), null, 'and nothing on it is copied to the member');

-- ── Inviting ────────────────────────────────────────────────────────────────
create function pg_temp.after_invite() returns text language plpgsql as $$
declare r text; req uuid; org uuid := pg_temp.id('org_a');
begin
  begin
    perform pg_temp.enter('lena');
    select i.request_id into req from public.member_without_account_invite(pg_temp.id('g1'), pg_temp.id('eli'), 'eli@mhouse.example.test') i;
    -- The server finishes it, not the leader.
    set local role none;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    perform public.member_account_invite_arm(req, org, repeat('a', 64));
    perform public.member_account_invite_complete(req, org, (public.member_account_invite_claim(req, org, repeat('a', 64))).claim);
    set local role none;
    select p.has_login || ' ' || pg_temp.place('eli') || ' ' || pg_temp.tie('l_eli') into r
      from public.profiles p where p.id = pg_temp.id('eli');
    raise exception using errcode = 'P0U01';
  exception when sqlstate 'P0U01' then null;
  end;
  set local role none;
  return r;
end $$;
select is(pg_temp.after_invite(), 'true okafor:sibling eli',
  'someone who finishes their invite keeps the household, the relationship and the tie');

-- ── Linking ─────────────────────────────────────────────────────────────────
-- What _who is shown, then what the link leaves: their place, whose the listing
-- is, and whether the member is gone. _between runs after the page opened, and
-- _sent is the household the page sends back, by default the one it was shown.
-- mh.said is then what _who holds of the member's event answer.
create function pg_temp.link(_who text, _between text default null, _sent text default 'shown')
  returns text language plpgsql as $$
declare r text; said text; shown record; tok text := repeat('b', 64); req uuid;
begin
  begin
    perform pg_temp.enter('lena');
    perform public.member_without_account_link_request(pg_temp.id('g1'), pg_temp.id('eli'), pg_temp.id(_who), tok);
    set local role none;
    select id into req from public.member_account_requests where token_hash = tok;
    perform pg_temp.enter('lena');
    perform public.member_account_link_arm(req);
    set local role none;
    perform pg_temp.enter(_who);
    select household_id, household_name into shown from public.member_without_account_link_preview(tok);
    set local role none;
    if _between is not null then execute _between; end if;
    perform pg_temp.enter(_who);
    if _sent = 'none' then
      perform public.member_without_account_link_confirm(tok);
    else
      perform public.member_without_account_link_confirm(tok, case _sent when 'shown' then shown.household_id else pg_temp.id(_sent) end);
    end if;
    set local role none;
    r := format('shown %s, then %s, listing %s, member %s', coalesce(shown.household_name, 'none'), pg_temp.place(_who),
      pg_temp.tie('l_eli'), case when exists (select 1 from public.profiles where id = pg_temp.id('eli')) then 'kept' else 'gone' end);
    select concat_ws(', ', f.food_needs, pg_temp.key(a.choice_id)) into said
      from public.event_answer_food_needs f
      join public.event_choice_answers a using (event_id, occurrence_date, profile_id)
      where f.profile_id = pg_temp.id(_who);
    raise exception using errcode = 'P0U01';
  exception when sqlstate 'P0U01' then null;
  end;
  set local role none;
  perform set_config('mh.said', coalesce(said, 'nothing'), true);
  return r;
end $$;
create function pg_temp.sql_place(_who text, _household text) returns text language sql stable as $$
  select format('update public.profiles set family_id = %L where id = %L', pg_temp.id(_household), pg_temp.id(_who));
$$;

select is(pg_temp.place('pat'), '-:primary', 'Pat has an account and no household');
select is(pg_temp.link('pat'), 'shown The Okafor Family, then okafor:sibling, listing pat, member gone',
  'an account with no household is shown the household, joins it with the member''s relationship, and takes the listing');
select is(current_setting('mh.said'), 'No milk, soup', 'with the food needs and choice of the event reply that moved');
select is(pg_temp.link('quin'), 'shown none, then nash:sibling, listing quin, member gone',
  'an account in a household is shown none and keeps its own, and still takes the listing');
update public.profiles set relationship = 'parent' where id = pg_temp.id('quin');
select is(pg_temp.link('quin', null, 'okafor'), 'shown none, then nash:parent, listing quin, member gone',
  'even when the household is sent anyway');
select is(pg_temp.link('pat', pg_temp.sql_place('pat', 'nash')), 'shown The Okafor Family, then nash:primary, listing pat, member gone',
  'an account that joined a household after the page opened keeps that one');
select is(pg_temp.link('pat', pg_temp.sql_place('eli', 'nash')), 'shown The Okafor Family, then -:primary, listing pat, member gone',
  'a member who moved after the page opened is linked, and the account joins neither household');
select is(pg_temp.link('pat', pg_temp.out_sql()), 'shown The Okafor Family, then -:primary, listing pat, member gone',
  'as is one taken out of it');
select is(pg_temp.link('pat', null, 'none'), 'shown The Okafor Family, then -:primary, listing pat, member gone',
  'no household sent moves none');
select is(current_setting('mh.said'), 'No milk, soup', 'and the food needs and choice still move');
select is(pg_temp.link('pat', null, 'nash'), 'shown The Okafor Family, then -:primary, listing pat, member gone',
  'and a household that is not the member''s cannot be chosen');
select is(pg_temp.link('pat', null, 'b_house'), 'shown The Okafor Family, then -:primary, listing pat, member gone',
  'nor can another church''s');
select is(pg_temp.place('eli') || ' ' || pg_temp.tie('l_eli'), 'okafor:sibling eli', 'each of those was undone');

create function pg_temp.after_decline() returns text language plpgsql as $$
declare tok text := repeat('c', 64); req uuid;
begin
  perform pg_temp.enter('lena');
  perform public.member_without_account_link_request(pg_temp.id('g1'), pg_temp.id('eli'), pg_temp.id('pat'), tok);
  set local role none;
  select id into req from public.member_account_requests where token_hash = tok;
  perform pg_temp.enter('lena');
  perform public.member_account_link_arm(req);
  perform pg_temp.enter('pat');
  perform public.member_without_account_link_decline(tok);
  set local role none;
  return pg_temp.place('eli') || ' ' || pg_temp.place('pat') || ' ' || pg_temp.tie('l_eli');
end $$;
select is(pg_temp.after_decline(), 'okafor:sibling -:primary eli', 'Don''t link changes neither person nor the listing');
select is(pg_temp.holdings('eli'), current_setting('mh.before'), 'and leaves the member everything they hold');

-- The listing is tied by now, but the member it is tied to still has no account.
update public.family_members set first_name = 'Elijah', preferred_name = 'Eli' where id = pg_temp.id('l_eli');
create function pg_temp.sent_name() returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.enter('pia');
  select e ->> 'first_name' into r
    from jsonb_array_elements(public.family_directory_people(pg_temp.id('okafor'))) e
   where (e ->> 'id')::uuid = pg_temp.id('l_eli');
  set local role none;
  return r;
end $$;
select is(pg_temp.sent_name(), 'Eli', 'a tied child without an account is still sent by the preferred name only');

-- ── Leaving, coming back and being deleted ──────────────────────────────────
select is(pg_temp.try('owner_a', pg_temp.out_sql(), true), 'rows:1', 'the member is taken out of the household');
select is(pg_temp.tie('l_eli'), 'eli', 'and the listing stays tied to them');
select is(pg_temp.try('owner_a', pg_temp.put_sql('okafor'), true), 'rows:1', 'they go back in');
select is(
  (select count(*) from public.family_members where family_id = pg_temp.id('okafor') and claimed_profile_id is null), 0::bigint,
  'and no untied listing shows them twice');
select lives_ok(
  format('select public.delete_person(%L, %L)', pg_temp.id('eli'), pg_temp.id('org_a')), 'deleting the member');
select is((select count(*) from public.family_members where id = pg_temp.id('l_eli')), 0::bigint, 'deletes the listing tied to them');

select * from finish();
rollback;
