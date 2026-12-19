-- Messages backup: one encrypted copy of a person's opened messages, sealed on
-- their phone with a key derived from their Messages key, which the server
-- never sees. The server keeps the ciphertext and nothing that could check a
-- guess at the key.
--
-- Restoring needs the ciphertext, so reading it is the one step the server can
-- count: a person's own phone reads it only through messages_backup_fetch(),
-- which allows five reads an hour. A phone reads it once per try at the key.

-- ── 1. The backup ────────────────────────────────────────────────────────────
create table public.messages_backups (
  profile_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  key_id uuid not null,
  ciphertext bytea not null check (octet_length(ciphertext) between 1 and 10485760),
  updated_at timestamptz not null default now(),
  constraint messages_backups_profile_org_unique unique (profile_id, org_id),
  constraint messages_backups_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.messages_backups is
  'One person''s Messages backup: their opened messages, sealed on their phone with AES-256-GCM under a key derived (Argon2id) from their Messages key, which never leaves the phone except where they save it. One row per person; the server cannot open it and holds nothing that checks a key. The owner writes and deletes their own row; the ciphertext is read only through messages_backup_fetch(), which limits how often. Goes with the profile.';

comment on column public.messages_backups.key_id is
  'A random id the phone makes with each Messages key, not derived from it. A phone keeps the backup current only while this is its own key''s id, so once another phone makes a new key, no phone holding the old one writes over it.';

comment on column public.messages_backups.ciphertext is
  'The sealed backup, opaque to the server. Not granted to any client role for select: read it with messages_backup_fetch().';

create index messages_backups_org_id_idx on public.messages_backups (org_id);

create function public.messages_backups_touch() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.messages_backups_touch() is
  'Trigger on messages_backups: stamps updated_at on every write, so a phone''s clock never sets it.';

revoke execute on function public.messages_backups_touch() from public, anon, authenticated;

create trigger messages_backups_touch
  before insert or update on public.messages_backups
  for each row execute function public.messages_backups_touch();

-- ── 2. Tries at restoring ────────────────────────────────────────────────────
create table public.messages_backup_tries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid not null,
  tried_at timestamptz not null default now(),
  constraint messages_backup_tries_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

comment on table public.messages_backup_tries is
  'Each time a person''s phone read their backup''s ciphertext to try a key, kept for an hour. Holds a person and a time: nothing of the key or whether it was right. Written and read only by messages_backup_fetch(); no client role reads or writes it.';

create index messages_backup_tries_profile_idx on public.messages_backup_tries (profile_id, org_id, tried_at);
create index messages_backup_tries_org_id_idx on public.messages_backup_tries (org_id);

-- ── 3. Row security ──────────────────────────────────────────────────────────
alter table public.messages_backups enable row level security;
alter table public.messages_backup_tries enable row level security;

revoke all on public.messages_backups, public.messages_backup_tries from anon, authenticated;

-- Everything but the ciphertext, so the phone can tell whether there is a backup.
grant select (profile_id, org_id, key_id, updated_at) on public.messages_backups to authenticated;
grant insert (profile_id, key_id, ciphertext) on public.messages_backups to authenticated;
-- No upsert: its conflict arm reads the new ciphertext, which needs select on
-- it. The phone updates its row, and adds one when there is none.
grant update (key_id, ciphertext) on public.messages_backups to authenticated;
grant delete on public.messages_backups to authenticated;

create policy "org isolation" on public.messages_backups
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "People can view their own backup" on public.messages_backups
  for select to authenticated
  using (profile_id = (select auth.uid()));

create policy "People can add their own backup" on public.messages_backups
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

create policy "People can change their own backup" on public.messages_backups
  for update to authenticated
  using      (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

create policy "People can delete their own backup" on public.messages_backups
  for delete to authenticated
  using (profile_id = (select auth.uid()));

-- No permissive policy: only messages_backup_fetch() touches this table.
create policy "org isolation" on public.messages_backup_tries
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- ── 4. Reading the backup ────────────────────────────────────────────────────
-- A wrong key and a right one look the same here: the phone opens the
-- ciphertext itself. So every read counts, and the sixth in an hour waits.
create function public.messages_backup_fetch()
returns table (ciphertext bytea, key_id uuid, wait_until timestamptz)
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _tries integer;
  _oldest timestamptz;
begin
  -- One read at a time per person, so two at once can't both take the fifth try.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.messages_backup_tries:' || _me::text, 0));

  delete from public.messages_backup_tries t
  where t.org_id = _org and t.profile_id = _me and t.tried_at <= now() - interval '1 hour';

  if not exists (
       select 1 from public.messages_backups b where b.profile_id = _me and b.org_id = _org) then
    return;
  end if;

  select count(*), min(t.tried_at) into _tries, _oldest
  from public.messages_backup_tries t
  where t.org_id = _org and t.profile_id = _me;

  if _tries >= 5 then
    return query select null::bytea, null::uuid, _oldest + interval '1 hour';
    return;
  end if;

  insert into public.messages_backup_tries (org_id, profile_id) values (_org, _me);

  return query
    select b.ciphertext, b.key_id, null::timestamptz
    from public.messages_backups b
    where b.profile_id = _me and b.org_id = _org;
end;
$$;

comment on function public.messages_backup_fetch() is
  'The caller''s own Messages backup, for their phone to try a key on: one row with ciphertext and its key_id, counted as a try. After five tries in the last hour, one row with no ciphertext and wait_until, when the oldest of them is an hour old, and nothing is counted. No row when the caller has no backup. Tenant anchor: auth.uid()''s own profile (messages_caller_org(false)); the backup and the tries must be in that org. MS003 for a caller with no profile or still pending. Works with Messages off.';

revoke execute on function public.messages_backup_fetch() from public, anon;
grant execute on function public.messages_backup_fetch() to authenticated;
