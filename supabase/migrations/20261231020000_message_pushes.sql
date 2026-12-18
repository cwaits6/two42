-- A push for each new message. The sender's phone marks the rows that should
-- push (a text, a photo, a mention) through a new mls_message_send overload;
-- every other row, and every row from an app version without the overload,
-- stays unmarked. A marked row calls the send-message-pushes edge function
-- over pg_net, and the function pushes the encrypted row to the phones of
-- everyone who reads the conversation, but the sender and those who muted it.
--
-- What the mark tells the server: that a row is worth a notification. Never
-- its text, who wrote it in the chat, or whom it mentions; the server already
-- knew which device sent it.

-- ── 1. The mark ──────────────────────────────────────────────────────────────
alter table public.mls_messages
  add column notify boolean not null default false;

comment on column public.mls_messages.notify is
  'True when the sender''s phone asked for a notification for this application message: a new text, photo or mention. Edits, deletes, reactions, Seen and Typing… are false, as are commits, welcomes and proposals. It reveals that a row is worth a notification, never its text, its author in the chat or whom it mentions. Set only by mls_message_send(..., _notify).';

comment on table public.mls_messages is
  'One MLS message: an application message (text, a reaction, an edit, a delete, a mention, Seen, Typing…, all indistinguishable here but for the notify mark, which says only that the row is worth a notification), a commit, a welcome or a proposal. ciphertext is opaque to the server. Written only by mls_message_send() and conversation_commit(), which assign seq; no client role inserts, updates or deletes. Kept until its conversation goes. The unique (conversation_id, seq) index serves rows after and before a sequence number.';

-- ── 2. Sending with the mark ─────────────────────────────────────────────────
-- A new overload, not a new default on the old one: a sixth argument with a
-- default on both would make every call that names six arguments ambiguous.
-- _id and _notify have no default here, so a call naming five or six
-- arguments, as every installed app version makes, reaches only the old one.
create function public.mls_message_send(
  _conversation_id uuid,
  _device_id uuid,
  _content_type text,
  _epoch bigint,
  _ciphertext bytea,
  _id uuid,
  _notify boolean
) returns bigint
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _current bigint;
  _seq bigint;
  _existing record;
begin
  if _content_type is null or _content_type not in ('application', 'proposal')
     or _epoch is null or _ciphertext is null
     or octet_length(_ciphertext) not between 1 and 65536 then
    raise exception 'send an application message or a proposal of at most 65536 bytes' using errcode = 'MS005';
  end if;

  -- Checked before the lock, so nobody outside a conversation can hold its row.
  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_lock(_org, _me, array[_device_id]);
  -- After the device, as delete_person() goes: the sender row's foreign key
  -- needs the profile.
  perform 1 from public.profiles p where p.id = _me and p.org_id = _org for key share;

  -- The lock is what orders the conversation: one writer at a time takes the
  -- next sequence number.
  select c.epoch, c.last_seq into _current, _seq
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org
  for update;

  if _id is not null then
    select m.seq, m.conversation_id, m.sender_device_id into _existing
    from public.mls_messages m
    where m.id = _id;
    if found then
      if _existing.conversation_id = _conversation_id and _existing.sender_device_id = _device_id
         and exists (
           select 1 from public.devices d
           where d.id = _device_id and d.org_id = _org and d.profile_id = _me) then
        return _existing.seq;
      end if;
      raise exception 'that id is taken' using errcode = 'MS005';
    end if;
  end if;

  -- Asked again under the lock: the caller may have left while this waited.
  if not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_allowed(_org, _me, _device_id);

  if _epoch <> _current then
    raise exception 'the conversation is at a later epoch' using errcode = 'MS008';
  end if;

  _seq := _seq + 1;
  _id := coalesce(_id, gen_random_uuid());
  insert into public.mls_messages (id, org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext, notify)
  values (_id, _org, _conversation_id, _seq, _device_id, _content_type, _epoch, _ciphertext,
          coalesce(_notify, false) and _content_type = 'application');
  insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
  values (_id, _org, _conversation_id, _me);

  update public.conversations c set last_seq = _seq
  where c.id = _conversation_id and c.org_id = _org;
  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _seq;
end;
$$;

comment on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean) is
  'Stores one application message or proposal from one of the caller''s devices and returns the sequence number the server gave it, as the six-argument form does. _notify marks an application message as worth a notification (a new text, photo or mention), which pushes it to the other readers'' phones; it is ignored for a proposal. Sending again with the same _id returns the first sequence number and changes nothing. Tenant anchor: auth.uid()''s own profile; the conversation and the device must be in that org, the caller must be able to post in the conversation and own the device (MS003). MS001 Messages off, MS002 too fast, MS005 bad input, MS008 a later epoch.';

revoke execute on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean) from public, anon;
grant execute on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid, boolean) to authenticated;

-- The six-argument form, which installed app versions call, now stores an
-- unmarked row through the new one.
create or replace function public.mls_message_send(
  _conversation_id uuid,
  _device_id uuid,
  _content_type text,
  _epoch bigint,
  _ciphertext bytea,
  _id uuid default null
) returns bigint
  language sql security invoker
  set search_path = ''
as $$
  select public.mls_message_send(_conversation_id, _device_id, _content_type, _epoch, _ciphertext, _id, false);
$$;

comment on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid) is
  'Stores one application message or proposal from one of the caller''s devices and returns the sequence number the server gave it; the row is never pushed. The form app versions before message pushes call. Refused unless made in the conversation''s current epoch (MS008), so a phone applies any commit it has missed before it sends. Sending again with the same _id returns the first sequence number. Tenant anchor: auth.uid()''s own profile, through the seven-argument form, which makes every check. MS001 Messages off, MS002 too fast, MS003 not allowed, MS005 bad input.';

-- ── 3. Who a marked row is pushed to ────────────────────────────────────────
-- conversation_readers() decides who reads it, as it does for the realtime
-- broadcast. Mute is honoured here until the phone can hide a muted
-- conversation's push itself: that needs Apple's notification filtering
-- entitlement, and once it is granted this stops filtering on mute.
create function public.message_push_recipients(_message_id uuid, _org_id uuid)
returns table (profile_id uuid)
  language sql stable security definer
  set search_path = ''
as $$
  select r.profile_id
  from public.mls_messages m
  left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
  cross join lateral public.conversation_readers(m.conversation_id) as r(profile_id)
  where m.id = _message_id
    and m.org_id = _org_id
    and m.content_type = 'application'
    and m.notify
    and r.profile_id is distinct from s.profile_id
    and not exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = m.conversation_id and cm.org_id = m.org_id
        and cm.profile_id = r.profile_id and cm.muted)
    and not exists (
      select 1 from public.blocked_people b
      where b.org_id = m.org_id and b.blocker_id = r.profile_id and b.blocked_id = s.profile_id);
$$;

comment on function public.message_push_recipients(uuid, uuid) is
  'The people a marked application message is pushed to: everyone who reads its conversation now (conversation_readers()), but its sender, anyone who muted the conversation, and anyone who blocked the sender. Nothing for an unmarked row, another kind of row, or a row outside _org_id. Tenant anchor: the mls_messages row, which must carry _org_id; the readers are the conversation''s, in that same org. service_role only: send-message-pushes calls it with the org the row''s own trigger sent.';

revoke execute on function public.message_push_recipients(uuid, uuid) from public, anon, authenticated;
grant execute on function public.message_push_recipients(uuid, uuid) to service_role;

-- ── 4. The call to the edge function ────────────────────────────────────────
-- Each request pg_net makes for a message push, so the scheduled jobs check
-- can tell them from the scheduled jobs' own responses: pg_net keeps neither
-- the URL nor the body with a response.
create table private.message_push_requests (
  request_id bigint primary key,
  created_at timestamptz not null default now()
);

comment on table private.message_push_requests is
  'The pg_net request id of each call mls_messages_push() made, so private.scheduled_jobs_check() leaves their responses out. Holds no org, conversation or message. Rows older than a day are deleted hourly by the prune-message-push-requests job.';

revoke all on private.message_push_requests from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_read_only_user') then
    grant select on private.message_push_requests to supabase_read_only_user;
  end if;
end $$;

-- After the row commits, pg_net posts the row's id and org and nothing else.
-- The project URL and service key are the scheduled jobs' Vault secrets;
-- where they are missing (a local stack, CI) nothing is sent. A failure here
-- never refuses the message: a push is worth less than the message.
create function public.mls_messages_push() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _url text;
  _key text;
  _request bigint;
begin
  select s.decrypted_secret into _url from vault.decrypted_secrets s where s.name = 'cron_project_url';
  select s.decrypted_secret into _key from vault.decrypted_secrets s where s.name = 'cron_service_role_key';
  if _url is null or _key is null then
    return null;
  end if;
  begin
    _request := net.http_post(
      url := _url || '/functions/v1/send-message-pushes',
      body := jsonb_build_object('message_id', new.id, 'org_id', new.org_id),
      headers := jsonb_build_object('Authorization', 'Bearer ' || _key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 30000
    );
    insert into private.message_push_requests (request_id) values (_request);
  exception when others then
    raise warning 'message push not requested: %', sqlstate;
  end;
  return null;
end;
$$;

comment on function public.mls_messages_push() is
  'Trigger on mls_messages: for a marked application message, asks send-message-pushes over pg_net to push it, with the row''s id and org_id only. Nothing when the Vault secrets are missing; a failed request is a warning, never a refused message. Tenant anchor: the new row''s own org_id, which the function filters every read on.';

revoke execute on function public.mls_messages_push() from public, anon, authenticated;

create trigger mls_messages_push
  after insert on public.mls_messages
  for each row
  when (new.content_type = 'application' and new.notify)
  execute function public.mls_messages_push();

select cron.schedule(
  'prune-message-push-requests',
  '23 * * * *',
  $$delete from private.message_push_requests where created_at < now() - interval '1 day'$$
);

-- ── 5. The scheduled jobs check, without message pushes ─────────────────────
-- As in 20261218000000_push_devices.sql, with one change: a response to a
-- message push request is not counted against any job.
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
