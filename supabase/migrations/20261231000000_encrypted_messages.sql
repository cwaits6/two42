-- Messages: where end-to-end encrypted conversations are kept, who can read
-- and post in each, and how a new row reaches each person's devices live.
--
-- The phone apps encrypt with MLS (RFC 9420). The server stores and orders
-- ciphertext and never holds a key that opens it. No column here holds message
-- text, a chat's name, a mention or a reaction: all of that travels inside
-- mls_messages.ciphertext. The one exception is reported_messages.reported_text,
-- the copy a reporter's phone sends with a report.
--
-- Four kinds of conversation. A direct message is two people. A chat is the
-- people someone started it with or added later. A group chat and a team chat
-- have no member list of their own: who can read them is computed from
-- group_members and team_members on every check, so leaving the group or team
-- removes access at once.
--
-- One function, conversation_reader(), decides who can read a conversation.
-- The table policies, the storage.objects policies and the trigger that
-- chooses who is told of new rows all ask it, so the three cannot disagree.
--
-- realtime.messages and storage.objects are outside public: neither
-- schema_tenancy_lint.sql nor the service-role guard sees their policies.
-- supabase/tests/messages_realtime_suite.sql and messages_storage_suite.sql
-- are their proof.
--
-- Errors: MS001 Messages is off for the church, MS002 too fast, MS003 the
-- caller may not do this, MS004 a person can't be messaged, MS005 bad input,
-- MS006 not found, MS008 the conversation has moved to a later epoch.

-- ── 1. Switches ───────────────────────────────────────────────────────────
alter table public.organizations
  add column messages_enabled boolean not null default false;

comment on column public.organizations.messages_enabled is
  'Church setting Messages. Off by default. Off hides every conversation and refuses every row, in the policies and in the insert trigger on mls_messages.';

grant select (messages_enabled) on public.organizations to authenticated;
grant update (messages_enabled) on public.organizations to authenticated;

alter table public.group_settings
  add column chat_enabled boolean not null default true;

comment on column public.group_settings.chat_enabled is
  'The group''s chat switch. A group with no settings row has its chat on.';

alter table public.teams
  add column chat_enabled boolean not null default true;

comment on column public.teams.chat_enabled is
  'The team''s chat switch. A team lead sets it through team_chat_set(), since the update policy on teams admits no team lead.';

alter table public.push_devices
  add column messages boolean not null default true;

comment on column public.push_devices.messages is
  'This phone''s switch for message notifications.';

grant update (messages) on public.push_devices to authenticated;

-- A phone that changes owner gets every switch back on, the new one included.
create or replace function public.register_push_device(p_token text, p_platform text) returns void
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
        messages = case when push_devices.profile_id = excluded.profile_id
                        then push_devices.messages else true end,
        created_at = case when push_devices.profile_id = excluded.profile_id
                          then push_devices.created_at else now() end;
end;
$$;

-- ── 2. Tables ─────────────────────────────────────────────────────────────
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('direct', 'chat', 'group', 'team')),
  group_id uuid,
  team_id uuid,
  -- The two people's ids, smaller first, so one pair has one direct message.
  direct_key text,
  created_by uuid,
  created_at timestamptz not null default now(),
  -- The MLS epoch the next commit must be made in. 0 until the first commit.
  epoch bigint not null default 0 check (epoch >= 0),
  -- The sequence number of the newest row in mls_messages. 0 when there is none.
  last_seq bigint not null default 0 check (last_seq >= 0),
  constraint conversations_id_org_unique unique (id, org_id),
  constraint conversations_group_matches_kind check ((kind = 'group') = (group_id is not null)),
  constraint conversations_team_matches_kind check ((kind = 'team') = (team_id is not null)),
  constraint conversations_direct_matches_kind check ((kind = 'direct') = (direct_key is not null)),
  constraint conversations_group_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint conversations_team_fkey
    foreign key (team_id, org_id) references public.teams (id, org_id) on delete cascade,
  constraint conversations_created_by_fkey
    foreign key (created_by, org_id) references public.profiles (id, org_id)
    on delete set null (created_by)
);

comment on table public.conversations is
  'A direct message, a chat, a group''s chat or a team''s chat. Holds no name: a chat''s name travels encrypted inside the conversation. Group and team rows are made by a trigger with the group or team; direct messages and chats only by conversation_start_direct() and conversation_start_chat(). epoch and last_seq move only in mls_message_send() and conversation_commit(), under a lock on the row. Who can read one is decided only by conversation_reader().';

create unique index conversations_group_unique on public.conversations (org_id, group_id) where kind = 'group';
create unique index conversations_team_unique on public.conversations (org_id, team_id) where kind = 'team';
create unique index conversations_direct_unique on public.conversations (org_id, direct_key) where kind = 'direct';
create index conversations_created_by_idx on public.conversations (created_by) where created_by is not null;

create table public.conversation_members (
  conversation_id uuid not null,
  profile_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  added_by uuid,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  last_read_seq bigint not null default 0 check (last_read_seq >= 0),
  muted boolean not null default false,
  primary key (conversation_id, profile_id),
  constraint conversation_members_conversation_fkey
    foreign key (conversation_id, org_id) references public.conversations (id, org_id) on delete cascade,
  constraint conversation_members_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint conversation_members_added_by_fkey
    foreign key (added_by, org_id) references public.profiles (id, org_id)
    on delete set null (added_by)
);

comment on table public.conversation_members is
  'One person''s row in a conversation: their read point, as a sequence number, and mute. In a direct message or chat a row with no left_at is also what lets them in. In a group or team chat it grants nothing: access there is computed from group_members and team_members. A person reads only their own row.';

create index conversation_members_profile_idx on public.conversation_members (profile_id, org_id);
create index conversation_members_org_id_idx on public.conversation_members (org_id);
create index conversation_members_added_by_idx on public.conversation_members (added_by) where added_by is not null;

create table public.devices (
  -- Chosen by the phone, which also writes it into its MLS credential.
  id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid not null,
  -- The MLS credential's public signature key. Public by design.
  credential_key bytea not null check (octet_length(credential_key) between 16 and 1024),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint devices_id_org_unique unique (id, org_id),
  constraint devices_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.devices is
  'A phone that holds MLS keys for a person: one member of every conversation the person is in. Written only by device_register() and device_remove(); at most five per person. A person reads only their own rows.';

create index devices_profile_idx on public.devices (profile_id, org_id);
create index devices_org_id_idx on public.devices (org_id);

create table public.key_packages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  device_id uuid not null,
  -- A one-time MLS key package. Public by design: it lets someone add the device.
  key_package bytea not null check (octet_length(key_package) between 1 and 4096),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_by uuid,
  -- No foreign key: the claim limit counts this after the conversation is gone.
  claimed_for_conversation uuid,
  constraint key_packages_claim_matches check ((claimed_at is null) = (claimed_for_conversation is null)),
  constraint key_packages_device_fkey
    foreign key (device_id, org_id) references public.devices (id, org_id) on delete cascade,
  constraint key_packages_claimed_by_fkey
    foreign key (claimed_by, org_id) references public.profiles (id, org_id)
    on delete set null (claimed_by)
);

comment on table public.key_packages is
  'A device''s supply of one-time MLS key packages. Written by key_packages_upload(); handed out once each by key_packages_claim(), only to someone who may post in a conversation the device''s owner can read. No client role reads the table.';

create index key_packages_unclaimed_idx on public.key_packages (device_id, created_at) where claimed_at is null;
create index key_packages_claimed_by_idx on public.key_packages (claimed_by, claimed_at) where claimed_by is not null;
create index key_packages_org_id_idx on public.key_packages (org_id);
-- Claimed rows count too: an upload sent again must never make a package
-- claimable a second time. A digest, because a package can be too long to index.
create unique index key_packages_device_package_unique
  on public.key_packages (device_id, org_id, pg_catalog.sha256(key_package));

create table public.mls_messages (
  -- The sender may supply the id, so sending again after a dropped reply finds
  -- the row and never stores it twice.
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  -- Assigned by the server under a lock on the conversation: increasing, no
  -- ties. Not gap-free: a welcome goes with its device, and a device never
  -- sees welcomes addressed to another.
  seq bigint not null check (seq > 0),
  -- Null once the device is removed or its owner's account is deleted: the row stays.
  sender_device_id uuid,
  content_type text not null check (content_type in ('application', 'commit', 'welcome', 'proposal')),
  -- The epoch the row was made in; for a welcome, the epoch it joins.
  epoch bigint not null check (epoch >= 0),
  ciphertext bytea not null check (octet_length(ciphertext) between 1 and 1048576),
  -- The one device a welcome is for. Null on every other row.
  recipient_device_id uuid,
  created_at timestamptz not null default now(),
  constraint mls_messages_conversation_seq_unique unique (conversation_id, seq),
  constraint mls_messages_id_conversation_org_unique unique (id, conversation_id, org_id),
  constraint mls_messages_welcome_has_recipient
    check (content_type <> 'welcome' or recipient_device_id is not null),
  constraint mls_messages_recipient_only_on_welcome
    check (content_type = 'welcome' or recipient_device_id is null),
  constraint mls_messages_conversation_fkey
    foreign key (conversation_id, org_id) references public.conversations (id, org_id) on delete cascade,
  constraint mls_messages_sender_device_fkey
    foreign key (sender_device_id, org_id) references public.devices (id, org_id)
    on delete set null (sender_device_id),
  -- A welcome for a device that is gone opens nothing.
  constraint mls_messages_recipient_device_fkey
    foreign key (recipient_device_id, org_id) references public.devices (id, org_id) on delete cascade
);

comment on table public.mls_messages is
  'One MLS message: an application message (text, a reaction, an edit, a delete, a mention, Seen, Typing…, all indistinguishable here), a commit, a welcome or a proposal. ciphertext is opaque to the server. Written only by mls_message_send() and conversation_commit(), which assign seq; no client role inserts, updates or deletes. Kept until its conversation goes. The unique (conversation_id, seq) index serves rows after and before a sequence number.';

-- Serves the send rate limit, which leaves welcomes out.
create index mls_messages_sender_recent_idx on public.mls_messages (sender_device_id, created_at)
  where content_type <> 'welcome';
create index mls_messages_recipient_device_idx on public.mls_messages (recipient_device_id)
  where recipient_device_id is not null;
create index mls_messages_org_id_idx on public.mls_messages (org_id);

-- sender_device_id clears when the device is removed, but a report still has
-- to tell a person's own message from someone else's while their account exists.
create table public.mls_message_senders (
  message_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  profile_id uuid not null,
  constraint mls_message_senders_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade,
  constraint mls_message_senders_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.mls_message_senders is
  'Who sent each application message and proposal, kept when the sending device is removed and deleted with the sender''s account. Written by mls_message_send(), read by message_report(). No client role reads or writes it.';

create index mls_message_senders_profile_idx on public.mls_message_senders (profile_id, org_id);
create index mls_message_senders_org_id_idx on public.mls_message_senders (org_id);

create table public.conversation_pending_changes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  change text not null check (change in ('add', 'remove')),
  -- No foreign key on either: a removal has to outlive the person and the
  -- device it names, since the phones still hold them in the conversation.
  profile_id uuid not null,
  -- Null when the change is for every device the person has.
  device_id uuid,
  created_at timestamptz not null default now(),
  constraint conversation_pending_changes_conversation_fkey
    foreign key (conversation_id, org_id) references public.conversations (id, org_id) on delete cascade
);

comment on table public.conversation_pending_changes is
  'A membership change the server made that no commit carries yet: someone joined or left a group, team or chat, or registered or removed a device. Written by triggers once the conversation has its first commit, and by that first commit for each device it left out; the next member device commits it and conversation_commit() deletes the row. Access never waits for that commit: conversation_reader() is computed from current membership. Readable by whoever can read the conversation.';

create index conversation_pending_changes_conversation_idx
  on public.conversation_pending_changes (conversation_id, created_at);
create index conversation_pending_changes_org_id_idx on public.conversation_pending_changes (org_id);

create table public.reported_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  message_id uuid not null,
  conversation_id uuid not null,
  -- Null once the reporter's account is deleted: the report stays.
  reporter_id uuid,
  -- Who sent the row, read from mls_message_senders when the report is made.
  sender_profile_id uuid,
  -- The reporter's phone's copy of what the message said. The server cannot
  -- check it against the ciphertext.
  reported_text text not null check (char_length(reported_text) between 1 and 4000),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text check (resolution in ('dismissed')),
  constraint reported_messages_once_per_reporter unique (message_id, reporter_id),
  constraint reported_messages_resolution_matches check ((resolved_at is null) = (resolution is null)),
  constraint reported_messages_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade,
  constraint reported_messages_reporter_fkey
    foreign key (reporter_id, org_id) references public.profiles (id, org_id)
    on delete set null (reporter_id),
  constraint reported_messages_sender_fkey
    foreign key (sender_profile_id, org_id) references public.profiles (id, org_id)
    on delete set null (sender_profile_id),
  constraint reported_messages_resolved_by_fkey
    foreign key (resolved_by, org_id) references public.profiles (id, org_id)
    on delete set null (resolved_by)
);

comment on table public.reported_messages is
  'A report on a message, and the only place message text is stored readable: reported_text is the copy the reporter''s phone sent. Written only by message_report() and report_dismiss(). Read by the reporter, by church admins, and by the group''s leaders when the message is in a group chat.';

create index reported_messages_open_idx on public.reported_messages (org_id, created_at desc) where resolved_at is null;
create index reported_messages_conversation_idx on public.reported_messages (conversation_id);
create index reported_messages_reporter_idx on public.reported_messages (reporter_id) where reporter_id is not null;
create index reported_messages_sender_idx on public.reported_messages (sender_profile_id) where sender_profile_id is not null;
create index reported_messages_resolved_by_idx on public.reported_messages (resolved_by) where resolved_by is not null;

create table public.blocked_people (
  blocker_id uuid not null,
  blocked_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocked_people_not_self check (blocker_id <> blocked_id),
  constraint blocked_people_blocker_fkey
    foreign key (blocker_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint blocked_people_blocked_fkey
    foreign key (blocked_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.blocked_people is
  'A person another person blocked. Either side''s row stops a new direct message between the two, either of them adding the other to a chat, and posting in their direct message. It does not stop someone else putting both in one chat: refusing that would tell that person a block exists. A person reads only the rows they made.';

create index blocked_people_blocked_idx on public.blocked_people (blocked_id, org_id);
create index blocked_people_org_id_idx on public.blocked_people (org_id);

-- A removed device's rows lose their sender, so what it sent in the last
-- minute is kept here as a number: without it, removing a device and
-- registering another would start the person's send limit again.
create table public.removed_device_sends (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid not null,
  sent integer not null check (sent > 0),
  removed_at timestamptz not null default clock_timestamp(),
  constraint removed_device_sends_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.removed_device_sends is
  'How many rows a device stored in the minute before it was removed, counted against its owner''s send limit for the next minute. Holds a person, a number and a time: no device, conversation or message. Written by the trigger on devices, read by mls_send_allowed(), and cleared for a person the next time one of their devices is removed. No client role reads or writes it.';

create index removed_device_sends_profile_idx on public.removed_device_sends (profile_id, org_id, removed_at);
create index removed_device_sends_org_id_idx on public.removed_device_sends (org_id);

-- Written in the same transaction that orphans a file, so a Storage failure or
-- a lost response after commit leaves the key here to retry, not nowhere.
create table public.storage_cleanup_pending (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  bucket text not null check (bucket in ('message-photos')),
  object_key text not null,
  -- The clock, not the transaction's start: a file the queueing statement saw
  -- is always older than its row, which is how the settle tells that file
  -- from one stored under the same key afterwards.
  created_at timestamptz not null default clock_timestamp(),
  constraint storage_cleanup_pending_key_unique unique (bucket, object_key),
  constraint storage_cleanup_pending_key_in_org check (object_key like org_id::text || '/%')
);

comment on table public.storage_cleanup_pending is
  'A stored file nobody can use any more, waiting to be removed from Storage. Written by delete_person() and by the trigger that runs when a conversation is deleted; a row goes once Storage confirms the file removed, by deletePerson() or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone or replaced by a newer one. Service role only.';

create index storage_cleanup_pending_org_idx on public.storage_cleanup_pending (org_id, bucket, created_at);

-- ── 3. Who can read and post ──────────────────────────────────────────────
-- SECURITY DEFINER bypasses row security, so these bodies are the tenant
-- boundary: the org is the conversation row's, and the person must have a
-- profile in that same org.
create function public.conversation_reader(_conversation_id uuid, _profile_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations c
    join public.profiles p on p.id = _profile_id and p.org_id = c.org_id
    join public.organizations o on o.id = c.org_id
    where c.id = _conversation_id
      and p.role <> 'pending'
      and o.messages_enabled
      and case c.kind
        when 'group' then
          exists (
            select 1 from public.group_members gm
            where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = p.id)
          and not exists (
            select 1 from public.group_settings gs
            where gs.group_id = c.group_id and gs.org_id = c.org_id and not gs.chat_enabled)
        when 'team' then
          exists (
            select 1 from public.team_members tm
            join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
            where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = p.id
              and t.chat_enabled)
        else
          exists (
            select 1 from public.conversation_members cm
            where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = p.id
              and cm.left_at is null)
      end
  );
$$;

comment on function public.conversation_reader(uuid, uuid) is
  'True when the person can read the conversation: Messages is on for the church, they are not pending, their profile is in the conversation''s org, and they are a current member of the group (chat switch on), a current member of the team (chat switch on), or hold a membership row with no left_at in a direct message or chat. Tenant anchor: the conversations row''s org_id. No client role may execute it, since it answers for any person: clients ask can_read_conversation().';

revoke execute on function public.conversation_reader(uuid, uuid) from public, anon, authenticated;

create function public.can_read_conversation(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select public.conversation_reader(_conversation_id, auth.uid());
$$;

comment on function public.can_read_conversation(uuid) is
  'True when the caller (auth.uid()) can read the conversation, by conversation_reader(). The one question every Messages table policy and the message-photos storage policies ask.';

revoke execute on function public.can_read_conversation(uuid) from public, anon;
grant execute on function public.can_read_conversation(uuid) to authenticated;

create function public.can_post_conversation(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select public.conversation_reader(_conversation_id, auth.uid())
    and not exists (
      select 1
      from public.conversations c
      join public.conversation_members other
        on other.conversation_id = c.id and other.org_id = c.org_id and other.profile_id <> auth.uid()
      join public.blocked_people b
        on b.org_id = c.org_id
       and ((b.blocker_id = auth.uid() and b.blocked_id = other.profile_id)
         or (b.blocker_id = other.profile_id and b.blocked_id = auth.uid()))
      where c.id = _conversation_id and c.kind = 'direct'
    );
$$;

comment on function public.can_post_conversation(uuid) is
  'True when the caller can read the conversation and, in a direct message, neither person has blocked the other. Tenant anchor: the conversations row''s org_id, which conversation_reader() has matched to the caller''s profile.';

revoke execute on function public.can_post_conversation(uuid) from public, anon;
grant execute on function public.can_post_conversation(uuid) to authenticated;

-- Everyone who can read the conversation now. The candidates are whoever could
-- be a reader; conversation_reader() then decides, as it does everywhere else.
create function public.conversation_readers(_conversation_id uuid) returns setof uuid
  language sql stable security definer
  set search_path = ''
as $$
  select r.profile_id
  from (
    select gm.profile_id
    from public.conversations c
    join public.group_members gm on gm.group_id = c.group_id and gm.org_id = c.org_id
    where c.id = _conversation_id and c.kind = 'group'
    union
    select tm.profile_id
    from public.conversations c
    join public.team_members tm on tm.team_id = c.team_id and tm.org_id = c.org_id
    where c.id = _conversation_id and c.kind = 'team'
    union
    select cm.profile_id
    from public.conversations c
    join public.conversation_members cm on cm.conversation_id = c.id and cm.org_id = c.org_id
    where c.id = _conversation_id and c.kind in ('direct', 'chat') and cm.left_at is null
  ) r
  where public.conversation_reader(_conversation_id, r.profile_id);
$$;

comment on function public.conversation_readers(uuid) is
  'Every person who can read the conversation now, by conversation_reader(). For the trigger that tells each of them of new rows. Tenant anchor: the conversations row''s org_id, which each membership row must share. No client role may execute it.';

revoke execute on function public.conversation_readers(uuid) from public, anon, authenticated;

-- A uuid, or null for anything else: a policy must never fail on a cast.
create function public.conversation_id_or_null(_text text) returns uuid
  language sql immutable
  set search_path = ''
as $$
  select case
    when _text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then _text::uuid
  end;
$$;

comment on function public.conversation_id_or_null(text) is
  'The text as a uuid when it is one in lower-case canonical form, else null. Reads no table.';

create function public.can_review_reports(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = _conversation_id
      and c.org_id = public.app_current_org_id()
      and (public.is_admin() or (c.kind = 'group' and public.is_group_leader(c.group_id)))
  );
$$;

comment on function public.can_review_reports(uuid) is
  'True when the caller may see reports on messages in the conversation: a church admin, or a leader of the group when it is a group chat. Tenant anchor: the caller''s own org, which the conversation must be in.';

revoke execute on function public.can_review_reports(uuid) from public, anon;
grant execute on function public.can_review_reports(uuid) to authenticated;

-- ── 4. Row security ───────────────────────────────────────────────────────
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.devices enable row level security;
alter table public.key_packages enable row level security;
alter table public.mls_messages enable row level security;
alter table public.mls_message_senders enable row level security;
alter table public.conversation_pending_changes enable row level security;
alter table public.reported_messages enable row level security;
alter table public.blocked_people enable row level security;
alter table public.storage_cleanup_pending enable row level security;
alter table public.removed_device_sends enable row level security;

revoke all on public.conversations, public.conversation_members, public.devices,
  public.key_packages, public.mls_messages, public.mls_message_senders,
  public.conversation_pending_changes, public.reported_messages, public.blocked_people,
  public.storage_cleanup_pending, public.removed_device_sends
  from anon, authenticated;

grant select on public.conversations to authenticated;

grant select on public.conversation_members to authenticated;
grant insert (conversation_id, profile_id, last_read_seq, muted) on public.conversation_members to authenticated;
grant update (last_read_seq, muted) on public.conversation_members to authenticated;

grant select on public.devices to authenticated;
grant select on public.mls_messages to authenticated;
grant select on public.conversation_pending_changes to authenticated;
grant select on public.reported_messages to authenticated;

grant select, delete on public.blocked_people to authenticated;
grant insert (blocker_id, blocked_id) on public.blocked_people to authenticated;

create policy "org isolation" on public.conversations
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view it" on public.conversations
  for select to authenticated
  using ((select public.can_read_conversation(id)));

create policy "org isolation" on public.conversation_members
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- Own row only: nobody reads another person's read point or mute. Seen is an
-- encrypted message inside the conversation, not a read of this table.
create policy "People can view their own conversation row" on public.conversation_members
  for select to authenticated
  using (profile_id = (select auth.uid()));

-- For a group or team chat, where the row only holds a read point. In a direct
-- message or chat can_read_conversation() already needs the row, so this adds
-- nobody to one.
create policy "People can add their own row to a conversation they can read" on public.conversation_members
  for insert to authenticated
  with check (profile_id = (select auth.uid()) and (select public.can_read_conversation(conversation_id)));

create policy "People can change their own read point and mute" on public.conversation_members
  for update to authenticated
  using      (profile_id = (select auth.uid()) and (select public.can_read_conversation(conversation_id)))
  with check (profile_id = (select auth.uid()) and (select public.can_read_conversation(conversation_id)));

create policy "org isolation" on public.devices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People can view their own devices" on public.devices
  for select to authenticated
  using (profile_id = (select auth.uid()));

-- No permissive policy: only the definer functions that write and hand out
-- key packages ever touch this table.
create policy "org isolation" on public.key_packages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "org isolation" on public.mls_messages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- A welcome is for one device, so only that device's owner sees its row.
create policy "People in a conversation can view its rows" on public.mls_messages
  for select to authenticated
  using (
    (select public.can_read_conversation(conversation_id))
    and (content_type <> 'welcome'
         or recipient_device_id in (
           select d.id from public.devices d where d.profile_id = (select auth.uid())))
  );

-- No permissive policy: only the definer functions touch this table.
create policy "org isolation" on public.mls_message_senders
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "org isolation" on public.conversation_pending_changes
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view its pending changes" on public.conversation_pending_changes
  for select to authenticated
  using ((select public.can_read_conversation(conversation_id)));

create policy "org isolation" on public.reported_messages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Reporters, church admins and group leaders can view reports" on public.reported_messages
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.can_review_reports(conversation_id)));

create policy "org isolation" on public.blocked_people
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People can view who they blocked" on public.blocked_people
  for select to authenticated
  using (blocker_id = (select auth.uid()));

create policy "People can block someone" on public.blocked_people
  for insert to authenticated
  with check (blocker_id = (select auth.uid()));

create policy "People can unblock someone" on public.blocked_people
  for delete to authenticated
  using (blocker_id = (select auth.uid()));

-- No permissive policy: only the service role and the definer functions that
-- write it ever touch this table.
create policy "org isolation" on public.storage_cleanup_pending
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- No permissive policy: only the definer functions touch this table.
create policy "org isolation" on public.removed_device_sends
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── 5. Triggers ───────────────────────────────────────────────────────────
-- Every group and team has one chat, made with it.
create function public.conversation_for_group_or_team() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if tg_table_name = 'groups' then
    insert into public.conversations (org_id, kind, group_id) values (new.org_id, 'group', new.id);
  else
    insert into public.conversations (org_id, kind, team_id) values (new.org_id, 'team', new.id);
  end if;
  return null;
end;
$$;

comment on function public.conversation_for_group_or_team() is
  'Trigger on groups and teams: makes the new group''s or team''s chat. Tenant anchor: the new row''s own org_id.';

revoke execute on function public.conversation_for_group_or_team() from public, anon, authenticated;

create trigger groups_conversation
  after insert on public.groups
  for each row execute function public.conversation_for_group_or_team();

create trigger teams_conversation
  after insert on public.teams
  for each row execute function public.conversation_for_group_or_team();

insert into public.conversations (org_id, kind, group_id)
select g.org_id, 'group', g.id from public.groups g;

insert into public.conversations (org_id, kind, team_id)
select t.org_id, 'team', t.id from public.teams t;

-- The church switch, for every role: the service key skips the policies and
-- the functions but not this.
create function public.mls_messages_before_insert() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _on boolean;
begin
  select o.messages_enabled into _on from public.organizations o where o.id = new.org_id;
  if not coalesce(_on, false) then
    raise exception 'Messages is off for this church' using errcode = 'MS001';
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

comment on function public.mls_messages_before_insert() is
  'Trigger on mls_messages: refuses an insert while Messages is off for the row''s church (MS001), for every role, and stamps created_at. Tenant anchor: the new row''s own org_id.';

revoke execute on function public.mls_messages_before_insert() from public, anon, authenticated;

create trigger mls_messages_before_insert
  before insert on public.mls_messages
  for each row execute function public.mls_messages_before_insert();

-- What is broadcast says that rows exist, never what they hold. It goes to
-- each current reader's own topic, chosen here on every insert: the Realtime
-- service checks a channel only when it is joined, so a topic per conversation
-- would go on reaching someone who left until they reconnected. The rows are
-- read from the table, where the policies decide on every read.
--
-- SECURITY DEFINER because no client role has an INSERT policy on
-- realtime.messages, and realtime.send() turns a refused insert into a
-- warning: without it nothing would be delivered and nothing would fail.
create function public.mls_messages_broadcast() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _row record;
  _reader uuid;
begin
  for _row in
    select n.conversation_id, max(n.seq) as seq
    from inserted n
    join public.conversations c on c.id = n.conversation_id and c.org_id = n.org_id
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

comment on function public.mls_messages_broadcast() is
  'Statement trigger on mls_messages: tells each person who can read the conversation at that moment, on their own private realtime topic messages:<profile_id>, that the conversation has rows up to a sequence number. The broadcast carries the conversation id and that number and nothing else. Tenant anchor: the inserted rows'' own org_id and conversation_id; the recipients are conversation_readers() of that conversation.';

revoke execute on function public.mls_messages_broadcast() from public, anon, authenticated;

create trigger mls_messages_broadcast
  after insert on public.mls_messages
  referencing new table as inserted
  for each statement execute function public.mls_messages_broadcast();

-- A read point is never past the newest row, so nobody marks unsent rows read.
create function public.conversation_members_clamp_read_point() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _last bigint;
begin
  select c.last_seq into _last
  from public.conversations c
  where c.id = new.conversation_id and c.org_id = new.org_id;
  new.last_read_seq := least(greatest(coalesce(new.last_read_seq, 0), 0), coalesce(_last, 0));
  return new;
end;
$$;

comment on function public.conversation_members_clamp_read_point() is
  'Trigger on conversation_members: holds last_read_seq between 0 and the conversation''s last_seq. Tenant anchor: the row''s own org_id, which the conversation must share.';

revoke execute on function public.conversation_members_clamp_read_point() from public, anon, authenticated;

create trigger conversation_members_clamp_read_point
  before insert or update of last_read_seq on public.conversation_members
  for each row execute function public.conversation_members_clamp_read_point();

-- Membership the server changed, for the phones to carry into the MLS group.
-- Nothing is queued before a conversation's first commit: whoever makes it
-- adds everyone who is in the conversation then, and conversation_commit()
-- queues whoever that commit left out. The share lock makes a change wait for
-- a first commit that is being stored, so it lands on one side or the other.
-- The joins to organizations keep a church's own deletion from queueing rows
-- for conversations that are going with it.
create function public.conversation_membership_changed() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _kind text;
  _old_target uuid;
  _old_profile uuid;
  _new_target uuid;
  _new_profile uuid;
  _row record;
begin
  if tg_table_name = 'group_members' then
    _kind := 'group';
    if tg_op <> 'INSERT' then _old_target := old.group_id; _old_profile := old.profile_id; end if;
    if tg_op <> 'DELETE' then _new_target := new.group_id; _new_profile := new.profile_id; end if;
  elsif tg_table_name = 'team_members' then
    _kind := 'team';
    if tg_op <> 'INSERT' then _old_target := old.team_id; _old_profile := old.profile_id; end if;
    if tg_op <> 'DELETE' then _new_target := new.team_id; _new_profile := new.profile_id; end if;
  else
    -- conversation_members. In a group or team chat the row is only a read
    -- point, and a row with a left_at is someone who is not in the chat.
    _kind := 'own';
    if tg_op <> 'INSERT' and old.left_at is null then
      _old_target := old.conversation_id; _old_profile := old.profile_id;
    end if;
    if tg_op <> 'DELETE' and new.left_at is null then
      _new_target := new.conversation_id; _new_profile := new.profile_id;
    end if;
  end if;

  -- A change of role, or of a read point, moves nobody.
  if _old_target is not distinct from _new_target and _old_profile is not distinct from _new_profile then
    return null;
  end if;

  for _row in
    select v.change, v.org_id, v.target, v.profile_id
    from (values
      ('remove', case when tg_op <> 'INSERT' then old.org_id end, _old_target, _old_profile),
      ('add', case when tg_op <> 'DELETE' then new.org_id end, _new_target, _new_profile)
    ) as v (change, org_id, target, profile_id)
    where v.target is not null
  loop
    perform 1
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _row.org_id
      and c.epoch = 0
      and case _kind
        when 'group' then c.kind = 'group' and c.group_id = _row.target
        when 'team' then c.kind = 'team' and c.team_id = _row.target
        else c.kind in ('direct', 'chat') and c.id = _row.target
      end
    for share of c;

    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
    select c.org_id, c.id, _row.change, _row.profile_id
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _row.org_id
      and c.epoch > 0
      and case _kind
        when 'group' then c.kind = 'group' and c.group_id = _row.target
        when 'team' then c.kind = 'team' and c.team_id = _row.target
        else c.kind in ('direct', 'chat') and c.id = _row.target
      end;
  end loop;
  return null;
end;
$$;

comment on function public.conversation_membership_changed() is
  'Trigger on group_members, team_members and conversation_members: queues an add or a remove in conversation_pending_changes for the group''s chat, the team''s chat, or the direct message or chat, once it has its first commit. A membership row moved to another group, team or person queues a remove for the old one and an add for the new. Tenant anchor: the changed row''s own org_id, which the conversation must share.';

revoke execute on function public.conversation_membership_changed() from public, anon, authenticated;

create trigger group_members_conversation_change
  after insert or delete or update of group_id, profile_id on public.group_members
  for each row execute function public.conversation_membership_changed();

create trigger team_members_conversation_change
  after insert or delete or update of team_id, profile_id on public.team_members
  for each row execute function public.conversation_membership_changed();

create trigger conversation_members_conversation_change
  after insert or delete or update of left_at on public.conversation_members
  for each row execute function public.conversation_membership_changed();

create function public.device_changed() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _device uuid := case when tg_op = 'INSERT' then new.id else old.id end;
  _profile uuid := case when tg_op = 'INSERT' then new.profile_id else old.profile_id end;
  _org uuid := case when tg_op = 'INSERT' then new.org_id else old.org_id end;
begin
  -- A new device waits for a first commit that is being stored, as a new
  -- member does. A removed device needs no wait: a welcome addressed to it
  -- fails on its foreign key.
  if tg_op = 'INSERT' then
    perform 1
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _org
      and c.epoch = 0
      and case c.kind
        when 'group' then exists (
          select 1 from public.group_members gm
          where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = _profile)
        when 'team' then exists (
          select 1 from public.team_members tm
          where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = _profile)
        else exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = _profile
            and cm.left_at is null)
      end
    for share of c;
  end if;

  insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id, device_id)
  select c.org_id, c.id, case when tg_op = 'INSERT' then 'add' else 'remove' end, _profile, _device
  from public.conversations c
  join public.organizations o on o.id = c.org_id
  where c.org_id = _org
    and c.epoch > 0
    and case c.kind
      when 'group' then exists (
        select 1 from public.group_members gm
        where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = _profile)
      when 'team' then exists (
        select 1 from public.team_members tm
        where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = _profile)
      else exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = _profile
          and cm.left_at is null)
    end;
  return null;
end;
$$;

comment on function public.device_changed() is
  'Trigger on devices: when a person registers or removes a device, queues an add or a remove of that device in every conversation they are in that has its first commit. Tenant anchor: the device row''s own org_id, which each conversation must share.';

revoke execute on function public.device_changed() from public, anon, authenticated;

create trigger devices_conversation_change
  after insert or delete on public.devices
  for each row execute function public.device_changed();

-- Before the delete, while the rows the device sent still name it. The lock
-- is the one a send holds, so a row being stored is counted.
create function public.device_keep_send_count() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _cutoff timestamptz;
  _sent integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.mls_messages:sender:' || old.profile_id::text, 0));
  _cutoff := pg_catalog.clock_timestamp() - interval '60 seconds';

  delete from public.removed_device_sends r
  where r.org_id = old.org_id and r.profile_id = old.profile_id and r.removed_at < _cutoff;

  select count(*) into _sent
  from public.mls_messages m
  where m.org_id = old.org_id and m.sender_device_id = old.id
    and m.content_type <> 'welcome' and m.created_at >= _cutoff;

  -- Through profiles, so a device going with its person writes nothing.
  if _sent > 0 then
    insert into public.removed_device_sends (org_id, profile_id, sent)
    select p.org_id, p.id, _sent
    from public.profiles p
    where p.id = old.profile_id and p.org_id = old.org_id;
  end if;
  return old;
end;
$$;

comment on function public.device_keep_send_count() is
  'Trigger on devices: before a device is removed, records in removed_device_sends how many rows it stored in the last 60 seconds, so its owner''s send limit still counts them, and clears that person''s older records. Tenant anchor: the device row''s own org_id, which the person and the counted rows must share.';

revoke execute on function public.device_keep_send_count() from public, anon, authenticated;

create trigger devices_keep_send_count
  before delete on public.devices
  for each row execute function public.device_keep_send_count();

-- A conversation goes with its group or team. Its photo files are ciphertext
-- nobody can open after that, so they are queued for removal here.
create function public.conversation_queue_photo_cleanup() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'message-photos', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'message-photos'
   and s.name like o.id::text || '/messages/' || old.id::text || '/%'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;

comment on function public.conversation_queue_photo_cleanup() is
  'Trigger on conversations: before a conversation is deleted, records each file under <org_id>/messages/<conversation_id>/ in storage_cleanup_pending, unless the church itself is being deleted. Tenant anchor: the conversation row''s own org_id, which is also the key prefix.';

revoke execute on function public.conversation_queue_photo_cleanup() from public, anon, authenticated;

create trigger conversations_queue_photo_cleanup
  before delete on public.conversations
  for each row execute function public.conversation_queue_photo_cleanup();

-- ── 6. Functions the phone calls ──────────────────────────────────────────
-- Not SECURITY DEFINER and executable by no client role: they run only inside
-- the definer functions below.
create function public.messages_caller_org(_require_on boolean default true) returns uuid
  language plpgsql stable
  set search_path = ''
as $$
declare
  _org uuid;
  _role text;
  _on boolean;
begin
  select p.org_id, p.role, o.messages_enabled into _org, _role, _on
  from public.profiles p
  join public.organizations o on o.id = p.org_id
  where p.id = auth.uid();

  if _org is null or _role not in ('member', 'admin') then
    raise exception 'only an approved member can use Messages' using errcode = 'MS003';
  end if;
  if _require_on and not _on then
    raise exception 'Messages is off for this church' using errcode = 'MS001';
  end if;
  return _org;
end;
$$;

comment on function public.messages_caller_org(boolean) is
  'The caller''s org_id, from auth.uid()''s own profile. Raises MS003 for a caller with no profile or still pending, and MS001 when Messages is off and _require_on.';

revoke execute on function public.messages_caller_org(boolean) from public, anon, authenticated;

create function public.messageable_people(_me uuid, _org uuid, _ids uuid[]) returns boolean
  language sql stable
  set search_path = ''
as $$
  select not exists (
    select 1 from unnest(_ids) as t (id)
    where t.id is null
       or t.id = _me
       or not exists (
         select 1 from public.profiles p
         where p.id = t.id
           and p.org_id = _org
           and p.role in ('member', 'admin')
           and p.has_login
           and exists (
             select 1 from public.group_members mine
             join public.group_members theirs
               on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id
             where mine.org_id = _org and mine.profile_id = _me and theirs.profile_id = p.id)
           and not exists (
             select 1 from public.blocked_people b
             where b.org_id = _org
               and ((b.blocker_id = _me and b.blocked_id = p.id)
                 or (b.blocker_id = p.id and b.blocked_id = _me)))
       )
  );
$$;

comment on function public.messageable_people(uuid, uuid, uuid[]) is
  'True when every listed person is an approved member with an account in _org, shares a group with _me, and neither has blocked the other. One answer for every reason, so a refusal doesn''t say which.';

revoke execute on function public.messageable_people(uuid, uuid, uuid[]) from public, anon, authenticated;

create function public.conversation_start_direct(_other uuid) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _key text;
  _id uuid;
begin
  if _other is null or not public.messageable_people(_me, _org, array[_other]) then
    raise exception 'that person can''t be messaged' using errcode = 'MS004';
  end if;

  _key := least(_me::text, _other::text) || ':' || greatest(_me::text, _other::text);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.conversations:direct:' || _key, 0));

  select c.id into _id
  from public.conversations c
  where c.org_id = _org and c.kind = 'direct' and c.direct_key = _key;

  if _id is null then
    insert into public.conversations (org_id, kind, direct_key, created_by)
    values (_org, 'direct', _key, _me)
    returning id into _id;
    insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
    values (_id, _org, _me, _me), (_id, _org, _other, _me);
  end if;
  return _id;
end;
$$;

comment on function public.conversation_start_direct(uuid) is
  'Starts the caller''s direct message with another person, or returns the one they already have. Tenant anchor: auth.uid()''s own profile; the other person must be an approved member with an account in that org who shares a group with the caller, with no block either way (MS004). MS001 Messages off, MS003 caller pending.';

revoke execute on function public.conversation_start_direct(uuid) from public, anon;
grant execute on function public.conversation_start_direct(uuid) to authenticated;

create function public.conversation_start_chat(_member_ids uuid[]) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _others uuid[];
  _id uuid;
begin
  select coalesce(array_agg(distinct t.id), '{}') into _others
  from unnest(coalesce(_member_ids, '{}')) as t (id)
  where t.id is distinct from _me;

  if cardinality(_others) < 1 or cardinality(_others) > 99
     or exists (select 1 from unnest(_member_ids) as t (id) where t.id is null) then
    raise exception 'a chat needs 1 to 99 other people' using errcode = 'MS005';
  end if;
  if not public.messageable_people(_me, _org, _others) then
    raise exception 'one of those people can''t be added' using errcode = 'MS004';
  end if;

  insert into public.conversations (org_id, kind, created_by)
  values (_org, 'chat', _me)
  returning id into _id;
  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _id, _org, p.id, _me from unnest(_others || _me) as p (id);
  return _id;
end;
$$;

comment on function public.conversation_start_chat(uuid[]) is
  'Starts a chat with the caller and the listed people. Takes no name: the phone sends it encrypted. Tenant anchor: auth.uid()''s own profile; every listed person must pass messageable_people() against that org (MS004). MS005 for no people or more than 99.';

revoke execute on function public.conversation_start_chat(uuid[]) from public, anon;
grant execute on function public.conversation_start_chat(uuid[]) to authenticated;

create function public.conversation_add_members(_conversation_id uuid, _member_ids uuid[]) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _new uuid[];
  _total integer;
begin
  -- Locked so two adds can't both fit under the size cap.
  perform 1 from public.conversations c
  where c.id = _conversation_id and c.org_id = _org and c.kind = 'chat'
  for update;
  if not found or not public.conversation_reader(_conversation_id, _me) then
    raise exception 'only someone in a chat can add people to it' using errcode = 'MS003';
  end if;

  select coalesce(array_agg(distinct t.id), '{}') into _new
  from unnest(coalesce(_member_ids, '{}')) as t (id)
  where t.id is not null
    and not exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = _conversation_id and cm.org_id = _org
        and cm.profile_id = t.id and cm.left_at is null);

  if cardinality(coalesce(_member_ids, '{}')) < 1
     or exists (select 1 from unnest(_member_ids) as t (id) where t.id is null) then
    raise exception 'name at least one person to add' using errcode = 'MS005';
  end if;
  if not public.messageable_people(_me, _org, _new) then
    raise exception 'one of those people can''t be added' using errcode = 'MS004';
  end if;

  select count(*) into _total
  from public.conversation_members cm
  where cm.conversation_id = _conversation_id and cm.org_id = _org and cm.left_at is null;
  if _total + cardinality(_new) > 100 then
    raise exception 'a chat holds at most 100 people' using errcode = 'MS005';
  end if;

  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _conversation_id, _org, p.id, _me from unnest(_new) as p (id)
  on conflict (conversation_id, profile_id) do update
    set left_at = null, joined_at = now(), added_by = excluded.added_by;
end;
$$;

comment on function public.conversation_add_members(uuid, uuid[]) is
  'Adds people to a chat the caller is in, or brings back someone who left. Tenant anchor: auth.uid()''s own profile; the chat must be in that org and each person must pass messageable_people() (MS004). MS003 when the caller isn''t in the chat or it isn''t a chat, MS005 past 100 people.';

revoke execute on function public.conversation_add_members(uuid, uuid[]) from public, anon;
grant execute on function public.conversation_add_members(uuid, uuid[]) to authenticated;

create function public.conversation_leave(_conversation_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
begin
  -- The lock a send or a commit holds, so a leave lands wholly before or after
  -- each one. Only a member takes it.
  perform 1
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org and c.kind = 'chat'
    and exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = c.id and cm.org_id = _org and cm.profile_id = _me and cm.left_at is null)
  for update;

  update public.conversation_members cm
     set left_at = now()
   where cm.conversation_id = _conversation_id
     and cm.org_id = _org
     and cm.profile_id = _me
     and cm.left_at is null
     and exists (
       select 1 from public.conversations c
       where c.id = cm.conversation_id and c.org_id = _org and c.kind = 'chat');
  if not found then
    raise exception 'no chat to leave' using errcode = 'MS006';
  end if;
end;
$$;

comment on function public.conversation_leave(uuid) is
  'The caller leaves a chat: their row gets a left_at, which ends their access at once and queues their removal for the next commit. Chats only; a group or team chat is left by leaving the group or team. Tenant anchor: auth.uid()''s own profile and row. MS006 when there is nothing to leave.';

revoke execute on function public.conversation_leave(uuid) from public, anon;
grant execute on function public.conversation_leave(uuid) to authenticated;

create function public.conversation_people(_conversation_id uuid) returns setof uuid
  language sql stable security definer
  set search_path = ''
as $$
  select cm.profile_id
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id and c.org_id = cm.org_id
  where cm.conversation_id = _conversation_id
    and cm.left_at is null
    and c.kind in ('direct', 'chat')
    and public.conversation_reader(_conversation_id, auth.uid());
$$;

comment on function public.conversation_people(uuid) is
  'The people in a direct message or chat, for someone in it; nothing for anyone else, and nothing for a group or team chat, whose people are the group''s or team''s. Returns ids only, never a read point or mute. Tenant anchor: conversation_reader() matches the caller''s org_id to the conversation''s.';

revoke execute on function public.conversation_people(uuid) from public, anon;
grant execute on function public.conversation_people(uuid) to authenticated;

-- Runs as the caller: every table it reads is filtered by the policies above.
create function public.conversation_list() returns table (
  conversation_id uuid,
  kind text,
  group_id uuid,
  team_id uuid,
  other_profile_id uuid,
  epoch bigint,
  last_seq bigint,
  last_read_seq bigint,
  muted boolean
)
  language sql stable
  set search_path = ''
as $$
  select c.id, c.kind, c.group_id, c.team_id,
    case when c.kind = 'direct' then (
      select p from public.conversation_people(c.id) as p where p <> (select auth.uid()) limit 1
    ) end,
    c.epoch, c.last_seq, coalesce(cm.last_read_seq, 0), coalesce(cm.muted, false)
  from public.conversations c
  left join public.conversation_members cm
    on cm.conversation_id = c.id and cm.profile_id = (select auth.uid())
  order by c.created_at desc, c.id;
$$;

comment on function public.conversation_list() is
  'The caller''s conversations, each with its epoch, its newest sequence number, and their own read point and mute. No name and no preview: the server has neither. Security invoker: row security on conversations and conversation_members decides what it returns.';

revoke execute on function public.conversation_list() from public, anon;
grant execute on function public.conversation_list() to authenticated;

create function public.team_chat_set(_team_id uuid, _on boolean) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _org uuid := public.messages_caller_org(false);
  _group uuid;
begin
  select t.group_id into _group
  from public.teams t
  where t.id = _team_id and t.org_id = _org
  for update;
  if not found then
    raise exception 'no such team' using errcode = 'MS006';
  end if;
  if _on is null then
    raise exception 'say on or off' using errcode = 'MS005';
  end if;
  if not (public.is_admin() or public.is_team_lead(_team_id) or public.has_group_permission(_group, 'teams')) then
    raise exception 'only a team lead, someone who manages teams or a church admin sets a team''s chat'
      using errcode = 'MS003';
  end if;

  update public.teams t set chat_enabled = _on where t.id = _team_id and t.org_id = _org;
end;
$$;

comment on function public.team_chat_set(uuid, boolean) is
  'Turns a team''s chat on or off. For a team lead, someone with the teams permission in its group (leaders included) or a church admin (MS003). Tenant anchor: auth.uid()''s own profile; the team must be in that org (MS006).';

revoke execute on function public.team_chat_set(uuid, boolean) from public, anon;
grant execute on function public.team_chat_set(uuid, boolean) to authenticated;

-- ── 7. Devices and key packages ───────────────────────────────────────────
create function public.device_register(_device_id uuid, _credential_key bytea) returns void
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
    update public.devices d set last_seen_at = now()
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

comment on function public.device_register(uuid, bytea) is
  'Registers one of the caller''s phones for Messages, with the public key of its MLS credential, or marks it seen when it is already theirs with that key. Tenant anchor: auth.uid()''s own profile. MS001 Messages off, MS003 caller pending, MS005 for a sixth device, an id that is taken, or a missing or over-long key.';

revoke execute on function public.device_register(uuid, bytea) from public, anon;
grant execute on function public.device_register(uuid, bytea) to authenticated;

create function public.device_remove(_device_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
begin
  delete from public.devices d
  where d.id = _device_id and d.org_id = _org and d.profile_id = _me;
  if not found then
    raise exception 'no such device' using errcode = 'MS006';
  end if;
end;
$$;

comment on function public.device_remove(uuid) is
  'Removes one of the caller''s own devices, such as a lost phone. Its key packages and any welcome waiting for it go with it, the rows it sent stay with no sender device, and its removal is queued in each conversation the person is in. Works with Messages off. Tenant anchor: auth.uid()''s own profile; the device must be theirs in that org (MS006).';

revoke execute on function public.device_remove(uuid) from public, anon;
grant execute on function public.device_remove(uuid) to authenticated;

create function public.key_packages_upload(_device_id uuid, _key_packages bytea[]) returns integer
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _have integer;
begin
  -- Locks the device, so two uploads can't both fit under the cap.
  perform 1 from public.devices d
  where d.id = _device_id and d.org_id = _org and d.profile_id = _me
  for update;
  if not found then
    raise exception 'no such device' using errcode = 'MS006';
  end if;

  if cardinality(coalesce(_key_packages, '{}')) < 1
     or exists (
       select 1 from unnest(_key_packages) as k (bytes)
       where k.bytes is null or octet_length(k.bytes) not between 1 and 4096) then
    raise exception 'send at least one key package, each at most 4096 bytes' using errcode = 'MS005';
  end if;

  -- A package this device already uploaded is skipped, claimed or not, so
  -- sending a batch again after a lost answer adds nothing.
  insert into public.key_packages (org_id, device_id, key_package)
  select _org, _device_id, k.bytes from unnest(_key_packages) as k (bytes)
  on conflict do nothing;

  select count(*) into _have
  from public.key_packages k
  where k.device_id = _device_id and k.org_id = _org and k.claimed_at is null;
  if _have > 100 then
    raise exception 'a device holds at most 100 unclaimed key packages' using errcode = 'MS005';
  end if;

  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _have;
end;
$$;

comment on function public.key_packages_upload(uuid, bytea[]) is
  'Adds one-time key packages to one of the caller''s own devices and returns how many it now has unclaimed. A package the device uploaded before, claimed or not, is not stored again, so an upload can be sent twice. Tenant anchor: auth.uid()''s own profile; the device must be theirs in that org (MS006). MS005 for an empty batch, a package over 4096 bytes, or more than 100 unclaimed.';

revoke execute on function public.key_packages_upload(uuid, bytea[]) from public, anon;
grant execute on function public.key_packages_upload(uuid, bytea[]) to authenticated;

create function public.key_packages_remaining(_device_id uuid) returns integer
  language sql stable security definer
  set search_path = ''
as $$
  select count(*)::integer
  from public.key_packages k
  join public.devices d on d.id = k.device_id and d.org_id = k.org_id
  where k.device_id = _device_id
    and k.claimed_at is null
    and d.profile_id = auth.uid();
$$;

comment on function public.key_packages_remaining(uuid) is
  'How many unclaimed key packages one of the caller''s own devices has, so the phone knows when to upload more. 0 for anyone else''s device. Tenant anchor: the device row, which must belong to auth.uid(); key_packages.org_id is joined to that device''s org_id.';

revoke execute on function public.key_packages_remaining(uuid) from public, anon;
grant execute on function public.key_packages_remaining(uuid) to authenticated;

create function public.key_packages_claim(
  _conversation_id uuid,
  _profile_id uuid,
  _device_id uuid default null
) returns table (device_id uuid, key_package bytea)
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _cutoff timestamptz;
  _device record;
  _package uuid;
  _left integer;
begin
  -- One answer for every refusal: an outsider learns nothing about the
  -- conversation, the person or their devices.
  if _conversation_id is null or _profile_id is null
     or not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id)
     or not public.conversation_reader(_conversation_id, _profile_id) then
    raise exception 'you can''t add that person to this conversation' using errcode = 'MS003';
  end if;

  -- One person's claims wait on each other, so the counts below are exact.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.key_packages:claimer:' || _me::text, 0));

  -- Asked again under the lock: either person may have left while this waited.
  if not public.can_post_conversation(_conversation_id)
     or not public.conversation_reader(_conversation_id, _profile_id) then
    raise exception 'you can''t add that person to this conversation' using errcode = 'MS003';
  end if;

  _cutoff := pg_catalog.clock_timestamp() - interval '1 hour';
  select 1000 - count(*) into _left
  from public.key_packages k
  where k.org_id = _org and k.claimed_by = _me and k.claimed_at >= _cutoff;
  if _left <= 0 then
    raise exception 'too many key packages claimed in an hour' using errcode = 'MS002';
  end if;

  _cutoff := pg_catalog.clock_timestamp() - interval '24 hours';
  for _device in
    select d.id
    from public.devices d
    where d.org_id = _org
      and d.profile_id = _profile_id
      and (_device_id is null or d.id = _device_id)
      -- Two a day for one device in one conversation: one to use and one to
      -- retry with. Twenty a day for one device across all conversations, so
      -- a member who shares many with someone takes at most a fifth of the
      -- device's 100.
      and (select count(*) from public.key_packages k
            where k.org_id = _org and k.device_id = d.id and k.claimed_by = _me
              and k.claimed_for_conversation = _conversation_id and k.claimed_at >= _cutoff) < 2
      and (select count(*) from public.key_packages k
            where k.org_id = _org and k.device_id = d.id and k.claimed_by = _me
              and k.claimed_at >= _cutoff) < 20
    order by d.id
  loop
    select k.id into _package
    from public.key_packages k
    where k.org_id = _org and k.device_id = _device.id and k.claimed_at is null
    order by k.created_at, k.id
    limit 1
    for update skip locked;

    if found then
      update public.key_packages k
         set claimed_at = pg_catalog.clock_timestamp(),
             claimed_by = _me,
             claimed_for_conversation = _conversation_id
       where k.id = _package and k.org_id = _org
      returning k.device_id, k.key_package into device_id, key_package;
      return next;
      _left := _left - 1;
      exit when _left = 0;
    end if;
  end loop;
end;
$$;

comment on function public.key_packages_claim(uuid, uuid, uuid) is
  'Hands the caller one unclaimed key package for each device of a person (or for the one named device), so the caller''s phone can add them to the conversation. Each package is handed out once, ever; a device with none left is left out. Allowed only when the caller can post in the conversation and the person can read it, so server membership is written before anyone can claim (MS003, the same answer for every refusal). Tenant anchor: auth.uid()''s own profile; the conversation, the person and every device and package must be in that org. MS002 past 1000 claims in an hour, and a call that reaches 1000 stops there; a third claim in a day for the same device and conversation, or a twenty-first for the same device across all conversations, returns nothing for it.';

revoke execute on function public.key_packages_claim(uuid, uuid, uuid) from public, anon;
grant execute on function public.key_packages_claim(uuid, uuid, uuid) to authenticated;

-- ── 8. The ordered log ────────────────────────────────────────────────────
-- Not SECURITY DEFINER and executable by no client role: runs only inside the
-- two definer functions below, which take the locks first.
--
-- Their order is the one a device's removal takes: the device row, then the
-- sender lock, then the conversation, which the removal's queued changes
-- reference. Taken in any other order, a send and a removal can each wait on
-- the other. The sender lock is held to the end of the transaction, so a
-- second connection waits for it and then counts what the first one sent.
create function public.mls_send_lock(_org uuid, _me uuid, _device_ids uuid[]) returns void
  language plpgsql
  set search_path = ''
as $$
begin
  perform 1 from public.devices d
  where d.org_id = _org and d.id = any (_device_ids)
  order by d.id
  for key share;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.mls_messages:sender:' || _me::text, 0));
end;
$$;

comment on function public.mls_send_lock(uuid, uuid, uuid[]) is
  'Takes a key share lock on each named device row in _org, then the person''s sender lock, in the order device removal takes them; the caller locks the conversation after.';

revoke execute on function public.mls_send_lock(uuid, uuid, uuid[]) from public, anon, authenticated;

create function public.mls_send_allowed(_org uuid, _me uuid, _device_id uuid) returns void
  language plpgsql
  set search_path = ''
as $$
declare
  _cutoff timestamptz;
begin
  if not exists (
    select 1 from public.devices d
    where d.id = _device_id and d.org_id = _org and d.profile_id = _me
  ) then
    raise exception 'that isn''t one of your devices' using errcode = 'MS003';
  end if;

  -- A variable, not the expression: clock_timestamp() is volatile, so only a
  -- value fixed before the query bounds the index range.
  _cutoff := pg_catalog.clock_timestamp() - interval '60 seconds';

  if (select count(*) from public.mls_messages m
       where m.org_id = _org and m.sender_device_id = _device_id
         and m.content_type <> 'welcome' and m.created_at >= _cutoff) >= 120 then
    raise exception 'this device is sending too fast' using errcode = 'MS002';
  end if;
  if (select count(*) from public.mls_messages m
       join public.devices d on d.id = m.sender_device_id and d.org_id = m.org_id
       where m.org_id = _org and d.profile_id = _me
         and m.content_type <> 'welcome' and m.created_at >= _cutoff)
     + (select coalesce(sum(r.sent), 0) from public.removed_device_sends r
         where r.org_id = _org and r.profile_id = _me and r.removed_at >= _cutoff) >= 240 then
    raise exception 'you are sending too fast' using errcode = 'MS002';
  end if;
end;
$$;

comment on function public.mls_send_allowed(uuid, uuid, uuid) is
  'Run under mls_send_lock(). Raises MS003 unless the device is the person''s in _org, and MS002 once the device has stored 120 rows, or the person 240 across their devices, in the last 60 seconds; what a device stored in the minute before it was removed counts against the person for a minute after. Welcomes are not counted. Every reaction, edit, Seen and Typing… is a row, which is why the numbers are this high.';

revoke execute on function public.mls_send_allowed(uuid, uuid, uuid) from public, anon, authenticated;

create function public.mls_message_send(
  _conversation_id uuid,
  _device_id uuid,
  _content_type text,
  _epoch bigint,
  _ciphertext bytea,
  _id uuid default null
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
  insert into public.mls_messages (id, org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
  values (_id, _org, _conversation_id, _seq, _device_id, _content_type, _epoch, _ciphertext);
  insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
  values (_id, _org, _conversation_id, _me);

  update public.conversations c set last_seq = _seq
  where c.id = _conversation_id and c.org_id = _org;
  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _seq;
end;
$$;

comment on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid) is
  'Stores one application message or proposal from one of the caller''s devices and returns the sequence number the server gave it. Refused unless made in the conversation''s current epoch (MS008), so a phone applies any commit it has missed before it sends. Sending again with the same _id returns the first sequence number. Tenant anchor: auth.uid()''s own profile; the conversation and the device must be in that org, the caller must be able to post in the conversation and own the device (MS003). MS001 Messages off, MS002 too fast, MS005 bad input.';

revoke execute on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid) from public, anon;
grant execute on function public.mls_message_send(uuid, uuid, text, bigint, bytea, uuid) to authenticated;

create function public.conversation_commit(
  _conversation_id uuid,
  _device_id uuid,
  _epoch bigint,
  _commit bytea,
  _welcome_device_ids uuid[] default '{}',
  _welcomes bytea[] default '{}',
  _settles uuid[] default '{}'
) returns bigint
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _current bigint;
  _seq bigint;
  _commit_seq bigint;
  _count integer := cardinality(coalesce(_welcome_device_ids, '{}'));
begin
  if _epoch is null or _commit is null or octet_length(_commit) not between 1 and 262144
     or _count <> cardinality(coalesce(_welcomes, '{}'))
     or _count > 500
     or exists (
       select 1 from unnest(_welcome_device_ids, _welcomes) as w (device_id, bytes)
       where w.device_id is null or w.bytes is null or octet_length(w.bytes) not between 1 and 1048576)
     or (select count(distinct w) from unnest(_welcome_device_ids) as w) <> _count then
    raise exception 'send a commit of at most 262144 bytes and one welcome for each new device' using errcode = 'MS005';
  end if;

  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  -- Each welcome's foreign key needs its device row, as the commit's needs the sender's.
  perform public.mls_send_lock(_org, _me, _device_id || coalesce(_welcome_device_ids, '{}'));

  select c.epoch, c.last_seq into _current, _seq
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org
  for update;

  -- Asked again under the lock: the caller may have left while this waited.
  if not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_allowed(_org, _me, _device_id);

  -- Two devices that commit at once both made theirs in the same epoch. The
  -- first to take the lock wins; the second finds the epoch moved.
  if _epoch <> _current then
    raise exception 'the conversation is at a later epoch' using errcode = 'MS008';
  end if;

  -- A welcome goes only to a device whose owner can read the conversation now.
  if exists (
    select 1 from unnest(_welcome_device_ids) as w (device_id)
    where not exists (
      select 1 from public.devices d
      where d.id = w.device_id and d.org_id = _org
        and public.conversation_reader(_conversation_id, d.profile_id))
  ) then
    raise exception 'a welcome names a device that isn''t in this conversation' using errcode = 'MS004';
  end if;

  _commit_seq := _seq + 1;
  insert into public.mls_messages (org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
  values (_org, _conversation_id, _commit_seq, _device_id, 'commit', _epoch, _commit);

  insert into public.mls_messages
    (org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext, recipient_device_id)
  select _org, _conversation_id, _commit_seq + w.n, _device_id, 'welcome', _epoch + 1, w.bytes, w.device_id
  from unnest(_welcome_device_ids, _welcomes) with ordinality as w (device_id, bytes, n);

  update public.conversations c
     set epoch = _epoch + 1, last_seq = _commit_seq + _count
   where c.id = _conversation_id and c.org_id = _org;

  -- Nothing was queued while the first commit was being made, so a device
  -- that joined meanwhile is in neither the commit nor the queue. Every
  -- device the commit can't have added, because it carries no welcome for it,
  -- is queued here.
  if _current = 0 then
    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id, device_id)
    select _org, _conversation_id, 'add', d.profile_id, d.id
    from public.devices d
    where d.org_id = _org
      and d.id <> _device_id
      and d.id <> all (coalesce(_welcome_device_ids, '{}'))
      and public.conversation_reader(_conversation_id, d.profile_id);
  end if;

  delete from public.conversation_pending_changes p
  where p.conversation_id = _conversation_id and p.org_id = _org
    and p.id = any (coalesce(_settles, '{}'));

  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _commit_seq;
end;
$$;

comment on function public.conversation_commit(uuid, uuid, bigint, bytea, uuid[], bytea[], uuid[]) is
  'Stores a commit from one of the caller''s devices, the welcome for each device it adds, and deletes the pending changes it carries, in one transaction, and moves the conversation to the next epoch. A conversation''s first commit also queues an add for every device of someone who can read the conversation that it carries no welcome for, apart from the committing device. Accepted only when made in the conversation''s current epoch: a commit for any other is refused (MS008) and stores nothing, so every device applies commits in one order. Returns the commit''s sequence number; the welcomes take the numbers after it. Tenant anchor: auth.uid()''s own profile; the conversation, the device, every welcome''s device and every pending change must be in that org, the caller must be able to post and own the device (MS003), and each welcome''s device must belong to someone who can read the conversation (MS004). MS001 Messages off, MS002 too fast, MS005 bad input.';

revoke execute on function public.conversation_commit(uuid, uuid, bigint, bytea, uuid[], bytea[], uuid[]) from public, anon;
grant execute on function public.conversation_commit(uuid, uuid, bigint, bytea, uuid[], bytea[], uuid[]) to authenticated;

-- Runs as the caller: the policy on mls_messages decides which rows exist for
-- them. This adds the device, which the policy can't know.
create function public.mls_messages_fetch(
  _conversation_id uuid,
  _device_id uuid,
  _after_seq bigint default null,
  _before_seq bigint default null,
  _limit integer default 100
) returns table (
  id uuid,
  seq bigint,
  sender_device_id uuid,
  content_type text,
  epoch bigint,
  ciphertext bytea,
  recipient_device_id uuid,
  created_at timestamptz
)
  language plpgsql stable
  set search_path = ''
as $$
declare
  _take integer := least(greatest(coalesce(_limit, 100), 1), 200);
begin
  if not exists (
    select 1 from public.devices d where d.id = _device_id and d.profile_id = (select auth.uid())
  ) then
    raise exception 'that isn''t one of your devices' using errcode = 'MS003';
  end if;

  if _before_seq is not null and _after_seq is null then
    return query
    select m.id, m.seq, m.sender_device_id, m.content_type, m.epoch, m.ciphertext,
           m.recipient_device_id, m.created_at
    from public.mls_messages m
    where m.conversation_id = _conversation_id
      and m.seq < _before_seq
      and (m.content_type <> 'welcome' or m.recipient_device_id = _device_id)
    order by m.seq desc
    limit _take;
  else
    return query
    select m.id, m.seq, m.sender_device_id, m.content_type, m.epoch, m.ciphertext,
           m.recipient_device_id, m.created_at
    from public.mls_messages m
    where m.conversation_id = _conversation_id
      and m.seq > coalesce(_after_seq, 0)
      and (_before_seq is null or m.seq < _before_seq)
      and (m.content_type <> 'welcome' or m.recipient_device_id = _device_id)
    order by m.seq
    limit _take;
  end if;
end;
$$;

comment on function public.mls_messages_fetch(uuid, uuid, bigint, bigint, integer) is
  'A conversation''s rows for one of the caller''s devices, at most 200: those after a sequence number in order, or, given only _before_seq, the ones before it newest first. A welcome is returned only to the device it is for. Security invoker: row security on mls_messages and devices decides what it can see; MS003 when the device isn''t the caller''s.';

revoke execute on function public.mls_messages_fetch(uuid, uuid, bigint, bigint, integer) from public, anon;
grant execute on function public.mls_messages_fetch(uuid, uuid, bigint, bigint, integer) to authenticated;

-- ── 9. Reports ────────────────────────────────────────────────────────────
create function public.message_report(_message_id uuid, _text text, _note text default null) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _conversation uuid;
  _type text;
  _sender uuid;
  _clean_text text := nullif(pg_catalog.btrim(coalesce(_text, '')), '');
  _clean_note text := nullif(pg_catalog.btrim(coalesce(_note, '')), '');
  _id uuid;
begin
  select m.conversation_id, m.content_type, s.profile_id into _conversation, _type, _sender
  from public.mls_messages m
  left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
  where m.id = _message_id and m.org_id = _org
  for key share of m;
  if not found or not public.conversation_reader(_conversation, _me) then
    raise exception 'no such message' using errcode = 'MS006';
  end if;
  if _type <> 'application' or _sender is not distinct from _me
     or _clean_text is null or char_length(_clean_text) > 4000 or char_length(_clean_note) > 1000 then
    raise exception 'report someone else''s message, with its text (at most 4000 characters) and a note of at most 1000'
      using errcode = 'MS005';
  end if;

  insert into public.reported_messages
    (org_id, message_id, conversation_id, reporter_id, sender_profile_id, reported_text, note)
  values (_org, _message_id, _conversation, _me, _sender, _clean_text, _clean_note)
  on conflict (message_id, reporter_id) do nothing
  returning id into _id;

  if _id is null then
    select r.id into _id
    from public.reported_messages r
    where r.message_id = _message_id and r.reporter_id = _me and r.org_id = _org;
  end if;
  return _id;
end;
$$;

comment on function public.message_report(uuid, text, text) is
  'Reports a message the caller can read and didn''t send, with the copy of its text their phone opened; a second report of the same message by the same person returns the first. That copy is the one place the server holds message text, and the server cannot check it against the ciphertext. The sender is read from mls_message_senders, so removing the sending device doesn''t make a person''s own message reportable by them; a row whose sender''s account is deleted can still be reported. Tenant anchor: auth.uid()''s own profile; the message must be in that org and readable by them (MS006). MS005 for their own message, a row that isn''t an application message, missing or over-long text, or an over-long note.';

revoke execute on function public.message_report(uuid, text, text) from public, anon;
grant execute on function public.message_report(uuid, text, text) to authenticated;

create function public.report_dismiss(_report_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _conversation uuid;
begin
  select r.conversation_id into _conversation
  from public.reported_messages r
  where r.id = _report_id and r.org_id = _org
  for update;
  if not found or not public.can_review_reports(_conversation) then
    raise exception 'no such report' using errcode = 'MS006';
  end if;

  update public.reported_messages r
     set resolved_at = now(), resolved_by = _me, resolution = 'dismissed'
   where r.id = _report_id and r.org_id = _org and r.resolved_at is null;
end;
$$;

comment on function public.report_dismiss(uuid) is
  'Closes a report with the message left as it is. For whoever can_review_reports() admits: a church admin, or a leader of the group for a group chat. Tenant anchor: auth.uid()''s own profile; the report must be in that org (MS006).';

revoke execute on function public.report_dismiss(uuid) from public, anon;
grant execute on function public.report_dismiss(uuid) to authenticated;

-- ── 10. Realtime ──────────────────────────────────────────────────────────
-- The Realtime service asks this when a client joins a private channel: it
-- sets realtime.topic to the channel's topic and tries a read and a write as
-- that client. No lint reads it. A person joins only their own topic,
-- messages:<profile_id>, and the policy also pins the row's own topic, so
-- nobody is shown a row sent to someone else. Which conversations reach a
-- topic is decided by mls_messages_broadcast() on every insert, not here.
--
-- Receive only, and only broadcast. There is no insert policy, so no client
-- can send on any topic, and no presence: Typing… and Seen are encrypted rows
-- like any other.
create policy "People can receive on their own topic" on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and topic = (select realtime.topic())
    and topic = 'messages:' || (select auth.uid())::text
  );

-- ── 11. Photos ────────────────────────────────────────────────────────────
-- A bucket of its own: every member of a church can read every key in the
-- avatars bucket, and permissive policies add up, so a file there would be
-- readable by the whole church. Files are ciphertext, hence the one type.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-photos', 'message-photos', false, 3145728, array['application/octet-stream'])
on conflict (id) do nothing;

-- Keys are <org_id>/messages/<conversation_id>/<file>. The restrictive
-- "org isolation" policy on storage.objects already pins the first segment for
-- every bucket; these add the rest. No lint reads them.
create policy "People in a conversation can view its photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and (select public.can_read_conversation(public.conversation_id_or_null((storage.foldername(name))[3])))
  );

create policy "People in a conversation can upload photos to it" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and (select public.can_post_conversation(public.conversation_id_or_null((storage.foldername(name))[3])))
  );

create policy "People can delete photos they uploaded to a conversation" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and owner_id = (select auth.uid())::text
  );

-- Storage's remove() reports only the files it removed, so a key whose file
-- someone else removed first would otherwise wait forever. A file stored under
-- the key after the row was written is someone's new upload, not the file the
-- row was for, so that row goes too and the sweep never removes the new file.
create function public.storage_cleanup_pending_settle(_org_id uuid) returns integer
  language sql
  set search_path = ''
as $$
  with gone as (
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
  'Deletes the church''s storage_cleanup_pending rows whose file is no longer stored, or was stored again after the row was written, and returns how many. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it for every church, suspended ones included, with an org id from its organizations row.';

revoke execute on function public.storage_cleanup_pending_settle(uuid) from public, anon, authenticated;
grant execute on function public.storage_cleanup_pending_settle(uuid) to service_role;

-- ── 12. Deleting a person ─────────────────────────────────────────────────
-- The rows their devices sent stay, with no sender: the foreign key clears
-- sender_device_id when a device goes, and mls_message_senders goes with the
-- profile. The photo files they uploaded go, so
-- the keys are returned for the caller to remove, apart from photo_keys, which
-- are in another bucket.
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

  -- A retry can't find these once the profile is gone, so they wait here until
  -- Storage confirms each file removed.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'message-photos', k from unnest(_message_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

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
    'message_photo_keys', to_jsonb(_message_photo_keys));
end;
$$;

comment on function public.delete_person(uuid, uuid, uuid[], uuid[]) is
  'Deletes one person and their login in a single transaction, and returns the storage keys and opened serving dates for the caller to act on after commit: photo_keys are in the avatars bucket and message_photo_keys in message-photos; only the message_photo_keys are also recorded in storage_cleanup_pending, until each file is confirmed removed. Their devices and key packages go, and their removal is queued in each conversation they were in; the rows their devices sent stay with no sender, and mls_message_senders no longer names them; their conversation rows and blocks go. _anonymous_request_ids are the person''s anonymous requests, which the caller finds by their author hash, plus those still carrying their author_id, which the backfill may hash meanwhile; only anonymous rows of the person''s church among them that are hashed or name the person are deleted. _hidden_comment_ids are the person''s hidden-name prayer comments, found the same way by their writer hash; only hidden-name comments of the person''s church among them are deleted. Tenant anchor: org_id from the target''s profile row; _org_id is only compared with it. service_role only. Raises AD001, AD002, CA001 or AD003.';
