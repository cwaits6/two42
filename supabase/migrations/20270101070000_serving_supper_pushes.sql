-- Serving reminders, open dates and Supper club notices can go as a push: a
-- Push choice of the person's own for each, a mark on the two reminder records
-- so a push that may have gone is never sent again, and the note a person
-- writes when they send a team's open dates, kept so the team can read it on
-- the team's page. Additive: the Email choices stay on profiles, where
-- installed app versions read and write them.

-- ── The two Push choices ────────────────────────────────────────────────────
alter table public.notification_choices
  add column push_serving boolean not null default true,
  add column push_supper_club boolean not null default true;

grant update (push_serving, push_supper_club) on public.notification_choices to authenticated;

comment on table public.notification_choices is
  'One person''s Push and Email choice for each kind of notice, for every phone of theirs. Made with the profile and gone with it. Only the person reads and changes it. The email choices for announcements, serving and Supper club are columns on profiles; their Push choices are here.';

-- ── A push that may have gone ───────────────────────────────────────────────
alter table public.serving_reminder_sends add column pushed_at timestamptz;
alter table public.supper_reminder_sends add column pushed_at timestamptz;

comment on column public.serving_reminder_sends.pushed_at is
  'Set before a push goes out and cleared when the push service refuses it, so a push whose result is unknown is never sent again.';
comment on column public.supper_reminder_sends.pushed_at is
  'Set before a push goes out and cleared when the push service refuses it, so a push whose result is unknown is never sent again.';
comment on table public.serving_reminder_sends is
  'One person''s reminder in a pass: claimed_at while a send is in flight, pushed_at once a push may have gone, sent_at once a push reached them or Resend accepted the email. Read and written by the service key only; goes with its pass and with the person.';
comment on table public.supper_reminder_sends is
  'One person''s supper reminder in a pass: claimed_at while a send is in flight, pushed_at once a push may have gone, sent_at once a push reached them or Resend accepted the email. Read and written by the service key only.';

-- ── The note ────────────────────────────────────────────────────────────────
alter table public.serving_broadcasts
  add column note text check (note is null or char_length(note) between 1 and 1000);

comment on column public.serving_broadcasts.note is
  'The note the sender wrote, as written. Null when the send had none, or failed for everyone. Team members read the newest one through serving_team_note().';

-- ── serving_reminder_claim: also people a push alone can reach ──────────────
-- The return table grows, so the function is dropped and made again. Only the
-- hourly job calls it.
drop function public.serving_reminder_claim(uuid, date, date, uuid[]);

create function public.serving_reminder_claim(
  _org_id uuid,
  _send_date date,
  _service_date date,
  _team_ids uuid[]
)
returns table (
  team_id uuid,
  profile_id uuid,
  email text,
  first_name text,
  preferred_name text,
  has_login boolean,
  email_on boolean,
  push_on boolean,
  was_pushed boolean
)
language plpgsql
set search_path = ''
as $$
declare
  _team uuid;
  _team_org uuid;
begin
  foreach _team in array coalesce(_team_ids, '{}') loop
    select t.org_id into _team_org from public.teams t where t.id = _team;
    if _team_org is null or _team_org is distinct from _org_id then
      raise exception 'serving reminder claim rejected: team % is not in org %', _team, _org_id
        using errcode = 'SR001';
    end if;

    insert into public.serving_reminder_passes (org_id, team_id, send_date)
    values (_org_id, _team, _send_date)
    on conflict do nothing;

    if found then
      insert into public.serving_reminder_sends (org_id, team_id, send_date, profile_id)
      select _org_id, _team, _send_date, p.id
      from public.serving_signups s
      join public.serving_signup_attendees a on a.signup_id = s.id and a.org_id = s.org_id
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where s.org_id = _org_id
        and s.team_id = _team
        and s.service_date = _service_date
        and (p.email is not null or p.has_login)
        and p.role <> 'pending';
    end if;
  end loop;

  return query
  with claimed as (
    update public.serving_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.send_date = _send_date
       and x.team_id = any (coalesce(_team_ids, '{}'))
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.team_id, x.profile_id, x.pushed_at
  )
  select
    c.team_id,
    c.profile_id,
    p.email,
    p.first_name,
    p.preferred_name,
    p.has_login,
    p.role <> 'pending' and p.email is not null and p.email <> '' and p.email_announcements,
    p.role <> 'pending' and p.has_login and coalesce(n.push_serving, true),
    c.pushed_at is not null
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  left join public.notification_choices n on n.profile_id = p.id and n.org_id = _org_id;
end;
$$;

revoke execute on function public.serving_reminder_claim(uuid, date, date, uuid[]) from public, anon, authenticated;
grant execute on function public.serving_reminder_claim(uuid, date, date, uuid[]) to service_role;

comment on function public.serving_reminder_claim(uuid, date, date, uuid[]) is
  'Starts the day''s reminder pass for each team that has none, fixing its recipients (the people on the date who are not pending and have an address or an account), then claims every unsent reminder in those passes and returns each person with what may reach them now: email_on, push_on, and was_pushed when an earlier firing may have pushed to them. Tenant anchor: each team''s own org_id, compared with _org_id; a mismatch raises SR001. service_role only.';

-- ── supper_reminder_claim: also people a push alone can reach ───────────────
drop function public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid);

create function public.supper_reminder_claim(
  _org_id uuid,
  _supper_id uuid,
  _supper_date date,
  _starts_at timestamptz,
  _host_party_id uuid
)
returns table (
  profile_id uuid,
  email text,
  first_name text,
  preferred_name text,
  email_on boolean,
  push_on boolean,
  was_pushed boolean
)
language plpgsql
set search_path = ''
as $$
declare
  _supper public.suppers;
begin
  -- Held to commit, so a move or rehost waits for the claim rather than racing it.
  select * into _supper from public.suppers d where d.id = _supper_id for share;
  if _supper.id is null or _supper.org_id is distinct from _org_id then
    raise exception 'supper reminder claim rejected: supper % is not in org %', _supper_id, _org_id
      using errcode = 'SC010';
  end if;
  if _supper.starts_at is distinct from _starts_at or _supper.host_party_id is distinct from _host_party_id then
    return;
  end if;

  insert into public.supper_reminder_passes (org_id, supper_id, supper_date)
  values (_org_id, _supper_id, _supper_date)
  on conflict do nothing;

  if found then
    insert into public.supper_reminder_sends (org_id, supper_id, supper_date, profile_id)
    select _org_id, _supper_id, _supper_date, p.id
    from public.supper_seats st
    join public.supper_parties pa on pa.id = st.party_id and pa.org_id = _org_id and pa.status <> 'withdrawn'
    join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org_id
    join public.profiles p on p.id = pm.profile_id and p.org_id = _org_id
    left join public.notification_choices n on n.profile_id = p.id and n.org_id = _org_id
    where st.table_id = _supper.table_id
      and st.org_id = _org_id
      and st.left_at is null
      and p.role <> 'pending'
      and (
        (p.email is not null and p.email_supper_club)
        or (p.has_login and coalesce(n.push_supper_club, true))
      )
      and exists (
        select 1 from public.supper_rotations s
        where s.id = _supper.rotation_id and s.org_id = _org_id and s.status = 'published'
      )
      and exists (
        select 1 from public.group_settings gs
        where gs.group_id = _supper.group_id and gs.org_id = _org_id and gs.supper_club_enabled
      )
      and not exists (
        select 1 from public.supper_replies r
        where r.org_id = _org_id and r.supper_id = _supper_id and r.profile_id = p.id and r.status = 'not_going'
      );
  end if;

  return query
  with claimed as (
    update public.supper_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.supper_id = _supper_id
       and x.supper_date = _supper_date
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.profile_id, x.pushed_at
  )
  select
    c.profile_id,
    p.email,
    p.first_name,
    p.preferred_name,
    p.email is not null and p.email <> '' and p.email_supper_club,
    p.has_login and coalesce(n.push_supper_club, true),
    c.pushed_at is not null
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  left join public.notification_choices n on n.profile_id = p.id and n.org_id = _org_id
  where p.role <> 'pending'
    and (
      (p.email is not null and p.email_supper_club)
      or (p.has_login and coalesce(n.push_supper_club, true))
    )
    and exists (
      select 1
      from public.supper_seats st
      join public.supper_parties pa on pa.id = st.party_id and pa.org_id = _org_id and pa.status <> 'withdrawn'
      join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org_id
      where st.table_id = _supper.table_id and st.org_id = _org_id and st.left_at is null
        and pm.profile_id = p.id
    )
    and exists (
      select 1 from public.supper_rotations s
      where s.id = _supper.rotation_id and s.org_id = _org_id and s.status = 'published'
    )
    and exists (
      select 1 from public.group_settings gs
      where gs.group_id = _supper.group_id and gs.org_id = _org_id and gs.supper_club_enabled
    )
    and not exists (
      select 1 from public.supper_replies r
      where r.org_id = _org_id and r.supper_id = _supper_id and r.profile_id = p.id and r.status = 'not_going'
    );
end;
$$;

revoke execute on function public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid) to service_role;

comment on function public.supper_reminder_claim(uuid, uuid, date, timestamptz, uuid) is
  'Starts the reminder pass for one supper on one local date when it has none, unless its start or host differs from the caller''s _starts_at and _host_party_id, fixing its recipients (the people seated at its table who have not said Not going and whom a Supper club email or push may reach), then claims every unsent reminder in it and returns the people still seated there with what may reach them now: email_on, push_on, and was_pushed when an earlier firing may have pushed to them. Tenant anchor: the supper''s own org_id, compared with _org_id; a mismatch raises SC010. service_role only.';

-- ── serving_team_email_count: people a push or an email can reach ───────────
-- Same name and signature: installed app versions call it and show its number.
create or replace function public.serving_team_email_count(_team_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select (
    select count(*)::integer
    from public.team_members tm
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    left join public.notification_choices n on n.profile_id = p.id and n.org_id = p.org_id
    where tm.team_id = t.id
      and tm.org_id = t.org_id
      and p.role <> 'pending'
      and (
        (p.email <> '' and p.email_announcements)
        or (
          p.has_login
          and coalesce(n.push_serving, true)
          and exists (
            select 1 from public.push_devices d
            where d.profile_id = p.id and d.org_id = t.org_id and not d.is_paused
          )
        )
      )
  )
  from public.teams t
  where t.id = _team_id
    and t.org_id = public.app_request_org_id()
    and (public.is_team_lead(t.id) or public.has_group_permission(t.group_id, 'teams'));
$$;

comment on function public.serving_team_email_count(uuid) is
  'How many people on a team the open dates can reach, each once: not pending, and either an address on file with serving email on, or an account with serving push on and a phone registered with notifications on. Null unless the caller leads the team or manages the group''s teams. Tenant anchor: the teams row, read under the caller''s own org.';

-- ── serving_team_note: the newest note, for the team ────────────────────────
-- serving_broadcasts is readable only by the people who can send one. The
-- team's members read the newest note through this, and nothing else of a send.
create function public.serving_team_note(_team_id uuid)
returns table (
  note text,
  sent_at timestamptz,
  sender_first_name text,
  sender_last_name text,
  sender_preferred_name text,
  sender_suffix text
)
language sql
stable
security definer
set search_path = ''
as $$
  select b.note, b.created_at, p.first_name, p.last_name, p.preferred_name, p.suffix
  from public.teams t
  join public.organizations o on o.id = t.org_id
  join public.serving_team_settings s on s.team_id = t.id and s.org_id = t.org_id and s.enabled
  cross join lateral (
    select x.note, x.created_at, x.sent_by, x.open_dates
    from public.serving_broadcasts x
    where x.team_id = t.id and x.org_id = t.org_id and x.note is not null
    order by x.created_at desc, x.id desc
    limit 1
  ) b
  left join public.profiles p on p.id = b.sent_by and p.org_id = t.org_id
  where t.id = _team_id
    and t.org_id = public.app_request_org_id()
    and (
      exists (
        select 1
        from public.team_members tm
        join public.profiles me on me.id = tm.profile_id and me.org_id = tm.org_id
        where tm.team_id = t.id
          and tm.org_id = t.org_id
          and tm.profile_id = auth.uid()
          and me.role <> 'pending'
      )
      or public.is_team_lead(t.id)
      or public.has_group_permission(t.group_id, 'teams')
    )
    and (select max(d) from unnest(b.open_dates) d) >= (pg_catalog.now() at time zone o.timezone)::date;
$$;

revoke execute on function public.serving_team_note(uuid) from public, anon;
grant execute on function public.serving_team_note(uuid) to authenticated;

comment on function public.serving_team_note(uuid) is
  'The newest note sent with a team''s open dates, with its sender''s name and when it was sent, through the last of those dates in the church''s time zone and while sign-ups are on. No rows unless the caller is a member of the team who is not pending, leads it, or manages the group''s teams. Returns nothing else of a send. Tenant anchor: the teams row, read under the caller''s own org.';
