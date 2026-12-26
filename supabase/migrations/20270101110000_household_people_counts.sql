-- How many people each household has, for the printed contact list. A
-- household photo may show someone the reader can't see: a person hidden from
-- the directory, pending, or outside the reader's groups. The list prints the
-- photo only when this count matches the household's people on the list, so
-- the count must include people the reader's own reads leave out.
--
-- Additive: a new function nothing installed calls.

create function public.household_people_counts(_family_ids uuid[])
  returns table (family_id uuid, people integer)
  language sql stable security definer set search_path = ''
as $$
  select f.id,
    (select count(*)::integer from public.profiles p
      where p.family_id = f.id and p.org_id = f.org_id)
  from public.family_units f
  where f.id = any (_family_ids)
    and f.org_id = public.app_request_org_id()
    and public.household_visible(
          f.id,
          public.is_admin(),
          public.is_member(),
          public.current_family_id(),
          public.org_directory_visible(),
          public.unlisted_household_ids());
$$;

revoke execute on function public.household_people_counts(uuid[]) from public, anon;
grant execute on function public.household_people_counts(uuid[]) to authenticated;

comment on function public.household_people_counts(uuid[]) is
  'How many people with a profile each of the given households has, whatever their role, hide setting or groups: only a number, never a name or an id the caller did not send. Answers only for a household the caller can already read, by the family_units policy''s own test. Org resolved from auth.uid() only; the parameter only narrows.';
