-- private.scheduled_jobs_check(): the rules scripts/check-scheduled-jobs.sql
-- runs against the hosted database, run here against made-up firings on a
-- day no local job ever fired.
--
-- Run locally through the shared stack's container (never `supabase test db`):
--
--   docker exec -i supabase_db_small-group-hub \
--     psql -U postgres -d postgres -f - < supabase/tests/scheduled_jobs_check_suite.sql

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create temp sequence run_ids start 900000000000;
create function pg_temp.ran(_job text, _at timestamptz, _status text default 'succeeded') returns void language sql as $$
  insert into cron.job_run_details (jobid, runid, database, username, command, status, start_time, end_time)
  select jobid, nextval('run_ids'), 'postgres', current_user, 'select 1', _status,
         _at + interval '5 seconds', _at + interval '6 seconds'
  from cron.job where jobname = _job;
$$;

create temp sequence response_ids start 900000000000;
create function pg_temp.answered(_at timestamptz, _status int, _timed_out boolean default false) returns void language sql as $$
  insert into net._http_response (id, status_code, timed_out, created)
  values (nextval('response_ids'), _status, _timed_out, _at + interval '40 seconds');
$$;

-- The announcement job fires every 5 minutes; a firing's window sees its
-- runs at :00, :05 and :10.
create function pg_temp.pushed(_at timestamptz) returns void language sql as $$
  select pg_temp.ran('send-announcement-pushes', _at + m * interval '5 minutes')
  from generate_series(0, 2) as m;
  select pg_temp.answered(_at + m * interval '5 minutes', 200)
  from generate_series(0, 2) as m;
$$;

create function pg_temp.problems(_now timestamptz) returns text language sql stable as $$
  select (private.scheduled_jobs_check(_now) -> 'problems')::text;
$$;

-- A whole clean window: every hourly firing from 04:00 to 09:00, the nightly
-- removal of signed-out phones at 07:00 and the nightly fill at 08:00, which
-- make no request, and the nightly cleanup at 09:00, each run succeeded and
-- each request answered 200.
do $$
declare h int;
begin
  for h in 4..9 loop
    perform pg_temp.ran('send-serving-reminders-hourly', make_timestamptz(2031, 3, 5, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2031, 3, 5, h, 0, 0, 'UTC'), 200);
    perform pg_temp.pushed(make_timestamptz(2031, 3, 5, h, 0, 0, 'UTC'));
  end loop;
  perform pg_temp.ran('remove-signed-out-devices-nightly', '2031-03-05T07:00:00Z');
  perform pg_temp.ran('fill-every-date-answers-nightly', '2031-03-05T08:00:00Z');
  perform pg_temp.ran('clean-up-expired-data-nightly', '2031-03-05T09:00:00Z');
  perform pg_temp.answered('2031-03-05T09:00:00Z', 200);
end $$;

select is(pg_temp.problems('2031-03-05T09:30:00Z'), '[]', 'a clean six hours reports no problem');
select is(
  (select count(*)::int from jsonb_object_keys(private.scheduled_jobs_check('2031-03-05T09:30:00Z') -> 'jobs')),
  15, 'six hourly firings, six announcement firings, the nightly removal, the nightly fill and the nightly cleanup are each checked');
select is(
  private.scheduled_jobs_check('2031-03-05T09:30:00Z') -> 'responses' -> '09:00',
  '{"200": 5}'::jsonb, 'the 09:00 firing''s five responses are counted');
select is(
  private.scheduled_jobs_check('2031-03-05T09:30:00Z') -> 'window',
  '{"from": "2031-03-05T04:00:00+00:00", "to": "2031-03-05T09:00:00+00:00"}'::jsonb,
  'the window is the six firings before the check');
select is(
  private.scheduled_jobs_check('2031-03-05T09:05:00Z') -> 'window' ->> 'to',
  '2031-03-05T08:00:00+00:00',
  'a firing whose 15 minutes are still open is not checked yet');
select ok(private.scheduled_jobs_check('2031-03-05T09:30:00Z')::text not like '%return_message%'
  and private.scheduled_jobs_check('2031-03-05T09:30:00Z')::text not like '%content%',
  'the result names no return message or response body');

-- A message push is a pg_net request too, made whenever someone sends a
-- message; its answers, a refusal included, are not a scheduled job's.
savepoint message_push;
with pushed as (
  insert into net._http_response (id, status_code, timed_out, created)
  values (nextval('response_ids'), 200, false, '2031-03-05T09:02:00Z'),
         (nextval('response_ids'), 500, false, '2031-03-05T09:03:00Z')
  returning id
)
insert into private.message_push_requests (request_id) select id from pushed;
select is(pg_temp.problems('2031-03-05T09:30:00Z'), '[]', 'a message push''s answers are left out of the check');
select is(
  private.scheduled_jobs_check('2031-03-05T09:30:00Z') -> 'responses' -> '09:00',
  '{"200": 5}'::jsonb, 'and out of the firing''s count');
rollback to savepoint message_push;

-- A later window: the hourly job at 10:00 never ran, at 11:00 got a 500,
-- at 12:00 answered nothing, and at 13:00 got a 401.
do $$
declare h int;
begin
  for h in 10..15 loop
    perform pg_temp.pushed(make_timestamptz(2031, 3, 5, h, 0, 0, 'UTC'));
  end loop;
  perform pg_temp.answered('2031-03-05T10:00:00Z', 200);
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-03-05T11:00:00Z');
  perform pg_temp.answered('2031-03-05T11:00:00Z', 500);
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-03-05T12:00:00Z');
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-03-05T13:00:00Z');
  perform pg_temp.answered('2031-03-05T13:00:00Z', 401);
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-03-05T14:00:00Z');
  perform pg_temp.answered('2031-03-05T14:00:00Z', 200);
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-03-05T15:00:00Z', 'failed');
  perform pg_temp.ran('send-event-reminders-daily', '2031-03-05T15:00:00Z');
  perform pg_temp.answered('2031-03-05T15:00:00Z', 200);
  perform pg_temp.answered('2031-03-05T15:00:00Z', null, true);
  perform pg_temp.ran('send-supper-reminders-daily', '2031-03-05T15:00:00Z');
  perform pg_temp.answered('2031-03-05T15:00:00Z', 200);
end $$;

select is(
  (select jsonb_agg(p order by p) from jsonb_array_elements_text(private.scheduled_jobs_check('2031-03-05T15:30:00Z') -> 'problems') p),
  jsonb_build_array(
    '1 response(s) at 11:00 were not 200',
    '1 response(s) at 13:00 were not 200',
    '1 response(s) at 15:00 were not 200',
    'a job at 13:00 got a 401, so the vault key may match none of the function''s keys',
    'expected 4 response(s) at 12:00, found 3',
    'send-serving-reminders-hourly at 10:00: job run is missing',
    'send-serving-reminders-hourly at 15:00: job run is failed'
  ),
  'a missing run, a 500, a missing response, a 401, a failed run and a timeout are each named with their hour');
select is(
  private.scheduled_jobs_check('2031-03-05T15:30:00Z') -> 'responses' -> '15:00',
  '{"200": 5, "timed out": 1}'::jsonb, 'a timed-out response is counted as such');

-- The 1st of the month at 15:00 expects the monthly broadcast too.
do $$
declare h int;
begin
  for h in 10..15 loop
    perform pg_temp.pushed(make_timestamptz(2031, 4, 1, h, 0, 0, 'UTC'));
  end loop;
  perform pg_temp.ran('send-serving-reminders-hourly', '2031-04-01T15:00:00Z');
  perform pg_temp.ran('send-event-reminders-daily', '2031-04-01T15:00:00Z');
  perform pg_temp.ran('send-supper-reminders-daily', '2031-04-01T15:00:00Z');
  perform pg_temp.ran('send-serving-monthly-broadcast', '2031-04-01T15:00:00Z');
  perform pg_temp.answered('2031-04-01T15:00:00Z', 200);
  perform pg_temp.answered('2031-04-01T15:00:00Z', 200);
  perform pg_temp.answered('2031-04-01T15:00:00Z', 200);
end $$;

select is(
  (select jsonb_agg(p order by p) from jsonb_array_elements_text(private.scheduled_jobs_check('2031-04-01T15:20:00Z') -> 'problems') p),
  jsonb_build_array(
    'expected 4 response(s) at 10:00, found 3',
    'expected 4 response(s) at 11:00, found 3',
    'expected 4 response(s) at 12:00, found 3',
    'expected 4 response(s) at 13:00, found 3',
    'expected 4 response(s) at 14:00, found 3',
    'expected 7 response(s) at 15:00, found 6',
    'send-serving-reminders-hourly at 10:00: job run is missing',
    'send-serving-reminders-hourly at 11:00: job run is missing',
    'send-serving-reminders-hourly at 12:00: job run is missing',
    'send-serving-reminders-hourly at 13:00: job run is missing',
    'send-serving-reminders-hourly at 14:00: job run is missing'
  ),
  'on the 1st, the monthly broadcast is expected at 15:00 too, and every hour with nothing is named');

-- A clean window but for one announcement firing that never answered.
do $$
declare h int;
begin
  for h in 4..9 loop
    perform pg_temp.ran('send-serving-reminders-hourly', make_timestamptz(2031, 6, 4, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2031, 6, 4, h, 0, 0, 'UTC'), 200);
    perform pg_temp.ran('send-announcement-pushes', make_timestamptz(2031, 6, 4, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2031, 6, 4, h, 0, 0, 'UTC'), 200);
    perform pg_temp.ran('send-announcement-pushes', make_timestamptz(2031, 6, 4, h, 5, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2031, 6, 4, h, 5, 0, 'UTC'), 200);
    perform pg_temp.ran('send-announcement-pushes', make_timestamptz(2031, 6, 4, h, 10, 0, 'UTC'));
    if h <> 7 then
      perform pg_temp.answered(make_timestamptz(2031, 6, 4, h, 10, 0, 'UTC'), 200);
    end if;
  end loop;
  perform pg_temp.ran('remove-signed-out-devices-nightly', '2031-06-04T07:00:00Z');
  perform pg_temp.ran('fill-every-date-answers-nightly', '2031-06-04T08:00:00Z');
  perform pg_temp.ran('clean-up-expired-data-nightly', '2031-06-04T09:00:00Z');
  perform pg_temp.answered('2031-06-04T09:00:00Z', 200);
end $$;

select is(pg_temp.problems('2031-06-04T09:30:00Z'), '["expected 4 response(s) at 07:00, found 3"]',
  'an announcement firing with no response is named with its hour');

-- A job scheduled partway through a window: the hours before its first run
-- are not expected, on a day earlier than any other run.
do $$
begin
  perform pg_temp.ran('send-serving-reminders-hourly', '2025-03-05T12:00:00Z');
  perform pg_temp.answered('2025-03-05T12:00:00Z', 200);
end $$;

select is(pg_temp.problems('2025-03-05T12:30:00Z'), '[]',
  'the hours before a job first ran are not reported as missing');
select is(
  private.scheduled_jobs_check('2025-03-05T12:30:00Z') -> 'jobs',
  '{"12:00 send-serving-reminders-hourly": "succeeded"}'::jsonb,
  'only the firing since the job''s first run is checked');
select is(
  (select jsonb_agg(p order by p) from jsonb_array_elements_text(private.scheduled_jobs_check('2025-03-05T14:30:00Z') -> 'problems') p),
  jsonb_build_array(
    'expected 1 response(s) at 13:00, found 0',
    'expected 1 response(s) at 14:00, found 0',
    'send-serving-reminders-hourly at 13:00: job run is missing',
    'send-serving-reminders-hourly at 14:00: job run is missing'
  ),
  'a firing missed after the first run is still reported');

-- The event job fires at 15:00, 16:00 and 17:00. The two later hours were
-- added to a job that already ran, so each is expected only from the first
-- time the job ran at that hour.
do $$
begin
  perform pg_temp.ran('send-event-reminders-daily', '2025-03-04T15:00:00Z');
  perform pg_temp.answered('2025-03-04T15:00:00Z', 200);
end $$;

select is(pg_temp.problems('2025-03-04T17:30:00Z'), '[]',
  'an hour a job has never run at is not reported as missing');
select is(
  private.scheduled_jobs_check('2025-03-04T17:30:00Z') -> 'jobs',
  '{"15:00 send-event-reminders-daily": "succeeded"}'::jsonb,
  'only the hour it has run at is checked');

do $$
declare h int;
begin
  for h in 12..17 loop
    perform pg_temp.ran('send-serving-reminders-hourly', make_timestamptz(2025, 3, 6, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2025, 3, 6, h, 0, 0, 'UTC'), 200);
    perform pg_temp.ran('send-serving-reminders-hourly', make_timestamptz(2025, 3, 7, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2025, 3, 7, h, 0, 0, 'UTC'), 200);
  end loop;
  for h in 15..17 loop
    perform pg_temp.ran('send-event-reminders-daily', make_timestamptz(2025, 3, 6, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2025, 3, 6, h, 0, 0, 'UTC'), 200);
  end loop;
  -- The next day its 16:00 firing never ran.
  perform pg_temp.ran('send-event-reminders-daily', '2025-03-07T15:00:00Z');
  perform pg_temp.answered('2025-03-07T15:00:00Z', 200);
  perform pg_temp.ran('send-event-reminders-daily', '2025-03-07T17:00:00Z');
  perform pg_temp.answered('2025-03-07T17:00:00Z', 200);
end $$;

select is(pg_temp.problems('2025-03-06T17:30:00Z'), '[]',
  'the event job''s three firings, each answered 200, report no problem');
select is(
  private.scheduled_jobs_check('2025-03-06T17:30:00Z') -> 'responses' -> '16:00',
  '{"200": 2}'::jsonb, 'the 16:00 firing expects the event job''s response beside the hourly one');
select is(
  (select jsonb_agg(p order by p) from jsonb_array_elements_text(private.scheduled_jobs_check('2025-03-07T17:30:00Z') -> 'problems') p),
  jsonb_build_array(
    'expected 2 response(s) at 16:00, found 1',
    'send-event-reminders-daily at 16:00: job run is missing'
  ),
  'a 16:00 firing missed after the job first ran at that hour is reported');

-- The announcement job first runs whenever its migration lands, mostly
-- partway through an hour. Its earlier runs are set aside so these are its
-- first.
create function pg_temp.first_pushes_from(_first timestamptz) returns void language plpgsql as $$
declare h int;
begin
  delete from cron.job_run_details
  where jobid = (select jobid from cron.job where jobname = 'send-announcement-pushes');
  for h in 9..14 loop
    perform pg_temp.ran('send-serving-reminders-hourly', make_timestamptz(2031, 7, 2, h, 0, 0, 'UTC'));
    perform pg_temp.answered(make_timestamptz(2031, 7, 2, h, 0, 0, 'UTC'), 200);
  end loop;
  perform pg_temp.ran('clean-up-expired-data-nightly', '2031-07-02T09:00:00Z');
  perform pg_temp.answered('2031-07-02T09:00:00Z', 200);
  perform pg_temp.ran('send-announcement-pushes', _first + m * interval '5 minutes')
  from generate_series(0, (extract(epoch from '2031-07-02T14:15:00Z'::timestamptz - _first) / 300)::int - 1) as m;
  perform pg_temp.answered(_first + m * interval '5 minutes', 200)
  from generate_series(0, (extract(epoch from '2031-07-02T14:15:00Z'::timestamptz - _first) / 300)::int - 1) as m;
end $$;

savepoint first_run;
do $$ begin perform pg_temp.first_pushes_from('2031-07-02T11:40:00Z'); end $$;
select is(pg_temp.problems('2031-07-02T14:30:00Z'), '[]',
  'a job first run after its hour''s window is expected from the next hour');
rollback to savepoint first_run;

do $$ begin perform pg_temp.first_pushes_from('2031-07-02T11:05:00Z'); end $$;
select is(pg_temp.problems('2031-07-02T14:30:00Z'), '[]',
  'a job first run inside a window is expected there only as often as it ran');
select is(
  private.scheduled_jobs_check('2031-07-02T14:30:00Z') -> 'responses' -> '11:00',
  '{"200": 3}'::jsonb, 'that window counts the hourly response and its two');
rollback to savepoint first_run;

-- The hosted check runs with a read-only token, as supabase_read_only_user.
select ok(
  has_function_privilege('supabase_read_only_user', 'private.scheduled_jobs_check(timestamptz)', 'execute'),
  'the read-only role can run the scheduled jobs check'
);
select ok(
  not has_function_privilege('supabase_read_only_user', 'private.schedule_edge_reminder(text, text, text, jsonb, integer)', 'execute'),
  'the read-only role cannot schedule a job'
);

-- pg_net's 5 second default gave up on the nightly cleanup.
select ok(
  (select command like '%timeout_milliseconds := 120000%' from cron.job where jobname = 'clean-up-expired-data-nightly'),
  'the nightly cleanup waits up to 120 seconds for its function'
);

select * from finish();
rollback;
