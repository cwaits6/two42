-- A key the client makes for each person a member lists during first-time
-- setup. Setup's save can be sent twice when its response is lost; the unique
-- index lets the second insert of the same person be refused as a duplicate
-- (`on conflict … do nothing`) instead of adding them again.
--
-- The key is scoped to the org and the household, so it can never collide
-- with a row in another household or church. NULLs are distinct: every
-- existing row, and every write that sends no key, is unaffected.

alter table public.family_members add column setup_key uuid;

create unique index family_members_setup_key_unique
  on public.family_members (org_id, family_id, setup_key);

comment on column public.family_members.setup_key is
  'Client-made key, set only for people added in first-time setup. Unique per household, so a repeated save adds each person once.';
