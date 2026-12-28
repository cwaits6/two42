-- A team's page holds a write-up (About) and up to 10 links and PDFs. Everyone
-- in the team's group reads them. The team's leads and the people with the
-- teams permission in its group change them, and a church admin gets nothing
-- from that role.
--
-- Additive: no table, column or function goes or changes its meaning. A team
-- with something to read also opens its page and shows Serving to its group.

-- ── About ───────────────────────────────────────────────────────────────────
-- Not a column on teams: a church admin may update that table's rows.
create table public.team_pages (
  team_id uuid primary key,
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  about text not null
    constraint team_pages_about_check check (char_length(about) <= 5000 and about ~ '\S'),
  updated_at timestamptz not null default now(),
  constraint team_pages_team_fkey
    foreign key (team_id, org_id) references public.teams (id, org_id) on delete cascade
);

create index team_pages_org_id_idx on public.team_pages (org_id);
create index team_pages_team_idx on public.team_pages (team_id, org_id);

comment on table public.team_pages is
  'A team''s About: a longer write-up in plain text. No row when the team has none. It names nobody, so it stays when the person who wrote it leaves. Written only by team_about_save().';
comment on column public.team_pages.about is
  'Plain text with paragraphs, 1 to 5,000 characters. teams.description is the short line and is separate.';

-- ── Links and PDFs ──────────────────────────────────────────────────────────
create table public.team_page_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  team_id uuid not null,
  kind text not null
    constraint team_page_items_kind_check check (kind in ('link', 'pdf')),
  title text not null
    constraint team_page_items_title_check check (char_length(title) between 1 and 80 and title ~ '\S'),
  url text
    constraint team_page_items_url_check
      check (char_length(url) <= 2048 and url ~ '^https://[^[:space:]/?#]+[^[:space:]]*$'),
  position integer not null,
  created_at timestamptz not null default now(),
  constraint team_page_items_url_for_links check ((kind = 'link') = (url is not null)),
  constraint team_page_items_team_fkey
    foreign key (team_id, org_id) references public.teams (id, org_id) on delete cascade
);

create index team_page_items_org_id_idx on public.team_page_items (org_id);
create index team_page_items_team_idx on public.team_page_items (team_id, org_id, position);

comment on table public.team_page_items is
  'The links and PDFs on a team''s page, 10 at most. It names nobody, so an item stays when the person who added it leaves. Written only by the functions of this file; a title and a place can change, an address or a file never.';
comment on column public.team_page_items.kind is
  'link: url is its address. pdf: its file is <org_id>/teams/<team_id>/<id>.pdf in the team-files bucket.';
comment on column public.team_page_items.url is
  'A link''s address, which starts with https://. Null for a PDF.';
comment on column public.team_page_items.position is
  'The order the editors set, lowest first. Ties go by created_at, then id.';

-- ── Who reads and who changes a team's page ─────────────────────────────────
create function public.can_read_team_page(_team_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and public.is_group_member(t.group_id)
  );
$$;

create function public.can_edit_team_page(_team_id uuid) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and (public.is_team_lead(t.id) or public.has_group_permission(t.group_id, 'teams'))
  );
$$;

alter table public.team_pages enable row level security;
alter table public.team_page_items enable row level security;

create policy "org isolation" on public.team_pages
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));
create policy "org isolation" on public.team_page_items
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

create policy "Group members read a team's About" on public.team_pages
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_read_team_page(team_id));
create policy "Group members read a team's links and PDFs" on public.team_page_items
  for select to authenticated
  using (org_id = (select public.app_request_org_id()) and public.can_read_team_page(team_id));

revoke all on public.team_pages, public.team_page_items from anon, authenticated;
grant select on public.team_pages, public.team_page_items to authenticated;

-- ── Changing the page ───────────────────────────────────────────────────────
-- Every change takes the team's row first, so two at once run one after the
-- other: that is what holds the limit of 10 and keeps each item in a reorder.
create function public.team_page_lock(_team_id uuid) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = auth.uid() and p.role <> 'pending';
  perform 1 from public.teams t
  where t.id = _team_id and t.org_id = _org
  for no key update;
  if not found or not public.can_edit_team_page(_team_id) then
    raise exception 'no such team page to change' using errcode = 'TP001';
  end if;
  return _org;
end;
$$;

create function public.team_about_save(_team_id uuid, _about text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := public.team_page_lock(_team_id);
  _text text := pg_catalog.regexp_replace(coalesce(_about, ''), '^\s+|\s+$', '', 'g');
begin
  if _text = '' then
    delete from public.team_pages tp where tp.team_id = _team_id and tp.org_id = _org;
    return;
  end if;
  insert into public.team_pages (team_id, org_id, about)
  values (_team_id, _org, _text)
  on conflict (team_id) do update set about = excluded.about, updated_at = pg_catalog.now();
end;
$$;

create function public.team_link_add(_team_id uuid, _title text, _url text) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := public.team_page_lock(_team_id);
  _count integer;
  _last integer;
  _id uuid;
begin
  select count(*), coalesce(max(i.position), 0) into _count, _last
  from public.team_page_items i
  where i.team_id = _team_id and i.org_id = _org;
  if _count >= 10 then
    raise exception 'the team has 10 files and links' using errcode = 'TP002';
  end if;
  insert into public.team_page_items (org_id, team_id, kind, title, url, position)
  values (_org, _team_id, 'link', pg_catalog.btrim(_title), pg_catalog.btrim(_url), _last + 1)
  returning id into _id;
  return _id;
end;
$$;

create function public.team_item_rename(_item_id uuid, _title text) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _team uuid;
begin
  select i.team_id into _team
  from public.team_page_items i
  where i.id = _item_id and i.org_id = public.app_current_org_id();
  _org := public.team_page_lock(_team);
  update public.team_page_items i
     set title = pg_catalog.btrim(_title)
   where i.id = _item_id and i.org_id = _org and i.team_id = _team;
  -- Another editor deleted it while this waited.
  if not found then
    raise exception 'no such item' using errcode = 'TP001';
  end if;
end;
$$;

create function public.team_items_reorder(_team_id uuid, _ids uuid[]) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := public.team_page_lock(_team_id);
begin
  -- An item the caller's screen did not show yet keeps its place after the rest.
  update public.team_page_items i
     set position = o.place
    from (
      select x.id,
             pg_catalog.row_number() over (
               order by pg_catalog.array_position(_ids, x.id) nulls last, x.position, x.created_at, x.id) as place
      from public.team_page_items x
      where x.team_id = _team_id and x.org_id = _org
    ) o
   where i.id = o.id and i.org_id = _org and i.position is distinct from o.place;
end;
$$;

create function public.team_item_delete(_item_id uuid) returns void
  language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _team uuid;
begin
  select i.team_id into _team
  from public.team_page_items i
  where i.id = _item_id and i.org_id = public.app_current_org_id();
  -- Another editor deleted it first: what this one asked for is done.
  if not found then
    return;
  end if;
  _org := public.team_page_lock(_team);
  delete from public.team_page_items i
  where i.id = _item_id and i.org_id = _org and i.team_id = _team;
end;
$$;

-- Run by the web app's server on the service key, once it has read the stored
-- file and found a PDF. The database cannot read a file's content.
create function public.team_pdf_add(_org_id uuid, _team_id uuid, _item_id uuid, _title text) returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _key text := _org_id::text || '/teams/' || _team_id::text || '/' || _item_id::text || '.pdf';
  _count integer;
  _last integer;
begin
  perform 1 from public.teams t
  where t.id = _team_id and t.org_id = _org_id
  for no key update;
  if not found
    or not exists (
      select 1 from storage.objects o where o.bucket_id = 'team-files' and o.name = _key)
    -- A file on its way out: listed now, it would lose its file at night.
    or exists (
      select 1 from public.storage_cleanup_pending c
      where c.org_id = _org_id and c.bucket = 'team-files' and c.object_key = _key) then
    raise exception 'no such team or file' using errcode = 'TP001';
  end if;
  -- Sent again for a file that is listed already: its editor got no answer the
  -- first time and may have changed the title since.
  update public.team_page_items i
     set title = pg_catalog.btrim(_title)
   where i.id = _item_id and i.org_id = _org_id and i.team_id = _team_id and i.kind = 'pdf';
  if found then
    return;
  end if;
  -- The nightly settle queues an unlisted file after a day and takes no team
  -- lock. A new item takes only a younger file, so the two never pick the same one.
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'team-files' and o.name = _key
      and o.created_at > pg_catalog.now() - interval '23 hours') then
    raise exception 'no such team or file' using errcode = 'TP001';
  end if;
  select count(*), coalesce(max(i.position), 0) into _count, _last
  from public.team_page_items i
  where i.team_id = _team_id and i.org_id = _org_id;
  if _count >= 10 then
    raise exception 'the team has 10 files and links' using errcode = 'TP002';
  end if;
  insert into public.team_page_items (id, org_id, team_id, kind, title, position)
  values (_item_id, _org_id, _team_id, 'pdf', pg_catalog.btrim(_title), _last + 1);
end;
$$;

-- ── The stored PDFs ─────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-files', 'team-files', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

-- A file opens only while an item lists it: an upload whose content was never
-- checked, and a file whose item is deleted, open for nobody.
create function public.can_read_team_file(_name text) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.team_page_items i
    where i.id = public.conversation_id_or_null(pg_catalog.split_part(storage.filename(_name), '.', 1))
      and i.org_id = public.app_current_org_id()
      and i.kind = 'pdf'
      and _name = i.org_id::text || '/teams/' || i.team_id::text || '/' || i.id::text || '.pdf'
      and public.can_read_team_page(i.team_id)
  );
$$;

create function public.can_add_team_file(_name text) returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.teams t
    cross join lateral (
      select public.conversation_id_or_null(pg_catalog.split_part(storage.filename(_name), '.', 1)) as item_id,
             t.org_id::text || '/teams/' || t.id::text || '/' as folder
    ) k
    where t.id = public.conversation_id_or_null((storage.foldername(_name))[3])
      and t.org_id = public.app_current_org_id()
      and _name = k.folder || k.item_id::text || '.pdf'
      and public.can_edit_team_page(t.id)
      and not exists (select 1 from public.team_page_items i where i.id = k.item_id and i.org_id = t.org_id)
      and (select count(*) from public.team_page_items i
            where i.team_id = t.id and i.org_id = t.org_id) < 10
      -- Uploads nobody finished, which the nightly job removes after a day.
      and (select count(*) from storage.objects o
            where o.bucket_id = 'team-files'
              and o.name like k.folder || '%'
              and not exists (
                select 1 from public.team_page_items i
                where i.team_id = t.id and i.org_id = t.org_id and i.kind = 'pdf'
                  and o.name = k.folder || i.id::text || '.pdf')
              and not exists (
                select 1 from public.storage_cleanup_pending c
                where c.org_id = t.org_id and c.bucket = 'team-files' and c.object_key = o.name)) < 10
  );
$$;

-- Keys are <org_id>/teams/<team id>/<item id>.pdf. The restrictive "org
-- isolation" policy on storage.objects already pins the first segment for every
-- bucket; these add the rest. No lint reads them. No update or delete policy: a
-- checked file is never replaced, and goes only through storage_cleanup_pending.
create policy "Group members can open a team's listed PDFs" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'team-files'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'teams'
    and array_length(storage.foldername(name), 1) = 3
    and public.can_read_team_file(name)
  );

create policy "Team page editors can upload a team's PDFs" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'team-files'
    and (storage.foldername(name))[1] = (select public.app_request_org_id())::text
    and (storage.foldername(name))[2] = 'teams'
    and array_length(storage.foldername(name), 1) = 3
    and public.can_add_team_file(name)
  );

-- ── Files nobody can use any more ───────────────────────────────────────────
alter table public.storage_cleanup_pending
  drop constraint storage_cleanup_pending_bucket_check,
  add constraint storage_cleanup_pending_bucket_check
    check (bucket in ('message-photos', 'report-photos', 'event-images', 'team-files'));

comment on table public.storage_cleanup_pending is
  'A stored file nobody can use any more, waiting to be removed from Storage: a message photo, a report photo, an event''s cover photo or a PDF of a team''s page. Written by delete_person() and by the triggers that run when a conversation, a report, an event or a PDF of a team''s page is deleted or an event''s cover photo is changed or removed; a row goes once Storage confirms the file removed, by the web app or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone or replaced by a newer one. Service role only.';

create function public.team_file_queue_cleanup() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  -- From old alone: the team's own row may be going in the same statement.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'team-files', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'team-files'
   and s.name = o.id::text || '/teams/' || old.team_id::text || '/' || old.id::text || '.pdf'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;

create trigger team_page_items_queue_file
  before delete on public.team_page_items
  for each row when (old.kind = 'pdf')
  execute function public.team_file_queue_cleanup();

-- As before, and also each team PDF no item lists: its upload finished and
-- adding it did not. A day old, so one still being added stays.
create or replace function public.storage_cleanup_pending_settle(_org_id uuid) returns integer
  language sql
  set search_path = ''
as $$
  with orphaned as (
    insert into public.storage_cleanup_pending (org_id, bucket, object_key)
    select _org_id, 'report-photos', o.name
    from storage.objects o
    where o.bucket_id = 'report-photos'
      and o.name like _org_id::text || '/reports/%'
      and not exists (
        select 1 from public.reported_messages r
        where r.org_id = _org_id
          and r.id = public.conversation_id_or_null((storage.foldername(o.name))[3])
          and r.reporter_id is not null)
    union all
    select _org_id, 'event-images', o.name
    from storage.objects o
    where o.bucket_id = 'event-images'
      and o.name like _org_id::text || '/events/%'
      and o.created_at < pg_catalog.now() - interval '1 day'
      and not exists (
        select 1 from public.events e
        where e.org_id = _org_id
          and e.id::text = (storage.foldername(o.name))[3]
          and pg_catalog.split_part(e.cover_photo_url, '/event-images/', 2) = o.name)
    union all
    select _org_id, 'team-files', o.name
    from storage.objects o
    where o.bucket_id = 'team-files'
      and o.name like _org_id::text || '/teams/%'
      and o.created_at < pg_catalog.now() - interval '1 day'
      and not exists (
        select 1 from public.team_page_items i
        where i.org_id = _org_id
          and i.kind = 'pdf'
          and o.name = _org_id::text || '/teams/' || i.team_id::text || '/' || i.id::text || '.pdf')
    on conflict (bucket, object_key) do nothing
  ),
  gone as (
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

-- ── Who can open the page and who sees Serving ──────────────────────────────
create function public.team_has_reading(_team_id uuid, _org_id uuid) returns boolean
  language sql stable security invoker set search_path = ''
as $$
  select exists (select 1 from public.team_pages tp where tp.team_id = _team_id and tp.org_id = _org_id)
      or exists (select 1 from public.team_page_items i where i.team_id = _team_id and i.org_id = _org_id);
$$;

create or replace function public.serving_team_access(_group_id uuid)
  returns table (
    team_id uuid,
    signups_on boolean,
    sees_dates boolean,
    can_answer boolean,
    on_team boolean,
    request_asked_at timestamptz,
    can_open boolean
  )
  language sql stable security definer set search_path = ''
as $$
  select t.id,
         f.signups_on,
         f.sees_dates,
         f.can_answer,
         f.on_team,
         f.asked_at,
         f.signups_on or f.on_team or f.edits or t.join_requests_open or f.asked_at is not null
           or public.team_has_reading(t.id, t.org_id)
  from public.teams t
  cross join lateral (
    select coalesce((
             select s.enabled from public.serving_team_settings s
             where s.team_id = t.id and s.org_id = t.org_id), false) as signups_on,
           public.sees_team_dates(t.id) as sees_dates,
           public.can_answer_team_requests(t.id) as can_answer,
           exists (
             select 1 from public.team_members tm
             where tm.team_id = t.id and tm.org_id = t.org_id and tm.profile_id = auth.uid()) as on_team,
           public.is_team_lead(t.id) or public.has_group_permission(t.group_id, 'teams') as edits,
           (select r.created_at from public.team_join_requests r
             where r.team_id = t.id and r.org_id = t.org_id
               and r.profile_id = auth.uid() and r.status = 'pending') as asked_at
  ) f
  where t.group_id = _group_id
    and t.org_id = public.app_current_org_id()
    and public.is_group_member(_group_id);
$$;

create or replace function public.serving_menu_groups() returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  select gm.group_id
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.profile_id = auth.uid()
    and gm.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    and (
      public.has_group_permission(gm.group_id, 'teams')
      or exists (
        select 1 from public.teams t
        where t.group_id = gm.group_id and t.org_id = gm.org_id
          and (
            t.join_requests_open
            or public.team_has_reading(t.id, t.org_id)
            or exists (
              select 1 from public.team_members tm
              where tm.team_id = t.id and tm.org_id = t.org_id and tm.profile_id = gm.profile_id)
            or exists (
              select 1 from public.team_join_requests r
              where r.team_id = t.id and r.org_id = t.org_id
                and r.profile_id = gm.profile_id and r.status = 'pending')
          ))
    );
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.team_page_lock(uuid) from public, anon, authenticated;
revoke execute on function public.team_file_queue_cleanup() from public, anon, authenticated;
revoke execute on function public.team_has_reading(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.team_pdf_add(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.team_pdf_add(uuid, uuid, uuid, text) to service_role;

revoke execute on function public.can_read_team_page(uuid) from public, anon;
revoke execute on function public.can_edit_team_page(uuid) from public, anon;
revoke execute on function public.can_read_team_file(text) from public, anon;
revoke execute on function public.can_add_team_file(text) from public, anon;
revoke execute on function public.team_about_save(uuid, text) from public, anon;
revoke execute on function public.team_link_add(uuid, text, text) from public, anon;
revoke execute on function public.team_item_rename(uuid, text) from public, anon;
revoke execute on function public.team_items_reorder(uuid, uuid[]) from public, anon;
revoke execute on function public.team_item_delete(uuid) from public, anon;
grant execute on function public.can_read_team_page(uuid) to authenticated;
grant execute on function public.can_edit_team_page(uuid) to authenticated;
grant execute on function public.can_read_team_file(text) to authenticated;
grant execute on function public.can_add_team_file(text) to authenticated;
grant execute on function public.team_about_save(uuid, text) to authenticated;
grant execute on function public.team_link_add(uuid, text, text) to authenticated;
grant execute on function public.team_item_rename(uuid, text) to authenticated;
grant execute on function public.team_items_reorder(uuid, uuid[]) to authenticated;
grant execute on function public.team_item_delete(uuid) to authenticated;

-- ── What each function is for ───────────────────────────────────────────────
comment on function public.can_read_team_page(uuid) is
  'True when the caller (auth.uid()) can read the team''s About, links and PDFs: an approved member of the group the team is in now. False for a team of another church. Org resolved from auth.uid().';
comment on function public.can_edit_team_page(uuid) is
  'True when the caller (auth.uid()) can change the team''s About, links and PDFs: a lead of the team, or someone with the teams permission in its group (leaders included). Nothing for a church admin by that role. Org resolved from auth.uid().';
comment on function public.team_page_lock(uuid) is
  'Takes the team''s row until the end of the transaction and returns its org, or raises TP001 when there is no such team in the caller''s org or the caller cannot change its page. Tenant anchor: auth.uid()''s own profile, not pending. Not for clients: the functions that change a page start with it.';
comment on function public.team_about_save(uuid, text) is
  'Saves the team''s About, trimmed; blank text clears it. The last save wins. TP001 when the caller cannot change the page; over 5,000 characters is a check violation. Tenant anchor: team_page_lock().';
comment on function public.team_link_add(uuid, text, text) is
  'Adds a link at the end of the team''s list and returns its id. TP001 when the caller cannot change the page, TP002 when the team has 10 items. Tenant anchor: team_page_lock().';
comment on function public.team_item_rename(uuid, text) is
  'Changes the title of a link or a PDF and nothing else. TP001 when the item is gone or the caller cannot change its team''s page. Tenant anchor: team_page_lock(); the item must be in that org.';
comment on function public.team_items_reorder(uuid, uuid[]) is
  'Puts the team''s links and PDFs in the order given. One not named keeps its order after the rest, and an unknown id is ignored, so none is lost. TP001 when the caller cannot change the page. Tenant anchor: team_page_lock().';
comment on function public.team_item_delete(uuid) is
  'Deletes a link or a PDF; its file is queued by the trigger. One that is gone, or of another church, is no error and changes nothing. TP001 when the caller cannot change its team''s page. Tenant anchor: team_page_lock(); the item must be in that org.';
comment on function public.team_pdf_add(uuid, uuid, uuid, text) is
  'Lists a stored PDF at the end of the team''s list, after the web app''s server has read the file and checked its content. TP001 when there is no such team or file, the file waits to be removed, or a file not yet listed is 23 hours old or more; TP002 when the team has 10 items. A repeat lists nothing twice and sets the title it was sent with. Tenant anchor: _org_id, matched on every row and in the file''s key. service_role only; the caller checks can_edit_team_page() first.';
comment on function public.can_read_team_file(text) is
  'The read policy''s rule for the team-files bucket: an item lists a PDF under exactly this key, and the caller can read its team''s page. Org resolved from auth.uid().';
comment on function public.can_add_team_file(text) is
  'The upload policy''s rule for the team-files bucket: the key is <org_id>/teams/<team id>/<new item id>.pdf, the caller can change that team''s page, the team has fewer than 10 items, and fewer than 10 of its files wait unlisted. Org resolved from auth.uid().';
comment on function public.team_file_queue_cleanup() is
  'Trigger on team_page_items: before a PDF''s row is deleted, on its own or with its team or group, lists its file in storage_cleanup_pending, unless the church itself is being deleted. Tenant anchor: the row''s own org_id, which is also the key prefix.';
comment on function public.team_has_reading(uuid, uuid) is
  'True when the team has an About, a link or a PDF. Called only by serving_team_access() and serving_menu_groups(), with the org of the team''s own row.';
comment on function public.storage_cleanup_pending_settle(uuid) is
  'Queues each of the church''s stored report photos whose report is gone or has no reporter, and each stored event photo or team PDF over a day old that no event or item names, then deletes the church''s storage_cleanup_pending rows whose file is no longer stored, or was stored again after the row was written, and returns how many it deleted. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it for every church, suspended ones included, with an org id from its organizations row.';
comment on function public.serving_team_access(uuid) is
  'One row for each team of a group the caller is an approved member of: whether sign-ups are on, whether the caller sees its dates, can answer its requests, is on it, when their own waiting request was made, and whether they can open its page. The page opens when sign-ups are on, the caller is on the team or can edit it, the team takes requests or has something to read (an About, a link or a PDF), or their own request waits. Org resolved from auth.uid(); no rows for anyone else.';
comment on function public.serving_menu_groups() is
  'The caller''s groups whose menu shows Serving: they hold the teams permission there (leaders included), are on one of its teams, one of its teams takes requests or has something to read, or a request of theirs waits. Org and caller resolved from auth.uid().';
