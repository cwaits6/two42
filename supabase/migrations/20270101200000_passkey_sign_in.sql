-- Signing in with a passkey. Supabase Auth keeps the passkeys and signs people
-- in; this adds what it doesn't: every passkey that opens a Messages backup,
-- where there was one, the offer each person sees once, and the email sent
-- when a passkey is added.

-- ── 1. Every passkey that opens the backup ───────────────────────────────────
create table public.messages_backup_passkeys (
  profile_id uuid not null,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  key_id uuid not null,
  passkey_id text not null
    check (passkey_id ~ '^[A-Za-z0-9_-]+$' and char_length(passkey_id) <= 1400),
  sealed_key bytea not null
    check (octet_length(sealed_key) between 1 and 1024),
  created_at timestamptz not null default now(),
  primary key (profile_id, passkey_id),
  constraint messages_backup_passkeys_backup_fkey
    foreign key (profile_id, org_id) references public.messages_backups (profile_id, org_id) on delete cascade
);

comment on table public.messages_backup_passkeys is
  'Each passkey that opens a person''s Messages backup, with a copy of their Messages key sealed for it on their phone. A row stays when its passkey is deleted from the account: the passkey still opens the backup while a password app keeps it. Goes with the backup, and when a new key replaces the one the row holds.';

comment on column public.messages_backup_passkeys.key_id is
  'The key_id of the backup the sealed key opens. Always the stored backup''s own.';

comment on column public.messages_backup_passkeys.passkey_id is
  'The passkey''s credential id (base64url). Public, not a secret.';

comment on column public.messages_backup_passkeys.sealed_key is
  'The person''s Messages key, sealed on their phone with AES-256-GCM under a key derived (Argon2id) from a secret this passkey gives (the WebAuthn PRF extension), which never leaves the phone. Opaque to the server.';

create index messages_backup_passkeys_org_id_idx on public.messages_backup_passkeys (org_id);
create index messages_backup_passkeys_backup_idx on public.messages_backup_passkeys (profile_id, org_id);

alter table public.messages_backup_passkeys enable row level security;
revoke all on public.messages_backup_passkeys from anon, authenticated;
grant select on public.messages_backup_passkeys to authenticated;
grant insert (profile_id, key_id, passkey_id, sealed_key), update (key_id, sealed_key)
  on public.messages_backup_passkeys to authenticated;
grant delete on public.messages_backup_passkeys to authenticated;

create policy "org isolation" on public.messages_backup_passkeys
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People can view their own backup passkeys" on public.messages_backup_passkeys
  for select to authenticated
  using (profile_id = (select auth.uid()));

create policy "People can add their own backup passkeys" on public.messages_backup_passkeys
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

create policy "People can change their own backup passkeys" on public.messages_backup_passkeys
  for update to authenticated
  using      (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

create policy "People can delete their own backup passkeys" on public.messages_backup_passkeys
  for delete to authenticated
  using (profile_id = (select auth.uid()));

create function public.messages_backup_passkeys_guard() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- Locked, so a new key made at the same moment waits, and so does another passkey, which the count below then sees.
  perform 1 from public.messages_backups b
  where b.profile_id = new.profile_id and b.org_id = new.org_id and b.key_id = new.key_id
  for no key update;
  if not found then
    raise exception 'The backup is sealed with another key.' using errcode = 'MS010';
  end if;
  if tg_op = 'INSERT' and (
       select count(*) from public.messages_backup_passkeys p
       where p.profile_id = new.profile_id and p.org_id = new.org_id and p.passkey_id <> new.passkey_id) >= 50 then
    raise exception 'Too many passkeys open this backup.' using errcode = 'MS011';
  end if;
  return new;
end;
$$;

comment on function public.messages_backup_passkeys_guard() is
  'Trigger on messages_backup_passkeys: refuses a row whose key_id is not the stored backup''s (MS010), and more than 50 rows for one person (MS011). Tenant anchor: the new row''s own org_id, which its policies hold to the caller''s.';

revoke execute on function public.messages_backup_passkeys_guard() from public, anon, authenticated;

create trigger messages_backup_passkeys_guard
  before insert or update on public.messages_backup_passkeys
  for each row execute function public.messages_backup_passkeys_guard();

insert into public.messages_backup_passkeys (profile_id, org_id, key_id, passkey_id, sealed_key)
select b.profile_id, b.org_id, b.key_id, b.passkey_id, b.passkey_sealed_key
from public.messages_backups b
where b.passkey_id is not null;

-- ── 2. Apps that know one passkey ────────────────────────────────────────────
-- App version 0.43.0 and earlier read and write the pair on messages_backups.
create function public.messages_backups_sync_passkeys() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  delete from public.messages_backup_passkeys p
  where p.profile_id = new.profile_id and p.org_id = new.org_id and p.key_id <> new.key_id;

  if new.passkey_id is not null then
    begin
      insert into public.messages_backup_passkeys (profile_id, org_id, key_id, passkey_id, sealed_key)
      values (new.profile_id, new.org_id, new.key_id, new.passkey_id, new.passkey_sealed_key)
      on conflict (profile_id, passkey_id) do update
        set key_id = excluded.key_id, sealed_key = excluded.sealed_key;
    exception when sqlstate 'MS011' then
      -- The backup itself is worth more than one more way to open it.
      null;
    end;
  end if;
  return null;
end;
$$;

comment on function public.messages_backups_sync_passkeys() is
  'Trigger on messages_backups: drops the person''s messages_backup_passkeys rows for a key that no longer opens the backup, and copies the pair an app that knows only passkey_id and passkey_sealed_key wrote. Tenant anchor: the written row''s own profile_id and org_id.';

revoke execute on function public.messages_backups_sync_passkeys() from public, anon, authenticated;

create trigger messages_backups_sync_passkeys
  after insert or update on public.messages_backups
  for each row execute function public.messages_backups_sync_passkeys();

comment on column public.messages_backups.passkey_id is
  'Deprecated: use messages_backup_passkeys. One of the passkeys that open the backup, for app versions that know only one. Remove once no supported app version reads it.';

comment on column public.messages_backups.passkey_sealed_key is
  'Deprecated: use messages_backup_passkeys. The Messages key sealed for passkey_id, for app versions that know only one passkey. Remove once no supported app version reads it.';

-- ── 3. Storing a backup and its passkeys together ────────────────────────────
create function public.messages_backup_replace(
  _key_id uuid,
  _ciphertext bytea,
  _passkeys jsonb,
  _over uuid[],
  _asked text[] default null
) returns text
  language plpgsql security invoker
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _first_id text := _passkeys -> 0 ->> 'id';
  _first_sealed bytea := (_passkeys -> 0 ->> 'sealed')::bytea;
begin
  -- Locked first, so a passkey being added is either in the check below or waits for the new key.
  perform 1 from public.messages_backups b
  where b.profile_id = _me and b.org_id = (select public.app_request_org_id())
  for no key update;
  if exists (
    select 1 from public.messages_backup_passkeys p
    where p.profile_id = _me and p.org_id = (select public.app_request_org_id())
      and p.key_id <> _key_id and p.key_id = any (_over) and p.passkey_id <> all (_asked)
  ) then
    return 'changed';
  end if;

  -- A try repeated after a lost answer finds its own key_id, and leaves a passkey added since.
  update public.messages_backups b
  set key_id = _key_id,
      ciphertext = _ciphertext,
      passkey_id = case when b.key_id = _key_id then coalesce(_first_id, b.passkey_id) else _first_id end,
      passkey_sealed_key = case when b.key_id = _key_id then coalesce(_first_sealed, b.passkey_sealed_key) else _first_sealed end
  where b.profile_id = _me
    and b.org_id = (select public.app_request_org_id())
    and (b.key_id = _key_id or b.key_id = any (_over));

  if not found then
    begin
      insert into public.messages_backups (profile_id, key_id, ciphertext, passkey_id, passkey_sealed_key)
      values (_me, _key_id, _ciphertext, _first_id, _first_sealed);
    exception when unique_violation then
      return 'changed';
    end;
  end if;

  insert into public.messages_backup_passkeys (profile_id, key_id, passkey_id, sealed_key)
  select _me, _key_id, k ->> 'id', (k ->> 'sealed')::bytea
  from pg_catalog.jsonb_array_elements(_passkeys) k
  on conflict (profile_id, passkey_id) do update
    set key_id = excluded.key_id, sealed_key = excluded.sealed_key;

  return 'saved';
end;
$$;

comment on function public.messages_backup_replace(uuid, bytea, jsonb, uuid[], text[]) is
  'Stores the caller''s own backup, sealed with a new key, and that key sealed for each passkey in _passkeys ([{id, sealed}], sealed as \x hex), in one transaction. Takes the place only of a backup whose key_id is in _over or is _key_id already, or of none, and only while every passkey that opens it is in _asked, when given: anything else is ''changed'' with nothing written, otherwise ''saved''. The first passkey also goes in the deprecated columns, for older apps. Security invoker: the caller''s own policies and grants decide every row.';

revoke execute on function public.messages_backup_replace(uuid, bytea, jsonb, uuid[], text[]) from public, anon;
grant execute on function public.messages_backup_replace(uuid, bytea, jsonb, uuid[], text[]) to authenticated;

create function public.messages_backup_passkey_add(_key_id uuid, _passkey_id text, _sealed_key bytea)
returns boolean
  language plpgsql security invoker
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  begin
    insert into public.messages_backup_passkeys (profile_id, key_id, passkey_id, sealed_key)
    values (_me, _key_id, _passkey_id, _sealed_key)
    on conflict (profile_id, passkey_id) do update
      set key_id = excluded.key_id, sealed_key = excluded.sealed_key;
  exception when sqlstate 'MS010' or sqlstate 'MS011' then
    return false;
  end;

  -- An older app restores with a passkey only when these hold one.
  update public.messages_backups b
  set passkey_id = _passkey_id, passkey_sealed_key = _sealed_key
  where b.profile_id = _me
    and b.org_id = (select public.app_request_org_id())
    and b.key_id = _key_id
    and (b.passkey_id is null or b.passkey_id = _passkey_id);
  return true;
end;
$$;

comment on function public.messages_backup_passkey_add(uuid, text, bytea) is
  'Lets one more passkey open the caller''s own backup, while the backup is still sealed with _key_id; no other passkey''s copy is touched. False, with nothing written, when another key opens the backup, there is none, or 50 passkeys already do. Security invoker: the caller''s own policies and grants decide every row.';

revoke execute on function public.messages_backup_passkey_add(uuid, text, bytea) from public, anon;
grant execute on function public.messages_backup_passkey_add(uuid, text, bytea) to authenticated;

-- ── 4. The offer and the email ───────────────────────────────────────────────
-- Both are about a sign-in account, not a church: an operator with no church
-- has one too. So no org_id, and no client role reaches either table.
create table private.passkey_offers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  offered_at timestamptz not null default now()
);

comment on table private.passkey_offers is
  'When a person was shown the one offer to add a passkey after signing in with a password. A row means it is never shown again, on any phone or browser. Written only by passkey_offer_claim().';

create table private.passkey_notices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  send_after timestamptz not null default now(),
  attempts integer not null default 0
);

comment on table private.passkey_notices is
  'Emails still to send that say a passkey was added to an account, one row per passkey, deleted once sent. Holds no address and nothing of the passkey. Added by the trigger on auth.webauthn_credentials; read only through passkey_notices_claim().';

create index passkey_notices_user_id_idx on private.passkey_notices (user_id);
create index passkey_notices_send_after_idx on private.passkey_notices (send_after);

revoke all on private.passkey_offers, private.passkey_notices from public;

create function public.passkey_added_notice() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  insert into private.passkey_notices (user_id) values (new.user_id);
  return null;
exception when others then
  raise warning 'passkey notice not queued: %', sqlstate;
  return null;
end;
$$;

comment on function public.passkey_added_notice() is
  'Trigger on auth.webauthn_credentials: queues the email that tells the account''s owner a passkey was added, whichever app or page added it. A failure is a warning, never a refused passkey. Reads no org-owned table, so there is no org_id to check.';

revoke execute on function public.passkey_added_notice() from public, anon, authenticated;

create trigger on_passkey_added
  after insert on auth.webauthn_credentials
  for each row execute function public.passkey_added_notice();

-- ── 5. What the apps and the website read ────────────────────────────────────
create function private.passkey_text_id(_credential_id bytea) returns text
  language sql immutable
  set search_path = ''
as $$
  select pg_catalog.translate(pg_catalog.encode(_credential_id, 'base64'), E'+/=\n', '-_');
$$;

comment on function private.passkey_text_id(bytea) is
  'A credential id as base64url without padding, as messages_backup_passkeys.passkey_id holds it.';

revoke execute on function private.passkey_text_id(bytea) from public;

-- Whether a passkey that is gone from the account opens the caller's backup
-- while none on the account does.
create function private.deleted_passkey_opens_backup(_me uuid, _org uuid) returns boolean
  language sql stable
  set search_path = ''
as $$
  select coalesce(bool_or(w.id is null) and not bool_or(w.id is not null), false)
  from public.messages_backups b
  join public.messages_backup_passkeys p
    on p.profile_id = b.profile_id and p.org_id = b.org_id and p.key_id = b.key_id
  left join auth.webauthn_credentials w
    on w.user_id = b.profile_id and private.passkey_text_id(w.credential_id) = p.passkey_id
  where b.profile_id = _me and b.org_id = _org;
$$;

comment on function private.deleted_passkey_opens_backup(uuid, uuid) is
  'True when a passkey no longer on the account opens the person''s stored Messages backup and no passkey on the account does. False with no backup or no church.';

revoke execute on function private.deleted_passkey_opens_backup(uuid, uuid) from public;

create function public.own_passkey_state() returns jsonb
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_request_org_id();
begin
  if _me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object(
    'passkeys', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', w.id,
          'name', nullif(w.friendly_name, ''),
          'created_at', w.created_at,
          'last_used_at', w.last_used_at,
          'opens_backup', exists (
            select 1
            from public.messages_backups b
            join public.messages_backup_passkeys p
              on p.profile_id = b.profile_id and p.org_id = b.org_id and p.key_id = b.key_id
            where b.profile_id = _me and b.org_id = _org
              and p.passkey_id = private.passkey_text_id(w.credential_id)))
        order by w.created_at, w.id)
      from auth.webauthn_credentials w
      where w.user_id = _me), '[]'::jsonb),
    'deleted_opens_backup', private.deleted_passkey_opens_backup(_me, _org),
    'offer_due',
      not exists (select 1 from auth.webauthn_credentials w where w.user_id = _me)
      and not exists (select 1 from private.passkey_offers o where o.user_id = _me)
  );
end;
$$;

comment on function public.own_passkey_state() is
  'The caller''s own passkeys, each with whether it opens their Messages backup; deleted_opens_backup, when a passkey gone from the account opens the backup and none on it does; and offer_due, when they have no passkey and were never offered one. Tenant anchor: auth.uid(), and app_request_org_id() for the backup''s org_id.';

revoke execute on function public.own_passkey_state() from public, anon;
grant execute on function public.own_passkey_state() to authenticated;

create function public.passkey_offer_claim(_backup_on_here boolean) returns boolean
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_request_org_id();
begin
  if _me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if exists (select 1 from auth.webauthn_credentials w where w.user_id = _me) then
    return false;
  end if;
  if not coalesce(_backup_on_here, false) and private.deleted_passkey_opens_backup(_me, _org) then
    return false;
  end if;
  insert into private.passkey_offers (user_id) values (_me) on conflict (user_id) do nothing;
  return found;
end;
$$;

comment on function public.passkey_offer_claim(boolean) is
  'True once for each person, when the offer to add a passkey may be shown now: the call uses it up. False, with nothing written, when they have a passkey, or when a deleted one opens their Messages backup, none on the account does, and backup is not on where they are. Tenant anchor: auth.uid(), and app_request_org_id() for the backup''s org_id.';

revoke execute on function public.passkey_offer_claim(boolean) from public, anon;
grant execute on function public.passkey_offer_claim(boolean) to authenticated;

create function public.passkey_registered(_credential_id text) returns boolean
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  _id bytea;
begin
  if _credential_id is null or char_length(_credential_id) not between 1 and 1400
     or _credential_id !~ '^[A-Za-z0-9_-]+$' then
    return false;
  end if;
  begin
    _id := pg_catalog.decode(
      pg_catalog.rpad(pg_catalog.translate(_credential_id, '-_', '+/'),
                      ((char_length(_credential_id) + 3) / 4) * 4, '='), 'base64');
  exception when others then
    return false;
  end;
  return exists (select 1 from auth.webauthn_credentials w where w.credential_id = _id);
end;
$$;

comment on function public.passkey_registered(text) is
  'Whether a passkey with this credential id is on any account, so the sign-in page can tell a deleted passkey from another failure. Says nothing of whose it is. The ids are long random values only the passkey''s holder has, so nobody can list accounts with it. Reads no org-owned table, so there is no org_id to check.';

revoke execute on function public.passkey_registered(text) from public;
grant execute on function public.passkey_registered(text) to anon, authenticated;

-- ── 6. What the email run calls ──────────────────────────────────────────────
create function public.passkey_notices_claim(_limit integer)
returns table (id uuid, user_id uuid, email text)
  language plpgsql security definer
  set search_path = ''
as $$
begin
  -- Past a monthly quota reset, as any queued email, or with nobody to send it to.
  delete from private.passkey_notices n
  using auth.users u
  where u.id = n.user_id
    and (n.created_at < now() - interval '35 days' or coalesce(u.email, '') = '');

  return query
    update private.passkey_notices n
    set claimed_at = now()
    from auth.users u
    where u.id = n.user_id
      and n.id in (
        select d.id from private.passkey_notices d
        where d.send_after <= now()
          and (d.claimed_at is null or d.claimed_at < now() - interval '10 minutes')
        order by d.created_at
        limit greatest(0, least(_limit, 500))
        for update skip locked)
    returning n.id, n.user_id, u.email::text;
end;
$$;

comment on function public.passkey_notices_claim(integer) is
  'For the email run only: takes the "passkey added" emails that are due, oldest first, each with the account''s sign-in address. A claim older than ten minutes has no run behind it and is taken over. Deletes notices older than 35 days. Reads no org-owned table, so there is no org_id to check.';

revoke execute on function public.passkey_notices_claim(integer) from public, anon, authenticated;
grant execute on function public.passkey_notices_claim(integer) to service_role;

create function public.passkey_notice_settle(_id uuid, _outcome text, _send_after timestamptz default null)
returns void
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if _outcome = 'sent' then
    delete from private.passkey_notices n where n.id = _id;
  elsif _outcome = 'retry' then
    -- 5 minutes, then twice as long each time, up to a day.
    update private.passkey_notices n
    set claimed_at = null,
        attempts = n.attempts + 1,
        send_after = now() + least(interval '5 minutes' * power(2, least(n.attempts, 10)), interval '1 day')
    where n.id = _id;
  elsif _outcome = 'later' then
    update private.passkey_notices n
    set claimed_at = null, send_after = coalesce(_send_after, now())
    where n.id = _id;
  else
    raise exception 'Unknown outcome.' using errcode = '22023';
  end if;
end;
$$;

comment on function public.passkey_notice_settle(uuid, text, timestamptz) is
  'For the email run only: sent deletes the notice, retry frees it after a wait that doubles, later frees it at _send_after without counting a try. Reads no org-owned table, so there is no org_id to check.';

revoke execute on function public.passkey_notice_settle(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.passkey_notice_settle(uuid, text, timestamptz) to service_role;
