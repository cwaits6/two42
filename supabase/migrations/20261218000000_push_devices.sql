-- Phone notifications: the phones a member signed in on, the two functions
-- the phone app registers and forgets one through, the record that keeps
-- each announcement to one push, and the job that sends them.

-- ── push_devices ────────────────────────────────────────────────────────────
-- One row per phone. A member reads their own rows and flips the two
-- switches directly; every other write goes through the functions below, so
-- the row's org and person always come from the caller's own profile.
create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid not null,
  expo_push_token text not null unique
    check (expo_push_token ~ '^Expo(nent)?PushToken\[[^]]{1,200}\]$'),
  platform text not null check (platform in ('ios', 'android')),
  event_reminders boolean not null default true,
  announcements boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint push_devices_profile_id_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index push_devices_org_profile_idx on public.push_devices (org_id, profile_id);

alter table public.push_devices enable row level security;

create policy "org isolation" on public.push_devices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Members can view their own phones" on public.push_devices
  for select to authenticated
  using (profile_id = (select auth.uid()));

create policy "Members can change their own phones' switches" on public.push_devices
  for update to authenticated
  using      (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

revoke all on public.push_devices from anon, authenticated;
grant select on public.push_devices to authenticated;
grant update (event_reminders, announcements) on public.push_devices to authenticated;

-- ── register_push_device / unregister_push_device ──────────────────────────
-- SECURITY DEFINER bypasses row security, so these bodies are the tenant
-- boundary: the org and person come from auth.uid()'s own profile, never a
-- parameter.

-- Called after sign-in and on every app start. A token is one phone's push
-- address, so a token already on file moves to whoever signs in on that
-- phone now, and the switches go back to on for the new person.
create function public.register_push_device(p_token text, p_platform text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _profile uuid := auth.uid();
  _org uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
  values (_org, _profile, p_token, p_platform)
  on conflict (expo_push_token) do update
    set org_id = excluded.org_id,
        profile_id = excluded.profile_id,
        platform = excluded.platform,
        last_seen_at = now(),
        event_reminders = case when push_devices.profile_id = excluded.profile_id
                               then push_devices.event_reminders else true end,
        announcements = case when push_devices.profile_id = excluded.profile_id
                             then push_devices.announcements else true end,
        created_at = case when push_devices.profile_id = excluded.profile_id
                          then push_devices.created_at else now() end;
end;
$$;

revoke execute on function public.register_push_device(text, text) from public, anon;
grant execute on function public.register_push_device(text, text) to authenticated;

-- Called on sign-out. Forgets the phone only if it is the caller's own.
create function public.unregister_push_device(p_token text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _profile uuid := auth.uid();
  _org uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  delete from public.push_devices d
  where d.expo_push_token = p_token
    and d.profile_id = _profile
    and d.org_id = _org;
end;
$$;

revoke execute on function public.unregister_push_device(text) from public, anon;
grant execute on function public.unregister_push_device(text) to authenticated;

-- ── announcement_push_sends ─────────────────────────────────────────────────
-- One row per announcement send-announcement-pushes has claimed. The job
-- inserts the row before it pushes, so a rerun or an overlapping firing
-- never pushes the same announcement twice, and sets attempted_at just before
-- the push goes out: a later firing takes over a stale claim only while
-- attempted_at is null. Service key only.
alter table public.announcements
  add constraint announcements_id_org_unique unique (id, org_id);

create table public.announcement_push_sends (
  announcement_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  attempted_at timestamptz,
  constraint announcement_push_sends_announcement_fkey
    foreign key (announcement_id, org_id) references public.announcements (id, org_id) on delete cascade
);

create index announcement_push_sends_org_id_idx on public.announcement_push_sends (org_id);

alter table public.announcement_push_sends enable row level security;

create policy "org isolation" on public.announcement_push_sends
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

revoke all on public.announcement_push_sends from anon, authenticated;

-- ── Schedule ────────────────────────────────────────────────────────────────
select private.schedule_edge_reminder(
  'send-announcement-pushes',
  '*/5 * * * *',
  '/functions/v1/send-announcement-pushes',
  '{}'::jsonb,
  120000
);

-- The check counts each expected job's responses in the first 15 minutes of
-- every hourly firing: the announcement job fires three times in that window,
-- at :00, :05 and :10. A firing whose window is still open is left to the
-- next check, so a check early in the hour reports no shortage for it. A job
-- first runs whenever its migration lands, so the
-- window holding its first run expects only the runs it actually made, and an
-- earlier window expects nothing of it.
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
      case when s.first_run > f.at then (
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
