-- Reactions and comments on announcements, and the record that keeps each
-- comment to one push for the announcement's author.
--
-- Every permissive policy below reads the announcement through an `exists`.
-- That subquery runs under the caller's own row security, so whoever can read
-- the announcement, and nobody else, can read or add what hangs off it.

-- ── announcement_reactions ──────────────────────────────────────────────────
-- One row per person per emoji per announcement. The length cap fits the
-- longest single emoji sequence and not a word of text; the apps check that
-- the value is one emoji.
create table public.announcement_reactions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  announcement_id uuid not null,
  profile_id uuid not null default auth.uid(),
  emoji text not null
    check (char_length(emoji) between 1 and 16 and octet_length(emoji) <= 64),
  created_at timestamptz not null default now(),
  constraint announcement_reactions_one_per_person unique (announcement_id, profile_id, emoji),
  constraint announcement_reactions_announcement_fkey
    foreign key (announcement_id, org_id) references public.announcements (id, org_id) on delete cascade,
  constraint announcement_reactions_profile_fkey
    foreign key (profile_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index announcement_reactions_org_id_idx on public.announcement_reactions (org_id);
create index announcement_reactions_profile_id_idx on public.announcement_reactions (profile_id);

alter table public.announcement_reactions enable row level security;

create policy "org isolation" on public.announcement_reactions
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Readers of an announcement read its reactions" on public.announcement_reactions
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_reactions.announcement_id and a.org_id = announcement_reactions.org_id
    ));

create policy "Readers of an announcement add their own reactions" on public.announcement_reactions
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and profile_id = (select auth.uid())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_reactions.announcement_id and a.org_id = announcement_reactions.org_id
    ));

create policy "Members remove their own reactions" on public.announcement_reactions
  for delete to authenticated
  using (org_id = (select public.app_request_org_id())
    and profile_id = (select auth.uid())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_reactions.announcement_id and a.org_id = announcement_reactions.org_id
    ));

-- The org, the person and the time are never client-written.
revoke all on public.announcement_reactions from anon, authenticated;
grant select, delete on public.announcement_reactions to authenticated;
grant insert (announcement_id, emoji) on public.announcement_reactions to authenticated;

comment on table public.announcement_reactions is
  'Emoji reactions to announcements, one per person per emoji. Read and added by whoever can read the announcement; removed only by the person who reacted. Goes with its announcement and with the person.';

-- ── announcement_comments ───────────────────────────────────────────────────
create table public.announcement_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  announcement_id uuid not null,
  author_id uuid not null default auth.uid(),
  body text not null check (char_length(body) <= 500 and btrim(body, E' \t\n\r') <> ''),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  constraint announcement_comments_id_org_unique unique (id, org_id),
  constraint announcement_comments_announcement_fkey
    foreign key (announcement_id, org_id) references public.announcements (id, org_id) on delete cascade,
  constraint announcement_comments_author_fkey
    foreign key (author_id, org_id) references public.profiles (id, org_id) on delete cascade
);

create index announcement_comments_announcement_idx
  on public.announcement_comments (org_id, announcement_id, created_at);
create index announcement_comments_author_id_idx on public.announcement_comments (author_id);

-- edited_at is the database's to set, so a client can neither choose it nor
-- leave an edit unmarked.
create function public.announcement_comments_mark_edited() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.announcement_comments_mark_edited() from public, anon, authenticated;

create trigger announcement_comments_mark_edited
  before update on public.announcement_comments
  for each row execute function public.announcement_comments_mark_edited();

alter table public.announcement_comments enable row level security;

create policy "org isolation" on public.announcement_comments
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Readers of an announcement read its comments" on public.announcement_comments
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
    ));

create policy "Readers of an announcement add their own comments" on public.announcement_comments
  for insert to authenticated
  with check (org_id = (select public.app_request_org_id())
    and author_id = (select auth.uid())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
    ));

create policy "Members edit their own comments" on public.announcement_comments
  for update to authenticated
  using (org_id = (select public.app_request_org_id())
    and author_id = (select auth.uid())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
    ))
  with check (org_id = (select public.app_request_org_id())
    and author_id = (select auth.uid())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
    ));

-- Whoever may delete the announcement may remove any comment on it.
create policy "Writers and announcement managers delete comments" on public.announcement_comments
  for delete to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
        and (announcement_comments.author_id = (select auth.uid())
          or public.has_group_permission(a.group_id, 'announcements'))
    ));

revoke all on public.announcement_comments from anon, authenticated;
grant select, delete on public.announcement_comments to authenticated;
grant insert (announcement_id, body) on public.announcement_comments to authenticated;
grant update (body) on public.announcement_comments to authenticated;

comment on table public.announcement_comments is
  'Comments on announcements. Read and added by whoever can read the announcement; edited by the writer only; deleted by the writer or by whoever manages the group''s announcements. Goes with its announcement and with its writer.';

-- ── announcement_comment_push_sends ─────────────────────────────────────────
-- One row per comment send-announcement-pushes has claimed, used the way
-- announcement_push_sends is: claimed before the push, attempted_at set just
-- before it goes out. Service key only.
create table public.announcement_comment_push_sends (
  comment_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  attempted_at timestamptz,
  constraint announcement_comment_push_sends_comment_fkey
    foreign key (comment_id, org_id) references public.announcement_comments (id, org_id) on delete cascade
);

create index announcement_comment_push_sends_org_id_idx on public.announcement_comment_push_sends (org_id);

alter table public.announcement_comment_push_sends enable row level security;

create policy "org isolation" on public.announcement_comment_push_sends
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

revoke all on public.announcement_comment_push_sends from anon, authenticated;

comment on table public.announcement_comment_push_sends is
  'Which announcement comments the push job has claimed, so the announcement''s author gets one push per comment. Service key only.';
