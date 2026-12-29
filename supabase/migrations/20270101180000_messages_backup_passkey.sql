-- A Messages backup opened with a passkey. The backup itself doesn't change:
-- it stays sealed with the person's Messages key. Beside it goes a copy of
-- that key, sealed on the phone with a secret only the person's passkey gives,
-- so the passkey or the key opens the one backup. The server never sees the
-- secret and cannot open the copy.

-- ── 1. The sealed copy of the key ────────────────────────────────────────────
alter table public.messages_backups
  add column passkey_id text
    constraint messages_backups_passkey_id_check
    check (passkey_id ~ '^[A-Za-z0-9_-]+$' and char_length(passkey_id) <= 1400),
  add column passkey_sealed_key bytea
    constraint messages_backups_passkey_sealed_key_check
    check (octet_length(passkey_sealed_key) between 1 and 1024),
  add constraint messages_backups_passkey_together_check
    check ((passkey_id is null) = (passkey_sealed_key is null));

comment on column public.messages_backups.passkey_id is
  'The credential id (base64url) of the passkey that opens passkey_sealed_key, so a new phone asks for that passkey and no other. Public, not a secret. Null when only the Messages key opens the backup.';

comment on column public.messages_backups.passkey_sealed_key is
  'The person''s Messages key, sealed on their phone with AES-256-GCM under a key derived (Argon2id) from a secret their passkey gives (the WebAuthn PRF extension), which never leaves the phone. Opaque to the server. Goes when key_id changes without it, since it would open to a key that no longer opens anything.';

-- ── 2. A new key drops the old key's sealed copy ─────────────────────────────
-- App version 0.42.0 makes a new key by writing key_id and ciphertext alone.
create function public.messages_backups_drop_stale_passkey() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.key_id is distinct from old.key_id
     and new.passkey_sealed_key is not distinct from old.passkey_sealed_key then
    new.passkey_id := null;
    new.passkey_sealed_key := null;
  end if;
  return new;
end;
$$;

comment on function public.messages_backups_drop_stale_passkey() is
  'Trigger on messages_backups: when key_id changes and passkey_sealed_key does not, clears passkey_id and passkey_sealed_key, so a phone that knows nothing of passkeys can''t leave a sealed copy of a key that opens nothing.';

revoke execute on function public.messages_backups_drop_stale_passkey() from public, anon, authenticated;

create trigger messages_backups_drop_stale_passkey
  before update on public.messages_backups
  for each row execute function public.messages_backups_drop_stale_passkey();

-- ── 3. Grants ────────────────────────────────────────────────────────────────
-- The row policies already keep each row to its owner in their own church.
grant select (passkey_id, passkey_sealed_key),
      insert (passkey_id, passkey_sealed_key),
      update (passkey_id, passkey_sealed_key)
  on public.messages_backups to authenticated;
