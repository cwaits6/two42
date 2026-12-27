-- An event's cover photo: the stored file's address, its shape and an optional
-- description. They sit on the event's own row only; a date of a repeating
-- event that was saved on its own shows its event's photo.
--
-- Who reads and who writes them is what the policies on events and on
-- storage.objects already say. What is new is the end of a file: a trigger
-- lists each file an event stops using in storage_cleanup_pending, in the
-- transaction that stops using it, so a failed removal is retried at night.

alter table public.events
  add column cover_photo_url text,
  add column cover_photo_shape text
    constraint events_cover_photo_shape_check check (cover_photo_shape in ('wide', 'card')),
  add column cover_photo_description text
    constraint events_cover_photo_description_check
      check (char_length(cover_photo_description) <= 300 and cover_photo_description ~ '\S'),
  add constraint events_cover_photo_whole check (
    (cover_photo_url is null) = (cover_photo_shape is null)
    and (cover_photo_description is null or cover_photo_url is not null)),
  add constraint events_cover_photo_on_root check (
    series_id is null or num_nonnulls(cover_photo_url, cover_photo_shape, cover_photo_description) = 0),
  -- The clean-up below removes whatever file this names, so it can only name
  -- one in the event's own folder.
  add constraint events_cover_photo_own_folder check (
    cover_photo_url ~ ('^https?://[^/?#]{1,255}/storage/v1/object/public/event-images/'
      || org_id::text || '/events/' || id::text || '/[A-Za-z0-9_-]{1,64}\.jpg$'));

comment on column public.events.cover_photo_url is
  'The cover photo as the public-address string of a file in the private event-images bucket, <org_id>/events/<event id>/<random name>.jpg. Never fetched directly: a client signs the key in it. Null with no cover photo, and always null on the row of one date of a repeating event, which shows its event''s photo.';
comment on column public.events.cover_photo_shape is
  'The shape the cover photo was cropped to: wide is 16 by 9, card is 5 by 7 and upright. Set and cleared with cover_photo_url.';
comment on column public.events.cover_photo_description is
  'What the cover photo shows, for people who use a screen reader; at most 300 characters. Null when the host wrote none. Cleared with the photo.';

-- ── Files nobody can use any more ───────────────────────────────────────────
alter table public.storage_cleanup_pending
  drop constraint storage_cleanup_pending_bucket_check,
  add constraint storage_cleanup_pending_bucket_check
    check (bucket in ('message-photos', 'report-photos', 'event-images'));

comment on table public.storage_cleanup_pending is
  'A stored file nobody can use any more, waiting to be removed from Storage: a message photo, a report photo or an event''s cover photo. Written by delete_person() and by the triggers that run when a conversation, a report or an event is deleted or an event''s cover photo is changed or removed; a row goes once Storage confirms the file removed, by the web app or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone or replaced by a newer one. Service role only.';

create function public.event_photo_queue_cleanup() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Only the file this event named. Another host's new photo may be in the
    -- folder already, uploaded and not yet saved on the event.
    insert into public.storage_cleanup_pending (org_id, bucket, object_key)
    select o.id, 'event-images', s.name
    from public.organizations o
    join storage.objects s
      on s.bucket_id = 'event-images'
     and s.name = pg_catalog.split_part(old.cover_photo_url, '/event-images/', 2)
     and s.name like o.id::text || '/events/' || old.id::text || '/%'
    where o.id = old.org_id
    on conflict (bucket, object_key) do nothing;
    return null;
  end if;

  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'event-images', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'event-images'
   and s.name like o.id::text || '/events/' || old.id::text || '/%'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;

comment on function public.event_photo_queue_cleanup() is
  'Trigger on events: lists the file a changed or removed cover photo leaves behind, or every file under <org_id>/events/<event id>/ before the event is deleted, in storage_cleanup_pending, unless the church itself is being deleted. Never runs for the row of one date. Tenant anchor: the event row''s own org_id, which is also the key prefix.';

revoke execute on function public.event_photo_queue_cleanup() from public, anon, authenticated;

create trigger events_queue_changed_photo
  after update of cover_photo_url on public.events
  for each row when (old.cover_photo_url is not null and old.cover_photo_url is distinct from new.cover_photo_url)
  execute function public.event_photo_queue_cleanup();
create trigger events_queue_photos_on_delete
  before delete on public.events
  for each row when (old.series_id is null)
  execute function public.event_photo_queue_cleanup();

-- As before, and also each event photo no event names: its upload finished and
-- saving it on the event did not. A day old, so one still being saved stays.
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

comment on function public.storage_cleanup_pending_settle(uuid) is
  'Queues each of the church''s stored report photos whose report is gone or has no reporter, and each stored event photo over a day old that no event names, then deletes the church''s storage_cleanup_pending rows whose file is no longer stored, or was stored again after the row was written, and returns how many it deleted. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it for every church, suspended ones included, with an org id from its organizations row.';
