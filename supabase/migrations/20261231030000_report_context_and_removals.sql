-- Reports carry more, and a church admin can take a reported message down.
--
-- A report can hold up to five earlier messages from the same conversation
-- and photos, each a copy the reporter's phone opened: the server still holds
-- only ciphertext, so these copies and reported_messages.reported_text are the
-- only readable message content it stores, and it cannot check any of them
-- against the ciphertext.
--
-- A removal is a row in message_removals that only report_remove_message()
-- writes, and only for a church admin. The conversation's readers can read
-- it; their phones hide the message because the row exists, never because of
-- anything another phone sent.

-- ── 1. Reports ────────────────────────────────────────────────────────────
alter table public.reported_messages
  add column photo_count smallint not null default 0
    constraint reported_messages_photo_count_check check (photo_count between 0 and 10),
  alter column reported_text drop not null,
  -- A photo can be sent with no words.
  add constraint reported_messages_text_or_photo check (reported_text is not null or photo_count > 0),
  add constraint reported_messages_id_org_unique unique (id, org_id),
  drop constraint reported_messages_resolution_check,
  add constraint reported_messages_resolution_check check (resolution in ('dismissed', 'removed'));

comment on column public.reported_messages.photo_count is
  'How many photos the reporter said the reported message has. Their phone uploads a copy of each to the report-photos bucket as <org_id>/reports/<report id>/<n>.jpg, n from 0. A file may be missing: the upload can fail, and the files go with the reporter''s account.';

comment on table public.reported_messages is
  'A report on a message. reported_text is the copy of the message the reporter''s phone sent; with reported_message_context and the report-photos bucket it is the only readable message content the server stores. Written only by message_report(), report_dismiss(), report_remove_message() and delete_person(). Read by the reporter, by church admins, and by the group''s leaders when the message is in a group chat.';

create table public.reported_message_context (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  report_id uuid not null,
  -- Oldest first, by the server's own order of the rows.
  position smallint not null check (position between 1 and 5),
  message_id uuid not null,
  conversation_id uuid not null,
  -- Read from mls_message_senders when the report is made.
  sender_profile_id uuid,
  -- The reporter's phone's copy. The server cannot check it against the ciphertext.
  body text check (char_length(body) between 1 and 4000),
  -- The earlier message had a photo. No copy of it is stored.
  has_photo boolean not null default false,
  constraint reported_message_context_body_or_photo check (body is not null or has_photo),
  constraint reported_message_context_position_unique unique (report_id, position),
  constraint reported_message_context_message_unique unique (report_id, message_id),
  constraint reported_message_context_report_fkey
    foreign key (report_id, org_id) references public.reported_messages (id, org_id) on delete cascade,
  constraint reported_message_context_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade,
  constraint reported_message_context_sender_fkey
    foreign key (sender_profile_id, org_id) references public.profiles (id, org_id)
    on delete set null (sender_profile_id)
);

comment on table public.reported_message_context is
  'An earlier message sent with a report, at most five per report: the copy of its text the reporter''s phone opened, and whether it had a photo. Written only by message_report(); deleted with the report, with the conversation, and by delete_person() with the reporter''s account. Read by the report''s reporter and by whoever can review it.';

create index reported_message_context_message_idx
  on public.reported_message_context (message_id, conversation_id, org_id);
create index reported_message_context_sender_idx
  on public.reported_message_context (sender_profile_id, org_id) where sender_profile_id is not null;
create index reported_message_context_org_id_idx on public.reported_message_context (org_id);

create table public.message_removals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  message_id uuid not null,
  conversation_id uuid not null,
  -- Null once that church admin's account is deleted: the removal stays.
  removed_by uuid,
  removed_at timestamptz not null default now(),
  constraint message_removals_message_unique unique (message_id),
  constraint message_removals_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade,
  constraint message_removals_removed_by_fkey
    foreign key (removed_by, org_id) references public.profiles (id, org_id)
    on delete set null (removed_by)
);

comment on table public.message_removals is
  'A message a church admin removed. The row is the server''s word that a church admin did it: only report_remove_message() writes it, after checking is_admin(), and no client role inserts, updates or deletes. Phones hide the message when they read the row. The mls_messages row stays, so the conversation''s order is untouched. Read by whoever can read the conversation and by whoever can review its reports.';

create index message_removals_conversation_idx on public.message_removals (conversation_id, org_id);
create index message_removals_removed_by_idx
  on public.message_removals (removed_by, org_id) where removed_by is not null;
create index message_removals_org_id_idx on public.message_removals (org_id);

-- ── 2. Who can read ───────────────────────────────────────────────────────
-- SECURITY DEFINER bypasses row security, so these bodies are the tenant
-- boundary: the report must be in the caller's own org.
create function public.report_readable(_report_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.reported_messages r
    where r.id = _report_id
      and r.org_id = public.app_current_org_id()
      and (r.reporter_id = auth.uid() or public.can_review_reports(r.conversation_id))
  );
$$;

comment on function public.report_readable(uuid) is
  'True when the caller may read the report: they made it, or can_review_reports() admits them. Tenant anchor: the caller''s own org_id, which the report must be in.';

revoke execute on function public.report_readable(uuid) from public, anon;
grant execute on function public.report_readable(uuid) to authenticated;

create function public.report_photo_reviewable(_report_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.reported_messages r
    where r.id = _report_id
      and r.org_id = public.app_current_org_id()
      -- A report whose reporter's account is deleted keeps no photos; one
      -- still stored is waiting to be removed.
      and r.reporter_id is not null
      and public.can_review_reports(r.conversation_id)
  );
$$;

comment on function public.report_photo_reviewable(uuid) is
  'True when the caller may view the report''s photos: can_review_reports() admits them, and the reporter still has an account. The reporter is not among them: their phone already holds the photo. Tenant anchor: the caller''s own org_id, which the report must be in.';

revoke execute on function public.report_photo_reviewable(uuid) from public, anon;
grant execute on function public.report_photo_reviewable(uuid) to authenticated;

-- The share lock makes a deletion of the report, or of the reporter, wait for
-- an upload that holds it. Storage's uploader runs this check in a savepoint it
-- rolls back, which releases the lock before the file's row is written, so a
-- file can still land after the deletion listed the report's files:
-- storage_cleanup_pending_settle() finds those each night.
create function public.report_photo_uploadable(_report_id uuid, _file text) returns boolean
  language plpgsql volatile security definer
  set search_path = ''
as $$
begin
  perform 1 from public.reported_messages r
  where r.id = _report_id
    and r.org_id = public.app_current_org_id()
    and r.reporter_id = auth.uid()
    and r.resolved_at is null
    and _file ~ '^[0-9]\.jpg$'
    and pg_catalog.left(_file, 1)::integer < r.photo_count
  for share;
  return found;
end;
$$;

comment on function public.report_photo_uploadable(uuid, text) is
  'True when the caller may store the file as a photo of the report: the report is theirs and open, and the file is <n>.jpg with n below the report''s photo_count. Takes a share lock on the report, which a deletion of the report or its reporter waits on while it is held; a file that lands after such a deletion is queued by storage_cleanup_pending_settle(). Tenant anchor: the caller''s own org_id, which the report must be in.';

revoke execute on function public.report_photo_uploadable(uuid, text) from public, anon;
grant execute on function public.report_photo_uploadable(uuid, text) to authenticated;

-- ── 3. Row security ───────────────────────────────────────────────────────
alter table public.reported_message_context enable row level security;
alter table public.message_removals enable row level security;

revoke all on public.reported_message_context, public.message_removals from anon, authenticated;
grant select on public.reported_message_context to authenticated;
grant select on public.message_removals to authenticated;

create policy "org isolation" on public.reported_message_context
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Whoever can read a report can view its earlier messages" on public.reported_message_context
  for select to authenticated
  using ((select public.report_readable(report_id)));

create policy "org isolation" on public.message_removals
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- No write policy: the row has to mean a church admin made the removal.
create policy "People in a conversation and report reviewers can view removals" on public.message_removals
  for select to authenticated
  using (
    (select public.can_read_conversation(conversation_id))
    or (select public.can_review_reports(conversation_id))
  );

-- ── 4. Reporting ──────────────────────────────────────────────────────────
-- One function, not an overload beside the old one: two candidates would make
-- a call with only the first three arguments ambiguous. That call still
-- resolves here through the defaults.
drop function public.message_report(uuid, text, text);

create function public.message_report(
  _message_id uuid,
  _text text default null,
  _note text default null,
  _earlier jsonb default '[]'::jsonb,
  _photo_count integer default 0
) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _conversation uuid;
  _type text;
  _sender uuid;
  _seq bigint;
  _clean_text text := nullif(pg_catalog.btrim(coalesce(_text, '')), '');
  _clean_note text := nullif(pg_catalog.btrim(coalesce(_note, '')), '');
  _photos integer := coalesce(_photo_count, 0);
  _items jsonb := coalesce(_earlier, '[]'::jsonb);
  _item_count integer;
  _valid integer;
  _id uuid;
begin
  -- delete_person() holds this row from before it reads what the person sent
  -- with their reports, so a report commits before that read or finds no login.
  perform 1 from auth.users u where u.id = _me for key share;
  if not found then
    raise exception 'no such message' using errcode = 'MS006';
  end if;

  select m.conversation_id, m.content_type, m.seq, s.profile_id into _conversation, _type, _seq, _sender
  from public.mls_messages m
  left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
  where m.id = _message_id and m.org_id = _org
  for key share of m;
  if not found or not public.conversation_reader(_conversation, _me) then
    raise exception 'no such message' using errcode = 'MS006';
  end if;
  if _type <> 'application' or _sender is not distinct from _me
     or _photos < 0 or _photos > 10
     or (_clean_text is null and _photos = 0)
     or char_length(_clean_text) > 4000 or char_length(_clean_note) > 1000 then
    raise exception 'report someone else''s message, with its text (at most 4000 characters) or its photos (at most 10), and a note of at most 1000'
      using errcode = 'MS005';
  end if;

  if pg_catalog.jsonb_typeof(_items) <> 'array' then
    raise exception 'earlier messages must be a list' using errcode = 'MS005';
  end if;
  _item_count := pg_catalog.jsonb_array_length(_items);
  if _item_count > 5 then
    raise exception 'at most 5 earlier messages' using errcode = 'MS005';
  end if;

  insert into public.reported_messages
    (org_id, message_id, conversation_id, reporter_id, sender_profile_id, reported_text, note, photo_count)
  values (_org, _message_id, _conversation, _me, _sender, _clean_text, _clean_note, _photos)
  on conflict (message_id, reporter_id) do nothing
  returning id into _id;

  if _id is null then
    select r.id into _id
    from public.reported_messages r
    where r.message_id = _message_id and r.reporter_id = _me and r.org_id = _org;
    return _id;
  end if;

  -- Every item has to be a different application row of this conversation
  -- from before the reported one, with text or a photo. One that isn't is
  -- left out here, and the count below then refuses the whole report.
  insert into public.reported_message_context
    (org_id, report_id, position, message_id, conversation_id, sender_profile_id, body, has_photo)
  select _org, _id, pg_catalog.row_number() over (order by e.seq), e.id, _conversation,
         e.sender_profile_id, e.body, e.has_photo
  from (
    select distinct on (m.id) m.id, m.seq, s.profile_id as sender_profile_id, p.body, p.has_photo
    from (
      select
        public.conversation_id_or_null(pg_catalog.lower(t.item ->> 'message_id')) as message_id,
        nullif(pg_catalog.btrim(coalesce(t.item ->> 'text', '')), '') as body,
        coalesce(t.item -> 'has_photo' = 'true'::jsonb, false) as has_photo
      from pg_catalog.jsonb_array_elements(_items) as t (item)
      where pg_catalog.jsonb_typeof(t.item) = 'object'
    ) p
    join public.mls_messages m
      on m.id = p.message_id and m.org_id = _org and m.conversation_id = _conversation
     and m.content_type = 'application' and m.seq < _seq
    left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
    where (p.body is not null or p.has_photo)
      and (p.body is null or char_length(p.body) <= 4000)
    order by m.id
  ) e;
  get diagnostics _valid = row_count;

  if _valid <> _item_count then
    raise exception 'each earlier message must be a different message from before the reported one in the same conversation, with its text (at most 4000 characters) or a photo'
      using errcode = 'MS005';
  end if;

  return _id;
end;
$$;

comment on function public.message_report(uuid, text, text, jsonb, integer) is
  'Reports a message the caller can read and didn''t send, with the copy of its text their phone opened, how many photos it has, and up to five earlier messages of the same conversation as [{message_id, text, has_photo}]; a second report of the same message by the same person returns the first and adds nothing. Those copies are the only readable message content the server holds, and it cannot check them against the ciphertext. Every sender is read from mls_message_senders, never from the caller, so removing the sending device doesn''t make a person''s own message reportable by them; a row whose sender''s account is deleted can still be reported. Earlier messages are stored oldest first by the server''s own order. Tenant anchor: auth.uid()''s own profile; the message and every earlier message must be in that org, and the conversation readable by them (MS006). MS005 for their own message, a row that isn''t an application message, neither text nor a photo, over-long text or note, more than 10 photos, or an earlier message that is not a different application row from before the reported one in the same conversation.';

revoke execute on function public.message_report(uuid, text, text, jsonb, integer) from public, anon;
grant execute on function public.message_report(uuid, text, text, jsonb, integer) to authenticated;

-- ── 5. Removing a reported message ────────────────────────────────────────
create function public.report_remove_message(_report_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _conversation uuid;
  _message uuid;
begin
  select r.conversation_id, r.message_id into _conversation, _message
  from public.reported_messages r
  where r.id = _report_id and r.org_id = _org;
  if not found or not public.can_review_reports(_conversation) then
    raise exception 'no such report' using errcode = 'MS006';
  end if;
  -- A group's leader can see a report on its chat, but only a church admin removes.
  if not public.is_admin() then
    raise exception 'only a church admin can remove a message' using errcode = 'MS003';
  end if;

  -- Every report on the message closes, so all are locked, in one order.
  perform 1 from public.reported_messages r
  where r.message_id = _message and r.org_id = _org
  order by r.id
  for update;

  -- A report dismissed meanwhile isn't a reason to remove the message, and the
  -- removal would be listed under no report.
  if exists (select 1 from public.reported_messages r
              where r.id = _report_id and r.resolution = 'dismissed') then
    raise exception 'that report was dismissed' using errcode = 'MS006';
  end if;

  insert into public.message_removals (org_id, message_id, conversation_id, removed_by)
  values (_org, _message, _conversation, _me)
  on conflict (message_id) do nothing;

  -- From the removal row, so a report made after the message was removed
  -- shows the removal's church admin and time, not this call's.
  update public.reported_messages r
     set resolved_at = x.removed_at, resolved_by = x.removed_by, resolution = 'removed'
    from public.message_removals x
   where x.message_id = _message and x.org_id = _org
     and r.message_id = _message and r.org_id = _org and r.resolved_at is null;
end;
$$;

comment on function public.report_remove_message(uuid) is
  'Removes the message a report is about, for a church admin only: records it in message_removals, which is what tells each phone to hide the message, and closes every open report on that message as removed, with the removal''s church admin and time. Calling it again changes nothing but closing a report made since; calling it on a dismissed report raises MS006. Tenant anchor: auth.uid()''s own profile; the report must be in that org and reviewable by them (MS006). MS003 for a reviewer who is not a church admin, such as a group''s leader.';

revoke execute on function public.report_remove_message(uuid) from public, anon;
grant execute on function public.report_remove_message(uuid) to authenticated;

-- SECURITY DEFINER for the reason mls_messages_broadcast() gives. The existing
-- "rows" event on each reader's own topic, so no new topic and no new policy
-- on realtime.messages: a phone that hears it reads the conversation again,
-- removals included.
create function public.message_removals_broadcast() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _row record;
  _reader uuid;
begin
  for _row in
    select n.conversation_id, max(m.seq) as seq
    from inserted n
    join public.mls_messages m
      on m.id = n.message_id and m.conversation_id = n.conversation_id and m.org_id = n.org_id
    group by n.conversation_id
  loop
    for _reader in select r from public.conversation_readers(_row.conversation_id) as r loop
      perform realtime.send(
        jsonb_build_object('conversation_id', _row.conversation_id, 'seq', _row.seq),
        'rows',
        'messages:' || _reader::text,
        true);
    end loop;
  end loop;
  return null;
end;
$$;

comment on function public.message_removals_broadcast() is
  'Statement trigger on message_removals: tells each person who can read the conversation at that moment, on their own private realtime topic messages:<profile_id>, to read the conversation again. The broadcast carries the conversation id and the removed row''s sequence number and nothing else. Tenant anchor: the inserted rows'' own org_id and conversation_id; the recipients are conversation_readers() of that conversation.';

revoke execute on function public.message_removals_broadcast() from public, anon, authenticated;

create trigger message_removals_broadcast
  after insert on public.message_removals
  referencing new table as inserted
  for each statement execute function public.message_removals_broadcast();

-- ── 6. Report photos ──────────────────────────────────────────────────────
-- A bucket of its own: message-photos holds ciphertext only, and these are
-- copies a reviewer has to be able to open.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-photos', 'report-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

-- Keys are <org_id>/reports/<report id>/<n>.jpg. The restrictive
-- "org isolation" policy on storage.objects already pins the first segment for
-- every bucket; these add the rest. No lint reads them. No update or delete
-- policy: a stored copy is never replaced, and goes only through
-- storage_cleanup_pending.
create policy "People who review a report can view its photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'report-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'reports'
    and array_length(storage.foldername(name), 1) = 3
    and (select public.report_photo_reviewable(public.conversation_id_or_null((storage.foldername(name))[3])))
  );

create policy "People can upload photos to their own open report" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'report-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'reports'
    and array_length(storage.foldername(name), 1) = 3
    and (select public.report_photo_uploadable(
      public.conversation_id_or_null((storage.foldername(name))[3]), storage.filename(name)))
  );

alter table public.storage_cleanup_pending
  drop constraint storage_cleanup_pending_bucket_check,
  add constraint storage_cleanup_pending_bucket_check check (bucket in ('message-photos', 'report-photos'));

comment on table public.storage_cleanup_pending is
  'A stored file nobody can use any more, waiting to be removed from Storage: a message photo or a report photo. Written by delete_person() and by the triggers that run when a conversation or a report is deleted; a row goes once Storage confirms the file removed, by deletePerson() or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone or replaced by a newer one. Service role only.';

-- A report goes with its message, which goes with the conversation.
create function public.reported_message_queue_photo_cleanup() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'report-photos', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'report-photos'
   and s.name like o.id::text || '/reports/' || old.id::text || '/%'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;

comment on function public.reported_message_queue_photo_cleanup() is
  'Trigger on reported_messages: before a report is deleted, records each file under <org_id>/reports/<report id>/ in storage_cleanup_pending, unless the church itself is being deleted. Tenant anchor: the report row''s own org_id, which is also the key prefix.';

revoke execute on function public.reported_message_queue_photo_cleanup() from public, anon, authenticated;

create trigger reported_messages_queue_photo_cleanup
  before delete on public.reported_messages
  for each row execute function public.reported_message_queue_photo_cleanup();

-- A report photo can land after the deletion that should have listed it (see
-- report_photo_uploadable()), so each night every stored report photo whose
-- report is gone, or whose reporter is, is queued before the settle.
create or replace function public.storage_cleanup_pending_settle(_org_id uuid) returns integer
  language sql
  set search_path = ''
as $$
  with orphaned as (
    insert into public.storage_cleanup_pending (org_id, bucket, object_key)
    select _org_id, 'report-photos', o.name
    from storage.objects o
    where o.bucket_id = 'report-photos'
      and o.name like _org_id::text || '/reports/%'
      and not exists (
        select 1 from public.reported_messages r
        where r.org_id = _org_id
          and r.id = public.conversation_id_or_null((storage.foldername(o.name))[3])
          and r.reporter_id is not null)
    on conflict (bucket, object_key) do nothing
  ),
  gone as (
    delete from public.storage_cleanup_pending p
    where p.org_id = _org_id
      and not exists (
        select 1 from storage.objects o
        where o.bucket_id = p.bucket and o.name = p.object_key
          and o.created_at <= p.created_at)
    returning 1
  )
  select count(*)::integer from gone;
$$;

comment on function public.storage_cleanup_pending_settle(uuid) is
  'Queues each of the church''s stored report photos whose report is gone or has no reporter, then deletes the church''s storage_cleanup_pending rows whose file is no longer stored, or was stored again after the row was written, and returns how many it deleted. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it for every church, suspended ones included, with an org id from its organizations row.';

-- ── 7. Deleting a person ──────────────────────────────────────────────────
-- As before, and now what they sent with their reports goes too: the photo
-- files and the earlier-message copies. The report rows stay, with no reporter.
create or replace function public.delete_person(
  _person_id uuid,
  _org_id uuid,
  _anonymous_request_ids uuid[] default '{}',
  _hidden_comment_ids uuid[] default '{}'
)
  returns jsonb
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _role text;
  _profile_email text;
  _family uuid;
  _first_name text;
  _last_name text;
  _preferred_name text;
  _login_email text;
  _today date;
  _date record;
  _opened jsonb := '[]'::jsonb;
  _addresses text[];
  _own_entries uuid[];
  _outcomes jsonb;
  _household_entries uuid[] := '{}';
  _household_goes boolean := false;
  _own_uses uuid[];
  _linked_requests uuid[];
  _accepted_tokens uuid[];
  _photo_keys text[];
  _message_photo_keys text[];
  _report_photo_keys text[];
begin
  select p.org_id, p.role, p.email, p.family_id, p.first_name, p.last_name, p.preferred_name
    into _org, _role, _profile_email, _family, _first_name, _last_name, _preferred_name
  from public.profiles p
  where p.id = _person_id;

  if _org is null or _org is distinct from _org_id then
    raise exception 'delete_person: no such person in this church' using errcode = 'AD001';
  end if;

  if exists (select 1 from public.platform_admins a where a.profile_id = _person_id) then
    raise exception 'delete_person: a platform operator can''t be deleted here' using errcode = 'AD002';
  end if;

  -- The same lock profiles_keep_one_church_admin takes, held from here so this
  -- refusal comes before any write. The trigger still decides at the delete, for
  -- a person made an admin since the read above.
  if _role = 'admin' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('public.profiles:church_admin'), pg_catalog.hashtext(_org::text));
    if not exists (
      select 1 from public.profiles p
      where p.org_id = _org and p.role = 'admin' and p.id <> _person_id
    ) then
      raise exception 'delete_person: a church needs at least one church admin' using errcode = 'CA001';
    end if;
  end if;

  -- After the lock, so a second delete of the same person waits here and then
  -- finds no row, rather than reaching the writes below.
  select u.email into _login_email from auth.users u where u.id = _person_id for update;
  if not found then
    raise exception 'delete_person: no such person in this church' using errcode = 'AD001';
  end if;

  select (pg_catalog.now() at time zone o.timezone)::date into _today
  from public.organizations o where o.id = _org;

  -- serving_signups.created_by cascades, so a date this person booked and shares
  -- has to move first. A future date left with nobody on it opens up, and the
  -- caller tells the team's leaders. A past one is history: it stays unless the
  -- created_by cascade takes it, because they booked it themself.
  for _date in
    select s.id, s.created_by, s.service_date, s.team_id, t.group_id, t.name as team_name,
           (select a.profile_id from public.serving_signup_attendees a
             where a.signup_id = s.id and a.org_id = _org and a.profile_id <> _person_id
             order by a.profile_id limit 1) as remaining
    from public.serving_signups s
    join public.teams t on t.id = s.team_id and t.org_id = s.org_id
    where s.org_id = _org
      and (s.created_by = _person_id
           or exists (select 1 from public.serving_signup_attendees a
                       where a.signup_id = s.id and a.org_id = _org and a.profile_id = _person_id))
    for update of s
  loop
    if _date.remaining is not null then
      if _date.created_by = _person_id then
        update public.serving_signups set created_by = _date.remaining
        where id = _date.id and org_id = _org;
      end if;
    elsif _date.service_date >= _today then
      delete from public.serving_signups where id = _date.id and org_id = _org;
      _opened := _opened || jsonb_build_object(
        'team_id', _date.team_id,
        'group_id', _date.group_id,
        'team_name', _date.team_name,
        'service_date', _date.service_date);
    end if;
  end loop;

  select coalesce(array_agg(distinct a), '{}') into _addresses
  from unnest(array[pg_catalog.lower(_profile_email), pg_catalog.lower(_login_email)]) as a
  where a is not null;

  select coalesce(array_agg(m.id), '{}') into _own_entries
  from public.family_members m
  where m.org_id = _org and m.claimed_profile_id = _person_id;

  -- Everything at an address they still hold is theirs, since group_invite_redeem()
  -- refuses an address with a profile. An address they have left may be shared and
  -- nothing records whose a row there is, so only a request linked to them through
  -- an invite goes, and not one with a setup link waiting: theirs was spent when
  -- they signed up, so that link is for someone else, who reused the row.
  select coalesce(array_agg(u.id), '{}'),
         coalesce(array_agg(u.access_request_id) filter (where u.access_request_id is not null), '{}')
    into _own_uses, _linked_requests
  from public.group_invite_uses u
  where u.org_id = _org and u.profile_id = _person_id;

  select coalesce(array_agg(i.token), '{}') into _accepted_tokens
  from public.family_invites i
  where i.org_id = _org and i.family_member_id = any (_own_entries) and i.accepted_at is not null;

  delete from public.family_invites i
  where i.org_id = _org and i.accepted_at is null and pg_catalog.lower(i.invite_email) = any (_addresses);

  -- The rows stay, because max_uses counts them: without them a used-up link
  -- would admit someone again. The profile link clears through its foreign key.
  -- group_invite_uses_signup_has_email requires an email on signup_sent, and the
  -- placeholder can't equal an address, since group_invite_redeem() requires an @.
  update public.group_invite_uses u
     set email = case when u.outcome = 'signup_sent' then 'deleted' end,
         access_request_id = null
   where u.org_id = _org
     and (u.id = any (_own_uses)
          or (u.profile_id is null and pg_catalog.lower(u.email) = any (_addresses)));

  delete from public.access_requests r
  where r.org_id = _org
    and (pg_catalog.lower(r.email) = any (_addresses)
         or (r.signup_token is null
             and (r.id = any (_linked_requests) or r.invite_token = any (_accepted_tokens))));

  _outcomes := public.person_deletion_outcomes(_person_id, _org);
  _household_goes := coalesce((_outcomes #>> '{household,goes}')::boolean, false);
  if _household_goes then
    select coalesce(array_agg((e ->> 'id')::uuid), '{}') into _household_entries
    from jsonb_array_elements(_outcomes #> '{household,entries}') as e;
  end if;

  select coalesce(array_agg(o.name), '{}') into _photo_keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and (o.name like _org || '/profiles/' || _person_id || '/%'
         or o.name like _person_id || '/%'
         or exists (select 1 from unnest(_own_entries || _household_entries) as e(id)
                     where o.name like _org || '/family-members/' || e.id || '/%'
                        or o.name like 'family-members/' || e.id || '/%')
         or (_household_goes and (o.name like _org || '/families/' || _family || '/%'
                                  or o.name like 'families/' || _family || '/%')));

  -- The encrypted photo files they uploaded. No row names a file, so Storage's
  -- own record of who uploaded it is what finds them.
  select coalesce(array_agg(o.name), '{}') into _message_photo_keys
  from storage.objects o
  where o.bucket_id = 'message-photos'
    and o.owner_id = _person_id::text
    and o.name like _org || '/messages/%';

  -- The photos sent with their reports, found by the report rather than by
  -- who uploaded the file: the key names the report. Locking the reports first
  -- waits out an upload still holding report_photo_uploadable()'s lock; one
  -- that lands later is queued by storage_cleanup_pending_settle().
  perform 1 from public.reported_messages r
  where r.org_id = _org and r.reporter_id = _person_id
  order by r.id
  for update;

  select coalesce(array_agg(o.name), '{}') into _report_photo_keys
  from storage.objects o
  where o.bucket_id = 'report-photos'
    and exists (select 1 from public.reported_messages r
                 where r.org_id = _org and r.reporter_id = _person_id
                   and o.name like _org || '/reports/' || r.id || '/%');

  -- A retry can't find these once the profile is gone, so they wait here until
  -- Storage confirms each file removed.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'message-photos', k from unnest(_message_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'report-photos', k from unnest(_report_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

  -- Before the profile goes: its foreign key clears reporter_id, and nothing
  -- would say whose these were.
  delete from public.reported_message_context c
  using public.reported_messages r
  where c.org_id = _org and r.org_id = _org
    and r.id = c.report_id and r.reporter_id = _person_id;

  -- The profile's cascade would take these too; done here so each is a
  -- statement of this function and scoped to the church. Devices go first,
  -- while the memberships that say which conversations to tell still exist.
  -- All are locked before any goes: the first to go takes the sender lock, and
  -- a send that holds another of the rows would then wait on it.
  perform 1 from public.devices d where d.org_id = _org and d.profile_id = _person_id order by d.id for update;
  delete from public.devices d where d.org_id = _org and d.profile_id = _person_id;
  delete from public.conversation_members cm where cm.org_id = _org and cm.profile_id = _person_id;
  delete from public.blocked_people b
  where b.org_id = _org and (b.blocker_id = _person_id or b.blocked_id = _person_id);

  -- The foreign key would only unclaim it, leaving them listed in the household.
  delete from public.family_members m where m.org_id = _org and m.id = any (_own_entries);

  if _household_goes then
    delete from public.family_units f where f.org_id = _org and f.id = _family;
  end if;

  delete from public.prayer_requests r
  where r.org_id = _org
    and r.is_anonymous
    and (r.author_id is null or r.author_id = _person_id)
    and r.id = any (coalesce(_anonymous_request_ids, '{}'));

  -- Named comments go with the profile's cascade, and comments on their requests
  -- with those requests.
  delete from public.prayer_comments c
  where c.org_id = _org
    and c.writer_id is null
    and c.id = any (coalesce(_hidden_comment_ids, '{}'));

  delete from auth.users u where u.id = _person_id;
  if not found then
    raise exception 'delete_person: the login was gone before it could be deleted' using errcode = 'AD001';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(_outcomes -> 'funds') as o (id uuid, recipient_id uuid)
    where not exists (
      select 1 from public.giving_funds f
      where f.org_id = _org
        and f.id = o.id
        and f.steward_id is not distinct from o.recipient_id
        and f.needs_review)
  ) then
    raise exception 'delete_person: a fund didn''t end as its outcome said' using errcode = 'AD003';
  end if;

  return jsonb_build_object(
    'first_name', _first_name,
    'last_name', _last_name,
    'preferred_name', _preferred_name,
    'email', _profile_email,
    'opened_dates', _opened,
    'photo_keys', to_jsonb(_photo_keys),
    'message_photo_keys', to_jsonb(_message_photo_keys),
    'report_photo_keys', to_jsonb(_report_photo_keys));
end;
$$;

comment on function public.delete_person(uuid, uuid, uuid[], uuid[]) is
  'Deletes one person and their login in a single transaction, and returns the storage keys and opened serving dates for the caller to act on after commit: photo_keys are in the avatars bucket, message_photo_keys in message-photos and report_photo_keys in report-photos; the last two are also recorded in storage_cleanup_pending, until each file is confirmed removed. Their devices and key packages go, and their removal is queued in each conversation they were in; the rows their devices sent stay with no sender, and mls_message_senders no longer names them; their conversation rows and blocks go. The reports they made stay with no reporter, but the earlier-message copies sent with them go, and so do the report photos. _anonymous_request_ids are the person''s anonymous requests, which the caller finds by their author hash, plus those still carrying their author_id, which the backfill may hash meanwhile; only anonymous rows of the person''s church among them that are hashed or name the person are deleted. _hidden_comment_ids are the person''s hidden-name prayer comments, found the same way by their writer hash; only hidden-name comments of the person''s church among them are deleted. Tenant anchor: org_id from the target''s profile row; _org_id is only compared with it. service_role only. Raises AD001, AD002, CA001 or AD003.';
