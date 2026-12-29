-- Turns the local seed's church into one of 300 people for `npm run measure:pages`: about 100
-- households, with groups, teams, events, answers, prayer requests, announcements and funds.
-- Everyone is made up, named "Person 001" at person001@example.test, and signs in with
-- password123. Run it once, after supabase/seed.sql, on a database made for measuring.

DO $$
BEGIN
  IF current_setting('app.settings.jwt_secret', true)
     IS DISTINCT FROM 'super-secret-jwt-token-with-at-least-32-characters-long' THEN
    RAISE EXCEPTION 'church-300.sql holds well-known logins and only runs on a local Supabase stack';
  END IF;
END $$;

DO $$
DECLARE
  _admin CONSTANT uuid := 'a0000000-0000-0000-0000-000000000001';
  _org CONSTANT uuid := (SELECT org_id FROM public.profiles WHERE id = _admin);
  -- One hash for everyone: hashing each password would take most of a minute.
  _password CONSTANT text := extensions.crypt('password123', extensions.gen_salt('bf', 4));
  _group_a uuid;
  _calendar uuid;
  _wanted int;
  _n int;
  _household uuid;
  _user uuid;
  _name text;
  _relationship text;
  _team uuid;
  _event uuid;
BEGIN
  SELECT id INTO STRICT _group_a FROM public.groups WHERE org_id = _org AND name = 'Group A';
  SELECT id INTO STRICT _calendar FROM public.event_calendars WHERE org_id = _org AND group_id = _group_a ORDER BY created_at, id LIMIT 1;
  UPDATE public.organizations SET directory_visibility = 'org', messages_enabled = true WHERE id = _org;

  SELECT 300 - (SELECT count(*) FROM public.profiles WHERE org_id = _org)
             - (SELECT count(*) FROM public.family_members WHERE org_id = _org)
    INTO _wanted;

  FOR _n IN 1.._wanted LOOP
    _name := lpad(_n::text, 3, '0');
    -- Three to a household: two adults who sign in, and a child who doesn't.
    IF _n % 3 = 1 THEN
      _household := gen_random_uuid();
      INSERT INTO public.family_units (id, org_id, family_name, address_line1, city, state, postal_code, phone_home)
      VALUES (_household, _org, 'Household ' || _name, _n || ' Example Street', 'Springfield', 'IL', '62701', '555-0100');
    END IF;
    IF _n % 3 = 0 THEN
      INSERT INTO public.family_members (org_id, family_id, first_name, last_name, relationship, is_class_member, birth_month, birth_day, birth_year)
      VALUES (_org, _household, 'Person', _name, 'child', false, _n % 12 + 1, _n % 28 + 1, 2015);
      CONTINUE;
    END IF;

    _user := gen_random_uuid();
    _relationship := CASE WHEN _n % 3 = 1 THEN 'primary' ELSE 'spouse' END;
    INSERT INTO public.access_requests (org_id, name, email, status, approved_role, reviewed_at)
    VALUES (_org, 'Person ' || _name, 'person' || _name || '@example.test', 'approved', 'member', now());
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      created_at, updated_at, confirmation_token, recovery_token, email_change,
      email_change_token_new, email_change_token_current, email_change_confirm_status,
      phone, phone_change, phone_change_token, raw_app_meta_data, raw_user_meta_data
    ) VALUES (
      _user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'person' || _name || '@example.test',
      _password, now(), now(), now(), '', '', '', '', '', 0, NULL, '', '',
      '{"provider": "email", "providers": ["email"]}', jsonb_build_object('full_name', 'Person ' || _name)
    );
    UPDATE public.profiles
    SET family_id = _household, relationship = _relationship, phone_mobile = '555-0100',
        birth_month = _n % 12 + 1, birth_day = _n % 28 + 1, birth_year = 1960 + _n % 40,
        gender = CASE WHEN _n % 2 = 0 THEN 'female' ELSE 'male' END,
        setup_completed = true, approved_at = now()
    WHERE id = _user AND org_id = _org;
    INSERT INTO public.group_members (org_id, group_id, profile_id, role)
    SELECT _org, g.id, _user, 'member'
    FROM public.groups g
    WHERE g.org_id = _org AND (g.name = 'Group A' OR (g.name = 'Group B' AND _n % 4 = 0))
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- The person who measures, with a household of their own to open and edit.
  _household := gen_random_uuid();
  INSERT INTO public.family_units (id, org_id, family_name, address_line1, city, state, postal_code, phone_home)
  VALUES (_household, _org, 'Measure', '1 Example Street', 'Springfield', 'IL', '62701', '555-0100');
  UPDATE public.profiles SET family_id = _household, relationship = 'primary' WHERE id = _admin AND org_id = _org;

  FOR _n IN 1..8 LOOP
    _team := gen_random_uuid();
    INSERT INTO public.teams (id, org_id, group_id, name, description, color, display_order, is_serving_role)
    VALUES (_team, _org, _group_a, 'Team ' || _n, 'Made up for measuring.', '#7C9885', _n, true);
    INSERT INTO public.serving_team_settings (org_id, team_id, enabled) VALUES (_org, _team, true)
    ON CONFLICT (team_id) DO UPDATE SET enabled = true;
    INSERT INTO public.team_members (org_id, team_id, profile_id, is_leader)
    SELECT _org, _team, m.profile_id, m.place = 1
    FROM (SELECT profile_id, row_number() OVER (ORDER BY profile_id) AS place FROM public.group_members WHERE org_id = _org AND group_id = _group_a) m
    WHERE m.place % 8 = _n % 8 OR m.profile_id = _admin
    ON CONFLICT DO NOTHING;
  END LOOP;

  FOR _n IN 1..40 LOOP
    _event := gen_random_uuid();
    INSERT INTO public.events (id, org_id, group_id, calendar_id, title, description, location, start_time, end_time, created_by, is_rsvp_enabled, show_attendee_list)
    VALUES (_event, _org, _group_a, _calendar, 'Event ' || _n, 'Made up for measuring.', 'Room ' || _n,
            date_trunc('day', now()) + _n * interval '2 days' + interval '23 hours',
            date_trunc('day', now()) + _n * interval '2 days' + interval '24 hours', _admin, true, true);
    INSERT INTO public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    SELECT _org, _event, m.profile_id, CASE WHEN m.place % 3 = 0 THEN 'maybe' ELSE 'yes' END, (e.start_time AT TIME ZONE o.timezone)::date
    FROM (SELECT profile_id, row_number() OVER (ORDER BY profile_id) AS place FROM public.group_members WHERE org_id = _org AND group_id = _group_a) m
    JOIN public.events e ON e.id = _event
    JOIN public.organizations o ON o.id = _org
    WHERE m.place % 4 = _n % 4 AND m.profile_id <> _admin
    ON CONFLICT DO NOTHING;
  END LOOP;

  INSERT INTO public.announcements (org_id, group_id, author_id, title, content, is_published, published_at)
  SELECT _org, _group_a, _admin, 'Announcement ' || n, 'Made up for measuring.', true, now() - n * interval '1 day'
  FROM generate_series(1, 30) n;

  INSERT INTO public.prayer_requests (org_id, group_id, author_id, body, created_at)
  SELECT _org, _group_a, m.profile_id, 'Request ' || m.place || ', made up for measuring.', now() - m.place * interval '3 hours'
  FROM (SELECT profile_id, row_number() OVER (ORDER BY profile_id) AS place FROM public.group_members WHERE org_id = _org AND group_id = _group_a) m
  WHERE m.place <= 40;

  INSERT INTO public.giving_funds (org_id, group_id, name, description, steward_id, created_by, display_order)
  SELECT _org, _group_a, 'Fund ' || n, 'Made up for measuring.', _admin, _admin, n
  FROM generate_series(1, 6) n;
END $$;

SELECT (SELECT count(*) FROM public.profiles p WHERE p.org_id = o.org_id)
     + (SELECT count(*) FROM public.family_members f WHERE f.org_id = o.org_id) AS people
  FROM public.profiles o WHERE o.id = 'a0000000-0000-0000-0000-000000000001';
