-- Composite-FK tenancy suite (CWA-9 / #211, Phase 2, §3.3 / §9.3).
-- Proves the two behaviors the composite (fk, org_id) foreign keys exist
-- for, as postgres so RLS never masks a constraint result:
--
--   1. A child row in org A can never reference a parent row in org B —
--      the FK itself rejects it (23503), independent of any policy.
--   2. An ON DELETE SET NULL (col) relation nulls ONLY the FK column when
--      the parent dies: org_id survives. This is the assertion that fails
--      loudly if someone "simplifies" the column list away (the bare form
--      would try to null org_id and blow up on NOT NULL).
--
-- Coverage boundary: of the SET NULL relations
-- 20260731000013_composite_fks.sql creates, the capability/entity ones
-- asserted below get their runtime behavior proven here; the attribution
-- ones (announcements.author_id, feedback.profile_id, the created_by /
-- sent_by columns) are covered structurally by schema_tenancy_lint.sql's
-- check 3b, which asserts every FK with confdeltype = 'n' whose referencing
-- columns include org_id names a column list excluding org_id — all of
-- them plus any added later.
--
-- Exhaustive composite-ness of every FK is a structural invariant asserted
-- by schema_tenancy_lint.sql; this file proves the runtime behavior on
-- representative and capability-bearing relations.
--
-- Run locally (rollback-safe):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/tenancy_fk_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Fixtures ────────────────────────────────────────────────────────────────
do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  costeward_a uuid := gen_random_uuid();
  v uuid;
  grp_b uuid;
begin
  org_a := public.provision_organization('FK Suite Org A', 'fk-owner-a@leak.example.test');
  org_b := public.provision_organization('FK Suite Org B', 'fk-owner-b@leak.example.test');

  insert into auth.users (id, email) values
    (owner_a, 'fk-owner-a@leak.example.test'),
    (owner_b, 'fk-owner-b@leak.example.test');

  -- a second org A member (the co-steward whose deletion we'll prove)
  insert into public.access_requests (org_id, name, email, status)
    values (org_a, 'co steward', 'fk-costeward-a@leak.example.test', 'approved');
  insert into auth.users (id, email) values
    (costeward_a, 'fk-costeward-a@leak.example.test');

  perform set_config('fk.org_a', org_a::text, true);
  perform set_config('fk.org_b', org_b::text, true);
  perform set_config('fk.owner_a', owner_a::text, true);
  perform set_config('fk.owner_b', owner_b::text, true);
  perform set_config('fk.costeward_a', costeward_a::text, true);

  -- Every content row needs a group; org A's children below are tagged
  -- with org A's group so the composite FK (not the group) is what rejects.
  insert into public.groups (org_id, name) values (org_a, 'A group') returning id into v;
  perform set_config('fk.grp_a', v::text, true);
  insert into public.groups (org_id, name) values (org_b, 'B group') returning id into grp_b;
  perform set_config('fk.grp_b', grp_b::text, true);

  -- org A counts rows and a choice, so a cross-org choice is the only thing wrong
  insert into public.events (org_id, group_id, title, start_time)
    values (org_a, current_setting('fk.grp_a')::uuid, 'A event', now()) returning id into v;
  perform set_config('fk.event_a', v::text, true);
  insert into public.event_answer_counts (org_id, event_id, occurrence_date, profile_id)
    values (org_a, v, current_date, owner_a) returning id into v;
  perform set_config('fk.counts_a', v::text, true);
  insert into public.event_series_counts (org_id, event_id, profile_id)
    values (org_a, current_setting('fk.event_a')::uuid, owner_a) returning id into v;
  perform set_config('fk.series_counts_a', v::text, true);
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
    values (org_a, current_setting('fk.event_a')::uuid, 'choice', 'A meal', 1) returning id into v;
  perform set_config('fk.question_a', v::text, true);
  insert into public.event_question_choices (org_id, question_id, label, position)
    values (org_a, v, 'A chicken', 1) returning id into v;
  perform set_config('fk.choice_a', v::text, true);

  -- org B entities that org A children will try (and fail) to reference
  insert into public.event_calendars (org_id, group_id, name) values (org_b, grp_b, 'B calendar') returning id into v;
  perform set_config('fk.calendar_b', v::text, true);
  insert into public.events (org_id, group_id, title, start_time) values (org_b, grp_b, 'B event', now()) returning id into v;
  perform set_config('fk.event_b', v::text, true);
  insert into public.event_messages (org_id, event_id, step, sent_for, ends_at, sender_id, request_id, choice, body)
    values (org_b, v, 0, current_date, now(), owner_b, gen_random_uuid(), 'everyone', 'B message') returning id into v;
  perform set_config('fk.message_b', v::text, true);
  v := current_setting('fk.event_b')::uuid;
  insert into public.event_invitations (org_id, event_id) values (org_b, v), (org_a, current_setting('fk.event_a')::uuid);
  insert into public.event_items (org_id, group_id, event_id, name, needed) values (org_b, grp_b, v, 'B item', 2) returning id into v;
  perform set_config('fk.item_b', v::text, true);
  insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
    values (org_b, grp_b, current_setting('fk.event_b')::uuid, v, current_date, owner_b) returning id into v;
  perform set_config('fk.signup_b', v::text, true);
  insert into public.event_items (org_id, group_id, event_id, name, needed)
    values (org_a, current_setting('fk.grp_a')::uuid, current_setting('fk.event_a')::uuid, 'A item', 2) returning id into v;
  perform set_config('fk.item_a', v::text, true);
  insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id)
    values (org_a, current_setting('fk.grp_a')::uuid, current_setting('fk.event_a')::uuid, v, current_date + 1, current_setting('fk.owner_a')::uuid)
    returning id into v;
  perform set_config('fk.signup_a', v::text, true);
  insert into public.events (org_id, group_id, title, start_time) values (org_b, grp_b, 'B event, not told', now()) returning id into v;
  perform set_config('fk.event_b_untold', v::text, true);
  v := current_setting('fk.event_b')::uuid;
  insert into public.event_questions (org_id, event_id, kind, prompt, position) values (org_b, v, 'choice', 'B meal', 1) returning id into v;
  perform set_config('fk.question_b', v::text, true);
  insert into public.event_question_choices (org_id, question_id, label, position) values (org_b, v, 'B chicken', 1) returning id into v;
  perform set_config('fk.choice_b', v::text, true);
  insert into public.lecture_series (org_id, group_id, name) values (org_b, grp_b, 'B series') returning id into v;
  perform set_config('fk.series_b', v::text, true);
  insert into public.family_units (org_id, family_name) values (org_b, 'B family') returning id into v;
  perform set_config('fk.family_b', v::text, true);
  insert into public.group_members (org_id, group_id, profile_id) values (org_b, grp_b, owner_b);
  insert into public.giving_funds (org_id, group_id, name, steward_id) values (org_b, grp_b, 'B fund', owner_b) returning id into v;
  perform set_config('fk.fund_b', v::text, true);
  insert into public.prayer_requests (org_id, group_id, author_id, body)
    values (org_b, grp_b, owner_b, 'B prayer') returning id into v;
  perform set_config('fk.request_b', v::text, true);
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_b, grp_b, 'B serving team', true) returning id into v;
  perform set_config('fk.group_b', v::text, true);
  insert into public.team_join_requests (org_id, team_id, profile_id) values (org_b, v, owner_b) returning id into v;
  perform set_config('fk.ask_b', v::text, true);
  insert into public.teams (org_id, group_id, name) values (org_a, current_setting('fk.grp_a')::uuid, 'A team') returning id into v;
  perform set_config('fk.team_a', v::text, true);
  insert into public.team_join_requests (org_id, team_id, profile_id) values (org_a, v, owner_a) returning id into v;
  perform set_config('fk.ask_a', v::text, true);
  insert into public.event_notices (org_id, group_id, author_id, request_id, action, scope, opened_xid)
    values (org_a, current_setting('fk.grp_a')::uuid, owner_a, gen_random_uuid(), 'delete', 'event', 1) returning id into v;
  perform set_config('fk.notice_a', v::text, true);
  insert into public.event_notices (org_id, group_id, author_id, request_id, action, scope, opened_xid)
    values (org_b, grp_b, owner_b, gen_random_uuid(), 'delete', 'event', 1) returning id into v;
  perform set_config('fk.notice_b', v::text, true);
end $$;

-- ── 1. Cross-org references are FK violations ──────────────────────────────

select throws_ok(
  $$ insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.event_b')::uuid,
             current_setting('fk.owner_a')::uuid, 'yes', current_date + 3) $$,
  '23503', null,
  'rsvps in org A cannot reference an org B event');

select throws_ok(
  format('insert into public.%I (org_id, %s) values (%L, %s)', t, cols, current_setting('fk.org_a'), vals),
  '23503', null, format('%s in org A cannot reference an org B %s', t, parent))
from (values
  ('event_questions', 'event_id, kind, prompt, position', format('%L, ''choice'', ''Q'', 2', current_setting('fk.event_b')), 'event'),
  ('event_question_choices', 'question_id, label, position', format('%L, ''C'', 2', current_setting('fk.question_b')), 'question'),
  ('event_messages', 'event_id, step, sent_for, ends_at, sender_id, request_id, choice, body',
    format('%L, 0, current_date, now(), %L, gen_random_uuid(), ''going'', ''m''', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'event'),
  ('event_message_readers', 'message_id, reader_id, is_own',
    format('%L, %L, true', current_setting('fk.message_b'), current_setting('fk.owner_a')), 'message'),
  ('event_invitations', 'event_id', format('%L', current_setting('fk.event_b_untold')), 'event'),
  ('event_items', 'event_id, group_id, name',
    format('%L, %L, ''i''', current_setting('fk.event_b'), current_setting('fk.grp_b')), 'event'),
  ('event_items', 'event_id, group_id, name, added_by',
    format('%L, %L, ''i'', %L', current_setting('fk.event_a'), current_setting('fk.grp_a'), current_setting('fk.owner_b')), 'person'),
  ('event_item_dates', 'item_id, event_id, group_id, occurrence_date, name, needed',
    format('%L, %L, %L, current_date, ''i'', 1', current_setting('fk.item_b'), current_setting('fk.event_b'), current_setting('fk.grp_b')), 'item'),
  ('event_item_signups', 'item_id, event_id, group_id, occurrence_date, profile_id',
    format('%L, %L, %L, current_date, %L', current_setting('fk.item_b'), current_setting('fk.event_b'), current_setting('fk.grp_b'), current_setting('fk.owner_a')), 'item'),
  ('event_item_signups', 'item_id, event_id, group_id, occurrence_date, profile_id',
    format('%L, %L, %L, current_date, %L', current_setting('fk.item_a'), current_setting('fk.event_a'), current_setting('fk.grp_a'), current_setting('fk.owner_b')), 'person'),
  ('event_item_signups', 'item_id, event_id, group_id, occurrence_date, family_id',
    format('%L, %L, %L, current_date, %L', current_setting('fk.item_a'), current_setting('fk.event_a'), current_setting('fk.grp_a'), current_setting('fk.family_b')), 'household'),
  ('event_item_notices', 'signup_id, recipient_id',
    format('%L, %L', current_setting('fk.signup_b'), current_setting('fk.owner_a')), 'sign-up'),
  ('event_item_notices', 'signup_id, recipient_id',
    format('%L, %L', current_setting('fk.signup_a'), current_setting('fk.owner_b')), 'person'),
  ('team_join_requests', 'team_id, profile_id',
    format('%L, %L', current_setting('fk.group_b'), current_setting('fk.owner_a')), 'team'),
  ('team_join_requests', 'team_id, profile_id',
    format('%L, %L', current_setting('fk.team_a'), current_setting('fk.owner_b')), 'person'),
  ('team_join_requests', 'team_id, profile_id, status, answered_at, answered_by',
    format('%L, %L, ''declined'', now(), %L', current_setting('fk.team_a'), current_setting('fk.owner_a'), current_setting('fk.owner_b')), 'answerer'),
  ('team_pages', 'team_id, about', format('%L, ''a''', current_setting('fk.group_b')), 'team'),
  ('team_page_items', 'team_id, kind, title, position',
    format('%L, ''pdf'', ''t'', 1', current_setting('fk.group_b')), 'team'),
  ('team_join_notices', 'request_id, kind, recipient_id',
    format('%L, ''asked'', %L', current_setting('fk.ask_b'), current_setting('fk.owner_a')), 'request'),
  ('team_join_notices', 'request_id, kind, recipient_id',
    format('%L, ''asked'', %L', current_setting('fk.ask_a'), current_setting('fk.owner_b')), 'person'),
  ('family_links', 'parent_id, child_id', format('%L, %L', current_setting('fk.owner_b'), current_setting('fk.owner_a')), 'parent'),
  ('family_links', 'parent_id, child_id', format('%L, %L', current_setting('fk.owner_a'), current_setting('fk.owner_b')), 'child'),
  ('family_link_requests', 'asker_id, asked_id, asked_is', format('%L, %L, ''child''', current_setting('fk.owner_b'), current_setting('fk.owner_a')), 'asker'),
  ('family_link_requests', 'asker_id, asked_id, asked_is', format('%L, %L, ''child''', current_setting('fk.owner_a'), current_setting('fk.owner_b')), 'person asked'),
  ('family_link_declines', 'asker_id, decliner_id', format('%L, %L', current_setting('fk.owner_b'), current_setting('fk.owner_a')), 'asker'),
  ('family_link_declines', 'asker_id, decliner_id', format('%L, %L', current_setting('fk.owner_a'), current_setting('fk.owner_b')), 'person who declined'),
  ('event_invitation_people', 'event_id, profile_id',
    format('%L, %L', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'invitation'),
  ('event_invitation_people', 'event_id, profile_id',
    format('%L, %L', current_setting('fk.event_a'), current_setting('fk.owner_b')), 'person'),
  ('event_answer_notes', 'event_id, occurrence_date, profile_id, note',
    format('%L, current_date, %L, ''n''', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'event'),
  ('event_short_answers', 'event_id, question_id, occurrence_date, profile_id, answer',
    format('%L, %L, current_date, %L, ''a''', current_setting('fk.event_b'), current_setting('fk.question_b'), current_setting('fk.owner_a')), 'question'),
  ('event_answer_food_needs', 'event_id, occurrence_date, profile_id, food_needs',
    format('%L, current_date, %L, ''f''', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'answer'),
  ('event_choice_answers', 'event_id, question_id, choice_id, occurrence_date, profile_id',
    format('%L, %L, %L, current_date, %L', current_setting('fk.event_b'), current_setting('fk.question_b'), current_setting('fk.choice_b'), current_setting('fk.owner_a')), 'choice'),
  ('event_others_choices', 'counts_id, question_id, choice_id, people',
    format('%L, %L, %L, 1', current_setting('fk.counts_a'), current_setting('fk.question_b'), current_setting('fk.choice_b')), 'choice'),
  ('event_removals', 'event_id, group_id, profile_id',
    format('%L, %L, %L', current_setting('fk.event_b'), current_setting('fk.grp_b'), current_setting('fk.owner_a')), 'event'),
  ('event_notices', 'event_id, group_id, author_id, request_id, action, scope, opened_xid',
    format('%L, %L, %L, gen_random_uuid(), ''change'', ''event'', 1', current_setting('fk.event_b'), current_setting('fk.grp_a'), current_setting('fk.owner_a')), 'event'),
  ('event_notices', 'group_id, author_id, request_id, action, scope, opened_xid',
    format('%L, %L, gen_random_uuid(), ''delete'', ''event'', 1', current_setting('fk.grp_b'), current_setting('fk.owner_a')), 'group'),
  ('event_notices', 'group_id, author_id, request_id, action, scope, opened_xid',
    format('%L, %L, gen_random_uuid(), ''delete'', ''event'', 1', current_setting('fk.grp_a'), current_setting('fk.owner_b')), 'author'),
  ('event_notice_dates', 'notice_id, event_id, occurrence_date, is_about',
    format('%L, %L, current_date, true', current_setting('fk.notice_a'), current_setting('fk.event_b')), 'event'),
  ('event_notice_readers', 'notice_id, profile_id, is_own',
    format('%L, %L, true', current_setting('fk.notice_b'), current_setting('fk.owner_a')), 'notice'),
  ('event_notice_readers', 'notice_id, profile_id, is_own',
    format('%L, %L, true', current_setting('fk.notice_a'), current_setting('fk.owner_b')), 'reader'),
  ('event_series_answers', 'event_id, group_id, profile_id, status',
    format('%L, %L, %L, ''yes''', current_setting('fk.event_b'), current_setting('fk.grp_b'), current_setting('fk.owner_a')), 'event'),
  ('event_series_food_needs', 'event_id, profile_id, food_needs',
    format('%L, %L, ''f''', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'answer'),
  ('event_series_choice_answers', 'event_id, question_id, choice_id, profile_id',
    format('%L, %L, %L, %L', current_setting('fk.event_b'), current_setting('fk.question_b'), current_setting('fk.choice_b'), current_setting('fk.owner_a')), 'choice'),
  ('event_series_counts', 'event_id, family_id',
    format('%L, %L', current_setting('fk.event_b'), current_setting('fk.family_b')), 'event'),
  ('event_series_others_choices', 'counts_id, question_id, choice_id, people',
    format('%L, %L, %L, 1', current_setting('fk.series_counts_a'), current_setting('fk.question_b'), current_setting('fk.choice_b')), 'choice'),
  ('event_series_notes', 'event_id, profile_id, note',
    format('%L, %L, ''n''', current_setting('fk.event_b'), current_setting('fk.owner_a')), 'event'),
  ('event_series_short_answers', 'event_id, question_id, profile_id, answer',
    format('%L, %L, %L, ''a''', current_setting('fk.event_b'), current_setting('fk.question_b'), current_setting('fk.owner_a')), 'question'),
  ('event_series_written_for', 'event_id, group_id, writer_id, profile_id',
    format('%L, %L, %L, %L', current_setting('fk.event_b'), current_setting('fk.grp_b'), current_setting('fk.owner_a'), current_setting('fk.owner_a')), 'event')
) as x (t, cols, vals, parent);

select lives_ok(
  format('insert into public.%I (org_id, counts_id, question_id, choice_id, people) values (%L, %L, %L, %L, 1)',
    t, current_setting('fk.org_a'), counts_id, current_setting('fk.question_a'), current_setting('fk.choice_a')),
  format('%s takes an org A choice', t))
from (values
  ('event_others_choices', current_setting('fk.counts_a')),
  ('event_series_others_choices', current_setting('fk.series_counts_a'))
) as x (t, counts_id);

select throws_ok(
  $$ insert into public.team_members (org_id, profile_id, team_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.owner_a')::uuid,
             current_setting('fk.group_b')::uuid) $$,
  '23503', null,
  'team_members in org A cannot reference an org B team');

select throws_ok(
  $$ insert into public.group_members (org_id, group_id, profile_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_b')::uuid,
             current_setting('fk.owner_a')::uuid) $$,
  '23503', null,
  'group_members in org A cannot reference an org B group');

select throws_ok(
  $$ insert into public.prayer_responses (org_id, group_id, request_id, profile_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid,
             current_setting('fk.request_b')::uuid, current_setting('fk.owner_a')::uuid) $$,
  '23503', null,
  'prayer_responses in org A cannot reference an org B request');

select throws_ok(
  $$ insert into public.family_members (org_id, family_id, first_name, relationship)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.family_b')::uuid,
             'intruder', 'child') $$,
  '23503', null,
  'family_members in org A cannot reference an org B household');

select throws_ok(
  $$ insert into public.giving_fund_methods (org_id, group_id, fund_id, method, custom_handle)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid,
             current_setting('fk.fund_b')::uuid, 'zelle', 'cross-org-handle') $$,
  '23503', null,
  'giving_fund_methods in org A cannot reference an org B fund');

select throws_ok(
  $$ insert into public.serving_signups (org_id, team_id, service_date, created_by)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.group_b')::uuid,
             current_date + 7, current_setting('fk.owner_a')::uuid) $$,
  '23503', null,
  'serving_signups in org A cannot reference an org B group');

select throws_ok(
  $$ insert into public.class_teachers (org_id, group_id, profile_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid,
             current_setting('fk.owner_b')::uuid) $$,
  '23503', null,
  'class_teachers in org A cannot reference an org B profile');

select throws_ok(
  $$ insert into public.events (org_id, group_id, title, start_time, calendar_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid, 'strayed', now(),
             current_setting('fk.calendar_b')::uuid) $$,
  '23503', null,
  'events in org A cannot be filed under an org B calendar');

select throws_ok(
  $$ insert into public.lectures (org_id, group_id, title, video_url, series_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid, 'strayed', 'https://example.test/v',
             current_setting('fk.series_b')::uuid) $$,
  '23503', null,
  'lectures in org A cannot be filed under an org B series');

select throws_ok(
  $$ update public.profiles
     set family_id = current_setting('fk.family_b')::uuid
     where id = current_setting('fk.owner_a')::uuid $$,
  '23503', null,
  'a profile in org A cannot be placed in an org B household');

-- The recipients guard fires first and would hide a weakened foreign key.
alter table public.giving_funds disable trigger giving_funds_keep_recipients_in_group;
select throws_ok(
  $$ insert into public.giving_funds (org_id, group_id, name, steward_id, co_steward_id)
     values (current_setting('fk.org_a')::uuid, current_setting('fk.grp_a')::uuid, 'strayed fund',
             current_setting('fk.owner_a')::uuid, current_setting('fk.owner_b')::uuid) $$,
  '23503', null,
  'giving_funds in org A cannot grant co-stewardship to an org B profile');
alter table public.giving_funds enable trigger giving_funds_keep_recipients_in_group;

-- ── 2. ON DELETE SET NULL (col): the FK column nulls, org_id survives ──────
-- The capability/entity relations only — see the coverage boundary in the
-- file header for the attribution relations this does not reach.
do $$
declare
  org_a uuid := current_setting('fk.org_a')::uuid;
  owner_a uuid := current_setting('fk.owner_a')::uuid;
  costeward_a uuid := current_setting('fk.costeward_a')::uuid;
  _family uuid; _fm uuid; _invite_token uuid; _ar uuid;
  _cal uuid; _event uuid; _series uuid; _lecture uuid;
  _signup uuid; _fund uuid; _group uuid;
  _grp uuid := current_setting('fk.grp_a')::uuid;
begin
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (org_a, _grp, 'A serving team', true) returning id into _group;

  -- 1. access_requests.invite_token ← family_invites.token
  insert into public.family_units (org_id, family_name) values (org_a, 'A family') returning id into _family;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (org_a, _family, 'A kid', 'other') returning id into _fm;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (org_a, _family, _fm, 'setnull-1@leak.example.test') returning token into _invite_token;
  insert into public.access_requests (org_id, name, email, status, invite_token)
    values (org_a, 'setnull 1', 'setnull-1@leak.example.test', 'pending', _invite_token)
    returning id into _ar;
  delete from public.family_invites where token = _invite_token;
  perform set_config('fk.sn1', (
    select (invite_token is null and org_id = org_a)::text
    from public.access_requests where id = _ar), true);

  -- 2. events.calendar_id ← event_calendars.id
  insert into public.event_calendars (org_id, group_id, name) values (org_a, _grp, 'doomed calendar') returning id into _cal;
  insert into public.events (org_id, group_id, title, start_time, calendar_id)
    values (org_a, _grp, 'orphaned event', now(), _cal) returning id into _event;
  delete from public.event_calendars where id = _cal;
  perform set_config('fk.sn2', (
    select (calendar_id is null and org_id = org_a)::text
    from public.events where id = _event), true);

  -- 3. lectures.series_id ← lecture_series.id
  insert into public.lecture_series (org_id, group_id, name) values (org_a, _grp, 'doomed series') returning id into _series;
  insert into public.lectures (org_id, group_id, title, video_url, series_id)
    values (org_a, _grp, 'orphaned lecture', 'https://example.test/v', _series) returning id into _lecture;
  delete from public.lecture_series where id = _series;
  perform set_config('fk.sn3', (
    select (series_id is null and org_id = org_a)::text
    from public.lectures where id = _lecture), true);

  -- 4 & 5. profiles.family_id and serving_signups.family_id ← family_units.id
  update public.profiles set family_id = _family where id = owner_a;
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by)
    values (org_a, _group, current_date + 14, _family, owner_a) returning id into _signup;
  delete from public.family_units where id = _family;
  perform set_config('fk.sn4', (
    select (family_id is null and org_id = org_a)::text
    from public.profiles where id = owner_a), true);
  perform set_config('fk.sn5', (
    select (family_id is null and org_id = org_a)::text
    from public.serving_signups where id = _signup), true);

  -- 6. giving_funds.co_steward_id ← profiles.id
  insert into public.group_members (org_id, group_id, profile_id)
    values (org_a, _grp, owner_a), (org_a, _grp, costeward_a) on conflict (group_id, profile_id) do nothing;
  insert into public.giving_funds (org_id, group_id, name, steward_id, co_steward_id)
    values (org_a, _grp, 'shared fund', owner_a, costeward_a) returning id into _fund;
  delete from public.profiles where id = costeward_a;
  perform set_config('fk.sn6', (
    select (co_steward_id is null and org_id = org_a)::text
    from public.giving_funds where id = _fund), true);
end $$;

select is(current_setting('fk.sn1'), 'true',
  'deleting a family invite nulls only access_requests.invite_token — org_id survives');
select is(current_setting('fk.sn2'), 'true',
  'deleting a calendar nulls only events.calendar_id — org_id survives');
select is(current_setting('fk.sn3'), 'true',
  'deleting a series nulls only lectures.series_id — org_id survives');
select is(current_setting('fk.sn4'), 'true',
  'deleting a household nulls only profiles.family_id — org_id survives');
select is(current_setting('fk.sn5'), 'true',
  'deleting a household nulls only serving_signups.family_id — org_id survives');
select is(current_setting('fk.sn6'), 'true',
  'deleting a co-steward profile nulls only giving_funds.co_steward_id — org_id survives');

select * from finish();
rollback;
