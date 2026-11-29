-- The nightly cleanup was scheduled before schedule_edge_reminder took a
-- timeout, so pg_net gives up on it after its 5 second default and records no
-- status while the function keeps working. Give it the reminders' budget.
-- cron.schedule() upserts by job name.
select private.schedule_edge_reminder(
  'clean-up-expired-data-nightly',
  '0 9 * * *',
  '/functions/v1/clean-up-expired-data',
  '{}'::jsonb,
  120000
);

-- The Check scheduled jobs workflow queries the hosted project with a
-- read-only access token, which runs the query as supabase_read_only_user.
-- That role already reads cron and net through pg_read_all_data; it needs
-- only this function. The function is STABLE and not SECURITY DEFINER, so it
-- runs with the role's own read-only rights.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant usage on schema private to supabase_read_only_user;
    grant execute on function private.scheduled_jobs_check(timestamptz) to supabase_read_only_user;
  end if;
end $$;
