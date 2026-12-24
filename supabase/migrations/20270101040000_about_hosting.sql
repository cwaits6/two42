alter table public.group_settings
  add column supper_about_hosting text,
  add constraint group_settings_supper_about_hosting_check check (char_length(supper_about_hosting) <= 2000);

comment on column public.group_settings.supper_about_hosting is
  'What hosting a supper means, written by a leader for the group''s members. Null shows nothing. Kept while the Supper club is off.';
