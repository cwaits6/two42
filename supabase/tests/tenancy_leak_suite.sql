-- Cross-tenant leak suite (CWA-9 / #211, Phase 2 — upgraded from the Phase 0
-- skeleton). Two orgs are provisioned for real via provision_organization(),
-- every org-owned table is seeded for BOTH orgs by seed_org_fixture(), and a
-- fixture-completeness gate fails the suite by name for any enumerated table
-- org B holds no rows in — a green run can never again be green-but-vacuous.
-- Then, as a member of org A, every table and every view must show zero
-- org B rows, headers must never widen scope, and cross-org writes must be
-- rejected.
--
-- Run locally (rollback-safe, never mutates the shared local stack):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/tenancy_leak_suite.sql
--
-- Runs in CI via `supabase test db` against an ephemeral, isolated Postgres.

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- seq keeps the TAP lines in order: an unordered read can return them out of
-- sequence, which fails the run even when every test passes.
create temporary table tenancy_leak_results (line text, seq bigint generated always as identity) on commit drop;

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- seed_org_fixture(): one row in EVERY org-owned table for the given org.
-- Created inside this transaction (rolls back with everything else). If a
-- future table gains org_id without being added here, the completeness gate
-- below fails for it — that is the point.
create function pg_temp.seed_org_fixture(_org uuid, _owner uuid, _tag text) returns void
language plpgsql as $$
declare
  _family uuid;
  _family_member uuid;
  _invite uuid;
  _invite_token uuid;
  _calendar uuid;
  _event uuid;
  _question uuid;
  _choice uuid;
  _series uuid;
  _fund uuid;
  _serving_group uuid;
  _kin uuid;
  _signup uuid;
  _request uuid;
  _group uuid;
  _group_member uuid;
  _label uuid;
  _invite_link uuid;
  _supper_rotation uuid;
  _supper_date uuid;
  _supper_party uuid;
  _supper_table uuid;
  _supper uuid;
  _announcement uuid;
  _comment uuid;
  _conversation uuid;
  _device uuid := gen_random_uuid();
  _message uuid;
  _report uuid := gen_random_uuid();
  _second uuid := gen_random_uuid();
begin
  -- provisioning already seeded: organizations, site_settings,
  -- access_requests (owner), and the owner's profiles row via signup.
  -- Groups and teams are org-defined (provisioning seeds none), so the
  -- fixture creates its own group, with the owner as its
  -- leader, a label attached to that membership, a serving team under it,
  -- and every group-owned content row — the rows the fixture-completeness
  -- gate counts.
  insert into public.groups (org_id, name)
    values (_org, _tag || ' group') returning id into _group;
  insert into public.group_members (org_id, group_id, profile_id, role)
    values (_org, _group, _owner, 'leader') returning id into _group_member;
  insert into public.group_labels (org_id, group_id, name)
    values (_org, _group, _tag || ' label') returning id into _label;
  insert into public.group_member_labels (org_id, group_id, group_member_id, label_id)
    values (_org, _group, _group_member, _label);
  insert into public.group_member_permissions (org_id, group_id, profile_id, permission, granted_by)
    values (_org, _group, _owner, 'calendar', _owner);
  insert into public.group_requests (org_id, requested_by, name)
    values (_org, _owner, _tag || ' group request');
  insert into public.group_join_requests (org_id, group_id, profile_id)
    values (_org, _group, _owner);
  insert into public.group_invites (org_id, group_id, created_by)
    values (_org, _group, _owner) returning id into _invite_link;
  insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, profile_id)
    values (_org, _invite_link, _group, _tag || '-use@leak.example.test', 'joined', _owner);
  insert into public.teams (org_id, group_id, name, is_serving_role)
    values (_org, _group, _tag || ' serving team', true) returning id into _serving_group;
  insert into public.team_permissions (org_id, team_id, group_id, permission, granted_by)
    values (_org, _serving_group, _group, 'calendar', _owner);

  insert into public.family_units (org_id, family_name)
    values (_org, _tag || ' family') returning id into _family;
  insert into public.family_members (org_id, family_id, first_name, relationship)
    values (_org, _family, _tag || ' kid', 'other') returning id into _family_member;
  insert into public.family_invites (org_id, family_id, family_member_id, invite_email)
    values (_org, _family, _family_member, _tag || '-invite@leak.example.test')
    returning id, token into _invite, _invite_token;
  update public.profiles set family_id = _family where id = _owner;

  -- second access request carrying the invite token (exercises the
  -- composite (invite_token, org_id) FK)
  insert into public.access_requests (org_id, name, email, status, invite_token)
    values (_org, _tag || ' requester', _tag || '-req@leak.example.test', 'pending', _invite_token);

  insert into public.announcements (org_id, group_id, title, content, is_published, author_id)
    values (_org, _group, _tag || ' announcement', 'body', true, _owner) returning id into _announcement;
  insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
    values (_org, _owner, 'ExponentPushToken[' || _tag || '-leak]', 'ios');
  insert into public.member_without_account_adds (org_id, group_id, first_name, last_name, created_by)
    values (_org, _group, _tag, 'Leak', _owner);
  insert into public.member_account_requests (org_id, kind, member_id, group_id, email, token_hash, expires_at)
    values (_org, 'invite', _owner, _group, _tag || '-member@leak.example.test',
            encode(extensions.digest(_tag || '-member-leak', 'sha256'), 'hex'), now() + interval '1 day');
  -- The announcement push record is service-role-only, like the reminders'.
  insert into public.announcement_push_sends (org_id, announcement_id)
    values (_org, _announcement);
  insert into public.announcement_reactions (org_id, announcement_id, profile_id, emoji)
    values (_org, _announcement, _owner, '👍');
  insert into public.announcement_comments (org_id, announcement_id, author_id, body)
    values (_org, _announcement, _owner, _tag || ' comment') returning id into _comment;
  insert into public.announcement_comment_push_sends (org_id, comment_id)
    values (_org, _comment);
  insert into public.queued_emails (org_id, profile_id, announcement_id, payload, idempotency_key, expires_at)
    values (_org, _owner, _announcement, '{}'::jsonb, _tag || '-queued-leak', now() + interval '1 day');
  insert into public.about_page (org_id, group_id, body)
    values (_org, _group, _tag || ' about');
  insert into public.group_settings (org_id, group_id, serving_link_mode)
    values (_org, _group, 'login');

  insert into public.event_calendars (org_id, group_id, name, created_by)
    values (_org, _group, _tag || ' calendar', _owner) returning id into _calendar;
  insert into public.events (org_id, group_id, title, start_time, calendar_id, created_by, chat_enabled)
    -- Noon UTC is the same date in the church's time zone; now() is not in the evening there.
    values (_org, _group, _tag || ' event', (current_date + 7 + time '12:00') at time zone 'utc', _calendar, _owner, true)
    returning id into _event;
  insert into public.event_hosts (org_id, event_id, group_id, profile_id)
    values (_org, _event, _group, _owner);
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (_org, _event, _owner, 'yes', current_date + 7);
  insert into public.event_answer_counts (org_id, event_id, occurrence_date, family_id, profile_id)
    select _org, _event, current_date + 7, p.family_id, case when p.family_id is null then p.id end
    from public.profiles p where p.id = _owner;
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
    values (_org, _event, 'choice', _tag || ' meal', 1) returning id into _question;
  insert into public.event_question_choices (org_id, question_id, label, position)
    values (_org, _question, _tag || ' chicken', 1) returning id into _choice;
  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
    values (_org, _event, _question, _choice, current_date + 7, _owner);
  insert into public.event_others_choices (org_id, counts_id, question_id, choice_id, people)
    select _org, c.id, _question, _choice, 1 from public.event_answer_counts c where c.event_id = _event;
  insert into public.event_questions (org_id, event_id, kind, prompt, position)
    values (_org, _event, 'short_answer', _tag || ' song', 2) returning id into _question;
  insert into public.event_short_answers (org_id, event_id, question_id, occurrence_date, profile_id, answer)
    values (_org, _event, _question, current_date + 7, _owner, _tag || ' answer');
  insert into public.event_answer_notes (org_id, event_id, occurrence_date, profile_id, note)
    values (_org, _event, current_date + 7, _owner, _tag || ' note');
  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
    values (_org, _event, current_date + 7, _owner, _tag || ' nuts');
  -- _question is the short answer by now.
  insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status)
    values (_org, _event, _group, _owner, 'yes');
  insert into public.event_removals (org_id, event_id, group_id, profile_id)
    values (_org, _event, _group, _owner);
  insert into public.event_notices (org_id, group_id, event_id, author_id, request_id, action, scope, note, opened_xid)
    values (_org, _group, _event, _owner, gen_random_uuid(), 'change', 'series', _tag || ' note', 1);
  insert into public.event_notice_dates (notice_id, org_id, event_id, occurrence_date, is_about)
    select n.id, _org, _event, current_date + 7, true from public.event_notices n where n.event_id = _event;
  insert into public.event_notice_readers (notice_id, org_id, profile_id, is_own, push)
    select n.id, _org, _owner, true, 'reached' from public.event_notices n where n.event_id = _event;
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
    values (_org, _event, _owner, _tag || ' nuts');
  insert into public.event_series_notes (org_id, event_id, profile_id, note)
    values (_org, _event, _owner, _tag || ' note');
  insert into public.event_series_short_answers (org_id, event_id, question_id, profile_id, answer)
    values (_org, _event, _question, _owner, _tag || ' answer');
  insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
    values (_org, _event, _group, _owner, _owner);
  insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
    select _org, _event, c.question_id, c.id, _owner from public.event_question_choices c where c.id = _choice;
  insert into public.event_series_counts (org_id, event_id, family_id, profile_id)
    select _org, _event, p.family_id, case when p.family_id is null then p.id end
    from public.profiles p where p.id = _owner;
  insert into public.event_series_others_choices (org_id, counts_id, question_id, choice_id, people)
    select _org, s.id, c.question_id, c.id, 1
    from public.event_series_counts s, public.event_question_choices c where s.event_id = _event and c.id = _choice;
  insert into public.calendar_subscription_tokens (org_id, user_id, token_hash, expires_at)
    values (_org, _owner, _tag || '-token-hash', now() + interval '30 days');

  insert into public.class_teachers (org_id, group_id, profile_id, title)
    values (_org, _group, _owner, 'Teacher');
  insert into public.feedback (org_id, profile_id, type, message)
    values (_org, _owner, 'idea', _tag || ' feedback');

  insert into public.giving_funds (org_id, group_id, name, steward_id, created_by)
    values (_org, _group, _tag || ' fund', _owner, _owner) returning id into _fund;
  -- custom_handle is NOT NULL (20260707000000_giving.sql) — omitting it
  -- aborts the whole suite with 23502 in CI, where the schema is built from
  -- the migrations rather than from the drifted shared local stack.
  insert into public.giving_fund_methods (org_id, group_id, fund_id, method, custom_handle)
    values (_org, _group, _fund, 'zelle', _tag || '-zelle');

  insert into public.lecture_series (org_id, group_id, name)
    values (_org, _group, _tag || ' series') returning id into _series;
  insert into public.lectures (org_id, group_id, title, video_url, series_id, created_by)
    values (_org, _group, _tag || ' lecture', 'https://example.test/v', _series, _owner);

  insert into public.prayer_requests (org_id, group_id, author_id, body)
    values (_org, _group, _owner, _tag || ' prayer');
  insert into public.prayer_responses (org_id, group_id, request_id, profile_id)
    select _org, _group, id, _owner from public.prayer_requests
      where org_id = _org and author_id = _owner limit 1;
  -- Service-role-only: sealed text the server writes, so the fixture writes it as postgres.
  insert into public.prayer_comments (id, org_id, request_id, writer_id, body_ciphertext)
    select gen_random_uuid(), _org, id, _owner, 'v1.k.a.b' from public.prayer_requests
      where org_id = _org and author_id = _owner limit 1;

  insert into public.team_members (org_id, profile_id, team_id)
    values (_org, _owner, _serving_group);
  -- A request to join a team that waits, with the notice it owes. The owner
  -- is already on the team; the fixture writes the rows as postgres.
  with asked as (
    insert into public.team_join_requests (org_id, team_id, profile_id)
    values (_org, _serving_group, _owner)
    returning id
  )
  insert into public.team_join_notices (org_id, request_id, kind, recipient_id)
  select _org, a.id, 'asked', _owner from asked a;
  -- A family link needs two people, and an org has only its owner here.
  insert into public.access_requests (org_id, name, email, status)
    values (_org, _tag, _tag || '-kin@leak.example.test', 'approved');
  insert into auth.users (id, email) values (gen_random_uuid(), _tag || '-kin@leak.example.test') returning id into _kin;
  insert into public.family_links (org_id, parent_id, child_id) values (_org, _owner, _kin);
  insert into public.family_link_declines (org_id, asker_id, decliner_id) values (_org, _owner, _kin);
  with asked as (
    insert into public.family_link_requests (org_id, asker_id, asked_id, asked_is)
    values (_org, _owner, _kin, 'child')
    returning id
  )
  insert into public.family_link_notices (org_id, kind, recipient_id, subject_id, request_id)
  select _org, 'asked', _kin, _owner, a.id from asked a;
  insert into public.team_pages (org_id, team_id, about) values (_org, _serving_group, _tag || ' about');
  insert into public.team_page_items (org_id, team_id, kind, title, url, position)
    values (_org, _serving_group, 'link', _tag || ' link', 'https://example.test/l', 1);
  insert into public.serving_team_settings (org_id, team_id, enabled)
    values (_org, _serving_group, true);
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by)
    values (_org, _serving_group, (current_date + (7 - extract(dow from current_date)::int)), _family, _owner)
    returning id into _signup;
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    values (_org, _signup, _owner);
  insert into public.serving_broadcasts (org_id, team_id, sent_by, subject, open_dates, note)
    values (_org, _serving_group, _owner, _tag || ' broadcast', array[current_date + 30], _tag || ' note');
  insert into public.org_email_domains (org_id, domain, resend_domain_id, status, dns_records)
    values (_org, _tag || '.mail.example.test', _tag || '-resend-id', 'pending', '[]'::jsonb);
  -- org_domains and org_domain_worker_events are retired but still present
  -- until the cleanup migration drops them; the suite discovers every
  -- org-owned table dynamically, so each still needs a fixture row here.
  insert into public.org_domains (org_id, domain, status)
    values (_org, _tag || '.domains.example.test', 'pending');
  -- Send-cap tables. Direct inserts as postgres —
  -- both tables are service-role-only (restrictive policy, no permissive
  -- arm), so the fixture writes them the same way the RPC/cap editor do.
  insert into public.org_email_usage (org_id, usage_date, sent_count)
    values (_org, (now() at time zone 'utc')::date, 3);
  insert into public.org_email_limits (org_id, daily_cap)
    values (_org, 250);
  -- Service-role-only the same way; the retired worker's outcome log.
  insert into public.org_domain_worker_events (org_id, domain, event)
    values (_org, _tag || '.domains.example.test', 'detached');
  -- The reminder sent record is service-role-only the same way.
  insert into public.serving_reminder_passes (org_id, team_id, send_date)
    values (_org, _serving_group, current_date);
  insert into public.serving_reminder_sends (org_id, team_id, send_date, profile_id)
    values (_org, _serving_group, current_date, _owner);
  insert into public.event_reminder_passes (org_id, event_id, occurrence_date)
    values (_org, _event, current_date);
  insert into public.event_reminder_sends (org_id, event_id, occurrence_date, profile_id)
    values (_org, _event, current_date, _owner);
  insert into public.event_spot_notices (org_id, event_id, occurrence_date, profile_id, recipient_id)
    values (_org, _event, current_date + 7, _owner, _owner);
  insert into public.event_answer_choices (org_id, event_id, profile_id, choice)
    values (_org, _event, _owner, 'daily');
  insert into public.event_answer_changes (org_id, event_id, occurrence_date, profile_id, save_id, changes)
    values (_org, _event, current_date + 7, _owner, gen_random_uuid(), jsonb_build_object(current_date + 7, '["none", "yes"]'::jsonb));
  insert into public.event_answer_tells (org_id, change_id, host_id, mode)
    select _org, c.id, _owner, 'daily' from public.event_answer_changes c where c.event_id = _event;
  insert into public.event_messages (org_id, event_id, step, sent_for, ends_at, sender_id, request_id, choice, body)
    values (_org, _event, 0, current_date, now(), _owner, gen_random_uuid(), 'everyone', _tag || ' message');
  insert into public.event_message_readers (org_id, message_id, reader_id, is_own)
    select _org, m.id, _owner, true from public.event_messages m where m.event_id = _event;
  insert into public.event_invitations (org_id, event_id, added_by) values (_org, _event, _owner);
  insert into public.event_invitation_people (org_id, event_id, profile_id) values (_org, _event, _owner);
  with item as (
    insert into public.event_items (org_id, group_id, event_id, name, needed, added_by)
    select _org, e.group_id, _event, _tag || ' item', 2, _owner from public.events e where e.id = _event
    returning id, group_id
  ), on_date as (
    insert into public.event_item_dates (item_id, org_id, group_id, event_id, occurrence_date, name, needed)
    select i.id, _org, i.group_id, _event, current_date + 7, _tag || ' item', 2 from item i
  ), signup as (
    insert into public.event_item_signups (org_id, group_id, event_id, item_id, occurrence_date, profile_id, signed_up_by)
    select _org, i.group_id, _event, i.id, current_date + 7, _owner, _owner from item i
    returning id
  )
  insert into public.event_item_notices (signup_id, org_id, recipient_id, host_id)
  select s.id, _org, _owner, _owner from signup s;
  insert into public.usage_counts (org_id, usage_date, kind, pattern, total)
    values (_org, current_date, 'view', '/dashboard', 1);
  -- A published Supper club rotation with one table, one supper and its reply.
  -- The reminder record is service-role-only, like the other reminders.
  insert into public.supper_rotations (org_id, group_id, title, format, status, starts_on, ends_on,
      repeat_kind, repeat_weeks, weekday, signup_closes_on)
    values (_org, _group, _tag || ' rotation', 'same_table_one_host', 'published', current_date, current_date + 60,
      'weeks', 4, 6, current_date)
    returning id into _supper_rotation;
  insert into public.supper_rotation_dates (org_id, rotation_id, group_id, starts_at)
    values (_org, _supper_rotation, _group, now() + interval '7 days') returning id into _supper_date;
  insert into public.supper_parties (org_id, rotation_id, group_id, can_host, seats)
    values (_org, _supper_rotation, _group, true, 6) returning id into _supper_party;
  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id)
    values (_org, _supper_party, _owner, _supper_rotation, _group);
  insert into public.supper_party_addresses (org_id, party_id, rotation_id, group_id, address_line1)
    values (_org, _supper_party, _supper_rotation, _group, _tag || ' lane');
  insert into public.supper_party_notes (org_id, party_id, rotation_id, group_id, food_notes)
    values (_org, _supper_party, _supper_rotation, _group, _tag || ' food notes');
  insert into public.supper_party_unavailable_dates (org_id, party_id, rotation_date_id, rotation_id, group_id)
    values (_org, _supper_party, _supper_date, _supper_rotation, _group);
  insert into public.supper_drafts (org_id, rotation_id, group_id, body)
    values (_org, _supper_rotation, _group, '{"tables": []}'::jsonb);
  insert into public.supper_tables (org_id, rotation_id, group_id, position)
    values (_org, _supper_rotation, _group, 1) returning id into _supper_table;
  insert into public.supper_seats (org_id, table_id, party_id, rotation_id, group_id)
    values (_org, _supper_table, _supper_party, _supper_rotation, _group);
  insert into public.suppers (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
    values (_org, _supper_rotation, _group, _supper_table, _supper_date, now() + interval '7 days', _supper_party)
    returning id into _supper;
  insert into public.supper_replies (org_id, supper_id, profile_id, status)
    values (_org, _supper, _owner, 'going');
  insert into public.supper_contributions (org_id, supper_id, party_id, rotation_id, group_id, table_id, item)
    values (_org, _supper, _supper_party, _supper_rotation, _group, _supper_table, 'Bread');
  insert into public.supper_feed_tokens (org_id, profile_id, token_hash, expires_at)
    values (_org, _owner, _tag || '-supper-token-hash', now() + interval '30 days');
  insert into public.supper_reminder_passes (org_id, supper_id, supper_date)
    values (_org, _supper, current_date);
  insert into public.supper_reminder_sends (org_id, supper_id, supper_date, profile_id)
    values (_org, _supper, current_date, _owner);
  -- Service-role-only: a sealed key and the links a church admin confirmed through the server.
  insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
    values (_org, 'rock', 'https://rock.' || _tag || '.example', 'k1.k.a.b', 'abcd', _owner);
  insert into public.records_person_links (org_id, connection_id, profile_id, external_person_id, linked_by)
    values (_org, (select connection_id from public.records_connections where org_id = _org), _owner, '1', _owner);
  insert into public.records_field_settings (org_id, field, mode, updated_by)
    values (_org, 'phone_mobile', 'member', _owner);
  insert into public.records_field_values (org_id, profile_id, field, state, church_value)
    values (_org, _owner, 'phone_mobile', 'records', '{"phone_mobile": "+15125550123"}');
  insert into public.records_person_state (org_id, profile_id, copied_at, notice_filled_at)
    values (_org, _owner, now(), now());
  insert into public.records_refresh_state (org_id, connection_id, cursor)
    values (_org, (select connection_id from public.records_connections where org_id = _org), '2026-11-20T10:00:00');
  insert into public.records_org_settings (org_id, suggest_children, updated_by)
    values (_org, true, _owner);
  insert into public.records_household_links (org_id, family_id, connection_id, external_family_id, confirmed_by)
    values (_org, _family, (select connection_id from public.records_connections where org_id = _org), '1', _owner);
  insert into public.records_household_values (org_id, family_id, field, state, church_value)
    values (_org, _family, 'address', 'records', '{"address_line1": "1 Leak St"}');
  insert into public.records_household_anniversary (org_id, family_id, connection_id, state, church_value)
    values (_org, _family, (select connection_id from public.records_connections where org_id = _org), 'cleared', '{}');
  insert into public.records_pending_person_clears (org_id, profile_id, field, connection_id)
    values (_org, _owner, 'birthday', (select connection_id from public.records_connections where org_id = _org));
  insert into public.records_pending_household_clears (org_id, family_id, field, connection_id)
    values (_org, _family, 'phone_home', (select connection_id from public.records_connections where org_id = _org));
  insert into public.records_household_suggestions (org_id, connection_id, external_family_id, target_family_id, people, ready)
    values (_org, (select connection_id from public.records_connections where org_id = _org), '2', _family, '[]', true);
  insert into public.records_child_suggestions (org_id, family_id, external_person_id, first_name, last_name)
    values (_org, _family, '3', _tag || ' child', 'Leak');
  insert into public.records_intake_settings (org_id, connection_id, key_ciphertext, key_hint, destination_id, destination_name, enabled_by)
    values (_org, (select connection_id from public.records_connections where org_id = _org), 'k1.k.c.d', 'efgh', '42', _tag || ' intake', _owner);
  insert into public.records_intake_requests (org_id, profile_id, state, finished_at)
    values (_org, _owner, 'sent', now());

  -- Messages. The group's chat was made with the group, and a row is refused
  -- while Messages is off. A block needs a second person. Written as postgres:
  -- clients write these tables only through definer functions.
  update public.organizations set messages_enabled = true where id = _org;
  select c.id into _conversation from public.conversations c where c.org_id = _org and c.group_id = _group;
  insert into public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    values (_org, _tag || ' second', _tag || '-second@leak.example.test', 'approved', 'member', now());
  insert into auth.users (id, email, raw_app_meta_data)
    values (_second, _tag || '-second@leak.example.test', jsonb_build_object('org_id', _org));
  insert into public.conversation_members (org_id, conversation_id, profile_id)
    values (_org, _conversation, _owner);
  insert into public.devices (id, org_id, profile_id, credential_key)
    values (_device, _org, _owner, convert_to(_tag || ' credential key', 'utf8'));
  insert into public.key_packages (org_id, device_id, key_package)
    values (_org, _device, convert_to(_tag || ' key package', 'utf8'));
  insert into public.mls_messages (org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
    values (_org, _conversation, 1, _device, 'application', 0, convert_to(_tag || ' sealed', 'utf8'))
    returning id into _message;
  insert into public.mls_message_senders (org_id, message_id, conversation_id, profile_id)
    values (_org, _message, _conversation, _owner);
  insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
    values (_org, _conversation, 'add', _second);
  insert into public.reported_messages (id, org_id, message_id, conversation_id, reporter_id, sender_profile_id, reported_text)
    values (_report, _org, _message, _conversation, _second, _owner, _tag || ' report');
  insert into public.reported_message_context (org_id, report_id, position, message_id, conversation_id, sender_profile_id, body)
    values (_org, _report, 1, _message, _conversation, _owner, _tag || ' earlier');
  insert into public.message_removals (org_id, message_id, conversation_id, removed_by)
    values (_org, _message, _conversation, _owner);
  insert into public.blocked_people (org_id, blocker_id, blocked_id)
    values (_org, _owner, _second);
  insert into public.content_reports (org_id, kind, target_id, reported_profile_id, reporter_id, copy_body)
    values (_org, 'profile', _owner, _owner, _second, _tag || ' reported profile');
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
    values (_org, 'message-photos', _org || '/messages/' || _conversation || '/gone.bin');
  insert into public.removed_device_sends (org_id, profile_id, sent)
    values (_org, _owner, 1);
  insert into public.messages_backups (org_id, profile_id, key_id, ciphertext, passkey_id, passkey_sealed_key)
    values (_org, _owner, gen_random_uuid(), convert_to(_tag || ' backup', 'utf8'), _tag, '\x01');
  insert into public.messages_backup_tries (org_id, profile_id)
    values (_org, _owner);
end;
$$;

do $$
declare
  org_a uuid;
  org_b uuid;
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
begin
  org_a := public.provision_organization('Leak Suite Org A', 'owner-a@leak.example.test');
  org_b := public.provision_organization('Leak Suite Org B', 'owner-b@leak.example.test');

  -- Owners sign up AFTER provisioning (the §5/§6 org-first contract):
  -- handle_new_user() resolves each into their org via the approved
  -- access_requests row provisioning created.
  insert into auth.users (id, email) values
    (owner_a, 'owner-a@leak.example.test'),
    (owner_b, 'owner-b@leak.example.test');

  perform pg_temp.seed_org_fixture(org_a, owner_a, 'org-a');
  perform pg_temp.seed_org_fixture(org_b, owner_b, 'org-b');

  -- Provisioning seeds no anon-readable setting any more, so the
  -- public-settings leak checks below need one per org to be meaningful.
  insert into public.site_settings (org_id, key, value, is_public) values
    (org_a, 'leak_suite_public', 'org-a', true),
    (org_b, 'leak_suite_public', 'org-b', true);

  perform set_config('leak_suite.org_a', org_a::text, true);
  perform set_config('leak_suite.org_b', org_b::text, true);
  perform set_config('leak_suite.owner_a', owner_a::text, true);
  perform set_config('leak_suite.owner_b', owner_b::text, true);
end $$;

-- Owner signups resolved into the right orgs (fail-closed signup worked).
insert into tenancy_leak_results
  select is(
    (select org_id from public.profiles where id = current_setting('leak_suite.owner_a')::uuid),
    current_setting('leak_suite.org_a')::uuid,
    'owner A''s signup resolved into org A via the provisioning access request'
  );
insert into tenancy_leak_results
  select is(
    (select role from public.profiles where id = current_setting('leak_suite.owner_a')::uuid),
    'admin',
    'owner A''s provisioning access request (approved_role = admin, CWA-11) made them the founding admin'
  );

-- ── Fixture-completeness gate (§9.1) ────────────────────────────────────────
-- Checked as postgres (RLS bypassed): org B must hold ≥ 1 row in every
-- org_id-bearing base table, or the isolation assertions below prove
-- nothing. Fails by table name.
do $$
declare
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  t text;
  n bigint;
begin
  for t in
    select c.table_name::text
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'org_id'
      and tb.table_type = 'BASE TABLE'
      -- Local-stack stray (mirrors schema_tenancy_lint.sql's
      -- tenancy_local_strays): exists on the shared local dev stack only,
      -- in no migration on this branch, so CI's migrations-built database
      -- (the actual gate) never contains it. Excluded here so the
      -- completeness gate stays meaningful on local runs too.
      and c.table_name <> 'payment_handles'
    order by 1
  loop
    execute format('select count(*) from public.%I where org_id = $1', t)
      into n using org_b;
    insert into tenancy_leak_results
      select ok(n >= 1, format('fixture completeness: org B holds %s row(s) in %s (suite is non-vacuous)', n, t));
  end loop;
end $$;

-- ── Read isolation: org A member sees zero org B rows, everywhere ───────────
do $$
declare
  org_a uuid := current_setting('leak_suite.org_a')::uuid;
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  tables text[] := '{}';
  own_counts bigint[] := '{}';
  cross_counts bigint[] := '{}';
  errors text[] := '{}';
  error_states text[] := '{}';
  views text[] := array['profiles_directory', 'families_directory', 'families_directory_full', 'prayer_wall'];
  view_cross bigint[] := '{}';
  view_errors text[] := '{}';
  org_b_visible_count bigint;
  profiles_recursion_error text := null;
  owner_b uuid := current_setting('leak_suite.owner_b')::uuid;
  team_a uuid;
  team_b uuid;
  admin_email_ids uuid[];
  admin_emails_own bigint;
  admin_emails_cross bigint;
  directory_email_own text;
  directory_email_cross text;
  team_count_own integer;
  team_count_cross integer;
  team_note_own bigint;
  team_note_cross bigint;
  choices_cross_written bigint;
  email_fn_error text := null;
  own_c bigint; cross_c bigint;
  t text;
  i int;
begin
  select id into team_a from public.teams where org_id = org_a;
  select id into team_b from public.teams where org_id = org_b;

  select coalesce(array_agg(c.table_name::text order by c.table_name), '{}')
    into tables
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'org_id'
      and tb.table_type = 'BASE TABLE';

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);

  foreach t in array tables loop
    begin
      execute format('select count(*) filter (where org_id = $1), count(*) filter (where org_id = $2) from public.%I', t)
        into own_c, cross_c using org_a, org_b;
      own_counts := own_counts || own_c;
      cross_counts := cross_counts || cross_c;
      errors := errors || null::text;
      error_states := error_states || null::text;
    exception when others then
      own_counts := own_counts || null::bigint;
      cross_counts := cross_counts || null::bigint;
      errors := errors || sqlerrm;
      error_states := error_states || sqlstate;
    end;
  end loop;

  foreach t in array views loop
    begin
      execute format('select count(*) from public.%I where org_id = $1', t)
        into cross_c using org_b;
      view_cross := view_cross || cross_c;
      view_errors := view_errors || null::text;
    exception when others then
      view_cross := view_cross || null::bigint;
      view_errors := view_errors || sqlerrm;
    end;
  end loop;

  -- organizations has no org_id column; check it directly.
  select count(*) into org_b_visible_count
    from public.organizations where id = org_b;

  -- Regression guard for 20260715000000_fix_profiles_update_recursion:
  -- app_current_org_id() reads profiles inside profiles RLS. SECURITY
  -- DEFINER must keep that from recursing.
  begin
    perform count(*) from public.profiles;
  exception when others then
    profiles_recursion_error := sqlerrm;
  end;

  -- The address helpers are security definer, so no row policy stands
  -- between them and org B: the org check in each body is the boundary.
  begin
    select array_agg(e.profile_id) into admin_email_ids from public.admin_member_emails() e;
    directory_email_own := public.profile_directory_email(owner_a);
    directory_email_cross := public.profile_directory_email(owner_b);
    team_count_own := public.serving_team_email_count(team_a);
    team_count_cross := public.serving_team_email_count(team_b);
    select count(*) into team_note_own from public.serving_team_note(team_a);
    select count(*) into team_note_cross from public.serving_team_note(team_b);
    update public.notification_choices set push_serving = false, push_supper_club = false where org_id = org_b;
    get diagnostics choices_cross_written = row_count;
  exception when others then
    email_fn_error := sqlerrm;
  end;

  reset role;

  -- Counted as postgres: under RLS org B's profiles would be invisible and
  -- the cross count vacuously zero.
  select count(*) filter (where p.org_id = org_a), count(*) filter (where p.org_id <> org_a)
    into admin_emails_own, admin_emails_cross
    from public.profiles p where p.id = any (admin_email_ids);

  for i in 1 .. array_length(tables, 1) loop
    if error_states[i] = '42501'
       and tables[i] in ('org_email_usage', 'org_email_limits', 'org_domain_worker_events',
                         'serving_reminder_passes', 'serving_reminder_sends',
                         'event_reminder_passes', 'event_reminder_sends', 'event_notices', 'event_notice_dates', 'event_notice_readers', 'prayer_comments',
                         'records_connections', 'records_person_links', 'records_refresh_state',
                         'records_household_links', 'records_household_suggestions',
                         'records_intake_settings', 'records_intake_requests',
                         'records_pending_person_clears', 'records_pending_household_clears',
                         'supper_reminder_passes', 'supper_reminder_sends',
                         'announcement_push_sends', 'announcement_comment_push_sends',
                         'member_account_requests', 'queued_emails',
                         'key_packages', 'storage_cleanup_pending', 'removed_device_sends',
                         'mls_message_senders', 'messages_backup_tries', 'event_spot_notices',
                         'event_chat_people', 'event_answer_changes', 'event_answer_tells',
                         'event_messages', 'event_message_readers',
                         'event_invitations', 'event_invitation_people',
                         'group_member_since', 'account_dates',
                         'event_items', 'event_item_dates', 'event_item_signups',
                         'event_item_notices', 'team_join_notices',
                         'family_links', 'family_link_requests', 'family_link_declines',
                         'family_link_notices') then
      -- Service-role-only tables (restrictive policy, ALL privileges
      -- revoked — org_email_usage / org_email_limits /
      -- org_domain_worker_events / serving_reminder_passes /
      -- serving_reminder_sends / event_reminder_passes /
      -- event_reminder_sends / event_notices / event_notice_dates /
      -- event_notice_readers / prayer_comments / records_connections /
      -- records_person_links / records_refresh_state / records_household_links /
      -- records_household_suggestions / records_intake_settings /
      -- records_intake_requests / records_pending_person_clears /
      -- records_pending_household_clears / supper_reminder_passes /
      -- supper_reminder_sends / announcement_push_sends /
      -- announcement_comment_push_sends / member_account_requests /
      -- queued_emails / key_packages / storage_cleanup_pending /
      -- removed_device_sends / mls_message_senders /
      -- messages_backup_tries / event_spot_notices / event_chat_people /
      -- event_answer_changes / event_answer_tells / event_messages /
      -- event_message_readers / event_invitations /
      -- event_invitation_people / group_member_since /
      -- account_dates / event_items / event_item_dates /
      -- event_item_signups / event_item_notices /
      -- team_join_notices / family_links / family_link_requests /
      -- family_link_declines / family_link_notices): a privilege denial is the intended,
      -- stronger-than-row-filtering isolation outcome, not a broken check.
      -- Scoped to exactly those tables so a normal tenant table losing
      -- authenticated read access still fails.
      insert into tenancy_leak_results
        select ok(true, format('org A member cannot read %s at all (42501 — service-role-only table)', tables[i]));
    elsif errors[i] is not null then
      insert into tenancy_leak_results
        select fail(format('org A member check errored on %s: %s', tables[i], errors[i]));
    else
      insert into tenancy_leak_results
        select ok(cross_counts[i] = 0, format('org A member cannot read org B rows from %s', tables[i]));
    end if;
  end loop;

  -- Non-vacuous on the member side too: the org A member must still see
  -- their own org's rows on the core member surfaces (a rewrite that
  -- blanked everything would pass every zero-count check above).
  insert into tenancy_leak_results
    select ok(own_counts[array_position(tables, 'profiles')] >= 1, 'org A member still sees own-org profiles');
  insert into tenancy_leak_results
    select ok(own_counts[array_position(tables, 'events')] >= 1, 'org A member still sees own-org events');
  insert into tenancy_leak_results
    select ok(own_counts[array_position(tables, 'site_settings')] >= 1, 'org A member still sees own-org site_settings');
  insert into tenancy_leak_results
    select ok(own_counts[array_position(tables, 'prayer_requests')] >= 1, 'org A member still sees own-org prayer_requests');
  -- Every Messages policy asks can_read_conversation(), so one table that
  -- still shows the member their own rows covers the function for all of them.
  insert into tenancy_leak_results
    select ok(own_counts[array_position(tables, 'mls_messages')] >= 1, 'org A member still sees own-org mls_messages');

  for i in 1 .. array_length(views, 1) loop
    if view_errors[i] is not null then
      insert into tenancy_leak_results
        select fail(format('org A member view check errored on %s: %s', views[i], view_errors[i]));
    else
      insert into tenancy_leak_results
        select ok(view_cross[i] = 0, format('org A member cannot read org B rows through view %s', views[i]));
    end if;
  end loop;

  insert into tenancy_leak_results
    select ok(org_b_visible_count = 0, 'org A member cannot read org B''s organizations row');

  if email_fn_error is not null then
    insert into tenancy_leak_results
      select fail('org A church admin address helper check errored: ' || email_fn_error);
  else
    insert into tenancy_leak_results
      select ok(admin_emails_own >= 1, 'org A church admin reads own-org addresses from admin_member_emails()');
    insert into tenancy_leak_results
      select ok(admin_emails_cross = 0, 'org A church admin reads no org B address from admin_member_emails()');
    insert into tenancy_leak_results
      select ok(directory_email_own is not null, 'org A church admin reads an own-org address from profile_directory_email()');
    insert into tenancy_leak_results
      select ok(directory_email_cross is null, 'org A church admin reads no org B address from profile_directory_email()');
    insert into tenancy_leak_results
      select ok(team_count_own >= 1, 'org A group leader gets a count from serving_team_email_count() for an own-org team');
    insert into tenancy_leak_results
      select ok(team_count_cross is null, 'org A group leader gets no count from serving_team_email_count() for an org B team');
    insert into tenancy_leak_results
      select ok(team_note_own = 1, 'org A team member reads the note of an own-org team from serving_team_note()');
    insert into tenancy_leak_results
      select ok(team_note_cross = 0, 'org A team member reads no note of an org B team from serving_team_note()');
    insert into tenancy_leak_results
      select ok(choices_cross_written = 0, 'org A member turns off no serving or Supper club push choice in org B');
    insert into tenancy_leak_results
      select ok(
        (select bool_and(push_serving and push_supper_club) from public.notification_choices where org_id = org_b),
        'and org B''s push choices are as they were');
  end if;

  insert into tenancy_leak_results
    select ok(profiles_recursion_error is null,
      coalesce('profiles SELECT does not recurse — got: ' || profiles_recursion_error,
               'profiles SELECT does not recurse through app_current_org_id()'));
end $$;

-- ── Anonymous resolution ────────────────────────────────────────────────────
-- No header names an org any more: an anonymous caller resolves NULL and
-- reads nothing, and a member sending another org's header still reads
-- only their own org.
do $$
declare
  org_a uuid := current_setting('leak_suite.org_a')::uuid;
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  anon_with_header bigint;
  anon_none bigint;
  member_spoof bigint;
  member_spoof_own bigint;
begin
  -- jwt claims are cleared explicitly — set_config(..., true) persists for
  -- the whole transaction, so the previous block's principal would
  -- otherwise leak into these "anonymous" checks.
  set local role anon;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', json_build_object('x-two42-org', 'leak-suite-org-a')::text, true);
  select count(*) into anon_with_header from public.site_settings;
  reset role;

  set local role anon;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '{}', true);
  select count(*) into anon_none from public.site_settings;
  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  perform set_config('request.headers', json_build_object('x-two42-org', 'leak-suite-org-b')::text, true);
  select count(*) into member_spoof from public.site_settings where org_id = org_b;
  select count(*) into member_spoof_own from public.site_settings where org_id = org_a;
  reset role;

  insert into tenancy_leak_results
    select ok(anon_with_header = 0, 'anon with an x-two42-org header still reads nothing (no header path remains)');
  insert into tenancy_leak_results
    select ok(anon_none = 0, 'anon with no header reads nothing (fail-closed)');
  insert into tenancy_leak_results
    select ok(member_spoof = 0, 'org A member sending x-two42-org: org-b still reads zero org B rows');
  insert into tenancy_leak_results
    select ok(member_spoof_own >= 1, 'org A member sending org B header still reads their own org');
end $$;

-- ── app_request_org_id() never raises on any GUC state ──────────────────────
-- The helper is called from the USING and WITH CHECK of every restrictive
-- policy, so if it raised, every query against every org-owned table would
-- error for that connection — a total outage, not a leak. It no longer
-- reads request.headers at all; this pins that no GUC value can make it
-- raise or resolve an org.
do $$
declare
  empty_result text;
  unset_result text;
  garbage_result text;
  anon_rows text;
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  begin
    empty_result := coalesce((select public.app_request_org_id())::text, 'null');
  exception when others then
    empty_result := 'raised ' || sqlstate;
  end;

  perform set_config('request.headers', '{}', true);
  begin
    unset_result := coalesce((select public.app_request_org_id())::text, 'null');
  exception when others then
    unset_result := 'raised ' || sqlstate;
  end;

  perform set_config('request.headers', 'not json at all', true);
  begin
    garbage_result := coalesce((select public.app_request_org_id())::text, 'null');
  exception when others then
    garbage_result := 'raised ' || sqlstate;
  end;

  perform set_config('request.headers', '', true);
  set local role anon;
  begin
    anon_rows := (select count(*) from public.site_settings)::text;
  exception when others then
    anon_rows := 'raised ' || sqlstate;
  end;
  reset role;

  perform set_config('leak_suite.guc_empty', empty_result, true);
  perform set_config('leak_suite.guc_unset', unset_result, true);
  perform set_config('leak_suite.guc_garbage', garbage_result, true);
  perform set_config('leak_suite.guc_anon_rows', anon_rows, true);
end $$;

insert into tenancy_leak_results
  select is(current_setting('leak_suite.guc_empty'), 'null',
    'app_request_org_id() returns NULL for an empty request.headers GUC');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.guc_unset'), 'null',
    'app_request_org_id() returns NULL when request.headers carries no x-two42-org');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.guc_garbage'), 'null',
    'app_request_org_id() returns NULL on non-JSON request.headers (it never reads the header)');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.guc_anon_rows'), '0',
    'an anon read under an empty request.headers GUC returns 0 rows rather than erroring');

-- ── Write isolation (§9.3) ──────────────────────────────────────────────────
do $$
declare
  org_a uuid := current_setting('leak_suite.org_a')::uuid;
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  insert_err text := null;
  retag_err text := null;
  update_b_count int := -1;
  delete_b_count int := -1;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  perform set_config('request.headers', '{}', true);

  -- INSERT tagged into org B → rejected by the restrictive WITH CHECK
  begin
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (org_b, (select id from public.events where org_id = org_b limit 1), owner_a, 'yes', current_date + 8);
  exception when others then
    insert_err := sqlstate;
  end;

  -- Re-tagging an own row's org_id A → B → rejected
  begin
    update public.rsvps set org_id = org_b
    where user_id = owner_a and org_id = org_a;
  exception when others then
    retag_err := sqlstate;
  end;

  -- UPDATE / DELETE targeting a B row by id → 0 rows affected
  with u as (
    update public.rsvps set status = 'no'
    where org_id = org_b returning 1
  ) select count(*) into update_b_count from u;
  with d as (
    delete from public.rsvps
    where org_id = org_b returning 1
  ) select count(*) into delete_b_count from d;

  reset role;

  insert into tenancy_leak_results
    select is(insert_err, '42501', 'INSERT into own table tagged org B is rejected (RLS 42501)');
  insert into tenancy_leak_results
    select is(retag_err, '42501', 'UPDATE re-tagging own row''s org_id to org B is rejected (RLS 42501)');
  insert into tenancy_leak_results
    select is(update_b_count, 0, 'UPDATE targeting org B rows affects 0 rows');
  insert into tenancy_leak_results
    select is(delete_b_count, 0, 'DELETE targeting org B rows affects 0 rows');
end $$;

-- ── Replies by date: rsvp_set() ─────────────────────────────────────────────
-- SECURITY INVOKER, so another church's event is invisible to it: a save or
-- a clear on it changes none of that church's replies.
do $$
declare
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  event_b uuid;
  day_b date;
  before_b int;
  set_err text := null;
  clear_err text := null;
begin
  select e.id, (e.start_time at time zone o.timezone)::date into event_b, day_b
  from public.events e join public.organizations o on o.id = e.org_id
  where e.org_id = org_b limit 1;
  select count(*) into before_b from public.rsvps where org_id = org_b;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  perform set_config('request.headers', '{}', true);
  begin
    perform public.rsvp_set(event_b, day_b, 'yes');
  exception when others then
    set_err := sqlstate;
  end;
  begin
    perform public.rsvp_set(event_b, day_b);
  exception when others then
    clear_err := sqlstate;
  end;
  reset role;

  insert into tenancy_leak_results
    select is(set_err, '42501', 'rsvp_set on an org B event is rejected (42501)');
  insert into tenancy_leak_results
    select is(clear_err, '42501', 'and so is a clear of it (42501)');
  insert into tenancy_leak_results
    select is((select count(*)::int from public.rsvps where org_id = org_b), before_b,
      'and org B''s replies are unchanged');
  insert into tenancy_leak_results
    select ok(not has_function_privilege('anon', 'public.rsvp_set(uuid, date, text)', 'execute'),
      'anon cannot run rsvp_set');
end $$;

-- ── Replies for a household: rsvp_set_for() ─────────────────────────────────
-- SECURITY DEFINER, so its own checks are the boundary: another church's
-- event, and another church's person on an event of the caller's own.
do $$
declare
  org_a uuid := current_setting('leak_suite.org_a')::uuid;
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  owner_b uuid := current_setting('leak_suite.owner_b')::uuid;
  event_a uuid;
  event_b uuid;
  day_b date;
  before_b text;
  event_err text := null;
  clear_err text := null;
  person_err text := null;
begin
  -- An event owner_a can save on, so only the person named is at fault.
  select e.id into event_a from public.events e
  join public.group_members gm on gm.group_id = e.group_id and gm.profile_id = owner_a
  where e.org_id = org_a and e.series_id is null limit 1;
  select r.event_id, r.occurrence_date into event_b, day_b from public.rsvps r where r.org_id = org_b limit 1;
  select string_agg(r.id || r.status, ',' order by r.id) into before_b from public.rsvps r where r.org_id = org_b;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  perform set_config('request.headers', '{}', true);
  perform public.rsvp_set_for(event_a, '2031-11-02', array[owner_a], 'yes');
  begin
    perform public.rsvp_set_for(event_b, '2031-11-02', array[owner_a], 'no');
  exception when others then
    event_err := sqlstate;
  end;
  begin
    perform public.rsvp_set_for(event_b, day_b, array[owner_b]);
  exception when others then
    clear_err := sqlstate;
  end;
  begin
    perform public.rsvp_set_for(event_a, '2031-11-02', array[owner_a, owner_b], 'no');
  exception when others then
    person_err := sqlstate;
  end;
  reset role;

  insert into tenancy_leak_results
    select is(event_err, '42501', 'rsvp_set_for on an org B event is rejected (42501)');
  insert into tenancy_leak_results
    select is(clear_err, '42501', 'and so is a clear of an org B person''s reply (42501)');
  insert into tenancy_leak_results
    select is(person_err, '42501', 'rsvp_set_for naming an org B person on an org A event is rejected (42501)');
  insert into tenancy_leak_results
    select is((select status from public.rsvps where event_id = event_a and user_id = owner_a and occurrence_date = '2031-11-02'),
      'yes', 'and the org A person named with them keeps their reply');
  insert into tenancy_leak_results
    select is((select string_agg(r.id || r.status, ',' order by r.id) from public.rsvps r where r.org_id = org_b), before_b,
      'and org B''s replies are unchanged');
end $$;

-- ── Head counts: event_answer_counts and event_head_count_totals() ──────────
-- The totals read bypasses row security, so its own org check is the boundary.
do $$
declare
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  owner_b uuid := current_setting('leak_suite.owner_b')::uuid;
  event_b uuid;
  day_b date;
  seen_sets int;
  seen_totals int;
  own_totals int;
  save_err text := null;
begin
  select c.event_id, c.occurrence_date into event_b, day_b
  from public.event_answer_counts c where c.org_id = org_b limit 1;
  update public.events set ask_head_counts = true where id = event_b;

  set local role authenticated;
  perform set_config('request.headers', '{}', true);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_b)::text, true);
  select count(*) into own_totals from public.event_head_count_totals(event_b, day_b);
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  select count(*) into seen_sets from public.event_answer_counts where org_id = org_b;
  select count(*) into seen_totals from public.event_head_count_totals(event_b, day_b);
  begin
    perform public.rsvp_set_for(event_b, day_b, array[owner_a], 'yes', '0', '0', '0');
  exception when others then
    save_err := sqlstate;
  end;
  reset role;

  insert into tenancy_leak_results
    select is(own_totals, 1, 'positive control: org B''s owner reads the totals of an org B event');
  insert into tenancy_leak_results
    select is(seen_sets, 0, 'org A reads none of org B''s head counts');
  insert into tenancy_leak_results
    select is(seen_totals, 0, 'and gets no totals for an org B event');
  insert into tenancy_leak_results
    select is(save_err, '42501', 'and cannot save counts on one (42501)');
end $$;

-- ── What is said with an answer ─────────────────────────────────────────────
-- Each of these bypasses row security, so its own org check is the boundary.
do $$
declare
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  owner_b uuid := current_setting('leak_suite.owner_b')::uuid;
  event_b uuid;
  day_b date;
  who text;
  person uuid;
  seen int[];
  save_err text := null;
  ask_err text := null;
begin
  select n.event_id, n.occurrence_date into event_b, day_b
  from public.event_answer_notes n where n.org_id = org_b limit 1;
  update public.events set ask_food_needs = true, ask_head_counts = true, allow_others = true where id = event_b;

  foreach who in array array['owner_b', 'owner_a'] loop
    person := case who when 'owner_a' then owner_a else owner_b end;
    set local role authenticated;
    perform set_config('request.headers', '{}', true);
    perform set_config('request.jwt.claims', json_build_object('sub', person)::text, true);
    seen := array[
      (select count(*) from public.event_choice_totals(event_b, day_b)),
      (select count(*) from public.event_food_needs(event_b, day_b)),
      (select count(*) from public.event_attendee_choices(event_b, day_b)),
      cardinality(public.event_answered_questions(event_b))];
    reset role;
    insert into tenancy_leak_results
      select is(seen, case who when 'owner_a' then array[0, 0, 0, 0] else array[1, 1, 1, 2] end,
        case who when 'owner_a' then 'org A gets no totals, food needs, others'' choices or answered questions of an org B event'
                 else 'positive control: org B''s owner reads all four' end);
  end loop;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  begin
    perform public.rsvp_answer_set(event_b, day_b, array[owner_a], 'no', 'hello');
  exception when others then
    save_err := sqlstate;
  end;
  begin
    perform public.event_questions_save(event_b, '[]', '[]');
  exception when others then
    ask_err := sqlstate;
  end;
  reset role;
  insert into tenancy_leak_results
    select is(save_err, '42501', 'rsvp_answer_set on an org B event is rejected (42501)');
  insert into tenancy_leak_results
    select is(ask_err, '42501', 'and so is changing what it asks (42501)');
end $$;

-- ── Spots and the waiting list ──────────────────────────────────────────────
-- Each of these bypasses row security, so its own org check is the boundary.
do $$
declare
  org_a uuid := current_setting('leak_suite.org_a')::uuid;
  org_b uuid := current_setting('leak_suite.org_b')::uuid;
  owner_a uuid := current_setting('leak_suite.owner_a')::uuid;
  owner_b uuid := current_setting('leak_suite.owner_b')::uuid;
  event_b uuid;
  day_b date;
  grp_b uuid;
  waiter uuid := gen_random_uuid();
  who text;
  person uuid;
  seen int[];
  lock_err text := null;
  claimed int;
begin
  select r.event_id, r.occurrence_date into event_b, day_b
  from public.rsvps r where r.org_id = org_b limit 1;
  update public.events set spot_limit = 1 where id = event_b returning group_id into grp_b;
  insert into public.access_requests (org_id, name, email, status)
    values (org_b, 'waiter', 'waiter@leak.example.test', 'approved');
  insert into auth.users (id, email) values (waiter, 'waiter@leak.example.test');
  update public.profiles set family_id = (select family_id from public.profiles where id = owner_b) where id = waiter;
  insert into public.group_members (org_id, group_id, profile_id) values (org_b, grp_b, waiter)
    on conflict on constraint group_members_group_profile_key do nothing;
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    values (org_b, event_b, waiter, 'yes', day_b);

  foreach who in array array['owner_b', 'owner_a'] loop
    person := case who when 'owner_a' then owner_a else owner_b end;
    set local role authenticated;
    perform set_config('request.headers', '{}', true);
    perform set_config('request.jwt.claims', json_build_object('sub', person)::text, true);
    seen := array[
      (select count(*) from public.event_spots(array[event_b], day_b, day_b)),
      (select count(*) from public.my_waiting_positions(array[event_b]))];
    reset role;
    insert into tenancy_leak_results
      select is(seen, case who when 'owner_a' then array[0, 0] else array[1, 1] end,
        case who when 'owner_a' then 'org A reads no spots or positions of an org B event'
                 else 'positive control: org B''s owner reads both' end);
  end loop;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  begin
    perform public.event_answers_lock(event_b, day_b, array[owner_b]);
  exception when others then
    lock_err := sqlstate;
  end;
  reset role;
  insert into tenancy_leak_results
    select is(lock_err, '42501', 'and cannot hold one of its dates (42501)');

  set local role service_role;
  select count(*) into claimed from public.event_spot_notices_claim(org_a) c where c.event_id = event_b;
  reset role;
  insert into tenancy_leak_results
    select is(claimed, 0, 'org A''s notice run claims nothing of org B');

  perform set_config('request.jwt.claims', json_build_object('sub', owner_a)::text, true);
  set local role authenticated;
  begin
    perform public.event_answer_choice_set(event_b, 'off');
    lock_err := null;
  exception when others then
    lock_err := sqlstate;
  end;
  reset role;
  insert into tenancy_leak_results
    select is(lock_err, '42501', 'org A cannot choose when org B''s hosts are told about answers (42501)');

  set local role service_role;
  select count(*) into claimed from public.event_answer_claim(org_a, 'daily', now() + interval '1 second', 100) c where c.host_id = owner_b;
  reset role;
  insert into tenancy_leak_results
    select is(claimed, 0, 'org A''s run about answers claims nothing of org B');
end $$;

-- ── Anon write isolation: no public write path remains ──────────────────────
-- access_requests used to be the one table anon could INSERT into, through
-- the slug join form. That policy is gone: a household invite files its
-- request through a token-anchored route on the service client, and an
-- anonymous insert fails whatever org it names and whatever header it sends.
do $$
declare
  match_err text := null;
  other_err text := null;
  approved_err text := null;
  none_err text := null;
begin
  set local role anon;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', json_build_object('x-two42-org', 'leak-suite-org-a')::text, true);
  begin
    insert into public.access_requests (org_id, name, email, status)
    values (current_setting('leak_suite.org_a')::uuid, 'anon joiner',
            'anon-join@leak.example.test', 'pending');
  exception when others then
    match_err := sqlstate;
  end;

  begin
    insert into public.access_requests (org_id, name, email, status)
    values (current_setting('leak_suite.org_b')::uuid, 'anon intruder',
            'anon-intruder@leak.example.test', 'pending');
  exception when others then
    other_err := sqlstate;
  end;

  -- status = 'approved' is the signup trust anchor (handle_new_user() mints
  -- a member profile from it), so this one matters most.
  begin
    insert into public.access_requests (org_id, name, email, status)
    values (current_setting('leak_suite.org_a')::uuid, 'anon self-approver',
            'anon-self-approve@leak.example.test', 'approved');
  exception when others then
    approved_err := sqlstate;
  end;

  perform set_config('request.headers', '{}', true);
  begin
    insert into public.access_requests (org_id, name, email, status)
    values (current_setting('leak_suite.org_a')::uuid, 'anon headerless',
            'anon-headerless@leak.example.test', 'pending');
  exception when others then
    none_err := sqlstate;
  end;
  reset role;

  perform set_config('leak_suite.anon_match', coalesce(match_err, 'ok'), true);
  perform set_config('leak_suite.anon_other', coalesce(other_err, 'ok'), true);
  perform set_config('leak_suite.anon_approved', coalesce(approved_err, 'ok'), true);
  perform set_config('leak_suite.anon_none', coalesce(none_err, 'ok'), true);
end $$;

insert into tenancy_leak_results
  select is(current_setting('leak_suite.anon_match'), '42501',
    'anon INSERT into access_requests is rejected even when org_id matches the x-two42-org header (RLS 42501)');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.anon_other'), '42501',
    'anon INSERT tagged another org than the header is rejected (RLS 42501)');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.anon_none'), '42501',
    'anon INSERT with no x-two42-org header is rejected (RLS 42501)');
insert into tenancy_leak_results
  select is(current_setting('leak_suite.anon_approved'), '42501',
    'anon INSERT arriving pre-approved is rejected — no self-approved signup trust anchor (RLS 42501)');
insert into tenancy_leak_results
  select is(
    (select count(*)::int from pg_catalog.pg_policies
      where schemaname = 'public' and tablename = 'access_requests' and cmd = 'INSERT'),
    0,
    'access_requests has no INSERT policy left for any client role');

-- ── platform_admins (org-orthogonal, unchanged by the org floor) ────────────
do $$
declare
  admin_user uuid := current_setting('leak_suite.owner_a')::uuid;
  plain_user uuid := current_setting('leak_suite.owner_b')::uuid;
  admin_visible_count int;
  plain_visible_count int;
  other_admin uuid := gen_random_uuid();
  total_count int;
begin
  -- A second, org-less admin, so an own-row-only policy cannot pass the
  -- equality below on a table that would otherwise hold one row.
  set local session_replication_role = replica;
  insert into auth.users (id, email) values (other_admin, 'other-admin@leak.example.test');
  set local session_replication_role = origin;

  insert into public.platform_admins (profile_id) values (admin_user), (other_admin);
  select count(*) into total_count from public.platform_admins;

  set local role authenticated;

  perform set_config('request.jwt.claims', json_build_object('sub', admin_user)::text, true);
  select count(*) into admin_visible_count from public.platform_admins;

  perform set_config('request.jwt.claims', json_build_object('sub', plain_user)::text, true);
  select count(*) into plain_visible_count from public.platform_admins;

  reset role;

  insert into tenancy_leak_results
    select ok(total_count >= 2 and admin_visible_count = total_count,
      'a platform admin can see every platform_admins row, not only their own');
  insert into tenancy_leak_results
    select ok(plain_visible_count = 0, 'a non-admin cannot see platform_admins rows');
end $$;

select line from tenancy_leak_results order by seq;
select * from finish();
rollback;
