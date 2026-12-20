-- A work email, a website, social profiles and how to say a name on profiles.
-- Additive and nullable. Both apps write profiles directly, so the checks here
-- are the server-side validation.

-- Both functions are pure and run as the caller, so they keep the default
-- execute grant: a check constraint and the view need them for every role.

-- Usernames only, never links: the link is rebuilt from the username on every
-- read, so an entry can never point off its service's own domain. Patterns are
-- mirrored in lib/profile/socialProfiles.ts and its iPhone copy.
create function public.social_profiles_valid(_profiles jsonb)
  returns boolean
  language sql
  immutable
  strict
  set search_path = ''
as $$
  select jsonb_typeof(_profiles) = 'object'
    and exists (select 1 from jsonb_each(_profiles))
    and not exists (
      select 1
        from jsonb_each(_profiles) e
       where jsonb_typeof(e.value) <> 'string'
          or not coalesce(e.value #>> '{}' ~ case e.key
                when 'facebook'  then '^(?!\.\.?$)[A-Za-z0-9.]{1,50}$'
                when 'instagram' then '^(?!\.\.?$)[A-Za-z0-9._]{1,30}$'
                when 'linkedin'  then '^[A-Za-z0-9_-]{2,100}$'
                when 'x'         then '^[A-Za-z0-9_]{1,15}$'
                when 'youtube'   then '^[A-Za-z0-9._-]{3,30}$'
                when 'tiktok'    then '^[A-Za-z0-9._]{2,24}$'
                when 'threads'   then '^[A-Za-z0-9._]{1,30}$'
                when 'snapchat'  then '^[A-Za-z0-9._-]{3,15}$'
                when 'pinterest' then '^[A-Za-z0-9_]{3,30}$'
              end, false)
    );
$$;

-- The service's own spelling and canonical link, in the fixed list order.
create function public.social_profile_links(_profiles jsonb)
  returns jsonb
  language sql
  immutable
  set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'service', s.service,
      'name', s.name,
      'username', _profiles ->> s.service,
      'url', s.prefix || (_profiles ->> s.service)
    ) order by s.ord), '[]'::jsonb)
    from (values
      (1, 'facebook',  'Facebook',  'https://www.facebook.com/'),
      (2, 'instagram', 'Instagram', 'https://www.instagram.com/'),
      (3, 'linkedin',  'LinkedIn',  'https://www.linkedin.com/in/'),
      (4, 'x',         'X',         'https://x.com/'),
      (5, 'youtube',   'YouTube',   'https://www.youtube.com/@'),
      (6, 'tiktok',    'TikTok',    'https://www.tiktok.com/@'),
      (7, 'threads',   'Threads',   'https://www.threads.com/@'),
      (8, 'snapchat',  'Snapchat',  'https://www.snapchat.com/add/'),
      (9, 'pinterest', 'Pinterest', 'https://www.pinterest.com/')
    ) as s(ord, service, name, prefix)
   where jsonb_typeof(_profiles) = 'object'
     and jsonb_typeof(_profiles -> s.service) = 'string';
$$;

alter table public.profiles
  add column phonetic_first_name text
    constraint profiles_phonetic_first_name_check
      check (char_length(phonetic_first_name) between 1 and 100 and phonetic_first_name = btrim(phonetic_first_name)),
  add column phonetic_last_name text
    constraint profiles_phonetic_last_name_check
      check (char_length(phonetic_last_name) between 1 and 100 and phonetic_last_name = btrim(phonetic_last_name)),
  add column work_email text
    constraint profiles_work_email_check
      check (char_length(work_email) <= 254 and work_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  add column website_url text
    constraint profiles_website_url_check
      check (char_length(website_url) <= 500
        and website_url ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'
        and coalesce(substring(website_url from '^https://[^/?#:]+:([0-9]+)')::int, 0) <= 65535),
  add column website_kind text
    constraint profiles_website_kind_check
      check (website_kind in ('website', 'business')),
  add column social_profiles jsonb
    constraint profiles_social_profiles_check
      check (public.social_profiles_valid(social_profiles)),
  add constraint profiles_website_kind_needs_url_check
    check (website_kind is null or website_url is not null);

comment on column public.profiles.phonetic_first_name is
  'How to say the first name, written as it sounds. Shown under the name in the directory; a saved contact''s phonetic first name.';
comment on column public.profiles.phonetic_last_name is
  'How to say the last name, written as it sounds. Shown under the name in the directory; a saved contact''s phonetic last name.';
comment on column public.profiles.work_email is
  'A work address the person chose to show in the directory. Unlike email, it is not a sign-in address and is not hidden.';
comment on column public.profiles.website_url is
  'One https link the person chose to show in the directory.';
comment on column public.profiles.website_kind is
  'The word shown with website_url: website (also when null) or business.';
comment on column public.profiles.social_profiles is
  'Service to username, one per service, keys from the fixed list in social_profiles_valid(). Never a link: read it through social_profile_links(), which builds the canonical link.';

-- SELECT on profiles is granted per column, and ADD COLUMN grants nothing.
grant select (phonetic_first_name, phonetic_last_name, work_email, website_url, website_kind, social_profiles)
  on public.profiles to anon, authenticated;

-- Appended after has_login, so existing columns keep their positions and grants.
create or replace view public.profiles_directory
  with (security_invoker = true)
as
select
  p.id,
  p.first_name,
  p.last_name,
  p.preferred_name,
  p.avatar_url,
  p.role,
  p.relationship,
  p.bio,
  p.family_id,
  p.created_at,
  public.profile_directory_email(p.id) as email,
  p.phone_mobile,
  p.phone_home,
  p.phone_work,
  p.address_line1,
  p.address_line2,
  p.city,
  p.state,
  p.postal_code,
  p.birth_month,
  p.birth_day,
  p.birth_year,
  p.anniversary,
  p.occupation,
  p.employer,
  coalesce(
    jsonb_agg(jsonb_build_object('id', mg.id, 'name', mg.name, 'color', mg.color, 'icon', mg.icon) order by mg.display_order)
      filter (where mg.id is not null),
    '[]'::jsonb
  ) as groups,
  p.org_id,
  p.suffix,
  p.gender,
  p.has_login,
  p.phonetic_first_name,
  p.phonetic_last_name,
  p.work_email,
  p.website_url,
  p.website_kind,
  public.social_profile_links(p.social_profiles) as social_profiles
from public.profiles p
left join public.team_members pg on p.id = pg.profile_id and pg.org_id = p.org_id
left join public.teams mg on pg.team_id = mg.id and mg.org_id = p.org_id
where p.is_unlisted = false
  and p.role = any (array['member'::text, 'admin'::text])
  and p.org_id = (select public.app_request_org_id())
group by p.id;
