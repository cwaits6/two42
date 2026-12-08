-- New announcements are emailed to their group, and an email Resend refuses
-- for its daily or monthly quota is kept and sent once the quota resets,
-- instead of being dropped.

-- ── The switch ──────────────────────────────────────────────────────────────
alter table public.profiles
  add column email_group_announcements boolean not null default true;

comment on column public.profiles.email_group_announcements is
  'False stops announcement emails to this person. Separate from email_announcements, which is the serving switch; only the person can change it.';

-- ADD COLUMN adds nothing to the column-level select grant on profiles.
grant select (email_group_announcements) on public.profiles to anon, authenticated;

-- The profile update policy lets a church admin and a household manager
-- write another person's row, so the column needs its own rule. The service
-- key carries no user and is not restricted.
create function public.profiles_own_group_announcements_email() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.id then
    raise exception 'only the person can change their own announcement email setting'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger profiles_own_group_announcements_email
  before update of email_group_announcements on public.profiles
  for each row
  when (old.email_group_announcements is distinct from new.email_group_announcements)
  execute function public.profiles_own_group_announcements_email();

-- ── The queue ───────────────────────────────────────────────────────────────
-- One row per email waiting to go out: announcement emails from the moment
-- the announcement publishes, and any other email once Resend refused it for
-- its quota. Resend's quota belongs to the platform's one account, so once it
-- is reached every email waits here for the next reset. profile_id is null
-- for an email to someone without a profile, such as an invite. payload is the finished request body, as Resend's REST API
-- spells it, so the sender needs nothing but the row. send-announcement-pushes
-- sends what is due every 5 minutes, deletes each row once Resend accepts it,
-- and deletes a row unsent once expires_at passes. idempotency_key goes to
-- Resend with every try, so a row tried twice within a day is sent once.
-- Service key only: it holds addresses and finished messages.
create table public.queued_emails (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  profile_id uuid,
  announcement_id uuid,
  payload jsonb not null,
  idempotency_key text not null,
  send_after timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  attempts smallint not null default 0,
  created_at timestamptz not null default now(),
  constraint queued_emails_idempotency_key_unique unique (idempotency_key),
  constraint queued_emails_expires_after_created check (expires_at > created_at),
  constraint queued_emails_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint queued_emails_announcement_fkey
    foreign key (announcement_id, org_id) references public.announcements (id, org_id) on delete cascade
);

comment on table public.queued_emails is
  'Emails waiting to be sent: new announcements, and emails Resend refused for its quota. Deleted once sent or expired. Service key only.';

create index queued_emails_org_due_idx on public.queued_emails (org_id, send_after);
create index queued_emails_profile_id_idx on public.queued_emails (profile_id, org_id)
  where profile_id is not null;
create index queued_emails_announcement_id_idx on public.queued_emails (announcement_id, org_id)
  where announcement_id is not null;

alter table public.queued_emails enable row level security;

create policy "org isolation" on public.queued_emails
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

revoke all on public.queued_emails from anon, authenticated;
