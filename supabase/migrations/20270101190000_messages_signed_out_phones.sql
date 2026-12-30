-- A person's messages stay locked on their phone when they sign out, so the
-- phone stays in their conversations and gets what is sent meanwhile. The
-- server learns three plain facts for that: when a phone was signed out by
-- hand, which sign-in a phone's notifications belong to, and whether a sign-in
-- still exists. Nothing here holds, or helps open, a message or its key.

-- ── 1. When a phone was signed out by hand ──────────────────────────────────
alter table public.devices add column signed_out_at timestamptz;

comment on column public.devices.signed_out_at is
  'When the person signed out by hand on this phone and its messages were locked; null while it is in use, and when a sign-in ended on its own. 90 days later private.remove_signed_out_devices() removes the phone from their conversations.';

create index devices_signed_out_at_idx on public.devices (signed_out_at) where signed_out_at is not null;

create function public.device_set_signed_out(_device_id uuid, _locked_at timestamptz) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
begin
  -- The first date stays: signing out again while still locked doesn't restart the 90 days.
  update public.devices d
  set signed_out_at = case when _locked_at is null then null
                           else least(d.signed_out_at, _locked_at, now()) end
  where d.id = _device_id and d.org_id = _org and d.profile_id = _me;
  if not found then
    raise exception 'no such device' using errcode = 'MS006';
  end if;
end;
$$;

comment on function public.device_set_signed_out(uuid, timestamptz) is
  'Notes that the caller signed out by hand on one of their phones and when its messages were locked, or with null that they are back. Never later than now, and an earlier date already there stays. Works with Messages off. Tenant anchor: auth.uid()''s own profile; the device must be theirs in that org (MS006).';

revoke execute on function public.device_set_signed_out(uuid, timestamptz) from public, anon;
grant execute on function public.device_set_signed_out(uuid, timestamptz) to authenticated;

-- As before, and a phone that registers again is in use again.
create or replace function public.device_register(_device_id uuid, _credential_key bytea) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _owner uuid;
  _key bytea;
begin
  if _device_id is null or _credential_key is null
     or octet_length(_credential_key) not between 16 and 1024 then
    raise exception 'a device needs an id and a credential key' using errcode = 'MS005';
  end if;

  -- One person's registrations wait on each other, so two can't both fit
  -- under the cap.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.devices:profile:' || _me::text, 0));

  select d.profile_id, d.credential_key into _owner, _key
  from public.devices d
  where d.id = _device_id;

  if found then
    -- One answer whether the id is another person's or this person's with a
    -- different key, so the refusal doesn't say whose it is.
    if _owner <> _me or _key <> _credential_key then
      raise exception 'that device id is taken' using errcode = 'MS005';
    end if;
    update public.devices d set last_seen_at = now(), signed_out_at = null
    where d.id = _device_id and d.org_id = _org;
    return;
  end if;

  if (select count(*) from public.devices d where d.org_id = _org and d.profile_id = _me) >= 5 then
    raise exception 'a person can have at most five devices' using errcode = 'MS005';
  end if;

  insert into public.devices (id, org_id, profile_id, credential_key)
  values (_device_id, _org, _me, _credential_key);
end;
$$;

-- ── 2. After 90 days ────────────────────────────────────────────────────────
create function private.remove_signed_out_devices()
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  _device record;
begin
  for _device in
    select d.id, d.org_id from public.devices d
    where d.signed_out_at <= now() - interval '90 days'
    order by d.id
  loop
    -- One phone that can't be removed now must not hold up the others. Asked again in the
    -- delete, in case its person came back since the list was read.
    begin
      delete from public.devices d
      where d.id = _device.id and d.org_id = _device.org_id
        and d.signed_out_at <= now() - interval '90 days';
    exception when others then
      raise warning 'signed-out device % not removed: %', _device.id, sqlstate;
    end;
  end loop;
end;
$$;

comment on function private.remove_signed_out_devices() is
  'Removes each phone that was signed out by hand 90 days ago, for every church; the triggers on devices queue its removal in each conversation. Run by the remove-signed-out-devices-nightly job only.';

revoke execute on function private.remove_signed_out_devices() from public;

select cron.schedule('remove-signed-out-devices-nightly', '0 7 * * *', 'select private.remove_signed_out_devices()');

-- As before, with the nightly removal, a database job that makes no request.
create or replace function private.scheduled_jobs_check(_now timestamptz) returns jsonb
  language sql
  stable
  set search_path = ''
as $$
  with firing as (
    select t as at
    from generate_series(
      date_trunc('hour', _now - interval '6 hours') + interval '1 hour',
      date_trunc('hour', _now - interval '15 minutes'),
      interval '1 hour'
    ) as t
  ),
  expected as (
    select f.at, j.jobname,
      -- A job that makes no request has no response to wait for, on its first night either.
      case when j.responses = 0 then 0 when s.first_run > f.at then (
        select count(*)::int
        from cron.job cj
        join cron.job_run_details d using (jobid)
        where cj.jobname = j.jobname
          and d.start_time >= f.at and d.start_time < f.at + interval '15 minutes'
      ) else j.responses end as responses
    from firing f
    cross join lateral (values
      ('send-serving-reminders-hourly', null::int, false, 1),
      ('send-announcement-pushes', null::int, false, 3),
      ('clean-up-expired-data-nightly', 9, false, 1),
      ('fill-every-date-answers-nightly', 8, false, 0),
      ('remove-signed-out-devices-nightly', 7, false, 0),
      ('send-event-reminders-daily', 15, false, 1),
      ('send-event-reminders-daily', 16, false, 1),
      ('send-event-reminders-daily', 17, false, 1),
      ('send-supper-reminders-daily', 15, false, 1),
      ('send-supper-reminders-daily', 16, false, 1),
      ('send-supper-reminders-daily', 17, false, 1),
      ('send-serving-monthly-broadcast', 15, true, 1)
    ) as j(jobname, hour, first_of_month_only, responses)
    cross join lateral (
      select coalesce(
        (
          select min(d.start_time)
          from cron.job cj
          join cron.job_run_details d using (jobid)
          where cj.jobname = j.jobname
            and (j.hour is null or j.hour = extract(hour from d.start_time at time zone 'UTC'))
        ),
        (
          select 'infinity'::timestamptz
          where exists (
            select 1
            from cron.job cj
            join cron.job_run_details d using (jobid)
            where cj.jobname = j.jobname
          )
        ),
        '-infinity'::timestamptz
      ) as first_run
    ) s
    where (j.hour is null or j.hour = extract(hour from f.at at time zone 'UTC'))
      and (not j.first_of_month_only or extract(day from f.at at time zone 'UTC') = 1)
      and s.first_run < f.at + interval '15 minutes'
  ),
  runs as (
    select e.at, e.jobname, (
      select d.status
      from cron.job j
      join cron.job_run_details d using (jobid)
      where j.jobname = e.jobname
        and d.start_time >= e.at and d.start_time < e.at + interval '15 minutes'
      order by d.start_time desc
      limit 1
    ) as status
    from expected e
  ),
  responses as (
    select f.at,
      coalesce(r.status_code::text, case when r.timed_out then 'timed out' else 'no status' end) as result
    from firing f
    join net._http_response r on r.created >= f.at and r.created < f.at + interval '15 minutes'
    where not exists (select 1 from private.message_push_requests m where m.request_id = r.id)
  ),
  tallies as (
    select f.at,
      coalesce((select jsonb_object_agg(result, n) from (
        select result, count(*)::int as n from responses r where r.at = f.at group by result
      ) grouped), '{}'::jsonb) as by_result,
      (select count(*)::int from responses r where r.at = f.at) as total,
      (select coalesce(sum(e.responses), 0)::int from expected e where e.at = f.at) as expected
    from firing f
  ),
  problems as (
    select format('%s at %s: job run is %s', jobname, to_char(at at time zone 'UTC', 'HH24:MI'), coalesce(status, 'missing')) as problem
    from runs where status is distinct from 'succeeded'
    union all
    select format('a job at %s got a 401, so the vault key may match none of the function''s keys', to_char(at at time zone 'UTC', 'HH24:MI'))
    from tallies where by_result ? '401'
    union all
    select format('%s response(s) at %s were not 200', total - coalesce((by_result ->> '200')::int, 0), to_char(at at time zone 'UTC', 'HH24:MI'))
    from tallies where total <> coalesce((by_result ->> '200')::int, 0)
    union all
    select format('expected %s response(s) at %s, found %s', expected, to_char(at at time zone 'UTC', 'HH24:MI'), total)
    from tallies where total <> expected
  )
  select jsonb_build_object(
    'window', jsonb_build_object('from', (select min(at) from firing), 'to', (select max(at) from firing)),
    'jobs', (select coalesce(jsonb_object_agg(to_char(at at time zone 'UTC', 'HH24:MI') || ' ' || jobname, coalesce(status, 'missing')), '{}'::jsonb) from runs),
    'responses', (select coalesce(jsonb_object_agg(to_char(at at time zone 'UTC', 'HH24:MI'), by_result), '{}'::jsonb) from tallies),
    'problems', (select coalesce(jsonb_agg(problem), '[]'::jsonb) from problems)
  );
$$;

-- ── 3. Which sign-in a phone's notifications belong to ──────────────────────
alter table public.push_devices add column session_id uuid;

comment on column public.push_devices.session_id is
  'The sign-in (auth.sessions.id) that last registered this phone, read from the caller''s own token. No foreign key: a row whose sign-in is gone is how the server knows the phone was signed out. Null on a phone that has not registered since this column was added.';

-- As before, and the phone's sign-in is kept, by app versions already installed too.
create or replace function public.register_push_device(p_token text, p_platform text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _profile uuid := auth.uid();
  _org uuid;
  _reminders boolean;
  _announcements boolean;
  -- The sign-in this phone is using, so pushes know when it has ended.
  _session uuid := (auth.jwt() ->> 'session_id')::uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  -- Locked, so a choice changed at the same moment waits and then reaches this phone too.
  select c.push_reminders, c.push_announcements into _reminders, _announcements
  from public.notification_choices c
  where c.profile_id = _profile and c.org_id = _org
  for update;

  insert into public.push_devices (org_id, profile_id, expo_push_token, platform, event_reminders, announcements, session_id)
  values (_org, _profile, p_token, p_platform, coalesce(_reminders, true), coalesce(_announcements, true), _session)
  on conflict (expo_push_token) do update
    set org_id = excluded.org_id,
        profile_id = excluded.profile_id,
        platform = excluded.platform,
        last_seen_at = now(),
        is_paused = false,
        event_reminders = excluded.event_reminders,
        announcements = excluded.announcements,
        session_id = excluded.session_id,
        messages = case when push_devices.profile_id = excluded.profile_id
                        then push_devices.messages else true end,
        created_at = case when push_devices.profile_id = excluded.profile_id
                          then push_devices.created_at else now() end;
end;
$$;

create function public.push_devices_signed_in(_org_id uuid, _tokens text[]) returns setof text
  language sql stable security definer
  set search_path = ''
as $$
  select v.expo_push_token
  from public.push_devices v
  where v.org_id = _org_id
    and v.expo_push_token = any (_tokens)
    and exists (
      select 1 from auth.sessions s
      where s.user_id = v.profile_id
        and (v.session_id is null or s.id = v.session_id)
        and (s.not_after is null or s.not_after > now()));
$$;

comment on function public.push_devices_signed_in(uuid, text[]) is
  'Of these phones in the church, the push tokens of those whose sign-in still exists, so a message is never put in a notification to a phone that was signed out. A phone with no session_id yet counts while its person has any live sign-in. Service role only. Tenant anchor: _org_id, which each row must carry.';

revoke execute on function public.push_devices_signed_in(uuid, text[]) from public, anon, authenticated;
grant execute on function public.push_devices_signed_in(uuid, text[]) to service_role;

-- ── 4. Whether a sign-in really ended ───────────────────────────────────────
create function public.sign_in_state(_profile_id uuid, _session_id uuid) returns text
  language sql stable security definer
  set search_path = ''
as $$
  select case
    when _profile_id is null then 'active'
    when not exists (select 1 from auth.users u where u.id = _profile_id) then 'no_account'
    when _session_id is null then 'active'
    when exists (
      select 1 from auth.sessions s
      where s.id = _session_id and s.user_id = _profile_id
        and (s.not_after is null or s.not_after > now())) then 'active'
    else 'ended'
  end;
$$;

comment on function public.sign_in_state(uuid, uuid) is
  'For a phone that finds itself signed out and must know before it deletes anything: active, ended or no_account. Called without a session, so anon may run it. It reads auth.users and auth.sessions only and answers one word about ids the phone already holds; both are random, so it can''t be used to list anyone.';

revoke execute on function public.sign_in_state(uuid, uuid) from public;
grant execute on function public.sign_in_state(uuid, uuid) to anon, authenticated;
