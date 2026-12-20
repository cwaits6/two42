-- Reports on prayer requests, prayer comments, announcement comments and
-- profiles, and blocking that hides a person's posts outside Messages.
--
-- A content report keeps its own copy of what was reported, taken here from
-- the reported row and never sent by a client, so an edit or a delete leaves
-- the evidence. Prayer text is sealed by server code, so for those kinds the
-- copy is the sealed text and the server opens it for the Reports page.
--
-- Blocking hides from the blocker only: the read policies on prayer requests,
-- prayer comments and announcement comments leave out rows whose named writer
-- the viewer blocked, unless the viewer looks after that content. An
-- anonymous request or a hidden-name comment is never hidden: its writer is a
-- keyed hash the database can't match, and hiding it would tell the blocker
-- who wrote it.

-- ── 1. Parents the reports point at ──────────────────────────────────────
alter table public.prayer_comments
  add constraint prayer_comments_id_org_unique unique (id, org_id);

-- ── 2. content_reports ────────────────────────────────────────────────────
create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  kind text not null
    constraint content_reports_kind_check
    check (kind in ('prayer_request', 'prayer_comment', 'announcement_comment', 'profile')),
  -- The reported row's id, kept after the row goes and its column below clears.
  target_id uuid not null,
  prayer_request_id uuid,
  prayer_comment_id uuid,
  announcement_comment_id uuid,
  reported_profile_id uuid,
  -- Null once the reporter's account is deleted: the report stays.
  reporter_id uuid,
  -- Who wrote it, when they are named. Null for an anonymous request or a
  -- hidden-name comment, whose writer the report must not reveal.
  author_profile_id uuid,
  -- Where it was posted: the group, and the request or announcement a comment is on.
  group_id uuid,
  parent_id uuid,
  parent_title text,
  -- The copy, taken from the row when the report is made.
  copy_body text,
  copy_ciphertext text,
  copy_avatar_url text,
  -- The photo object's storage version when the URL is the profile's own:
  -- every upload gets a new one under the same key.
  copy_avatar_version text,
  copy_is_anonymous boolean not null default false,
  note text constraint content_reports_note_check check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution text constraint content_reports_resolution_check check (resolution in ('dismissed', 'deleted')),
  constraint content_reports_resolved_shape check ((resolved_at is null) = (resolution is null)),
  constraint content_reports_id_org_unique unique (id, org_id),
  constraint content_reports_prayer_request_fkey
    foreign key (prayer_request_id, org_id) references public.prayer_requests (id, org_id)
    on delete set null (prayer_request_id),
  constraint content_reports_prayer_comment_fkey
    foreign key (prayer_comment_id, org_id) references public.prayer_comments (id, org_id)
    on delete set null (prayer_comment_id),
  constraint content_reports_announcement_comment_fkey
    foreign key (announcement_comment_id, org_id) references public.announcement_comments (id, org_id)
    on delete set null (announcement_comment_id),
  constraint content_reports_reported_profile_fkey
    foreign key (reported_profile_id, org_id) references public.profiles (id, org_id)
    on delete set null (reported_profile_id),
  constraint content_reports_reporter_fkey
    foreign key (reporter_id, org_id) references public.profiles (id, org_id)
    on delete set null (reporter_id),
  constraint content_reports_author_fkey
    foreign key (author_profile_id, org_id) references public.profiles (id, org_id)
    on delete set null (author_profile_id),
  constraint content_reports_resolved_by_fkey
    foreign key (resolved_by, org_id) references public.profiles (id, org_id)
    on delete set null (resolved_by),
  constraint content_reports_group_fkey
    foreign key (group_id, org_id) references public.groups (id, org_id)
    on delete set null (group_id)
);

comment on table public.content_reports is
  'A report on a prayer request, a prayer comment, an announcement comment or a profile. The copy columns hold what was reported when the report was made, read from the row by the database, so they outlive an edit or a delete; for prayer kinds the copy is the sealed text, opened by server code. Written only by content_report(), prayer_content_report(), content_report_dismiss() and content_report_delete(). Read by the reporter and by every church admin, including one who is the person reported; never by a reported member who is not a church admin.';

-- Open reports only: a profile gets a new photo and a comment can be edited
-- under the same id, so a closed report must not swallow the next one.
create unique index content_reports_one_open_per_reporter
  on public.content_reports (kind, target_id, reporter_id) where resolved_at is null;
create index content_reports_open_idx on public.content_reports (org_id, created_at desc) where resolved_at is null;
create index content_reports_org_id_idx on public.content_reports (org_id);
create index content_reports_target_idx on public.content_reports (org_id, kind, target_id);
create index content_reports_prayer_request_idx
  on public.content_reports (prayer_request_id, org_id) where prayer_request_id is not null;
create index content_reports_prayer_comment_idx
  on public.content_reports (prayer_comment_id, org_id) where prayer_comment_id is not null;
create index content_reports_announcement_comment_idx
  on public.content_reports (announcement_comment_id, org_id) where announcement_comment_id is not null;
create index content_reports_reported_profile_idx
  on public.content_reports (reported_profile_id, org_id) where reported_profile_id is not null;
create index content_reports_reporter_idx
  on public.content_reports (reporter_id, org_id) where reporter_id is not null;
create index content_reports_author_idx
  on public.content_reports (author_profile_id, org_id) where author_profile_id is not null;
create index content_reports_resolved_by_idx
  on public.content_reports (resolved_by, org_id) where resolved_by is not null;
create index content_reports_group_idx
  on public.content_reports (group_id, org_id) where group_id is not null;

alter table public.content_reports enable row level security;

revoke all on public.content_reports from anon, authenticated;
grant select on public.content_reports to authenticated;

create policy "org isolation" on public.content_reports
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

-- No write policy: only the functions below write.
create policy "Reporters and church admins can view content reports" on public.content_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));

-- ── 3. A profile's photo ────────────────────────────────────────────────────
-- The avatars key of a profile's photo when it is that profile's own object,
-- <org>/profiles/<profile>/<file>; null for any other URL, which a report can
-- clear from the profile but never removes.
create function public.profile_photo_key(_org uuid, _profile uuid, _url text) returns text
  language sql immutable
  set search_path = ''
as $$
  select s.k
  from (select pg_catalog.substring(_url, '/storage/v1/object/public/avatars/([^?#]+)') as k) s
  where pg_catalog.starts_with(s.k, _org::text || '/profiles/' || _profile::text || '/')
    and s.k !~ '(^|/)\.\.?(/|$)';
$$;

comment on function public.profile_photo_key(uuid, uuid, text) is
  'The avatars object key in _url when it lies under _org''s profiles/<_profile>/ folder, else null.';

revoke execute on function public.profile_photo_key(uuid, uuid, text) from public, anon;
grant execute on function public.profile_photo_key(uuid, uuid, text) to authenticated;

-- Security invoker: the avatars read policy limits it to the caller's church.
create function public.profile_photo_version(_key text) returns text
  language sql stable
  set search_path = ''
as $$
  select o.version from storage.objects o where o.bucket_id = 'avatars' and o.name = _key;
$$;

comment on function public.profile_photo_version(text) is
  'The storage version of the avatars object at _key, which changes with every upload to that key; null when there is none.';

revoke execute on function public.profile_photo_version(text) from public, anon;
grant execute on function public.profile_photo_version(text) to authenticated;

-- ── 4. Making a report ────────────────────────────────────────────────────
-- Shared by the two entry points below and by nothing else. The org comes
-- from the reported row; the reporter must be a person of that same church.
create function public.content_report_file(
  _reporter uuid, _kind text, _target_id uuid, _note text
) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _org uuid;
  _author uuid;
  _group uuid;
  _parent uuid;
  _parent_title text;
  _body text;
  _ciphertext text;
  _avatar text;
  _avatar_version text;
  _anonymous boolean := false;
  _clean_note text := nullif(pg_catalog.btrim(coalesce(_note, '')), '');
  _id uuid;
begin
  if pg_catalog.char_length(_clean_note) > 1000 then
    raise exception 'a note of at most 1000 characters' using errcode = 'CR005';
  end if;

  if _kind = 'prayer_request' then
    select r.org_id, r.author_id, r.group_id, r.body, r.body_ciphertext, r.is_anonymous
      into _org, _author, _group, _body, _ciphertext, _anonymous
    from public.prayer_requests r where r.id = _target_id;
  elsif _kind = 'prayer_comment' then
    select c.org_id, c.writer_id, r.group_id, c.request_id, c.body_ciphertext, c.hide_name
      into _org, _author, _group, _parent, _ciphertext, _anonymous
    from public.prayer_comments c
    join public.prayer_requests r on r.id = c.request_id and r.org_id = c.org_id
    where c.id = _target_id;
  elsif _kind = 'announcement_comment' then
    select c.org_id, c.author_id, a.group_id, a.id, a.title, c.body
      into _org, _author, _group, _parent, _parent_title, _body
    from public.announcement_comments c
    join public.announcements a on a.id = c.announcement_id and a.org_id = c.org_id
    where c.id = _target_id;
  elsif _kind = 'profile' then
    select p.org_id, p.id, pg_catalog.btrim(pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)),
           p.avatar_url
      into _org, _author, _body, _avatar
    from public.profiles p where p.id = _target_id and p.role in ('member', 'admin');
    _avatar_version := public.profile_photo_version(public.profile_photo_key(_org, _target_id, _avatar));
  else
    raise exception 'no such kind of report' using errcode = 'CR005';
  end if;

  if _org is null
     or not exists (select 1 from public.profiles me
                     where me.id = _reporter and me.org_id = _org and me.role in ('member', 'admin')) then
    raise exception 'nothing to report' using errcode = 'CR006';
  end if;
  if _author = _reporter then
    raise exception 'you can''t report your own post or page' using errcode = 'CR004';
  end if;

  -- The open report the insert ran into can close before the lookup reads it;
  -- the next insert then goes in.
  for _attempt in 1..3 loop
    insert into public.content_reports (
      org_id, kind, target_id, prayer_request_id, prayer_comment_id, announcement_comment_id,
      reported_profile_id, reporter_id, author_profile_id, group_id, parent_id, parent_title,
      copy_body, copy_ciphertext, copy_avatar_url, copy_avatar_version, copy_is_anonymous, note)
    values (
      _org, _kind, _target_id,
      case when _kind = 'prayer_request' then _target_id end,
      case when _kind = 'prayer_comment' then _target_id end,
      case when _kind = 'announcement_comment' then _target_id end,
      case when _kind = 'profile' then _target_id end,
      _reporter,
      case when _anonymous then null else _author end,
      _group, _parent, _parent_title, _body, _ciphertext, _avatar, _avatar_version, _anonymous, _clean_note)
    on conflict (kind, target_id, reporter_id) where resolved_at is null do nothing
    returning id into _id;

    if _id is null then
      select r.id into _id from public.content_reports r
      where r.org_id = _org and r.kind = _kind and r.target_id = _target_id and r.reporter_id = _reporter
        and r.resolved_at is null;
    end if;
    exit when _id is not null;
  end loop;
  return _id;
end;
$$;

comment on function public.content_report_file(uuid, text, uuid, text) is
  'Stores a report by _reporter on one row, with a copy of it read from the row itself; a second report of the same row by the same person, while their first is open, returns the first. Called only by content_report() and prayer_content_report(). Tenant anchor: the reported row''s own org_id; _reporter must be a member or church admin of that org (CR006). CR004 when _reporter is the row''s named writer or the profile itself; CR005 for an unknown kind or a note over 1000 characters.';

revoke execute on function public.content_report_file(uuid, text, uuid, text) from public, anon, authenticated;

create function public.content_report(_kind text, _target_id uuid, _note text default null) returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid := public.app_current_org_id();
begin
  if _kind = 'announcement_comment' then
    -- The announcement read policy's own test, run for the caller.
    if not exists (
      select 1 from public.announcement_comments c
      join public.announcements a on a.id = c.announcement_id and a.org_id = c.org_id
      where c.id = _target_id and c.org_id = _org
        and public.is_group_member(a.group_id)
        and (a.is_published or public.has_group_permission(a.group_id, 'announcements'))
        and (not public.viewer_blocked(c.author_id, _me)
          or public.has_group_permission(a.group_id, 'announcements'))
    ) then
      raise exception 'nothing to report' using errcode = 'CR006';
    end if;
  elsif _kind = 'profile' then
    -- Who the caller's directory lists, as prayer_request_visible_author() reads it.
    if not exists (
      select 1 from public.profiles p
      where p.id = _target_id and p.org_id = _org
        and p.role in ('member', 'admin')
        and (p.id = _me
          or public.is_admin()
          or (p.family_id is not null and p.family_id = public.current_family_id())
          or (not p.is_unlisted and (public.org_directory_visible() or public.shares_group_with(p.id))))
    ) then
      raise exception 'nothing to report' using errcode = 'CR006';
    end if;
  else
    -- Prayer kinds go through prayer_content_report(): only server code can
    -- tell whether an anonymous request or a hidden-name comment is the caller's.
    raise exception 'report this through the app' using errcode = 'CR005';
  end if;

  return public.content_report_file(_me, _kind, _target_id, _note);
end;
$$;

comment on function public.content_report(text, uuid, text) is
  'Reports an announcement comment or a profile the caller can read and didn''t write, with an optional note. Tenant anchor: the reported row''s own org_id, which must be the caller''s (CR006, the same as a row they can''t read). CR004 for their own comment or profile; CR005 for any other kind.';

revoke execute on function public.content_report(text, uuid, text) from public, anon;
grant execute on function public.content_report(text, uuid, text) to authenticated;

create function public.prayer_content_report(_reporter uuid, _kind text, _target_id uuid, _note text default null)
  returns uuid
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if _kind not in ('prayer_request', 'prayer_comment') then
    raise exception 'report this kind with content_report()' using errcode = 'CR005';
  end if;
  return public.content_report_file(_reporter, _kind, _target_id, _note);
end;
$$;

comment on function public.prayer_content_report(uuid, text, uuid, text) is
  'Reports a prayer request or prayer comment for _reporter. service_role only: the report route first reads the row as the signed-in person, so their own read rules prove they can see it, and checks the keyed hash so nobody reports their own anonymous request or hidden-name comment. Tenant anchor: the reported row''s own org_id; _reporter must be of that org (CR006). CR004 when _reporter is the named writer.';

revoke execute on function public.prayer_content_report(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.prayer_content_report(uuid, text, uuid, text) to service_role;

-- ── 5. Acting on a report ─────────────────────────────────────────────────
create function public.content_report_dismiss(_report_id uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _count integer;
begin
  if not public.is_admin() then
    raise exception 'only a church admin can dismiss a report' using errcode = 'CR003';
  end if;

  update public.content_reports r
     set resolved_at = pg_catalog.now(), resolved_by = _me, resolution = 'dismissed'
   where r.id = _report_id and r.org_id = public.app_current_org_id() and r.resolved_at is null;
  get diagnostics _count = row_count;
  if _count <> 1 then
    raise exception 'no such open report' using errcode = 'CR006';
  end if;
end;
$$;

comment on function public.content_report_dismiss(uuid) is
  'Closes an open content report as dismissed, for a church admin only (CR003). Tenant anchor: the report row''s org_id, which must be the caller''s own; a report in another church, already closed, or missing raises CR006.';

revoke execute on function public.content_report_dismiss(uuid) from public, anon;
grant execute on function public.content_report_dismiss(uuid) to authenticated;

create function public.content_report_delete(_report_id uuid) returns jsonb
  language plpgsql security definer
  set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid;
  _kind text;
  _target uuid;
  _resolution text;
  _photo text;
  _copy_photo text;
  _copy_version text;
  _current_photo text;
  _current_version text;
  _key text;
  _count integer;
begin
  if not public.is_admin() then
    raise exception 'only a church admin can delete what was reported' using errcode = 'CR003';
  end if;

  select r.org_id, r.kind, r.target_id, r.copy_avatar_url, r.copy_avatar_version
    into _org, _kind, _target, _copy_photo, _copy_version
  from public.content_reports r
  where r.id = _report_id and r.org_id = public.app_current_org_id();
  if not found then
    raise exception 'no such report' using errcode = 'CR006';
  end if;

  -- Every report on the row closes, so all are locked, in one order.
  perform 1 from public.content_reports r
  where r.org_id = _org and r.kind = _kind and r.target_id = _target
  order by r.id
  for update;

  select r.resolution into _resolution from public.content_reports r where r.id = _report_id;
  if _resolution = 'dismissed' then
    raise exception 'that report was dismissed' using errcode = 'CR006';
  end if;
  -- A repeat must not clear a photo uploaded since the first delete.
  if _resolution = 'deleted' then
    return pg_catalog.jsonb_build_object('deleted', false, 'photo_url', null);
  end if;

  if _kind = 'prayer_request' then
    delete from public.prayer_requests x where x.id = _target and x.org_id = _org;
  elsif _kind = 'prayer_comment' then
    delete from public.prayer_comments x where x.id = _target and x.org_id = _org;
  elsif _kind = 'announcement_comment' then
    delete from public.announcement_comments x where x.id = _target and x.org_id = _org;
  else
    select p.avatar_url into _current_photo from public.profiles p
    where p.id = _target and p.org_id = _org
    for no key update;
    _key := public.profile_photo_key(_org, _target, _current_photo);
    _current_version := public.profile_photo_version(_key);
    -- Only the photo the admin saw goes; a newer one wasn't reported, even
    -- when it was uploaded to the same key.
    if _current_photo = _copy_photo and _current_version is not distinct from _copy_version then
      _photo := _current_photo;
      _current_photo := null;
    end if;
    update public.profiles p set avatar_url = null
    where p.id = _target and p.org_id = _org and _photo is not null and p.avatar_url = _photo;
  end if;
  get diagnostics _count = row_count;

  -- A report of the photo the profile still has stays open.
  update public.content_reports r
     set resolved_at = pg_catalog.now(), resolved_by = _me, resolution = 'deleted'
   where r.org_id = _org and r.kind = _kind and r.target_id = _target and r.resolved_at is null
     and (_kind <> 'profile' or _current_photo is null or r.copy_avatar_url is distinct from _current_photo
       or r.copy_avatar_version is distinct from _current_version);

  -- deleted is false when the row was already gone: the reports still close.
  -- Only the profile's own object is handed back for removal: a URL naming
  -- anyone else's photo is cleared from this profile and the file stays.
  return pg_catalog.jsonb_build_object('deleted', _count = 1,
    'photo_url', case when _key is not null then _photo end);
end;
$$;

comment on function public.content_report_delete(uuid) is
  'For a church admin only (CR003): deletes the prayer request, prayer comment or announcement comment a report is about, or for a profile clears its photo when it is still the reported one, the same URL and, for the profile''s own object, the same storage version (the name stays), and closes every open report on that row as deleted except one of the photo the profile still has. Returns {deleted, photo_url}: deleted is false when the row or the reported photo was already gone, which changes nothing but closing the reports; photo_url is the cleared photo''s stored URL when it is the profile''s own object under <org>/profiles/<profile>/, for the caller to remove the file, and null for any other URL. A dismissed report raises CR006; a report already closed as deleted changes nothing and returns deleted false. Tenant anchor: the report row''s org_id, which must be the caller''s own (CR006 otherwise).';

revoke execute on function public.content_report_delete(uuid) from public, anon;
grant execute on function public.content_report_delete(uuid) to authenticated;

-- Read by the Reports page as a column: whether there is a reported photo to delete.
create function public.has_reported_photo(_r public.content_reports) returns boolean
  language sql stable
  set search_path = ''
as $$
  select _r.kind = 'profile' and exists (
    select 1 from public.profiles p
    where p.id = _r.target_id and p.org_id = _r.org_id and p.avatar_url = _r.copy_avatar_url
      and public.profile_photo_version(public.profile_photo_key(p.org_id, p.id, p.avatar_url))
        is not distinct from _r.copy_avatar_version
  );
$$;

comment on function public.has_reported_photo(public.content_reports) is
  'True when a profile report''s photo is still the profile''s photo: the same URL and, for the profile''s own object, the same storage version. Security invoker.';

revoke execute on function public.has_reported_photo(public.content_reports) from public, anon;
grant execute on function public.has_reported_photo(public.content_reports) to authenticated;

-- ── 6. Hiding a blocked person's posts ────────────────────────────────────
-- No search_path, so the planner can inline it into the policies below, which
-- pass (select auth.uid()) to keep it an InitPlan. Security invoker:
-- blocked_people's own policies show a viewer only their own rows in their org.
create function public.viewer_blocked(_author uuid, _viewer uuid) returns boolean
  language sql stable
as $$
  select _author is not null and exists (
    select 1 from public.blocked_people b
    where b.blocker_id = _viewer and b.blocked_id = _author
  );
$$;

revoke execute on function public.viewer_blocked(uuid, uuid) from public, anon;
grant execute on function public.viewer_blocked(uuid, uuid) to authenticated;

comment on function public.viewer_blocked(uuid, uuid) is
  'True when _viewer (the caller''s auth.uid()) blocked _author. Security invoker: blocked_people''s policies limit it to the caller''s own blocks in their own org.';

-- Anonymous requests stay: author_id there is never a name the viewer sees.
drop policy "Group members can view prayer requests" on public.prayer_requests;
create policy "Group members can view prayer requests" on public.prayer_requests
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and public.prayer_request_admits_reader(group_id, audience, author_id, prayer_team_id,
      (select auth.uid()))
    and (is_anonymous
      or not public.viewer_blocked(author_id, (select auth.uid()))
      or public.can_moderate_prayer_request(id)));

drop policy "Readers of a request read its comments" on public.prayer_comments;
create policy "Readers of a request read its comments" on public.prayer_comments
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.prayer_requests r
      where r.id = prayer_comments.request_id and r.org_id = prayer_comments.org_id
    )
    and (not only_asker
      or writer_id = (select auth.uid())
      or public.prayer_request_visible_author(request_id) = (select auth.uid()))
    and (hide_name
      or not public.viewer_blocked(writer_id, (select auth.uid()))
      or public.can_moderate_prayer_request(request_id)));

drop policy "Readers of an announcement read its comments" on public.announcement_comments;
create policy "Readers of an announcement read its comments" on public.announcement_comments
  for select to authenticated
  using (org_id = (select public.app_request_org_id())
    and exists (
      select 1 from public.announcements a
      where a.id = announcement_comments.announcement_id and a.org_id = announcement_comments.org_id
        and (not public.viewer_blocked(announcement_comments.author_id, (select auth.uid()))
          or public.has_group_permission(a.group_id, 'announcements'))
    ));
