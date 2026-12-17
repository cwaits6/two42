-- Which person each device in a conversation belongs to, so a phone can check
-- the person an MLS credential names against the one the server registered
-- the sending device for. A member's phone writes its own credential, and
-- nothing else stops it from naming someone else's profile.

create function public.conversation_devices(_conversation_id uuid)
returns table (device_id uuid, profile_id uuid)
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  _org uuid := public.messages_caller_org();
begin
  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_read_conversation(_conversation_id) then
    return;
  end if;

  -- The devices of everyone who reads it now, and every device that has
  -- stored a row in it, so someone who has left is still known as the
  -- sender of what they wrote before.
  return query
  select d.id, d.profile_id
  from public.devices d
  where d.org_id = _org
    and d.profile_id in (select r from public.conversation_readers(_conversation_id) as r)
  union
  select d.id, d.profile_id
  from public.devices d
  where d.org_id = _org
    and exists (
      select 1 from public.mls_messages m
      where m.sender_device_id = d.id
        and m.content_type <> 'welcome'
        and m.conversation_id = _conversation_id
        and m.org_id = _org);
end;
$$;

comment on function public.conversation_devices(uuid) is
  'Each device of a current reader of the conversation, and each device that has stored a row in it, with the person it is registered to: ids only, never a key. Nothing for someone who cannot read the conversation or for another church''s conversation. Tenant anchor: messages_caller_org(), auth.uid()''s own profile, which the conversation and every device row must share. MS003 for a caller with no profile or still pending, MS001 when Messages is off.';

revoke execute on function public.conversation_devices(uuid) from public, anon;
grant execute on function public.conversation_devices(uuid) to authenticated;
