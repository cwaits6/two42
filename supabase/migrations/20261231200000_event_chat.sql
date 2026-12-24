-- An event can have a chat for the people coming: its hosts, and each member
-- whose own answer is Going or Maybe. It is a fifth kind of conversation, on the
-- existing Messages tables, made the first time a host turns it on. Additive.
--
-- Access is computed on every check, as for a group's or a team's chat:
-- event_chat_entitled() says who belongs in it, conversation_reader() adds the
-- event's switches, and the tables, photos, live updates and pushes all ask that
-- one function. The close is computed too, from the event's own times.
--
-- event_chat_people is only the list last told to the phones, so that a change
-- can be put into words for them, and where in the chat each person's stay began.
-- It never decides access.

-- ── 1. The setting ──────────────────────────────────────────────────────────
alter table public.events
  add column chat_enabled boolean not null default false;

comment on column public.events.chat_enabled is
  'Whether a host turned on a chat for this event. The saved choice only: the chat also needs is_rsvp_enabled and show_attendee_list, and an event that does not repeat and is not one date of a series. Decide access only through conversation_reader().';

-- ── 2. The conversation ─────────────────────────────────────────────────────
alter table public.conversations
  add column event_id uuid,
  drop constraint conversations_kind_check,
  add constraint conversations_kind_check check (kind in ('direct', 'chat', 'group', 'team', 'event')),
  add constraint conversations_event_matches_kind check ((kind = 'event') = (event_id is not null)),
  add constraint conversations_event_fkey
    foreign key (event_id, org_id) references public.events (id, org_id) on delete cascade;

create unique index conversations_event_unique on public.conversations (event_id) where event_id is not null;

comment on table public.conversations is
  'A direct message, a chat, a group''s chat, a team''s chat or an event''s chat. Holds no name: a chat''s name travels encrypted inside the conversation. Group and team rows are made by a trigger with the group or team, an event''s the first time its chat is turned on; direct messages and chats only by conversation_start_direct() and conversation_start_chat(). epoch and last_seq move only in mls_message_send() and conversation_commit(), under a lock on the row. Who can read one is decided only by conversation_reader().';

comment on table public.conversation_members is
  'One person''s row in a conversation: their read point, as a sequence number, and mute. In a direct message or chat a row with no left_at is also what lets them in. In a group''s, a team''s or an event''s chat it grants nothing: access there is computed on every check. A person reads only their own row.';

create table public.event_chat_people (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  profile_id uuid not null,
  since_seq bigint not null default 0,
  primary key (conversation_id, profile_id),
  constraint event_chat_people_conversation_fkey
    foreign key (conversation_id, org_id) references public.conversations (id, org_id) on delete cascade,
  constraint event_chat_people_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.event_chat_people is
  'Who the phones were last told is in an event''s chat. Only event_chat_reconcile() writes it, to queue the difference; event_chats() tells each person their own since_seq. It never decides access: that is event_chat_entitled() and conversation_reader(). No client role reads or writes it.';

comment on column public.event_chat_people.since_seq is
  'The conversation''s last_seq when the person last came into the chat. Their phone keeps nothing up to it, so someone who left and is back sees only what was sent from then on.';

create index event_chat_people_profile_idx on public.event_chat_people (profile_id, org_id);
create index event_chat_people_org_id_idx on public.event_chat_people (org_id);

alter table public.event_chat_people enable row level security;
revoke all on public.event_chat_people from anon, authenticated;

create policy "org isolation" on public.event_chat_people
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── 3. Who belongs in an event's chat ───────────────────────────────────────
-- can_manage_event() answers for the caller alone. This names the person, and
-- event_chat_suite.sql holds the two to the same answer.
create function public.event_chat_host(_event_id uuid, _profile_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.group_members gm
      on gm.group_id = e.group_id and gm.org_id = e.org_id and gm.profile_id = _profile_id
    where e.id = _event_id
      and e.series_id is null
      and (
        gm.role = 'leader'
        or e.created_by = _profile_id
        or exists (
          select 1 from public.event_hosts h
          where h.event_id = e.id and h.org_id = e.org_id and h.profile_id = _profile_id)
        or exists (
          select 1 from public.group_member_permissions a
          where a.group_id = e.group_id and a.org_id = e.org_id and a.profile_id = _profile_id
            and a.permission = 'calendar')
        or exists (
          select 1
          from public.team_permissions tp
          join public.team_members tm on tm.team_id = tp.team_id and tm.org_id = tp.org_id
          where tp.group_id = e.group_id and tp.org_id = e.org_id and tp.permission = 'calendar'
            and tm.profile_id = _profile_id)
      )
  );
$$;

comment on function public.event_chat_host(uuid, uuid) is
  'Internal: whether this person hosts the event and is in its group: a leader, someone with Manage calendar of their own or through a team, whoever made the event, or a co-host. can_manage_event() for a named person, without its Pending check. Tenant anchor: the events row''s own org_id, on every row it reads.';

create function public.event_chat_entitled(_event_id uuid, _profile_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.events e
    join public.organizations o on o.id = e.org_id
    join public.profiles p on p.id = _profile_id and p.org_id = e.org_id and p.has_login
    join public.group_members gm
      on gm.group_id = e.group_id and gm.org_id = e.org_id and gm.profile_id = p.id
    where e.id = _event_id
      and (
        public.event_chat_host(e.id, p.id)
        or exists (
          select 1 from public.rsvps r
          where r.event_id = e.id and r.org_id = e.org_id and r.user_id = p.id
            and r.occurrence_date = (e.start_time at time zone o.timezone)::date
            and (r.status = 'maybe' or (r.status = 'yes' and r.waiting_order is null)))
      )
  );
$$;

comment on function public.event_chat_entitled(uuid, uuid) is
  'Internal: whether this person belongs in the event''s chat: in the event''s group, with an account, and a host or Going or Maybe by their own answer for the day the event is on now. Someone on the waiting list does not count. Says nothing of the event''s switches or of Pending: conversation_reader() adds those. Tenant anchor: the events row''s own org_id, on every row it reads.';

-- ── 4. The close ────────────────────────────────────────────────────────────
-- Hours, not days, so a clock change doesn't move it. The two hours are
-- meetingEndMs() in lib/meetings.ts.
create function public.event_chat_closes_at(_event_id uuid) returns timestamptz
  language sql stable security definer
  set search_path = ''
as $$
  select coalesce(e.end_time, e.start_time + interval '2 hours') + interval '168 hours'
  from public.events e
  join public.organizations o on o.id = e.org_id
  where e.id = _event_id;
$$;

comment on function public.event_chat_closes_at(uuid) is
  'Internal: when the event''s chat turns read-only: 168 hours after the event ends, or after two hours for an event with no end. Tenant anchor: its callers, which match the event to an org first; no client role may execute it.';

create function public.event_chat_closed(_event_id uuid, _at timestamptz default pg_catalog.clock_timestamp()) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select coalesce(_at >= public.event_chat_closes_at(_event_id), true);
$$;

comment on function public.event_chat_closed(uuid, timestamptz) is
  'Internal: whether the event''s chat is read-only at a moment; true when the event is gone. Tenant anchor: as event_chat_closes_at().';

create function public.conversation_closed(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = _conversation_id
      and c.org_id = public.app_current_org_id()
      and c.kind = 'event'
      and public.event_chat_closed(c.event_id)
  );
$$;

comment on function public.conversation_closed(uuid) is
  'True when the conversation is an event''s chat in the caller''s church that has closed. For the policy that deletes message photos. Tenant anchor: the caller''s own org, which the conversation must be in.';

revoke execute on function public.event_chat_host(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_chat_entitled(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_chat_closes_at(uuid) from public, anon, authenticated;
revoke execute on function public.event_chat_closed(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.conversation_closed(uuid) from public, anon;
grant execute on function public.conversation_closed(uuid) to authenticated;

-- ── 5. Who can read and post ────────────────────────────────────────────────
create or replace function public.conversation_reader(_conversation_id uuid, _profile_id uuid) returns boolean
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
        when 'event' then
          exists (
            select 1 from public.events e
            where e.id = c.event_id and e.org_id = c.org_id
              and e.chat_enabled and e.is_rsvp_enabled and e.show_attendee_list
              and e.series_id is null and e.recurrence_frequency is null)
          and public.event_chat_entitled(c.event_id, p.id)
        else
          exists (
            select 1 from public.conversation_members cm
            where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = p.id
              and cm.left_at is null)
      end
  );
$$;

comment on function public.conversation_reader(uuid, uuid) is
  'True when the person can read the conversation: Messages is on for the church, they are not pending, their profile is in the conversation''s org, and they are a current member of the group (chat switch on), a current member of the team (chat switch on), entitled to the chat of an event that does not repeat (its chat, RSVPs and "Let the group see who''s coming" all on), or hold a membership row with no left_at in a direct message or chat. Tenant anchor: the conversations row''s org_id. No client role may execute it, since it answers for any person: clients ask can_read_conversation().';

create or replace function public.conversation_readers(_conversation_id uuid) returns setof uuid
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
    select gm.profile_id
    from public.conversations c
    join public.events e on e.id = c.event_id and e.org_id = c.org_id
    join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id
    where c.id = _conversation_id and c.kind = 'event'
    union
    select cm.profile_id
    from public.conversations c
    join public.conversation_members cm on cm.conversation_id = c.id and cm.org_id = c.org_id
    where c.id = _conversation_id and c.kind in ('direct', 'chat') and cm.left_at is null
  ) r
  where public.conversation_reader(_conversation_id, r.profile_id);
$$;

create or replace function public.can_post_conversation(_conversation_id uuid) returns boolean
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
    )
    and not exists (
      select 1
      from public.conversations c
      where c.id = _conversation_id and c.kind = 'event' and public.event_chat_closed(c.event_id)
    );
$$;

comment on function public.can_post_conversation(uuid) is
  'True when the caller can read the conversation and, in a direct message, neither person has blocked the other, and, in an event''s chat, it has not closed. Sends, commits, key package claims and photo uploads all ask it. Tenant anchor: the conversations row''s org_id, which conversation_reader() has matched to the caller''s profile.';

-- The clock is read again here, so a send that passed its checks just before the
-- close is refused all the same.
create or replace function public.mls_messages_before_insert() returns trigger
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

  if exists (
    select 1 from public.conversations c
    where c.id = new.conversation_id and c.org_id = new.org_id
      and c.kind = 'event' and public.event_chat_closed(c.event_id)
  ) then
    raise exception 'this event''s chat is closed' using errcode = 'MS003';
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

comment on function public.mls_messages_before_insert() is
  'Trigger on mls_messages: refuses an insert while Messages is off for the row''s church (MS001) or once an event''s chat has closed (MS003), for every role, and stamps created_at. Tenant anchor: the new row''s own org_id.';

create or replace function public.device_changed() returns trigger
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
        when 'event' then public.event_chat_entitled(c.event_id, _profile)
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
      when 'event' then public.event_chat_entitled(c.event_id, _profile)
      else exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = _profile
          and cm.left_at is null)
    end;
  return null;
end;
$$;

create or replace function public.conversation_people(_conversation_id uuid) returns setof uuid
  language sql stable security definer
  set search_path = ''
as $$
  select cm.profile_id
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id and c.org_id = cm.org_id
  where cm.conversation_id = _conversation_id
    and cm.left_at is null
    and c.kind in ('direct', 'chat')
    and public.conversation_reader(_conversation_id, auth.uid())
  union all
  select r
  from public.conversations c
  cross join lateral public.conversation_readers(c.id) as r
  where c.id = _conversation_id
    and c.kind = 'event'
    and public.conversation_reader(_conversation_id, auth.uid());
$$;

comment on function public.conversation_people(uuid) is
  'The people in a direct message, a chat or an event''s chat, for someone in it; nothing for anyone else, and nothing for a group or team chat, whose people are the group''s or team''s. Returns ids only, never a read point, a mute or why someone is in it. Tenant anchor: conversation_reader() matches the caller''s org_id to the conversation''s.';

-- A closed chat keeps its photos: today's rule asks only who uploaded the file.
drop policy "People can delete photos they uploaded to a conversation" on storage.objects;

create policy "People can delete photos they uploaded to a conversation" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'message-photos'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'messages'
    and array_length(storage.foldername(name), 1) = 3
    and owner_id = (select auth.uid())::text
    and not (select public.conversation_closed(public.conversation_id_or_null((storage.foldername(name))[3])))
  );

-- ── 6. Telling the phones who came and went ─────────────────────────────────
-- Runs while the chat is hidden or closed too, so nothing is missed when it
-- comes back. The lock is the one a commit takes, so a change lands wholly
-- before or after it.
--
-- An add nobody has committed yet is taken back rather than followed by a
-- remove: that person holds no keys, and a remove left waiting would put them
-- out again after a later add.
create function public.event_chat_reconcile(_event_id uuid, _profile_id uuid default null) returns void
  language plpgsql volatile security definer
  set search_path = ''
as $$
declare
  _chat record;
  _person uuid;
  _uncommitted boolean;
begin
  select c.id, c.org_id, c.epoch, c.last_seq, e.group_id into _chat
  from public.conversations c
  join public.events e on e.id = c.event_id and e.org_id = c.org_id
  join public.organizations o on o.id = c.org_id
  where c.event_id = _event_id
  for no key update of c;
  if not found then
    return;
  end if;

  for _person in
    delete from public.event_chat_people x
    where x.conversation_id = _chat.id and x.org_id = _chat.org_id
      and (_profile_id is null or x.profile_id = _profile_id)
      and not public.event_chat_entitled(_event_id, x.profile_id)
    returning x.profile_id
  loop
    continue when _chat.epoch = 0;
    with taken_back as (
      delete from public.conversation_pending_changes p
      where p.conversation_id = _chat.id and p.org_id = _chat.org_id
        and p.profile_id = _person and p.change = 'add'
      returning p.device_id
    )
    select coalesce(bool_or(t.device_id is null), false) into _uncommitted from taken_back t;

    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
    select _chat.org_id, _chat.id, 'remove', _person
    where not _uncommitted
      and not exists (
        select 1 from public.conversation_pending_changes p
        where p.conversation_id = _chat.id and p.org_id = _chat.org_id
          and p.profile_id = _person and p.change = 'remove' and p.device_id is null);
  end loop;

  for _person in
    insert into public.event_chat_people (org_id, conversation_id, profile_id, since_seq)
    select _chat.org_id, _chat.id, gm.profile_id, _chat.last_seq
    from public.group_members gm
    where gm.group_id = _chat.group_id and gm.org_id = _chat.org_id
      and (_profile_id is null or gm.profile_id = _profile_id)
      and public.event_chat_entitled(_event_id, gm.profile_id)
    on conflict (conversation_id, profile_id) do nothing
    returning profile_id
  loop
    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
    select _chat.org_id, _chat.id, 'add', _person
    where _chat.epoch > 0;
  end loop;
end;
$$;

comment on function public.event_chat_reconcile(uuid, uuid) is
  'Internal: compares who belongs in an event''s chat now with who the phones were last told, for one person or everyone, and queues each add and remove in conversation_pending_changes once the chat has its first commit. Does nothing for an event without a chat. Tenant anchor: the conversations row''s own org_id, which every row it reads or writes carries. Called only by triggers.';

create function public.event_chat_reconcile_group(_org_id uuid, _group_id uuid, _profile_id uuid) returns void
  language plpgsql volatile security definer
  set search_path = ''
as $$
declare
  _event uuid;
begin
  for _event in
    select c.event_id
    from public.events e
    join public.conversations c on c.event_id = e.id and c.org_id = e.org_id
    where e.group_id = _group_id and e.org_id = _org_id
    order by c.id
  loop
    perform public.event_chat_reconcile(_event, _profile_id);
  end loop;
end;
$$;

comment on function public.event_chat_reconcile_group(uuid, uuid, uuid) is
  'Internal: event_chat_reconcile() for each event of a group that has a chat, always in one order. Tenant anchor: _org_id, the changed row''s own, passed by the triggers that call it.';

create function public.event_chat_people_changed() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _row jsonb;
  _group uuid;
begin
  for _row in
    select v from (values
      (case when tg_op <> 'INSERT' then to_jsonb(old) end),
      (case when tg_op <> 'DELETE' then to_jsonb(new) end)
    ) as t (v)
    where v is not null
    group by v
  loop
    case tg_table_name
      when 'rsvps' then
        perform public.event_chat_reconcile((_row ->> 'event_id')::uuid, (_row ->> 'user_id')::uuid);
      when 'event_hosts' then
        perform public.event_chat_reconcile((_row ->> 'event_id')::uuid, (_row ->> 'profile_id')::uuid);
      when 'team_members' then
        select tp.group_id into _group
        from public.team_permissions tp
        where tp.team_id = (_row ->> 'team_id')::uuid and tp.org_id = (_row ->> 'org_id')::uuid
          and tp.permission = 'calendar';
        if found then
          perform public.event_chat_reconcile_group((_row ->> 'org_id')::uuid, _group, (_row ->> 'profile_id')::uuid);
        end if;
      when 'profiles' then
        for _group in
          select gm.group_id from public.group_members gm
          where gm.profile_id = (_row ->> 'id')::uuid and gm.org_id = (_row ->> 'org_id')::uuid
          order by gm.group_id
        loop
          perform public.event_chat_reconcile_group((_row ->> 'org_id')::uuid, _group, (_row ->> 'id')::uuid);
        end loop;
      else
        -- group_members, group_member_permissions and team_permissions, whose
        -- row names no person and so may change everyone.
        perform public.event_chat_reconcile_group(
          (_row ->> 'org_id')::uuid, (_row ->> 'group_id')::uuid, (_row ->> 'profile_id')::uuid);
    end case;
  end loop;
  return null;
end;
$$;

comment on function public.event_chat_people_changed() is
  'Trigger on rsvps, event_hosts, group_members, group_member_permissions, team_members, team_permissions and profiles: tells the event chats a change could touch who came and went, through event_chat_reconcile(). Tenant anchor: the changed row''s own org_id.';

-- The name sorts after rsvps_place, which gives a new Going its spot: before it,
-- everyone new would look as if they were waiting.
create trigger rsvps_tell_event_chat
  after insert or delete or update of status, waiting_order, event_id, occurrence_date, user_id on public.rsvps
  for each row execute function public.event_chat_people_changed();

create trigger event_hosts_tell_event_chat
  after insert or delete on public.event_hosts
  for each row execute function public.event_chat_people_changed();

create trigger group_members_tell_event_chat
  after insert or delete or update of role, group_id, profile_id on public.group_members
  for each row execute function public.event_chat_people_changed();

create trigger group_member_permissions_tell_event_chat
  after insert or delete on public.group_member_permissions
  for each row execute function public.event_chat_people_changed();

create trigger team_members_tell_event_chat
  after insert or delete or update of team_id, profile_id on public.team_members
  for each row execute function public.event_chat_people_changed();

create trigger team_permissions_tell_event_chat
  after insert or delete on public.team_permissions
  for each row execute function public.event_chat_people_changed();

create trigger profiles_tell_event_chat
  after update of has_login on public.profiles
  for each row when (old.has_login is distinct from new.has_login)
  execute function public.event_chat_people_changed();

create function public.event_chat_event_changed() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if new.chat_enabled and new.series_id is null and new.recurrence_frequency is null then
    insert into public.conversations (org_id, kind, event_id)
    values (new.org_id, 'event', new.id)
    on conflict (event_id) where event_id is not null do nothing;
  end if;
  perform public.event_chat_reconcile(new.id);
  return null;
end;
$$;

comment on function public.event_chat_event_changed() is
  'Trigger on events: makes the event''s chat the first time it is turned on for an event that does not repeat, and tells the phones who a new start time, maker or group adds or drops. Turning the chat off deletes nothing. Tenant anchor: the events row''s own org_id.';

create trigger events_chat_on_insert
  after insert on public.events
  for each row when (new.chat_enabled)
  execute function public.event_chat_event_changed();

create trigger events_chat_on_update
  after update on public.events
  for each row when (
    (old.chat_enabled, old.start_time, old.created_by, old.group_id, old.series_id, old.recurrence_frequency)
    is distinct from
    (new.chat_enabled, new.start_time, new.created_by, new.group_id, new.series_id, new.recurrence_frequency))
  execute function public.event_chat_event_changed();

-- An answer counts for the event's day at the church, so a new time zone can
-- change who belongs, and with it where each person's stay begins.
create function public.event_chat_zone_changed() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _event uuid;
begin
  for _event in
    select c.event_id from public.conversations c
    where c.org_id = new.id and c.kind = 'event'
    order by c.id
  loop
    perform public.event_chat_reconcile(_event);
  end loop;
  return null;
end;
$$;

comment on function public.event_chat_zone_changed() is
  'Trigger on organizations: reconciles each of the church''s event chats when its time zone changes. Tenant anchor: the changed organizations row''s own id.';

create trigger organizations_zone_tell_event_chat
  after update of timezone on public.organizations
  for each row when (old.timezone is distinct from new.timezone)
  execute function public.event_chat_zone_changed();

revoke execute on function public.event_chat_zone_changed() from public, anon, authenticated;
revoke execute on function public.event_chat_reconcile(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_chat_reconcile_group(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_chat_people_changed() from public, anon, authenticated;
revoke execute on function public.event_chat_event_changed() from public, anon, authenticated;

-- ── 7. Functions the phone calls ────────────────────────────────────────────
-- Beside conversation_list(), which installed apps call, so its shape stays.
create function public.event_chats() returns table (
  conversation_id uuid,
  event_id uuid,
  group_id uuid,
  event_title text,
  group_name text,
  closes_at timestamptz,
  since_seq bigint
)
  language sql stable security definer
  set search_path = ''
as $$
  select c.id, e.id, e.group_id, e.title, g.name, public.event_chat_closes_at(e.id), x.since_seq
  from public.conversations c
  join public.events e on e.id = c.event_id and e.org_id = c.org_id
  join public.groups g on g.id = e.group_id and g.org_id = e.org_id
  left join public.event_chat_people x
    on x.conversation_id = c.id and x.org_id = c.org_id and x.profile_id = auth.uid()
  where c.org_id = public.app_current_org_id()
    and c.kind = 'event'
    and public.conversation_reader(c.id, auth.uid());
$$;

comment on function public.event_chats() is
  'The event chats the caller is in, each with what it is called, when it closes and the last row stored before they came into it. Never who answered what. Tenant anchor: the caller''s own org, which each conversation must be in; conversation_reader() decides which.';

create function public.event_chat_hosts(_conversation_id uuid, _profile_ids uuid[]) returns setof uuid
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  _event uuid;
begin
  select c.event_id into _event
  from public.conversations c
  where c.id = _conversation_id and c.org_id = public.app_current_org_id() and c.kind = 'event'
    and public.conversation_reader(c.id, auth.uid());
  if not found then
    raise exception 'no such chat' using errcode = 'MS006';
  end if;

  return query
  select p.id
  from public.profiles p
  where p.id = any (_profile_ids)
    and p.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    and public.event_chat_host(_event, p.id);
end;
$$;

comment on function public.event_chat_hosts(uuid, uuid[]) is
  'Which of these people host the event now, for someone in its chat: whose removals of other people''s messages the phones apply. MS006 for anyone else, and while the chat is off. Tenant anchor: the caller''s own org, which the conversation and each person must be in.';

create function public.event_chat_mine(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = _conversation_id
      and c.org_id = public.app_current_org_id()
      and c.kind = 'event'
      and public.event_chat_entitled(c.event_id, auth.uid())
  );
$$;

comment on function public.event_chat_mine(uuid) is
  'Whether the caller still belongs in the event''s chat, whatever its switches say and while they are Pending. A phone deletes its copy only on false: they left, or the event was deleted. True for a chat that is only switched off. Tenant anchor: the caller''s own org, which the conversation must be in.';

revoke execute on function public.event_chats() from public, anon;
revoke execute on function public.event_chat_hosts(uuid, uuid[]) from public, anon;
revoke execute on function public.event_chat_mine(uuid) from public, anon;
grant execute on function public.event_chats() to authenticated;
grant execute on function public.event_chat_hosts(uuid, uuid[]) to authenticated;
grant execute on function public.event_chat_mine(uuid) to authenticated;

-- ── 8. Reports that outlive the chat ────────────────────────────────────────
-- Whoever can delete the event could otherwise erase a report about their own
-- message. The cascade follows tied_message_id, which is empty on such a report;
-- every other report still goes with its message.
alter table public.reported_messages
  add column outlives_message boolean not null default false,
  add column tied_message_id uuid generated always as (case when outlives_message then null else message_id end) stored,
  drop constraint reported_messages_message_fkey,
  add constraint reported_messages_message_fkey
    foreign key (tied_message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade;

alter table public.reported_message_context
  add column outlives_message boolean not null default false,
  add column tied_message_id uuid generated always as (case when outlives_message then null else message_id end) stored,
  drop constraint reported_message_context_message_fkey,
  add constraint reported_message_context_message_fkey
    foreign key (tied_message_id, conversation_id, org_id)
    references public.mls_messages (id, conversation_id, org_id) on delete cascade;

create index reported_messages_tied_message_idx
  on public.reported_messages (tied_message_id, conversation_id, org_id) where tied_message_id is not null;
drop index public.reported_message_context_message_idx;
create index reported_message_context_message_idx
  on public.reported_message_context (tied_message_id, conversation_id, org_id) where tied_message_id is not null;

comment on column public.reported_messages.outlives_message is
  'The report stays when its message is deleted: a report from an event''s chat. Set by message_report().';
comment on column public.reported_messages.tied_message_id is
  'message_id while the report goes with its message, else null. Holds the foreign key only: read message_id.';
comment on column public.reported_message_context.outlives_message is
  'As reported_messages.outlives_message, for an earlier message sent with the report.';
comment on column public.reported_message_context.tied_message_id is
  'As reported_messages.tied_message_id.';
comment on table public.reported_message_context is
  'An earlier message sent with a report, at most five per report: the copy of its text the reporter''s phone opened, and whether it had a photo. Written only by message_report(); deleted with the report, with the conversation unless it is an event''s, and by delete_person() with the reporter''s account. Read by the report''s reporter and by whoever can review it.';

create or replace function public.can_review_reports(_conversation_id uuid) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = _conversation_id
      and c.org_id = public.app_current_org_id()
      and (public.is_admin() or (c.kind = 'group' and public.is_group_leader(c.group_id)))
  )
  or (
    public.is_admin()
    and not exists (select 1 from public.conversations c where c.id = _conversation_id)
    and exists (
      select 1 from public.reported_messages r
      where r.conversation_id = _conversation_id and r.org_id = public.app_current_org_id())
  );
$$;

comment on function public.can_review_reports(uuid) is
  'True when the caller may see reports on messages in the conversation: a church admin, or a leader of the group when it is a group chat. Once the conversation is gone, a church admin still may while a report in their own church names it. Tenant anchor: the caller''s own org, which the conversation, or the report, must be in.';

create or replace function public.message_report(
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
  _outlives boolean;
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

  -- With no foreign key on an outliving report, the lock on the message above is
  -- what makes a deletion of the event wait for this one.
  select c.kind = 'event' into _outlives
  from public.conversations c
  where c.id = _conversation and c.org_id = _org;

  insert into public.reported_messages
    (org_id, message_id, conversation_id, reporter_id, sender_profile_id, reported_text, note, photo_count, outlives_message)
  values (_org, _message_id, _conversation, _me, _sender, _clean_text, _clean_note, _photos, _outlives)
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
    (org_id, report_id, position, message_id, conversation_id, sender_profile_id, body, has_photo, outlives_message)
  select _org, _id, pg_catalog.row_number() over (order by e.seq), e.id, _conversation,
         e.sender_profile_id, e.body, e.has_photo, _outlives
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

create or replace function public.report_remove_message(_report_id uuid) returns void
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

  -- A report on an event's chat outlives its message.
  perform 1 from public.mls_messages m where m.id = _message and m.org_id = _org for key share;
  if not found then
    raise exception 'that message is already deleted' using errcode = 'MS006';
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
  'Removes the message a report is about, for a church admin only: records it in message_removals, which is what tells each phone to hide the message, and closes every open report on that message as removed, with the removal''s church admin and time. Calling it again changes nothing but closing a report made since; calling it on a dismissed report, or once the message is deleted with its event, raises MS006. Tenant anchor: auth.uid()''s own profile; the report must be in that org and reviewable by them (MS006). MS003 for a reviewer who is not a church admin, such as a group''s leader.';

-- Read by the Reports page as a column.
create function public.message_deleted(_r public.reported_messages) returns boolean
  language sql stable security definer
  set search_path = ''
as $$
  select exists (
    select 1 from public.reported_messages r
    where r.id = _r.id
      and r.org_id = public.app_current_org_id()
      and r.outlives_message
      and not exists (select 1 from public.mls_messages m where m.id = r.message_id and m.org_id = r.org_id)
  );
$$;

comment on function public.message_deleted(public.reported_messages) is
  'True when the reported message is gone with its event, so there is nothing left to remove. SECURITY DEFINER because a reviewer may not read mls_messages. Tenant anchor: the caller''s own org, which the report must be in.';

revoke execute on function public.message_deleted(public.reported_messages) from public, anon;
grant execute on function public.message_deleted(public.reported_messages) to authenticated;
