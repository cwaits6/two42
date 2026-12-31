-- Family links: "this person is a parent of that person", between two people in
-- different households, with the request one side makes and the other accepts.
--
-- Additive: no table, column or function goes or changes its meaning. The four
-- tables are closed to every client role. What a caller may know depends on who
-- they are, and a request that was declined, or that a block holds, must read to
-- the person who made it as one that waits; a row policy cannot hide one column
-- from one of two readers, so every read goes through a function that never
-- returns it.

-- ── The person's two choices ────────────────────────────────────────────────
alter table public.notification_choices
  add column push_family_requests boolean not null default true,
  add column email_family_requests boolean not null default true;

comment on column public.notification_choices.push_family_requests is
  'Push for the two notices about family links: someone added the person as a parent or a child, or accepted the person''s own request. On every phone of the person. Nothing mirrors it, and register_push_device() never writes it.';
comment on column public.notification_choices.email_family_requests is
  'Email for the notice that someone added the person as a parent or a child, sent only when no push reached the person. The notice of an accepted request never goes by email.';

grant update (push_family_requests, email_family_requests) on public.notification_choices to authenticated;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.family_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  parent_id uuid not null,
  child_id uuid not null,
  created_at timestamptz not null default now(),
  constraint family_links_id_org_unique unique (id, org_id),
  constraint family_links_two_people check (parent_id <> child_id),
  constraint family_links_parent_fkey
    foreign key (parent_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint family_links_child_fkey
    foreign key (child_id, org_id) references public.profiles (id, org_id) on delete cascade
);
-- One link between two people, so neither can be the other's parent and child.
create unique index family_links_pair_key
  on public.family_links (org_id, least(parent_id, child_id), greatest(parent_id, child_id));
create index family_links_parent_idx on public.family_links (parent_id, org_id);
create index family_links_child_idx on public.family_links (child_id, org_id);

comment on table public.family_links is
  'parent_id is a parent of child_id, accepted by both. Two people who come to share a household keep their row, and entries leave it out while they do. Changes nothing about a household. Kept until either person or a church admin removes it, or either person is deleted. No client role reads or writes it: visible_family_links(), my_family() and admin_person_family() decide who sees it.';

create table public.family_link_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  asker_id uuid not null,
  asked_id uuid not null,
  asked_is text not null
    constraint family_link_requests_asked_is_check check (asked_is in ('parent', 'child')),
  reach text not null default 'shown'
    constraint family_link_requests_reach_check check (reach in ('shown', 'declined', 'held')),
  created_at timestamptz not null default now(),
  constraint family_link_requests_id_org_unique unique (id, org_id),
  constraint family_link_requests_once_key unique (asker_id, asked_id),
  constraint family_link_requests_two_people check (asker_id <> asked_id),
  constraint family_link_requests_asker_fkey
    foreign key (asker_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint family_link_requests_asked_fkey
    foreign key (asked_id, org_id) references public.profiles (id, org_id) on delete cascade
);
create index family_link_requests_org_id_idx on public.family_link_requests (org_id);
create index family_link_requests_asker_idx on public.family_link_requests (asker_id, org_id);
create index family_link_requests_asked_idx on public.family_link_requests (asked_id, org_id);

comment on table public.family_link_requests is
  'A family link asker_id asked for and asked_id has not accepted. Deleted when it is accepted or cancelled, or when either person is deleted. No client role reads or writes it.';
comment on column public.family_link_requests.asked_is is
  'What the person asked is to the asker: their parent or their child.';
comment on column public.family_link_requests.reach is
  'shown: the person asked can see and answer it. declined: they declined it. held: they never see it, because they declined or blocked the asker before. No function returns this to the asker or lets an answer of theirs differ by it: they are told only that the request waits.';

create table public.family_link_declines (
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  asker_id uuid not null,
  decliner_id uuid not null,
  created_at timestamptz not null default now(),
  constraint family_link_declines_pkey primary key (asker_id, decliner_id),
  constraint family_link_declines_two_people check (asker_id <> decliner_id),
  constraint family_link_declines_asker_fkey
    foreign key (asker_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint family_link_declines_decliner_fkey
    foreign key (decliner_id, org_id) references public.profiles (id, org_id) on delete cascade
);
create index family_link_declines_org_id_idx on public.family_link_declines (org_id);
create index family_link_declines_asker_idx on public.family_link_declines (asker_id, org_id);
create index family_link_declines_decliner_idx on public.family_link_declines (decliner_id, org_id);

comment on table public.family_link_declines is
  'decliner_id declined a family link asker_id asked for, so no later request of the asker reaches them. Outlives a cancelled request; deleted when the two are linked or either person is deleted. No client role reads or writes it.';

create table public.family_link_notices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null default public.app_current_org_id()
    references public.organizations (id) on delete cascade,
  kind text not null
    constraint family_link_notices_kind_check check (kind in ('asked', 'accepted')),
  recipient_id uuid not null,
  subject_id uuid not null,
  request_id uuid,
  link_id uuid,
  state text not null default 'due'
    constraint family_link_notices_state_check
      check (state in ('due', 'pushing', 'pushed', 'no_push', 'waiting', 'emailed', 'none')),
  claimed_at timestamptz,
  email_after timestamptz,
  created_at timestamptz not null default now(),
  constraint family_link_notices_about_check
    check (case kind when 'asked' then request_id is not null and link_id is null
                     else link_id is not null and request_id is null end),
  constraint family_link_notices_request_key unique (request_id),
  constraint family_link_notices_link_key unique (link_id),
  constraint family_link_notices_request_fkey
    foreign key (request_id, org_id) references public.family_link_requests (id, org_id) on delete cascade,
  constraint family_link_notices_link_fkey
    foreign key (link_id, org_id) references public.family_links (id, org_id) on delete cascade,
  constraint family_link_notices_recipient_fkey
    foreign key (recipient_id, org_id) references public.profiles (id, org_id) on delete cascade,
  constraint family_link_notices_subject_fkey
    foreign key (subject_id, org_id) references public.profiles (id, org_id) on delete cascade
);
create index family_link_notices_org_id_idx on public.family_link_notices (org_id, created_at);
create index family_link_notices_request_idx on public.family_link_notices (request_id, org_id);
create index family_link_notices_link_idx on public.family_link_notices (link_id, org_id);
create index family_link_notices_recipient_idx on public.family_link_notices (recipient_id, org_id);
create index family_link_notices_subject_idx on public.family_link_notices (subject_id, org_id);

comment on table public.family_link_notices is
  'One notice owed to recipient_id about subject_id. asked: subject_id asked for a family link, one push or email. accepted: subject_id accepted the recipient''s request, a push only. Written with the request or the link it is about, sent and settled by send-announcement-pushes on the service key, and gone with that row. No client role reads or writes it.';
comment on column public.family_link_notices.state is
  'due: nothing tried yet. pushing: written just before a push goes, so a firing that stops there never pushes again. pushed and emailed: it went. no_push: a push reached nobody or its result is unknown, so only the email is left, and only asked has one. waiting: the email waits for the daily limit, until email_after. none: nothing is left to send.';
comment on column public.family_link_notices.claimed_at is
  'Set while a firing is working on the row; a claim older than 10 minutes is taken again.';

alter table public.family_links enable row level security;
alter table public.family_link_requests enable row level security;
alter table public.family_link_declines enable row level security;
alter table public.family_link_notices enable row level security;

create policy "org isolation" on public.family_links
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));
create policy "org isolation" on public.family_link_requests
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));
create policy "org isolation" on public.family_link_declines
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));
create policy "org isolation" on public.family_link_notices
  as restrictive for all to anon, authenticated
  using      (org_id = (select public.app_request_org_id()))
  with check (org_id = (select public.app_request_org_id()));

revoke all on public.family_links from anon, authenticated;
revoke all on public.family_link_requests from anon, authenticated;
revoke all on public.family_link_declines from anon, authenticated;
revoke all on public.family_link_notices from anon, authenticated;

-- ── Who the caller sees, and whom they may ask ──────────────────────────────
-- The arms of the read policy on profiles, and with _by_name the people
-- hidden_group_people() names as well. A change to either belongs here too.
create function public.family_people_seen(_by_name boolean) returns setof uuid
  language sql stable security definer set search_path = ''
as $$
  with me as (
    select p.id, p.org_id, p.role, p.family_id
    from public.profiles p
    where p.id = auth.uid() and p.role in ('member', 'admin')
  ),
  in_my_groups as (
    select theirs.profile_id
    from me
    join public.group_members mine on mine.profile_id = me.id and mine.org_id = me.org_id
    join public.group_members theirs on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id
  )
  select p.id
  from me
  join public.profiles p on p.org_id = me.org_id
  where p.role in ('member', 'admin')
    and (
      p.id = me.id
      or me.role = 'admin'
      or p.family_id = me.family_id
      or (not p.is_unlisted and (select public.org_directory_visible()))
      or ((_by_name or not p.is_unlisted) and p.id in (select g.profile_id from in_my_groups g))
    );
$$;

-- Never reads a block the other person made, or a decline.
create function public.family_link_refusal(_org uuid, _asker uuid, _asked uuid) returns text
  language sql stable security definer set search_path = ''
as $$
  select case
    when exists (
      select 1 from public.family_links l
      where l.org_id = _org
        and least(l.parent_id, l.child_id) = least(_asker, _asked)
        and greatest(l.parent_id, l.child_id) = greatest(_asker, _asked)) then 'family'
    when exists (
      select 1 from public.profiles a
      join public.profiles b on b.org_id = a.org_id and b.family_id = a.family_id
      where a.id = _asker and a.org_id = _org and b.id = _asked) then 'household'
    when exists (
      select 1 from public.family_link_requests r
      where r.org_id = _org and r.asker_id = _asker and r.asked_id = _asked) then 'asked'
    when exists (
      select 1 from public.blocked_people b
      where b.org_id = _org and b.blocker_id = _asker and b.blocked_id = _asked) then 'blocked'
  end;
$$;

create function public.my_family_refusal(_person_id uuid) returns text
  language sql stable security definer set search_path = ''
as $$
  select public.family_link_refusal(me.org_id, me.id, _person_id)
  from public.profiles me
  where me.id = auth.uid()
    and _person_id in (select s from public.family_people_seen(true) s);
$$;

-- ── Making a link and a request ─────────────────────────────────────────────
-- Two people's actions on each other settle one at a time.
create function public.family_link_lock(_a uuid, _b uuid) returns void
  language sql volatile security invoker set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'public.family_links:' || least(_a, _b)::text || ':' || greatest(_a, _b)::text, 0));
$$;

create function public.family_link_make(_org uuid, _parent uuid, _child uuid, _asker uuid) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _id uuid;
begin
  insert into public.family_links (org_id, parent_id, child_id)
  values (_org, _parent, _child)
  on conflict (org_id, least(parent_id, child_id), greatest(parent_id, child_id)) do nothing
  returning id into _id;
  delete from public.family_link_requests r
  where r.org_id = _org
    and ((r.asker_id = _parent and r.asked_id = _child) or (r.asker_id = _child and r.asked_id = _parent));
  delete from public.family_link_declines d
  where d.org_id = _org
    and ((d.asker_id = _parent and d.decliner_id = _child) or (d.asker_id = _child and d.decliner_id = _parent));
  if _id is not null then
    insert into public.family_link_notices (org_id, kind, recipient_id, subject_id, link_id)
    select _org, 'accepted', p.id, case when p.id = _parent then _child else _parent end, _id
    from public.profiles p
    where p.id = _asker and p.org_id = _org and p.has_login;
  end if;
end;
$$;

-- The caller checked both people and holds the lock.
create function public.family_link_request(_org uuid, _asker uuid, _asked uuid, _asked_is text) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _theirs public.family_link_requests;
  _held boolean;
  _id uuid;
begin
  select r.* into _theirs
  from public.family_link_requests r
  where r.org_id = _org and r.asker_id = _asked and r.asked_id = _asker;
  -- Each says what the other is, so the same direction reads as two different words.
  if _theirs.id is not null and _theirs.asked_is <> _asked_is then
    perform public.family_link_make(
      _org,
      case _asked_is when 'parent' then _asked else _asker end,
      case _asked_is when 'parent' then _asker else _asked end,
      _asked);
    return;
  end if;

  _held := exists (
      select 1 from public.family_link_declines d
      where d.org_id = _org and d.asker_id = _asker and d.decliner_id = _asked)
    or exists (
      select 1 from public.blocked_people b
      where b.org_id = _org and b.blocker_id = _asked and b.blocked_id = _asker);

  -- A request that reaches nobody must not make theirs vanish: that would tell
  -- them this one was made.
  if _theirs.id is not null and _held then
    update public.family_link_requests r set reach = 'held' where r.id = _theirs.id and r.org_id = _org;
  elsif _theirs.id is not null then
    delete from public.family_link_requests r where r.id = _theirs.id and r.org_id = _org;
  end if;

  insert into public.family_link_requests (org_id, asker_id, asked_id, asked_is, reach)
  values (_org, _asker, _asked, _asked_is, case when _held then 'held' else 'shown' end)
  returning id into _id;
  if not _held then
    insert into public.family_link_notices (org_id, kind, recipient_id, subject_id, request_id)
    select _org, 'asked', p.id, _asker, _id
    from public.profiles p
    where p.id = _asked and p.org_id = _org and p.has_login;
  end if;
end;
$$;

create function public.family_link_refuse(_reason text) returns void
  language plpgsql immutable security invoker set search_path = ''
as $$
begin
  case _reason
    when 'family' then raise exception 'already family' using errcode = 'FL002';
    when 'household' then raise exception 'in the same household' using errcode = 'FL003';
    when 'asked' then raise exception 'already asked' using errcode = 'FL004';
    when 'blocked' then raise exception 'blocked by the asker' using errcode = 'FL005';
    else null;
  end case;
end;
$$;

-- ── What a person does ──────────────────────────────────────────────────────
create function public.family_link_ask(_person_id uuid, _asked_is text) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _org uuid;
begin
  if _asked_is is null or _asked_is not in ('parent', 'child') then
    raise exception 'say parent or child' using errcode = '22023';
  end if;
  select p.org_id into _org
  from public.profiles p
  where p.id = _me and p.role in ('member', 'admin');
  if _org is null or _person_id is null or _person_id = _me
    or _person_id not in (select s from public.family_people_seen(true) s) then
    raise exception 'no such person to ask' using errcode = 'FL001';
  end if;
  perform public.family_link_lock(_me, _person_id);
  perform public.family_link_refuse(public.family_link_refusal(_org, _me, _person_id));
  perform public.family_link_request(_org, _me, _person_id, _asked_is);
end;
$$;

-- Who may answer a request, or null: the person asked, or a church admin for a
-- person without an account. The request is locked by its pair first, then read.
create function public.family_link_request_to_answer(_request_id uuid) returns public.family_link_requests
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me public.profiles;
  _row public.family_link_requests;
begin
  select p.* into _me from public.profiles p where p.id = auth.uid() and p.role in ('member', 'admin');
  select r.* into _row
  from public.family_link_requests r where r.id = _request_id and r.org_id = _me.org_id;
  if _row.id is null then
    return null;
  end if;
  perform public.family_link_lock(_row.asker_id, _row.asked_id);
  select r.* into _row
  from public.family_link_requests r
  join public.profiles asker on asker.id = r.asker_id and asker.org_id = r.org_id
  join public.profiles asked on asked.id = r.asked_id and asked.org_id = r.org_id
  where r.id = _request_id and r.org_id = _me.org_id
    and r.reach = 'shown'
    and asker.role <> 'pending' and asked.role <> 'pending'
    and (asked.id = _me.id or (_me.role = 'admin' and not asked.has_login));
  return _row;
end;
$$;

create function public.family_link_accept(_request_id uuid) returns boolean
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _row public.family_link_requests;
begin
  -- Tenant anchor: the caller's own org_id, matched in family_link_request_to_answer().
  _row := public.family_link_request_to_answer(_request_id);
  if _row.id is null then
    return false;
  end if;
  perform public.family_link_make(
    _row.org_id,
    case _row.asked_is when 'parent' then _row.asked_id else _row.asker_id end,
    case _row.asked_is when 'parent' then _row.asker_id else _row.asked_id end,
    _row.asker_id);
  return true;
end;
$$;

create function public.family_link_decline(_request_id uuid) returns boolean
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _row public.family_link_requests;
begin
  -- Tenant anchor: the caller's own org_id, matched in family_link_request_to_answer().
  _row := public.family_link_request_to_answer(_request_id);
  if _row.id is null then
    return false;
  end if;
  update public.family_link_requests r set reach = 'declined' where r.id = _row.id and r.org_id = _row.org_id;
  insert into public.family_link_declines (org_id, asker_id, decliner_id)
  values (_row.org_id, _row.asker_id, _row.asked_id)
  on conflict (asker_id, decliner_id) do nothing;
  return true;
end;
$$;

create function public.family_link_cancel(_request_id uuid) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me public.profiles;
  _row public.family_link_requests;
begin
  select p.* into _me from public.profiles p where p.id = auth.uid() and p.role in ('member', 'admin');
  select r.* into _row
  from public.family_link_requests r where r.id = _request_id and r.org_id = _me.org_id;
  if _row.id is null then
    return;
  end if;
  perform public.family_link_lock(_row.asker_id, _row.asked_id);
  delete from public.family_link_requests r
  using public.profiles asker
  where r.id = _request_id and r.org_id = _me.org_id
    and asker.id = r.asker_id and asker.org_id = r.org_id
    and (asker.id = _me.id or (_me.role = 'admin' and not asker.has_login));
end;
$$;

create function public.family_link_remove(_link_id uuid) returns void
  language sql volatile security definer set search_path = ''
as $$
  delete from public.family_links l
  using public.profiles me
  where me.id = auth.uid() and me.role in ('member', 'admin')
    and l.id = _link_id and l.org_id = me.org_id
    and (me.role = 'admin' or me.id in (l.parent_id, l.child_id));
$$;

-- ── What a person reads ─────────────────────────────────────────────────────
-- Everything between one person and the others. It returns no reach: got holds
-- only what the person can answer, and sent is every request they made.
create function public.family_rows(_org uuid, _person uuid)
  returns table (kind text, id uuid, person_id uuid, person_is text, created_at timestamptz)
  language sql stable security definer set search_path = ''
as $$
  select 'link', l.id,
         case when l.parent_id = _person then l.child_id else l.parent_id end,
         case when l.parent_id = _person then 'child' else 'parent' end,
         l.created_at
  from public.family_links l
  where l.org_id = _org and _person in (l.parent_id, l.child_id)
  union all
  select 'sent', r.id, r.asked_id, r.asked_is, r.created_at
  from public.family_link_requests r
  where r.org_id = _org and r.asker_id = _person
  union all
  select 'got', r.id, r.asker_id, case r.asked_is when 'parent' then 'child' else 'parent' end, r.created_at
  from public.family_link_requests r
  where r.org_id = _org and r.asked_id = _person and r.reach = 'shown';
$$;

create function public.my_family()
  returns table (
    kind text, id uuid, person_id uuid, person_is text, created_at timestamptz,
    first_name text, last_name text, preferred_name text, suffix text, avatar_url text,
    gender text, has_login boolean, person_hidden boolean, viewer_hidden boolean)
  language sql stable security definer set search_path = ''
as $$
  select f.kind, f.id, f.person_id, f.person_is, f.created_at,
         p.first_name, p.last_name, p.preferred_name, p.suffix,
         case when p.id in (select s from public.family_people_seen(true) s) then p.avatar_url end,
         case when p.id in (select s from public.family_people_seen(false) s) then p.gender end,
         p.has_login, p.is_unlisted, me.is_unlisted
  from public.profiles me
  cross join lateral public.family_rows(me.org_id, me.id) f
  join public.profiles p on p.id = f.person_id and p.org_id = me.org_id
  where me.id = auth.uid() and me.role in ('member', 'admin')
    -- A request to someone who became pending stays, so that it can be cancelled.
    and (p.role <> 'pending' or f.kind = 'sent')
  order by f.created_at, f.id;
$$;

create function public.visible_family_links()
  returns table (
    parent_id uuid, parent_first_name text, parent_last_name text, parent_preferred_name text, parent_suffix text,
    child_id uuid, child_first_name text, child_last_name text, child_preferred_name text, child_suffix text,
    child_gender text)
  language sql stable security definer set search_path = ''
as $$
  with seen as materialized (select s as id from public.family_people_seen(false) s)
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix,
         c.id, c.first_name, c.last_name, c.preferred_name, c.suffix, c.gender
  from public.profiles me
  join public.family_links l on l.org_id = me.org_id
  join public.profiles p on p.id = l.parent_id and p.org_id = l.org_id
  join public.profiles c on c.id = l.child_id and c.org_id = l.org_id
  where me.id = auth.uid()
    -- Both are seen in full, so a hidden person's links reach only that person,
    -- their household and church admins.
    and p.id in (select s.id from seen s)
    and c.id in (select s.id from seen s)
    -- Their household relationship shows instead.
    and (p.family_id is null or p.family_id is distinct from c.family_id);
$$;

-- Matches a part of a name, or the whole of it as two42 shows it, suffix included.
create function public.family_name_matches(_first text, _preferred text, _last text, _suffix text, _query text) returns boolean
  language sql immutable security invoker set search_path = ''
as $$
  select pg_catalog.strpos(pg_catalog.lower(pg_catalog.concat_ws(' ', _first, _last, _suffix)), q) > 0
      or pg_catalog.strpos(pg_catalog.lower(pg_catalog.concat_ws(' ', _preferred, _last, _suffix)), q) > 0
  from pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(_query), '\s+', ' ', 'g')) q;
$$;

create function public.family_link_search(_query text)
  returns table (
    id uuid, first_name text, last_name text, preferred_name text, suffix text, avatar_url text,
    has_login boolean, refusal text)
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.has_login,
         public.family_link_refusal(me.org_id, me.id, p.id)
  from public.profiles me
  join public.profiles p on p.org_id = me.org_id and p.id <> me.id
  where me.id = auth.uid()
    and pg_catalog.length(pg_catalog.btrim(_query)) >= 2
    and p.id in (select s from public.family_people_seen(true) s)
    and public.family_name_matches(p.first_name, p.preferred_name, p.last_name, p.suffix, _query)
  order by pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), p.first_name)), p.last_name, p.id
  limit 10;
$$;

create function public.family_link_suggestions()
  returns table (
    id uuid, first_name text, last_name text, preferred_name text, suffix text, avatar_url text,
    has_login boolean)
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.has_login
  from public.profiles me
  join public.profiles p
    on p.org_id = me.org_id and p.id <> me.id
   and pg_catalog.lower(pg_catalog.btrim(p.last_name)) = pg_catalog.lower(pg_catalog.btrim(me.last_name))
  where me.id = auth.uid()
    and pg_catalog.btrim(me.last_name) <> ''
    and p.id in (select s from public.family_people_seen(true) s)
    and public.family_link_refusal(me.org_id, me.id, p.id) is null
  order by pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), p.first_name)), p.id
  limit 5;
$$;

-- ── Setup ───────────────────────────────────────────────────────────────────
-- SECURITY INVOKER: row security decides which households and people it names.
create function public.setup_households(_last_name text, _limit integer default 5)
  returns table (
    household_id uuid, family_name text, person_id uuid,
    first_name text, last_name text, preferred_name text, suffix text, relationship text,
    can_link boolean, in_family boolean)
  language sql stable security invoker set search_path = ''
as $$
  with people as (
    select f.id as household_id, f.family_name, p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.relationship
    from public.family_units f
    join public.profiles p on p.family_id = f.id and p.org_id = f.org_id
    where p.role in ('member', 'admin') and pg_catalog.btrim(_last_name) <> ''
  ),
  found as (
    select x.household_id, x.family_name,
           pg_catalog.lower(x.family_name) = pg_catalog.lower(pg_catalog.btrim(_last_name) || ' Family') as by_name
    from people x
    group by x.household_id, x.family_name
    having pg_catalog.lower(x.family_name) = pg_catalog.lower(pg_catalog.btrim(_last_name) || ' Family')
        or pg_catalog.bool_or(
             pg_catalog.lower(pg_catalog.btrim(x.last_name)) = pg_catalog.lower(pg_catalog.btrim(_last_name)))
    order by 3 desc, x.family_name, x.household_id
    limit _limit
  )
  select x.household_id, x.family_name, x.id, x.first_name, x.last_name, x.preferred_name, x.suffix, x.relationship,
         x.id <> (select auth.uid()) and coalesce(r.reason, 'asked') = 'asked',
         coalesce(r.reason = 'family', false)
  from found h
  join people x on x.household_id = h.household_id
  cross join lateral (select public.my_family_refusal(x.id) as reason) r
  order by h.by_name desc, h.family_name, h.household_id,
           pg_catalog.array_position(array['primary', 'spouse'], x.relationship), x.first_name, x.id;
$$;

create function public.family_link_ask_in_setup(_person_id uuid, _asked_is text, _last_name text) returns void
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _kind text;
  _id uuid;
  _is text;
begin
  -- No cap here: a household added since the list was read must not push a
  -- person who was on it out.
  if not exists (
    select 1 from public.setup_households(_last_name, null) h where h.person_id = _person_id) then
    raise exception 'no such person to ask' using errcode = 'FL001';
  end if;
  select f.kind, f.id, f.person_is into _kind, _id, _is
  from public.my_family() f
  where f.person_id = _person_id and f.kind in ('link', 'sent');
  -- A retry whose first try was saved.
  if _is = _asked_is then
    return;
  end if;
  if _kind = 'sent' then
    perform public.family_link_cancel(_id);
  end if;
  perform public.family_link_ask(_person_id, _asked_is);
end;
$$;

-- ── Church admins ───────────────────────────────────────────────────────────
create function public.admin_person_family(_profile_id uuid)
  returns table (
    kind text, id uuid, person_id uuid, person_is text, created_at timestamptz,
    first_name text, last_name text, preferred_name text, suffix text, avatar_url text,
    gender text, has_login boolean)
  language sql stable security definer set search_path = ''
as $$
  select f.kind, f.id, f.person_id, f.person_is, f.created_at,
         p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.gender, p.has_login
  from public.profiles me
  join public.profiles who on who.id = _profile_id and who.org_id = me.org_id
  cross join lateral public.family_rows(me.org_id, who.id) f
  join public.profiles p on p.id = f.person_id and p.org_id = me.org_id
  where me.id = auth.uid() and me.role = 'admin'
    -- A person with an account answers and cancels their own.
    and (f.kind = 'link' or (not who.has_login and who.role <> 'pending'))
    and (f.kind <> 'got' or p.role <> 'pending')
  order by f.created_at, f.id;
$$;

create function public.admin_family_link_add(_profile_id uuid, _person_id uuid, _asked_is text) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _org uuid;
  _has_login boolean;
begin
  if _asked_is is null or _asked_is not in ('parent', 'child') then
    raise exception 'say parent or child' using errcode = '22023';
  end if;
  select p.org_id into _org from public.profiles p where p.id = auth.uid() and p.role = 'admin';
  if _org is null then
    raise exception 'only a church admin adds family for someone' using errcode = '42501';
  end if;
  select p.has_login into _has_login
  from public.profiles p
  where p.id = _person_id and p.org_id = _org and p.role <> 'pending' and p.id <> _profile_id;
  if _has_login is null or not exists (
    select 1 from public.profiles p
    where p.id = _profile_id and p.org_id = _org and p.role <> 'pending' and not p.has_login) then
    raise exception 'no such person to ask' using errcode = 'FL001';
  end if;
  perform public.family_link_lock(_profile_id, _person_id);
  perform public.family_link_refuse(public.family_link_refusal(_org, _profile_id, _person_id));
  if _has_login then
    perform public.family_link_request(_org, _profile_id, _person_id, _asked_is);
  else
    -- The church admin answers for both, so an earlier decline does not hold it.
    perform public.family_link_make(
      _org,
      case _asked_is when 'parent' then _person_id else _profile_id end,
      case _asked_is when 'parent' then _profile_id else _person_id end,
      null);
  end if;
end;
$$;

create function public.admin_family_link_search(_profile_id uuid, _query text)
  returns table (
    id uuid, first_name text, last_name text, preferred_name text, suffix text, avatar_url text,
    has_login boolean)
  language sql stable security definer set search_path = ''
as $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url, p.has_login
  from public.profiles me
  join public.profiles who
    on who.id = _profile_id and who.org_id = me.org_id and not who.has_login and who.role <> 'pending'
  join public.profiles p on p.org_id = me.org_id and p.id <> who.id and p.role <> 'pending'
  where me.id = auth.uid() and me.role = 'admin'
    and pg_catalog.length(pg_catalog.btrim(_query)) >= 2
    and public.family_name_matches(p.first_name, p.preferred_name, p.last_name, p.suffix, _query)
    and public.family_link_refusal(me.org_id, who.id, p.id) is null
  order by pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(p.preferred_name), ''), p.first_name)), p.last_name, p.id
  limit 10;
$$;

create function public.admin_family_requests_waiting()
  returns table (
    id uuid, created_at timestamptz, asked_is text,
    asker_id uuid, asker_first_name text, asker_last_name text, asker_preferred_name text, asker_suffix text,
    asked_id uuid, asked_first_name text, asked_last_name text, asked_preferred_name text, asked_suffix text)
  language sql stable security definer set search_path = ''
as $$
  select r.id, r.created_at, r.asked_is,
         a.id, a.first_name, a.last_name, a.preferred_name, a.suffix,
         b.id, b.first_name, b.last_name, b.preferred_name, b.suffix
  from public.profiles me
  join public.family_link_requests r on r.org_id = me.org_id and r.reach = 'shown'
  join public.profiles a on a.id = r.asker_id and a.org_id = r.org_id and a.role <> 'pending'
  join public.profiles b on b.id = r.asked_id and b.org_id = r.org_id and b.role <> 'pending' and not b.has_login
  where me.id = auth.uid() and me.role = 'admin'
  order by r.created_at, r.id;
$$;

create function public.admin_family_requests_count() returns integer
  language sql stable security definer set search_path = ''
as $$
  -- Tenant anchor: the caller's own org_id, matched in admin_family_requests_waiting().
  select pg_catalog.count(*)::integer from public.admin_family_requests_waiting();
$$;

-- ── The person's download ───────────────────────────────────────────────────
create function public.family_links_export()
  returns table (
    kind text, person_is text, first_name text, last_name text, preferred_name text, suffix text,
    status text, created_at timestamptz)
  language sql stable security definer set search_path = ''
as $$
  select f.kind, f.person_is, p.first_name, p.last_name, p.preferred_name, p.suffix,
         case f.kind when 'link' then 'accepted' else 'waiting' end, f.created_at
  from public.profiles me
  cross join lateral public.family_rows(me.org_id, me.id) f
  join public.profiles p on p.id = f.person_id and p.org_id = me.org_id
  where me.id = auth.uid() and (p.role <> 'pending' or f.kind = 'sent')
  union all
  -- Only the person who declined reads that they did.
  select 'got', case r.asked_is when 'parent' then 'child' else 'parent' end,
         p.first_name, p.last_name, p.preferred_name, p.suffix, 'declined', r.created_at
  from public.profiles me
  join public.family_link_requests r on r.asked_id = me.id and r.org_id = me.org_id and r.reach = 'declined'
  join public.profiles p on p.id = r.asker_id and p.org_id = me.org_id and p.role <> 'pending'
  where me.id = auth.uid()
  order by 8;
$$;

-- ── Sending the notices ─────────────────────────────────────────────────────
-- Run by send-announcement-pushes on the service key, which bypasses row
-- security, so each matches _org_id on every row it reads and writes.
create function public.family_link_notices_claim(_org_id uuid, _limit integer, _skip uuid[] default '{}')
  returns jsonb
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _open text[] := array['due', 'pushing', 'no_push', 'waiting'];
  _notices jsonb;
begin
  -- What should no longer go is dropped unsent. One about a cancelled or
  -- accepted request, or a removed link, went with that row.
  delete from public.family_link_notices n
  where n.org_id = _org_id and n.state = any (_open)
    and (
      not exists (
        select 1 from public.profiles p
        where p.id = n.recipient_id and p.org_id = _org_id and p.has_login and p.role <> 'pending')
      or not exists (
        select 1 from public.profiles p
        where p.id = n.subject_id and p.org_id = _org_id and p.role <> 'pending')
      or (n.kind = 'asked' and not exists (
            select 1 from public.family_link_requests r
            where r.id = n.request_id and r.org_id = _org_id and r.reach = 'shown'))
      -- One day of tries; an email that waits for the daily limit is not a try.
      or (n.state <> 'waiting' and n.created_at + interval '1 day' < pg_catalog.now()));

  with page as (
    select n.id, n.state as was
    from public.family_link_notices n
    where n.org_id = _org_id
      and n.id <> all (_skip)
      and (
        (n.state in ('due', 'no_push')
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        or (n.state = 'waiting' and n.email_after <= pg_catalog.now()
          and (n.claimed_at is null or n.claimed_at < pg_catalog.now() - interval '10 minutes'))
        -- A firing stopped with the push under way: it may have gone.
        or (n.state = 'pushing' and n.claimed_at < pg_catalog.now() - interval '10 minutes'))
    order by n.created_at, n.id
    limit _limit
    -- Two firings at once never take the same notice.
    for update of n skip locked
  ),
  claimed as (
    update public.family_link_notices n
       set claimed_at = pg_catalog.now(),
           state = case when n.state = 'pushing' then 'no_push' else n.state end
      from page g
     where n.org_id = _org_id and n.id = g.id
    returning n.id, n.request_id, n.kind, n.recipient_id, n.subject_id, n.created_at, g.was
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id,
      'kind', c.kind,
      'recipient_id', p.id,
      'email', p.email,
      'push_on', coalesce(h.push_family_requests, true),
      'email_on', c.kind = 'asked' and coalesce(h.email_family_requests, true),
      'can_push', c.was = 'due',
      'waited', c.was = 'waiting',
      'recipient_is', r.asked_is,
      'person_first_name', s.first_name,
      'person_last_name', s.last_name,
      'person_preferred_name', s.preferred_name,
      'person_suffix', s.suffix
    ) order by c.created_at, c.id)
    into _notices
  from claimed c
  join public.profiles p on p.id = c.recipient_id and p.org_id = _org_id
  join public.profiles s on s.id = c.subject_id and s.org_id = _org_id
  left join public.family_link_requests r on r.id = c.request_id and r.org_id = _org_id
  left join public.notification_choices h on h.profile_id = p.id and h.org_id = _org_id;

  return coalesce(_notices, '[]'::jsonb);
end;
$$;

create function public.family_link_notices_mark(
  _org_id uuid, _ids uuid[], _state text, _email_after timestamptz default null)
  returns void
  language sql volatile security invoker set search_path = ''
as $$
  update public.family_link_notices n
     set state = _state,
         email_after = _email_after,
         claimed_at = case when _state = 'pushing' then pg_catalog.now() end
   where n.org_id = _org_id and n.id = any (_ids);
$$;

create function public.family_link_notices_prune(_org_id uuid) returns integer
  language plpgsql volatile security invoker set search_path = ''
as $$
declare
  _n integer;
begin
  delete from public.family_link_notices n
  where n.org_id = _org_id and n.created_at < pg_catalog.now() - interval '35 days';
  get diagnostics _n = row_count;
  return _n;
end;
$$;

-- ── A member without an account is joined to an account ─────────────────────
-- Runs before the member is deleted, which takes whatever is not moved: all
-- that is between the two, and what the account already has with that person.
create function public.family_links_move(_org uuid, _member uuid, _account uuid) returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  _linked uuid[];
  _asked uuid[];
begin
  select coalesce(array_agg(f.person_id) filter (where f.kind = 'link'), '{}'),
         coalesce(array_agg(f.person_id) filter (where f.kind <> 'link'), '{}')
    into _linked, _asked
  from (
    select x.kind, x.person_id from public.family_rows(_org, _account) x
    union all
    -- One the account declined or never saw is a request between the two as well.
    select 'got', r.asker_id from public.family_link_requests r
    where r.org_id = _org and r.asked_id = _account and r.reach <> 'shown'
  ) f
  where f.person_id <> _member;

  update public.family_links l
     set parent_id = case when l.parent_id = _member then _account else l.parent_id end,
         child_id = case when l.child_id = _member then _account else l.child_id end
   where l.org_id = _org and _member in (l.parent_id, l.child_id) and _account not in (l.parent_id, l.child_id)
     and not (l.parent_id = any (_linked) or l.child_id = any (_linked));
  -- A link settles whatever the account and that person had asked or declined.
  select coalesce(array_agg(f.person_id), '{}') into _linked
  from public.family_rows(_org, _account) f where f.kind = 'link' and f.person_id <> _member;
  delete from public.family_link_requests r
  where r.org_id = _org
    and ((r.asker_id = _account and r.asked_id = any (_linked)) or (r.asked_id = _account and r.asker_id = any (_linked)));
  delete from public.family_link_declines d
  where d.org_id = _org
    and ((d.asker_id = _account and d.decliner_id = any (_linked))
      or (d.decliner_id = _account and d.asker_id = any (_linked)));

  insert into public.family_link_declines (org_id, asker_id, decliner_id, created_at)
  select _org, _account, d.decliner_id, d.created_at
  from public.family_link_declines d
  where d.org_id = _org and d.asker_id = _member and d.decliner_id <> _account and d.decliner_id <> all (_linked)
  on conflict (asker_id, decliner_id) do nothing;
  insert into public.family_link_declines (org_id, asker_id, decliner_id, created_at)
  select _org, d.asker_id, _account, d.created_at
  from public.family_link_declines d
  where d.org_id = _org and d.decliner_id = _member and d.asker_id <> _account and d.asker_id <> all (_linked)
  on conflict (asker_id, decliner_id) do nothing;

  -- One the account could not have made or been sent is held, as if it were
  -- made now.
  update public.family_link_requests r
     set asker_id = case when r.asker_id = _member then _account else r.asker_id end,
         asked_id = case when r.asked_id = _member then _account else r.asked_id end,
         reach = case when r.reach = 'shown' and (
             exists (
               select 1 from public.family_link_declines d
               where d.org_id = _org
                 and d.asker_id = case when r.asker_id = _member then _account else r.asker_id end
                 and d.decliner_id = case when r.asked_id = _member then _account else r.asked_id end)
             or exists (
               select 1 from public.blocked_people b
               where b.org_id = _org
                 and b.blocker_id = case when r.asked_id = _member then _account else r.asked_id end
                 and b.blocked_id = case when r.asker_id = _member then _account else r.asker_id end))
           then 'held' else r.reach end
   where r.org_id = _org and _member in (r.asker_id, r.asked_id) and _account not in (r.asker_id, r.asked_id)
     and not (r.asker_id = any (_linked || _asked) or r.asked_id = any (_linked || _asked));

  update public.family_link_notices n
     set subject_id = _account
   where n.org_id = _org and n.subject_id = _member and n.recipient_id <> _account
     and (exists (
            select 1 from public.family_link_requests r
            where r.id = n.request_id and r.org_id = _org and r.asker_id = _account)
       or exists (
            select 1 from public.family_links l
            where l.id = n.link_id and l.org_id = _org and _account in (l.parent_id, l.child_id)));
end;
$$;

-- As in 20270101100000_event_items.sql, and moves the family links.
create or replace function public.member_without_account_link_confirm(_token_hash text, _household_id uuid default null)
  returns table (request_group_id uuid, photo_keys text[])
  language plpgsql security definer set search_path = ''
as $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
  _moved_events uuid[];
  _moved_dates date[];
  _moved_series uuid[];
begin
  -- The member is locked before the request, the order
  -- member_without_account_link_request() takes them in, so the two cannot
  -- wait on each other.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r where r.token_hash = _token_hash)
  for update;

  _row := public.member_account_link_resolve(_token_hash);
  _org := _row.org_id;
  _member := _row.member_id;
  _account := _row.account_id;

  -- Both people are checked again here: either may have changed since the request was made.
  perform 1 from public.profiles p
  where p.id = _member and p.org_id = _org and p.has_login = false
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from public.profiles p
  where p.id = _account and p.org_id = _org and p.has_login and p.role <> 'pending'
  for update;
  if not found then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  perform 1 from auth.users u where u.id = _member for update;

  -- A copied membership is not a new join: it takes the member's date, or none.
  perform pg_catalog.set_config('app.member_since_copy', 'on', true);
  with added as (
    insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
    select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
    from public.group_members gm
    where gm.org_id = _org and gm.profile_id = _member
    on conflict on constraint group_members_group_profile_key do nothing
    returning id, group_id
  )
  insert into public.group_member_since
    (group_member_id, group_id, org_id, since_year, since_month, since_day, origin, changed_by, changed_at)
  select a.id, a.group_id, _org, s.since_year, s.since_month, s.since_day, s.origin, s.changed_by, s.changed_at
  from added a
  join public.group_members mine
    on mine.org_id = _org and mine.profile_id = _member and mine.group_id = a.group_id
  join public.group_member_since s on s.group_member_id = mine.id and s.org_id = _org;
  perform pg_catalog.set_config('app.member_since_copy', '', true);

  insert into public.group_member_labels (org_id, group_id, group_member_id, label_id, applied_at, applied_by)
  select _org, l.group_id, theirs.id, l.label_id, l.applied_at, l.applied_by
  from public.group_members mine
  join public.group_member_labels l
    on l.group_member_id = mine.id and l.group_id = mine.group_id and l.org_id = mine.org_id
  join public.group_members theirs
    on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id and theirs.profile_id = _account
  where mine.org_id = _org and mine.profile_id = _member
  on conflict on constraint group_member_labels_pkey do nothing;

  insert into public.team_members (org_id, team_id, profile_id, is_leader, assigned_by, assigned_at)
  select _org, tm.team_id, _account, tm.is_leader, tm.assigned_by, tm.assigned_at
  from public.team_members tm
  where tm.org_id = _org and tm.profile_id = _member
  on conflict on constraint team_members_pkey do nothing;

  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, a.signup_id, _account
  from public.serving_signup_attendees a
  where a.org_id = _org and a.profile_id = _member
  on conflict on constraint serving_signup_attendees_pkey do nothing;

  update public.serving_signups s
     set created_by = _account
   where s.org_id = _org and s.created_by = _member;

  insert into public.supper_party_members (org_id, party_id, profile_id, rotation_id, group_id, created_at)
  select _org, m.party_id, _account, m.rotation_id, m.group_id, m.created_at
  from public.supper_party_members m
  where m.org_id = _org
    and m.profile_id = _member
    and not exists (
      select 1 from public.supper_party_members own
      where own.org_id = _org and own.rotation_id = m.rotation_id and own.profile_id = _account
    );

  insert into public.supper_replies (org_id, supper_id, profile_id, status)
  select _org, r.supper_id, _account, r.status
  from public.supper_replies r
  where r.org_id = _org and r.profile_id = _member
  on conflict on constraint supper_replies_pkey do nothing;

  -- Before the dates they filled, which are marked as coming from them.
  with moved as (
    insert into public.event_series_answers (org_id, event_id, group_id, profile_id, status, created_at)
    select _org, a.event_id, a.group_id, _account, a.status, a.created_at
    from public.event_series_answers a
    where a.org_id = _org and a.profile_id = _member
    on conflict (event_id, profile_id) do nothing
    returning event_id
  )
  select coalesce(array_agg(m.event_id), '{}') into _moved_series from moved m;
  insert into public.event_series_food_needs (org_id, event_id, profile_id, food_needs)
  select _org, f.event_id, _account, f.food_needs
  from public.event_series_food_needs f
  where f.org_id = _org and f.profile_id = _member and f.event_id = any (_moved_series);
  insert into public.event_series_choice_answers (org_id, event_id, question_id, choice_id, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, _account
  from public.event_series_choice_answers a
  where a.org_id = _org and a.profile_id = _member and a.event_id = any (_moved_series);

  -- The account takes the member's spot or number, and is not a late answer.
  perform pg_catalog.set_config('app.event_answer_copy', _member::text, true);
  with moved as (
    insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
    select _org, r.event_id, _account, r.status, r.occurrence_date
    from public.rsvps r
    where r.org_id = _org and r.user_id = _member
    order by r.event_id, r.occurrence_date
    on conflict (event_id, user_id, occurrence_date) do nothing
    returning event_id, occurrence_date
  )
  select coalesce(array_agg(m.event_id), '{}'), coalesce(array_agg(m.occurrence_date), '{}')
    into _moved_events, _moved_dates
  from moved m;
  perform pg_catalog.set_config('app.event_answer_copy', '', true);

  insert into public.event_answer_food_needs (org_id, event_id, occurrence_date, profile_id, food_needs)
  select _org, f.event_id, f.occurrence_date, _account, f.food_needs
  from public.event_answer_food_needs f
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where f.org_id = _org and f.profile_id = _member;

  insert into public.event_choice_answers (org_id, event_id, question_id, choice_id, occurrence_date, profile_id)
  select _org, a.event_id, a.question_id, a.choice_id, a.occurrence_date, _account
  from public.event_choice_answers a
  join unnest(_moved_events, _moved_dates) as moved (event_id, occurrence_date) using (event_id, occurrence_date)
  where a.org_id = _org and a.profile_id = _member;

  -- A sign-up a host gave the member becomes the account's. Where both are on
  -- one item and date, the account's own stays and the member's goes with them.
  update public.event_item_signups s
     set profile_id = _account
   where s.org_id = _org and s.profile_id = _member
     and not exists (
       select 1 from public.event_item_signups own
       where own.org_id = _org and own.item_id = s.item_id
         and own.occurrence_date = s.occurrence_date and own.profile_id = _account);

  -- created_at orders the hosts, so the account takes the member's place. The
  -- person who made an event has no row here; the policy that says so doesn't
  -- apply to this function.
  insert into public.event_hosts (org_id, event_id, group_id, profile_id, created_at)
  select _org, h.event_id, h.group_id, _account, h.created_at
  from public.event_hosts h
  join public.events e on e.id = h.event_id and e.org_id = _org
  where h.org_id = _org and h.profile_id = _member
    and e.created_by is distinct from _account
  on conflict on constraint event_hosts_pkey do nothing;

  -- After the co-host rows, which make the account a host. Where it is not one,
  -- the event is left with no contact, as the delete below would leave it.
  update public.events e
     set contact_profile_id = case when public.event_contact_is_host(e.id, _account) then _account end
   where e.org_id = _org and e.contact_profile_id = _member;

  insert into public.class_teachers (org_id, group_id, profile_id, title, bio, sort_order, created_at)
  select _org, t.group_id, _account, t.title, t.bio, t.sort_order, t.created_at
  from public.class_teachers t
  where t.org_id = _org and t.profile_id = _member
  on conflict on constraint class_teachers_group_id_profile_id_key do nothing;

  -- _household_id is the household the account holder was shown. It is only
  -- compared with the member's own, so it can never choose one.
  update public.profiles p
     set family_id = m.family_id,
         relationship = m.relationship
    from public.profiles m
   where p.id = _account and p.org_id = _org and p.family_id is null
     and m.id = _member and m.org_id = _org and m.family_id = _household_id;

  -- Once the account's household is known: words stay in one household.
  insert into public.event_series_written_for (org_id, event_id, group_id, writer_id, profile_id)
  select _org, w.event_id, w.group_id, w.writer_id, _account
  from public.event_series_written_for w
  join public.profiles writer on writer.id = w.writer_id and writer.org_id = _org
  join public.profiles account on account.id = _account and account.org_id = _org
  where w.org_id = _org and w.profile_id = _member and w.event_id = any (_moved_series)
    and writer.family_id = account.family_id
  on conflict do nothing;

  -- A host's message about the member still names them to their household.
  update public.event_message_readers r
     set about = pg_catalog.array_replace(r.about, _member, _account)
   where r.org_id = _org and _member = any (r.about);

  perform public.family_links_move(_org, _member, _account);

  -- Before the delete, whose foreign key would clear the tie and list the
  -- person a second time.
  update public.family_members fm
     set claimed_profile_id = _account
   where fm.org_id = _org and fm.claimed_profile_id = _member;

  select coalesce(array_agg(o.name), '{}') into _keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name like _org || '/profiles/' || _member || '/%';

  -- The profile, what is left on it, and this request go by cascade.
  delete from auth.users u where u.id = _member;

  return query select _row.group_id, _keys;
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.family_people_seen(boolean) from public, anon, authenticated;
revoke execute on function public.family_link_refusal(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.family_link_lock(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.family_link_make(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.family_link_request(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.family_link_refuse(text) from public, anon, authenticated;
revoke execute on function public.family_link_request_to_answer(uuid) from public, anon, authenticated;
revoke execute on function public.family_rows(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.family_name_matches(text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.family_links_move(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.family_link_notices_claim(uuid, integer, uuid[]) from public, anon, authenticated;
grant execute on function public.family_link_notices_claim(uuid, integer, uuid[]) to service_role;
revoke execute on function public.family_link_notices_mark(uuid, uuid[], text, timestamptz) from public, anon, authenticated;
grant execute on function public.family_link_notices_mark(uuid, uuid[], text, timestamptz) to service_role;
revoke execute on function public.family_link_notices_prune(uuid) from public, anon, authenticated;
grant execute on function public.family_link_notices_prune(uuid) to service_role;
revoke execute on function public.my_family_refusal(uuid) from public, anon;
grant execute on function public.my_family_refusal(uuid) to authenticated;
revoke execute on function public.family_link_ask(uuid, text) from public, anon;
grant execute on function public.family_link_ask(uuid, text) to authenticated;
revoke execute on function public.family_link_ask_in_setup(uuid, text, text) from public, anon;
grant execute on function public.family_link_ask_in_setup(uuid, text, text) to authenticated;
revoke execute on function public.family_link_accept(uuid) from public, anon;
grant execute on function public.family_link_accept(uuid) to authenticated;
revoke execute on function public.family_link_decline(uuid) from public, anon;
grant execute on function public.family_link_decline(uuid) to authenticated;
revoke execute on function public.family_link_cancel(uuid) from public, anon;
grant execute on function public.family_link_cancel(uuid) to authenticated;
revoke execute on function public.family_link_remove(uuid) from public, anon;
grant execute on function public.family_link_remove(uuid) to authenticated;
revoke execute on function public.my_family() from public, anon;
grant execute on function public.my_family() to authenticated;
revoke execute on function public.visible_family_links() from public, anon;
grant execute on function public.visible_family_links() to authenticated;
revoke execute on function public.family_link_search(text) from public, anon;
grant execute on function public.family_link_search(text) to authenticated;
revoke execute on function public.family_link_suggestions() from public, anon;
grant execute on function public.family_link_suggestions() to authenticated;
revoke execute on function public.setup_households(text, integer) from public, anon;
grant execute on function public.setup_households(text, integer) to authenticated;
revoke execute on function public.admin_person_family(uuid) from public, anon;
grant execute on function public.admin_person_family(uuid) to authenticated;
revoke execute on function public.admin_family_link_add(uuid, uuid, text) from public, anon;
grant execute on function public.admin_family_link_add(uuid, uuid, text) to authenticated;
revoke execute on function public.admin_family_link_search(uuid, text) from public, anon;
grant execute on function public.admin_family_link_search(uuid, text) to authenticated;
revoke execute on function public.admin_family_requests_waiting() from public, anon;
grant execute on function public.admin_family_requests_waiting() to authenticated;
revoke execute on function public.admin_family_requests_count() from public, anon;
grant execute on function public.admin_family_requests_count() to authenticated;
revoke execute on function public.family_links_export() from public, anon;
grant execute on function public.family_links_export() to authenticated;

-- ── What each function is for ───────────────────────────────────────────────
comment on function public.family_people_seen(boolean) is
  'The people the caller sees in the directory, themself included, none of them pending: the arms of the read policy on profiles. With _by_name also the hidden people hidden_group_people() names. Nobody for a pending caller. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries. Internal.';
comment on function public.family_link_refusal(uuid, uuid, uuid) is
  'Why _asker cannot ask _asked, first reason first: family, household, asked, blocked (by the asker); null when nothing stands in the way. Holds only what the asker already knows, so it never reads a block the other person made or a decline. The caller resolved _org. Internal.';
comment on function public.family_link_lock(uuid, uuid) is
  'Makes two people''s actions on each other wait in turn, until the transaction ends. Internal; reads no table.';
comment on function public.family_link_make(uuid, uuid, uuid, uuid) is
  'Links two people of _org, which the caller resolved, and deletes their requests and declines of each other. Owes _asker the accepted notice when they have an account. Internal.';
comment on function public.family_link_request(uuid, uuid, uuid, text) is
  'Stores a request between two people of _org, both checked by the caller. A request the other way in the same direction becomes the link, whatever became of it. One in the other direction is replaced. A request to someone who declined or blocked the asker is held: stored, never shown, no notice, and no answer that says so. Internal.';
comment on function public.family_link_refuse(text) is
  'Raises the code for a reason of family_link_refusal(): FL002 family, FL003 household, FL004 asked, FL005 blocked. Internal.';
comment on function public.family_link_request_to_answer(uuid) is
  'Locks a request and returns it when the caller may answer it: they are the person asked, or a church admin and that person has no account; it was shown; neither person is pending. Null otherwise. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries. Internal.';
comment on function public.family_rows(uuid, uuid) is
  'One person''s links, the requests they made and the requests they can answer, with what the other person is to them. Never a request''s reach. The caller resolved _org. Internal.';
comment on function public.family_name_matches(text, text, text, text, text) is
  'Whether a typed name is part of a person''s name. Internal.';
comment on function public.family_links_move(uuid, uuid, uuid) is
  'Moves the family links, requests, declines and unsent notices of a member without an account to the account they are joined to. Where the account already has a link or a request with the same person, the account''s stays. Called by member_without_account_link_confirm(), which resolved _org and locked both people. Internal.';
comment on function public.my_family_refusal(uuid) is
  'family_link_refusal() for the caller and one person they can see by name; null for anyone else. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_ask(uuid, text) is
  'The caller asks a person to be shown as their parent or child. FL001 when the caller is pending, or the person is the caller, pending, in another church or not seen by the caller, all alike. FL002 to FL005 as family_link_refuse(). Returns nothing, so an ask that is held answers as any other. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_ask_in_setup(uuid, text, text) is
  'One answer to the question in setup. Refuses a person setup_households() does not name to the caller (FL001). The caller''s own request in the same direction counts as saved, and one in the other direction is replaced. SECURITY INVOKER.';
comment on function public.family_link_accept(uuid) is
  'Accepts a request and makes the link. False when there is no such request for the caller to answer. Tenant anchor: auth.uid()''s own profile, in family_link_request_to_answer().';
comment on function public.family_link_decline(uuid) is
  'Declines a request. The asker is told nothing, reads it as waiting, and cannot reach the person again. False when there is no such request for the caller to answer. Tenant anchor: auth.uid()''s own profile, in family_link_request_to_answer().';
comment on function public.family_link_cancel(uuid) is
  'Deletes a request the caller made, or, for a church admin, one made for a member without an account. No error when it is already gone. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_remove(uuid) is
  'Deletes a link, for either of its two people or a church admin. No error when it is already gone. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.my_family() is
  'The caller''s own family rows for My profile, also when either person is hidden. No row for a pending caller, and of a pending other person only a request sent to them. The photo and gender only where the caller may see them. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.visible_family_links() is
  'Each link the caller may see on entries: they see both people in the directory, neither is pending, and the two do not share a household. A hidden person''s links reach only that person, their household and church admins. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_search(text) is
  'People the caller can see by name, matching two characters or more, ten at most, each with the reason the caller cannot ask them, if any. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_suggestions() is
  'Up to five people with the caller''s last name whom they can see and can ask. Says nothing about a decline or a block the other person made. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.setup_households(text, integer) is
  'Households named after a last name, or with a person of that last name, and the people in them, for setup. SECURITY INVOKER: row security decides who is named, and a household is found only by a person it names. can_link: the caller may choose them in the family question. in_family: they are linked already.';
comment on function public.admin_person_family(uuid) is
  'A member''s family rows for Edit member: the links of anyone, and the requests of an approved member without an account. No row unless the caller is a church admin. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.admin_family_link_add(uuid, uuid, text) is
  'A church admin asks for a member without an account (42501 for anyone else). Links at once when the other person has no account either. FL001 to FL005 as family_link_ask(). Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.admin_family_link_search(uuid, text) is
  'People a church admin can add as family of a member without an account, matching two characters or more, ten at most. No row for anyone else. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.admin_family_requests_waiting() is
  'The requests that wait for a member without an account, oldest first, for a church admin. No row for anyone else. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.admin_family_requests_count() is
  'How many rows admin_family_requests_waiting() has for the caller. Tenant anchor: auth.uid()''s own profile, there.';
comment on function public.family_links_export() is
  'The caller''s links and requests for their data download. A request they declined says so; one they made reads as waiting whatever became of it; one that is held is left out for the person asked. Tenant anchor: auth.uid()''s own profile, whose org_id every row carries.';
comment on function public.family_link_notices_claim(uuid, integer, uuid[]) is
  'Hands a firing the next notices about family links in one church, with each person''s choices as they are now. First drops those that should no longer go: the recipient is pending or has no account, the other person is pending, the request was declined or held, or a day of tries ran out. Tenant anchor: _org_id, matched on every row. service_role only.';
comment on function public.family_link_notices_mark(uuid, uuid[], text, timestamptz) is
  'Writes down what became of these notices. Tenant anchor: the _org_id predicate. service_role only.';
comment on function public.family_link_notices_prune(uuid) is
  'Deletes one church''s notices about family links made over 35 days ago. Tenant anchor: the _org_id predicate. service_role only.';
