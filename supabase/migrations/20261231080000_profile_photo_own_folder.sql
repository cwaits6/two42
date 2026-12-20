-- A stored photo address must point into the row's own storage folder:
-- profiles.avatar_url under <org_id>/profiles/<id>/, family_units.photo_url
-- under <org_id>/families/<id>/, family_members.avatar_url under
-- <org_id>/family-members/<id>/. Without this a member could point their
-- profile at another member's stored photo and show it as their own.
--
-- Triggers check only a changed value, so a row already holding an older key
-- shape stays as it is and stays readable; writing it anew must use the
-- current layout. They fire for every writer: the request client, the
-- service role and SECURITY DEFINER functions such as records_apply_copy().

-- The address is the full public URL getPublicUrl() returns. The pattern is
-- anchored on the whole string, with a host that holds no "/", so the first
-- /storage/v1/object/public/ match the readers parse is the one checked, and
-- the file is a single segment that is not "." or "..".
create or replace function public.photo_url_in_folder(_url text, _org uuid, _kind text, _id uuid)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select _url is null
    or (
      _org is not null and _id is not null
      and _url ~ (
        '^https?://[^/?#]+/storage/v1/object/public/avatars/'
        || _org::text || '/' || _kind || '/' || _id::text
        || '/[A-Za-z0-9._-]+$'
      )
      and _url !~ '/\.{1,2}$'
    );
$$;

comment on function public.photo_url_in_folder(text, uuid, text, uuid) is
  'True when a stored photo address is null or a public avatars URL under <org>/<kind>/<id>/ with one plain file segment.';

revoke execute on function public.photo_url_in_folder(text, uuid, text, uuid) from public, anon;
grant execute on function public.photo_url_in_folder(text, uuid, text, uuid) to authenticated, service_role;

create or replace function public.profiles_photo_own_folder()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_url is not null
     and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
     and not public.photo_url_in_folder(new.avatar_url, new.org_id, 'profiles', new.id) then
    raise exception 'A profile photo must be stored in that person''s own folder.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

comment on function public.profiles_photo_own_folder() is
  'Refuses a new profiles.avatar_url outside <org_id>/profiles/<id>/. Unchanged values are not checked.';

create or replace function public.family_units_photo_own_folder()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.photo_url is not null
     and (tg_op = 'INSERT' or new.photo_url is distinct from old.photo_url)
     and not public.photo_url_in_folder(new.photo_url, new.org_id, 'families', new.id) then
    raise exception 'A household photo must be stored in that household''s own folder.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

comment on function public.family_units_photo_own_folder() is
  'Refuses a new family_units.photo_url outside <org_id>/families/<id>/. Unchanged values are not checked.';

create or replace function public.family_members_photo_own_folder()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_url is not null
     and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
     and not public.photo_url_in_folder(new.avatar_url, new.org_id, 'family-members', new.id) then
    raise exception 'A household member''s photo must be stored in their own folder.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

comment on function public.family_members_photo_own_folder() is
  'Refuses a new family_members.avatar_url outside <org_id>/family-members/<id>/. Unchanged values are not checked.';

revoke execute on function public.profiles_photo_own_folder() from public, anon;
revoke execute on function public.family_units_photo_own_folder() from public, anon;
revoke execute on function public.family_members_photo_own_folder() from public, anon;

drop trigger if exists profiles_photo_own_folder on public.profiles;
create trigger profiles_photo_own_folder
  before insert or update of avatar_url on public.profiles
  for each row execute function public.profiles_photo_own_folder();

drop trigger if exists family_units_photo_own_folder on public.family_units;
create trigger family_units_photo_own_folder
  before insert or update of photo_url on public.family_units
  for each row execute function public.family_units_photo_own_folder();

drop trigger if exists family_members_photo_own_folder on public.family_members;
create trigger family_members_photo_own_folder
  before insert or update of avatar_url on public.family_members
  for each row execute function public.family_members_photo_own_folder();
