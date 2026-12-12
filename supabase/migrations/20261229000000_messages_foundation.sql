-- Messages: where conversations and messages are kept, who can read and post
-- in each, and how a new message reaches the people in it live.
--
-- Four kinds of conversation. A direct message is two people. A chat is the
-- people someone started it with or added later. A group chat and a team chat
-- have no member list of their own: who can read them is computed from
-- group_members and team_members on every check, so leaving the group or team
-- removes access at once.
--
-- One function, conversation_reader(), decides who can read a conversation.
-- The table policies, the realtime.messages policies and the storage.objects
-- policies all ask it, so the three cannot disagree.
--
-- realtime.messages and storage.objects are outside public: neither
-- schema_tenancy_lint.sql nor the service-role guard sees their policies.
-- supabase/tests/messages_realtime_suite.sql and messages_storage_suite.sql
-- are their proof.
--
-- Errors: MS001 Messages is off for the church, MS002 sending too fast,
-- MS003 the caller may not do this, MS004 a person can't be messaged or
-- mentioned, MS005 bad input, MS006 not found, MS007 more than four photos.

-- ── 1. Switches ───────────────────────────────────────────────────────────
alter table public.organizations
  add column messages_enabled boolean not null default false;

comment on column public.organizations.messages_enabled is
  'Church setting Messages. Off by default. Off hides every conversation and refuses every message, in the policies and in the insert trigger on messages.';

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
  name text,
  -- The two people's ids, smaller first, so one pair has one direct message.
  direct_key text,
  created_by uuid,
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  constraint conversations_id_org_unique unique (id, org_id),
  constraint conversations_group_matches_kind check ((kind = 'group') = (group_id is not null)),
  constraint conversations_team_matches_kind check ((kind = 'team') = (team_id is not null)),
  constraint conversations_direct_matches_kind check ((kind = 'direct') = (direct_key is not null)),
  constraint conversations_name_only_on_chat check (kind = 'chat' or name is null),
  constraint conversations_name_check
    check (name is null or (name = btrim(name) and char_length(name) between 1 and 80)),
  constraint conversations_group_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id) on delete cascade,
  constraint conversations_team_fkey
    foreign key (team_id, org_id) references public.teams (id, org_id) on delete cascade,
  constraint conversations_created_by_fkey
    foreign key (created_by, org_id) references public.profiles (id, org_id)
    on delete set null (created_by)
);

comment on table public.conversations is
  'A direct message, a chat, a group''s chat or a team''s chat. Group and team rows are made by a trigger with the group or team; direct messages and chats only by conversation_start_direct() and conversation_start_chat(). Who can read one is decided only by conversation_reader().';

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
  last_read_at timestamptz,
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
  'One person''s row in a conversation: their read point and mute. In a direct message or chat a row with no left_at is also what lets them in. In a group or team chat it grants nothing: access there is computed from group_members and team_members. A person reads only their own row.';

create index conversation_members_profile_idx on public.conversation_members (profile_id, org_id);
create index conversation_members_org_id_idx on public.conversation_members (org_id);
create index conversation_members_added_by_idx on public.conversation_members (added_by) where added_by is not null;

create table public.messages (
  -- The sender may supply the id, so sending again after a dropped reply hits
  -- the primary key and never posts twice.
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  -- Null once the author's account is deleted: the message stays.
  author_id uuid,
  body text not null default '' check (char_length(body) <= 4000),
  reply_to_id uuid,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid,
  deleted_as text check (deleted_as in ('author', 'leader', 'church_admin')),
  constraint messages_id_org_unique unique (id, org_id),
  constraint messages_id_conversation_org_unique unique (id, conversation_id, org_id),
  constraint messages_deleted_as_matches check ((deleted_at is null) = (deleted_as is null)),
  constraint messages_conversation_fkey
    foreign key (conversation_id, org_id) references public.conversations (id, org_id) on delete cascade,
  constraint messages_author_fkey
    foreign key (author_id, org_id) references public.profiles (id, org_id)
    on delete set null (author_id),
  -- Carries conversation_id, which is what keeps a reply inside its own conversation.
  constraint messages_reply_to_fkey
    foreign key (reply_to_id, conversation_id, org_id)
    references public.messages (id, conversation_id, org_id)
    on delete set null (reply_to_id),
  constraint messages_deleted_by_fkey
    foreign key (deleted_by, org_id) references public.profiles (id, org_id)
    on delete set null (deleted_by)
);

comment on table public.messages is
  'A message in a conversation. Clients insert their own and never update or delete a row: message_edit() and message_delete() do that. A deleted message keeps its row with an empty body. Kept until someone deletes it.';

-- Serves "this conversation, newest first, before a given message".
create index messages_conversation_newest_idx on public.messages (conversation_id, created_at desc, id desc);
-- Serves the send rate limit.
create index messages_author_recent_idx on public.messages (org_id, author_id, created_at desc);
create index messages_reply_to_idx on public.messages (reply_to_id) where reply_to_id is not null;
create index messages_deleted_by_idx on public.messages (deleted_by) where deleted_by is not null;

create table public.message_reactions (
  message_id uuid not null,
  profile_id uuid not null,
  -- Any emoji; the cap is one emoji's worth of text, joined sequences included.
  emoji text not null check (char_length(emoji) between 1 and 16 and octet_length(emoji) <= 64),
  conversation_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, profile_id, emoji),
  constraint message_reactions_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.messages (id, conversation_id, org_id) on delete cascade,
  constraint message_reactions_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.message_reactions is
  'One row per person per emoji per message. Readable by whoever can read the conversation.';

create index message_reactions_profile_idx on public.message_reactions (profile_id, org_id);
create index message_reactions_org_id_idx on public.message_reactions (org_id);

create table public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  message_id uuid not null,
  conversation_id uuid not null,
  storage_key text not null unique,
  width integer check (width > 0),
  height integer check (height > 0),
  created_at timestamptz not null default now(),
  constraint message_attachments_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.messages (id, conversation_id, org_id) on delete cascade
);

comment on table public.message_attachments is
  'A photo on a message, at most four. storage_key is the object''s key in the message-photos bucket, <org_id>/messages/<conversation_id>/<file>; a trigger refuses any other shape and a key with no stored object.';

create index message_attachments_message_idx on public.message_attachments (message_id);
create index message_attachments_org_id_idx on public.message_attachments (org_id);

create table public.message_mentions (
  message_id uuid not null,
  profile_id uuid not null,
  conversation_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, profile_id),
  constraint message_mentions_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.messages (id, conversation_id, org_id) on delete cascade,
  constraint message_mentions_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.message_mentions is
  'A person a message mentions. A trigger refuses anyone who can''t read the conversation.';

create index message_mentions_profile_idx on public.message_mentions (profile_id, org_id);
create index message_mentions_org_id_idx on public.message_mentions (org_id);

create table public.reported_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  message_id uuid not null,
  conversation_id uuid not null,
  -- Null once the reporter's account is deleted: the report stays.
  reporter_id uuid,
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text check (resolution in ('deleted', 'dismissed')),
  constraint reported_messages_once_per_reporter unique (message_id, reporter_id),
  constraint reported_messages_resolution_matches check ((resolved_at is null) = (resolution is null)),
  constraint reported_messages_message_fkey
    foreign key (message_id, conversation_id, org_id)
    references public.messages (id, conversation_id, org_id) on delete cascade,
  constraint reported_messages_reporter_fkey
    foreign key (reporter_id, org_id) references public.profiles (id, org_id)
    on delete set null (reporter_id),
  constraint reported_messages_resolved_by_fkey
    foreign key (resolved_by, org_id) references public.profiles (id, org_id)
    on delete set null (resolved_by)
);

comment on table public.reported_messages is
  'A report on a message. Written only by message_report(), message_delete() and report_dismiss(). Read by the reporter, by church admins, and by the group''s leaders when the message is in a group chat.';

create index reported_messages_open_idx on public.reported_messages (org_id, created_at desc) where resolved_at is null;
create index reported_messages_conversation_idx on public.reported_messages (conversation_id);
create index reported_messages_reporter_idx on public.reported_messages (reporter_id) where reporter_id is not null;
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
  'A person another person blocked. Either side''s row stops a new direct message, being added to a chat together, and posting in their direct message. A person reads only the rows they made.';

create index blocked_people_blocked_idx on public.blocked_people (blocked_id, org_id);
create index blocked_people_org_id_idx on public.blocked_people (org_id);

-- Written in the same transaction that orphans a file, so a Storage failure or
-- a lost response after commit leaves the key here to retry, not nowhere.
create table public.storage_cleanup_pending (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  bucket text not null check (bucket in ('message-photos')),
  object_key text not null,
  created_at timestamptz not null default now(),
  constraint storage_cleanup_pending_key_unique unique (bucket, object_key),
  constraint storage_cleanup_pending_key_in_org check (object_key like org_id::text || '/%')
);

comment on table public.storage_cleanup_pending is
  'A stored file whose row is gone, waiting to be removed from Storage. Written by message_delete() and delete_person(); a row goes once Storage confirms the file removed, by deletePerson() or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone. Service role only.';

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
  'True when the caller (auth.uid()) can read the conversation, by conversation_reader(). The one question every messages table policy, the realtime.messages policies and the message-photos storage policies ask.';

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

create function public.conversation_topic_id(_topic text) returns uuid
  language sql immutable
  set search_path = ''
as $$
  select case
    when _topic like 'conversation:%' then public.conversation_id_or_null(substr(_topic, 14))
  end;
$$;

comment on function public.conversation_topic_id(text) is
  'The conversation id in a realtime topic named conversation:<id>, else null. Reads no table.';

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
alter table public.messages enable row level security;
alter table public.message_reactions enable row level security;
alter table public.message_attachments enable row level security;
alter table public.message_mentions enable row level security;
alter table public.reported_messages enable row level security;
alter table public.blocked_people enable row level security;
alter table public.storage_cleanup_pending enable row level security;

revoke all on public.conversations, public.conversation_members, public.messages,
  public.message_reactions, public.message_attachments, public.message_mentions,
  public.reported_messages, public.blocked_people, public.storage_cleanup_pending
  from anon, authenticated;

grant select on public.conversations to authenticated;
grant update (name) on public.conversations to authenticated;

grant select on public.conversation_members to authenticated;
grant insert (conversation_id, profile_id, last_read_at, muted) on public.conversation_members to authenticated;
grant update (last_read_at, muted) on public.conversation_members to authenticated;

grant select on public.messages to authenticated;
grant insert (id, conversation_id, author_id, body, reply_to_id) on public.messages to authenticated;

grant select, delete on public.message_reactions to authenticated;
grant insert (message_id, conversation_id, profile_id, emoji) on public.message_reactions to authenticated;

grant select on public.message_attachments to authenticated;
grant insert (id, message_id, conversation_id, storage_key, width, height)
  on public.message_attachments to authenticated;

grant select on public.message_mentions to authenticated;
grant insert (message_id, conversation_id, profile_id) on public.message_mentions to authenticated;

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

create policy "People in a chat can rename it" on public.conversations
  for update to authenticated
  using      (kind = 'chat' and (select public.can_read_conversation(id)))
  with check (kind = 'chat' and (select public.can_read_conversation(id)));

create policy "org isolation" on public.conversation_members
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- Own row only: nobody reads another person's read point or mute from the
-- table. The other person in a direct message gets the read point from
-- conversation_seen_at().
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
  using      (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

create policy "org isolation" on public.messages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view its messages" on public.messages
  for select to authenticated
  using ((select public.can_read_conversation(conversation_id)));

create policy "People in a conversation can post as themselves" on public.messages
  for insert to authenticated
  with check (author_id = (select auth.uid()) and (select public.can_post_conversation(conversation_id)));

create policy "org isolation" on public.message_reactions
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view its reactions" on public.message_reactions
  for select to authenticated
  using ((select public.can_read_conversation(conversation_id)));

create policy "People in a conversation can react as themselves" on public.message_reactions
  for insert to authenticated
  with check (profile_id = (select auth.uid()) and (select public.can_post_conversation(conversation_id)));

create policy "People can remove their own reactions" on public.message_reactions
  for delete to authenticated
  using (profile_id = (select auth.uid()));

create policy "org isolation" on public.message_attachments
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view its photos" on public.message_attachments
  for select to authenticated
  using ((select public.can_read_conversation(conversation_id)));

create policy "Authors can add photos to their own message" on public.message_attachments
  for insert to authenticated
  with check (
    (select public.can_post_conversation(conversation_id))
    and exists (
      select 1 from public.messages m
      where m.id = message_id and m.author_id = (select auth.uid()) and m.deleted_at is null));

create policy "org isolation" on public.message_mentions
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People in a conversation can view its mentions" on public.message_mentions
  for select to authenticated
  using ((select public.can_read_conversation(conversation_id)));

create policy "Authors can mention people in their own message" on public.message_mentions
  for insert to authenticated
  with check (
    (select public.can_post_conversation(conversation_id))
    and exists (
      select 1 from public.messages m
      where m.id = message_id and m.author_id = (select auth.uid()) and m.deleted_at is null));

create policy "org isolation" on public.reported_messages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Reporters, church admins and the group's leaders can view reports" on public.reported_messages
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

-- The church switch, for every role: the service key skips the policies but
-- not this.
create function public.messages_before_insert() returns trigger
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
  new.edited_at := null;
  new.deleted_at := null;
  new.deleted_by := null;
  new.deleted_as := null;
  return new;
end;
$$;

comment on function public.messages_before_insert() is
  'Trigger on messages: refuses an insert while Messages is off for the row''s church (MS001) and stamps created_at. Tenant anchor: the new row''s own org_id.';

revoke execute on function public.messages_before_insert() from public, anon, authenticated;

create trigger messages_before_insert
  before insert on public.messages
  for each row execute function public.messages_before_insert();

-- The send rate limit. Once per statement, so each author in a batch is locked
-- and counted once, after all of the statement's rows are in.
create function public.messages_rate_limit() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _author record;
  _cutoff timestamptz;
begin
  for _author in
    select distinct n.org_id, n.author_id from inserted n
    where n.author_id is not null
    order by n.author_id
  loop
    -- Held to the end of the transaction: a second connection waits here, and
    -- then counts what the first one sent.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('public.messages:author:' || _author.author_id::text, 0));
    -- A variable, not the expression: clock_timestamp() is volatile, so only a
    -- value fixed before the query bounds the index range.
    _cutoff := pg_catalog.clock_timestamp() - interval '60 seconds';
    if (select count(*) from public.messages m
         where m.org_id = _author.org_id
           and m.author_id = _author.author_id
           and m.created_at >= _cutoff) > 30 then
      raise exception 'too many messages in a minute' using errcode = 'MS002';
    end if;
  end loop;
  return null;
end;
$$;

comment on function public.messages_rate_limit() is
  'Statement trigger on messages: refuses the insert that takes a person past 30 messages in 60 seconds (MS002), for every role. Tenant anchor: the inserted rows'' own org_id and author_id.';

revoke execute on function public.messages_rate_limit() from public, anon, authenticated;

create trigger messages_rate_limit
  after insert on public.messages
  referencing new table as inserted
  for each statement execute function public.messages_rate_limit();

-- What is broadcast says which message changed, never what it says: the
-- Realtime service checks who may receive when a channel is joined, so a
-- channel opened before someone left a group goes on receiving until it
-- reconnects. The text is read from the table, where the policies decide
-- on every read.
--
-- SECURITY DEFINER because no client role has an INSERT policy for broadcast
-- on realtime.messages, and realtime.send() turns a refused insert into a
-- warning: without it nothing would be delivered and nothing would fail.
create function public.messages_broadcast() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _new record;
  _old record;
begin
  if tg_op = 'INSERT' then
    update public.conversations c
       set last_message_at = greatest(c.last_message_at, new.created_at)
     where c.id = new.conversation_id and c.org_id = new.org_id;
  else
    select old.id as id, old.conversation_id as conversation_id, old.author_id as author_id,
           old.reply_to_id as reply_to_id, old.created_at as created_at,
           old.edited_at as edited_at, old.deleted_at as deleted_at
      into _old;
  end if;
  select new.id as id, new.conversation_id as conversation_id, new.author_id as author_id,
         new.reply_to_id as reply_to_id, new.created_at as created_at,
         new.edited_at as edited_at, new.deleted_at as deleted_at
    into _new;
  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, _new, _old);
  return null;
end;
$$;

comment on function public.messages_broadcast() is
  'Trigger on messages: sets the conversation''s last_message_at on insert and broadcasts that a message was posted, edited or deleted to the private realtime topic conversation:<id>. The broadcast carries the message''s id, author and times, never its text. Tenant anchor: the row''s own org_id and conversation_id; who receives it is decided by the realtime.messages policies.';

revoke execute on function public.messages_broadcast() from public, anon, authenticated;

create trigger messages_broadcast_insert
  after insert on public.messages
  for each row execute function public.messages_broadcast();

-- Not on every update: deleting an account clears author_id on each of the
-- person's messages, which changes nothing a reader sees live.
create trigger messages_broadcast_update
  after update on public.messages
  for each row
  when (old.body is distinct from new.body
     or old.edited_at is distinct from new.edited_at
     or old.deleted_at is distinct from new.deleted_at)
  execute function public.messages_broadcast();

create function public.message_reactions_broadcast() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _row record;
begin
  if tg_op = 'DELETE' then
    -- A reaction going with its message, conversation or church is no news.
    if exists (
      select 1 from public.messages m
      where m.id = old.message_id and m.org_id = old.org_id
    ) then
      select old.message_id as message_id, old.conversation_id as conversation_id into _row;
      perform realtime.broadcast_changes(
        'conversation:' || old.conversation_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, null, _row);
    end if;
    return null;
  end if;
  select new.message_id as message_id, new.conversation_id as conversation_id into _row;
  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text, tg_op, tg_op, tg_table_name, tg_table_schema, _row, null);
  return null;
end;
$$;

comment on function public.message_reactions_broadcast() is
  'Trigger on message_reactions: broadcasts that a message''s reactions changed to the private realtime topic conversation:<id>. The broadcast names the message, never the person or the emoji. Tenant anchor: the row''s own org_id and conversation_id, which the foreign key ties to the message.';

revoke execute on function public.message_reactions_broadcast() from public, anon, authenticated;

create trigger message_reactions_broadcast
  after insert or delete on public.message_reactions
  for each row execute function public.message_reactions_broadcast();

create function public.message_reactions_before_insert() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- Locks the message against message_delete(), which clears its reactions:
  -- one that lands after the delete would stay on the emptied row.
  perform 1 from public.messages m
  where m.id = new.message_id and m.conversation_id = new.conversation_id and m.org_id = new.org_id
    and m.deleted_at is null
  for key share;
  if not found then
    raise exception 'no such message to react to' using errcode = 'MS006';
  end if;
  return new;
end;
$$;

comment on function public.message_reactions_before_insert() is
  'Trigger on message_reactions: the message must exist in the row''s conversation and not be deleted (MS006). Tenant anchor: the new row''s own org_id.';

revoke execute on function public.message_reactions_before_insert() from public, anon, authenticated;

create trigger message_reactions_before_insert
  before insert on public.message_reactions
  for each row execute function public.message_reactions_before_insert();

create function public.message_attachments_before_insert() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _count integer;
begin
  -- Locks the message, so two inserts can't both count three.
  perform 1 from public.messages m
  where m.id = new.message_id and m.conversation_id = new.conversation_id and m.org_id = new.org_id
    and m.deleted_at is null
  for update;
  if not found then
    raise exception 'no such message to add a photo to' using errcode = 'MS006';
  end if;

  if new.storage_key !~ ('^' || new.org_id::text || '/messages/' || new.conversation_id::text || '/[^/]+$') then
    raise exception 'a photo''s key must be <org_id>/messages/<conversation_id>/<file>' using errcode = 'MS005';
  end if;

  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'message-photos'
      and o.name = new.storage_key
      and (auth.uid() is null or o.owner_id = auth.uid()::text)
  ) then
    raise exception 'no stored photo at that key' using errcode = 'MS005';
  end if;

  select count(*) into _count
  from public.message_attachments a
  where a.message_id = new.message_id and a.org_id = new.org_id;
  if _count >= 4 then
    raise exception 'a message holds at most four photos' using errcode = 'MS007';
  end if;
  return new;
end;
$$;

comment on function public.message_attachments_before_insert() is
  'Trigger on message_attachments: the message must exist in the row''s conversation and not be deleted (MS006); the key must be <org_id>/messages/<conversation_id>/<file> and name an object in message-photos that the caller uploaded (MS005); at most four per message (MS007). Tenant anchor: the new row''s own org_id.';

revoke execute on function public.message_attachments_before_insert() from public, anon, authenticated;

create trigger message_attachments_before_insert
  before insert on public.message_attachments
  for each row execute function public.message_attachments_before_insert();

create function public.message_mentions_before_insert() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- Locks the message against message_delete(), which clears its mentions:
  -- one that lands after the delete would stay on the emptied row.
  perform 1 from public.messages m
  where m.id = new.message_id and m.conversation_id = new.conversation_id and m.org_id = new.org_id
    and m.deleted_at is null
  for key share;
  if not found then
    raise exception 'no such message to mention someone in' using errcode = 'MS006';
  end if;
  if not public.conversation_reader(new.conversation_id, new.profile_id) then
    raise exception 'only someone in the conversation can be mentioned' using errcode = 'MS004';
  end if;
  return new;
end;
$$;

comment on function public.message_mentions_before_insert() is
  'Trigger on message_mentions: the message must exist in the row''s conversation and not be deleted (MS006), and the person must be able to read the conversation (MS004), by conversation_reader(), which matches the person''s org_id to the conversation''s. Tenant anchor: the new row''s own org_id.';

revoke execute on function public.message_mentions_before_insert() from public, anon, authenticated;

create trigger message_mentions_before_insert
  before insert on public.message_mentions
  for each row execute function public.message_mentions_before_insert();

-- A read point is never ahead of the clock, so nobody marks unsent messages read.
create function public.conversation_members_clamp_read_point() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.last_read_at > pg_catalog.clock_timestamp() then
    new.last_read_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$$;

comment on function public.conversation_members_clamp_read_point() is
  'Trigger on conversation_members: holds last_read_at to the present. Reads no table.';

revoke execute on function public.conversation_members_clamp_read_point() from public, anon, authenticated;

create trigger conversation_members_clamp_read_point
  before insert or update of last_read_at on public.conversation_members
  for each row execute function public.conversation_members_clamp_read_point();

-- Seen. Only in a direct message, and only the person and the time: the row
-- also holds their mute, which nobody else may learn. The own-row update policy
-- still admits a person who has lost access, so the trigger asks again.
create function public.conversation_members_broadcast_seen() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if exists (
    select 1 from public.conversations c
    where c.id = new.conversation_id and c.org_id = new.org_id and c.kind = 'direct'
  ) and public.conversation_reader(new.conversation_id, new.profile_id) then
    perform realtime.send(
      jsonb_build_object('profile_id', new.profile_id, 'last_read_at', new.last_read_at),
      'seen',
      'conversation:' || new.conversation_id::text,
      true);
  end if;
  return null;
end;
$$;

comment on function public.conversation_members_broadcast_seen() is
  'Trigger on conversation_members: when a person''s read point moves in a direct message they can still read, by conversation_reader(), broadcasts their id and the time as event seen on the private realtime topic conversation:<id>. Nothing is sent for a chat, group chat or team chat, nor for a person who is pending or whose church has Messages off. Tenant anchor: the row''s own org_id.';

revoke execute on function public.conversation_members_broadcast_seen() from public, anon, authenticated;

create trigger conversation_members_broadcast_seen
  after update of last_read_at on public.conversation_members
  for each row
  when (old.last_read_at is distinct from new.last_read_at)
  execute function public.conversation_members_broadcast_seen();

-- ── 6. Functions the screens call ─────────────────────────────────────────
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

create function public.conversation_start_chat(_name text, _member_ids uuid[]) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _clean text := nullif(pg_catalog.btrim(coalesce(_name, '')), '');
  _others uuid[];
  _id uuid;
begin
  select coalesce(array_agg(distinct t.id), '{}') into _others
  from unnest(coalesce(_member_ids, '{}')) as t (id)
  where t.id is distinct from _me;

  if cardinality(_others) < 1 or cardinality(_others) > 49 or char_length(_clean) > 80
     or exists (select 1 from unnest(_member_ids) as t (id) where t.id is null) then
    raise exception 'a chat needs 1 to 49 other people and a name of at most 80 characters'
      using errcode = 'MS005';
  end if;
  if not public.messageable_people(_me, _org, _others) then
    raise exception 'one of those people can''t be added' using errcode = 'MS004';
  end if;

  insert into public.conversations (org_id, kind, name, created_by)
  values (_org, 'chat', _clean, _me)
  returning id into _id;
  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _id, _org, p.id, _me from unnest(_others || _me) as p (id);
  return _id;
end;
$$;

comment on function public.conversation_start_chat(text, uuid[]) is
  'Starts a chat with the caller and the listed people. Tenant anchor: auth.uid()''s own profile; every listed person must pass messageable_people() against that org (MS004). MS005 for no people, more than 49, or a name over 80 characters.';

revoke execute on function public.conversation_start_chat(text, uuid[]) from public, anon;
grant execute on function public.conversation_start_chat(text, uuid[]) to authenticated;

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
  if _total + cardinality(_new) > 50 then
    raise exception 'a chat holds at most 50 people' using errcode = 'MS005';
  end if;

  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _conversation_id, _org, p.id, _me from unnest(_new) as p (id)
  on conflict (conversation_id, profile_id) do update
    set left_at = null, joined_at = now(), added_by = excluded.added_by;
end;
$$;

comment on function public.conversation_add_members(uuid, uuid[]) is
  'Adds people to a chat the caller is in, or brings back someone who left. Tenant anchor: auth.uid()''s own profile; the chat must be in that org and each person must pass messageable_people() (MS004). MS003 when the caller isn''t in the chat or it isn''t a chat, MS005 past 50 people.';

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
  'The caller leaves a chat: their row keeps its history and gets a left_at, which ends their access. Chats only; a group or team chat is left by leaving the group or team. Tenant anchor: auth.uid()''s own profile and row. MS006 when there is nothing to leave.';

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

create function public.conversation_seen_at(_conversation_id uuid) returns timestamptz
  language sql stable security definer
  set search_path = ''
as $$
  select cm.last_read_at
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id and c.org_id = cm.org_id
  where cm.conversation_id = _conversation_id
    and cm.profile_id <> auth.uid()
    and cm.left_at is null
    and c.kind = 'direct'
    and public.conversation_reader(_conversation_id, auth.uid());
$$;

comment on function public.conversation_seen_at(uuid) is
  'In a direct message, the other person''s read point, for the caller in it. Null for a chat, group chat or team chat, where nobody sees anyone else''s read point. Tenant anchor: conversation_reader() matches the caller''s org_id to the conversation''s.';

revoke execute on function public.conversation_seen_at(uuid) from public, anon;
grant execute on function public.conversation_seen_at(uuid) to authenticated;

-- Runs as the caller: every table it reads is filtered by the policies above.
create function public.conversation_list() returns table (
  conversation_id uuid,
  kind text,
  name text,
  group_id uuid,
  team_id uuid,
  other_profile_id uuid,
  last_message_at timestamptz,
  last_read_at timestamptz,
  muted boolean,
  unread_count integer
)
  language sql stable
  set search_path = ''
as $$
  select c.id, c.kind, c.name, c.group_id, c.team_id,
    case when c.kind = 'direct' then (
      select p from public.conversation_people(c.id) as p where p <> (select auth.uid()) limit 1
    ) end,
    c.last_message_at, cm.last_read_at, coalesce(cm.muted, false),
    -- Counted to 100 and no further: each row counted is a policy check.
    (select count(*)::integer from (
      select 1 from public.messages m
      where m.conversation_id = c.id
        and m.deleted_at is null
        and m.author_id is distinct from (select auth.uid())
        and (cm.last_read_at is null or m.created_at > cm.last_read_at)
      limit 100) unread)
  from public.conversations c
  left join public.conversation_members cm
    on cm.conversation_id = c.id and cm.profile_id = (select auth.uid())
  order by c.last_message_at desc nulls last, c.created_at desc;
$$;

comment on function public.conversation_list() is
  'The caller''s conversations, newest message first, each with their read point, mute and count of unread messages from other people, which stops at 100. Security invoker: row security on conversations, conversation_members and messages decides what it returns.';

revoke execute on function public.conversation_list() from public, anon;
grant execute on function public.conversation_list() to authenticated;

create function public.message_edit(_message_id uuid, _body text) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _conversation uuid;
  _clean text := pg_catalog.btrim(coalesce(_body, ''));
begin
  select m.conversation_id into _conversation
  from public.messages m
  where m.id = _message_id and m.org_id = _org and m.author_id = _me and m.deleted_at is null
  for update;
  if not found then
    raise exception 'no message of yours to edit' using errcode = 'MS006';
  end if;
  if not public.can_post_conversation(_conversation) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;
  if char_length(_clean) > 4000
     or (_clean = '' and not exists (
       select 1 from public.message_attachments a
       where a.message_id = _message_id and a.org_id = _org)) then
    raise exception 'a message needs text or a photo, and at most 4000 characters' using errcode = 'MS005';
  end if;

  update public.messages m
     set body = _clean, edited_at = now()
   where m.id = _message_id and m.org_id = _org;
end;
$$;

comment on function public.message_edit(uuid, text) is
  'The author changes the text of their own message, while they can still post in its conversation. Tenant anchor: auth.uid()''s own profile; the message must be in that org and theirs (MS006). MS003 when they can no longer post there, MS005 for empty or over-long text.';

revoke execute on function public.message_edit(uuid, text) from public, anon;
grant execute on function public.message_edit(uuid, text) to authenticated;

create function public.message_delete(_message_id uuid) returns text[]
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _message record;
  _as text;
  _keys text[];
begin
  select m.id, m.conversation_id, m.author_id, m.deleted_at, c.kind, c.group_id, c.team_id into _message
  from public.messages m
  join public.conversations c on c.id = m.conversation_id and c.org_id = m.org_id
  where m.id = _message_id and m.org_id = _org
  for update of m;
  if not found then
    raise exception 'no such message' using errcode = 'MS006';
  end if;

  _as := case
    when _message.author_id = _me then 'author'
    when _message.kind = 'group' and public.is_group_leader(_message.group_id) then 'leader'
    when _message.kind = 'team' and public.is_team_lead(_message.team_id) then 'leader'
    when public.is_admin() and exists (
      select 1 from public.reported_messages r
      where r.message_id = _message_id and r.org_id = _org) then 'church_admin'
  end;
  if _as is null then
    -- Someone who can't read the conversation is told what a missing id is
    -- told, so the answer never says a message exists.
    if not public.can_read_conversation(_message.conversation_id) then
      raise exception 'no such message' using errcode = 'MS006';
    end if;
    raise exception 'you can''t delete this message' using errcode = 'MS003';
  end if;
  if _message.deleted_at is not null then
    return '{}';
  end if;

  select coalesce(array_agg(a.storage_key), '{}') into _keys
  from public.message_attachments a
  where a.message_id = _message_id and a.org_id = _org;

  -- Once this commits, a retry finds a deleted message and returns nothing, so
  -- the keys are kept here until Storage confirms the files removed.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'message-photos', k from unnest(_keys) as k
  on conflict (bucket, object_key) do nothing;

  delete from public.message_attachments a where a.message_id = _message_id and a.org_id = _org;
  delete from public.message_mentions n where n.message_id = _message_id and n.org_id = _org;
  delete from public.message_reactions r where r.message_id = _message_id and r.org_id = _org;

  update public.messages m
     set body = '', deleted_at = now(), deleted_by = _me, deleted_as = _as
   where m.id = _message_id and m.org_id = _org;

  update public.reported_messages r
     set resolved_at = now(), resolved_by = _me, resolution = 'deleted'
   where r.message_id = _message_id and r.org_id = _org and r.resolved_at is null;

  return _keys;
end;
$$;

comment on function public.message_delete(uuid) is
  'Deletes a message: the row stays with an empty body, and its photos, mentions and reactions go. Allowed for the author, a leader of the group in a group chat, a team lead in a team chat, and a church admin when the message has been reported (MS003 for anyone else who can read the conversation). Open reports on it close as deleted. Returns the photos'' storage keys and records each in storage_cleanup_pending with the message''s org_id, so the nightly clean-up removes any file still stored. Tenant anchor: auth.uid()''s own profile; the message must be in that org, and anyone refused must be able to read its conversation, or it is no such message (MS006).';

revoke execute on function public.message_delete(uuid) from public, anon;
grant execute on function public.message_delete(uuid) to authenticated;

create function public.message_report(_message_id uuid, _note text) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _conversation uuid;
  _author uuid;
  _clean text := nullif(pg_catalog.btrim(coalesce(_note, '')), '');
  _id uuid;
begin
  -- Locked against message_delete(), which closes the open reports: one filed
  -- after the delete would stay open on the emptied row.
  select m.conversation_id, m.author_id into _conversation, _author
  from public.messages m
  where m.id = _message_id and m.org_id = _org and m.deleted_at is null
  for key share;
  if not found or not public.conversation_reader(_conversation, _me) then
    raise exception 'no such message' using errcode = 'MS006';
  end if;
  if _author is not distinct from _me or char_length(_clean) > 1000 then
    raise exception 'report someone else''s message, with a note of at most 1000 characters'
      using errcode = 'MS005';
  end if;

  insert into public.reported_messages (org_id, message_id, conversation_id, reporter_id, note)
  values (_org, _message_id, _conversation, _me, _clean)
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

comment on function public.message_report(uuid, text) is
  'Reports a message the caller can read and didn''t write; a second report of the same message by the same person returns the first. Tenant anchor: auth.uid()''s own profile; the message must be in that org and readable by them (MS006). MS005 for their own message or an over-long note.';

revoke execute on function public.message_report(uuid, text) from public, anon;
grant execute on function public.message_report(uuid, text) to authenticated;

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

create function public.reported_message_context(_report_id uuid) returns table (
  message_id uuid,
  author_id uuid,
  body text,
  created_at timestamptz,
  deleted_at timestamptz,
  reported boolean
)
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  _org uuid := public.messages_caller_org(false);
  _conversation uuid;
  _message uuid;
  _at timestamptz;
begin
  select r.conversation_id, r.message_id, m.created_at into _conversation, _message, _at
  from public.reported_messages r
  join public.messages m on m.id = r.message_id and m.org_id = r.org_id
  where r.id = _report_id and r.org_id = _org;
  if not found or not public.can_review_reports(_conversation) then
    raise exception 'no such report' using errcode = 'MS006';
  end if;

  return query
  select x.id, x.author_id, x.body, x.created_at, x.deleted_at, x.id = _message
  from (
    (select m.* from public.messages m
      where m.conversation_id = _conversation and m.org_id = _org
        and (m.created_at, m.id) <= (_at, _message)
      order by m.created_at desc, m.id desc limit 4)
    union all
    (select m.* from public.messages m
      where m.conversation_id = _conversation and m.org_id = _org
        and (m.created_at, m.id) > (_at, _message)
      order by m.created_at, m.id limit 3)
  ) x
  order by x.created_at, x.id;
end;
$$;

comment on function public.reported_message_context(uuid) is
  'A reported message with the three before and after it in its conversation, for whoever can_review_reports() admits, so a church admin can judge a report without being in the conversation. Tenant anchor: auth.uid()''s own profile; the report must be in that org (MS006).';

revoke execute on function public.reported_message_context(uuid) from public, anon;
grant execute on function public.reported_message_context(uuid) to authenticated;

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

-- ── 7. Realtime ───────────────────────────────────────────────────────────
-- The Realtime service asks these when a client joins a private channel: it
-- sets realtime.topic to the channel's topic and tries a read and a write of a
-- broadcast row and of a presence row as that client. No lint reads them.
-- Each also pins the row's own topic, so a person who can read one
-- conversation can never be shown, or write, a row of another topic.
--
-- Receive: broadcast (new messages and reactions, sent by the triggers above)
-- and presence (typing), on a conversation the person can read.
create policy "People in a conversation can receive on its topic" on realtime.messages
  for select to authenticated
  using (
    extension in ('broadcast', 'presence')
    and topic = (select realtime.topic())
    and (select public.can_read_conversation(public.conversation_topic_id((select realtime.topic()))))
  );

-- Send: presence only. There is no insert policy for broadcast, so no client
-- can send one on any topic: a message goes through the table or not at all.
create policy "People in a conversation can send presence on its topic" on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and topic = (select realtime.topic())
    and (select public.can_read_conversation(public.conversation_topic_id((select realtime.topic()))))
  );

-- ── 8. Photos ─────────────────────────────────────────────────────────────
-- A bucket of its own: every member of a church can read every key in the
-- avatars bucket, and permissive policies add up, so a message's photo there
-- would be readable by the whole church.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-photos', 'message-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Keys are <org_id>/messages/<conversation_id>/<file>. The restrictive
-- "org isolation" policy on storage.objects already pins the first segment for
-- every bucket; these add the rest. No lint reads them.
--
-- The file's uploader, and anyone in the conversation once a message carries
-- it: a photo of a deleted message stops being readable with its row.
create policy "People in a conversation can view its photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and (select public.can_read_conversation(public.conversation_id_or_null((storage.foldername(name))[3])))
    and (owner_id = (select auth.uid())::text
         or exists (select 1 from public.message_attachments a where a.storage_key = objects.name))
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

-- Not while a message carries it, or the people reading that message would
-- get a photo with no file. message_delete() drops the row first.
create policy "People can delete photos they uploaded to a conversation" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and owner_id = (select auth.uid())::text
    and not exists (select 1 from public.message_attachments a where a.storage_key = objects.name)
  );

-- Storage's remove() reports only the files it removed, so a key whose file
-- someone else removed first would otherwise wait forever.
create function public.storage_cleanup_pending_settle(_org_id uuid) returns integer
  language sql
  set search_path = ''
as $$
  with gone as (
    delete from public.storage_cleanup_pending p
    where p.org_id = _org_id
      and not exists (
        select 1 from storage.objects o
        where o.bucket_id = p.bucket and o.name = p.object_key)
    returning 1
  )
  select count(*)::integer from gone;
$$;

comment on function public.storage_cleanup_pending_settle(uuid) is
  'Deletes the church''s storage_cleanup_pending rows whose file is no longer stored, and returns how many. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it with an org id from listActiveOrgs().';

revoke execute on function public.storage_cleanup_pending_settle(uuid) from public, anon, authenticated;
grant execute on function public.storage_cleanup_pending_settle(uuid) to service_role;

-- ── 9. Deleting a person ──────────────────────────────────────────────────
-- Their messages stay, with no author: the foreign key clears author_id when
-- the profile goes. Their photos' files go, so the keys are returned for the
-- caller to remove, apart from photo_keys, which are in another bucket.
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

  -- Photos on their messages, and any they uploaded that no message carries.
  select coalesce(array_agg(distinct k.key), '{}') into _message_photo_keys
  from (
    select a.storage_key as key
    from public.message_attachments a
    join public.messages m on m.id = a.message_id and m.org_id = a.org_id
    where a.org_id = _org and m.author_id = _person_id
    union all
    select o.name
    from storage.objects o
    where o.bucket_id = 'message-photos'
      and o.owner_id = _person_id::text
      and o.name like _org || '/messages/%'
  ) k;

  -- A retry can't find these once the profile is gone, so they wait here until
  -- Storage confirms each file removed.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'message-photos', k from unnest(_message_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

  delete from public.message_attachments a
  where a.org_id = _org and a.storage_key = any (_message_photo_keys);

  -- The profile's cascade would take these too; done here so each is a
  -- statement of this function and scoped to the church.
  delete from public.message_mentions n where n.org_id = _org and n.profile_id = _person_id;
  delete from public.message_reactions r where r.org_id = _org and r.profile_id = _person_id;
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
  'Deletes one person and their login in a single transaction, and returns the storage keys and opened serving dates for the caller to act on after commit: photo_keys are in the avatars bucket and message_photo_keys in message-photos, each of which is also recorded in storage_cleanup_pending until its file is confirmed removed. Their messages stay with no author; their message photos, mentions, reactions, conversation rows and blocks go. _anonymous_request_ids are the person''s anonymous requests, which the caller finds by their author hash, plus those still carrying their author_id, which the backfill may hash meanwhile; only anonymous rows of the person''s church among them that are hashed or name the person are deleted. _hidden_comment_ids are the person''s hidden-name prayer comments, found the same way by their writer hash; only hidden-name comments of the person''s church among them are deleted. Tenant anchor: org_id from the target''s profile row; _org_id is only compared with it. service_role only. Raises AD001, AD002, CA001 or AD003.';
