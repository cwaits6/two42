-- A person whose household changes is copied in full at the next refresh,
-- whichever way it changed.
--
-- The anniversary is the household's and is copied only through a person who
-- is in a household when their copy runs, so someone already copied would
-- otherwise never bring in the anniversary of the household they moved to.
-- Confirming a household and the routes that put someone with no household
-- into one asked for that full copy themselves. A church admin changing a
-- person's household, a person choosing or adding one in profile setup, and a
-- household being deleted write profiles.family_id as the signed-in person or
-- through a foreign key, where nothing could ask. The trigger asks for every
-- one of them, in the same transaction as the change.
--
-- Nothing about the anniversary needs undoing: its source belongs to the
-- household, so the mover brings none, records_anniversary_unlinked() drops
-- the source of a household whose last linked spouse left, and the new
-- household's own source decides whether the copy may write its date.
--
-- SECURITY DEFINER because the signed-in person cannot write
-- records_person_state. The org is the changed profile row's own, and only
-- that person's row is written.
create function public.records_household_changed()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  update public.records_person_state set copied_at = null
   where org_id = new.org_id and profile_id = new.id and copied_at is not null;
  return null;
end;
$$;

revoke execute on function public.records_household_changed() from public, anon, authenticated;

create trigger records_household_changed
  after update of family_id on public.profiles
  for each row
  when (old.family_id is distinct from new.family_id)
  execute function public.records_household_changed();
