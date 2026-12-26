-- ── Getting there: parking, entrance, accessibility and a contact on the day ──
alter table public.events
  add column parking text,
  add column entrance text,
  add column accessibility text,
  add column contact_profile_id uuid;

comment on column public.events.parking is
  'Where to park, as a host wrote it. On the event''s own row only, so every date of a repeating event shows it.';
comment on column public.events.entrance is
  'Which door to use, as a host wrote it. On the event''s own row only.';
comment on column public.events.accessibility is
  'What a host wrote about getting in and around. On the event''s own row only.';
comment on column public.events.contact_profile_id is
  'The host to reach on the day of the event. On the event''s own row only. Always one of the event''s hosts: a write naming anyone else is refused, and the column is cleared when the person stops being one. Their phone number is read only through event_contact_phone().';

alter table public.events
  add constraint events_contact_fkey
    foreign key (contact_profile_id, org_id) references public.profiles (id, org_id)
    on delete set null (contact_profile_id),
  add constraint events_getting_there_on_root
    check (series_id is null or num_nonnulls(parking, entrance, accessibility, contact_profile_id) = 0);

create index events_contact_idx on public.events (contact_profile_id, org_id)
  where contact_profile_id is not null;

-- ── Who can be the contact ──────────────────────────────────────────────────
create function public.event_contact_is_host(_event_id uuid, _profile_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select public.event_chat_host(_event_id, _profile_id)
    and exists (
      select 1
      from public.events e
      join public.profiles p on p.id = _profile_id and p.org_id = e.org_id
      where e.id = _event_id and p.role <> 'pending'
    );
$$;

comment on function public.event_contact_is_host(uuid, uuid) is
  'Internal: whether this person can be the event''s contact on the day: a host of the event who is in its group and not pending. _event_id is the event''s own row. Tenant anchor: the events row''s own org_id, which the person must share.';

create function public.events_contact_must_host() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  -- Waits out any change to who hosts that is still open, so the check below sees it.
  perform pg_advisory_xact_lock(hashtextextended('event_contact:' || new.org_id::text, 0));
  if not public.event_contact_is_host(new.id, new.contact_profile_id) then
    raise exception 'the contact on the day must be one of the event''s hosts' using errcode = '23514';
  end if;
  return null;
end;
$$;

comment on function public.events_contact_must_host() is
  'Trigger on events: refuses a contact on the day who is not a host of the event, whoever writes. SECURITY DEFINER so it reads the hosts whoever writes; it writes nothing. Tenant anchor: the changed events row''s own org_id.';

-- After the row is stored, so a new event's maker counts as its host.
create trigger events_contact_must_host
  after insert or update of contact_profile_id on public.events
  for each row
  when (new.contact_profile_id is not null)
  execute function public.events_contact_must_host();

-- ── The event loses a contact who stops being a host ────────────────────────
create function public.event_contact_follow_hosts() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  _row jsonb := to_jsonb(case when tg_op = 'DELETE' or tg_table_name <> 'events' then old else new end);
  _org uuid := (_row ->> 'org_id')::uuid;
begin
  -- Shared, so these changes don't wait on each other, only on a contact being set: once that
  -- commits, the updates below see it and can clear it.
  perform pg_advisory_xact_lock_shared(hashtextextended('event_contact:' || _org::text, 0));
  case tg_table_name
    when 'events' then
      update public.events e set contact_profile_id = null
      where e.id = (_row ->> 'id')::uuid and e.org_id = _org
        and e.contact_profile_id is not null
        and not public.event_contact_is_host(e.id, e.contact_profile_id);
    when 'event_hosts' then
      update public.events e set contact_profile_id = null
      where e.id = (_row ->> 'event_id')::uuid and e.org_id = _org
        and e.contact_profile_id = (_row ->> 'profile_id')::uuid
        and not public.event_contact_is_host(e.id, e.contact_profile_id);
    when 'profiles' then
      update public.events e set contact_profile_id = null
      where e.org_id = _org
        and e.contact_profile_id = (_row ->> 'id')::uuid
        and not public.event_contact_is_host(e.id, e.contact_profile_id);
    when 'team_permissions' then
      -- The row names no person, so it may change every contact in the group.
      update public.events e set contact_profile_id = null
      where e.org_id = _org and e.group_id = (_row ->> 'group_id')::uuid
        and e.contact_profile_id is not null
        and not public.event_contact_is_host(e.id, e.contact_profile_id);
    else
      -- group_members, group_member_permissions and team_members.
      update public.events e set contact_profile_id = null
      where e.org_id = _org
        and e.contact_profile_id = (_row ->> 'profile_id')::uuid
        and not public.event_contact_is_host(e.id, e.contact_profile_id);
  end case;
  return null;
end;
$$;

comment on function public.event_contact_follow_hosts() is
  'Trigger on event_hosts, group_members, group_member_permissions, team_members, team_permissions, profiles and events: clears an event''s contact on the day once that person is no longer one of its hosts, has left its group or is pending. Tells nobody. SECURITY DEFINER because the change is made by someone who may not edit the event. Tenant anchor: the changed row''s own org_id, on every events row it writes.';

create trigger event_hosts_clear_event_contact
  after delete on public.event_hosts
  for each row execute function public.event_contact_follow_hosts();

create trigger group_members_clear_event_contact
  after delete or update of role, group_id, profile_id on public.group_members
  for each row execute function public.event_contact_follow_hosts();

create trigger group_member_permissions_clear_event_contact
  after delete on public.group_member_permissions
  for each row execute function public.event_contact_follow_hosts();

create trigger team_permissions_clear_event_contact
  after delete on public.team_permissions
  for each row execute function public.event_contact_follow_hosts();

create trigger team_members_clear_event_contact
  after delete or update of team_id, profile_id on public.team_members
  for each row execute function public.event_contact_follow_hosts();

create trigger profiles_clear_event_contact
  after update of role on public.profiles
  for each row
  when (new.role = 'pending' and old.role is distinct from new.role)
  execute function public.event_contact_follow_hosts();

create trigger events_clear_contact
  after update of created_by, group_id on public.events
  for each row
  when (new.contact_profile_id is not null
    and (old.created_by is distinct from new.created_by or old.group_id is distinct from new.group_id))
  execute function public.event_contact_follow_hosts();

-- ── The choices the form offers ─────────────────────────────────────────────
create function public.event_host_choices(_group_id uuid, _event_id uuid default null)
  returns table (id uuid, first_name text, last_name text, preferred_name text, suffix text)
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix
  from public.groups g
  join public.group_members gm on gm.group_id = g.id and gm.org_id = g.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  left join public.events e
    on e.id = _event_id and e.org_id = g.org_id and e.group_id = g.id and e.series_id is null
  where g.id = _group_id
    and g.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    and case
      when _event_id is null then public.has_group_permission(g.id, 'calendar')
      else e.id is not null and public.can_manage_event(e.id)
    end
    and (
      gm.role = 'leader'
      or e.created_by = p.id
      -- A new event's maker is whoever adds it.
      or (_event_id is null and p.id = auth.uid())
      or exists (
        select 1 from public.event_hosts h
        where h.event_id = e.id and h.org_id = g.org_id and h.profile_id = p.id)
      or exists (
        select 1 from public.group_member_permissions a
        where a.group_id = g.id and a.org_id = g.org_id and a.profile_id = p.id
          and a.permission = 'calendar')
      or exists (
        select 1
        from public.team_permissions tp
        join public.team_members tm on tm.team_id = tp.team_id and tm.org_id = tp.org_id
        where tp.group_id = g.id and tp.org_id = g.org_id and tp.permission = 'calendar'
          and tm.profile_id = p.id)
    );
$$;

comment on function public.event_host_choices(uuid, uuid) is
  'Who a host can choose as an event''s contact on the day: the group''s leaders, everyone with Manage calendar of their own or through a team, whoever made the event and its co-hosts, none of them pending. The person who made it is listed whether or not they show as a host. Names only, people hidden from the directory included. For a host of the event, or with no event for someone who can add one to the group; no rows for anyone else. Caller and org resolved from auth.uid() only.';

-- ── Who reads the contact's phone number ────────────────────────────────────
create function public.event_contact_reader(_event_id uuid, _occurrence_date date) returns uuid
  language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
  _root public.events;
  _zone text;
  _state text;
  _starts timestamptz;
  _ends timestamptz;
  _date_row public.events;
  _today date;
  _answer public.rsvps;
begin
  if _me is null or _org is null or _occurrence_date is null then
    return null;
  end if;
  perform 1 from public.profiles p where p.id = _me and p.org_id = _org and p.role <> 'pending';
  if not found then
    return null;
  end if;

  select r.* into _root
  from public.events e
  join public.events r on r.id = coalesce(e.series_id, e.id) and r.org_id = e.org_id
  where e.id = _event_id and e.org_id = _org;
  if not found or _root.contact_profile_id is null
     or not public.event_contact_is_host(_root.id, _root.contact_profile_id) then
    return null;
  end if;

  select o.timezone into _zone from public.organizations o where o.id = _org;
  select s.state, s.starts_at into _state, _starts
  from public.event_date_state(_root.id, _occurrence_date) s;
  if _state is distinct from 'on' then
    return null;
  end if;

  -- The date's own row, when it was saved on its own.
  select d.* into _date_row
  from public.events d
  where d.id = (select s.exception_id from public.event_date_state(_root.id, _occurrence_date) s)
    and d.org_id = _org;
  _ends := case
    when _date_row.id is not null then _date_row.end_time
    else _starts + (_root.end_time - _root.start_time)
  end;
  _today := (pg_catalog.now() at time zone _zone)::date;
  if _today < (_starts at time zone _zone)::date
     or _today > (coalesce(_ends, _starts) at time zone _zone)::date then
    return null;
  end if;

  if not coalesce(_date_row.is_rsvp_enabled, _root.is_rsvp_enabled) then
    -- Earlier answers are not read while the event asks for none.
    return case when public.is_group_member(_root.group_id) then _root.contact_profile_id end;
  end if;

  select r.* into _answer
  from public.rsvps r
  where r.event_id = _root.id and r.org_id = _org
    and r.user_id = _me and r.occurrence_date = _occurrence_date;
  if found then
    return case
      when _answer.status = 'maybe' or (_answer.status = 'yes' and _answer.waiting_order is null)
        then _root.contact_profile_id
    end;
  end if;

  -- With a limit, only a date's own row says whether a person has a spot.
  if _root.recurrence_frequency is not null and _root.spot_limit is null and exists (
    select 1 from public.event_series_answers a
    where a.event_id = _root.id and a.org_id = _org and a.profile_id = _me and a.status = 'yes') then
    return _root.contact_profile_id;
  end if;
  return null;
end;
$$;

comment on function public.event_contact_reader(uuid, date) is
  'The event''s contact on the day, only to a caller who may read that person''s phone number for this date, else null. All of: the caller is not pending; the date is on, not cancelled; today, in the church''s time zone, is a calendar day from the day the date starts to the day it ends; and the caller''s answer for the date is Going with a spot or Maybe, whoever in the household gave it, or the event asks for no RSVPs and the caller is in its group. Says nothing of the directory: event_contact_phone() adds that. Caller and org resolved from auth.uid() only.';

create function public.event_contact_phone(_event_id uuid, _occurrence_date date) returns text
  language sql stable set search_path = ''
as $$
  select d.phone_mobile
  from public.profiles_directory d
  where d.id = public.event_contact_reader(_event_id, _occurrence_date);
$$;

comment on function public.event_contact_phone(uuid, date) is
  'The mobile number of an event''s contact on the day, for one date; null whenever the rule does not hold. event_contact_reader() decides the day, the answer and the group. The number is then read from the directory as the caller, so a contact the caller cannot see there, or who is not listed, gives null. The only way the apps read this number for an event.';

-- ── Linking an account ──────────────────────────────────────────────────────
-- As before, and an event whose contact was the member keeps the account as
-- its contact where the account is one of its hosts.
create or replace function public.member_without_account_link_confirm(_token_hash text, _household_id uuid default null)
  returns table (request_group_id uuid, photo_keys text[])
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
  _moved_events uuid[];
  _moved_dates date[];
  _moved_series uuid[];
begin
  -- The member is locked before the request, the order
  -- member_without_account_link_request() takes them in, so the two cannot
  -- wait on each other.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r where r.token_hash = _token_hash)
  for update;

  _row := public.member_account_link_resolve(_token_hash);
  _org := _row.org_id;
  _member := _row.member_id;
  _account := _row.account_id;

  -- Both people are checked again here: either may have changed since the request was made.
  perform 1 from public.profiles p
  where p.id = _member and p.org_id = _org and p.has_login = false
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from public.profiles p
  where p.id = _account and p.org_id = _org and p.has_login and p.role <> 'pending'
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from auth.users u where u.id = _member for update;

  -- A copied membership is not a new join: it takes the member's date, or none.
  perform pg_catalog.set_config('app.member_since_copy', 'on', true);
  with added as (
    insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
    select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
    from public.group_members gm
    where gm.org_id = _org and gm.profile_id = _member
    on conflict on constraint group_members_group_profile_key do nothing
    returning id, group_id
  )
  insert into public.group_member_since
    (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by, changed_at)
  select a.id, a.group_id, _org, s.since_year, s.since_month, s.since_day, s.origin, s.changed_by, s.changed_at
  from added a
  join public.group_members mine
    on mine.org_id = _org and mine.profile_id = _member and mine.group_id = a.group_id
  join public.group_member_since s on s.group_member_id = mine.id and s.org_id = _org;
  perform pg_catalog.set_config('app.member_since_copy', '', true);

  insert into public.group_member_labels (org_id, group_id, group_member_id, label_id, applied_at, applied_by)
  select _org, l.group_id, theirs.id, l.label_id, l.applied_at, l.applied_by
  from public.group_members mine
  join public.group_member_labels l
    on l.group_member_id = mine.id and l.group_id = mine.group_id and l.org_id = mine.org_id
  join public.group_members theirs
    on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id and theirs.profile_id = _account
  where mine.org_id = _org and mine.profile_id = _member
  on conflict on constraint group_member_labels_pkey do nothing;

  insert into public.team_members (org_id, team_id, profile_id, is_leader, assigned_by, assigned_at)
  select _org, tm.team_id, _account, tm.is_leader, tm.assigned_by, tm.assigned_at
  from public.team_members tm
  where tm.org_id = _org and tm.profile_id = _member
  on conflict on constraint team_members_pkey do nothing;

  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, a.signup_id, _account
  from public.serving_signup_attendees a
  where a.org_id = _org and a.profile_id = _member
  on conflict on constraint serving_signup_attendees_pkey do nothing;

  update public.serving_signups s
     set created_by = _account
   where s.org_id = _org and s.created_by = _member;

  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id, created_at)
  select _org, m.party_id, _account, m.rotation_id, m.group_id, m.created_at
  from public.supper_party_members m
  where m.org_id = _org
    and m.profile_id = _member
    and not exists (
      select 1 from public.supper_party_members own
      where own.org_id = _org and own.rotation_id = m.rotation_id and own.profile_id = _account
    );

  insert into public.supper_replies (org_id, supper_id, profile_id, status)
  select _org, r.supper_id, _account, r.status
  from public.supper_replies r
  where r.org_id = _org and r.profile_id = _member
  on conflict on constraint supper_replies_pkey do nothing;

  -- Before the dates they filled, which are marked as coming from them.
  with moved as (
    insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
    select _org, a.event_id, a.group_id, _account, a.status, a.created_at
    from public.event_series_answers a
    where a.org_id = _org and a.profile_id = _member
    on conflict (event_id, profile_id) do nothing
    returning event_id
  )
  select coalesce(array_agg(m.event_id), '{}') into _moved_series from moved m;
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
  select _org, f.event_id, _account, f.food_needs
  from public.event_series_food_needs f
  where f.org_id = _org and f.profile_id = _member and f.event_id = any (_moved_series);
  insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, _account
  from public.event_series_choice_answers a
  where a.org_id = _org and a.profile_id = _member and a.event_id = any (_moved_series);

  -- The account takes the member's spot or number, and is not a late answer.
  perform pg_catalog.set_config('app.event_answer_copy', _member::text, true);
  with moved as (
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select _org, r.event_id, _account, r.status, r.occurrence_date
    from public.rsvps r
    where r.org_id = _org and r.user_id = _member
    order by r.event_id, r.occurrence_date
    on conflict (event_id, user_id, occurrence_date) do nothing
    returning event_id, occurrence_date
  )
  select coalesce(array_agg(m.event_id), '{}'), coalesce(array_agg(m.occurrence_date), '{}')
    into _moved_events, _moved_dates
  from moved m;
  perform pg_catalog.set_config('app.event_answer_copy', '', true);

  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
  select _org, f.event_id, f.occurrence_date, _account, f.food_needs
  from public.event_answer_food_needs f
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where f.org_id = _org and f.profile_id = _member;

  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, a.occurrence_date, _account
  from public.event_choice_answers a
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where a.org_id = _org and a.profile_id = _member;

  -- created_at orders the hosts, so the account takes the member's place. The
  -- person who made an event has no row here; the policy that says so doesn't
  -- apply to this function.
  insert into public.event_hosts (org_id, event_id, group_id, profile_id, created_at)
  select _org, h.event_id, h.group_id, _account, h.created_at
  from public.event_hosts h
  join public.events e on e.id = h.event_id and e.org_id = _org
  where h.org_id = _org and h.profile_id = _member
    and e.created_by is distinct from _account
  on conflict on constraint event_hosts_pkey do nothing;

  -- After the co-host rows, which make the account a host. Where it is not one,
  -- the event is left with no contact, as the delete below would leave it.
  update public.events e
     set contact_profile_id = case when public.event_contact_is_host(e.id, _account) then _account end
   where e.org_id = _org and e.contact_profile_id = _member;

  insert into public.class_teachers (org_id, group_id, profile_id, title, bio, sort_order, created_at)
  select _org, t.group_id, _account, t.title, t.bio, t.sort_order, t.created_at
  from public.class_teachers t
  where t.org_id = _org and t.profile_id = _member
  on conflict on constraint class_teachers_group_id_profile_id_key do nothing;

  -- _household_id is the household the account holder was shown. It is only
  -- compared with the member's own, so it can never choose one.
  update public.profiles p
     set family_id = m.family_id,
         relationship = m.relationship
    from public.profiles m
   where p.id = _account and p.org_id = _org and p.family_id is null
     and m.id = _member and m.org_id = _org and m.family_id = _household_id;

  -- Once the account's household is known: words stay in one household.
  insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
  select _org, w.event_id, w.group_id, w.writer_id, _account
  from public.event_series_written_for w
  join public.profiles writer on writer.id = w.writer_id and writer.org_id = _org
  join public.profiles account on account.id = _account and account.org_id = _org
  where w.org_id = _org and w.profile_id = _member and w.event_id = any (_moved_series)
    and writer.family_id = account.family_id
  on conflict do nothing;

  -- A host's message about the member still names them to their household.
  update public.event_message_readers r
     set about = pg_catalog.array_replace(r.about, _member, _account)
   where r.org_id = _org and _member = any (r.about);

  -- Before the delete, whose foreign key would clear the tie and list the
  -- person a second time.
  update public.family_members fm
     set claimed_profile_id = _account
   where fm.org_id = _org and fm.claimed_profile_id = _member;

  select coalesce(array_agg(o.name), '{}') into _keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name like _org || '/profiles/' || _member || '/%';

  -- The profile, what is left on it, and this request go by cascade.
  delete from auth.users u where u.id = _member;

  return query select _row.group_id, _keys;
end;
$$;

comment on function public.member_without_account_link_confirm(text, uuid) is
  'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies with their food needs and choices, co-host places except on an event the account made, and class teaching move to the account, keeping one row where both hold the same one, with the member''s Member since in each group the account was not already in, and the member without an account is deleted. An event whose contact on the day was the member keeps the account as its contact where the account is one of its hosts. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';

-- ── Who may call what ───────────────────────────────────────────────────────
revoke execute on function public.event_contact_is_host(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.events_contact_must_host() from public, anon, authenticated;
revoke execute on function public.event_contact_follow_hosts() from public, anon, authenticated;
revoke execute on function public.event_host_choices(uuid, uuid) from public, anon;
revoke execute on function public.event_contact_reader(uuid, date) from public, anon;
revoke execute on function public.event_contact_phone(uuid, date) from public, anon;
grant execute on function public.event_host_choices(uuid, uuid) to authenticated;
grant execute on function public.event_contact_reader(uuid, date) to authenticated;
grant execute on function public.event_contact_phone(uuid, date) to authenticated;
