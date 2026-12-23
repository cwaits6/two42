


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."group_permission" AS ENUM (
    'members',
    'calendar',
    'announcements',
    'lessons',
    'teams',
    'supper_club',
    'prayer',
    'giving'
);


ALTER TYPE "public"."group_permission" OWNER TO "postgres";


COMMENT ON TYPE "public"."group_permission" IS 'A part of a leader''s job a leader can give a member of their group. The app reads this list from the generated types.';



CREATE TYPE "public"."org_domain_status" AS ENUM (
    'pending',
    'verified',
    'failed',
    'removing'
);


ALTER TYPE "public"."org_domain_status" OWNER TO "postgres";


CREATE TYPE "public"."org_status" AS ENUM (
    'active',
    'suspended'
);


ALTER TYPE "public"."org_status" OWNER TO "postgres";


CREATE TYPE "public"."prayer_audience" AS ENUM (
    'group',
    'prayer_team'
);


ALTER TYPE "public"."prayer_audience" OWNER TO "postgres";


CREATE TYPE "public"."records_failure" AS ENUM (
    'unauthorized',
    'not_found',
    'unreachable',
    'not_provider',
    'rejected'
);


ALTER TYPE "public"."records_failure" OWNER TO "postgres";


CREATE TYPE "public"."records_intake_state" AS ENUM (
    'consented',
    'withdrawn',
    'sending',
    'sent',
    'failed'
);


ALTER TYPE "public"."records_intake_state" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_member_emails"() RETURNS TABLE("profile_id" "uuid", "email" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select p.id, p.email
  from public.profiles p
  where p.org_id = public.app_request_org_id()
    and public.is_admin();
$$;


ALTER FUNCTION "public"."admin_member_emails"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."admin_member_emails"() IS 'Every profile id and address in the caller''s church, hidden or not. Rows only for a church admin. Tenant anchor: the caller''s own org; takes no parameter.';



CREATE OR REPLACE FUNCTION "public"."announcement_comments_mark_edited"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."announcement_comments_mark_edited"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."app_current_org_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select org_id from public.profiles where id = (select auth.uid());
$$;


ALTER FUNCTION "public"."app_current_org_id"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."app_current_org_id"() IS 'Org of the calling principal, resolved from their own profiles row only. NULL for anon/service callers — fail-closed by construction. Wrap call sites as (select public.app_current_org_id()) so the planner evaluates it once per statement (InitPlan).';



CREATE OR REPLACE FUNCTION "public"."app_request_org_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select public.app_current_org_id();
$$;


ALTER FUNCTION "public"."app_request_org_id"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."app_request_org_id"() IS 'Org of the calling principal (app_current_org_id()). NULL for anonymous and service callers — fail-closed. Kept as the policy-facing name; wrap call sites as (select public.app_request_org_id()).';



CREATE OR REPLACE FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.teams t
    where t.id = _team_id
      and t.org_id = public.app_current_org_id()
      and case
        when exists (
          select 1 from public.team_permissions tp
          where tp.team_id = t.id and tp.org_id = t.org_id
        ) then public.is_group_leader(t.group_id)
        when public.is_prayer_team(t.id)
        then public.is_group_leader(t.group_id)
             or (public.is_team_lead(t.id) and not _row_is_lead)
        else public.is_admin()
             or public.has_group_permission(t.group_id, 'teams')
             or (public.is_team_lead(t.id) and not _row_is_lead)
      end
  );
$$;


ALTER FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) IS 'True when the caller may add, change or remove a team_members row on the team (_row_is_lead: the row is or becomes a lead). The roster of a team that carries permissions is the group leader''s only: no Manage teams, team lead or church admin arm, since a seat on it hands out its permissions. The prayer team''s roster is the group leader''s and, for non-leads, the team lead''s only. Org resolved from auth.uid().';



CREATE OR REPLACE FUNCTION "public"."can_delete_event"("_event_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.events e
    join public.events root on root.id = coalesce(e.series_id, e.id) and root.org_id = e.org_id
    where e.id = _event_id
      and e.org_id = public.app_current_org_id()
      and (
        public.has_group_permission(root.group_id, 'calendar')
        or (root.created_by = auth.uid() and public.is_group_member(root.group_id))
      )
  );
$$;


ALTER FUNCTION "public"."can_delete_event"("_event_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_delete_event"("_event_id" "uuid") IS 'True when the caller (auth.uid()) can delete the event or one of its dates, and add or remove its co-hosts: Manage calendar in its group, or the person who made it while they are in the group. Caller and org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."can_manage_event"("_event_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select public.can_delete_event(_event_id)
    or exists (
      select 1
      from public.events e
      join public.event_hosts h on h.event_id = coalesce(e.series_id, e.id) and h.org_id = e.org_id
      where e.id = _event_id
        and e.org_id = public.app_current_org_id()
        and h.profile_id = auth.uid()
        and public.is_group_member(h.group_id)
    );
$$;


ALTER FUNCTION "public"."can_manage_event"("_event_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_manage_event"("_event_id" "uuid") IS 'True when the caller (auth.uid()) can edit the event and use its host tools: everyone can_delete_event() allows, and its co-hosts. Every host tool asks this. Caller and org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.prayer_requests r
    where r.id = _request_id
      and r.org_id = public.app_current_org_id()
      and public.is_group_member(r.group_id)
      and case r.audience
        when 'group' then public.has_group_permission(r.group_id, 'prayer')
        else public.is_prayer_team_member(r.group_id, r.prayer_team_id)
             and public.is_team_lead(r.prayer_team_id)
      end
  );
$$;


ALTER FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") IS 'True when the caller may delete the request and its comments (only its author edits it): the prayer permission on a whole-group request, the prayer team''s lead on a prayer-team request. Org resolved from auth.uid().';



CREATE OR REPLACE FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select public.conversation_reader(_conversation_id, auth.uid())
    and not exists (
      select 1
      from public.conversations c
      join public.conversation_members other
        on other.conversation_id = c.id and other.org_id = c.org_id and other.profile_id <> auth.uid()
      join public.blocked_people b
        on b.org_id = c.org_id
       and ((b.blocker_id = auth.uid() and b.blocked_id = other.profile_id)
         or (b.blocker_id = other.profile_id and b.blocked_id = auth.uid()))
      where c.id = _conversation_id and c.kind = 'direct'
    );
$$;


ALTER FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") IS 'True when the caller can read the conversation and, in a direct message, neither person has blocked the other. Tenant anchor: the conversations row''s org_id, which conversation_reader() has matched to the caller''s profile.';



CREATE OR REPLACE FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select public.conversation_reader(_conversation_id, auth.uid());
$$;


ALTER FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") IS 'True when the caller (auth.uid()) can read the conversation, by conversation_reader(). The one question every Messages table policy and the message-photos storage policies ask.';



CREATE OR REPLACE FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.conversations c
    where c.id = _conversation_id
      and c.org_id = public.app_current_org_id()
      and (public.is_admin() or (c.kind = 'group' and public.is_group_leader(c.group_id)))
  );
$$;


ALTER FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") IS 'True when the caller may see reports on messages in the conversation: a church admin, or a leader of the group when it is a group chat. Tenant anchor: the caller''s own org, which the conversation must be in.';



CREATE OR REPLACE FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text") IS 'Reports an announcement comment or a profile the caller can read and didn''t write, with an optional note. Tenant anchor: the reported row''s own org_id, which must be the caller''s (CR006, the same as a row they can''t read). CR004 for their own comment or profile; CR005 for any other kind.';



CREATE OR REPLACE FUNCTION "public"."content_report_delete"("_report_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."content_report_delete"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."content_report_delete"("_report_id" "uuid") IS 'For a church admin only (CR003): deletes the prayer request, prayer comment or announcement comment a report is about, or for a profile clears its photo when it is still the reported one, the same URL and, for the profile''s own object, the same storage version (the name stays), and closes every open report on that row as deleted except one of the photo the profile still has. Returns {deleted, photo_url}: deleted is false when the row or the reported photo was already gone, which changes nothing but closing the reports; photo_url is the cleared photo''s stored URL when it is the profile''s own object under <org>/profiles/<profile>/, for the caller to remove the file, and null for any other URL. A dismissed report raises CR006; a report already closed as deleted changes nothing and returns deleted false. Tenant anchor: the report row''s org_id, which must be the caller''s own (CR006 otherwise).';



CREATE OR REPLACE FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") IS 'Closes an open content report as dismissed, for a church admin only (CR003). Tenant anchor: the report row''s org_id, which must be the caller''s own; a report in another church, already closed, or missing raises CR006.';



CREATE OR REPLACE FUNCTION "public"."content_report_file"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."content_report_file"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."content_report_file"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") IS 'Stores a report by _reporter on one row, with a copy of it read from the row itself; a second report of the same row by the same person, while their first is open, returns the first. Called only by content_report() and prayer_content_report(). Tenant anchor: the reported row''s own org_id; _reporter must be a member or church admin of that org (CR006). CR004 when _reporter is the row''s named writer or the profile itself; CR005 for an unknown kind or a note over 1000 characters.';



CREATE OR REPLACE FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _new uuid[];
  _total integer;
begin
  -- Locked so two adds can't both fit under the size cap.
  perform 1 from public.conversations c
  where c.id = _conversation_id and c.org_id = _org and c.kind = 'chat'
  for update;
  if not found or not public.conversation_reader(_conversation_id, _me) then
    raise exception 'only someone in a chat can add people to it' using errcode = 'MS003';
  end if;

  select coalesce(array_agg(distinct t.id), '{}') into _new
  from unnest(coalesce(_member_ids, '{}')) as t (id)
  where t.id is not null
    and not exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = _conversation_id and cm.org_id = _org
        and cm.profile_id = t.id and cm.left_at is null);

  if cardinality(coalesce(_member_ids, '{}')) < 1
     or exists (select 1 from unnest(_member_ids) as t (id) where t.id is null) then
    raise exception 'name at least one person to add' using errcode = 'MS005';
  end if;
  if not public.messageable_people(_me, _org, _new) then
    raise exception 'one of those people can''t be added' using errcode = 'MS004';
  end if;

  select count(*) into _total
  from public.conversation_members cm
  where cm.conversation_id = _conversation_id and cm.org_id = _org and cm.left_at is null;
  if _total + cardinality(_new) > 100 then
    raise exception 'a chat holds at most 100 people' using errcode = 'MS005';
  end if;

  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _conversation_id, _org, p.id, _me from unnest(_new) as p (id)
  on conflict (conversation_id, profile_id) do update
    set left_at = null, joined_at = now(), added_by = excluded.added_by;
end;
$$;


ALTER FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) IS 'Adds people to a chat the caller is in, or brings back someone who left. Tenant anchor: auth.uid()''s own profile; the chat must be in that org and each person must pass messageable_people() (MS004). MS003 when the caller isn''t in the chat or it isn''t a chat, MS005 past 100 people.';



CREATE OR REPLACE FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[] DEFAULT '{}'::"uuid"[], "_welcomes" "bytea"[] DEFAULT '{}'::"bytea"[], "_settles" "uuid"[] DEFAULT '{}'::"uuid"[]) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _current bigint;
  _seq bigint;
  _commit_seq bigint;
  _count integer := cardinality(coalesce(_welcome_device_ids, '{}'));
begin
  if _epoch is null or _commit is null or octet_length(_commit) not between 1 and 262144
     or _count <> cardinality(coalesce(_welcomes, '{}'))
     or _count > 500
     or exists (
       select 1 from unnest(_welcome_device_ids, _welcomes) as w (device_id, bytes)
       where w.device_id is null or w.bytes is null or octet_length(w.bytes) not between 1 and 1048576)
     or (select count(distinct w) from unnest(_welcome_device_ids) as w) <> _count then
    raise exception 'send a commit of at most 262144 bytes and one welcome for each new device' using errcode = 'MS005';
  end if;

  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  -- Each welcome's foreign key needs its device row, as the commit's needs the sender's.
  perform public.mls_send_lock(_org, _me, _device_id || coalesce(_welcome_device_ids, '{}'));

  select c.epoch, c.last_seq into _current, _seq
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org
  for update;

  -- Asked again under the lock: the caller may have left while this waited.
  if not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_allowed(_org, _me, _device_id);

  -- Two devices that commit at once both made theirs in the same epoch. The
  -- first to take the lock wins; the second finds the epoch moved.
  if _epoch <> _current then
    raise exception 'the conversation is at a later epoch' using errcode = 'MS008';
  end if;

  -- A welcome goes only to a device whose owner can read the conversation now.
  if exists (
    select 1 from unnest(_welcome_device_ids) as w (device_id)
    where not exists (
      select 1 from public.devices d
      where d.id = w.device_id and d.org_id = _org
        and public.conversation_reader(_conversation_id, d.profile_id))
  ) then
    raise exception 'a welcome names a device that isn''t in this conversation' using errcode = 'MS004';
  end if;

  _commit_seq := _seq + 1;
  insert into public.mls_messages (org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext)
  values (_org, _conversation_id, _commit_seq, _device_id, 'commit', _epoch, _commit);

  insert into public.mls_messages
    (org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext, recipient_device_id)
  select _org, _conversation_id, _commit_seq + w.n, _device_id, 'welcome', _epoch + 1, w.bytes, w.device_id
  from unnest(_welcome_device_ids, _welcomes) with ordinality as w (device_id, bytes, n);

  update public.conversations c
     set epoch = _epoch + 1, last_seq = _commit_seq + _count
   where c.id = _conversation_id and c.org_id = _org;

  -- Nothing was queued while the first commit was being made, so a device
  -- that joined meanwhile is in neither the commit nor the queue. Every
  -- device the commit can't have added, because it carries no welcome for it,
  -- is queued here.
  if _current = 0 then
    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id, device_id)
    select _org, _conversation_id, 'add', d.profile_id, d.id
    from public.devices d
    where d.org_id = _org
      and d.id <> _device_id
      and d.id <> all (coalesce(_welcome_device_ids, '{}'))
      and public.conversation_reader(_conversation_id, d.profile_id);
  end if;

  delete from public.conversation_pending_changes p
  where p.conversation_id = _conversation_id and p.org_id = _org
    and p.id = any (coalesce(_settles, '{}'));

  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _commit_seq;
end;
$$;


ALTER FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[], "_welcomes" "bytea"[], "_settles" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[], "_welcomes" "bytea"[], "_settles" "uuid"[]) IS 'Stores a commit from one of the caller''s devices, the welcome for each device it adds, and deletes the pending changes it carries, in one transaction, and moves the conversation to the next epoch. A conversation''s first commit also queues an add for every device of someone who can read the conversation that it carries no welcome for, apart from the committing device. Accepted only when made in the conversation''s current epoch: a commit for any other is refused (MS008) and stores nothing, so every device applies commits in one order. Returns the commit''s sequence number; the welcomes take the numbers after it. Tenant anchor: auth.uid()''s own profile; the conversation, the device, every welcome''s device and every pending change must be in that org, the caller must be able to post and own the device (MS003), and each welcome''s device must belong to someone who can read the conversation (MS004). MS001 Messages off, MS002 too fast, MS005 bad input.';



CREATE OR REPLACE FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") RETURNS TABLE("device_id" "uuid", "profile_id" "uuid")
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.messages_caller_org();
begin
  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_read_conversation(_conversation_id) then
    return;
  end if;

  -- The devices of everyone who reads it now, and every device that has
  -- stored a row in it, so someone who has left is still known as the
  -- sender of what they wrote before.
  return query
  select d.id, d.profile_id
  from public.devices d
  where d.org_id = _org
    and d.profile_id in (select r from public.conversation_readers(_conversation_id) as r)
  union
  select d.id, d.profile_id
  from public.devices d
  where d.org_id = _org
    and exists (
      select 1 from public.mls_messages m
      where m.sender_device_id = d.id
        and m.content_type <> 'welcome'
        and m.conversation_id = _conversation_id
        and m.org_id = _org);
end;
$$;


ALTER FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") IS 'Each device of a current reader of the conversation, and each device that has stored a row in it, with the person it is registered to: ids only, never a key. Nothing for someone who cannot read the conversation or for another church''s conversation. Tenant anchor: messages_caller_org(), auth.uid()''s own profile, which the conversation and every device row must share. MS003 for a caller with no profile or still pending, MS001 when Messages is off.';



CREATE OR REPLACE FUNCTION "public"."conversation_for_group_or_team"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if tg_table_name = 'groups' then
    insert into public.conversations (org_id, kind, group_id) values (new.org_id, 'group', new.id);
  else
    insert into public.conversations (org_id, kind, team_id) values (new.org_id, 'team', new.id);
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."conversation_for_group_or_team"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_for_group_or_team"() IS 'Trigger on groups and teams: makes the new group''s or team''s chat. Tenant anchor: the new row''s own org_id.';



CREATE OR REPLACE FUNCTION "public"."conversation_id_or_null"("_text" "text") RETURNS "uuid"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
  select case
    when _text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then _text::uuid
  end;
$_$;


ALTER FUNCTION "public"."conversation_id_or_null"("_text" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_id_or_null"("_text" "text") IS 'The text as a uuid when it is one in lower-case canonical form, else null. Reads no table.';



CREATE OR REPLACE FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
begin
  -- The lock a send or a commit holds, so a leave lands wholly before or after
  -- each one. Only a member takes it.
  perform 1
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org and c.kind = 'chat'
    and exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = c.id and cm.org_id = _org and cm.profile_id = _me and cm.left_at is null)
  for update;

  update public.conversation_members cm
     set left_at = now()
   where cm.conversation_id = _conversation_id
     and cm.org_id = _org
     and cm.profile_id = _me
     and cm.left_at is null
     and exists (
       select 1 from public.conversations c
       where c.id = cm.conversation_id and c.org_id = _org and c.kind = 'chat');
  if not found then
    raise exception 'no chat to leave' using errcode = 'MS006';
  end if;
end;
$$;


ALTER FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") IS 'The caller leaves a chat: their row gets a left_at, which ends their access at once and queues their removal for the next commit. Chats only; a group or team chat is left by leaving the group or team. Tenant anchor: auth.uid()''s own profile and row. MS006 when there is nothing to leave.';



CREATE OR REPLACE FUNCTION "public"."conversation_list"() RETURNS TABLE("conversation_id" "uuid", "kind" "text", "group_id" "uuid", "team_id" "uuid", "other_profile_id" "uuid", "epoch" bigint, "last_seq" bigint, "last_read_seq" bigint, "muted" boolean)
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select c.id, c.kind, c.group_id, c.team_id,
    case when c.kind = 'direct' then (
      select p from public.conversation_people(c.id) as p where p <> (select auth.uid()) limit 1
    ) end,
    c.epoch, c.last_seq, coalesce(cm.last_read_seq, 0), coalesce(cm.muted, false)
  from public.conversations c
  left join public.conversation_members cm
    on cm.conversation_id = c.id and cm.profile_id = (select auth.uid())
  order by c.created_at desc, c.id;
$$;


ALTER FUNCTION "public"."conversation_list"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_list"() IS 'The caller''s conversations, each with its epoch, its newest sequence number, and their own read point and mute. No name and no preview: the server has neither. Security invoker: row security on conversations and conversation_members decides what it returns.';



CREATE OR REPLACE FUNCTION "public"."conversation_members_clamp_read_point"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _last bigint;
begin
  select c.last_seq into _last
  from public.conversations c
  where c.id = new.conversation_id and c.org_id = new.org_id;
  new.last_read_seq := least(greatest(coalesce(new.last_read_seq, 0), 0), coalesce(_last, 0));
  return new;
end;
$$;


ALTER FUNCTION "public"."conversation_members_clamp_read_point"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_members_clamp_read_point"() IS 'Trigger on conversation_members: holds last_read_seq between 0 and the conversation''s last_seq. Tenant anchor: the row''s own org_id, which the conversation must share.';



CREATE OR REPLACE FUNCTION "public"."conversation_membership_changed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _kind text;
  _old_target uuid;
  _old_profile uuid;
  _new_target uuid;
  _new_profile uuid;
  _row record;
begin
  if tg_table_name = 'group_members' then
    _kind := 'group';
    if tg_op <> 'INSERT' then _old_target := old.group_id; _old_profile := old.profile_id; end if;
    if tg_op <> 'DELETE' then _new_target := new.group_id; _new_profile := new.profile_id; end if;
  elsif tg_table_name = 'team_members' then
    _kind := 'team';
    if tg_op <> 'INSERT' then _old_target := old.team_id; _old_profile := old.profile_id; end if;
    if tg_op <> 'DELETE' then _new_target := new.team_id; _new_profile := new.profile_id; end if;
  else
    -- conversation_members. In a group or team chat the row is only a read
    -- point, and a row with a left_at is someone who is not in the chat.
    _kind := 'own';
    if tg_op <> 'INSERT' and old.left_at is null then
      _old_target := old.conversation_id; _old_profile := old.profile_id;
    end if;
    if tg_op <> 'DELETE' and new.left_at is null then
      _new_target := new.conversation_id; _new_profile := new.profile_id;
    end if;
  end if;

  -- A change of role, or of a read point, moves nobody.
  if _old_target is not distinct from _new_target and _old_profile is not distinct from _new_profile then
    return null;
  end if;

  for _row in
    select v.change, v.org_id, v.target, v.profile_id
    from (values
      ('remove', case when tg_op <> 'INSERT' then old.org_id end, _old_target, _old_profile),
      ('add', case when tg_op <> 'DELETE' then new.org_id end, _new_target, _new_profile)
    ) as v (change, org_id, target, profile_id)
    where v.target is not null
  loop
    perform 1
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _row.org_id
      and c.epoch = 0
      and case _kind
        when 'group' then c.kind = 'group' and c.group_id = _row.target
        when 'team' then c.kind = 'team' and c.team_id = _row.target
        else c.kind in ('direct', 'chat') and c.id = _row.target
      end
    for share of c;

    insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id)
    select c.org_id, c.id, _row.change, _row.profile_id
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _row.org_id
      and c.epoch > 0
      and case _kind
        when 'group' then c.kind = 'group' and c.group_id = _row.target
        when 'team' then c.kind = 'team' and c.team_id = _row.target
        else c.kind in ('direct', 'chat') and c.id = _row.target
      end;
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."conversation_membership_changed"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_membership_changed"() IS 'Trigger on group_members, team_members and conversation_members: queues an add or a remove in conversation_pending_changes for the group''s chat, the team''s chat, or the direct message or chat, once it has its first commit. A membership row moved to another group, team or person queues a remove for the old one and an add for the new. Tenant anchor: the changed row''s own org_id, which the conversation must share.';



CREATE OR REPLACE FUNCTION "public"."conversation_people"("_conversation_id" "uuid") RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select cm.profile_id
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id and c.org_id = cm.org_id
  where cm.conversation_id = _conversation_id
    and cm.left_at is null
    and c.kind in ('direct', 'chat')
    and public.conversation_reader(_conversation_id, auth.uid());
$$;


ALTER FUNCTION "public"."conversation_people"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_people"("_conversation_id" "uuid") IS 'The people in a direct message or chat, for someone in it; nothing for anyone else, and nothing for a group or team chat, whose people are the group''s or team''s. Returns ids only, never a read point or mute. Tenant anchor: conversation_reader() matches the caller''s org_id to the conversation''s.';



CREATE OR REPLACE FUNCTION "public"."conversation_queue_photo_cleanup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'message-photos', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'message-photos'
   and s.name like o.id::text || '/messages/' || old.id::text || '/%'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;


ALTER FUNCTION "public"."conversation_queue_photo_cleanup"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_queue_photo_cleanup"() IS 'Trigger on conversations: before a conversation is deleted, records each file under <org_id>/messages/<conversation_id>/ in storage_cleanup_pending, unless the church itself is being deleted. Tenant anchor: the conversation row''s own org_id, which is also the key prefix.';



CREATE OR REPLACE FUNCTION "public"."conversation_reader"("_conversation_id" "uuid", "_profile_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.conversations c
    join public.profiles p on p.id = _profile_id and p.org_id = c.org_id
    join public.organizations o on o.id = c.org_id
    where c.id = _conversation_id
      and p.role <> 'pending'
      and o.messages_enabled
      and case c.kind
        when 'group' then
          exists (
            select 1 from public.group_members gm
            where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = p.id)
          and not exists (
            select 1 from public.group_settings gs
            where gs.group_id = c.group_id and gs.org_id = c.org_id and not gs.chat_enabled)
        when 'team' then
          exists (
            select 1 from public.team_members tm
            join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
            where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = p.id
              and t.chat_enabled)
        else
          exists (
            select 1 from public.conversation_members cm
            where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = p.id
              and cm.left_at is null)
      end
  );
$$;


ALTER FUNCTION "public"."conversation_reader"("_conversation_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_reader"("_conversation_id" "uuid", "_profile_id" "uuid") IS 'True when the person can read the conversation: Messages is on for the church, they are not pending, their profile is in the conversation''s org, and they are a current member of the group (chat switch on), a current member of the team (chat switch on), or hold a membership row with no left_at in a direct message or chat. Tenant anchor: the conversations row''s org_id. No client role may execute it, since it answers for any person: clients ask can_read_conversation().';



CREATE OR REPLACE FUNCTION "public"."conversation_readers"("_conversation_id" "uuid") RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select r.profile_id
  from (
    select gm.profile_id
    from public.conversations c
    join public.group_members gm on gm.group_id = c.group_id and gm.org_id = c.org_id
    where c.id = _conversation_id and c.kind = 'group'
    union
    select tm.profile_id
    from public.conversations c
    join public.team_members tm on tm.team_id = c.team_id and tm.org_id = c.org_id
    where c.id = _conversation_id and c.kind = 'team'
    union
    select cm.profile_id
    from public.conversations c
    join public.conversation_members cm on cm.conversation_id = c.id and cm.org_id = c.org_id
    where c.id = _conversation_id and c.kind in ('direct', 'chat') and cm.left_at is null
  ) r
  where public.conversation_reader(_conversation_id, r.profile_id);
$$;


ALTER FUNCTION "public"."conversation_readers"("_conversation_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_readers"("_conversation_id" "uuid") IS 'Every person who can read the conversation now, by conversation_reader(). For the trigger that tells each of them of new rows. Tenant anchor: the conversations row''s org_id, which each membership row must share. No client role may execute it.';



CREATE OR REPLACE FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _others uuid[];
  _id uuid;
begin
  select coalesce(array_agg(distinct t.id), '{}') into _others
  from unnest(coalesce(_member_ids, '{}')) as t (id)
  where t.id is distinct from _me;

  if cardinality(_others) < 1 or cardinality(_others) > 99
     or exists (select 1 from unnest(_member_ids) as t (id) where t.id is null) then
    raise exception 'a chat needs 1 to 99 other people' using errcode = 'MS005';
  end if;
  if not public.messageable_people(_me, _org, _others) then
    raise exception 'one of those people can''t be added' using errcode = 'MS004';
  end if;

  insert into public.conversations (org_id, kind, created_by)
  values (_org, 'chat', _me)
  returning id into _id;
  insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
  select _id, _org, p.id, _me from unnest(_others || _me) as p (id);
  return _id;
end;
$$;


ALTER FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) IS 'Starts a chat with the caller and the listed people. Takes no name: the phone sends it encrypted. Tenant anchor: auth.uid()''s own profile; every listed person must pass messageable_people() against that org (MS004). MS005 for no people or more than 99.';



CREATE OR REPLACE FUNCTION "public"."conversation_start_direct"("_other" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _key text;
  _id uuid;
begin
  if _other is null or not public.messageable_people(_me, _org, array[_other]) then
    raise exception 'that person can''t be messaged' using errcode = 'MS004';
  end if;

  _key := least(_me::text, _other::text) || ':' || greatest(_me::text, _other::text);
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.conversations:direct:' || _key, 0));

  select c.id into _id
  from public.conversations c
  where c.org_id = _org and c.kind = 'direct' and c.direct_key = _key;

  if _id is null then
    insert into public.conversations (org_id, kind, direct_key, created_by)
    values (_org, 'direct', _key, _me)
    returning id into _id;
    insert into public.conversation_members (conversation_id, org_id, profile_id, added_by)
    values (_id, _org, _me, _me), (_id, _org, _other, _me);
  end if;
  return _id;
end;
$$;


ALTER FUNCTION "public"."conversation_start_direct"("_other" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."conversation_start_direct"("_other" "uuid") IS 'Starts the caller''s direct message with another person, or returns the one they already have. Tenant anchor: auth.uid()''s own profile; the other person must be an approved member with an account in that org who shares a group with the caller, with no block either way (MS004). MS001 Messages off, MS003 caller pending.';



CREATE OR REPLACE FUNCTION "public"."create_own_household"("_family_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _uid uuid := auth.uid();
  _org uuid;
  _role text;
  _current_family uuid;
  _name text := btrim(_family_name);
  _family_id uuid;
begin
  if _uid is null then
    raise exception 'create_own_household: no signed-in principal'
      using errcode = '42501';
  end if;

  -- FOR UPDATE: two concurrent calls from one person serialise here, and the
  -- second sees the household the first set.
  select p.org_id, p.role, p.family_id
    into _org, _role, _current_family
    from public.profiles p
   where p.id = _uid
     for update;

  if _org is null or _role is null or _role not in ('member', 'admin') then
    raise exception 'create_own_household: caller is not a member'
      using errcode = '42501';
  end if;

  if _current_family is not null then
    raise exception 'create_own_household: caller already belongs to a household'
      using errcode = 'HH001';
  end if;

  if _name is null or _name = '' then
    raise exception 'create_own_household: household name is blank'
      using errcode = '22023';
  end if;

  insert into public.family_units (org_id, family_name)
  values (_org, _name)
  returning id into _family_id;

  update public.profiles
     set family_id = _family_id,
         relationship = 'primary'
   where id = _uid
     and org_id = _org;

  return _family_id;
end;
$$;


ALTER FUNCTION "public"."create_own_household"("_family_name" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."create_own_household"("_family_name" "text") IS 'Creates a household for the signed-in member and puts their profile in it as its primary, returning its id. Tenant anchor: org from auth.uid()''s own profile. Refuses anyone who is not a member or church admin, and anyone already in a household.';



CREATE OR REPLACE FUNCTION "public"."current_family_id"() RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select family_id from public.profiles
  where id = auth.uid()
    and org_id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."current_family_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_person"("_person_id" "uuid", "_org_id" "uuid", "_anonymous_request_ids" "uuid"[] DEFAULT '{}'::"uuid"[], "_hidden_comment_ids" "uuid"[] DEFAULT '{}'::"uuid"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid;
  _role text;
  _profile_email text;
  _family uuid;
  _first_name text;
  _last_name text;
  _preferred_name text;
  _login_email text;
  _today date;
  _date record;
  _opened jsonb := '[]'::jsonb;
  _addresses text[];
  _own_entries uuid[];
  _outcomes jsonb;
  _household_entries uuid[] := '{}';
  _household_goes boolean := false;
  _own_uses uuid[];
  _linked_requests uuid[];
  _accepted_tokens uuid[];
  _photo_keys text[];
  _message_photo_keys text[];
  _report_photo_keys text[];
begin
  select p.org_id, p.role, p.email, p.family_id, p.first_name, p.last_name, p.preferred_name
    into _org, _role, _profile_email, _family, _first_name, _last_name, _preferred_name
  from public.profiles p
  where p.id = _person_id;

  if _org is null or _org is distinct from _org_id then
    raise exception 'delete_person: no such person in this church' using errcode = 'AD001';
  end if;

  if exists (select 1 from public.platform_admins a where a.profile_id = _person_id) then
    raise exception 'delete_person: a platform operator can''t be deleted here' using errcode = 'AD002';
  end if;

  -- The same lock profiles_keep_one_church_admin takes, held from here so this
  -- refusal comes before any write. The trigger still decides at the delete, for
  -- a person made an admin since the read above.
  if _role = 'admin' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('public.profiles:church_admin'), pg_catalog.hashtext(_org::text));
    if not exists (
      select 1 from public.profiles p
      where p.org_id = _org and p.role = 'admin' and p.id <> _person_id
    ) then
      raise exception 'delete_person: a church needs at least one church admin' using errcode = 'CA001';
    end if;
  end if;

  -- After the lock, so a second delete of the same person waits here and then
  -- finds no row, rather than reaching the writes below.
  select u.email into _login_email from auth.users u where u.id = _person_id for update;
  if not found then
    raise exception 'delete_person: no such person in this church' using errcode = 'AD001';
  end if;

  select (pg_catalog.now() at time zone o.timezone)::date into _today
  from public.organizations o where o.id = _org;

  -- serving_signups.created_by cascades, so a date this person booked and shares
  -- has to move first. A future date left with nobody on it opens up, and the
  -- caller tells the team's leaders. A past one is history: it stays unless the
  -- created_by cascade takes it, because they booked it themself.
  for _date in
    select s.id, s.created_by, s.service_date, s.team_id, t.group_id, t.name as team_name,
           (select a.profile_id from public.serving_signup_attendees a
             where a.signup_id = s.id and a.org_id = _org and a.profile_id <> _person_id
             order by a.profile_id limit 1) as remaining
    from public.serving_signups s
    join public.teams t on t.id = s.team_id and t.org_id = s.org_id
    where s.org_id = _org
      and (s.created_by = _person_id
           or exists (select 1 from public.serving_signup_attendees a
                       where a.signup_id = s.id and a.org_id = _org and a.profile_id = _person_id))
    for update of s
  loop
    if _date.remaining is not null then
      if _date.created_by = _person_id then
        update public.serving_signups set created_by = _date.remaining
        where id = _date.id and org_id = _org;
      end if;
    elsif _date.service_date >= _today then
      delete from public.serving_signups where id = _date.id and org_id = _org;
      _opened := _opened || jsonb_build_object(
        'team_id', _date.team_id,
        'group_id', _date.group_id,
        'team_name', _date.team_name,
        'service_date', _date.service_date);
    end if;
  end loop;

  select coalesce(array_agg(distinct a), '{}') into _addresses
  from unnest(array[pg_catalog.lower(_profile_email), pg_catalog.lower(_login_email)]) as a
  where a is not null;

  select coalesce(array_agg(m.id), '{}') into _own_entries
  from public.family_members m
  where m.org_id = _org and m.claimed_profile_id = _person_id;

  -- Everything at an address they still hold is theirs, since group_invite_redeem()
  -- refuses an address with a profile. An address they have left may be shared and
  -- nothing records whose a row there is, so only a request linked to them through
  -- an invite goes, and not one with a setup link waiting: theirs was spent when
  -- they signed up, so that link is for someone else, who reused the row.
  select coalesce(array_agg(u.id), '{}'),
         coalesce(array_agg(u.access_request_id) filter (where u.access_request_id is not null), '{}')
    into _own_uses, _linked_requests
  from public.group_invite_uses u
  where u.org_id = _org and u.profile_id = _person_id;

  select coalesce(array_agg(i.token), '{}') into _accepted_tokens
  from public.family_invites i
  where i.org_id = _org and i.family_member_id = any (_own_entries) and i.accepted_at is not null;

  delete from public.family_invites i
  where i.org_id = _org and i.accepted_at is null and pg_catalog.lower(i.invite_email) = any (_addresses);

  -- The rows stay, because max_uses counts them: without them a used-up link
  -- would admit someone again. The profile link clears through its foreign key.
  -- group_invite_uses_signup_has_email requires an email on signup_sent, and the
  -- placeholder can't equal an address, since group_invite_redeem() requires an @.
  update public.group_invite_uses u
     set email = case when u.outcome = 'signup_sent' then 'deleted' end,
         access_request_id = null
   where u.org_id = _org
     and (u.id = any (_own_uses)
          or (u.profile_id is null and pg_catalog.lower(u.email) = any (_addresses)));

  delete from public.access_requests r
  where r.org_id = _org
    and (pg_catalog.lower(r.email) = any (_addresses)
         or (r.signup_token is null
             and (r.id = any (_linked_requests) or r.invite_token = any (_accepted_tokens))));

  _outcomes := public.person_deletion_outcomes(_person_id, _org);
  _household_goes := coalesce((_outcomes #>> '{household,goes}')::boolean, false);
  if _household_goes then
    select coalesce(array_agg((e ->> 'id')::uuid), '{}') into _household_entries
    from jsonb_array_elements(_outcomes #> '{household,entries}') as e;
  end if;

  select coalesce(array_agg(o.name), '{}') into _photo_keys
  from storage.objects o
  where o.bucket_id = 'avatars'
    and (o.name like _org || '/profiles/' || _person_id || '/%'
         or o.name like _person_id || '/%'
         or exists (select 1 from unnest(_own_entries || _household_entries) as e(id)
                     where o.name like _org || '/family-members/' || e.id || '/%'
                        or o.name like 'family-members/' || e.id || '/%')
         or (_household_goes and (o.name like _org || '/families/' || _family || '/%'
                                  or o.name like 'families/' || _family || '/%')));

  -- The encrypted photo files they uploaded. No row names a file, so Storage's
  -- own record of who uploaded it is what finds them.
  select coalesce(array_agg(o.name), '{}') into _message_photo_keys
  from storage.objects o
  where o.bucket_id = 'message-photos'
    and o.owner_id = _person_id::text
    and o.name like _org || '/messages/%';

  -- The photos sent with their reports, found by the report rather than by
  -- who uploaded the file: the key names the report. Locking the reports first
  -- waits out an upload still holding report_photo_uploadable()'s lock; one
  -- that lands later is queued by storage_cleanup_pending_settle().
  perform 1 from public.reported_messages r
  where r.org_id = _org and r.reporter_id = _person_id
  order by r.id
  for update;

  select coalesce(array_agg(o.name), '{}') into _report_photo_keys
  from storage.objects o
  where o.bucket_id = 'report-photos'
    and exists (select 1 from public.reported_messages r
                 where r.org_id = _org and r.reporter_id = _person_id
                   and o.name like _org || '/reports/' || r.id || '/%');

  -- A retry can't find these once the profile is gone, so they wait here until
  -- Storage confirms each file removed.
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'message-photos', k from unnest(_message_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select _org, 'report-photos', k from unnest(_report_photo_keys) as k
  on conflict (bucket, object_key) do nothing;

  -- Before the profile goes: its foreign key clears reporter_id, and nothing
  -- would say whose these were.
  delete from public.reported_message_context c
  using public.reported_messages r
  where c.org_id = _org and r.org_id = _org
    and r.id = c.report_id and r.reporter_id = _person_id;

  -- The profile's cascade would take these too; done here so each is a
  -- statement of this function and scoped to the church. Devices go first,
  -- while the memberships that say which conversations to tell still exist.
  -- All are locked before any goes: the first to go takes the sender lock, and
  -- a send that holds another of the rows would then wait on it.
  perform 1 from public.devices d where d.org_id = _org and d.profile_id = _person_id order by d.id for update;
  delete from public.devices d where d.org_id = _org and d.profile_id = _person_id;
  delete from public.conversation_members cm where cm.org_id = _org and cm.profile_id = _person_id;
  delete from public.blocked_people b
  where b.org_id = _org and (b.blocker_id = _person_id or b.blocked_id = _person_id);

  -- The foreign key would only unclaim it, leaving them listed in the household.
  delete from public.family_members m where m.org_id = _org and m.id = any (_own_entries);

  if _household_goes then
    delete from public.family_units f where f.org_id = _org and f.id = _family;
  end if;

  delete from public.prayer_requests r
  where r.org_id = _org
    and r.is_anonymous
    and (r.author_id is null or r.author_id = _person_id)
    and r.id = any (coalesce(_anonymous_request_ids, '{}'));

  -- Named comments go with the profile's cascade, and comments on their requests
  -- with those requests.
  delete from public.prayer_comments c
  where c.org_id = _org
    and c.writer_id is null
    and c.id = any (coalesce(_hidden_comment_ids, '{}'));

  delete from auth.users u where u.id = _person_id;
  if not found then
    raise exception 'delete_person: the login was gone before it could be deleted' using errcode = 'AD001';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(_outcomes -> 'funds') as o (id uuid, recipient_id uuid)
    where not exists (
      select 1 from public.giving_funds f
      where f.org_id = _org
        and f.id = o.id
        and f.steward_id is not distinct from o.recipient_id
        and f.needs_review)
  ) then
    raise exception 'delete_person: a fund didn''t end as its outcome said' using errcode = 'AD003';
  end if;

  return jsonb_build_object(
    'first_name', _first_name,
    'last_name', _last_name,
    'preferred_name', _preferred_name,
    'email', _profile_email,
    'opened_dates', _opened,
    'photo_keys', to_jsonb(_photo_keys),
    'message_photo_keys', to_jsonb(_message_photo_keys),
    'report_photo_keys', to_jsonb(_report_photo_keys));
end;
$$;


ALTER FUNCTION "public"."delete_person"("_person_id" "uuid", "_org_id" "uuid", "_anonymous_request_ids" "uuid"[], "_hidden_comment_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."delete_person"("_person_id" "uuid", "_org_id" "uuid", "_anonymous_request_ids" "uuid"[], "_hidden_comment_ids" "uuid"[]) IS 'Deletes one person and their login in a single transaction, and returns the storage keys and opened serving dates for the caller to act on after commit: photo_keys are in the avatars bucket, message_photo_keys in message-photos and report_photo_keys in report-photos; the last two are also recorded in storage_cleanup_pending, until each file is confirmed removed. Their devices and key packages go, and their removal is queued in each conversation they were in; the rows their devices sent stay with no sender, and mls_message_senders no longer names them; their conversation rows and blocks go. The reports they made stay with no reporter, but the earlier-message copies sent with them go, and so do the report photos. _anonymous_request_ids are the person''s anonymous requests, which the caller finds by their author hash, plus those still carrying their author_id, which the backfill may hash meanwhile; only anonymous rows of the person''s church among them that are hashed or name the person are deleted. _hidden_comment_ids are the person''s hidden-name prayer comments, found the same way by their writer hash; only hidden-name comments of the person''s church among them are deleted. Tenant anchor: org_id from the target''s profile row; _org_id is only compared with it. service_role only. Raises AD001, AD002, CA001 or AD003.';



CREATE OR REPLACE FUNCTION "public"."device_changed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _device uuid := case when tg_op = 'INSERT' then new.id else old.id end;
  _profile uuid := case when tg_op = 'INSERT' then new.profile_id else old.profile_id end;
  _org uuid := case when tg_op = 'INSERT' then new.org_id else old.org_id end;
begin
  -- A new device waits for a first commit that is being stored, as a new
  -- member does. A removed device needs no wait: a welcome addressed to it
  -- fails on its foreign key.
  if tg_op = 'INSERT' then
    perform 1
    from public.conversations c
    join public.organizations o on o.id = c.org_id
    where c.org_id = _org
      and c.epoch = 0
      and case c.kind
        when 'group' then exists (
          select 1 from public.group_members gm
          where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = _profile)
        when 'team' then exists (
          select 1 from public.team_members tm
          where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = _profile)
        else exists (
          select 1 from public.conversation_members cm
          where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = _profile
            and cm.left_at is null)
      end
    for share of c;
  end if;

  insert into public.conversation_pending_changes (org_id, conversation_id, change, profile_id, device_id)
  select c.org_id, c.id, case when tg_op = 'INSERT' then 'add' else 'remove' end, _profile, _device
  from public.conversations c
  join public.organizations o on o.id = c.org_id
  where c.org_id = _org
    and c.epoch > 0
    and case c.kind
      when 'group' then exists (
        select 1 from public.group_members gm
        where gm.group_id = c.group_id and gm.org_id = c.org_id and gm.profile_id = _profile)
      when 'team' then exists (
        select 1 from public.team_members tm
        where tm.team_id = c.team_id and tm.org_id = c.org_id and tm.profile_id = _profile)
      else exists (
        select 1 from public.conversation_members cm
        where cm.conversation_id = c.id and cm.org_id = c.org_id and cm.profile_id = _profile
          and cm.left_at is null)
    end;
  return null;
end;
$$;


ALTER FUNCTION "public"."device_changed"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."device_changed"() IS 'Trigger on devices: when a person registers or removes a device, queues an add or a remove of that device in every conversation they are in that has its first commit. Tenant anchor: the device row''s own org_id, which each conversation must share.';



CREATE OR REPLACE FUNCTION "public"."device_keep_send_count"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _cutoff timestamptz;
  _sent integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.mls_messages:sender:' || old.profile_id::text, 0));
  _cutoff := pg_catalog.clock_timestamp() - interval '60 seconds';

  delete from public.removed_device_sends r
  where r.org_id = old.org_id and r.profile_id = old.profile_id and r.removed_at < _cutoff;

  select count(*) into _sent
  from public.mls_messages m
  where m.org_id = old.org_id and m.sender_device_id = old.id
    and m.content_type <> 'welcome' and m.created_at >= _cutoff;

  -- Through profiles, so a device going with its person writes nothing.
  if _sent > 0 then
    insert into public.removed_device_sends (org_id, profile_id, sent)
    select p.org_id, p.id, _sent
    from public.profiles p
    where p.id = old.profile_id and p.org_id = old.org_id;
  end if;
  return old;
end;
$$;


ALTER FUNCTION "public"."device_keep_send_count"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."device_keep_send_count"() IS 'Trigger on devices: before a device is removed, records in removed_device_sends how many rows it stored in the last 60 seconds, so its owner''s send limit still counts them, and clears that person''s older records. Tenant anchor: the device row''s own org_id, which the person and the counted rows must share.';



CREATE OR REPLACE FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _owner uuid;
  _key bytea;
begin
  if _device_id is null or _credential_key is null
     or octet_length(_credential_key) not between 16 and 1024 then
    raise exception 'a device needs an id and a credential key' using errcode = 'MS005';
  end if;

  -- One person's registrations wait on each other, so two can't both fit
  -- under the cap.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.devices:profile:' || _me::text, 0));

  select d.profile_id, d.credential_key into _owner, _key
  from public.devices d
  where d.id = _device_id;

  if found then
    -- One answer whether the id is another person's or this person's with a
    -- different key, so the refusal doesn't say whose it is.
    if _owner <> _me or _key <> _credential_key then
      raise exception 'that device id is taken' using errcode = 'MS005';
    end if;
    update public.devices d set last_seen_at = now()
    where d.id = _device_id and d.org_id = _org;
    return;
  end if;

  if (select count(*) from public.devices d where d.org_id = _org and d.profile_id = _me) >= 5 then
    raise exception 'a person can have at most five devices' using errcode = 'MS005';
  end if;

  insert into public.devices (id, org_id, profile_id, credential_key)
  values (_device_id, _org, _me, _credential_key);
end;
$$;


ALTER FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") IS 'Registers one of the caller''s phones for Messages, with the public key of its MLS credential, or marks it seen when it is already theirs with that key. Tenant anchor: auth.uid()''s own profile. MS001 Messages off, MS003 caller pending, MS005 for a sixth device, an id that is taken, or a missing or over-long key.';



CREATE OR REPLACE FUNCTION "public"."device_remove"("_device_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
begin
  delete from public.devices d
  where d.id = _device_id and d.org_id = _org and d.profile_id = _me;
  if not found then
    raise exception 'no such device' using errcode = 'MS006';
  end if;
end;
$$;


ALTER FUNCTION "public"."device_remove"("_device_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."device_remove"("_device_id" "uuid") IS 'Removes one of the caller''s own devices, such as a lost phone. Its key packages and any welcome waiting for it go with it, the rows it sent stay with no sender device, and its removal is queued in each conversation the person is in. Works with Messages off. Tenant anchor: auth.uid()''s own profile; the device must be theirs in that org (MS006).';



CREATE OR REPLACE FUNCTION "public"."discoverable_groups"() RETURNS TABLE("id" "uuid", "name" "text", "description" "text", "member_count" integer, "is_private" boolean, "join_policy" "text", "viewer_role" "text", "request_status" "text", "color" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with me as (
    select p.org_id, (p.role = 'admin') as is_admin
    from public.profiles p
    where p.id = auth.uid() and p.role <> 'pending'
  ),
  org as (
    select o.group_discovery from public.organizations o join me on o.id = me.org_id
  )
  select
    g.id,
    g.name,
    g.description,
    (select count(*)::int from public.group_members c
      where c.group_id = g.id and c.org_id = g.org_id),
    g.is_private,
    g.join_policy,
    gm.role,
    r.status,
    (select cal.color from public.event_calendars cal
      where cal.group_id = g.id and cal.org_id = g.org_id
      order by cal.created_at, cal.id
      limit 1)
  from public.groups g
  cross join me
  cross join org
  left join public.group_members gm
    on gm.group_id = g.id and gm.org_id = g.org_id and gm.profile_id = auth.uid()
  left join public.group_join_requests r
    on r.group_id = g.id and r.org_id = g.org_id
   and r.profile_id = auth.uid() and r.status = 'pending'
  where g.org_id = me.org_id
    and (gm.id is not null or (org.group_discovery and (not g.is_private or me.is_admin)))
  order by (gm.id is null), g.name;
$$;


ALTER FUNCTION "public"."discoverable_groups"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."discoverable_groups"() IS 'The groups a member may see on Find a group and Directory › Groups: their own always; others while the org switch is on and the group is not private; private groups additionally for org admins. Tenant anchor: the caller''s own profiles row (auth.uid(), not pending); no parameter. Returns only the columns the discovery row shows, including the group''s calendar color.';



CREATE OR REPLACE FUNCTION "public"."email_quota_consume"("_org_id" "uuid", "_n" integer) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _cap integer;
  _ok boolean;
begin
  -- A non-positive _n is a caller bug, not a refusable request: raising makes
  -- the bug loud, and it closes the door on a negative _n walking sent_count
  -- backwards (the >= 0 CHECK on the table is the second lock on that door).
  if _org_id is null or _n is null or _n <= 0 then
    raise exception 'email_quota_consume: _n must be a positive batch size';
  end if;

  select l.daily_cap into _cap
  from public.org_email_limits l where l.org_id = _org_id;
  -- 500/day default (a placeholder, not a tuned number).
  -- Revisit this default against the Resend plan's actual ceiling as the
  -- tenant count grows — the per-org override in org_email_limits is the
  -- escape hatch in the meantime.
  _cap := coalesce(_cap, 500);

  -- Bounds the INSERT path: without this, the first reserve of a UTC day is
  -- unguarded (ON CONFLICT ... WHERE only constrains the UPDATE arm) and a
  -- fan-out larger than the cap would sail through on a fresh day.
  if _n > _cap then
    return false;
  end if;

  insert into public.org_email_usage as u (org_id, usage_date, sent_count)
  values (_org_id, (now() at time zone 'utc')::date, _n)
  on conflict (org_id, usage_date) do update
    set sent_count = u.sent_count + excluded.sent_count
    where u.sent_count + excluded.sent_count <= _cap
  returning true into _ok;

  return coalesce(_ok, false);
end;
$$;


ALTER FUNCTION "public"."email_quota_consume"("_org_id" "uuid", "_n" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."email_quota_consume"("_org_id" "uuid", "_n" integer) IS 'Atomic per-org daily email quota reserve. Tenant anchor: service_role-only EXECUTE — _org_id must come from an anchor the server-side caller already validated (its RLS-scoped profile, an RLS-checked group row, listActiveOrgs()), never trusted from a request. Returns false when the reservation would exceed the org''s daily cap (org_email_limits.daily_cap, default 500).';



CREATE OR REPLACE FUNCTION "public"."event_answer_counts_check"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _event record;
  _was_adults smallint := 0;
  _was_kids smallint := 0;
  _was_childcare smallint := 0;
  _going int;
  _going_kids int;
  _others_rise boolean;
  _childcare_rise boolean;
begin
  if tg_op = 'UPDATE' then
    _was_adults := old.others_adults;
    _was_kids := old.others_kids;
    _was_childcare := old.childcare_kids;
  end if;
  _others_rise := new.others_adults > _was_adults or new.others_kids > _was_kids;
  _childcare_rise := new.childcare_kids > _was_childcare;

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_going_people(new.event_id, new.occurrence_date) g
  where case when new.family_id is null then g.profile_id = new.profile_id and g.family_id is null
             else g.family_id = new.family_id end;

  -- A set lowered by a delete in progress may have no event row left to read.
  if tg_op = 'INSERT' or _others_rise or _childcare_rise then
    select e.series_id, e.ask_head_counts, e.allow_others, e.others_limit, e.ask_childcare into _event
    from public.events e
    where e.id = new.event_id and e.org_id = new.org_id;
    if _event.series_id is not null then
      raise exception 'counts name the series, not a date edited on its own' using errcode = '22023';
    end if;
    if (_others_rise or _childcare_rise) and _going = 0 then
      raise exception 'counts need someone who is going' using errcode = '22023';
    end if;
    if _others_rise and not (_event.ask_head_counts and _event.allow_others) then
      raise exception 'this event does not ask for others coming' using errcode = '22023';
    end if;
    if _childcare_rise and not (_event.ask_head_counts and _event.ask_childcare) then
      raise exception 'this event does not ask about childcare' using errcode = '22023';
    end if;
    if new.others_adults + new.others_kids > _event.others_limit
       and new.others_adults + new.others_kids > _was_adults + _was_kids then
      raise exception 'more others than this event allows' using errcode = 'HC001';
    end if;
    if _childcare_rise
       and new.childcare_kids > _going_kids + (case when _event.allow_others then new.others_kids else 0 end) then
      raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
    end if;
  end if;

  new.childcare_kids := least(new.childcare_kids, _going_kids + new.others_kids);
  return new;
end;
$$;


ALTER FUNCTION "public"."event_answer_counts_check"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_answer_counts_check"() IS 'Every check on an event_answer_counts row, on every write path; a later check is added here, not in a second trigger. Raises HC001 for more others than others_limit, HC002 for more childcare than kids coming, 22023 for a count the event does not ask for, a set with nobody Going or a date edited on its own. Lowers childcare_kids to the kids coming when a write that raises nothing leaves it above them. Everything is read for the row''s own event_id and org_id.';



CREATE OR REPLACE FUNCTION "public"."event_answer_counts_lock"("_event_id" "uuid", "_occurrence_date" "date", "_holder" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.event_answer_counts:' || _event_id || ':' || _occurrence_date),
    pg_catalog.hashtext(_holder::text));
$$;


ALTER FUNCTION "public"."event_answer_counts_lock"("_event_id" "uuid", "_occurrence_date" "date", "_holder" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."event_answer_counts_settle"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_family_id" "uuid", "_profile_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _going int;
  _going_kids int;
begin
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family_id, _profile_id));

  select count(*), count(*) filter (where g.is_child) into _going, _going_kids
  from public.event_going_people(_event_id, _occurrence_date) g
  where case when _family_id is null then g.profile_id = _profile_id and g.family_id is null
             else g.family_id = _family_id end;

  if _going = 0 then
    delete from public.event_answer_counts c
    where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end;
  else
    update public.event_answer_counts c
       set childcare_kids = _going_kids + c.others_kids
     where c.org_id = _org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
       and case when _family_id is null then c.profile_id = _profile_id else c.family_id = _family_id end
       and c.childcare_kids > _going_kids + c.others_kids;
  end if;
end;
$$;


ALTER FUNCTION "public"."event_answer_counts_settle"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_family_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_answer_counts_settle"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_family_id" "uuid", "_profile_id" "uuid") IS 'Internal: deletes one household''s or person''s counts for a date when nobody they cover is Going, else lowers childcare_kids to the kids coming. Called only by the triggers on rsvps and profiles, which pass the org and household of their own rows.';



CREATE OR REPLACE FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") RETURNS TABLE("family_id" "uuid", "profile_id" "uuid", "others_adults" smallint, "others_kids" smallint, "childcare_kids" smallint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with event as (
    select e.org_id, e.group_id, e.allow_others, e.ask_childcare
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.can_manage_event(e.id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.family_id, g.profile_id, g.is_child, p.is_unlisted, p.last_name, p.first_name,
      -- Who has a row in the caller's list: the group's people, and whoever
      -- else the profiles policy lets the caller read.
      (p.role <> 'pending' and exists (
        select 1 from public.group_members gm
        where gm.group_id = event.group_id and gm.org_id = event.org_id and gm.profile_id = p.id
      ))
      or public.is_admin()
      or p.family_id = public.current_family_id()
      or (not p.is_unlisted and p.role in ('member', 'admin')
          and (public.org_directory_visible() or public.shares_group_with(p.id))) as has_row
    from event
    cross join public.event_going_people(_event_id, _occurrence_date) g
    join public.profiles p on p.id = g.profile_id and p.org_id = event.org_id
  )
  select
    case when under.is_unlisted then null else c.family_id end,
    case when under.is_unlisted then under.profile_id else c.profile_id end,
    case when event.allow_others then c.others_adults else 0 end::smallint,
    case when event.allow_others then c.others_kids else 0 end::smallint,
    case when event.ask_childcare
      then least(c.childcare_kids, behind.kids + case when event.allow_others then c.others_kids else 0 end)
      else 0 end::smallint
  from event
  join public.event_answer_counts c
    on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
  cross join lateral (
    select count(*) filter (where g.is_child) as kids
    from going g
    where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
  ) behind
  cross join lateral (
    select g.profile_id, g.is_unlisted
    from going g
    where g.has_row
      and case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
               else g.family_id = c.family_id end
    order by g.is_unlisted, g.last_name, g.first_name, g.profile_id
    limit 1
  ) under;
$$;


ALTER FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") IS 'The others coming and childcare of each household Going to one date, as they count now, for someone who can manage the event; no rows for anyone else, for an event that does not ask for head counts or for a date edited on its own. Each set comes once: under its household when someone of it who is not hidden has a row in the caller''s list, else under one hidden person''s profile_id with no household, and not at all when nobody of it has a row. Org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."event_going_people"("_event_id" "uuid", "_occurrence_date" "date") RETURNS TABLE("profile_id" "uuid", "family_id" "uuid", "is_child" boolean)
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select p.id, p.family_id, p.relationship is not distinct from 'child'
  from public.rsvps r
  join public.profiles p on p.id = r.user_id and p.org_id = r.org_id
  where r.event_id = _event_id
    and r.occurrence_date = _occurrence_date
    and r.status = 'yes';
$$;


ALTER FUNCTION "public"."event_going_people"("_event_id" "uuid", "_occurrence_date" "date") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_going_people"("_event_id" "uuid", "_occurrence_date" "date") IS 'Internal: the people who count on one date of an event, with their household and whether they are a child. Read by the counts check, the settling step and event_head_count_totals().';



CREATE OR REPLACE FUNCTION "public"."event_group_people"("_event_id" "uuid") RETURNS TABLE("id" "uuid", "first_name" "text", "last_name" "text", "preferred_name" "text", "suffix" "text", "avatar_url" "text", "family_id" "uuid")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select p.id, p.first_name, p.last_name, p.preferred_name, p.suffix, p.avatar_url,
    case when p.is_unlisted then null else p.family_id end
  from public.events e
  join public.group_members gm on gm.group_id = e.group_id and gm.org_id = e.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(e.group_id)
    and p.role <> 'pending';
$$;


ALTER FUNCTION "public"."event_group_people"("_event_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_group_people"("_event_id" "uuid") IS 'The name and photo of every non-pending member of an event''s group, people hidden from the directory included, for a non-pending member of that group; no rows for anyone else. family_id is null for a hidden person. Says nothing about who answered. Org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") RETURNS TABLE("adults" integer, "kids" integer, "others" integer, "childcare_kids" integer)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with event as (
    select e.org_id, e.allow_others,
           e.ask_childcare and public.can_manage_event(e.id) as shows_childcare
    from public.events e
    where e.id = _event_id
      and e.org_id = public.app_request_org_id()
      and public.is_group_member(e.group_id)
      and e.series_id is null
      and e.ask_head_counts
  ),
  going as (
    select g.profile_id, g.family_id, g.is_child
    from event, public.event_going_people(_event_id, _occurrence_date) g
  ),
  sets as (
    select case when event.allow_others then c.others_adults else 0 end as others_adults,
           case when event.allow_others then c.others_kids else 0 end as others_kids,
           c.childcare_kids,
           behind.kids as going_kids
    from event
    join public.event_answer_counts c
      on c.org_id = event.org_id and c.event_id = _event_id and c.occurrence_date = _occurrence_date
    cross join lateral (
      select count(*) as people, count(*) filter (where g.is_child) as kids
      from going g
      where case when c.family_id is null then g.profile_id = c.profile_id and g.family_id is null
                 else g.family_id = c.family_id end
    ) behind
    where behind.people > 0
  )
  select
    ((select count(*) from going g where not g.is_child)
      + (select coalesce(sum(s.others_adults), 0) from sets s))::int,
    ((select count(*) from going g where g.is_child)
      + (select coalesce(sum(s.others_kids), 0) from sets s))::int,
    (select coalesce(sum(s.others_adults + s.others_kids), 0) from sets s)::int,
    case when event.shows_childcare then
      (select coalesce(sum(least(s.childcare_kids, s.going_kids + s.others_kids)), 0) from sets s)::int
    end
  from event;
$$;


ALTER FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") IS 'Adults, kids and others coming to one date of an event, for anyone who can see it, and the kids who need childcare for someone who can manage it, else null. SECURITY DEFINER because row security hides each household''s counts from the group; it returns the sums only. Tenant anchor: the events row, whose org must equal app_request_org_id() and whose group the caller must be an active member of. No row when either fails, when the event does not ask for head counts, or for a date edited on its own.';



CREATE OR REPLACE FUNCTION "public"."event_is_root"("_event_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.events
    where id = _event_id and org_id = public.app_current_org_id() and series_id is null
  );
$$;


ALTER FUNCTION "public"."event_is_root"("_event_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_is_root"("_event_id" "uuid") IS 'True when the event is in the caller''s church and is not one date of a repeating event. Org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."event_reminder_claim"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_reply_event_id" "uuid") RETURNS TABLE("profile_id" "uuid", "email" "text", "first_name" "text", "preferred_name" "text")
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _event_org uuid;
  _group uuid;
begin
  select e.org_id, e.group_id into _event_org, _group
  from public.events e
  where e.id = _event_id;

  if _event_org is null or _event_org is distinct from _org_id then
    raise exception 'event reminder claim rejected: event % is not in org %', _event_id, _org_id
      using errcode = 'ER001';
  end if;

  if _reply_event_id is not null and not exists (
    select 1 from public.events e
    where e.id = _reply_event_id and e.org_id = _org_id and e.series_id = _event_id
  ) then
    raise exception 'event reminder claim rejected: % is not a date of event %', _reply_event_id, _event_id
      using errcode = 'ER001';
  end if;

  insert into public.event_reminder_passes (org_id, event_id, occurrence_date)
  values (_org_id, _event_id, _occurrence_date)
  on conflict do nothing;

  if found then
    insert into public.event_reminder_sends (org_id, event_id, occurrence_date, profile_id)
    select _org_id, _event_id, _occurrence_date, p.id
    from public.profiles p
    join public.rsvps r
      on r.org_id = _org_id
     and r.event_id = _event_id
     and r.occurrence_date = _occurrence_date
     and r.user_id = p.id
     and r.status in ('yes', 'maybe')
    where p.org_id = _org_id
      and p.email is not null
      and p.role <> 'pending'
      and p.email_event_reminders
      and exists (
        select 1 from public.group_members gm
        where gm.org_id = _org_id and gm.group_id = _group and gm.profile_id = p.id
      );
  end if;

  return query
  with claimed as (
    update public.event_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.event_id = _event_id
       and x.occurrence_date = _occurrence_date
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.profile_id
  )
  select c.profile_id, p.email, p.first_name, p.preferred_name
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  where p.email is not null
    and p.email_event_reminders;
end;
$$;


ALTER FUNCTION "public"."event_reminder_claim"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_reply_event_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_reminder_claim"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_reply_event_id" "uuid") IS 'Starts the reminder pass for one date of an event when it has none, fixing its recipients (Yes or Maybe for that date), then claims every unsent reminder in the pass and returns the people to mail. Tenant anchor: the event''s own org_id, compared with _org_id; a mismatch raises ER001. service_role only.';



CREATE OR REPLACE FUNCTION "public"."event_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  with doomed as (
    select p.event_id, p.occurrence_date
    from public.event_reminder_passes p
    where p.org_id = _org_id and p.occurrence_date < _before
    order by p.occurrence_date
    limit _limit
  ),
  gone as (
    delete from public.event_reminder_passes p
    using doomed d
    where p.org_id = _org_id and p.event_id = d.event_id and p.occurrence_date = d.occurrence_date
    returning 1
  )
  select count(*)::integer from gone;
$$;


ALTER FUNCTION "public"."event_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) IS 'Deletes at most _limit of one church''s event reminder passes with an occurrence_date before _before, oldest first, and returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';



CREATE OR REPLACE FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") RETURNS TABLE("going" integer, "maybe" integer)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select
    (count(r.id) filter (where r.status = 'yes'))::integer,
    (count(r.id) filter (where r.status = 'maybe'))::integer
  from public.events e
  left join public.rsvps r
    on r.event_id = e.id and r.org_id = e.org_id and r.occurrence_date = _date
  where e.id = _event_id
    and e.org_id = public.app_request_org_id()
    and public.is_group_member(e.group_id)
  group by e.id;
$$;


ALTER FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") IS 'How many people answered Going and Maybe to one date of an event, for a non-pending member of its group; no row for anyone else. _event_id is the one-time event or the series. Never says how many answered Can''t go. Org resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."events_identity_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if current_user <> 'authenticated' then
    return new;
  end if;

  if (new.created_by is distinct from old.created_by
      or new.group_id is distinct from old.group_id
      or new.org_id is distinct from old.org_id
      or new.series_id is distinct from old.series_id
      or new.series_occurrence_date is distinct from old.series_occurrence_date)
    and not (public.has_group_permission(old.group_id, 'calendar')
      and public.has_group_permission(new.group_id, 'calendar')) then
    raise exception 'only someone with the calendar permission can change whose event this is'
      using errcode = '42501';
  end if;

  if (new.recurrence_frequency is distinct from old.recurrence_frequency
      or new.recurrence_interval is distinct from old.recurrence_interval
      or new.recurrence_end_mode is distinct from old.recurrence_end_mode
      or new.recurrence_count is distinct from old.recurrence_count
      or new.recurrence_until is distinct from old.recurrence_until)
    and not public.can_delete_event(old.id) then
    raise exception 'a co-host cannot change how an event repeats' using errcode = '42501';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."events_identity_guard"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."events_identity_guard"() IS 'Trigger on events: keeps a host without the calendar permission from changing who made the event, its group or its series, and a co-host from changing how it repeats, which would delete dates. Runs as the caller.';



CREATE OR REPLACE FUNCTION "public"."family_directory_people"("_family_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', fm.id,
    -- The card shows a preferred name, so a child's other first name would be a
    -- stored detail beyond what's shown.
    -- A tie to a member without an account leaves a child one without an account.
    'first_name', case
      when public.is_child_without_account(fm.relationship, (
        select c.id from public.profiles c
         where c.id = fm.claimed_profile_id and c.org_id = fm.org_id and c.has_login))
        then coalesce(nullif(btrim(fm.preferred_name), ''), fm.first_name)
      else fm.first_name
    end,
    'last_name', fm.last_name,
    'preferred_name', fm.preferred_name,
    'avatar_url', fm.avatar_url,
    'relationship', fm.relationship,
    'is_class_member', fm.is_class_member,
    'birth_month', fm.birth_month,
    'birth_day', fm.birth_day,
    'claimed_profile_id', fm.claimed_profile_id,
    'graduation_year', fm.graduation_year
  ) order by fm.relationship)
  -- A gate in WHERE that names no column of fm runs before the scan, so a
  -- household listing nobody would pay for it. Here it runs at the first row.
  -- families_directory_full calls this once per household, so the hidden test
  -- reads this household's profiles, not the church-wide unlisted_household_ids().
  filter (where (select public.household_visible(
    _family_id,
    (select public.is_admin()),
    (select public.is_member()),
    (select public.current_family_id()),
    (select public.org_directory_visible()),
    coalesce((select array[_family_id]
                from public.profiles p
               where p.family_id = _family_id
                 and p.org_id = (select public.app_current_org_id())
                 and p.role = any (array['member'::text, 'admin'::text])
              having coalesce(bool_and(p.is_unlisted) filter (where p.has_login), bool_and(p.is_unlisted))), '{}'::uuid[])))), '[]'::jsonb)
  from public.family_members fm
  where fm.family_id = _family_id
    and fm.org_id = (select public.app_current_org_id());
$$;


ALTER FUNCTION "public"."family_directory_people"("_family_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_directory_people"("_family_id" "uuid") IS 'The people in a household as the directory shows them, for anyone who can see that household. No birth year, for anyone.';



CREATE OR REPLACE FUNCTION "public"."family_invites_refuse_child"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _family_id uuid;
  _relationship text;
  _claimed_profile_id uuid;
begin
  -- FOR SHARE: of an invite and a relabel the later one waits, so one always sees the other.
  -- Unfiltered, because a filter on relationship would leave an adult unlocked.
  select fm.family_id, fm.relationship, fm.claimed_profile_id
    into _family_id, _relationship, _claimed_profile_id
    from public.family_members fm
   where fm.id = new.family_member_id
     and fm.org_id = new.org_id
     for share of fm;

  -- The policies and FK check only the invite's family_id, and a claim links its accepter to this person.
  -- Checked first, so the refusal says nothing about someone in another household.
  if _family_id <> new.family_id then
    raise exception 'family_invites: the person named is not in this household'
      using errcode = 'HP003';
  end if;

  if public.is_child_without_account(_relationship, _claimed_profile_id) then
    raise exception 'family_invites: a child without an account cannot be invited'
      using errcode = 'HP002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."family_invites_refuse_child"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_invites_refuse_child"() IS 'Refuses an invite on a child without an account, or naming someone outside the invite''s household, on direct table writes and service-role writes as well as the route.';



CREATE OR REPLACE FUNCTION "public"."family_members_clear_child_year"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if public.is_child_without_account(new.relationship, new.claimed_profile_id) then
    new.birth_year := null;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."family_members_clear_child_year"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_members_clear_child_year"() IS 'The one rule that keeps a birth year off a child without an account, whichever app version, route or script writes the row.';



CREATE OR REPLACE FUNCTION "public"."family_members_photo_own_folder"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."family_members_photo_own_folder"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_members_photo_own_folder"() IS 'Refuses a new family_members.avatar_url outside <org_id>/family-members/<id>/. Unchanged values are not checked.';



CREATE OR REPLACE FUNCTION "public"."family_members_retire_child_details"() RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _counts jsonb := '{}';
  _n bigint;
begin
  update public.family_members
     set birth_year = null
   where public.is_child_without_account(relationship, claimed_profile_id)
     and birth_year is not null;
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_birth_year', _n);

  delete from public.access_requests ar
   using public.family_invites fi, public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and public.is_child_without_account(fm.relationship, fm.claimed_profile_id)
     and fi.accepted_at is null
     and ar.invite_token = fi.token
     and ar.org_id = fi.org_id
     and ar.status = any (array['pending', 'approved']);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_invite_requests', _n);

  -- An accepted invite goes too: the email is the stored detail.
  delete from public.family_invites fi
   using public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and public.is_child_without_account(fm.relationship, fm.claimed_profile_id);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('child_invites', _n);

  delete from public.access_requests ar
   using public.family_invites fi, public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and fm.family_id <> fi.family_id
     and fi.accepted_at is null
     and ar.invite_token = fi.token
     and ar.org_id = fi.org_id
     and ar.status = any (array['pending', 'approved']);
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('cross_household_invite_requests', _n);

  delete from public.family_invites fi
   using public.family_members fm
   where fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
     and fm.family_id <> fi.family_id
     and fi.accepted_at is null;
  get diagnostics _n = row_count;
  _counts := _counts || jsonb_build_object('cross_household_invites', _n);

  -- Counted and left in place: undoing a claim isn't safe to do blind.
  select count(*) into _n
    from public.family_invites fi
    join public.family_members fm
      on fm.id = fi.family_member_id
     and fm.org_id = fi.org_id
   where fm.family_id <> fi.family_id
     and fi.accepted_at is not null;
  _counts := _counts || jsonb_build_object('cross_household_invites_accepted', _n);

  return _counts;
end;
$$;


ALTER FUNCTION "public"."family_members_retire_child_details"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_members_retire_child_details"() IS 'Clears a child''s stored birth year, removes invites on a child without an account and open invites naming someone in another household, and counts the accepted ones it leaves. Idempotent.';



CREATE OR REPLACE FUNCTION "public"."family_members_retire_child_invites"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if public.is_child_without_account(new.relationship, new.claimed_profile_id)
     and not public.is_child_without_account(old.relationship, old.claimed_profile_id) then
    delete from public.access_requests ar
     using public.family_invites fi
     where fi.family_member_id = new.id
       and fi.org_id = new.org_id
       and fi.accepted_at is null
       and ar.invite_token = fi.token
       and ar.org_id = fi.org_id
       and ar.status = any (array['pending', 'approved']);

    delete from public.family_invites fi
     where fi.family_member_id = new.id
       and fi.org_id = new.org_id;
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."family_members_retire_child_invites"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_members_retire_child_invites"() IS 'Ends the invites and unused access requests of a person who becomes a child without an account.';



CREATE OR REPLACE FUNCTION "public"."family_units_phone_owner_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if new.phone_profile_id is null then
    return new;
  end if;

  -- A stale shared number can't resurface when the choice is cleared.
  new.phone_home := null;

  if tg_op = 'INSERT' or new.phone_profile_id is distinct from old.phone_profile_id then
    if new.phone_profile_id is distinct from auth.uid()
       or not exists (
         select 1 from public.profiles p
          where p.id = new.phone_profile_id
            and p.org_id = new.org_id
            and p.family_id = new.id
            and p.relationship = any (array['primary', 'spouse'])
       ) then
      raise exception 'family_units: only that spouse can choose their own number'
        using errcode = 'HP001';
    end if;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."family_units_phone_owner_guard"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_units_phone_owner_guard"() IS 'Only a spouse in the household can point the household phone at their own number; clearing it stays open to anyone the update policy allows.';



CREATE OR REPLACE FUNCTION "public"."family_units_photo_own_folder"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."family_units_photo_own_folder"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_units_photo_own_folder"() IS 'Refuses a new family_units.photo_url outside <org_id>/families/<id>/. Unchanged values are not checked.';



CREATE OR REPLACE FUNCTION "public"."family_units_sync_anniversary"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if (tg_op = 'INSERT' and new.anniversary is not null)
     or (tg_op = 'UPDATE'
         and new.anniversary is distinct from old.anniversary
         and (new.anniversary_month, new.anniversary_day, new.anniversary_year)
             is not distinct from (old.anniversary_month, old.anniversary_day, old.anniversary_year)) then
    new.anniversary_month := extract(month from new.anniversary)::smallint;
    new.anniversary_day := extract(day from new.anniversary)::smallint;
    new.anniversary_year := case
      when extract(year from new.anniversary) between 1900 and extract(year from current_date)
        then extract(year from new.anniversary)::smallint
    end;
  elsif tg_op = 'INSERT'
     or (new.anniversary_month, new.anniversary_day, new.anniversary_year)
        is distinct from (old.anniversary_month, old.anniversary_day, old.anniversary_year) then
    new.anniversary := case
      when new.anniversary_year is not null
        then make_date(new.anniversary_year, new.anniversary_month, new.anniversary_day)
    end;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."family_units_sync_anniversary"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."family_units_sync_anniversary"() IS 'Keeps family_units.anniversary and its parts in step while both exist: the seed writes the date and the app writes the parts. A yearless value has no date, so the old column reads null. Remove when family_units.anniversary is dropped.';



CREATE OR REPLACE FUNCTION "public"."get_own_email"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select email from public.profiles
  where id = auth.uid()
    and org_id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."get_own_email"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_own_role"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select role from public.profiles
  where id = auth.uid()
    and org_id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."get_own_role"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_profile_role"("profile_id" "uuid") RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select role
  from public.profiles
  where id = profile_id
    and family_id = public.current_family_id()
    and org_id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."get_profile_role"("profile_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.giving_funds f
    where f.id = _fund_id
      and f.org_id = public.app_current_org_id()
      and (
        public.has_group_permission(f.group_id, 'giving')
        or (public.giving_stewards_can_manage()
            and f.steward_id = auth.uid()
            and public.is_group_member(f.group_id))
      )
  );
$$;


ALTER FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."giving_fund_recipients_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  -- OLD reads as all nulls on INSERT, so a new fund checks both people.
  _moved boolean := new.group_id is distinct from old.group_id or new.org_id is distinct from old.org_id;
begin
  if tg_op = 'UPDATE' then
    if old.steward_id is not null and new.steward_id is null then
      new.needs_review := true;
      new.steward_role := null;
      if new.co_steward_id is distinct from old.steward_id and exists (
        select 1 from public.group_members gm
        join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
        where gm.group_id = new.group_id
          and gm.org_id = new.org_id
          and gm.profile_id = new.co_steward_id
          and p.role <> 'pending'
        for key share of gm
      ) then
        new.steward_id := new.co_steward_id;
      end if;
      new.co_steward_id := null;
    end if;

    -- The group the fund was flagged in, or managing giving in any other group and moving
    -- the fund there in the same write would clear it.
    if old.needs_review and not new.needs_review
       and not public.has_group_permission(old.group_id, 'giving') then
      raise exception 'giving_funds: only a giving manager of the group can confirm fund %', old.id
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- Only a person this write names: someone moved back out of the group between
  -- writes is the triggers' to handle, not a reason to refuse an unrelated edit.
  if exists (
    select 1
    from unnest(array[
      case when _moved or new.steward_id is distinct from old.steward_id then new.steward_id end,
      case when _moved or new.co_steward_id is distinct from old.co_steward_id then new.co_steward_id end
    ]) as named (person)
    where named.person is not null
      and not exists (
        select 1 from public.group_members gm
        join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
        where gm.group_id = new.group_id
          and gm.org_id = new.org_id
          and gm.profile_id = named.person
          and p.role <> 'pending'
        for key share of gm)
  ) then
    raise exception 'giving_funds: a fund''s people must be members of its group'
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."giving_fund_recipients_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."giving_funds_apply_recipient_rules"(OUT "promoted" bigint, OUT "no_recipient" bigint, OUT "second_person_removed" bigint) RETURNS "record"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  with lost as (
    update public.giving_funds f
       set steward_id = null
     where f.steward_id is not null
       and not exists (
         select 1 from public.group_members gm
         where gm.group_id = f.group_id and gm.org_id = f.org_id and gm.profile_id = f.steward_id)
    returning f.steward_id
  )
  select count(*) filter (where steward_id is not null), count(*) filter (where steward_id is null)
    into promoted, no_recipient
  from lost;

  update public.giving_funds f
     set co_steward_id = null
   where f.co_steward_id is not null
     and not exists (
       select 1 from public.group_members gm
       where gm.group_id = f.group_id and gm.org_id = f.org_id and gm.profile_id = f.co_steward_id);
  get diagnostics second_person_removed = row_count;
end;
$$;


ALTER FUNCTION "public"."giving_funds_apply_recipient_rules"(OUT "promoted" bigint, OUT "no_recipient" bigint, OUT "second_person_removed" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."giving_stewards_can_manage"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(
    (select value from public.site_settings
      where key = 'giving_manage_mode'
        and org_id = public.app_current_org_id()),
    'stewards'
  ) = 'stewards';
$$;


ALTER FUNCTION "public"."giving_stewards_can_manage"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."group_create"("_name" "text", "_description" "text" DEFAULT NULL::"text", "_leader_id" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _admin boolean;
  _policy text;
  _leader uuid;
begin
  if _actor is null then
    raise exception 'group creation rejected: no authenticated principal' using errcode = 'GC002';
  end if;
  -- Org and role from the caller's own profile, never a parameter.
  select p.org_id, p.role = 'admin' into _org, _admin
  from public.profiles p where p.id = _actor and p.role <> 'pending';
  if _org is null then
    raise exception 'group creation rejected: actor % is not an approved member', _actor using errcode = 'GC002';
  end if;
  if _name is null or btrim(_name) = '' then
    raise exception 'group creation rejected: name is required' using errcode = 'GC006';
  end if;
  if char_length(btrim(_name)) > 120 or char_length(btrim(coalesce(_description, ''))) > 1000 then
    raise exception 'group creation rejected: name or description is too long' using errcode = 'GC007';
  end if;

  _leader := coalesce(_leader_id, _actor);
  if not _admin then
    if _leader <> _actor then
      raise exception 'group creation rejected: only an org admin may name another leader' using errcode = 'GC005';
    end if;
    select o.group_creation_policy into _policy from public.organizations o where o.id = _org;
    if _policy is distinct from 'open' then
      raise exception 'group creation rejected: org policy is %', coalesce(_policy, 'unknown') using errcode = 'GC001';
    end if;
  end if;

  return public.group_create_for(_org, _name, _description, _leader, _actor);
end;
$$;


ALTER FUNCTION "public"."group_create"("_name" "text", "_description" "text", "_leader_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_create"("_name" "text", "_description" "text", "_leader_id" "uuid") IS 'Creates a group with its leader and calendar. Tenant anchor: the caller''s own profiles row (org and role), never a parameter. A non-admin may only lead the group themselves (GC005) and only under the open policy (GC001); an admin may name any approved member of their org (GC003 otherwise). GC002: not an approved member. GC006: blank name. GC007: name over 120 or description over 1000 characters.';



CREATE OR REPLACE FUNCTION "public"."group_create_for"("_org" "uuid", "_name" "text", "_description" "text", "_leader" "uuid", "_created_by" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _group uuid;
begin
  -- The leader must be an approved member of this org; a pending or
  -- foreign profile is refused before any row is written.
  if not exists (
    select 1 from public.profiles p
    where p.id = _leader and p.org_id = _org and p.role <> 'pending'
  ) then
    raise exception 'group creation rejected: leader % is not an approved member of org %', _leader, _org
      using errcode = 'GC003';
  end if;

  insert into public.groups (org_id, name, description, created_by)
  values (_org, btrim(_name), nullif(btrim(coalesce(_description, '')), ''), _created_by)
  returning id into _group;

  insert into public.group_members (org_id, group_id, profile_id, role, added_by)
  values (_org, _group, _leader, 'leader', _created_by);

  -- The group is the calendar: one row, named after the group, Clay.
  insert into public.event_calendars (org_id, group_id, name, color)
  values (_org, _group, btrim(_name), '#B85C38');

  return _group;
end;
$$;


ALTER FUNCTION "public"."group_create_for"("_org" "uuid", "_name" "text", "_description" "text", "_leader" "uuid", "_created_by" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_create_for"("_org" "uuid", "_name" "text", "_description" "text", "_leader" "uuid", "_created_by" "uuid") IS 'Writes a group, its leader row and its calendar in one transaction. No client grant: called only by group_create() and group_request_approve(), which resolve _org from the caller''s own profile. Raises GC003 when the leader is not an approved member of _org.';



CREATE OR REPLACE FUNCTION "public"."group_invite_join"("_token" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _uid uuid := auth.uid();
  _org uuid;
  _email text;
  _inv public.group_invites%rowtype;
  _private boolean;
  _counted boolean;
  _result text;
begin
  if _uid is null then
    raise exception 'invite join rejected: no authenticated principal' using errcode = 'GI006';
  end if;
  -- Org from the caller's own profile; the invite must carry the same one.
  select p.org_id, p.email into _org, _email
  from public.profiles p where p.id = _uid and p.role <> 'pending';
  if _org is null then
    raise exception 'invite join rejected: caller % is not an approved member', _uid using errcode = 'GI006';
  end if;

  select gi.* into _inv from public.group_invites gi where gi.token = _token for update;
  if not found
     or _inv.org_id <> _org
     or _inv.revoked_at is not null
     or (_inv.expires_at is not null and _inv.expires_at <= now()) then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  if exists (
    select 1 from public.group_members m
    where m.group_id = _inv.group_id and m.profile_id = _uid and m.org_id = _org) then
    return 'already_member';
  end if;

  -- The same person following the link again is one use, not two.
  _counted := exists (
    select 1 from public.group_invite_uses u
    where u.invite_id = _inv.id and u.org_id = _org and u.profile_id = _uid);
  if not _counted and _inv.max_uses is not null and (
       select count(*) from public.group_invite_uses u
       where u.invite_id = _inv.id and u.org_id = _org) >= _inv.max_uses then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  select g.is_private into _private
  from public.groups g where g.id = _inv.group_id and g.org_id = _org;
  if _private is null then
    raise exception 'invite join rejected: link is not valid' using errcode = 'GI001';
  end if;

  if _inv.requires_approval then
    -- The link asks first, whatever the group's own rules: a leader decides
    -- through review_group_join_request().
    insert into public.group_join_requests (org_id, group_id, profile_id, group_invite_id)
    values (_org, _inv.group_id, _uid, _inv.id)
    on conflict (group_id, profile_id) where status = 'pending'
    -- A request still naming a live link keeps it; one naming none, or a
    -- revoked one that would hide it from Requests, takes this link.
    do update set group_invite_id = case
      when exists (
        select 1 from public.group_invites gi
        where gi.id = public.group_join_requests.group_invite_id
          and gi.org_id = public.group_join_requests.org_id
          and gi.revoked_at is null)
      then public.group_join_requests.group_invite_id
      else excluded.group_invite_id
    end;
    _result := 'requested';
  elsif _private then
    -- A private group has no discoverable join path, so the link is the
    -- approval: the creator vouches, as added_by records.
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _inv.group_id, _uid, 'member', _inv.created_by)
    on conflict (group_id, profile_id) do nothing;
    update public.group_join_requests
      set status = 'approved', reviewed_at = now()
      where group_id = _inv.group_id and profile_id = _uid
        and org_id = _org and status = 'pending';
    _result := 'joined';
  else
    _result := public.join_group_apply(_inv.group_id, _uid);
  end if;

  if not _counted then
    insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, profile_id)
    values (_org, _inv.id, _inv.group_id, lower(_email), _result, _uid);
  end if;

  return _result;
end;
$$;


ALTER FUNCTION "public"."group_invite_join"("_token" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_invite_join"("_token" "uuid") IS 'A signed-in member follows a group invite. Tenant anchor: the caller''s own profiles row (GI006 when none or pending); the invite row, locked for update, must carry that org (GI001 for foreign, missing, revoked, expired or used up). Returns already_member with no use row; requested through a link with requires_approval, filing a pending group_join_requests row that names the link, private group or not; joined at once for a private group (added_by = the invite''s creator); otherwise join_group_apply() decides joined or requested. One use row per person per link.';



CREATE OR REPLACE FUNCTION "public"."group_invite_redeem"("_token" "uuid", "_name" "text", "_email" "text", "_signup_token" "text", "_token_expires_at" timestamp with time zone) RETURNS TABLE("org_id" "uuid", "group_id" "uuid", "group_name" "text", "access_request_id" "uuid", "outcome" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _inv public.group_invites%rowtype;
  _org uuid;
  _group uuid;
  _gname text;
  _policy text;
  _name_norm text := btrim(coalesce(_name, ''));
  _email_norm text := lower(btrim(coalesce(_email, '')));
  _request uuid;
  _status text;
  _request_invite uuid;
  _leader_approved boolean;
  _counted boolean;
  _outcome text;
  _use_outcome text;
begin
  if auth.uid() is not null then
    raise exception 'invite redeem rejected: a signed-in caller takes the member path'
      using errcode = 'GI006';
  end if;
  if _name_norm = ''
     or _email_norm = '' or length(_email_norm) > 254 or position('@' in _email_norm) = 0
     or _signup_token is null or btrim(_signup_token) = ''
     or _token_expires_at is null then
    raise exception 'invite redeem rejected: name, email and a signup token are required'
      using errcode = 'GI002';
  end if;

  -- The token is the only thing that names the org: this lookup is
  -- unscoped and the row it returns anchors every read and write below.
  -- Locked so two first-time submissions on a one-use link serialise.
  select gi.* into _inv from public.group_invites gi where gi.token = _token for update;
  if not found
     or _inv.revoked_at is not null
     or (_inv.expires_at is not null and _inv.expires_at <= now()) then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;
  _org := _inv.org_id;
  _group := _inv.group_id;
  select g.name into _gname from public.groups g where g.id = _group and g.org_id = _org;
  if _gname is null then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;

  -- An address that already has an account anywhere cannot sign up again
  -- (auth emails are unique), and one approved or invited into another org
  -- would be ambiguous at signup (TN002): refuse now rather than mail a
  -- link that cannot work. Existence checks only; nothing is returned.
  if exists (select 1 from public.profiles p where lower(p.email) = _email_norm)
     or exists (
       select 1 from public.access_requests ar
       where lower(ar.email) = _email_norm and ar.status = 'approved' and ar.org_id <> _org)
     or exists (
       select 1 from public.family_invites fi
       where lower(fi.invite_email) = _email_norm and fi.accepted_at is null and fi.org_id <> _org) then
    raise exception 'invite redeem rejected: address cannot sign up through this link'
      using errcode = 'GI003';
  end if;

  if exists (
    select 1 from public.access_requests ar
    where ar.org_id = _org and lower(ar.email) = _email_norm and ar.status = 'denied') then
    raise exception 'invite redeem rejected: address was denied by an admin' using errcode = 'GI004';
  end if;

  -- A repeat submission by the same address counts as the same use, so a
  -- lost email never burns a one-use link.
  _counted := exists (
    select 1 from public.group_invite_uses u
    where u.invite_id = _inv.id and u.org_id = _org and u.email = _email_norm);
  if not _counted and _inv.max_uses is not null and (
       select count(*) from public.group_invite_uses u
       where u.invite_id = _inv.id and u.org_id = _org) >= _inv.max_uses then
    raise exception 'invite redeem rejected: link is not valid' using errcode = 'GI001';
  end if;

  select o.invite_link_policy into _policy from public.organizations o where o.id = _org;

  -- Two first submissions of one address through different links lock
  -- different invite rows and find no request to lock, so both would insert.
  -- Keyed on the church and the address, the second waits and finds the first.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.access_requests:redeem:' || _org::text || ':' || _email_norm, 0));

  select ar.id, ar.status, ar.group_invite_id, ar.group_approved_at is not null
    into _request, _status, _request_invite, _leader_approved
  from public.access_requests ar
  where ar.org_id = _org and lower(ar.email) = _email_norm
  order by ar.created_at desc
  limit 1
  for update;

  -- A denial can land between the check above and this lock.
  if _status = 'denied' then
    raise exception 'invite redeem rejected: address was denied by an admin' using errcode = 'GI004';
  end if;

  if _inv.requires_approval then
    if _status = 'approved' and not exists (
      select 1 from public.group_invites gi
      where gi.id = _request_invite and gi.org_id = _org and gi.revoked_at is not null) then
      -- Already approved: the setup link is sent again for the group it was
      -- approved into, so this link moves nobody past its leaders.
      update public.access_requests ar
        set signup_token = _signup_token,
            token_expires_at = _token_expires_at
        where ar.id = _request and ar.org_id = _org;
      select ar.group_id, g.name into _group, _gname
      from public.access_requests ar
      left join public.groups g on g.id = ar.group_id and g.org_id = ar.org_id
      where ar.id = _request and ar.org_id = _org;
      _outcome := 'signup_sent';
      _use_outcome := 'signup_sent';
    elsif _status = 'pending' and _leader_approved and _request_invite = _inv.id then
      -- This link's leaders already approved; a church admin is next.
      update public.access_requests ar set name = _name_norm
        where ar.id = _request and ar.org_id = _org;
      _outcome := 'requested';
      _use_outcome := 'requested';
    else
      if _request is not null then
        update public.access_requests ar
          set status = 'awaiting_leader',
              name = _name_norm,
              reviewed_by = null,
              reviewed_at = null,
              signup_token = null,
              token_expires_at = null,
              group_approved_by = null,
              group_approved_at = null,
              group_id = _group,
              group_invite_id = _inv.id
          where ar.id = _request and ar.org_id = _org;
      else
        insert into public.access_requests (org_id, name, email, status, group_id, group_invite_id)
        values (_org, _name_norm, _email_norm, 'awaiting_leader', _group, _inv.id)
        returning id into _request;
      end if;
      _request_invite := _inv.id;
      _outcome := 'awaiting_leader';
      _use_outcome := 'requested';
    end if;
  elsif _status = 'awaiting_leader' and _request_invite = _inv.id then
    -- The same person on the same link, which has since stopped asking first:
    -- the request they already made still waits for its leaders. Someone new
    -- through the now-open link is let in by the branches below.
    update public.access_requests ar set name = _name_norm
      where ar.id = _request and ar.org_id = _org;
    _outcome := 'awaiting_leader';
    _use_outcome := 'requested';
  elsif _policy = 'ask_admin' then
    if _request is null then
      insert into public.access_requests (org_id, name, email, status, group_id, group_invite_id)
      values (_org, _name_norm, _email_norm, 'pending', _group, _inv.id)
      returning id into _request;
      _request_invite := _inv.id;
      _outcome := 'requested';
    elsif _status in ('pending', 'awaiting_leader', 'leader_declined') or exists (
      select 1 from public.group_invites gi
      where gi.id = _request_invite and gi.org_id = _org and gi.revoked_at is not null) then
      -- The latest link wins, as it does when links admit at once. An approval
      -- made through a link since revoked admits nobody at signup, so it is
      -- no approval: the request waits again, on this link.
      update public.access_requests ar
        set status = 'pending',
            name = _name_norm,
            reviewed_by = null,
            reviewed_at = null,
            signup_token = null,
            token_expires_at = null,
            group_approved_by = null,
            group_approved_at = null,
            group_id = _group,
            group_invite_id = _inv.id
        where ar.id = _request and ar.org_id = _org;
      _request_invite := _inv.id;
      _outcome := 'requested';
    else
      -- Already approved, by a church admin or by a link before the setting
      -- changed. The setup link is sent again; the group is left as it was
      -- approved, so a link never moves someone into a group nobody approved.
      update public.access_requests ar
        set signup_token = _signup_token,
            token_expires_at = _token_expires_at
        where ar.id = _request and ar.org_id = _org;
      -- The caller's email and page name the group the approval is for,
      -- which may be another group or none.
      select ar.group_id, g.name into _group, _gname
      from public.access_requests ar
      left join public.groups g on g.id = ar.group_id and g.org_id = ar.org_id
      where ar.id = _request and ar.org_id = _org;
      _outcome := 'signup_sent';
    end if;
    _use_outcome := _outcome;
  else
    if _request is not null then
      -- The latest link wins, including over a request that named another group.
      update public.access_requests ar
        set status = 'approved',
            name = _name_norm,
            reviewed_by = _inv.created_by,
            reviewed_at = now(),
            signup_token = _signup_token,
            token_expires_at = _token_expires_at,
            group_approved_by = null,
            group_approved_at = null,
            group_id = _group,
            group_invite_id = _inv.id
        where ar.id = _request and ar.org_id = _org;
    else
      insert into public.access_requests
        (org_id, name, email, status, reviewed_by, reviewed_at, signup_token, token_expires_at,
         group_id, group_invite_id)
      values
        (_org, _name_norm, _email_norm, 'approved', _inv.created_by, now(), _signup_token, _token_expires_at,
         _group, _inv.id)
      returning id into _request;
    end if;
    _request_invite := _inv.id;
    _outcome := 'signup_sent';
    _use_outcome := _outcome;
  end if;

  -- A link spends a use only on a request that names it.
  if not _counted and _request_invite = _inv.id then
    insert into public.group_invite_uses (org_id, invite_id, group_id, email, outcome, access_request_id)
    values (_org, _inv.id, _inv.group_id, _email_norm, _use_outcome, _request);
  end if;

  return query select _org, _group, _gname, _request, _outcome;
end;
$$;


ALTER FUNCTION "public"."group_invite_redeem"("_token" "uuid", "_name" "text", "_email" "text", "_signup_token" "text", "_token_expires_at" timestamp with time zone) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_invite_redeem"("_token" "uuid", "_name" "text", "_email" "text", "_signup_token" "text", "_token_expires_at" timestamp with time zone) IS 'New-person redemption of a group invite. Tenant anchor: the group_invites row the token selects (locked for update), never a parameter; the access_requests row and the use row carry its org_id, and the church''s invite_link_policy is read by that org_id. Through a link with requires_approval the request waits as awaiting_leader with no token and outcome is awaiting_leader: the caller mails nothing (an address already approved keeps its group and gets signup_sent; one this link''s leaders approved and a church admin has yet to is requested). Otherwise under ''join'' the request is approved and outcome is signup_sent: the caller mails _signup_token. Under ''ask_admin'' the request is pending, holds no token and outcome is requested: the caller mails nothing; an address already approved keeps its group and gets signup_sent with that group''s id and name (both null when the approval names no group), unless the link it was approved through is revoked, when it waits again as requested. A repeat submission by the same address spends no second use. service_role only. GI001 dead link, GI002 bad input, GI003 address cannot sign up, GI004 denied by an admin, GI006 signed-in caller.';



CREATE OR REPLACE FUNCTION "public"."group_invites_revoke_is_final"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if old.revoked_at is not null
     and (new.revoked_at is null or new.requires_approval is distinct from old.requires_approval) then
    raise exception 'a revoked invite link stays revoked' using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."group_invites_revoke_is_final"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."group_member_removed_leaves_funds"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if exists (
    select 1 from public.group_members gm
    where gm.group_id = old.group_id
      and gm.org_id = old.org_id
      and gm.profile_id = old.profile_id
  ) then
    return null;
  end if;

  update public.giving_funds f
     set steward_id = null
   where f.group_id = old.group_id
     and f.org_id = old.org_id
     and f.steward_id = old.profile_id;

  update public.giving_funds f
     set co_steward_id = null
   where f.group_id = old.group_id
     and f.org_id = old.org_id
     and f.co_steward_id = old.profile_id;

  return null;
end;
$$;


ALTER FUNCTION "public"."group_member_removed_leaves_funds"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."group_member_removed_leaves_teams"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  delete from public.team_members tm
  using public.teams t
  where t.id = tm.team_id
    and t.org_id = tm.org_id
    and t.group_id = old.group_id
    and tm.org_id = old.org_id
    and tm.profile_id = old.profile_id;
  return old;
end;
$$;


ALTER FUNCTION "public"."group_member_removed_leaves_teams"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid;
  _first text := nullif(btrim(_first_name), '');
  _last text := nullif(btrim(_last_name), '');
  _mail text := nullif(btrim(_email), '');
  _tel text := nullif(btrim(_phone), '');
begin
  if auth.uid() is null then
    raise exception 'member edit rejected: no authenticated principal' using errcode = 'NA001';
  end if;

  select g.org_id into _org
  from public.groups g
  where g.id = _group_id;

  -- One answer for an unknown group, another org's group and a caller without
  -- the permission, so the function does not say which groups exist.
  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin() or public.has_group_permission(_group_id, 'members')) then
    raise exception 'member edit rejected: caller may not manage members of group %', _group_id
      using errcode = 'NA001';
  end if;

  if not exists (
    select 1
    from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where gm.group_id = _group_id
      and gm.org_id = _org
      and gm.profile_id = _profile_id
      and p.has_login = false
  ) then
    raise exception 'member edit rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'NA002';
  end if;

  if _first is null or _last is null
     or char_length(_first) > 100 or char_length(_last) > 100
     or char_length(_mail) > 254 or char_length(_tel) > 40
     or (_mail is not null and _mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'member edit rejected: a first and last name are required, and an email must be an address'
      using errcode = 'NA004';
  end if;

  -- The address is checked by profiles_member_without_account_email.
  update public.profiles p
     set first_name = _first,
         last_name = _last,
         email = _mail,
         phone_mobile = _tel
   where p.id = _profile_id
     and p.org_id = _org
     and p.has_login = false;
end;
$_$;


ALTER FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") IS 'Sets the name, email and mobile phone of a member without an account. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin or hold Manage members in the group and the target must be a has_login = false member of it. Raises NA001 (not allowed), NA002 (not such a member), NA003 (email in use) or NA004 (invalid values).';



CREATE OR REPLACE FUNCTION "public"."group_members_keep_a_leader"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if old.role <> 'leader' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role = 'leader' and new.group_id = old.group_id then
    return new;
  end if;
  if tg_op = 'DELETE' and (
    not exists (select 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id)
    or not exists (select 1 from public.profiles p where p.id = old.profile_id and p.org_id = old.org_id)
    or not exists (select 1 from public.organizations o where o.id = old.org_id)
  ) then
    return old;
  end if;

  -- Serialises two leaders demoting each other. NO KEY UPDATE leaves the
  -- KEY SHARE locks that member inserts take alone.
  perform 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id for no key update;

  if not exists (
    select 1 from public.group_members gm
    where gm.group_id = old.group_id
      and gm.org_id = old.org_id
      and gm.id <> old.id
      and gm.role = 'leader'
  ) then
    raise exception 'a group needs at least one leader' using errcode = 'GL001';
  end if;
  return coalesce(new, old);
end;
$$;


ALTER FUNCTION "public"."group_members_keep_a_leader"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_members_keep_a_leader"() IS 'Trigger on group_members: refuses removing or demoting a group''s last leader (GL001), for everyone. Tenant anchor: the row''s own org_id. A cascade from deleting the group, the person or the church passes.';



CREATE OR REPLACE FUNCTION "public"."group_model_backfill"() RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _org record;
  _group uuid;
  _name text;
  _approved bigint;
  _enrolled bigint;
  _admins bigint;
  _leaders bigint;
  _unassigned bigint;
begin
  -- Approval decisions cannot land between the enrolment and its count.
  lock table public.profiles in share mode;

  for _org in
    select o.id, o.name, o.branding
    from public.organizations o
    order by o.created_at, o.id
  loop
    if not exists (select 1 from public.groups g where g.org_id = _org.id) then
      _name := coalesce(nullif(btrim(_org.branding ->> 'display_name'), ''), _org.name);

      insert into public.groups (org_id, name)
      values (_org.id, _name)
      returning id into _group;

      -- Every approved member, with every org admin as a leader: group
      -- settings move here next and someone has to be able to edit them.
      insert into public.group_members (org_id, group_id, profile_id, role)
      select p.org_id, _group, p.id,
             case when p.role = 'admin' then 'leader' else 'member' end
      from public.profiles p
      where p.org_id = _org.id
        and p.role <> 'pending';

      select count(*) into _approved
      from public.profiles p
      where p.org_id = _org.id and p.role <> 'pending';
      select count(*) into _enrolled
      from public.group_members gm
      where gm.group_id = _group and gm.org_id = _org.id;
      if _enrolled <> _approved then
        raise exception 'group backfill for org %: enrolled % of % approved members',
          _org.id, _enrolled, _approved;
      end if;

      select count(*) into _admins
      from public.profiles p
      where p.org_id = _org.id and p.role = 'admin';
      select count(*) into _leaders
      from public.group_members gm
      where gm.group_id = _group and gm.org_id = _org.id and gm.role = 'leader';
      if _leaders <> _admins then
        raise exception 'group backfill for org %: % leaders for % admins',
          _org.id, _leaders, _admins;
      end if;
    end if;

    -- Teams without a group attach to the org's group when there is exactly
    -- one; with several there is no right answer and the assertion below
    -- refuses rather than guesses.
    if (select count(*) from public.groups g where g.org_id = _org.id) = 1 then
      update public.teams t
      set group_id = (select g.id from public.groups g where g.org_id = _org.id)
      where t.org_id = _org.id
        and t.group_id is null;
    end if;
  end loop;

  select count(*) into _unassigned from public.teams t where t.group_id is null;
  if _unassigned > 0 then
    raise exception 'group backfill: % team(s) still have no group', _unassigned;
  end if;
end;
$$;


ALTER FUNCTION "public"."group_model_backfill"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_model_backfill"() IS 'Gives every org without a group exactly one, named from branding.display_name (fallback: the org name), enrols every approved member, makes every org admin a leader, and attaches unassigned teams. Idempotent. Callable only by the migration runner and the pgTAP harness.';



CREATE OR REPLACE FUNCTION "public"."group_request_approve"("_request_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _req public.group_requests%rowtype;
  _group uuid;
begin
  if _actor is null then
    raise exception 'group approval rejected: no authenticated principal' using errcode = 'GC002';
  end if;
  select p.org_id into _org from public.profiles p where p.id = _actor and p.role = 'admin';
  if _org is null then
    raise exception 'group approval rejected: actor % is not an org admin', _actor using errcode = 'GC005';
  end if;

  -- The request must be in the admin's own org; a foreign or missing id is
  -- the same error so the response confirms nothing.
  select r.* into _req from public.group_requests r
  where r.id = _request_id and r.org_id = _org and r.status = 'pending'
  for update;
  if not found then
    raise exception 'group approval rejected: no pending request %', _request_id using errcode = 'GC004';
  end if;

  _group := public.group_create_for(_org, _req.name, _req.description, _req.requested_by, _req.requested_by);

  update public.group_requests
  set status = 'approved', group_id = _group, reviewed_by = _actor, reviewed_at = now()
  where id = _req.id and org_id = _org;

  return _group;
end;
$$;


ALTER FUNCTION "public"."group_request_approve"("_request_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_request_approve"("_request_id" "uuid") IS 'Turns a pending group request into a group led by its requester. Tenant anchor: the caller''s own profiles row, which must be an org admin (GC005); the request is looked up by id AND that org (GC004 for missing or foreign). GC003 when the requester is no longer an approved member.';



CREATE OR REPLACE FUNCTION "public"."group_text_length_check"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if (tg_op = 'INSERT' or new.name is distinct from old.name)
     and char_length(new.name) > 120 then
    raise exception '%.name: longer than 120 characters', tg_table_name
      using errcode = 'check_violation';
  end if;
  if (tg_op = 'INSERT' or new.description is distinct from old.description)
     and char_length(new.description) > 1000 then
    raise exception '%.description: longer than 1000 characters', tg_table_name
      using errcode = 'check_violation';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."group_text_length_check"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."group_text_length_check"() IS 'Trigger function on groups and group_requests: refuses a name over 120 or a description over 1000 characters when the value is inserted or changed. Unchanged values are not re-checked, so a row stored before the limit still takes unrelated updates. SECURITY INVOKER; raises check_violation.';



CREATE OR REPLACE FUNCTION "public"."handle_auth_user_email_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;


ALTER FUNCTION "public"."handle_auth_user_email_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _full_name text := new.raw_user_meta_data->>'full_name';
  _first text;
  _last text;
  _org_ids uuid[];
  _org_id uuid;
  _hint_org_id uuid;
  _role text;
  _request_id uuid;
  _invite_group_id uuid;
  _invite_id uuid;
  _voucher uuid;
begin
  -- Deleting is the claim: a withdrawal that commits first leaves nothing to
  -- use, and one that comes later waits on this row and finds it gone.
  delete from public.member_without_account_adds a
  where a.id = new.id
  returning a.org_id, a.group_id, a.first_name, a.last_name, a.created_by
    into _org_id, _invite_group_id, _first, _last, _voucher;

  if found then
    if new.email is null or new.email !~ '^no-login-[0-9a-f-]{36}@no-login\.invalid$' then
      raise exception 'signup rejected: a member without an account takes only its placeholder address'
        using errcode = 'TN001';
    end if;

    -- The profile starts with no address: the one on the auth user is the
    -- placeholder. Event and Supper club email start off, because only the
    -- person can turn those switches and this person cannot sign in.
    insert into public.profiles (
      id, first_name, last_name, email, role, relationship, org_id,
      has_login, email_event_reminders, email_supper_club
    )
    values (new.id, _first, _last, null, 'member', 'primary', _org_id, false, false, false);

    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org_id, _invite_group_id, new.id, 'member', _voucher);

    return new;
  end if;

  -- An approval issued from an invite link that has been revoked admits
  -- nobody. Every link the reads below can use is share-locked until this
  -- signup commits, so a concurrent revoke waits for it or is seen by it:
  -- never both. Links, then requests, then links again: the same order as
  -- group_invite_redeem(), which locks its link before the request. The
  -- request lock stops a redemption swapping in another link mid-signup, and
  -- the second link lock covers a swap that committed between the first two.
  perform 1
  from public.group_invites gi
  join public.access_requests ar
    on ar.group_invite_id = gi.id and ar.org_id = gi.org_id
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share of gi;
  perform 1
  from public.access_requests ar
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share;
  perform 1
  from public.group_invites gi
  join public.access_requests ar
    on ar.group_invite_id = gi.id and ar.org_id = gi.org_id
  where lower(ar.email) = lower(new.email) and ar.status = 'approved'
  for share of gi;

  -- Email matches are case-insensitive: GoTrue lowercases auth emails while
  -- access_requests / family_invites store them as typed, so an exact
  -- comparison would raise TN001 for anyone whose request was entered with
  -- capitals — locking them out of signup entirely.
  select coalesce(array_agg(distinct org_id), '{}') into _org_ids
  from (
    select ar.org_id from public.access_requests ar
    where lower(ar.email) = lower(new.email) and ar.status = 'approved'
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
    union
    select org_id from public.family_invites
    where lower(invite_email) = lower(new.email) and accepted_at is null
  ) matches;

  -- Server-set: the org the caller is creating the account for. It narrows
  -- within the resolved set and never widens it; an org outside the set means
  -- the approval the caller relied on is gone (a link revoked mid-request), so
  -- the signup is refused rather than landing in another org. (jsonb ->> on a
  -- missing key is NULL; a malformed value should fail the signup loudly
  -- rather than be ignored, so no exception handling around the cast.)
  _hint_org_id := nullif(new.raw_app_meta_data ->> 'org_id', '')::uuid;
  if _hint_org_id is not null then
    if not (_hint_org_id = any (_org_ids)) then
      raise exception 'signup rejected: no approved access request or invite for % in the org it was created for', new.email
        using errcode = 'TN001';
    end if;
    _org_ids := array[_hint_org_id];
  end if;

  if coalesce(array_length(_org_ids, 1), 0) = 0 then
    raise exception 'signup rejected: no approved access request or invite for %', new.email
      using errcode = 'TN001';
  elsif array_length(_org_ids, 1) > 1 then
    raise exception 'signup ambiguous: % matches approved invitations in multiple organizations', new.email
      using errcode = 'TN002';
  end if;

  _org_id := _org_ids[1];

  -- Approval logic: an approved access request grants its
  -- approved_role, with NULL preserving the previous behavior ('member').
  -- The order by makes a non-NULL approved_role win deterministically if an
  -- org somehow holds two approved requests for the same email. _role stays
  -- NULL — hence 'pending' — when the match came only from family_invites
  -- (the family claim flow promotes it), preserving today's semantics.
  select coalesce(ar.approved_role, 'member') into _role
  from public.access_requests ar
  where lower(ar.email) = lower(new.email)
    and ar.status = 'approved'
    and ar.org_id = _org_id
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
  order by ar.approved_role is null, ar.created_at desc
  limit 1;
  _role := coalesce(_role, 'pending');

  if _full_name is not null and btrim(_full_name) <> '' then
    if position(' ' in btrim(_full_name)) = 0 then
      _first := btrim(_full_name);
      _last := null;
    else
      _first := btrim(substring(btrim(_full_name) from 1 for (length(btrim(_full_name)) - position(' ' in reverse(btrim(_full_name))))));
      _last := btrim(substring(btrim(_full_name) from (length(btrim(_full_name)) - position(' ' in reverse(btrim(_full_name))) + 2)));
    end if;
  end if;

  insert into public.profiles (id, first_name, last_name, email, role, relationship, org_id)
  values (new.id, _first, _last, new.email, _role, 'primary', _org_id);

  -- The approved request that admits this person may name a group — an
  -- invite link. Its composite FK pins that group to _org_id.
  select ar.id, ar.group_id, ar.group_invite_id
    into _request_id, _invite_group_id, _invite_id
  from public.access_requests ar
  where lower(ar.email) = lower(new.email)
    and ar.status = 'approved'
    and ar.org_id = _org_id
    and not exists (
      select 1 from public.group_invites gi
      where gi.id = ar.group_invite_id and gi.org_id = ar.org_id and gi.revoked_at is not null
    )
  order by ar.group_id is null, ar.created_at desc
  limit 1;

  if _role <> 'pending' and _invite_group_id is not null then
    select gi.created_by into _voucher
    from public.group_invites gi
    where gi.id = _invite_id and gi.org_id = _org_id;
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org_id, _invite_group_id, new.id, 'member', _voucher)
    on conflict (group_id, profile_id) do nothing;
    update public.group_invite_uses
      set profile_id = new.id
      where access_request_id = _request_id and org_id = _org_id;
  -- One-group orgs: enrol on signup, mirroring group_model_backfill(). With
  -- zero or several groups there is no right answer, so nobody is enrolled.
  -- A family-invite signup lands as 'pending' and is promoted later by the
  -- claim route, which does not enrol.
  elsif _role <> 'pending'
     and (select count(*) from public.groups g where g.org_id = _org_id) = 1 then
    insert into public.group_members (org_id, group_id, profile_id, role)
    select _org_id, g.id, new.id, 'member'
    from public.groups g
    where g.org_id = _org_id
      -- Never into the group of a link this person's approval was revoked from.
      and not exists (
        select 1
        from public.access_requests ar
        join public.group_invites gi
          on gi.id = ar.group_invite_id and gi.org_id = ar.org_id
        where lower(ar.email) = lower(new.email)
          and ar.status = 'approved'
          and ar.org_id = _org_id
          and gi.group_id = g.id
          and gi.revoked_at is not null
      )
    on conflict (group_id, profile_id) do nothing;
  end if;

  return new;
end;
$_$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select public.is_group_leader(_group_id)
    or exists (
      select 1 from public.group_member_permissions a
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where a.profile_id = auth.uid()
        and a.group_id = _group_id
        and a.permission = _permission
        and a.org_id = public.app_current_org_id()
        and p.role <> 'pending'
    )
    or exists (
      select 1 from public.team_permissions tp
      join public.team_members tm on tm.team_id = tp.team_id and tm.org_id = tp.org_id
      join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
      where tm.profile_id = auth.uid()
        and tp.group_id = _group_id
        and tp.permission = _permission
        and tp.org_id = public.app_current_org_id()
        and p.role <> 'pending'
    );
$$;


ALTER FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") IS 'True when the caller (auth.uid()) is a non-pending leader of the group, holds the permission in it, or is on a team of the group that carries it. Caller and org resolved from auth.uid() only. The only reader of group_member_permissions and team_permissions that decides access: every policy, definer function and app check asks this.';


SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."content_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "kind" "text" NOT NULL,
    "target_id" "uuid" NOT NULL,
    "prayer_request_id" "uuid",
    "prayer_comment_id" "uuid",
    "announcement_comment_id" "uuid",
    "reported_profile_id" "uuid",
    "reporter_id" "uuid",
    "author_profile_id" "uuid",
    "group_id" "uuid",
    "parent_id" "uuid",
    "parent_title" "text",
    "copy_body" "text",
    "copy_ciphertext" "text",
    "copy_avatar_url" "text",
    "copy_avatar_version" "text",
    "copy_is_anonymous" boolean DEFAULT false NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "resolution" "text",
    CONSTRAINT "content_reports_kind_check" CHECK (("kind" = ANY (ARRAY['prayer_request'::"text", 'prayer_comment'::"text", 'announcement_comment'::"text", 'profile'::"text"]))),
    CONSTRAINT "content_reports_note_check" CHECK (("char_length"("note") <= 1000)),
    CONSTRAINT "content_reports_resolution_check" CHECK (("resolution" = ANY (ARRAY['dismissed'::"text", 'deleted'::"text"]))),
    CONSTRAINT "content_reports_resolved_shape" CHECK ((("resolved_at" IS NULL) = ("resolution" IS NULL)))
);


ALTER TABLE "public"."content_reports" OWNER TO "postgres";


COMMENT ON TABLE "public"."content_reports" IS 'A report on a prayer request, a prayer comment, an announcement comment or a profile. The copy columns hold what was reported when the report was made, read from the row by the database, so they outlive an edit or a delete; for prayer kinds the copy is the sealed text, opened by server code. Written only by content_report(), prayer_content_report(), content_report_dismiss() and content_report_delete(). Read by the reporter and by every church admin, including one who is the person reported; never by a reported member who is not a church admin.';



CREATE OR REPLACE FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select _r.kind = 'profile' and exists (
    select 1 from public.profiles p
    where p.id = _r.target_id and p.org_id = _r.org_id and p.avatar_url = _r.copy_avatar_url
      and public.profile_photo_version(public.profile_photo_key(p.org_id, p.id, p.avatar_url))
        is not distinct from _r.copy_avatar_version
  );
$$;


ALTER FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") IS 'True when a profile report''s photo is still the profile''s photo: the same URL and, for the profile''s own object, the same storage version. Security invoker.';



CREATE OR REPLACE FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) RETURNS boolean
    LANGUAGE "sql" STABLE
    AS $$
  select _is_admin
      or (_is_member and (
            _family_id = _own_family_id
            or (_family_id <> all (_hidden_family_ids)
                and (_directory_open
                     or public.shares_group_with_household(_family_id)))));
$$;


ALTER FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) IS 'Who can see a household: a church admin, or a member in it, or a member in a group with someone in it or in a church whose directory is open, unless every person with an account in it has left the directory. Read by the family_units policy and family_directory_people().';



CREATE OR REPLACE FUNCTION "public"."is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
      and org_id = public.app_current_org_id()
  );
$$;


ALTER FUNCTION "public"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    AS $$
  select _relationship is not distinct from 'child' and _claimed_profile_id is null;
$$;


ALTER FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") IS 'A person listed as a child with no account of their own. A child with an account is an adult child.';



CREATE OR REPLACE FUNCTION "public"."is_group_leader"("_group_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where gm.profile_id = auth.uid()
      and gm.group_id = _group_id
      and gm.role = 'leader'
      and gm.org_id = public.app_current_org_id()
      and p.role <> 'pending'
  );
$$;


ALTER FUNCTION "public"."is_group_leader"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_group_leader"("_group_id" "uuid") IS 'True when the caller (auth.uid()) is a non-pending leader of the given group in their own org. Caller resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."is_group_member"("_group_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where gm.profile_id = auth.uid()
      and gm.group_id = _group_id
      and gm.org_id = public.app_current_org_id()
      and p.role <> 'pending'
  );
$$;


ALTER FUNCTION "public"."is_group_member"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_group_member"("_group_id" "uuid") IS 'True when the caller (auth.uid()) is a non-pending member of the given group in their own org. Caller resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."is_household_manager"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and relationship in ('primary', 'spouse')
      and role in ('member', 'admin')
      and org_id = public.app_current_org_id()
  );
$$;


ALTER FUNCTION "public"."is_household_manager"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_member"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('member', 'admin')
      and org_id = public.app_current_org_id()
  );
$$;


ALTER FUNCTION "public"."is_member"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_platform_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (select 1 from public.platform_admins where profile_id = (select auth.uid()));
$$;


ALTER FUNCTION "public"."is_platform_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_prayer_team"("_team_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.group_settings gs
    where gs.prayer_team_id = _team_id
      and gs.org_id = public.app_current_org_id()
  );
$$;


ALTER FUNCTION "public"."is_prayer_team"("_team_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_prayer_team"("_team_id" "uuid") IS 'True when the team, in the caller''s own org, is its group''s prayer team. Org resolved from auth.uid().';



CREATE OR REPLACE FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.group_settings gs
    join public.team_members tm on tm.team_id = gs.prayer_team_id and tm.org_id = gs.org_id
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where gs.group_id = _group_id
      and gs.prayer_team_id = _team_id
      and gs.org_id = public.app_current_org_id()
      and tm.profile_id = auth.uid()
      and p.role <> 'pending'
  );
$$;


ALTER FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") IS 'True when _team_id is the group''s prayer team and the caller (auth.uid(), non-pending) is on it. Leaders and church admins get no arm. Org resolved from auth.uid().';



CREATE OR REPLACE FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.serving_signup_attendees a
    join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
    where a.signup_id = _signup_id
      and a.profile_id = auth.uid()
      and a.org_id = public.app_current_org_id()
      and p.role <> 'pending'
  );
$$;


ALTER FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") IS 'True when the caller (auth.uid()) is a non-pending person listed on the given serving signup in their own org. Caller resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."is_team_lead"("_team_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where tm.profile_id = auth.uid()
      and tm.team_id = _team_id
      and tm.is_leader = true
      and tm.org_id = public.app_current_org_id()
      and p.role <> 'pending'
  );
$$;


ALTER FUNCTION "public"."is_team_lead"("_team_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."is_team_lead"("_team_id" "uuid") IS 'True when the caller (auth.uid()) is a non-pending lead of the given team in their own org.';



CREATE OR REPLACE FUNCTION "public"."join_group"("_group_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _private boolean;
  _discovery boolean;
begin
  if _actor is null then
    raise exception 'join rejected: no authenticated principal' using errcode = 'GJ002';
  end if;
  select p.org_id into _org from public.profiles p where p.id = _actor and p.role <> 'pending';
  if _org is null then
    raise exception 'join rejected: actor % is not an approved member', _actor using errcode = 'GJ002';
  end if;

  select g.is_private into _private from public.groups g where g.id = _group_id and g.org_id = _org;
  if _private is null then
    raise exception 'join rejected: group % is not open to join', _group_id using errcode = 'GJ001';
  end if;
  select o.group_discovery into _discovery from public.organizations o where o.id = _org;
  if not coalesce(_discovery, false) or _private then
    raise exception 'join rejected: group % is not open to join', _group_id using errcode = 'GJ001';
  end if;

  return public.join_group_apply(_group_id, _actor);
end;
$$;


ALTER FUNCTION "public"."join_group"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."join_group"("_group_id" "uuid") IS 'Joins or requests to join a group a member found. Tenant anchor: the caller''s own profiles row (GJ002 when none or pending); the group is looked up by id AND that org, the org switch must be on and the group not private (GJ001 for all four, so a hidden group reads like a missing id). Then join_group_apply().';



CREATE OR REPLACE FUNCTION "public"."join_group_apply"("_group_id" "uuid", "_actor_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _org uuid;
  _policy text;
begin
  select g.org_id, g.join_policy into _org, _policy
  from public.groups g where g.id = _group_id;
  if _org is null then
    raise exception 'join rejected: group % is not open to join', _group_id using errcode = 'GJ001';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = _actor_id and p.org_id = _org and p.role <> 'pending'
  ) then
    raise exception 'join rejected: actor % is not an approved member of org %', _actor_id, _org
      using errcode = 'GJ002';
  end if;

  if exists (
    select 1 from public.group_members m
    where m.group_id = _group_id and m.profile_id = _actor_id and m.org_id = _org
  ) then
    raise exception 'join rejected: actor % is already a member of group %', _actor_id, _group_id
      using errcode = 'GJ003';
  end if;

  if _policy = 'open' then
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _group_id, _actor_id, 'member', _actor_id)
    on conflict (group_id, profile_id) do nothing;
    -- A request filed under an earlier approval policy is moot once its
    -- author has joined; reviewed_by stays null to say nobody reviewed it.
    update public.group_join_requests
      set status = 'approved', reviewed_at = now()
      where group_id = _group_id and profile_id = _actor_id
        and org_id = _org and status = 'pending';
    return 'joined';
  end if;

  insert into public.group_join_requests (org_id, group_id, profile_id)
  values (_org, _group_id, _actor_id)
  on conflict (group_id, profile_id) where status = 'pending'
  -- A request naming a link since revoked is hidden from Requests and cannot
  -- be decided; asking again here makes it a plain request once more.
  do update set group_invite_id = null
    where public.group_join_requests.group_invite_id is not null
      and not exists (
        select 1 from public.group_invites gi
        where gi.id = public.group_join_requests.group_invite_id
          and gi.org_id = public.group_join_requests.org_id
          and gi.revoked_at is null);
  return 'requested';
end;
$$;


ALTER FUNCTION "public"."join_group_apply"("_group_id" "uuid", "_actor_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."join_group_apply"("_group_id" "uuid", "_actor_id" "uuid") IS 'The join_policy branch: open enrols _actor_id and returns joined; approval files a pending group_join_requests row and returns requested. No discovery or privacy gate and no client grant: reached only through join_group() today, and through an invite-link wrapper later. Org from the groups row; _actor_id must be an approved member of it (GJ002). GJ001 unknown group, GJ003 already a member.';



CREATE OR REPLACE FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("device_id" "uuid", "key_package" "bytea")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _cutoff timestamptz;
  _device record;
  _package uuid;
  _left integer;
begin
  -- One answer for every refusal: an outsider learns nothing about the
  -- conversation, the person or their devices.
  if _conversation_id is null or _profile_id is null
     or not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id)
     or not public.conversation_reader(_conversation_id, _profile_id) then
    raise exception 'you can''t add that person to this conversation' using errcode = 'MS003';
  end if;

  -- One person's claims wait on each other, so the counts below are exact.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.key_packages:claimer:' || _me::text, 0));

  -- Asked again under the lock: either person may have left while this waited.
  if not public.can_post_conversation(_conversation_id)
     or not public.conversation_reader(_conversation_id, _profile_id) then
    raise exception 'you can''t add that person to this conversation' using errcode = 'MS003';
  end if;

  _cutoff := pg_catalog.clock_timestamp() - interval '1 hour';
  select 1000 - count(*) into _left
  from public.key_packages k
  where k.org_id = _org and k.claimed_by = _me and k.claimed_at >= _cutoff;
  if _left <= 0 then
    raise exception 'too many key packages claimed in an hour' using errcode = 'MS002';
  end if;

  _cutoff := pg_catalog.clock_timestamp() - interval '24 hours';
  for _device in
    select d.id
    from public.devices d
    where d.org_id = _org
      and d.profile_id = _profile_id
      and (_device_id is null or d.id = _device_id)
      -- Two a day for one device in one conversation: one to use and one to
      -- retry with. Twenty a day for one device across all conversations, so
      -- a member who shares many with someone takes at most a fifth of the
      -- device's 100.
      and (select count(*) from public.key_packages k
            where k.org_id = _org and k.device_id = d.id and k.claimed_by = _me
              and k.claimed_for_conversation = _conversation_id and k.claimed_at >= _cutoff) < 2
      and (select count(*) from public.key_packages k
            where k.org_id = _org and k.device_id = d.id and k.claimed_by = _me
              and k.claimed_at >= _cutoff) < 20
    order by d.id
  loop
    select k.id into _package
    from public.key_packages k
    where k.org_id = _org and k.device_id = _device.id and k.claimed_at is null
    order by k.created_at, k.id
    limit 1
    for update skip locked;

    if found then
      update public.key_packages k
         set claimed_at = pg_catalog.clock_timestamp(),
             claimed_by = _me,
             claimed_for_conversation = _conversation_id
       where k.id = _package and k.org_id = _org
      returning k.device_id, k.key_package into device_id, key_package;
      return next;
      _left := _left - 1;
      exit when _left = 0;
    end if;
  end loop;
end;
$$;


ALTER FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid") IS 'Hands the caller one unclaimed key package for each device of a person (or for the one named device), so the caller''s phone can add them to the conversation. Each package is handed out once, ever; a device with none left is left out. Allowed only when the caller can post in the conversation and the person can read it, so server membership is written before anyone can claim (MS003, the same answer for every refusal). Tenant anchor: auth.uid()''s own profile; the conversation, the person and every device and package must be in that org. MS002 past 1000 claims in an hour, and a call that reaches 1000 stops there; a third claim in a day for the same device and conversation, or a twenty-first for the same device across all conversations, returns nothing for it.';



CREATE OR REPLACE FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select count(*)::integer
  from public.key_packages k
  join public.devices d on d.id = k.device_id and d.org_id = k.org_id
  where k.device_id = _device_id
    and k.claimed_at is null
    and d.profile_id = auth.uid();
$$;


ALTER FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") IS 'How many unclaimed key packages one of the caller''s own devices has, so the phone knows when to upload more. 0 for anyone else''s device. Tenant anchor: the device row, which must belong to auth.uid(); key_packages.org_id is joined to that device''s org_id.';



CREATE OR REPLACE FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _have integer;
begin
  -- Locks the device, so two uploads can't both fit under the cap.
  perform 1 from public.devices d
  where d.id = _device_id and d.org_id = _org and d.profile_id = _me
  for update;
  if not found then
    raise exception 'no such device' using errcode = 'MS006';
  end if;

  if cardinality(coalesce(_key_packages, '{}')) < 1
     or exists (
       select 1 from unnest(_key_packages) as k (bytes)
       where k.bytes is null or octet_length(k.bytes) not between 1 and 4096) then
    raise exception 'send at least one key package, each at most 4096 bytes' using errcode = 'MS005';
  end if;

  -- A package this device already uploaded is skipped, claimed or not, so
  -- sending a batch again after a lost answer adds nothing.
  insert into public.key_packages (org_id, device_id, key_package)
  select _org, _device_id, k.bytes from unnest(_key_packages) as k (bytes)
  on conflict do nothing;

  select count(*) into _have
  from public.key_packages k
  where k.device_id = _device_id and k.org_id = _org and k.claimed_at is null;
  if _have > 100 then
    raise exception 'a device holds at most 100 unclaimed key packages' using errcode = 'MS005';
  end if;

  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _have;
end;
$$;


ALTER FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) IS 'Adds one-time key packages to one of the caller''s own devices and returns how many it now has unclaimed. A package the device uploaded before, claimed or not, is not stored again, so an upload can be sent twice. Tenant anchor: auth.uid()''s own profile; the device must be theirs in that org (MS006). MS005 for an empty batch, a package over 4096 bytes, or more than 100 unclaimed.';



CREATE OR REPLACE FUNCTION "public"."member_account_invite_arm"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $_$
begin
  if _token_hash is null or _token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'member invite arming rejected: invalid token hash' using errcode = 'MC002';
  end if;

  update public.member_account_requests r
     set token_hash = _token_hash,
         expires_at = pg_catalog.now() + interval '14 days',
         armed_at = pg_catalog.clock_timestamp(),
         claim_id = null,
         claimed_at = null
   where r.id = _request_id
     and r.org_id = _org_id
     and r.kind = 'invite'
     and r.used_at is null
     and (r.claimed_at is null or r.claimed_at <= pg_catalog.clock_timestamp() - interval '5 minutes');
  if not found then
    raise exception 'member invite arming rejected: no such open request' using errcode = 'MC002';
  end if;
end;
$_$;


ALTER FUNCTION "public"."member_account_invite_arm"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_invite_arm"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") IS 'Gives an open invite the hash of the token that was emailed, and 14 days from now. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row, which must carry the org id the caller resolved for the request that opened it. Raises MC002 for an invalid hash, when no open invite matches, or while a setup holds it.';



CREATE OR REPLACE FUNCTION "public"."member_account_invite_claim"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") RETURNS TABLE("claim" "uuid", "invite_email" "text", "invite_group_id" "uuid")
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
  _claim uuid := pg_catalog.gen_random_uuid();
begin
  -- The member is locked before the request, the order
  -- member_without_account_invite() takes them in.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite')
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = _org_id
    and r.kind = 'invite'
    and r.token_hash = _token_hash
  for update;
  if not found or _row.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'member invite claim rejected: no such live invite' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    raise exception 'member invite claim rejected: the invite is used' using errcode = 'MC004';
  end if;
  if _row.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes' then
    raise exception 'member invite claim rejected: a setup holds the invite' using errcode = 'MC003';
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.id = _row.member_id
      and p.org_id = _row.org_id
      and p.has_login = false
      and lower(p.email) = lower(_row.email)) then
    raise exception 'member invite claim rejected: the member is gone or has another address' using errcode = 'MC001';
  end if;

  update public.member_account_requests r
     set claim_id = _claim,
         claimed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;

  return query select _claim, _row.email, _row.group_id;
end;
$$;


ALTER FUNCTION "public"."member_account_invite_claim"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_invite_claim"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") IS 'Holds an open invite for one setup request, bound to the token hash that request validated, and returns the claim, the address to give the auth user and the group. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row, which must carry the org id the caller read from that same row. Raises MC001 (unknown, replaced, expired, or the member is gone or has another address), MC003 (another setup holds it) or MC004 (already used).';



CREATE OR REPLACE FUNCTION "public"."member_account_invite_complete"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
begin
  -- The member is locked before the request, the order
  -- member_without_account_invite() takes them in, so the two cannot wait on
  -- each other.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite')
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite'
  for update;
  if not found or _row.claim_id is distinct from _claim then
    raise exception 'member invite completion rejected: no such held request' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    return;
  end if;
  if _row.expires_at <= pg_catalog.clock_timestamp() then
    raise exception 'member invite completion rejected: the request has expired' using errcode = 'MC001';
  end if;

  -- Event and Supper club email were off only because the person could not
  -- sign in to turn them on.
  update public.profiles p
     set has_login = true,
         email_event_reminders = true,
         email_supper_club = true
   where p.id = _row.member_id
     and p.org_id = _row.org_id
     and p.has_login = false
     and lower(p.email) = lower(_row.email);
  if not found then
    raise exception 'member invite completion rejected: the member is gone or has another address'
      using errcode = 'MC001';
  end if;

  update public.member_account_requests r
     set used_at = pg_catalog.now()
   where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;


ALTER FUNCTION "public"."member_account_invite_complete"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_invite_complete"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") IS 'Marks a member without an account as an account once the setup route has given its auth user a sign-in, and uses up the invite, only under the claim member_account_invite_claim() gave that route. service_role only. Tenant anchor: the member_account_requests row, which must carry the org id the caller read from that same row; the profile is updated only in that org and only while its address is still the invited one. Raises MC001 otherwise. Repeating it under the same claim on a used request does nothing.';



CREATE OR REPLACE FUNCTION "public"."member_account_invite_fence"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
  _fence uuid := pg_catalog.gen_random_uuid();
begin
  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id and r.org_id = _org_id and r.kind = 'invite'
  for update;
  if not found or _row.claim_id is distinct from _claim then
    raise exception 'member invite fence rejected: no such held request' using errcode = 'MC001';
  end if;
  if _row.used_at is not null then
    return null;
  end if;

  update public.member_account_requests r
     set claim_id = _fence,
         claimed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;
  return _fence;
end;
$$;


ALTER FUNCTION "public"."member_account_invite_fence"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_invite_fence"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") IS 'For a setup about to take back the sign-in it gave: returns NULL when the invite was used under that claim, which means the setup finished, and otherwise swaps the claim for a new one it returns, so no completion under the old claim can land afterwards. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row and the caller''s org id for it. Raises MC001 when the claim no longer holds the request.';



CREATE OR REPLACE FUNCTION "public"."member_account_invite_release"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  update public.member_account_requests r
     set claim_id = null,
         claimed_at = null
   where r.id = _request_id
     and r.org_id = _org_id
     and r.kind = 'invite'
     and r.claim_id = _claim
     and r.used_at is null;
$$;


ALTER FUNCTION "public"."member_account_invite_release"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_invite_release"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") IS 'Ends a setup''s hold on an unused invite, so its link can be used again. service_role only, SECURITY INVOKER. Tenant anchor: the member_account_requests row and the caller''s org id for it. A request held under another claim, used, or in another org is left alone.';



CREATE OR REPLACE FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
begin
  -- The member is locked before the request, the order
  -- member_without_account_link_confirm() takes them in.
  perform 1
  from public.profiles p
  where (p.id, p.org_id) = (
    select r.member_id, r.org_id from public.member_account_requests r
    where r.id = _request_id and r.org_id = public.app_request_org_id())
  for update;

  select r.* into _row
  from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and r.kind = 'link'
    and r.created_by = auth.uid()
    and r.used_at is null
    and r.armed_at is null
  for update;
  if not found
     or not (public.is_admin()
             or (public.is_group_leader(_row.group_id)
                 and public.member_without_account_caller_holds_all_groups(_row.org_id, _row.member_id))) then
    raise exception 'member link arming rejected: no such unsent request' using errcode = 'ML006';
  end if;

  delete from public.member_account_requests r
  where r.org_id = _row.org_id
    and r.member_id = _row.member_id
    and r.kind = 'link'
    and r.used_at is null
    and r.armed_at is not null;

  update public.member_account_requests r
     set armed_at = pg_catalog.clock_timestamp()
   where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;


ALTER FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") IS 'Makes a link request the caller opened answerable once its email has left, and ends the member''s earlier one. Actor from auth.uid(), who must have opened it and still be allowed to; tenant anchor: app_request_org_id(), fail-closed on NULL. Raises ML006 otherwise.';



CREATE TABLE IF NOT EXISTS "public"."member_account_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "kind" "text" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "account_id" "uuid",
    "email" "text",
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone,
    "armed_at" timestamp with time zone,
    "claim_id" "uuid",
    "claimed_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "member_account_requests_kind_check" CHECK (("kind" = ANY (ARRAY['invite'::"text", 'link'::"text"]))),
    CONSTRAINT "member_account_requests_target_check" CHECK (((("kind" = 'invite'::"text") AND ("email" IS NOT NULL) AND ("account_id" IS NULL)) OR (("kind" = 'link'::"text") AND ("account_id" IS NOT NULL) AND ("email" IS NULL) AND ("account_id" <> "member_id")))),
    CONSTRAINT "member_account_requests_token_hash_check" CHECK (("token_hash" ~ '^[0-9a-f]{64}$'::"text"))
);


ALTER TABLE "public"."member_account_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."member_account_requests" IS 'An invite to two42 sent to a member without an account, or a request that an existing account take that member over. Holds the sha-256 of the emailed token, never the token. Written and read only by the member_without_account_* and member_account_* functions and the org-filtered service client.';



CREATE OR REPLACE FUNCTION "public"."member_account_link_resolve"("_token_hash" "text") RETURNS "public"."member_account_requests"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
begin
  select r.* into _row
  from public.member_account_requests r
  where r.token_hash = _token_hash
  for update;

  if not found
     or auth.uid() is null
     or _row.kind <> 'link'
     or _row.armed_at is null
     or _row.used_at is not null
     -- The time after the lock was taken, not when the transaction began.
     or _row.expires_at <= pg_catalog.clock_timestamp()
     or _row.account_id is distinct from auth.uid()
     or _row.org_id is distinct from public.app_request_org_id() then
    raise exception 'member link rejected: link is not valid' using errcode = 'ML001';
  end if;
  return _row;
end;
$$;


ALTER FUNCTION "public"."member_account_link_resolve"("_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_link_resolve"("_token_hash" "text") IS 'Locks and returns the open link request a token hash names, for the confirm and decline functions only. Raises ML001 unless the row is an armed, live link whose account is auth.uid() in app_request_org_id().';



CREATE OR REPLACE FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  delete from public.member_account_requests r
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and r.created_by = auth.uid()
    and r.used_at is null
    and r.armed_at is null;
$$;


ALTER FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") IS 'Deletes an unarmed member_account_requests row the caller opened, so a request whose email never left does not stay open. Actor from auth.uid(); tenant anchor: app_request_org_id(), fail-closed on NULL. A row that is not the caller''s, is armed, is used, or is in another org is left alone.';



CREATE OR REPLACE FUNCTION "public"."member_without_account_caller_holds_all_groups"("_org_id" "uuid", "_profile_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select public.is_admin()
      or not exists (
        select 1 from public.group_members gm
        where gm.org_id = _org_id
          and gm.profile_id = _profile_id
          and not (public.is_group_leader(gm.group_id)
                   or public.has_group_permission(gm.group_id, 'members')));
$$;


ALTER FUNCTION "public"."member_without_account_caller_holds_all_groups"("_org_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_caller_holds_all_groups"("_org_id" "uuid", "_profile_id" "uuid") IS 'True when the caller is a church admin, or leads or holds Manage members in every group the member is in within _org_id. Internal to the member_without_account_* functions, which pin _org_id first; no client role may call it.';



CREATE OR REPLACE FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select gm.profile_id
  from public.groups g
  join public.group_members gm on gm.group_id = g.id and gm.org_id = g.org_id
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where g.id = _group_id
    and g.org_id = (select public.app_request_org_id())
    and p.has_login = false
    and (public.is_admin()
         or public.is_group_leader(_group_id)
         or public.has_group_permission(_group_id, 'members'))
    and public.member_without_account_caller_holds_all_groups(g.org_id, gm.profile_id);
$$;


ALTER FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") IS 'The ids of the has_login = false members of a group whom the caller may invite to two42 or link to an account: the caller manages the group and every other group the member is in, or is a church admin. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL (no rows).';



CREATE OR REPLACE FUNCTION "public"."member_without_account_email_lock"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(new.org_id::text));
  return new;
end;
$$;


ALTER FUNCTION "public"."member_without_account_email_lock"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") RETURNS TABLE("request_id" "uuid", "request_org_id" "uuid", "group_name" "text", "first_name" "text", "fresh" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid;
  _group_name text;
  _first text;
  _mail text := nullif(btrim(_email), '');
  _mail_norm text;
  _request uuid;
  _fresh boolean := false;
begin
  if auth.uid() is null then
    raise exception 'member invite rejected: no authenticated principal' using errcode = 'MA001';
  end if;

  select g.org_id, g.name into _org, _group_name
  from public.groups g
  where g.id = _group_id;

  -- One answer for an unknown group, another org's group and a caller without
  -- the permission, so the function does not say which groups exist.
  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin()
             or public.is_group_leader(_group_id)
             or public.has_group_permission(_group_id, 'members')) then
    raise exception 'member invite rejected: caller may not manage members of group %', _group_id
      using errcode = 'MA001';
  end if;

  if _mail is null or char_length(_mail) > 254
     or _mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'member invite rejected: an email address is required' using errcode = 'MA004';
  end if;
  _mail_norm := lower(_mail);

  -- The lock profiles_member_without_account_email takes, held from here so the
  -- address checks below and the write see every committed claim on it.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(_org::text));

  select p.first_name into _first
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id
    and gm.org_id = _org
    and gm.profile_id = _profile_id
    and p.has_login = false
  for update of p;
  if not found then
    raise exception 'member invite rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'MA002';
  end if;

  -- The same answer as a caller without the permission: it says nothing about
  -- the member's other groups.
  if not public.member_without_account_caller_holds_all_groups(_org, _profile_id) then
    raise exception 'member invite rejected: caller may not manage members of group %', _group_id
      using errcode = 'MA001';
  end if;

  -- The member's profile is locked above, the lock member_account_invite_claim()
  -- takes first, so a setup cannot start between this check and the write.
  if exists (
    select 1 from public.member_account_requests r
    where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null
      and r.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes') then
    raise exception 'member invite rejected: the member is setting up their account' using errcode = 'MA007';
  end if;

  -- An address with a sign-in in this church is that person's account: Link to
  -- account is the way to join the two.
  if exists (
    select 1 from public.profiles p
    where p.org_id = _org and lower(p.email) = _mail_norm and p.id <> _profile_id and p.has_login) then
    raise exception 'member invite rejected: that address already has an account' using errcode = 'MA003';
  end if;

  -- Elsewhere it cannot be invited or linked from here. One approved or
  -- invited in another church is refused for the reason group_invite_redeem()
  -- refuses it.
  if exists (select 1 from auth.users u where lower(u.email) = _mail_norm and u.id <> _profile_id)
     or exists (
       select 1 from public.profiles p
       where lower(p.email) = _mail_norm and p.id <> _profile_id and p.has_login)
     or exists (
       select 1 from public.access_requests ar
       where lower(ar.email) = _mail_norm and ar.status = 'approved' and ar.org_id <> _org)
     or exists (
       select 1 from public.family_invites fi
       where lower(fi.invite_email) = _mail_norm and fi.accepted_at is null and fi.org_id <> _org) then
    raise exception 'member invite rejected: that address cannot be invited from this church' using errcode = 'MA008';
  end if;

  if exists (
    select 1 from public.access_requests ar
    where ar.org_id = _org and lower(ar.email) = _mail_norm and ar.status = 'denied') then
    raise exception 'member invite rejected: address was denied by a church admin' using errcode = 'MA005';
  end if;

  -- The trigger on profiles.email checks these only when the address changes;
  -- a request or household invite written since the address was saved would
  -- otherwise be missed.
  if exists (
       select 1 from public.profiles p
       where p.org_id = _org and p.id <> _profile_id and lower(p.email) = _mail_norm)
     or exists (
       select 1 from public.access_requests ar
       where ar.org_id = _org and ar.status in ('pending', 'approved') and lower(ar.email) = _mail_norm)
     or exists (
       select 1 from public.family_invites fi
       where fi.org_id = _org and fi.accepted_at is null and lower(fi.invite_email) = _mail_norm) then
    raise exception 'member invite rejected: that email is already in use in this church' using errcode = 'MA006';
  end if;

  update public.profiles p
     set email = _mail
   where p.id = _profile_id
     and p.org_id = _org
     and p.has_login = false;

  -- A resend to the same address keeps the open request, so the link already
  -- sent works until the new email has left. A different address ends it.
  update public.member_account_requests r
     set group_id = _group_id
   where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null
     and lower(r.email) = _mail_norm
  returning r.id into _request;

  if _request is null then
    delete from public.member_account_requests r
    where r.org_id = _org and r.member_id = _profile_id and r.kind = 'invite' and r.used_at is null;

    insert into public.member_account_requests
      (org_id, kind, member_id, group_id, email, token_hash, expires_at, created_by)
    values
      (_org, 'invite', _profile_id, _group_id, _mail,
       pg_catalog.replace(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, '-', ''),
       pg_catalog.now() + interval '14 days', auth.uid())
    returning id into _request;
    _fresh := true;
  end if;

  return query select _request, _org, _group_name, _first, _fresh;
end;
$_$;


ALTER FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") IS 'Saves the email of a member without an account and opens the request its setup link is checked against. The caller passes no token: a new request holds a hash nothing hashes to until member_account_invite_arm() sets the emailed link''s. An open request at the same address is kept (fresh = false), so its link works until a resend is delivered; one at another address is replaced. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin, or lead or hold Manage members in this group and every other group the member is in, and the target a has_login = false member of it. Raises MA001 (not allowed), MA002 (not such a member), MA003 (the address has an account in this church), MA004 (invalid values), MA005 (denied by a church admin), MA006 (in use in this church), MA007 (the member is setting up their account right now) or MA008 (the address has an account, or is approved or invited, in another church).';



CREATE OR REPLACE FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("request_group_id" "uuid", "photo_keys" "text"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
  _org uuid;
  _member uuid;
  _account uuid;
  _keys text[];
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

  insert into public.group_members (org_id, group_id, profile_id, role, joined_at, added_by)
  select _org, gm.group_id, _account, gm.role, gm.joined_at, gm.added_by
  from public.group_members gm
  where gm.org_id = _org and gm.profile_id = _member
  on conflict on constraint group_members_group_profile_key do nothing;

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

  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select _org, r.event_id, _account, r.status, r.occurrence_date
  from public.rsvps r
  where r.org_id = _org and r.user_id = _member
  on conflict (event_id, user_id, occurrence_date) do nothing;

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


ALTER FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid") IS 'The account holder confirms a link request: the member''s groups, teams, serving dates, supper club rows, event replies and class teaching move to the account, keeping one row where both hold the same one, and the member without an account is deleted. The household and relationship move only to an account with no household, and only while _household_id, the household the account was shown, is still the member''s; otherwise the link completes without them. A household listing tied to the member becomes the account''s. Returns the group the request came from and the member''s photo keys for the caller to remove. Actor from auth.uid(); tenant anchor: the member_account_requests row the token hash selects, whose org must equal app_request_org_id() and whose account must be auth.uid(). Raises ML001 for a link that is unknown, used, expired, for another account, or whose member or account has changed.';



CREATE OR REPLACE FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
begin
  _row := public.member_account_link_resolve(_token_hash);
  delete from public.member_account_requests r
  where r.id = _row.id and r.org_id = _row.org_id;
end;
$$;


ALTER FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") IS 'The account holder refuses a link request: the request is deleted and nothing moves. Same anchor and the same ML001 answer as member_without_account_link_confirm().';



CREATE OR REPLACE FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") RETURNS TABLE("member_name" "text", "group_name" "text", "requester_name" "text", "household_id" "uuid", "household_name" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row public.member_account_requests;
begin
  _row := public.member_account_link_resolve(_token_hash);
  return query
    select
      (select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)
         from public.profiles p where p.id = _row.member_id and p.org_id = _row.org_id),
      (select g.name from public.groups g where g.id = _row.group_id and g.org_id = _row.org_id),
      (select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)
         from public.profiles p where p.id = _row.created_by and p.org_id = _row.org_id),
      f.id,
      f.family_name
    from (values (1)) as one_row
    left join public.family_units f
      on f.org_id = _row.org_id
     and f.id = (select m.family_id from public.profiles m where m.id = _row.member_id and m.org_id = _row.org_id)
     and exists (select 1 from public.profiles a
                  where a.id = _row.account_id and a.org_id = _row.org_id and a.family_id is null);
end;
$$;


ALTER FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") IS 'The member, the group and who asked, for the account holder deciding on a link request, and the member''s household when the account has none and would join it. Same anchor and the same ML001 answer as member_without_account_link_confirm(); returns nothing to anyone else.';



CREATE OR REPLACE FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") RETURNS TABLE("request_id" "uuid", "request_org_id" "uuid", "group_name" "text", "member_name" "text", "requester_name" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid;
  _group_name text;
  _member_name text;
  _requester_name text;
  _request uuid;
begin
  if auth.uid() is null then
    raise exception 'member link rejected: no authenticated principal' using errcode = 'ML002';
  end if;

  select g.org_id, g.name into _org, _group_name
  from public.groups g
  where g.id = _group_id;

  if _org is null
     or _org is distinct from public.app_request_org_id()
     or not (public.is_admin() or public.is_group_leader(_group_id)) then
    raise exception 'member link rejected: caller does not lead group %', _group_id
      using errcode = 'ML002';
  end if;

  if _token_hash is null or _token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'member link rejected: invalid values' using errcode = 'ML005';
  end if;

  select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name) into _member_name
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.group_id = _group_id
    and gm.org_id = _org
    and gm.profile_id = _profile_id
    and p.has_login = false
  for update of p;
  if not found then
    raise exception 'member link rejected: % is not a member without an account in group %', _profile_id, _group_id
      using errcode = 'ML003';
  end if;

  if not public.member_without_account_caller_holds_all_groups(_org, _profile_id) then
    raise exception 'member link rejected: caller does not lead group %', _group_id
      using errcode = 'ML002';
  end if;

  -- The org filter is the cross-church refusal: an account id from another
  -- church finds no row here.
  if not exists (
    select 1 from public.profiles a
    where a.id = _account_id
      and a.org_id = _org
      and a.has_login
      and a.role <> 'pending'
  ) then
    raise exception 'member link rejected: % is not an account in this church', _account_id
      using errcode = 'ML004';
  end if;

  select pg_catalog.concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name) into _requester_name
  from public.profiles p
  where p.id = auth.uid() and p.org_id = _org;

  insert into public.member_account_requests
    (org_id, kind, member_id, group_id, account_id, token_hash, expires_at, created_by)
  values
    (_org, 'link', _profile_id, _group_id, _account_id, _token_hash, pg_catalog.now() + interval '7 days', auth.uid())
  returning id into _request;

  return query select _request, _org, _group_name, _member_name, _requester_name;
end;
$_$;


ALTER FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") IS 'Opens the request an account holder confirms before a member without an account is joined to their account, unanswerable until member_account_link_arm() sets it live. Moves nothing. Actor from auth.uid(); tenant anchor: the groups row''s org pinned against app_request_org_id(), fail-closed on NULL. The caller must be a church admin, or a leader of the group who also leads or holds Manage members in every other group the member is in; the target a has_login = false member of it, and the account a non-pending has_login profile in the same org. The link lasts 7 days. Raises ML002 (not allowed), ML003 (not such a member), ML004 (not an account in this church) or ML005 (invalid values).';



CREATE OR REPLACE FUNCTION "public"."message_push_recipients"("_message_id" "uuid", "_org_id" "uuid") RETURNS TABLE("profile_id" "uuid")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select r.profile_id
  from public.mls_messages m
  left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
  cross join lateral public.conversation_readers(m.conversation_id) as r(profile_id)
  where m.id = _message_id
    and m.org_id = _org_id
    and m.content_type = 'application'
    and m.notify
    and r.profile_id is distinct from s.profile_id
    and not exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = m.conversation_id and cm.org_id = m.org_id
        and cm.profile_id = r.profile_id and cm.muted)
    and not exists (
      select 1 from public.blocked_people b
      where b.org_id = m.org_id and b.blocker_id = r.profile_id and b.blocked_id = s.profile_id);
$$;


ALTER FUNCTION "public"."message_push_recipients"("_message_id" "uuid", "_org_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."message_push_recipients"("_message_id" "uuid", "_org_id" "uuid") IS 'The people a marked application message is pushed to: everyone who reads its conversation now (conversation_readers()), but its sender, anyone who muted the conversation, and anyone who blocked the sender. Nothing for an unmarked row, another kind of row, or a row outside _org_id. Tenant anchor: the mls_messages row, which must carry _org_id; the readers are the conversation''s, in that same org. service_role only: send-message-pushes calls it with the org the row''s own trigger sent.';



CREATE OR REPLACE FUNCTION "public"."message_removals_broadcast"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row record;
  _reader uuid;
begin
  for _row in
    select n.conversation_id, max(m.seq) as seq
    from inserted n
    join public.mls_messages m
      on m.id = n.message_id and m.conversation_id = n.conversation_id and m.org_id = n.org_id
    group by n.conversation_id
  loop
    for _reader in select r from public.conversation_readers(_row.conversation_id) as r loop
      perform realtime.send(
        jsonb_build_object('conversation_id', _row.conversation_id, 'seq', _row.seq),
        'rows',
        'messages:' || _reader::text,
        true);
    end loop;
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."message_removals_broadcast"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."message_removals_broadcast"() IS 'Statement trigger on message_removals: tells each person who can read the conversation at that moment, on their own private realtime topic messages:<profile_id>, to read the conversation again. The broadcast carries the conversation id and the removed row''s sequence number and nothing else. Tenant anchor: the inserted rows'' own org_id and conversation_id; the recipients are conversation_readers() of that conversation.';



CREATE OR REPLACE FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text" DEFAULT NULL::"text", "_note" "text" DEFAULT NULL::"text", "_earlier" "jsonb" DEFAULT '[]'::"jsonb", "_photo_count" integer DEFAULT 0) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _conversation uuid;
  _type text;
  _sender uuid;
  _seq bigint;
  _clean_text text := nullif(pg_catalog.btrim(coalesce(_text, '')), '');
  _clean_note text := nullif(pg_catalog.btrim(coalesce(_note, '')), '');
  _photos integer := coalesce(_photo_count, 0);
  _items jsonb := coalesce(_earlier, '[]'::jsonb);
  _item_count integer;
  _valid integer;
  _id uuid;
begin
  -- delete_person() holds this row from before it reads what the person sent
  -- with their reports, so a report commits before that read or finds no login.
  perform 1 from auth.users u where u.id = _me for key share;
  if not found then
    raise exception 'no such message' using errcode = 'MS006';
  end if;

  select m.conversation_id, m.content_type, m.seq, s.profile_id into _conversation, _type, _seq, _sender
  from public.mls_messages m
  left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
  where m.id = _message_id and m.org_id = _org
  for key share of m;
  if not found or not public.conversation_reader(_conversation, _me) then
    raise exception 'no such message' using errcode = 'MS006';
  end if;
  if _type <> 'application' or _sender is not distinct from _me
     or _photos < 0 or _photos > 10
     or (_clean_text is null and _photos = 0)
     or char_length(_clean_text) > 4000 or char_length(_clean_note) > 1000 then
    raise exception 'report someone else''s message, with its text (at most 4000 characters) or its photos (at most 10), and a note of at most 1000'
      using errcode = 'MS005';
  end if;

  if pg_catalog.jsonb_typeof(_items) <> 'array' then
    raise exception 'earlier messages must be a list' using errcode = 'MS005';
  end if;
  _item_count := pg_catalog.jsonb_array_length(_items);
  if _item_count > 5 then
    raise exception 'at most 5 earlier messages' using errcode = 'MS005';
  end if;

  insert into public.reported_messages
    (org_id, message_id, conversation_id, reporter_id, sender_profile_id, reported_text, note, photo_count)
  values (_org, _message_id, _conversation, _me, _sender, _clean_text, _clean_note, _photos)
  on conflict (message_id, reporter_id) do nothing
  returning id into _id;

  if _id is null then
    select r.id into _id
    from public.reported_messages r
    where r.message_id = _message_id and r.reporter_id = _me and r.org_id = _org;
    return _id;
  end if;

  -- Every item has to be a different application row of this conversation
  -- from before the reported one, with text or a photo. One that isn't is
  -- left out here, and the count below then refuses the whole report.
  insert into public.reported_message_context
    (org_id, report_id, position, message_id, conversation_id, sender_profile_id, body, has_photo)
  select _org, _id, pg_catalog.row_number() over (order by e.seq), e.id, _conversation,
         e.sender_profile_id, e.body, e.has_photo
  from (
    select distinct on (m.id) m.id, m.seq, s.profile_id as sender_profile_id, p.body, p.has_photo
    from (
      select
        public.conversation_id_or_null(pg_catalog.lower(t.item ->> 'message_id')) as message_id,
        nullif(pg_catalog.btrim(coalesce(t.item ->> 'text', '')), '') as body,
        coalesce(t.item -> 'has_photo' = 'true'::jsonb, false) as has_photo
      from pg_catalog.jsonb_array_elements(_items) as t (item)
      where pg_catalog.jsonb_typeof(t.item) = 'object'
    ) p
    join public.mls_messages m
      on m.id = p.message_id and m.org_id = _org and m.conversation_id = _conversation
     and m.content_type = 'application' and m.seq < _seq
    left join public.mls_message_senders s on s.message_id = m.id and s.org_id = m.org_id
    where (p.body is not null or p.has_photo)
      and (p.body is null or char_length(p.body) <= 4000)
    order by m.id
  ) e;
  get diagnostics _valid = row_count;

  if _valid <> _item_count then
    raise exception 'each earlier message must be a different message from before the reported one in the same conversation, with its text (at most 4000 characters) or a photo'
      using errcode = 'MS005';
  end if;

  return _id;
end;
$$;


ALTER FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text", "_note" "text", "_earlier" "jsonb", "_photo_count" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text", "_note" "text", "_earlier" "jsonb", "_photo_count" integer) IS 'Reports a message the caller can read and didn''t send, with the copy of its text their phone opened, how many photos it has, and up to five earlier messages of the same conversation as [{message_id, text, has_photo}]; a second report of the same message by the same person returns the first and adds nothing. Those copies are the only readable message content the server holds, and it cannot check them against the ciphertext. Every sender is read from mls_message_senders, never from the caller, so removing the sending device doesn''t make a person''s own message reportable by them; a row whose sender''s account is deleted can still be reported. Earlier messages are stored oldest first by the server''s own order. Tenant anchor: auth.uid()''s own profile; the message and every earlier message must be in that org, and the conversation readable by them (MS006). MS005 for their own message, a row that isn''t an application message, neither text nor a photo, over-long text or note, more than 10 photos, or an earlier message that is not a different application row from before the reported one in the same conversation.';



CREATE OR REPLACE FUNCTION "public"."messageable_people"("_me" "uuid", "_org" "uuid", "_ids" "uuid"[]) RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select not exists (
    select 1 from unnest(_ids) as t (id)
    where t.id is null
       or t.id = _me
       or not exists (
         select 1 from public.profiles p
         where p.id = t.id
           and p.org_id = _org
           and p.role in ('member', 'admin')
           and p.has_login
           and exists (
             select 1 from public.group_members mine
             join public.group_members theirs
               on theirs.group_id = mine.group_id and theirs.org_id = mine.org_id
             where mine.org_id = _org and mine.profile_id = _me and theirs.profile_id = p.id)
           and not exists (
             select 1 from public.blocked_people b
             where b.org_id = _org
               and ((b.blocker_id = _me and b.blocked_id = p.id)
                 or (b.blocker_id = p.id and b.blocked_id = _me)))
       )
  );
$$;


ALTER FUNCTION "public"."messageable_people"("_me" "uuid", "_org" "uuid", "_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."messageable_people"("_me" "uuid", "_org" "uuid", "_ids" "uuid"[]) IS 'True when every listed person is an approved member with an account in _org, shares a group with _me, and neither has blocked the other. One answer for every reason, so a refusal doesn''t say which.';



CREATE OR REPLACE FUNCTION "public"."messages_backup_fetch"() RETURNS TABLE("ciphertext" "bytea", "key_id" "uuid", "wait_until" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _tries integer;
  _oldest timestamptz;
begin
  -- One read at a time per person, so two at once can't both take the fifth try.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.messages_backup_tries:' || _me::text, 0));

  delete from public.messages_backup_tries t
  where t.org_id = _org and t.profile_id = _me and t.tried_at <= now() - interval '1 hour';

  if not exists (
       select 1 from public.messages_backups b where b.profile_id = _me and b.org_id = _org) then
    return;
  end if;

  select count(*), min(t.tried_at) into _tries, _oldest
  from public.messages_backup_tries t
  where t.org_id = _org and t.profile_id = _me;

  if _tries >= 5 then
    return query select null::bytea, null::uuid, _oldest + interval '1 hour';
    return;
  end if;

  insert into public.messages_backup_tries (org_id, profile_id) values (_org, _me);

  return query
    select b.ciphertext, b.key_id, null::timestamptz
    from public.messages_backups b
    where b.profile_id = _me and b.org_id = _org;
end;
$$;


ALTER FUNCTION "public"."messages_backup_fetch"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."messages_backup_fetch"() IS 'The caller''s own Messages backup, for their phone to try a key on: one row with ciphertext and its key_id, counted as a try. After five tries in the last hour, one row with no ciphertext and wait_until, when the oldest of them is an hour old, and nothing is counted. No row when the caller has no backup. Tenant anchor: auth.uid()''s own profile (messages_caller_org(false)); the backup and the tries must be in that org. MS003 for a caller with no profile or still pending. Works with Messages off.';



CREATE OR REPLACE FUNCTION "public"."messages_backups_touch"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION "public"."messages_backups_touch"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."messages_backups_touch"() IS 'Trigger on messages_backups: stamps updated_at on every write, so a phone''s clock never sets it.';



CREATE OR REPLACE FUNCTION "public"."messages_caller_org"("_require_on" boolean DEFAULT true) RETURNS "uuid"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare
  _org uuid;
  _role text;
  _on boolean;
begin
  select p.org_id, p.role, o.messages_enabled into _org, _role, _on
  from public.profiles p
  join public.organizations o on o.id = p.org_id
  where p.id = auth.uid();

  if _org is null or _role not in ('member', 'admin') then
    raise exception 'only an approved member can use Messages' using errcode = 'MS003';
  end if;
  if _require_on and not _on then
    raise exception 'Messages is off for this church' using errcode = 'MS001';
  end if;
  return _org;
end;
$$;


ALTER FUNCTION "public"."messages_caller_org"("_require_on" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."messages_caller_org"("_require_on" boolean) IS 'The caller''s org_id, from auth.uid()''s own profile. Raises MS003 for a caller with no profile or still pending, and MS001 when Messages is off and _require_on.';



CREATE OR REPLACE FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid" DEFAULT NULL::"uuid") RETURNS bigint
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  select public.mls_message_send(_conversation_id, _device_id, _content_type, _epoch, _ciphertext, _id, false);
$$;


ALTER FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid") IS 'Stores one application message or proposal from one of the caller''s devices and returns the sequence number the server gave it; the row is never pushed. The form app versions before message pushes call. Refused unless made in the conversation''s current epoch (MS008), so a phone applies any commit it has missed before it sends. Sending again with the same _id returns the first sequence number. Tenant anchor: auth.uid()''s own profile, through the seven-argument form, which makes every check. MS001 Messages off, MS002 too fast, MS003 not allowed, MS005 bad input.';



CREATE OR REPLACE FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org();
  _current bigint;
  _seq bigint;
  _existing record;
begin
  if _content_type is null or _content_type not in ('application', 'proposal')
     or _epoch is null or _ciphertext is null
     or octet_length(_ciphertext) not between 1 and 65536 then
    raise exception 'send an application message or a proposal of at most 65536 bytes' using errcode = 'MS005';
  end if;

  -- Checked before the lock, so nobody outside a conversation can hold its row.
  if not exists (
       select 1 from public.conversations c where c.id = _conversation_id and c.org_id = _org)
     or not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_lock(_org, _me, array[_device_id]);
  -- After the device, as delete_person() goes: the sender row's foreign key
  -- needs the profile.
  perform 1 from public.profiles p where p.id = _me and p.org_id = _org for key share;

  -- The lock is what orders the conversation: one writer at a time takes the
  -- next sequence number.
  select c.epoch, c.last_seq into _current, _seq
  from public.conversations c
  where c.id = _conversation_id and c.org_id = _org
  for update;

  if _id is not null then
    select m.seq, m.conversation_id, m.sender_device_id into _existing
    from public.mls_messages m
    where m.id = _id;
    if found then
      if _existing.conversation_id = _conversation_id and _existing.sender_device_id = _device_id
         and exists (
           select 1 from public.devices d
           where d.id = _device_id and d.org_id = _org and d.profile_id = _me) then
        return _existing.seq;
      end if;
      raise exception 'that id is taken' using errcode = 'MS005';
    end if;
  end if;

  -- Asked again under the lock: the caller may have left while this waited.
  if not public.can_post_conversation(_conversation_id) then
    raise exception 'you can''t post in this conversation' using errcode = 'MS003';
  end if;

  perform public.mls_send_allowed(_org, _me, _device_id);

  if _epoch <> _current then
    raise exception 'the conversation is at a later epoch' using errcode = 'MS008';
  end if;

  _seq := _seq + 1;
  _id := coalesce(_id, gen_random_uuid());
  insert into public.mls_messages (id, org_id, conversation_id, seq, sender_device_id, content_type, epoch, ciphertext, notify)
  values (_id, _org, _conversation_id, _seq, _device_id, _content_type, _epoch, _ciphertext,
          coalesce(_notify, false) and _content_type = 'application');
  insert into public.mls_message_senders (message_id, org_id, conversation_id, profile_id)
  values (_id, _org, _conversation_id, _me);

  update public.conversations c set last_seq = _seq
  where c.id = _conversation_id and c.org_id = _org;
  update public.devices d set last_seen_at = now()
  where d.id = _device_id and d.org_id = _org;

  return _seq;
end;
$$;


ALTER FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) IS 'Stores one application message or proposal from one of the caller''s devices and returns the sequence number the server gave it, as the six-argument form does. _notify marks an application message as worth a notification (a new text, photo or mention), which pushes it to the other readers'' phones; it is ignored for a proposal. Sending again with the same _id returns the first sequence number and changes nothing. Tenant anchor: auth.uid()''s own profile; the conversation and the device must be in that org, the caller must be able to post in the conversation and own the device (MS003). MS001 Messages off, MS002 too fast, MS005 bad input, MS008 a later epoch.';



CREATE OR REPLACE FUNCTION "public"."mls_messages_before_insert"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _on boolean;
begin
  select o.messages_enabled into _on from public.organizations o where o.id = new.org_id;
  if not coalesce(_on, false) then
    raise exception 'Messages is off for this church' using errcode = 'MS001';
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;


ALTER FUNCTION "public"."mls_messages_before_insert"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_messages_before_insert"() IS 'Trigger on mls_messages: refuses an insert while Messages is off for the row''s church (MS001), for every role, and stamps created_at. Tenant anchor: the new row''s own org_id.';



CREATE OR REPLACE FUNCTION "public"."mls_messages_broadcast"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _row record;
  _reader uuid;
begin
  for _row in
    select n.conversation_id, max(n.seq) as seq
    from inserted n
    join public.conversations c on c.id = n.conversation_id and c.org_id = n.org_id
    group by n.conversation_id
  loop
    for _reader in select r from public.conversation_readers(_row.conversation_id) as r loop
      perform realtime.send(
        jsonb_build_object('conversation_id', _row.conversation_id, 'seq', _row.seq),
        'rows',
        'messages:' || _reader::text,
        true);
    end loop;
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."mls_messages_broadcast"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_messages_broadcast"() IS 'Statement trigger on mls_messages: tells each person who can read the conversation at that moment, on their own private realtime topic messages:<profile_id>, that the conversation has rows up to a sequence number. The broadcast carries the conversation id and that number and nothing else. Tenant anchor: the inserted rows'' own org_id and conversation_id; the recipients are conversation_readers() of that conversation.';



CREATE OR REPLACE FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint DEFAULT NULL::bigint, "_before_seq" bigint DEFAULT NULL::bigint, "_limit" integer DEFAULT 100) RETURNS TABLE("id" "uuid", "seq" bigint, "sender_device_id" "uuid", "content_type" "text", "epoch" bigint, "ciphertext" "bytea", "recipient_device_id" "uuid", "created_at" timestamp with time zone)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare
  _take integer := least(greatest(coalesce(_limit, 100), 1), 200);
begin
  if not exists (
    select 1 from public.devices d where d.id = _device_id and d.profile_id = (select auth.uid())
  ) then
    raise exception 'that isn''t one of your devices' using errcode = 'MS003';
  end if;

  if _before_seq is not null and _after_seq is null then
    return query
    select m.id, m.seq, m.sender_device_id, m.content_type, m.epoch, m.ciphertext,
           m.recipient_device_id, m.created_at
    from public.mls_messages m
    where m.conversation_id = _conversation_id
      and m.seq < _before_seq
      and (m.content_type <> 'welcome' or m.recipient_device_id = _device_id)
    order by m.seq desc
    limit _take;
  else
    return query
    select m.id, m.seq, m.sender_device_id, m.content_type, m.epoch, m.ciphertext,
           m.recipient_device_id, m.created_at
    from public.mls_messages m
    where m.conversation_id = _conversation_id
      and m.seq > coalesce(_after_seq, 0)
      and (_before_seq is null or m.seq < _before_seq)
      and (m.content_type <> 'welcome' or m.recipient_device_id = _device_id)
    order by m.seq
    limit _take;
  end if;
end;
$$;


ALTER FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint, "_before_seq" bigint, "_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint, "_before_seq" bigint, "_limit" integer) IS 'A conversation''s rows for one of the caller''s devices, at most 200: those after a sequence number in order, or, given only _before_seq, the ones before it newest first. A welcome is returned only to the device it is for. Security invoker: row security on mls_messages and devices decides what it can see; MS003 when the device isn''t the caller''s.';



CREATE OR REPLACE FUNCTION "public"."mls_messages_push"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _url text;
  _key text;
  _request bigint;
begin
  select s.decrypted_secret into _url from vault.decrypted_secrets s where s.name = 'cron_project_url';
  select s.decrypted_secret into _key from vault.decrypted_secrets s where s.name = 'cron_service_role_key';
  if _url is null or _key is null then
    return null;
  end if;
  begin
    _request := net.http_post(
      url := _url || '/functions/v1/send-message-pushes',
      body := jsonb_build_object('message_id', new.id, 'org_id', new.org_id),
      headers := jsonb_build_object('Authorization', 'Bearer ' || _key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 30000
    );
    insert into private.message_push_requests (request_id) values (_request);
  exception when others then
    raise warning 'message push not requested: %', sqlstate;
  end;
  return null;
end;
$$;


ALTER FUNCTION "public"."mls_messages_push"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_messages_push"() IS 'Trigger on mls_messages: for a marked application message, asks send-message-pushes over pg_net to push it, with the row''s id and org_id only. Nothing when the Vault secrets are missing; a failed request is a warning, never a refused message. Tenant anchor: the new row''s own org_id, which the function filters every read on.';



CREATE OR REPLACE FUNCTION "public"."mls_send_allowed"("_org" "uuid", "_me" "uuid", "_device_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _cutoff timestamptz;
begin
  if not exists (
    select 1 from public.devices d
    where d.id = _device_id and d.org_id = _org and d.profile_id = _me
  ) then
    raise exception 'that isn''t one of your devices' using errcode = 'MS003';
  end if;

  -- A variable, not the expression: clock_timestamp() is volatile, so only a
  -- value fixed before the query bounds the index range.
  _cutoff := pg_catalog.clock_timestamp() - interval '60 seconds';

  if (select count(*) from public.mls_messages m
       where m.org_id = _org and m.sender_device_id = _device_id
         and m.content_type <> 'welcome' and m.created_at >= _cutoff) >= 120 then
    raise exception 'this device is sending too fast' using errcode = 'MS002';
  end if;
  if (select count(*) from public.mls_messages m
       join public.devices d on d.id = m.sender_device_id and d.org_id = m.org_id
       where m.org_id = _org and d.profile_id = _me
         and m.content_type <> 'welcome' and m.created_at >= _cutoff)
     + (select coalesce(sum(r.sent), 0) from public.removed_device_sends r
         where r.org_id = _org and r.profile_id = _me and r.removed_at >= _cutoff) >= 240 then
    raise exception 'you are sending too fast' using errcode = 'MS002';
  end if;
end;
$$;


ALTER FUNCTION "public"."mls_send_allowed"("_org" "uuid", "_me" "uuid", "_device_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_send_allowed"("_org" "uuid", "_me" "uuid", "_device_id" "uuid") IS 'Run under mls_send_lock(). Raises MS003 unless the device is the person''s in _org, and MS002 once the device has stored 120 rows, or the person 240 across their devices, in the last 60 seconds; what a device stored in the minute before it was removed counts against the person for a minute after. Welcomes are not counted. Every reaction, edit, Seen and Typing… is a row, which is why the numbers are this high.';



CREATE OR REPLACE FUNCTION "public"."mls_send_lock"("_org" "uuid", "_me" "uuid", "_device_ids" "uuid"[]) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform 1 from public.devices d
  where d.org_id = _org and d.id = any (_device_ids)
  order by d.id
  for key share;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.mls_messages:sender:' || _me::text, 0));
end;
$$;


ALTER FUNCTION "public"."mls_send_lock"("_org" "uuid", "_me" "uuid", "_device_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."mls_send_lock"("_org" "uuid", "_me" "uuid", "_device_ids" "uuid"[]) IS 'Takes a key share lock on each named device row in _org, then the person''s sender lock, in the order device removal takes them; the caller locks the conversation after.';



CREATE OR REPLACE FUNCTION "public"."my_group_permissions"("_org_id" "uuid") RETURNS TABLE("group_id" "uuid", "permission" "public"."group_permission")
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select gm.group_id, a.permission
  from public.group_members gm
  cross join unnest(enum_range(null::public.group_permission)) as a (permission)
  where gm.profile_id = auth.uid()
    and gm.org_id = _org_id
    and _org_id = public.app_current_org_id()
    and public.has_group_permission(gm.group_id, a.permission);
$$;


ALTER FUNCTION "public"."my_group_permissions"("_org_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_group_permissions"("_org_id" "uuid") IS 'The caller''s permissions in each of their groups in _org_id, which must be their own org (otherwise no rows). Security invoker; every row is decided by has_group_permission().';



CREATE OR REPLACE FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(pg_catalog.array_agg(p.id), '{}')
  from public.profiles p
  join public.group_members gm on gm.profile_id = p.id and gm.org_id = p.org_id
  where gm.group_id = _group_id
    and p.org_id = public.app_current_org_id()
    and p.role <> 'pending'
    -- A caller with no household compares with null, which matches nobody.
    and (p.id = auth.uid() or p.family_id = public.current_family_id())
    and public.is_group_member(_group_id);
$$;


ALTER FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") IS 'The profile ids the caller can answer an event of this group for: their own and those of their household who are non-pending members of the group. Empty for anyone who is not an active member of the group. Household and org come from auth.uid()''s own profiles row (app_current_org_id()), never from the caller.';



CREATE OR REPLACE FUNCTION "public"."org_directory_visible"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.organizations o
    where o.id = public.app_current_org_id()
      and o.directory_visibility = 'org'
  );
$$;


ALTER FUNCTION "public"."org_directory_visible"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."org_directory_visible"() IS 'True when the caller''s own org has directory_visibility = org. Zero-argument so policies hoist it as an InitPlan.';



CREATE TABLE IF NOT EXISTS "public"."org_email_domains" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "domain" "text" NOT NULL,
    "resend_domain_id" "text",
    "status" "text" DEFAULT 'not_started'::"text" NOT NULL,
    "dns_records" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "verified_at" timestamp with time zone,
    "last_checked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cleanup_failed_at" timestamp with time zone,
    CONSTRAINT "org_email_domains_domain_shape" CHECK ((("domain" = "lower"("domain")) AND (("length"("domain") >= 4) AND ("length"("domain") <= 253)))),
    CONSTRAINT "org_email_domains_status_check" CHECK (("status" = ANY (ARRAY['not_started'::"text", 'pending'::"text", 'verified'::"text", 'failure'::"text", 'temporary_failure'::"text", 'failed'::"text", 'partially_verified'::"text", 'partially_failed'::"text", 'cleanup_pending'::"text"])))
);


ALTER TABLE "public"."org_email_domains" OWNER TO "postgres";


COMMENT ON COLUMN "public"."org_email_domains"."cleanup_failed_at" IS 'Set when a Resend domains.remove attempt failed and the row was kept as cleanup_pending. Cleared by deleting the row once cleanup succeeds.';



CREATE OR REPLACE FUNCTION "public"."org_email_domain_claim"("_org_id" "uuid", "_domain" "text", "_cap" integer) RETURNS "public"."org_email_domains"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _enabled boolean;
  _claimed integer;
  _row public.org_email_domains;
begin
  if _org_id is null or _domain is null or _cap is null or _cap < 0 then
    raise exception 'org_email_domain_claim: _org_id, _domain and a non-negative _cap are required';
  end if;

  -- One claim at a time, platform-wide. Transaction-scoped so it releases
  -- on commit or rollback; the key is arbitrary but stable.
  perform pg_advisory_xact_lock(hashtext('public.org_email_domains:claim'));

  select o.custom_email_domain_enabled into _enabled
  from public.organizations o where o.id = _org_id;
  if _enabled is null then
    raise exception 'org_email_domain_claim: unknown organization'
      using errcode = 'SD001';
  end if;
  if not _enabled then
    raise exception 'org_email_domain_claim: custom sending domains are not enabled for this organization'
      using errcode = 'SD002';
  end if;

  -- Rows still awaiting provider-side cleanup count too: their Resend
  -- domain still occupies a slot.
  select count(*) into _claimed from public.org_email_domains;
  if _claimed >= _cap then
    raise exception 'org_email_domain_claim: platform domain cap reached'
      using errcode = 'SD003';
  end if;

  -- A duplicate claim for the same org raises unique_violation (23505) from
  -- the unique-per-org index, exactly as a direct insert would.
  insert into public.org_email_domains (org_id, domain)
  values (_org_id, _domain)
  returning * into _row;

  return _row;
end;
$$;


ALTER FUNCTION "public"."org_email_domain_claim"("_org_id" "uuid", "_domain" "text", "_cap" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."org_email_domain_claim"("_org_id" "uuid", "_domain" "text", "_cap" integer) IS 'Atomic claim of an org''s custom sending domain under a platform-wide cap. Tenant anchor: service_role-only EXECUTE — _org_id must come from an anchor the server-side caller already validated (the admin''s RLS-scoped profile), never from a request. Raises SD001 (unknown org), SD002 (custom domains not enabled), SD003 (cap reached), or 23505 (org already holds a row).';



CREATE OR REPLACE FUNCTION "public"."org_group_creation_policy"() RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select o.group_creation_policy from public.organizations o
  where o.id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."org_group_creation_policy"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."org_group_creation_policy"() IS 'The caller''s own org''s group_creation_policy; NULL when the caller has no org. Zero-argument so policies hoist it as an InitPlan.';



CREATE OR REPLACE FUNCTION "public"."organizations_timezone_check"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if not exists (
    select 1 from pg_catalog.pg_timezone_names
    where name = new.timezone
      and name not like 'posix/%'
      and name not in ('Factory', 'localtime', 'posixrules')
  ) then
    raise exception 'organizations.timezone: unknown time zone "%"', new.timezone
      using errcode = 'check_violation';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."organizations_timezone_check"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."organizations_timezone_check"() IS 'Trigger function: refuses an organizations.timezone that is not an exact IANA name in pg_timezone_names (no posix/ duplicates; no Factory, localtime or posixrules, which Postgres lists but Intl does not know). SECURITY INVOKER; raises check_violation.';



CREATE OR REPLACE FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") RETURNS TABLE("id" "uuid", "created_at" timestamp with time zone, "name" "text", "email" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select ar.id, ar.created_at, ar.name, ar.email
  from public.profiles me
  join public.access_requests ar on ar.org_id = me.org_id
  join public.group_invites gi
    on gi.id = ar.group_invite_id and gi.group_id = ar.group_id and gi.org_id = ar.org_id
  where me.id = auth.uid() and me.role <> 'pending'
    and ar.group_id = _group_id
    and ar.status = 'awaiting_leader'
    and gi.revoked_at is null
    and (public.is_admin() or public.has_group_permission(_group_id, 'members'))
  order by ar.created_at;
$$;


ALTER FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") IS 'People new to two42 waiting for a leader of the group, through an invite link that asks first and is still live, with the name and email they gave. Tenant anchor: the caller''s own profiles row; rows only when the caller holds the members permission in the group (leaders hold it) or is an org admin, else empty.';



CREATE OR REPLACE FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") RETURNS TABLE("id" "uuid", "created_at" timestamp with time zone, "first_name" "text", "last_name" "text", "preferred_name" "text", "email" "text", "suffix" "text", "from_invite" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select r.id, r.created_at, p.first_name, p.last_name, p.preferred_name,
    case when p.hide_email then null else p.email end,
    p.suffix,
    r.group_invite_id is not null
  from public.profiles me
  join public.group_join_requests r on r.org_id = me.org_id
  join public.profiles p on p.id = r.profile_id and p.org_id = r.org_id
  where me.id = auth.uid() and me.role <> 'pending'
    and r.group_id = _group_id
    and r.status = 'pending'
    and (r.group_invite_id is null or exists (
      select 1 from public.group_invites gi
      where gi.id = r.group_invite_id and gi.group_id = r.group_id
        and gi.org_id = r.org_id and gi.revoked_at is null))
    and (public.is_admin() or public.has_group_permission(_group_id, 'members'))
  order by r.created_at;
$$;


ALTER FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") IS 'Pending requests for a group with each requester''s name and email (NULL when hide_email), for the review list; from_invite says the request came through an invite link that asks first; a request through a link since revoked is left out. Tenant anchor: the caller''s own profiles row; rows only when the caller holds the members permission in the group (leaders hold it) or is an org admin, else empty.';



CREATE OR REPLACE FUNCTION "public"."person_deletion_outcomes"("_person_id" "uuid", "_org_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid;
  _family uuid;
  _funds jsonb;
  _household jsonb;
begin
  select p.org_id, p.family_id into _org, _family
  from public.profiles p
  where p.id = _person_id;

  if _org is null or _org is distinct from _org_id then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id,
           'name', f.name,
           'group_id', f.group_id,
           'group_name', g.name,
           'outcome', case when r.id is null then 'needs_recipient' else 'passed_on' end,
           'recipient_id', r.id,
           'recipient', case when r.id is not null then jsonb_build_object(
             'first_name', r.first_name,
             'last_name', r.last_name,
             'preferred_name', r.preferred_name) end
         ) order by f.name, f.id), '[]'::jsonb)
    into _funds
  from public.giving_funds f
  left join public.groups g on g.id = f.group_id and g.org_id = f.org_id
  left join lateral (
    select p.id, p.first_name, p.last_name, p.preferred_name
    from public.group_members gm
    join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
    where gm.group_id = f.group_id
      and gm.org_id = f.org_id
      and gm.profile_id = f.co_steward_id
      and f.co_steward_id is distinct from _person_id
      and p.role <> 'pending'
  ) r on true
  where f.org_id = _org and f.steward_id = _person_id;

  -- A household belongs to everyone in it, so it goes only when no other profile
  -- points at it and no entry is claimed by someone else.
  select jsonb_build_object(
           'id', h.id,
           'name', h.family_name,
           'goes', not exists (
               select 1 from public.profiles p
               where p.org_id = _org and p.family_id = h.id and p.id <> _person_id
             ) and not exists (
               select 1 from public.family_members m
               where m.org_id = _org and m.family_id = h.id
                 and m.claimed_profile_id is not null and m.claimed_profile_id <> _person_id
             ),
           'entries', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', m.id,
                      'first_name', m.first_name,
                      'last_name', m.last_name,
                      'preferred_name', m.preferred_name) order by m.first_name, m.id)
             from public.family_members m
             where m.org_id = _org and m.family_id = h.id
               and m.claimed_profile_id is distinct from _person_id), '[]'::jsonb))
    into _household
  from public.family_units h
  where h.org_id = _org and h.id = _family;

  return jsonb_build_object('funds', _funds, 'household', _household);
end;
$$;


ALTER FUNCTION "public"."person_deletion_outcomes"("_person_id" "uuid", "_org_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."person_deletion_outcomes"("_person_id" "uuid", "_org_id" "uuid") IS 'What deleting a person does to each fund they receive gifts for and to their household. Null when they are not in that church. Read by the delete confirmation and by delete_person().';



CREATE OR REPLACE FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") IS 'True when a stored photo address is null or a public avatars URL under <org>/<kind>/<id>/ with one plain file segment.';



CREATE OR REPLACE FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_request_org_id();
  _family uuid;
begin
  if public.is_admin() is not true then
    raise exception 'only a church admin can put a member in a household' using errcode = '42501';
  end if;
  if _relationship is null or _relationship = 'primary' then
    raise exception 'a member needs a relationship other than primary' using errcode = '22023';
  end if;

  -- The member before the listing, the order
  -- member_without_account_link_confirm() takes them in.
  perform 1 from public.profiles p
  where p.id = _member_id and p.org_id = _org and p.has_login = false
  for update;
  if not found then
    raise exception 'no such member without an account' using errcode = 'HP004';
  end if;

  select fm.family_id into _family
  from public.family_members fm
  where fm.id = _listing_id and fm.org_id = _org and fm.claimed_profile_id is null
  for update;
  if not found then
    raise exception 'no such listing, or it is already someone''s' using errcode = 'HP004';
  end if;
  if _family is distinct from _household_id then
    raise exception 'the listing has moved to another household' using errcode = 'HP004';
  end if;

  update public.profiles p
     set family_id = _family, relationship = _relationship
   where p.id = _member_id and p.org_id = _org;
  if not found then
    raise exception 'the member did not save' using errcode = 'HP004';
  end if;

  update public.family_members fm
     set claimed_profile_id = _member_id
   where fm.id = _listing_id and fm.org_id = _org;
  if not found then
    raise exception 'the listing did not save' using errcode = 'HP004';
  end if;
end;
$$;


ALTER FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") IS 'A church admin says a member without an account is the person a household lists: the member joins the listing''s household with the relationship given, and the listing is tied to them, in one transaction. SECURITY INVOKER, org from app_request_org_id(). Raises 42501 for anyone but a church admin, 22023 for no relationship or primary, HP004 for a member with an account, a listing that is already tied or no longer in _household_id, or either in another church.';



CREATE OR REPLACE FUNCTION "public"."prayer_content_report"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if _kind not in ('prayer_request', 'prayer_comment') then
    raise exception 'report this kind with content_report()' using errcode = 'CR005';
  end if;
  return public.content_report_file(_reporter, _kind, _target_id, _note);
end;
$$;


ALTER FUNCTION "public"."prayer_content_report"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."prayer_content_report"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") IS 'Reports a prayer request or prayer comment for _reporter. service_role only: the report route first reads the row as the signed-in person, so their own read rules prove they can see it, and checks the keyed hash so nobody reports their own anonymous request or hidden-name comment. Tenant anchor: the reported row''s own org_id; _reporter must be of that org (CR006). CR004 when _reporter is the named writer.';



CREATE OR REPLACE FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    AS $$
  select public.is_group_member(_group_id)
    and (_audience = 'group'::public.prayer_audience
      or _author_id = _viewer
      or public.is_prayer_team_member(_group_id, _prayer_team_id));
$$;


ALTER FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") IS 'Whether the caller may read a prayer request with these columns (_viewer is the caller''s auth.uid(), so the author arm matches): a group member, and the request is whole-group, theirs, or for the group''s prayer team while they are on it. Leaders and church admins get no other arm. Security invoker; tenancy stays with the caller''s org predicate.';



CREATE OR REPLACE FUNCTION "public"."prayer_request_visible_author"("_request_id" "uuid") RETURNS "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select r.author_id
  from public.prayer_requests r
  join public.profiles p on p.id = r.author_id and p.org_id = r.org_id
  where r.id = _request_id
    and r.org_id = public.app_request_org_id()
    and public.prayer_request_admits_reader(r.group_id, r.audience, r.author_id, r.prayer_team_id,
      auth.uid())
    and (
      r.author_id = auth.uid()
      or (
        not r.is_anonymous
        and (
          public.is_admin()
          or (p.family_id is not null and p.family_id = public.current_family_id())
          or (
            not p.is_unlisted
            and p.role in ('member', 'admin')
            and (public.org_directory_visible() or public.shares_group_with(p.id))
          )
        )
      )
    );
$$;


ALTER FUNCTION "public"."prayer_request_visible_author"("_request_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profile_directory_email"("_profile_id" "uuid") RETURNS "text"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select p.email
  from public.profiles p
  where p.id = _profile_id
    and p.org_id = public.app_request_org_id()
    and not p.hide_email
    and (
      p.id = auth.uid()
      or public.is_admin()
      or (p.family_id is not null and p.family_id = public.current_family_id() and public.is_member())
      or (
        public.is_member()
        and not p.is_unlisted
        and p.role in ('member', 'admin')
        and (public.org_directory_visible() or public.shares_group_with(p.id))
      )
    );
$$;


ALTER FUNCTION "public"."profile_directory_email"("_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profile_directory_email"("_profile_id" "uuid") IS 'A person''s address as the directory shows it: null when hide_email, and null wherever the profiles read policy hides the person from the caller. Tenant anchor: the caller''s own org, never a parameter. Mirrors the profiles read policy and must change with it.';



CREATE OR REPLACE FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $_$
  select s.k
  from (select pg_catalog.substring(_url, '/storage/v1/object/public/avatars/([^?#]+)') as k) s
  where pg_catalog.starts_with(s.k, _org::text || '/profiles/' || _profile::text || '/')
    and s.k !~ '(^|/)\.\.?(/|$)';
$_$;


ALTER FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") IS 'The avatars object key in _url when it lies under _org''s profiles/<_profile>/ folder, else null.';



CREATE OR REPLACE FUNCTION "public"."profile_photo_version"("_key" "text") RETURNS "text"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select o.version from storage.objects o where o.bucket_id = 'avatars' and o.name = _key;
$$;


ALTER FUNCTION "public"."profile_photo_version"("_key" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profile_photo_version"("_key" "text") IS 'The storage version of the avatars object at _key, which changes with every upload to that key; null when there is none.';



CREATE OR REPLACE FUNCTION "public"."profiles_email_by_owner_or_admin"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if current_user in ('anon', 'authenticated')
     and (select auth.uid()) is distinct from old.id
     and not (select public.is_admin()) then
    raise exception 'only a church admin can change another person''s email'
      using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_email_by_owner_or_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_keep_has_login"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'has_login cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_keep_has_login"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_keep_id"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'a profile id cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_keep_id"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_keep_one_church_admin"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _result public.profiles := case when tg_op = 'DELETE' then old else new end;
begin
  if old.role <> 'admin' or _result.role = 'admin' and tg_op = 'UPDATE' then
    return _result;
  end if;

  perform pg_advisory_xact_lock(
    hashtext('public.profiles:church_admin'), hashtext(old.org_id::text));

  if tg_op = 'DELETE'
     and not exists (select 1 from public.organizations o where o.id = old.org_id) then
    return _result;
  end if;

  if current_setting('transaction_isolation') = 'repeatable read' then
    raise exception 'profiles: removing a church admin needs READ COMMITTED or SERIALIZABLE'
      using errcode = '0A000';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.org_id = old.org_id
      and p.role = 'admin'
      and p.id <> old.id
  ) then
    raise exception 'profiles: a church needs at least one church admin'
      using errcode = 'CA001';
  end if;

  return _result;
end $$;


ALTER FUNCTION "public"."profiles_keep_one_church_admin"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profiles_keep_one_church_admin"() IS 'Trigger function on profiles: refuses a role change or delete that would leave the row''s org with no church admin. Serializes on a per-org advisory lock so concurrent demotions cannot both commit. SECURITY INVOKER; raises CA001.';



CREATE OR REPLACE FUNCTION "public"."profiles_member_invite_claim_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if exists (
    select 1 from public.member_account_requests r
    where r.org_id = new.org_id
      and r.member_id = new.id
      and r.kind = 'invite'
      and r.used_at is null
      and r.claimed_at > pg_catalog.clock_timestamp() - interval '5 minutes') then
    raise exception 'member edit rejected: the member is setting up their account' using errcode = 'MA007';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_member_invite_claim_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_member_without_account_email"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.profiles:member_without_account_email'),
    pg_catalog.hashtext(new.org_id::text));

  if exists (
      select 1 from public.profiles p
      where p.org_id = new.org_id and p.id <> new.id and lower(p.email) = lower(new.email)
    )
    or exists (
      select 1 from public.access_requests ar
      where ar.org_id = new.org_id and ar.status in ('pending', 'approved') and lower(ar.email) = lower(new.email)
    )
    or exists (
      select 1 from public.family_invites fi
      where fi.org_id = new.org_id and fi.accepted_at is null and lower(fi.invite_email) = lower(new.email)
    ) then
    raise exception 'member edit rejected: that email is already in use in this church' using errcode = 'NA003';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_member_without_account_email"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_own_event_reminders"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.id then
    raise exception 'only the person can change their own event reminders setting'
      using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_own_event_reminders"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_own_group_announcements_email"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.id then
    raise exception 'only the person can change their own announcement email setting'
      using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_own_group_announcements_email"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_own_supper_club_email"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.id then
    raise exception 'only the person can change their own Supper club email setting'
      using errcode = '42501';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."profiles_own_supper_club_email"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."profiles_photo_own_folder"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."profiles_photo_own_folder"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profiles_photo_own_folder"() IS 'Refuses a new profiles.avatar_url outside <org_id>/profiles/<id>/. Unchanged values are not checked.';



CREATE OR REPLACE FUNCTION "public"."profiles_settle_counts"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _set record;
begin
  -- Joining a household hands it the person's own sets; one it already has stands.
  if tg_op = 'UPDATE' and old.family_id is null and new.family_id is not null then
    for _set in
      select c.id, c.event_id, c.occurrence_date
      from public.event_answer_counts c
      where c.org_id = new.org_id and c.profile_id = new.id
      order by c.event_id, c.occurrence_date
    loop
      perform public.event_answer_counts_lock(_set.event_id, _set.occurrence_date, new.family_id);
      if exists (
        select 1 from public.event_answer_counts c
        where c.org_id = new.org_id and c.event_id = _set.event_id
          and c.occurrence_date = _set.occurrence_date and c.family_id = new.family_id
      ) then
        delete from public.event_answer_counts c where c.id = _set.id and c.org_id = new.org_id;
      else
        update public.event_answer_counts c
           set family_id = new.family_id, profile_id = null
         where c.id = _set.id and c.org_id = new.org_id;
      end if;
    end loop;
  end if;

  for _set in
    select c.event_id, c.occurrence_date, c.family_id, c.profile_id
    from public.event_answer_counts c
    where c.org_id = old.org_id
      and (c.family_id = old.family_id or c.profile_id = old.id)
    order by c.event_id, c.occurrence_date
  loop
    perform public.event_answer_counts_settle(
      old.org_id, _set.event_id, _set.occurrence_date, _set.family_id, _set.profile_id);
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."profiles_settle_counts"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."profiles_settle_counts"() IS 'After a person is deleted, joins or leaves a household, or becomes or stops being a child: hands their own counts to the household they joined, and settles those they were behind. SECURITY DEFINER because it writes a table no member can. The org and both households are the profiles row''s own.';



CREATE OR REPLACE FUNCTION "public"."provision_organization"("_name" "text", "_owner_email" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org_id uuid;
  _constraint text;
begin
  -- 1. The org itself. branding carries only the tenant-overridable keys
  -- from docs/design/DESIGN.md: display_name, accent, reply_to.
  insert into public.organizations (name, branding, status)
  values (
    _name,
    jsonb_build_object('display_name', _name, 'accent', null, 'reply_to', null),
    'active'
  )
  returning id into _org_id;

  -- 2. Settings defaults — the org-level keys in one auditable place. No
  -- seeded setting is anon-readable: the org's public name lives in
  -- organizations.branding.display_name.
  insert into public.site_settings (org_id, key, value, is_public)
  values
    (_org_id, 'giving_manage_mode',      'stewards',    false);

  -- 3. The owner email must not already have a profile. The org created
  -- above holds no profiles yet, so ANY existing profile with this email
  -- necessarily belongs to another org — and a profile is never moved
  -- between orgs. An unscoped `update profiles set org_id = _org_id where
  -- email = ...` would be a cross-tenant write: once self-serve signup exposes a
  -- caller, passing a competing org's admin email would re-pin that admin
  -- into the caller's org — an account-takeover primitive that a "who may
  -- provision" guard does not address. Raise instead, matching
  -- handle_new_user()'s TN001/TN002: an email that already belongs
  -- elsewhere is a conflict for a human to resolve, not something to
  -- silently resolve by moving the account. The owner's profile is
  -- created by handle_new_user() when they sign up AFTER provisioning,
  -- through the approved access request below. Checked before that
  -- request is inserted so an email that also has a profile elsewhere
  -- keeps raising TN004.
  if exists (
    -- Case-insensitive to match handle_new_user(): profile emails come from
    -- GoTrue lowercased, while _owner_email arrives as typed.
    select 1 from public.profiles where lower(email) = lower(_owner_email)
  ) then
    raise exception 'owner email % already belongs to another organization', _owner_email
      using errcode = 'TN004';
  end if;

  -- 4. Approved access request for the owner, so their signup resolves
  -- under handle_new_user()'s fail-closed rules. approved_role = 'admin'
  -- is what makes the owner the founding admin: handle_new_user()
  -- reads it at signup time, so the org never exists without an admin path.
  -- access_requests_one_founding_admin makes a concurrent call for the same
  -- email wait here for the other to commit, then fail.
  begin
    insert into public.access_requests (org_id, name, email, status, reviewed_at, approved_role)
    values (_org_id, _name || ' owner', _owner_email, 'approved', now(), 'admin');
  exception when unique_violation then
    get stacked diagnostics _constraint = constraint_name;
    if _constraint = 'access_requests_one_founding_admin' then
      raise exception 'owner email % already has an approved access request or unclaimed invite in another organization', _owner_email
        using errcode = 'TN005';
    end if;
    raise;
  end;

  -- 5. Nor may the owner email hold an approved access request or unclaimed
  -- family invite in another org (a profile-less owner: invited or approved
  -- elsewhere but not yet signed up). The step-4 insert would then be a
  -- SECOND match for handle_new_user(), which rejects the owner's eventual
  -- signup as ambiguous (TN002) — a broken state this transaction would
  -- otherwise commit. The org_id filter excludes the request created in
  -- step 4.
  if exists (
    select 1 from public.access_requests
    where lower(email) = lower(_owner_email)
      and status = 'approved'
      and org_id <> _org_id
  ) or exists (
    select 1 from public.family_invites
    where lower(invite_email) = lower(_owner_email)
      and accepted_at is null
      and org_id <> _org_id
  ) then
    raise exception 'owner email % already has an approved access request or unclaimed invite in another organization', _owner_email
      using errcode = 'TN005';
  end if;

  return _org_id;
end;
$$;


ALTER FUNCTION "public"."provision_organization"("_name" "text", "_owner_email" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."provision_organization"("_name" "text", "_owner_email" "text") IS 'Builds a complete org in one transaction: the organizations row, the org-level giving setting and the approved owner access request (approved_role = admin). TN004 when the owner email already has a profile, TN005 when it is approved or invited in another org, including by a concurrent call that commits first. service_role only.';



CREATE OR REPLACE FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me public.profiles%rowtype;
  _s public.records_child_suggestions%rowtype;
  _id uuid;
begin
  select * into _me from public.profiles
   where id = auth.uid() and org_id = public.app_current_org_id()
     for update;
  if not found or _me.role not in ('member', 'admin') or _me.relationship not in ('primary', 'spouse')
     or _me.family_id is null then
    raise exception 'records_add_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;
  -- Locked so a concurrent add by the other adult sees this one's claim before
  -- looking for a same-named child to settle by.
  perform 1 from public.family_units where id = _me.family_id and org_id = _me.org_id for update;
  select * into _s from public.records_child_suggestions
   where id = _suggestion_id and org_id = _me.org_id and family_id = _me.family_id and state = 'open'
     for update;
  if not found or not exists (
    select 1 from public.records_org_settings where org_id = _me.org_id and suggest_children
  ) then
    raise exception 'records_add_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;

  -- A child in the household already under the same name, entered since the
  -- refresh, is this child: the suggestion is settled by them, not a second
  -- entry. An adult sharing a child's name, as a parent and junior do, isn't.
  -- An entry another suggestion was added as is that other child.
  -- The name key folds case, Latin accents, spaces and punctuation.
  select m.id into _id from public.family_members m
   where m.org_id = _me.org_id and m.family_id = _me.family_id and m.relationship = 'child'
     and lower(regexp_replace(regexp_replace(normalize(coalesce(m.first_name, ''), NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
       = lower(regexp_replace(regexp_replace(normalize(_s.first_name, NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
     and lower(regexp_replace(regexp_replace(normalize(coalesce(m.last_name, ''), NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
       = lower(regexp_replace(regexp_replace(normalize(_s.last_name, NFKD), '([A-Za-z])[\u0300-\u036f]+', '\1', 'g'), '[[:space:][:punct:]]', '', 'g'))
     and not exists (
       select 1 from public.records_child_suggestions o
        where o.org_id = _me.org_id and o.family_member_id = m.id and o.id <> _s.id
     )
   order by m.id
   limit 1;
  if _id is null then
    insert into public.family_members
      (org_id, family_id, first_name, last_name, relationship, birth_month, birth_day, graduation_year, is_class_member)
    values
      (_me.org_id, _me.family_id, _s.first_name, _s.last_name, 'child', _s.birth_month, _s.birth_day,
       _s.graduation_year, false)
    returning id into _id;
  end if;

  update public.records_child_suggestions
     set state = 'added', family_member_id = _id, decided_by = _me.id, decided_at = now(),
         first_name = null, last_name = null, birth_month = null, birth_day = null, graduation_year = null,
         updated_at = now()
   where id = _s.id and org_id = _me.org_id;
  return _id;
end;
$$;


ALTER FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") IS 'A household''s primary or spouse adds a suggested child as a child without an account, with no birth year. Org and household from auth.uid()''s profile.';



CREATE OR REPLACE FUNCTION "public"."records_anniversary_connection"("_org_id" "uuid", "_family_id" "uuid") RETURNS "uuid"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select l.connection_id
    from public.records_person_links l
    join public.profiles p on p.id = l.profile_id and p.org_id = l.org_id
   where l.org_id = _org_id and p.family_id = _family_id and p.relationship in ('primary', 'spouse')
   limit 1;
$$;


ALTER FUNCTION "public"."records_anniversary_connection"("_org_id" "uuid", "_family_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_anniversary_unlinked"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _family uuid;
begin
  if tg_table_name = 'records_person_links' then
    select p.family_id into _family from public.profiles p
     where p.id = old.profile_id and p.org_id = old.org_id;
  else
    _family := old.family_id;
  end if;
  if _family is not null and public.records_anniversary_connection(old.org_id, _family) is null then
    delete from public.records_household_anniversary
     where org_id = old.org_id and family_id = _family and state = 'records';
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."records_anniversary_unlinked"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_apply_copy"("_org_id" "uuid", "_profile_id" "uuid", "_expected" "jsonb", "_profile" "jsonb", "_household" "jsonb", "_grade" "jsonb", "_values" "jsonb", "_filled" "text"[]) RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _person public.profiles%rowtype;
  _family public.family_units%rowtype;
  _member public.family_members%rowtype;
  _key text;
  _reads jsonb := _expected -> 'anniversaries';
  _anniversary jsonb := (
    select v from jsonb_array_elements(coalesce(_values, '[]'::jsonb)) as v
     where v ->> 'field' = 'anniversary'
  );
  _own text;
begin
  select * into _person from public.profiles
   where id = _profile_id and org_id = _org_id
     for update;
  if not found then
    return 'gone';
  end if;
  if not exists (
    select 1 from public.records_person_links
     where org_id = _org_id and profile_id = _profile_id
       and external_person_id = _expected ->> 'person'
  ) then
    return 'unlinked';
  end if;
  -- A copy read before the person changed household would set copied_at over
  -- the reset the move asked for, so the next refresh would skip them.
  if _expected ? 'family' and _person.family_id::text is distinct from (_expected ->> 'family') then
    return 'stale';
  end if;

  for _key in select jsonb_object_keys(coalesce(_expected -> 'profile', '{}'::jsonb)) loop
    if public.records_pick(to_jsonb(_person), array[_key]) <> public.records_pick(_expected -> 'profile', array[_key]) then
      return 'stale';
    end if;
  end loop;

  if _person.family_id is not null then
    select * into _family from public.family_units
     where id = _person.family_id and org_id = _org_id
       for update;
  end if;
  if jsonb_typeof(_expected -> 'household') = 'object' then
    if _family.id is null then
      return 'stale';
    end if;
    for _key in select jsonb_object_keys(_expected -> 'household') loop
      if public.records_pick(to_jsonb(_family), array[_key]) <> public.records_pick(_expected -> 'household', array[_key]) then
        return 'stale';
      end if;
    end loop;
  elsif _family.id is not null then
    return 'stale';
  end if;

  select * into _member from public.family_members
   where claimed_profile_id = _profile_id and org_id = _org_id
   order by id
   limit 1
     for update;
  if jsonb_typeof(_expected -> 'grade') = 'object' then
    if _member.id is null
       or public.records_pick(to_jsonb(_member), public.records_field_columns('grade'))
          <> public.records_pick(_expected -> 'grade', public.records_field_columns('grade')) then
      return 'stale';
    end if;
  elsif _member.id is not null then
    return 'stale';
  end if;

  -- A member's change or clear moves a field's state even when its value ends
  -- where the plan read it, and the plan was worked out for the state it read.
  for _key in select jsonb_object_keys(coalesce(_expected -> 'states', '{}'::jsonb)) loop
    if (case when _key = 'anniversary' then
          (select h.state from public.records_household_anniversary h
            where h.org_id = _org_id and h.family_id = _family.id)
        else
          (select v.state from public.records_field_values v
            where v.org_id = _org_id and v.profile_id = _profile_id and v.field = _key)
        end) is distinct from (_expected -> 'states' ->> _key) then
      return 'stale';
    end if;
  end loop;

  if _family.id is null or _person.relationship not in ('primary', 'spouse') then
    _household := '{}'::jsonb;
    _anniversary := null;
    _filled := array_remove(_filled, 'anniversary');
  elsif _household <> '{}'::jsonb or _anniversary is not null then
    if jsonb_typeof(_reads) is distinct from 'object' then
      return 'stale';
    end if;
    -- A spouse who joined or left the household since the reads changes whose records count.
    if exists (
      select 1 from public.records_person_links l
        join public.profiles p on p.id = l.profile_id and p.org_id = l.org_id
       where l.org_id = _org_id and p.family_id = _family.id and p.relationship in ('primary', 'spouse')
         and not (_reads ? l.profile_id::text)
    ) or exists (
      select 1 from jsonb_object_keys(_reads) as k
       where not exists (
         select 1 from public.records_person_links l
           join public.profiles p on p.id = l.profile_id and p.org_id = l.org_id
          where l.org_id = _org_id and p.family_id = _family.id and p.relationship in ('primary', 'spouse')
            and l.profile_id::text = k
       )
    ) then
      return 'stale';
    end if;
  end if;
  select h.state into _own from public.records_household_anniversary h
   where h.org_id = _org_id and h.family_id = _family.id;
  if _own is not null and _own <> 'records' then
    _household := '{}'::jsonb;
    _filled := array_remove(_filled, 'anniversary');
  end if;

  if _profile <> '{}'::jsonb then
    update public.profiles set
      first_name = case when _profile ? 'first_name' then _profile ->> 'first_name' else first_name end,
      last_name = case when _profile ? 'last_name' then _profile ->> 'last_name' else last_name end,
      preferred_name = case when _profile ? 'preferred_name' then _profile ->> 'preferred_name' else preferred_name end,
      title = case when _profile ? 'title' then _profile ->> 'title' else title end,
      suffix = case when _profile ? 'suffix' then _profile ->> 'suffix' else suffix end,
      gender = case when _profile ? 'gender' then _profile ->> 'gender' else gender end,
      phone_mobile = case when _profile ? 'phone_mobile' then _profile ->> 'phone_mobile' else phone_mobile end,
      phone_work = case when _profile ? 'phone_work' then _profile ->> 'phone_work' else phone_work end,
      birth_month = case when _profile ? 'birth_month' then (_profile ->> 'birth_month')::smallint else birth_month end,
      birth_day = case when _profile ? 'birth_day' then (_profile ->> 'birth_day')::smallint else birth_day end,
      birth_year = case when _profile ? 'birth_year' then (_profile ->> 'birth_year')::smallint else birth_year end,
      avatar_url = case when _profile ? 'avatar_url' then _profile ->> 'avatar_url' else avatar_url end
    where id = _profile_id and org_id = _org_id;
  end if;

  if _household <> '{}'::jsonb then
    update public.family_units set
      anniversary_month = (_household ->> 'anniversary_month')::smallint,
      anniversary_day = (_household ->> 'anniversary_day')::smallint,
      anniversary_year = (_household ->> 'anniversary_year')::smallint
    where id = _family.id and org_id = _org_id;
  end if;

  if _grade <> '{}'::jsonb and _member.id is not null then
    update public.family_members set graduation_year = (_grade ->> 'graduation_year')::smallint
     where id = _member.id and org_id = _org_id;
  end if;

  if _anniversary is not null then
    insert into public.records_household_anniversary (org_id, family_id, connection_id, state, church_value, updated_at)
    select _org_id, _family.id, l.connection_id, _anniversary ->> 'state', _anniversary -> 'church_value', now()
      from public.records_person_links l
     where l.org_id = _org_id and l.profile_id = _profile_id
    on conflict (org_id, family_id) do update
      set state = case when public.records_household_anniversary.state = 'records' then excluded.state
                       else public.records_household_anniversary.state end,
          church_value = excluded.church_value,
          updated_at = excluded.updated_at
      where (public.records_household_anniversary.state, public.records_household_anniversary.church_value)
            is distinct from (excluded.state, excluded.church_value);
  end if;

  insert into public.records_field_values (org_id, profile_id, field, state, church_value, updated_at)
  select _org_id, _profile_id, v.field, v.state, v.church_value, now()
    from jsonb_to_recordset(coalesce(_values, '[]'::jsonb)) as v(field text, state text, church_value jsonb)
   where v.field <> 'anniversary'
  on conflict (org_id, profile_id, field) do update
    set state = excluded.state, church_value = excluded.church_value, updated_at = excluded.updated_at
    where (public.records_field_values.state, public.records_field_values.church_value)
          is distinct from (excluded.state, excluded.church_value);

  insert into public.records_person_state (org_id, profile_id, copied_at, notice_filled_at)
  values (_org_id, _profile_id, now(), case when cardinality(_filled) > 0 then now() end)
  on conflict (org_id, profile_id) do update
    set copied_at = excluded.copied_at,
        notice_filled_at = case
          when cardinality(_filled) > 0 and public.records_person_state.notice_seen_at is null
            then coalesce(public.records_person_state.notice_filled_at, excluded.notice_filled_at)
          else public.records_person_state.notice_filled_at
        end;

  return 'applied';
end;
$$;


ALTER FUNCTION "public"."records_apply_copy"("_org_id" "uuid", "_profile_id" "uuid", "_expected" "jsonb", "_profile" "jsonb", "_household" "jsonb", "_grade" "jsonb", "_values" "jsonb", "_filled" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_apply_household_copy"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_expected" "jsonb", "_household" "jsonb", "_values" "jsonb") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _family public.family_units%rowtype;
  _key text;
begin
  select * into _family from public.family_units
   where id = _family_id and org_id = _org_id
     for update;
  if not found then
    return 'gone';
  end if;
  -- Locked, and the refresh's own connection, so a replaced connection's run can't write.
  perform 1 from public.records_household_links
   where org_id = _org_id and family_id = _family_id and connection_id = _connection_id
     and external_family_id = _expected ->> 'family'
     for share;
  if not found then
    return 'unlinked';
  end if;

  for _key in select jsonb_object_keys(coalesce(_expected -> 'household', '{}'::jsonb)) loop
    if public.records_pick(to_jsonb(_family), array[_key]) <> public.records_pick(_expected -> 'household', array[_key]) then
      return 'stale';
    end if;
  end loop;
  for _key in select jsonb_object_keys(coalesce(_expected -> 'states', '{}'::jsonb)) loop
    if (select v.state from public.records_household_values v
         where v.org_id = _org_id and v.family_id = _family_id and v.field = _key)
       is distinct from (_expected -> 'states' ->> _key) then
      return 'stale';
    end if;
  end loop;

  if _household <> '{}'::jsonb then
    update public.family_units set
      address_line1 = case when _household ? 'address_line1' then _household ->> 'address_line1' else address_line1 end,
      address_line2 = case when _household ? 'address_line2' then _household ->> 'address_line2' else address_line2 end,
      city = case when _household ? 'city' then _household ->> 'city' else city end,
      state = case when _household ? 'state' then _household ->> 'state' else state end,
      postal_code = case when _household ? 'postal_code' then _household ->> 'postal_code' else postal_code end,
      phone_home = case when _household ? 'phone_home' then _household ->> 'phone_home' else phone_home end
    where id = _family_id and org_id = _org_id;
  end if;

  insert into public.records_household_values (org_id, family_id, field, state, church_value, updated_at)
  select _org_id, _family_id, v.field, v.state, v.church_value, now()
    from jsonb_to_recordset(coalesce(_values, '[]'::jsonb)) as v(field text, state text, church_value jsonb)
  on conflict (org_id, family_id, field) do update
    set state = excluded.state, church_value = excluded.church_value, updated_at = excluded.updated_at
    where (public.records_household_values.state, public.records_household_values.church_value)
          is distinct from (excluded.state, excluded.church_value);
  return 'applied';
end;
$$;


ALTER FUNCTION "public"."records_apply_household_copy"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_expected" "jsonb", "_household" "jsonb", "_values" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_confirm_household"("_org_id" "uuid", "_suggestion_id" "uuid", "_confirmed_by" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _s public.records_household_suggestions%rowtype;
  _running timestamptz;
  _target uuid;
  _ids uuid[];
begin
  insert into public.records_refresh_state (org_id, connection_id)
  select org_id, connection_id from public.records_connections where org_id = _org_id
  on conflict (org_id) do nothing;
  select running_since into _running from public.records_refresh_state
   where org_id = _org_id
     for update;
  if _running is not null and _running > now() - interval '15 minutes' then
    return 'busy';
  end if;

  select * into _s from public.records_household_suggestions
   where id = _suggestion_id and org_id = _org_id
     for update;
  if not found then
    return 'gone';
  end if;

  _ids := array(select (p ->> 'profile_id')::uuid from jsonb_array_elements(_s.people) as p);
  perform 1 from public.profiles where org_id = _org_id
     and (id = any (_ids) or id in (select (b ->> 'profile_id')::uuid from jsonb_array_elements(_s.basis) as b))
   order by id for update;
  -- Locked so none of the links the suggestion rests on can end or change before it is written.
  perform 1 from public.records_person_links
   where org_id = _org_id and connection_id = _s.connection_id
     and profile_id in (select (b ->> 'profile_id')::uuid from jsonb_array_elements(_s.basis) as b)
   order by profile_id for update;
  if exists (
    select 1 from jsonb_array_elements(_s.basis) as b
     where not exists (
       select 1 from public.profiles pr
         join public.records_person_links l
           on l.org_id = pr.org_id and l.profile_id = pr.id and l.connection_id = _s.connection_id
        where pr.id = (b ->> 'profile_id')::uuid
          and pr.org_id = _org_id
          and pr.role in ('member', 'admin')
          and l.external_person_id = b ->> 'external_person_id'
          and pr.family_id is not distinct from (b ->> 'family_id')::uuid
     )
  ) then
    return 'stale';
  end if;
  if exists (
    select 1 from jsonb_array_elements(_s.people) as p
     where not exists (
       select 1 from public.profiles pr
         join public.records_person_links l
           on l.org_id = pr.org_id and l.profile_id = pr.id and l.connection_id = _s.connection_id
        where pr.id = (p ->> 'profile_id')::uuid
          and pr.org_id = _org_id
          and pr.role in ('member', 'admin')
          and pr.family_id is not distinct from (p ->> 'from_family_id')::uuid
          and pr.relationship is not distinct from p ->> 'from_relationship'
     )
  ) then
    return 'stale';
  end if;

  if exists (
    select 1 from public.records_household_links
     where org_id = _org_id and connection_id = _s.connection_id
       and external_family_id = _s.external_family_id
       and family_id is distinct from _s.target_family_id
  ) then
    return 'stale';
  end if;

  _target := _s.target_family_id;
  if _target is not null then
    perform 1 from public.family_units where id = _target and org_id = _org_id for update;
    if not found then
      return 'stale';
    end if;
    if exists (
      select 1 from public.records_household_links
       where org_id = _org_id and family_id = _target
         and (connection_id <> _s.connection_id or external_family_id <> _s.external_family_id)
    ) then
      return 'stale';
    end if;
    if exists (
      select 1 from public.profiles o
       where o.org_id = _org_id and o.family_id = _target
         and not (o.id = any (_ids))
         and o.relationship in (
           select p ->> 'relationship' from jsonb_array_elements(_s.people) as p
            where p ->> 'relationship' in ('primary', 'spouse')
         )
    ) then
      return 'stale';
    end if;
  else
    insert into public.family_units (org_id, family_name)
    values (_org_id, _s.family_name)
    returning id into _target;
  end if;

  -- A mover's anniversary source is their old household's. Kept, it would make
  -- the full copy below treat the new household's date as the church's and
  -- replace it; without it the copy is a first fill, which keeps an entered date.
  delete from public.records_field_values v
   using public.profiles pr
   where v.org_id = _org_id and v.field = 'anniversary' and v.profile_id = any (_ids)
     and pr.id = v.profile_id and pr.org_id = _org_id
     and pr.family_id is distinct from _target;

  update public.profiles pr
     set family_id = _target, relationship = p.relationship
    from jsonb_to_recordset(_s.people) as p(profile_id uuid, relationship text)
   where pr.id = p.profile_id and pr.org_id = _org_id;

  update public.records_person_state set copied_at = null
   where org_id = _org_id and profile_id = any (_ids) and copied_at is not null;

  insert into public.records_household_links (org_id, family_id, connection_id, external_family_id, confirmed_by)
  values (_org_id, _target, _s.connection_id, _s.external_family_id, _confirmed_by)
  on conflict (org_id, family_id) do nothing;

  delete from public.records_household_suggestions where id = _s.id and org_id = _org_id;
  return 'confirmed';
end;
$$;


ALTER FUNCTION "public"."records_confirm_household"("_org_id" "uuid", "_suggestion_id" "uuid", "_confirmed_by" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_confirm_household"("_org_id" "uuid", "_suggestion_id" "uuid", "_confirmed_by" "uuid") IS 'A church admin''s confirmation of one household suggestion, all or nothing; service key only.';



CREATE OR REPLACE FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me public.profiles%rowtype;
begin
  select * into _me from public.profiles
   where id = auth.uid() and org_id = public.app_current_org_id()
     for update;
  if not found or _me.role not in ('member', 'admin') or _me.relationship not in ('primary', 'spouse')
     or _me.family_id is null
     or not exists (select 1 from public.records_org_settings where org_id = _me.org_id and suggest_children) then
    raise exception 'records_dismiss_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;
  update public.records_child_suggestions
     set state = 'dismissed', decided_by = _me.id, decided_at = now(),
         first_name = null, last_name = null, birth_month = null, birth_day = null, graduation_year = null,
         photo = null, updated_at = now()
   where id = _suggestion_id and org_id = _me.org_id and family_id = _me.family_id and state = 'open';
  if not found then
    raise exception 'records_dismiss_suggested_child: no such suggestion' using errcode = 'RC001';
  end if;
end;
$$;


ALTER FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") IS 'A household''s primary or spouse dismisses a suggested child, who is never suggested again. Org and household from auth.uid()''s profile.';



CREATE OR REPLACE FUNCTION "public"."records_edit_state"("_new" "jsonb", "_church_value" "jsonb", "_columns" "text"[]) RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select case
    when public.records_is_empty(public.records_pick(_new, _columns)) then 'cleared'
    when public.records_pick(_new, _columns) = public.records_pick(_church_value, _columns) then 'records'
    else 'changed'
  end;
$$;


ALTER FUNCTION "public"."records_edit_state"("_new" "jsonb", "_church_value" "jsonb", "_columns" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_field_columns"("_field" "text") RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select case _field
    when 'name' then array['first_name', 'last_name']
    when 'preferred_name' then array['preferred_name']
    when 'suffix' then array['suffix']
    when 'title' then array['title']
    when 'gender' then array['gender']
    when 'phone_mobile' then array['phone_mobile']
    when 'phone_work' then array['phone_work']
    when 'birthday' then array['birth_month', 'birth_day', 'birth_year']
    when 'anniversary' then array['anniversary_month', 'anniversary_day', 'anniversary_year']
    when 'photo' then array['avatar_url']
    when 'grade' then array['graduation_year']
  end;
$$;


ALTER FUNCTION "public"."records_field_columns"("_field" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_grade_member_edit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _mode text;
  _source public.records_field_values%rowtype;
  _columns text[] := public.records_field_columns('grade');
  _connection uuid;
begin
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated')
     or old.claimed_profile_id is null
     or public.records_pick(to_jsonb(new), _columns) = public.records_pick(to_jsonb(old), _columns) then
    return new;
  end if;
  -- The copy owns only the person's lowest-id claimed row, as records_apply_copy() picks it.
  if exists (
    select 1 from public.family_members m
     where m.claimed_profile_id = old.claimed_profile_id and m.org_id = old.org_id and m.id < old.id
  ) then
    return new;
  end if;
  select c.connection_id into _connection from public.records_connections c where c.org_id = old.org_id;
  if _connection is null then
    return new;
  end if;
  perform public.records_person_lock(old.org_id, old.claimed_profile_id);
  select s.mode into _mode from public.records_field_settings s where s.org_id = old.org_id and s.field = 'grade';
  if not exists (
    select 1 from public.records_person_links l
     where l.org_id = old.org_id and l.profile_id = old.claimed_profile_id
  ) then
    if _mode is distinct from 'locked' then
      if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
        insert into public.records_pending_person_clears (org_id, profile_id, field, connection_id)
        values (old.org_id, old.claimed_profile_id, 'grade', _connection)
        on conflict (org_id, profile_id, field) do nothing;
      else
        delete from public.records_pending_person_clears
         where org_id = old.org_id and profile_id = old.claimed_profile_id and field = 'grade';
      end if;
    end if;
    return new;
  end if;
  select * into _source from public.records_field_values v
   where v.org_id = old.org_id and v.profile_id = old.claimed_profile_id and v.field = 'grade';
  if _mode = 'locked' then
    if _source.field is not null then
      new := jsonb_populate_record(new, public.records_pick(to_jsonb(old), _columns));
    end if;
    return new;
  end if;
  if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
    insert into public.records_field_values (org_id, profile_id, field, state)
    values (old.org_id, old.claimed_profile_id, 'grade', 'cleared')
    on conflict (org_id, profile_id, field) do update
      set state = 'cleared', updated_at = now()
      where public.records_field_values.state <> 'cleared';
  elsif _source.field is not null then
    update public.records_field_values
       set state = public.records_edit_state(to_jsonb(new), _source.church_value, _columns), updated_at = now()
     where org_id = old.org_id and profile_id = old.claimed_profile_id and field = 'grade';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_grade_member_edit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_household_changed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.records_person_state set copied_at = null
   where org_id = new.org_id and profile_id = new.id and copied_at is not null;
  return null;
end;
$$;


ALTER FUNCTION "public"."records_household_changed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_household_member_edit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _columns text[] := public.records_field_columns('anniversary');
  _connection uuid;
begin
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.records_pick(to_jsonb(new), _columns) = public.records_pick(to_jsonb(old), _columns) then
    return new;
  end if;
  if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
    select c.connection_id into _connection from public.records_connections c where c.org_id = old.org_id;
    if _connection is not null then
      insert into public.records_household_anniversary (org_id, family_id, connection_id, state)
      values (old.org_id, old.id, _connection, 'cleared')
      on conflict (org_id, family_id) do update
        set state = 'cleared', updated_at = now()
        where public.records_household_anniversary.state <> 'cleared';
    end if;
    return new;
  end if;
  update public.records_household_anniversary h
     set state = public.records_edit_state(to_jsonb(new), h.church_value, _columns), updated_at = now()
   where h.org_id = old.org_id and h.family_id = old.id
     and h.state <> public.records_edit_state(to_jsonb(new), h.church_value, _columns);
  return new;
end;
$$;


ALTER FUNCTION "public"."records_household_member_edit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_household_value_edit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _field text;
  _columns text[];
  _source public.records_household_values%rowtype;
  _state text;
  _connection uuid;
  _linked boolean;
begin
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated') then
    return new;
  end if;
  select c.connection_id into _connection from public.records_connections c where c.org_id = old.org_id;
  if _connection is null then
    return new;
  end if;
  _linked := exists (
    select 1 from public.records_household_links k where k.org_id = old.org_id and k.family_id = old.id
  );
  foreach _field in array array['address', 'phone_home'] loop
    _columns := case _field
      when 'address' then array['address_line1', 'address_line2', 'city', 'state', 'postal_code']
      else array['phone_home']
    end;
    continue when public.records_pick(to_jsonb(new), _columns) = public.records_pick(to_jsonb(old), _columns);
    if not _linked then
      if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
        insert into public.records_pending_household_clears (org_id, family_id, field, connection_id)
        values (old.org_id, old.id, _field, _connection)
        on conflict (org_id, family_id, field) do nothing;
      else
        delete from public.records_pending_household_clears
         where org_id = old.org_id and family_id = old.id and field = _field;
      end if;
      continue;
    end if;
    select * into _source from public.records_household_values v
     where v.org_id = old.org_id and v.family_id = old.id and v.field = _field;
    if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
      insert into public.records_household_values (org_id, family_id, field, state)
      values (old.org_id, old.id, _field, 'cleared')
      on conflict (org_id, family_id, field) do update
        set state = 'cleared', updated_at = now()
        where public.records_household_values.state <> 'cleared';
    elsif _source.field is not null then
      _state := public.records_edit_state(to_jsonb(new), _source.church_value, _columns);
      update public.records_household_values
         set state = _state, updated_at = now()
       where org_id = old.org_id and family_id = old.id and field = _field and state <> _state;
    end if;
  end loop;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_household_value_edit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_accept"("_org_id" "uuid", "_profile_id" "uuid") RETURNS "uuid"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _setting uuid;
  _accept uuid := gen_random_uuid();
begin
  select setting_id into _setting from public.records_intake_settings where org_id = _org_id for share;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.records_person_links where org_id = _org_id and profile_id = _profile_id) then
    return null;
  end if;
  insert into public.records_intake_requests (org_id, profile_id, state, setting_id, accept_id)
  values (_org_id, _profile_id, 'consented', _setting, _accept)
  on conflict (org_id, profile_id) do update
    set state = 'consented', setting_id = _setting, accept_id = _accept, consented_at = now()
    where public.records_intake_requests.state in ('consented', 'withdrawn');
  if not found then
    return null;
  end if;
  return _accept;
end;
$$;


ALTER FUNCTION "public"."records_intake_accept"("_org_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_claim"("_org_id" "uuid", "_profile_id" "uuid", "_accept_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _setting uuid;
  _claimed integer;
begin
  select setting_id into _setting from public.records_intake_settings where org_id = _org_id for share;
  if not found then
    return 'off';
  end if;
  if exists (select 1 from public.records_person_links where org_id = _org_id and profile_id = _profile_id) then
    return 'linked';
  end if;
  update public.records_intake_requests
    set state = 'sending', claimed_at = now()
    where org_id = _org_id and profile_id = _profile_id
      and state = 'consented' and accept_id = _accept_id and setting_id = _setting;
  get diagnostics _claimed = row_count;
  return case when _claimed = 1 then 'claimed' else 'stale' end;
end;
$$;


ALTER FUNCTION "public"."records_intake_claim"("_org_id" "uuid", "_profile_id" "uuid", "_accept_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_consent"("_org_id" "uuid", "_profile_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _setting uuid;
begin
  select setting_id into _setting from public.records_intake_settings where org_id = _org_id for share;
  if not found then
    return 'off';
  end if;
  if exists (select 1 from public.records_person_links where org_id = _org_id and profile_id = _profile_id) then
    return 'linked';
  end if;
  insert into public.records_intake_requests (org_id, profile_id, state, setting_id)
  values (_org_id, _profile_id, 'consented', _setting)
  on conflict (org_id, profile_id) do nothing;
  return 'saved';
end;
$$;


ALTER FUNCTION "public"."records_intake_consent"("_org_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_consent_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform public.records_person_lock(new.org_id, new.profile_id);
  if exists (
    select 1 from public.records_person_links where org_id = new.org_id and profile_id = new.profile_id
  ) then
    return null;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_intake_consent_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_link_cleanup"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  delete from public.records_intake_requests
   where org_id = new.org_id and profile_id = new.profile_id and state = 'consented';
  return null;
end;
$$;


ALTER FUNCTION "public"."records_intake_link_cleanup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_settings_cleanup"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  delete from public.records_intake_requests where org_id = old.org_id and state = 'consented';
  return old;
end;
$$;


ALTER FUNCTION "public"."records_intake_settings_cleanup"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_intake_withdraw"("_org_id" "uuid", "_profile_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  insert into public.records_intake_requests (org_id, profile_id, state)
  values (_org_id, _profile_id, 'withdrawn')
  on conflict (org_id, profile_id) do update
    set state = 'withdrawn', setting_id = null, accept_id = null, consented_at = now()
    where public.records_intake_requests.state in ('consented', 'withdrawn');
  return case when found then 'withdrawn' else 'too_late' end;
end;
$$;


ALTER FUNCTION "public"."records_intake_withdraw"("_org_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_is_empty"("_value" "jsonb") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select not exists (select 1 from jsonb_each(_value) as e where e.value <> 'null'::jsonb);
$$;


ALTER FUNCTION "public"."records_is_empty"("_value" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_live_anniversary_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if (new.state = 'records' or new.church_value <> '{}'::jsonb)
     and exists (select 1 from public.records_org_settings s where s.org_id = new.org_id and s.mode = 'live') then
    raise exception 'live mode stores no anniversary from the church''s records' using errcode = 'RC002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_live_anniversary_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_live_anniversary_households"("_org_id" "uuid") RETURNS TABLE("family_id" "uuid")
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select h.family_id
    from public.records_household_anniversary h
   where h.org_id = _org_id and h.state = 'records'
     and public.records_anniversary_connection(_org_id, h.family_id) is not null;
$$;


ALTER FUNCTION "public"."records_live_anniversary_households"("_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_live_child_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if (new.birth_month is not null or new.birth_day is not null or new.graduation_year is not null)
     and exists (select 1 from public.records_org_settings s where s.org_id = new.org_id and s.mode = 'live') then
    raise exception 'live mode stores no child''s birthday or grade from the church''s records' using errcode = 'RC002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_live_child_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_live_copied_count"("_org_id" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select (
    (select count(*) from public.records_field_values v
       join public.profiles p on p.id = v.profile_id and p.org_id = v.org_id
      where v.org_id = _org_id and v.field = 'birthday' and v.state = 'records'
        and (p.birth_month is not null or p.birth_day is not null or p.birth_year is not null))
  + (select count(*) from public.records_field_values v
       join public.family_members m on m.id = (
         select m2.id from public.family_members m2
          where m2.claimed_profile_id = v.profile_id and m2.org_id = v.org_id
          order by m2.id limit 1)
      where v.org_id = _org_id and v.field = 'grade' and v.state = 'records' and m.graduation_year is not null)
  + (select count(*) from public.family_units f
      where f.org_id = _org_id
        and (f.anniversary_month is not null or f.anniversary_day is not null or f.anniversary_year is not null)
        and f.id in (select h.family_id from public.records_live_anniversary_households(_org_id) h))
  + (select count(*) from public.records_household_values v
       join public.family_units f on f.id = v.family_id and f.org_id = v.org_id
      where v.org_id = _org_id and v.field = 'address' and v.state = 'records'
        and (f.address_line1 is not null or f.address_line2 is not null or f.city is not null
             or f.state is not null or f.postal_code is not null))
  + (select count(*) filter (where s.birth_month is not null) + count(*) filter (where s.graduation_year is not null)
       from public.records_child_suggestions s
      where s.org_id = _org_id and s.state = 'open')
  )::integer;
$$;


ALTER FUNCTION "public"."records_live_copied_count"("_org_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_live_copied_count"("_org_id" "uuid") IS 'How many details from the church''s records Copy -> Live would remove. Service key only.';



CREATE OR REPLACE FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me public.profiles%rowtype;
  _connection uuid;
begin
  select * into _me from public.profiles
   where id = auth.uid() and org_id = public.app_current_org_id();
  if not found or _me.role not in ('member', 'admin')
     or not exists (select 1 from public.records_org_settings where org_id = _me.org_id and mode = 'live') then
    raise exception 'records_live_hide: not allowed' using errcode = 'RC001';
  end if;

  if _field = 'birthday' then
    if not exists (select 1 from public.records_person_links where org_id = _me.org_id and profile_id = _me.id) then
      raise exception 'records_live_hide: not allowed' using errcode = 'RC001';
    end if;
    if _hidden then
      insert into public.records_field_values (org_id, profile_id, field, state)
      values (_me.org_id, _me.id, 'birthday', 'cleared')
      on conflict (org_id, profile_id, field) do nothing;
    else
      delete from public.records_field_values
       where org_id = _me.org_id and profile_id = _me.id and field = 'birthday' and state = 'cleared';
    end if;
    return;
  end if;

  if _field not in ('anniversary', 'address') or _me.family_id is null
     or _me.relationship not in ('primary', 'spouse') then
    raise exception 'records_live_hide: not allowed' using errcode = 'RC001';
  end if;

  if _field = 'address' then
    if not exists (
      select 1 from public.records_household_links where org_id = _me.org_id and family_id = _me.family_id
    ) then
      raise exception 'records_live_hide: not allowed' using errcode = 'RC001';
    end if;
    if _hidden then
      insert into public.records_household_values (org_id, family_id, field, state)
      values (_me.org_id, _me.family_id, 'address', 'cleared')
      on conflict (org_id, family_id, field) do nothing;
    else
      delete from public.records_household_values
       where org_id = _me.org_id and family_id = _me.family_id and field = 'address' and state = 'cleared';
    end if;
    return;
  end if;

  _connection := public.records_anniversary_connection(_me.org_id, _me.family_id);
  if _connection is null and not exists (
    select 1 from public.records_household_anniversary
     where org_id = _me.org_id and family_id = _me.family_id
  ) then
    raise exception 'records_live_hide: not allowed' using errcode = 'RC001';
  end if;
  if not _hidden then
    delete from public.records_household_anniversary
     where org_id = _me.org_id and family_id = _me.family_id and state = 'cleared';
  elsif _connection is not null then
    insert into public.records_household_anniversary (org_id, family_id, connection_id, state)
    values (_me.org_id, _me.family_id, _connection, 'cleared')
    on conflict (org_id, family_id) do nothing;
  end if;
end;
$$;


ALTER FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) IS 'A member hides, or shows again, their own birthday or, as the household''s primary or spouse, its anniversary or address shown live from the church''s records. Org and person from auth.uid()''s profile.';



CREATE OR REPLACE FUNCTION "public"."records_live_only_field"("_field" "text") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select _field in ('birthday', 'anniversary', 'grade', 'address');
$$;


ALTER FUNCTION "public"."records_live_only_field"("_field" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_live_value_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if public.records_live_only_field(new.field)
     and (new.state = 'records' or new.church_value <> '{}'::jsonb)
     and exists (select 1 from public.records_org_settings s where s.org_id = new.org_id and s.mode = 'live') then
    raise exception 'live mode stores no % from the church''s records', new.field using errcode = 'RC002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_live_value_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_pending_clears_carry"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if tg_table_name = 'records_person_links' then
    insert into public.records_field_values (org_id, profile_id, field, state)
    select c.org_id, c.profile_id, c.field, 'cleared'
      from public.records_pending_person_clears c
     where c.org_id = new.org_id and c.profile_id = new.profile_id
    on conflict (org_id, profile_id, field) do nothing;
    delete from public.records_pending_person_clears
     where org_id = new.org_id and profile_id = new.profile_id;
  else
    insert into public.records_household_values (org_id, family_id, field, state)
    select c.org_id, c.family_id, c.field, 'cleared'
      from public.records_pending_household_clears c
     where c.org_id = new.org_id and c.family_id = new.family_id
    on conflict (org_id, family_id, field) do nothing;
    delete from public.records_pending_household_clears
     where org_id = new.org_id and family_id = new.family_id;
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."records_pending_clears_carry"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_person_link_lock"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform public.records_person_lock(new.org_id, new.profile_id);
  return new;
end;
$$;


ALTER FUNCTION "public"."records_person_link_lock"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_person_lock"("_org_id" "uuid", "_profile_id" "uuid") RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('public.records_person_links:person'),
    pg_catalog.hashtext(_org_id::text || ':' || _profile_id::text));
$$;


ALTER FUNCTION "public"."records_person_lock"("_org_id" "uuid", "_profile_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_person_unlinked_keep_clears"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  perform public.records_person_lock(old.org_id, old.profile_id);
  if not exists (
       select 1 from public.records_connections
        where org_id = old.org_id and connection_id = old.connection_id)
     or not exists (
       select 1 from public.profiles where id = old.profile_id and org_id = old.org_id) then
    return old;
  end if;
  insert into public.records_pending_person_clears (org_id, profile_id, field, connection_id)
  select v.org_id, v.profile_id, v.field, old.connection_id
    from public.records_field_values v
   where v.org_id = old.org_id and v.profile_id = old.profile_id
     and v.state = 'cleared' and v.field <> 'anniversary'
  on conflict (org_id, profile_id, field) do nothing;
  return old;
end;
$$;


ALTER FUNCTION "public"."records_person_unlinked_keep_clears"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_pick"("_row" "jsonb", "_columns" "text"[]) RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select coalesce(
    jsonb_object_agg(c, case when _row -> c is null or _row -> c = '""'::jsonb then 'null'::jsonb else _row -> c end),
    '{}'::jsonb
  )
  from unnest(_columns) as c;
$$;


ALTER FUNCTION "public"."records_pick"("_row" "jsonb", "_columns" "text"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_profile_member_edit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _field text;
  _columns text[];
  _restore jsonb := '{}'::jsonb;
  _mode text;
  _source public.records_field_values%rowtype;
  _state text;
  _connection uuid;
  _linked boolean;
begin
  if coalesce(current_setting('role', true), '') not in ('anon', 'authenticated') then
    return new;
  end if;
  select c.connection_id into _connection from public.records_connections c where c.org_id = old.org_id;
  if _connection is null then
    return new;
  end if;
  perform public.records_person_lock(old.org_id, old.id);
  _linked := exists (
    select 1 from public.records_person_links l where l.org_id = old.org_id and l.profile_id = old.id
  );
  foreach _field in array array['name', 'preferred_name', 'suffix', 'title', 'gender', 'phone_mobile', 'phone_work', 'birthday', 'photo'] loop
    _columns := public.records_field_columns(_field);
    continue when public.records_pick(to_jsonb(new), _columns) = public.records_pick(to_jsonb(old), _columns);
    select s.mode into _mode from public.records_field_settings s where s.org_id = old.org_id and s.field = _field;
    if not _linked then
      continue when _mode = 'locked';
      if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
        insert into public.records_pending_person_clears (org_id, profile_id, field, connection_id)
        values (old.org_id, old.id, _field, _connection)
        on conflict (org_id, profile_id, field) do nothing;
      else
        delete from public.records_pending_person_clears
         where org_id = old.org_id and profile_id = old.id and field = _field;
      end if;
      continue;
    end if;
    select * into _source from public.records_field_values v
     where v.org_id = old.org_id and v.profile_id = old.id and v.field = _field;
    if _mode = 'locked' then
      if _source.field is not null then
        _restore := _restore || public.records_pick(to_jsonb(old), _columns);
      end if;
      continue;
    end if;
    if public.records_is_empty(public.records_pick(to_jsonb(new), _columns)) then
      insert into public.records_field_values (org_id, profile_id, field, state)
      values (old.org_id, old.id, _field, 'cleared')
      on conflict (org_id, profile_id, field) do update
        set state = 'cleared', updated_at = now()
        where public.records_field_values.state <> 'cleared';
    elsif _source.field is not null then
      _state := public.records_edit_state(to_jsonb(new), _source.church_value, _columns);
      update public.records_field_values
         set state = _state, updated_at = now()
       where org_id = old.org_id and profile_id = old.id and field = _field and state <> _state;
    end if;
  end loop;
  if _restore <> '{}'::jsonb then
    new := jsonb_populate_record(new, _restore);
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."records_profile_member_edit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_replace_household_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_suggestions" "jsonb") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _count integer;
begin
  perform 1 from public.family_units f
   where f.org_id = _org_id
     and f.id in (
       select t.target_family_id from public.records_household_suggestions t
        where t.org_id = _org_id and t.connection_id = _connection_id and t.target_family_id is not null
       union
       select (e ->> 'target_family_id')::uuid
         from jsonb_array_elements(coalesce(_suggestions, '[]'::jsonb)) as e
        where e ->> 'target_family_id' is not null
     )
   order by f.id
     for key share;
  delete from public.records_household_suggestions
   where org_id = _org_id and connection_id = _connection_id;
  insert into public.records_household_suggestions
    (org_id, connection_id, external_family_id, target_family_id, family_name, people, basis, ready)
  select _org_id, _connection_id, s.external_family_id, s.target_family_id, s.family_name, s.people,
         coalesce(s.basis, '[]'::jsonb), s.ready
    from jsonb_to_recordset(coalesce(_suggestions, '[]'::jsonb))
      as s(external_family_id text, target_family_id uuid, family_name text, people jsonb, basis jsonb, ready boolean)
   where s.target_family_id is null
      or exists (
        select 1 from public.family_units f where f.id = s.target_family_id and f.org_id = _org_id
           for key share
      );
  get diagnostics _count = row_count;
  return _count;
end;
$$;


ALTER FUNCTION "public"."records_replace_household_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_suggestions" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_save_children_setting"("_org_id" "uuid", "_on" boolean, "_updated_by" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _running timestamptz;
begin
  insert into public.records_refresh_state (org_id, connection_id)
  select org_id, connection_id from public.records_connections where org_id = _org_id
  on conflict (org_id) do nothing;
  select running_since into _running from public.records_refresh_state
   where org_id = _org_id
     for update;
  if _running is not null and _running > now() - interval '15 minutes' then
    return 'busy';
  end if;

  insert into public.records_org_settings (org_id, suggest_children, updated_by, updated_at)
  values (_org_id, _on, _updated_by, now())
  on conflict (org_id) do update
    set suggest_children = excluded.suggest_children, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  if not _on then
    delete from public.records_child_suggestions where org_id = _org_id and state = 'open';
    update public.records_child_suggestions set photo = null, updated_at = now()
     where org_id = _org_id and photo is not null;
  end if;
  return 'saved';
end;
$$;


ALTER FUNCTION "public"."records_save_children_setting"("_org_id" "uuid", "_on" boolean, "_updated_by" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_save_connection"("_org_id" "uuid", "_provider" "text", "_base_url" "text", "_key_ciphertext" "text", "_key_hint" "text", "_connected_by" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _existing public.records_connections%rowtype;
begin
  select * into _existing
    from public.records_connections
   where org_id = _org_id
     for update;

  if found and _existing.provider = _provider and _existing.base_url = _base_url then
    update public.records_connections
       set key_ciphertext = _key_ciphertext,
           key_hint = _key_hint,
           connected_by = _connected_by,
           connected_at = now()
     where org_id = _org_id;
    return;
  end if;

  if found then
    delete from public.records_connections where org_id = _org_id;
  end if;

  insert into public.records_connections (org_id, provider, base_url, key_ciphertext, key_hint, connected_by)
  values (_org_id, _provider, _base_url, _key_ciphertext, _key_hint, _connected_by);
end;
$$;


ALTER FUNCTION "public"."records_save_connection"("_org_id" "uuid", "_provider" "text", "_base_url" "text", "_key_ciphertext" "text", "_key_hint" "text", "_connected_by" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_save_field_settings"("_org_id" "uuid", "_settings" "jsonb", "_updated_by" "uuid") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _before jsonb;
  _after jsonb;
  _running timestamptz;
begin
  -- Before a church's first refresh there is no row to lock, so one is made.
  insert into public.records_refresh_state (org_id, connection_id)
  select org_id, connection_id from public.records_connections where org_id = _org_id
  on conflict (org_id) do nothing;
  select running_since into _running from public.records_refresh_state
   where org_id = _org_id
     for update;
  if _running is not null and _running > now() - interval '15 minutes' then
    return 'busy';
  end if;

  select coalesce(jsonb_object_agg(field, mode), '{}'::jsonb) into _before
    from public.records_field_settings where org_id = _org_id;

  delete from public.records_field_settings
   where org_id = _org_id and not (_settings ? field);

  insert into public.records_field_settings (org_id, field, mode, updated_by, updated_at)
  select _org_id, s.key, s.value #>> '{}', _updated_by, now()
    from jsonb_each(_settings) as s
  on conflict (org_id, field) do update
    set mode = excluded.mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where public.records_field_settings.mode is distinct from excluded.mode;

  select coalesce(jsonb_object_agg(field, mode), '{}'::jsonb) into _after
    from public.records_field_settings where org_id = _org_id;
  if _after = _before then
    return 'saved';
  end if;

  -- Delete before forgetting: a member's edit can turn a source 'cleared'
  -- without this lock, and the forget's later snapshot then still sees it.
  delete from public.records_field_values v
   where v.org_id = _org_id and v.state <> 'cleared'
     and not (_after ? (case v.field when 'preferred_name' then 'name' else v.field end));
  update public.records_field_values v set church_value = '{}'::jsonb, updated_at = now()
   where v.org_id = _org_id and v.state = 'cleared' and v.church_value <> '{}'::jsonb
     and not (_after ? (case v.field when 'preferred_name' then 'name' else v.field end));

  delete from public.records_household_values v
   where v.org_id = _org_id and v.state <> 'cleared' and not (_after ? v.field);
  update public.records_household_values v set church_value = '{}'::jsonb, updated_at = now()
   where v.org_id = _org_id and v.state = 'cleared' and v.church_value <> '{}'::jsonb
     and not (_after ? v.field);

  if not (_after ? 'anniversary') then
    delete from public.records_household_anniversary h
     where h.org_id = _org_id and h.state <> 'cleared';
    update public.records_household_anniversary h set church_value = '{}'::jsonb, updated_at = now()
     where h.org_id = _org_id and h.state = 'cleared' and h.church_value <> '{}'::jsonb;
  end if;

  update public.records_person_state set copied_at = null
   where org_id = _org_id and copied_at is not null;
  return 'saved';
end;
$$;


ALTER FUNCTION "public"."records_save_field_settings"("_org_id" "uuid", "_settings" "jsonb", "_updated_by" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."records_save_mode"("_org_id" "uuid", "_mode" "text", "_updated_by" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _running timestamptz;
  _before text;
  _removed integer := 0;
begin
  if _mode not in ('copy', 'live') then
    raise exception 'records_save_mode: unknown mode' using errcode = '22023';
  end if;
  insert into public.records_refresh_state (org_id, connection_id)
  select org_id, connection_id from public.records_connections where org_id = _org_id
  on conflict (org_id) do nothing;
  select running_since into _running from public.records_refresh_state
   where org_id = _org_id
     for update;
  if _running is not null and _running > now() - interval '15 minutes' then
    return jsonb_build_object('outcome', 'busy');
  end if;

  select mode into _before from public.records_org_settings where org_id = _org_id for update;
  _before := coalesce(_before, 'copy');
  if _before = _mode then
    return jsonb_build_object('outcome', 'saved', 'removed', 0);
  end if;

  if _mode = 'live' then
    -- Locks the rows to clear before any statement below reads their sources.
    -- An UPDATE that waits on a member's edit rechecks the row it updates but
    -- not the source it joined, so it would clear the member's new value;
    -- once locked, the next statements see the source that edit wrote.
    perform 1 from public.profiles p
      join public.records_field_values v on v.profile_id = p.id and v.org_id = p.org_id
     where p.org_id = _org_id and v.field = 'birthday' and v.state = 'records'
       for update of p;
    perform 1 from public.family_members m
      join public.records_field_values v on v.profile_id = m.claimed_profile_id and v.org_id = m.org_id
     where m.org_id = _org_id and v.field = 'grade' and v.state = 'records'
       for update of m;
    perform 1 from public.family_units f
     where f.org_id = _org_id
       and (f.id in (select h.family_id from public.records_live_anniversary_households(_org_id) h)
            or f.id in (select hv.family_id from public.records_household_values hv
                         where hv.org_id = _org_id and hv.field = 'address' and hv.state = 'records'))
       for update of f;

    _removed := public.records_live_copied_count(_org_id);

    update public.profiles p set birth_month = null, birth_day = null, birth_year = null
      from public.records_field_values v
     where v.org_id = _org_id and v.field = 'birthday' and v.state = 'records'
       and p.id = v.profile_id and p.org_id = _org_id;

    -- The copy owns only the person's lowest-id claimed row, as records_apply_copy() picks it.
    update public.family_members m set graduation_year = null
      from public.records_field_values v
     where v.org_id = _org_id and v.field = 'grade' and v.state = 'records'
       and m.org_id = _org_id
       and m.id = (
         select m2.id from public.family_members m2
          where m2.claimed_profile_id = v.profile_id and m2.org_id = _org_id
          order by m2.id limit 1);

    update public.family_units f set anniversary_month = null, anniversary_day = null, anniversary_year = null
     where f.org_id = _org_id
       and f.id in (select h.family_id from public.records_live_anniversary_households(_org_id) h);

    update public.family_units f
       set address_line1 = null, address_line2 = null, city = null, state = null, postal_code = null
      from public.records_household_values v
     where v.org_id = _org_id and v.field = 'address' and v.state = 'records'
       and f.id = v.family_id and f.org_id = _org_id;

    delete from public.records_field_values
     where org_id = _org_id and public.records_live_only_field(field) and state = 'records';
    update public.records_field_values set church_value = '{}'::jsonb, updated_at = now()
     where org_id = _org_id and public.records_live_only_field(field) and church_value <> '{}'::jsonb;
    delete from public.records_household_values
     where org_id = _org_id and public.records_live_only_field(field) and state = 'records';
    update public.records_household_values set church_value = '{}'::jsonb, updated_at = now()
     where org_id = _org_id and public.records_live_only_field(field) and church_value <> '{}'::jsonb;
    delete from public.records_household_anniversary
     where org_id = _org_id and state = 'records';
    update public.records_household_anniversary set church_value = '{}'::jsonb, updated_at = now()
     where org_id = _org_id and church_value <> '{}'::jsonb;

    update public.records_child_suggestions
       set birth_month = null, birth_day = null, graduation_year = null, updated_at = now()
     where org_id = _org_id and state = 'open'
       and (birth_month is not null or birth_day is not null or graduation_year is not null);
  else
    update public.records_person_state set copied_at = null
     where org_id = _org_id and copied_at is not null;
  end if;

  -- Last, so the guards still see copy mode while the sources are rewritten.
  insert into public.records_org_settings (org_id, mode, updated_by, updated_at)
  values (_org_id, _mode, _updated_by, now())
  on conflict (org_id) do update
    set mode = excluded.mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('outcome', 'saved', 'removed', _removed);
end;
$$;


ALTER FUNCTION "public"."records_save_mode"("_org_id" "uuid", "_mode" "text", "_updated_by" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."records_save_mode"("_org_id" "uuid", "_mode" "text", "_updated_by" "uuid") IS 'A church admin''s choice of copy or live mode; Copy -> Live removes every value still the church''s in one transaction. Service key only.';



CREATE OR REPLACE FUNCTION "public"."records_sync_child_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_external_family_id" "text", "_children" "jsonb") RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _count integer;
begin
  -- Locked so turning the switch off waits for these writes, and then removes them.
  perform 1 from public.records_org_settings
   where org_id = _org_id and suggest_children
     for share;
  if not found then
    return 0;
  end if;
  -- Locked so the link can't end, and its suggestions with it, while they are written.
  perform 1 from public.records_household_links
   where org_id = _org_id and family_id = _family_id and connection_id = _connection_id
     and external_family_id = _external_family_id
     for share;
  if not found then
    return 0;
  end if;

  insert into public.records_child_suggestions
    (org_id, family_id, external_person_id, first_name, last_name, birth_month, birth_day, graduation_year, photo)
  select _org_id, _family_id, c.external_person_id, c.first_name, c.last_name, c.birth_month, c.birth_day,
         c.graduation_year, c.photo
    from jsonb_to_recordset(coalesce(_children, '[]'::jsonb)) as c(
      external_person_id text, first_name text, last_name text,
      birth_month smallint, birth_day smallint, graduation_year smallint, photo text
    )
  on conflict (org_id, family_id, external_person_id) do update
    set first_name = excluded.first_name,
        last_name = excluded.last_name,
        birth_month = excluded.birth_month,
        birth_day = excluded.birth_day,
        graduation_year = excluded.graduation_year,
        photo = excluded.photo,
        updated_at = now()
    where public.records_child_suggestions.state = 'open'
      and (public.records_child_suggestions.first_name, public.records_child_suggestions.last_name,
           public.records_child_suggestions.birth_month, public.records_child_suggestions.birth_day,
           public.records_child_suggestions.graduation_year, public.records_child_suggestions.photo)
          is distinct from
          (excluded.first_name, excluded.last_name, excluded.birth_month, excluded.birth_day,
           excluded.graduation_year, excluded.photo);
  get diagnostics _count = row_count;

  delete from public.records_child_suggestions s
   where s.org_id = _org_id and s.family_id = _family_id and s.state = 'open'
     and not exists (
       select 1 from jsonb_array_elements(coalesce(_children, '[]'::jsonb)) as c
        where c ->> 'external_person_id' = s.external_person_id
     );
  return _count;
end;
$$;


ALTER FUNCTION "public"."records_sync_child_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_external_family_id" "text", "_children" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."register_push_device"("p_token" "text", "p_platform" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _profile uuid := auth.uid();
  _org uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  insert into public.push_devices (org_id, profile_id, expo_push_token, platform)
  values (_org, _profile, p_token, p_platform)
  on conflict (expo_push_token) do update
    set org_id = excluded.org_id,
        profile_id = excluded.profile_id,
        platform = excluded.platform,
        last_seen_at = now(),
        event_reminders = case when push_devices.profile_id = excluded.profile_id
                               then push_devices.event_reminders else true end,
        announcements = case when push_devices.profile_id = excluded.profile_id
                             then push_devices.announcements else true end,
        messages = case when push_devices.profile_id = excluded.profile_id
                        then push_devices.messages else true end,
        created_at = case when push_devices.profile_id = excluded.profile_id
                          then push_devices.created_at else now() end;
end;
$$;


ALTER FUNCTION "public"."register_push_device"("p_token" "text", "p_platform" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."report_dismiss"("_report_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _conversation uuid;
begin
  select r.conversation_id into _conversation
  from public.reported_messages r
  where r.id = _report_id and r.org_id = _org
  for update;
  if not found or not public.can_review_reports(_conversation) then
    raise exception 'no such report' using errcode = 'MS006';
  end if;

  update public.reported_messages r
     set resolved_at = now(), resolved_by = _me, resolution = 'dismissed'
   where r.id = _report_id and r.org_id = _org and r.resolved_at is null;
end;
$$;


ALTER FUNCTION "public"."report_dismiss"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."report_dismiss"("_report_id" "uuid") IS 'Closes a report with the message left as it is. For whoever can_review_reports() admits: a church admin, or a leader of the group for a group chat. Tenant anchor: auth.uid()''s own profile; the report must be in that org (MS006).';



CREATE OR REPLACE FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.reported_messages r
    where r.id = _report_id
      and r.org_id = public.app_current_org_id()
      -- A report whose reporter's account is deleted keeps no photos; one
      -- still stored is waiting to be removed.
      and r.reporter_id is not null
      and public.can_review_reports(r.conversation_id)
  );
$$;


ALTER FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") IS 'True when the caller may view the report''s photos: can_review_reports() admits them, and the reporter still has an account. The reporter is not among them: their phone already holds the photo. Tenant anchor: the caller''s own org_id, which the report must be in.';



CREATE OR REPLACE FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
begin
  perform 1 from public.reported_messages r
  where r.id = _report_id
    and r.org_id = public.app_current_org_id()
    and r.reporter_id = auth.uid()
    and r.resolved_at is null
    and _file ~ '^[0-9]\.jpg$'
    and pg_catalog.left(_file, 1)::integer < r.photo_count
  for share;
  return found;
end;
$_$;


ALTER FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") IS 'True when the caller may store the file as a photo of the report: the report is theirs and open, and the file is <n>.jpg with n below the report''s photo_count. Takes a share lock on the report, which a deletion of the report or its reporter waits on while it is held; a file that lands after such a deletion is queued by storage_cleanup_pending_settle(). Tenant anchor: the caller''s own org_id, which the report must be in.';



CREATE OR REPLACE FUNCTION "public"."report_readable"("_report_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.reported_messages r
    where r.id = _report_id
      and r.org_id = public.app_current_org_id()
      and (r.reporter_id = auth.uid() or public.can_review_reports(r.conversation_id))
  );
$$;


ALTER FUNCTION "public"."report_readable"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."report_readable"("_report_id" "uuid") IS 'True when the caller may read the report: they made it, or can_review_reports() admits them. Tenant anchor: the caller''s own org_id, which the report must be in.';



CREATE OR REPLACE FUNCTION "public"."report_remove_message"("_report_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _org uuid := public.messages_caller_org(false);
  _conversation uuid;
  _message uuid;
begin
  select r.conversation_id, r.message_id into _conversation, _message
  from public.reported_messages r
  where r.id = _report_id and r.org_id = _org;
  if not found or not public.can_review_reports(_conversation) then
    raise exception 'no such report' using errcode = 'MS006';
  end if;
  -- A group's leader can see a report on its chat, but only a church admin removes.
  if not public.is_admin() then
    raise exception 'only a church admin can remove a message' using errcode = 'MS003';
  end if;

  -- Every report on the message closes, so all are locked, in one order.
  perform 1 from public.reported_messages r
  where r.message_id = _message and r.org_id = _org
  order by r.id
  for update;

  -- A report dismissed meanwhile isn't a reason to remove the message, and the
  -- removal would be listed under no report.
  if exists (select 1 from public.reported_messages r
              where r.id = _report_id and r.resolution = 'dismissed') then
    raise exception 'that report was dismissed' using errcode = 'MS006';
  end if;

  insert into public.message_removals (org_id, message_id, conversation_id, removed_by)
  values (_org, _message, _conversation, _me)
  on conflict (message_id) do nothing;

  -- From the removal row, so a report made after the message was removed
  -- shows the removal's church admin and time, not this call's.
  update public.reported_messages r
     set resolved_at = x.removed_at, resolved_by = x.removed_by, resolution = 'removed'
    from public.message_removals x
   where x.message_id = _message and x.org_id = _org
     and r.message_id = _message and r.org_id = _org and r.resolved_at is null;
end;
$$;


ALTER FUNCTION "public"."report_remove_message"("_report_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."report_remove_message"("_report_id" "uuid") IS 'Removes the message a report is about, for a church admin only: records it in message_removals, which is what tells each phone to hide the message, and closes every open report on that message as removed, with the removal''s church admin and time. Calling it again changes nothing but closing a report made since; calling it on a dismissed report raises MS006. Tenant anchor: auth.uid()''s own profile; the report must be in that org and reviewable by them (MS006). MS003 for a reviewer who is not a church admin, such as a group''s leader.';



CREATE OR REPLACE FUNCTION "public"."reported_message_queue_photo_cleanup"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  insert into public.storage_cleanup_pending (org_id, bucket, object_key)
  select o.id, 'report-photos', s.name
  from public.organizations o
  join storage.objects s
    on s.bucket_id = 'report-photos'
   and s.name like o.id::text || '/reports/' || old.id::text || '/%'
  where o.id = old.org_id
  on conflict (bucket, object_key) do nothing;
  return old;
end;
$$;


ALTER FUNCTION "public"."reported_message_queue_photo_cleanup"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."reported_message_queue_photo_cleanup"() IS 'Trigger on reported_messages: before a report is deleted, records each file under <org_id>/reports/<report id>/ in storage_cleanup_pending, unless the church itself is being deleted. Tenant anchor: the report row''s own org_id, which is also the key prefix.';



CREATE OR REPLACE FUNCTION "public"."review_group_access_request"("_group_id" "uuid", "_request_id" "uuid", "_approve" boolean) RETURNS TABLE("org_id" "uuid", "group_id" "uuid", "group_name" "text", "name" "text", "email" "text", "outcome" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _req public.access_requests%rowtype;
  _gname text;
  _policy text;
  _outcome text;
  _n integer;
begin
  if _approve is null then
    raise exception 'review rejected: approve flag is required' using errcode = '22004';
  end if;
  if _actor is null then
    raise exception 'review rejected: no authenticated principal' using errcode = 'GJ002';
  end if;
  select p.org_id into _org from public.profiles p where p.id = _actor and p.role <> 'pending';
  if _org is null then
    raise exception 'review rejected: actor % is not an approved member', _actor using errcode = 'GJ002';
  end if;

  -- The request row is read by id AND the caller's org; its own group is
  -- what the caller's permission is checked against.
  select ar.* into _req from public.access_requests ar
  where ar.id = _request_id and ar.org_id = _org and ar.group_id = _group_id
    and ar.status = 'awaiting_leader'
  for update;
  if not found
     or _req.group_id is null
     or not exists (
       select 1 from public.group_invites gi
       where gi.id = _req.group_invite_id and gi.group_id = _req.group_id
         and gi.org_id = _org and gi.revoked_at is null)
     or not (public.is_admin() or public.has_group_permission(_req.group_id, 'members')) then
    raise exception 'review rejected: no request % waiting for this group', _request_id using errcode = 'GJ004';
  end if;
  select g.name into _gname from public.groups g where g.id = _req.group_id and g.org_id = _org;
  select o.invite_link_policy into _policy from public.organizations o where o.id = _org;

  if not _approve then
    update public.access_requests ar
      set status = 'leader_declined', reviewed_by = _actor, reviewed_at = now()
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'declined';
  elsif _policy = 'ask_admin' then
    update public.access_requests ar
      set status = 'pending', group_approved_by = _actor, group_approved_at = now()
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'church_admin';
  else
    -- The same refusals as at redemption: a setup link that cannot work is never mailed.
    if exists (select 1 from public.profiles p where lower(p.email) = lower(_req.email))
       or exists (
         select 1 from public.access_requests ar
         where lower(ar.email) = lower(_req.email) and ar.status = 'approved' and ar.org_id <> _org)
       or exists (
         select 1 from public.family_invites fi
         where lower(fi.invite_email) = lower(_req.email) and fi.accepted_at is null and fi.org_id <> _org) then
      raise exception 'review rejected: address cannot sign up' using errcode = 'GI003';
    end if;
    -- No token here: a caller who chose one could finish the person's
    -- account setup. The route stores one it minted with the service client.
    update public.access_requests ar
      set status = 'approved',
          reviewed_by = _actor,
          reviewed_at = now(),
          group_approved_by = _actor,
          group_approved_at = now(),
          signup_token = null,
          token_expires_at = now() + interval '7 days'
      where ar.id = _req.id and ar.org_id = _org and ar.status = 'awaiting_leader';
    _outcome := 'signup_sent';
  end if;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'review rejected: request % was not stamped', _req.id using errcode = 'GJ004';
  end if;

  return query select _org, _req.group_id, _gname, _req.name, _req.email, _outcome;
end;
$$;


ALTER FUNCTION "public"."review_group_access_request"("_group_id" "uuid", "_request_id" "uuid", "_approve" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."review_group_access_request"("_group_id" "uuid", "_request_id" "uuid", "_approve" boolean) IS 'A leader or member manager of the request''s group (or a church admin) decides a new person''s awaiting_leader request. Tenant anchor: the caller''s own profiles row; the request is read by id AND that org AND _group_id (the group the caller asked about), and the permission is checked in the row''s own group, never a parameter. Decline: leader_declined, outcome declined. Approve under ''join'': approved with a 7-day token_expires_at and NO signup_token, outcome signup_sent; the caller''s server stores a token it minted with the service client (filtered on id, org, approved, null token) and mails it, so no authenticated caller ever chooses or reads the setup credential. Approve under ''ask_admin'': pending with group_approved_by/at and no token, outcome church_admin, for a church admin to approve. GJ004 when the request is missing, another org''s or another group''s, decided, on a revoked link, or the caller may not decide it; GI003 the address can no longer sign up; 22004 null approve.';



CREATE OR REPLACE FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid := auth.uid();
  _org uuid;
  _req public.group_join_requests%rowtype;
  _next text;
  _n integer;
begin
  if _approve is null then
    raise exception 'review rejected: approve flag is required' using errcode = '22004';
  end if;
  if _actor is null then
    raise exception 'review rejected: no authenticated principal' using errcode = 'GJ002';
  end if;
  select p.org_id into _org from public.profiles p where p.id = _actor and p.role <> 'pending';
  if _org is null then
    raise exception 'review rejected: actor % is not an approved member', _actor using errcode = 'GJ002';
  end if;

  select r.* into _req from public.group_join_requests r
  where r.id = _request_id and r.org_id = _org and r.status = 'pending'
  for update;
  if not found or not (public.is_admin() or public.has_group_permission(_req.group_id, 'members')) then
    raise exception 'review rejected: no pending join request %', _request_id using errcode = 'GJ004';
  end if;
  if _req.group_invite_id is not null and not exists (
    select 1 from public.group_invites gi
    where gi.id = _req.group_invite_id and gi.group_id = _req.group_id
      and gi.org_id = _org and gi.revoked_at is null) then
    raise exception 'review rejected: join request % came through a revoked invite link', _request_id
      using errcode = 'GJ004';
  end if;

  if _approve then
    if not exists (
      select 1 from public.profiles p
      where p.id = _req.profile_id and p.org_id = _org and p.role <> 'pending'
    ) then
      raise exception 'review rejected: requester % is not an approved member of org %', _req.profile_id, _org
        using errcode = 'GJ002';
    end if;
    insert into public.group_members (org_id, group_id, profile_id, role, added_by)
    values (_org, _req.group_id, _req.profile_id, 'member', _actor)
    on conflict (group_id, profile_id) do nothing;
  end if;

  _next := case when _approve then 'approved' else 'declined' end;
  update public.group_join_requests
    set status = _next, reviewed_by = _actor, reviewed_at = now()
    where id = _req.id and org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'review rejected: join request % was not stamped', _req.id using errcode = 'GJ004';
  end if;
  return _next;
end;
$$;


ALTER FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) IS 'Approves (writes the group_members row) or declines a pending join request in one transaction. Tenant anchor: the caller''s own profiles row; the request is selected by id AND that org with for update, and the caller must hold the members permission in its group or be an org admin (GJ004 for missing, foreign, decided or not permitted, and for a request that came through an invite link since revoked). GJ002 when the requester is no longer an approved member. 22004 when _approve is NULL, so a missing flag never reads as a decline.';



CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."role_change_on_group_member"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _same_seat boolean := tg_op = 'UPDATE'
    and new.group_id = old.group_id and new.profile_id = old.profile_id and new.org_id = old.org_id;
begin
  if tg_op <> 'INSERT' and old.role = 'leader'
     and (tg_op = 'DELETE' or new.role <> 'leader' or not _same_seat) then
    perform public.role_change_record(old.org_id, old.group_id, old.profile_id, 'leader_removed', null, null);
  end if;
  if tg_op <> 'DELETE' and new.role = 'leader'
     and (tg_op = 'INSERT' or old.role <> 'leader' or not _same_seat) then
    perform public.role_change_record(new.org_id, new.group_id, new.profile_id, 'leader_added', null,
      case when tg_op = 'INSERT' then new.added_by end);
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."role_change_on_group_member"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_group_member"() IS 'Trigger on group_members: records a leader being added or removed in role_changes. Tenant anchor: the changed row''s own org_id.';



CREATE OR REPLACE FUNCTION "public"."role_change_on_permission"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  -- Deleting the giver's account clears granted_by, which changes nobody's permissions.
  if tg_op = 'UPDATE'
     and new.group_id = old.group_id and new.profile_id = old.profile_id
     and new.permission = old.permission and new.org_id = old.org_id then
    return null;
  end if;
  if tg_op <> 'INSERT' then
    perform public.role_change_record(old.org_id, old.group_id, old.profile_id, 'permission_removed', old.permission, null);
  end if;
  if tg_op <> 'DELETE' then
    perform public.role_change_record(new.org_id, new.group_id, new.profile_id, 'permission_added', new.permission,
      case when tg_op = 'INSERT' then new.granted_by end);
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."role_change_on_permission"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_permission"() IS 'Trigger on group_member_permissions: records a permission being given or taken in role_changes, including those a member loses by leaving the group. Tenant anchor: the changed row''s own org_id.';



CREATE OR REPLACE FUNCTION "public"."role_change_on_prayer_team_setting"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := case when tg_op = 'DELETE' then old.org_id else new.org_id end;
  _group uuid := case when tg_op = 'DELETE' then old.group_id else new.group_id end;
  _old uuid := case when tg_op <> 'INSERT' then old.prayer_team_id end;
  _new uuid := case when tg_op <> 'DELETE' then new.prayer_team_id end;
  -- updated_by names this write only when this write set it.
  _recorded uuid := case
    when tg_op = 'INSERT' then new.updated_by
    when tg_op = 'UPDATE' and new.updated_by is distinct from old.updated_by then new.updated_by
  end;
  _member record;
begin
  if _old is not distinct from _new then
    return null;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || _group::text, 0));
  -- Someone on both teams neither left nor joined.
  for _member in
    select tm.profile_id
    from public.team_members tm
    join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
    where tm.team_id = _old and tm.org_id = _org and t.group_id = _group
      and not exists (
        select 1 from public.team_members kept
        where kept.team_id = _new and kept.org_id = _org
          and kept.profile_id = tm.profile_id)
  loop
    perform public.role_change_record(_org, _group, _member.profile_id, 'prayer_team_left', null, _recorded);
  end loop;
  for _member in
    select tm.profile_id
    from public.team_members tm
    join public.teams t on t.id = tm.team_id and t.org_id = tm.org_id
    where tm.team_id = _new and tm.org_id = _org and t.group_id = _group
      and not exists (
        select 1 from public.team_members was
        join public.teams wt on wt.id = was.team_id and wt.org_id = was.org_id
        where was.team_id = _old and was.org_id = _org
          and was.profile_id = tm.profile_id)
  loop
    perform public.role_change_record(_org, _group, _member.profile_id, 'prayer_team_joined', null, _recorded);
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."role_change_on_prayer_team_setting"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_prayer_team_setting"() IS 'Trigger on group_settings: when a group names, switches or turns off its prayer team, or its settings row is deleted while the group remains, records each person who joined or left it in role_changes. Tenant anchor: the changed row''s own org_id; both teams are read within that org and group.';



CREATE OR REPLACE FUNCTION "public"."role_change_on_team_delete"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _member record;
  _permission record;
  _carries boolean;
begin
  -- The rows the cascades are about to change, in the order the other
  -- triggers hold them, so an open seat, setting or team-permission write
  -- finishes first. Rows before the group lock, always.
  perform 1 from public.team_members tm
  where tm.team_id = old.id and tm.org_id = old.org_id
  order by tm.profile_id
  for update;
  perform 1 from public.group_settings gs
  where gs.group_id = old.group_id and gs.org_id = old.org_id
  for update;
  perform 1 from public.team_permissions tp
  where tp.team_id = old.id and tp.org_id = old.org_id
  order by tp.permission
  for update;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || old.group_id::text, 0));
  if exists (
    select 1 from public.group_settings gs
    where gs.group_id = old.group_id and gs.org_id = old.org_id and gs.prayer_team_id = old.id
  ) then
    for _member in
      select tm.profile_id from public.team_members tm
      where tm.team_id = old.id and tm.org_id = old.org_id
    loop
      perform public.role_change_record(old.org_id, old.group_id, _member.profile_id, 'prayer_team_left', null, null);
    end loop;
  end if;
  _carries := exists (
    select 1 from public.team_permissions tp
    where tp.team_id = old.id and tp.org_id = old.org_id);
  if _carries then
    for _member in
      select tm.profile_id from public.team_members tm
      where tm.team_id = old.id and tm.org_id = old.org_id
      order by tm.profile_id
    loop
      perform public.role_change_record_team(old.org_id, old.group_id, old.id, _member.profile_id, 'team_left', null, null);
    end loop;
    for _permission in
      select tp.permission from public.team_permissions tp
      where tp.team_id = old.id and tp.org_id = old.org_id
      order by tp.permission
    loop
      perform public.role_change_record_team(
        old.org_id, old.group_id, old.id, null, 'team_permission_removed', _permission.permission, null);
    end loop;
  end if;
  return old;
end;
$$;


ALTER FUNCTION "public"."role_change_on_team_delete"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_team_delete"() IS 'Trigger on teams: deleting a group''s prayer team, or a team that carries permissions, records each of its members leaving it and each permission it loses in role_changes, before the cascades remove them. Tenant anchor: the deleted row''s own org_id.';



CREATE OR REPLACE FUNCTION "public"."role_change_on_team_member"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _group uuid;
  _same_seat boolean := tg_op = 'UPDATE'
    and new.team_id = old.team_id and new.profile_id = old.profile_id and new.org_id = old.org_id;
begin
  if _same_seat then
    return null;
  end if;
  -- In group id order, so two moves between the same groups cannot deadlock.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || g.group_id::text, 0))
  from (
    select distinct t.group_id
    from public.teams t
    where (tg_op <> 'INSERT' and t.id = old.team_id and t.org_id = old.org_id)
       or (tg_op <> 'DELETE' and t.id = new.team_id and t.org_id = new.org_id)
    order by t.group_id
  ) g;
  if tg_op <> 'INSERT' then
    select gs.group_id into _group
    from public.teams t
    join public.group_settings gs
      on gs.group_id = t.group_id and gs.org_id = t.org_id and gs.prayer_team_id = t.id
    where t.id = old.team_id and t.org_id = old.org_id;
    if _group is not null then
      perform public.role_change_record(old.org_id, _group, old.profile_id, 'prayer_team_left', null, null);
    end if;
    _group := null;
    select t.group_id into _group
    from public.teams t
    where t.id = old.team_id and t.org_id = old.org_id
      and exists (
        select 1 from public.team_permissions tp
        where tp.team_id = t.id and tp.org_id = t.org_id);
    if _group is not null then
      perform public.role_change_record_team(old.org_id, _group, old.team_id, old.profile_id, 'team_left', null, null);
    end if;
  end if;
  if tg_op <> 'DELETE' then
    _group := null;
    select gs.group_id into _group
    from public.teams t
    join public.group_settings gs
      on gs.group_id = t.group_id and gs.org_id = t.org_id and gs.prayer_team_id = t.id
    where t.id = new.team_id and t.org_id = new.org_id;
    if _group is not null then
      perform public.role_change_record(new.org_id, _group, new.profile_id, 'prayer_team_joined', null,
        case when tg_op = 'INSERT' then new.assigned_by end);
    end if;
    _group := null;
    select t.group_id into _group
    from public.teams t
    where t.id = new.team_id and t.org_id = new.org_id
      and exists (
        select 1 from public.team_permissions tp
        where tp.team_id = t.id and tp.org_id = t.org_id);
    if _group is not null then
      perform public.role_change_record_team(new.org_id, _group, new.team_id, new.profile_id, 'team_joined', null,
        case when tg_op = 'INSERT' then new.assigned_by end);
    end if;
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."role_change_on_team_member"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_team_member"() IS 'Trigger on team_members: records joining or leaving a team that is its group''s prayer team, and joining or leaving a team that carries permissions, in role_changes. Tenant anchor: the changed row''s own org_id; the group comes from the teams row of that org.';



CREATE OR REPLACE FUNCTION "public"."role_change_on_team_permission"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _removed public.team_permissions[] := '{}';
  _added public.team_permissions[] := '{}';
  _team record;
  _row public.team_permissions;
  _member record;
begin
  if tg_op = 'INSERT' then
    select coalesce(array_agg(
      (n.org_id, n.team_id, n.group_id, n.permission, n.granted_by, n.granted_at)::public.team_permissions), '{}')
    into _added from changed_new n;
  elsif tg_op = 'DELETE' then
    select coalesce(array_agg(
      (o.org_id, o.team_id, o.group_id, o.permission, o.granted_by, o.granted_at)::public.team_permissions), '{}')
    into _removed from changed_old o;
  else
    -- Deleting the giver's account clears granted_by, which changes no team's permissions.
    select coalesce(array_agg(
      (o.org_id, o.team_id, o.group_id, o.permission, o.granted_by, o.granted_at)::public.team_permissions), '{}')
    into _removed from changed_old o
    where not exists (
      select 1 from changed_new n
      where n.team_id = o.team_id and n.permission = o.permission
        and n.group_id = o.group_id and n.org_id = o.org_id);
    select coalesce(array_agg(
      (n.org_id, n.team_id, n.group_id, n.permission, null, n.granted_at)::public.team_permissions), '{}')
    into _added from changed_new n
    where not exists (
      select 1 from changed_old o
      where o.team_id = n.team_id and o.permission = n.permission
        and o.group_id = n.group_id and o.org_id = n.org_id);
  end if;
  if cardinality(_removed) = 0 and cardinality(_added) = 0 then
    return null;
  end if;

  -- In group id order, like the seat trigger.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.role_changes:prayer_team:' || g.group_id::text, 0))
  from (
    select distinct c.group_id from unnest(_removed || _added) c order by c.group_id
  ) g;

  for _team in
    select c.org_id, c.team_id, c.group_id,
      not exists (
        select 1 from public.team_permissions k
        where k.team_id = c.team_id and k.org_id = c.org_id
      ) as was_last
    from unnest(_removed) c
    group by c.org_id, c.team_id, c.group_id
    order by c.team_id
  loop
    foreach _row in array _removed loop
      if _row.team_id = _team.team_id and _row.org_id = _team.org_id then
        perform public.role_change_record_team(
          _row.org_id, _row.group_id, _row.team_id, null, 'team_permission_removed', _row.permission, null);
      end if;
    end loop;
    if _team.was_last then
      for _member in
        select tm.profile_id from public.team_members tm
        where tm.team_id = _team.team_id and tm.org_id = _team.org_id
        order by tm.profile_id
      loop
        perform public.role_change_record_team(
          _team.org_id, _team.group_id, _team.team_id, _member.profile_id, 'team_left', null, null);
      end loop;
    end if;
  end loop;

  for _team in
    select c.org_id, c.team_id, c.group_id,
      (array_agg(c.granted_by order by c.permission))[1] as granted_by,
      -- Every permission the team holds came with this statement.
      not exists (
        select 1 from public.team_permissions k
        where k.team_id = c.team_id and k.org_id = c.org_id
          and not exists (
            select 1 from unnest(_added) a
            where a.team_id = k.team_id and a.org_id = k.org_id and a.permission = k.permission)
      ) and not exists (
        select 1 from unnest(_removed) r
        where r.team_id = c.team_id and r.org_id = c.org_id
      ) as is_first
    from unnest(_added) c
    group by c.org_id, c.team_id, c.group_id
    order by c.team_id
  loop
    foreach _row in array _added loop
      if _row.team_id = _team.team_id and _row.org_id = _team.org_id then
        perform public.role_change_record_team(
          _row.org_id, _row.group_id, _row.team_id, null, 'team_permission_added', _row.permission, _row.granted_by);
      end if;
    end loop;
    if _team.is_first then
      for _member in
        select tm.profile_id from public.team_members tm
        where tm.team_id = _team.team_id and tm.org_id = _team.org_id
        order by tm.profile_id
      loop
        perform public.role_change_record_team(
          _team.org_id, _team.group_id, _team.team_id, _member.profile_id, 'team_joined', null, _team.granted_by);
      end loop;
    end if;
  end loop;
  return null;
end;
$$;


ALTER FUNCTION "public"."role_change_on_team_permission"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_on_team_permission"() IS 'Statement trigger on team_permissions: records each permission a team is given or loses in role_changes, and, when a team gets its first permission or loses its last, each of its members starting or stopping to get permissions from it. Tenant anchor: the changed rows'' own org_id; members are read within that org and team.';



CREATE OR REPLACE FUNCTION "public"."role_change_record"("_org_id" "uuid", "_group_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
begin
  -- A cascade from deleting the church, the group or the person is not a role
  -- change, and the parent this row would point at is already gone.
  if not exists (select 1 from public.organizations o where o.id = _org_id)
     or not exists (select 1 from public.groups g where g.id = _group_id and g.org_id = _org_id)
     or not exists (select 1 from public.profiles p where p.id = _profile_id and p.org_id = _org_id) then
    return;
  end if;

  -- The signed-in person, else the giver the changed row itself names (a
  -- service-role or signup write has no signed-in person).
  select p.id into _actor
  from public.profiles p
  where p.org_id = _org_id and p.id in (auth.uid(), _recorded_actor)
  order by (p.id = auth.uid()) desc
  limit 1;

  insert into public.role_changes (org_id, group_id, profile_id, actor_id, change, permission)
  values (_org_id, _group_id, _profile_id, _actor, _change, _permission);
end;
$$;


ALTER FUNCTION "public"."role_change_record"("_org_id" "uuid", "_group_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_record"("_org_id" "uuid", "_group_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") IS 'Writes one role_changes row; called only by the role_change triggers, with the changed row''s own org_id. Skips a change whose church, group or person is already deleted. The actor is auth.uid() when that is a profile of the org, else _recorded_actor when that is, else null.';



CREATE OR REPLACE FUNCTION "public"."role_change_record_team"("_org_id" "uuid", "_group_id" "uuid", "_team_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _team_name text;
begin
  -- A cascade from deleting the church, the group, the team or the person is
  -- not a change of its own: deleting the team is recorded before it goes.
  select t.name into _team_name
  from public.teams t
  where t.id = _team_id and t.org_id = _org_id and t.group_id = _group_id;
  if _team_name is null
     or not exists (select 1 from public.organizations o where o.id = _org_id)
     or not exists (select 1 from public.groups g where g.id = _group_id and g.org_id = _org_id)
     or (_profile_id is not null and not exists (
       select 1 from public.profiles p where p.id = _profile_id and p.org_id = _org_id)) then
    return;
  end if;

  select p.id into _actor
  from public.profiles p
  where p.org_id = _org_id and p.id in (auth.uid(), _recorded_actor)
  order by (p.id = auth.uid()) desc
  limit 1;

  insert into public.role_changes (org_id, group_id, team_id, team_name, profile_id, actor_id, change, permission)
  values (_org_id, _group_id, _team_id, _team_name, _profile_id, _actor, _change, _permission);
end;
$$;


ALTER FUNCTION "public"."role_change_record_team"("_org_id" "uuid", "_group_id" "uuid", "_team_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."role_change_record_team"("_org_id" "uuid", "_group_id" "uuid", "_team_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") IS 'Writes one role_changes row about a team; called only by the role_change triggers, with the changed row''s own org_id. _profile_id is null for a permission given to or taken from the team. Skips a change whose church, group, team or person is already deleted. The actor is auth.uid() when that is a profile of the org, else _recorded_actor when that is, else null.';



CREATE OR REPLACE FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text" DEFAULT NULL::"text") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _me uuid := auth.uid();
  _series uuid;
begin
  if _me is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;

  select e.series_id into _series from public.events e where e.id = _event_id;
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  if _status is null then
    delete from public.rsvps r
    where r.user_id = _me and r.event_id = _event_id and r.occurrence_date = _occurrence_date;
    return null;
  end if;

  insert into public.rsvps (event_id, user_id, status, occurrence_date)
  values (_event_id, _me, _status, _occurrence_date)
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;
  return _status;
end;
$$;


ALTER FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text") IS 'Sets the signed-in person''s reply to one date of an event, or clears it when _status is null or left out. SECURITY INVOKER: tenant anchor is auth.uid() under the rsvps policies and their restrictive org isolation; an event the caller cannot see raises 42501.';



CREATE OR REPLACE FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text" DEFAULT NULL::"text", "_others_adults" smallint DEFAULT NULL::smallint, "_others_kids" smallint DEFAULT NULL::smallint, "_childcare_kids" smallint DEFAULT NULL::smallint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_current_org_id();
  _me uuid := auth.uid();
  _group uuid;
  _series uuid;
  _family uuid;
  _counted boolean := num_nonnulls(_others_adults, _others_kids, _childcare_kids) > 0;
  _asks_others boolean;
  _asks_childcare boolean;
begin
  if _me is null or _org is null then
    raise exception 'a reply needs a signed-in person' using errcode = '42501';
  end if;
  if _occurrence_date is null then
    raise exception 'a reply needs a date' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.cardinality(_profile_ids), 0) = 0 then
    raise exception 'a reply needs someone to answer for' using errcode = '22023';
  end if;
  if _counted and _status is distinct from 'yes' then
    raise exception 'only a Going answer has counts' using errcode = '22023';
  end if;

  select e.group_id, e.series_id, e.ask_head_counts and e.allow_others, e.ask_head_counts and e.ask_childcare
    into _group, _series, _asks_others, _asks_childcare
  from public.events e
  where e.id = _event_id and e.org_id = _org and public.is_group_member(e.group_id);
  if not found then
    raise exception 'event % not found', _event_id using errcode = '42501';
  end if;
  if _series is not null then
    raise exception 'a reply names the series, not a date edited on its own' using errcode = '22023';
  end if;

  -- Waits out a member_without_account_link_confirm() of anyone named, which
  -- would otherwise delete a reply saved after it copied theirs. Members without
  -- an account are locked first, the order that function locks in.
  perform 1
  from public.profiles p
  where p.org_id = _org and p.id = any (_profile_ids)
  order by p.has_login, p.id
  for key share;

  -- After the lock, so a member linked while it waited is no longer offered.
  if (_profile_ids operator(pg_catalog.<@) public.my_household_profile_ids(_group)) is not true then
    raise exception 'a reply is only for people of your household in the group' using errcode = '42501';
  end if;

  if _status is null then
    delete from public.rsvps r
    where r.org_id = _org
      and r.event_id = _event_id
      and r.occurrence_date = _occurrence_date
      and r.user_id = any (_profile_ids);
    return;
  end if;

  -- distinct: one insert cannot update the same row twice.
  insert into public.rsvps (org_id, event_id, user_id, status, occurrence_date)
  select distinct _org, _event_id, person, _status, _occurrence_date
  from pg_catalog.unnest(_profile_ids) as person
  on conflict (event_id, user_id, occurrence_date) do update set status = excluded.status;

  if not _counted then
    return;
  end if;

  _family := public.current_family_id();
  -- After the replies, the order the settling triggers take the two in.
  perform public.event_answer_counts_lock(_event_id, _occurrence_date, coalesce(_family, _me));

  -- Only here is a number known to have been sent: the trigger cannot tell a
  -- lowered one from one it should lower itself, and would store fewer unasked.
  if _asks_childcare and _childcare_kids > (
    select count(*) from public.event_going_people(_event_id, _occurrence_date) g
    where g.is_child and case when _family is null then g.profile_id = _me else g.family_id = _family end
  ) + (case when _asks_others then coalesce(_others_kids, (
    select c.others_kids from public.event_answer_counts c
    where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
      and case when _family is null then c.profile_id = _me else c.family_id = _family end
  ), 0) else 0 end) then
    raise exception 'more kids in childcare than are coming' using errcode = 'HC002';
  end if;

  -- Not insert … on conflict: its insert check would read a lower or unchanged
  -- value as a rise from zero, and refuse it.
  update public.event_answer_counts c
     set others_adults = coalesce(_others_adults, c.others_adults),
         others_kids = coalesce(_others_kids, c.others_kids),
         childcare_kids = coalesce(_childcare_kids, c.childcare_kids)
   where c.org_id = _org and c.event_id = _event_id and c.occurrence_date = _occurrence_date
     and case when _family is null then c.profile_id = _me else c.family_id = _family end;
  if not found then
    insert into public.event_answer_counts
      (org_id, event_id, occurrence_date, family_id, profile_id, others_adults, others_kids, childcare_kids)
    values
      (_org, _event_id, _occurrence_date, _family, case when _family is null then _me end,
       coalesce(_others_adults, 0), coalesce(_others_kids, 0), coalesce(_childcare_kids, 0));
  end if;
end;
$$;


ALTER FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text", "_others_adults" smallint, "_others_kids" smallint, "_childcare_kids" smallint) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text", "_others_adults" smallint, "_others_kids" smallint, "_childcare_kids" smallint) IS 'Sets or clears (no _status) the reply of each named person to one date of an event, and on a Going reply the others coming and childcare of the caller''s own household, or of the caller when they have none; a count left out keeps its value. All of it is saved or none. Tenant anchor: the caller''s own profiles row (auth.uid(), app_current_org_id()); the event must be in that org and in a group the caller is an active member of. Raises 42501 for anyone outside my_household_profile_ids() of the event''s group, 22023 for no people, no date, counts on another answer or a date edited on its own, HC002 for a sent childcare number above the kids coming, and what event_answer_counts_check() raises. The only path that writes another person''s rsvps row or any counts.';



CREATE OR REPLACE FUNCTION "public"."rsvps_settle_counts"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _family uuid;
begin
  select p.family_id into _family
  from public.profiles p
  where p.id = old.user_id and p.org_id = old.org_id;
  -- Deleted with their profile: profiles_settle_counts() has the household.
  if found then
    perform public.event_answer_counts_settle(old.org_id, old.event_id, old.occurrence_date, _family, old.user_id);
  end if;
  return null;
end;
$$;


ALTER FUNCTION "public"."rsvps_settle_counts"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."rsvps_settle_counts"() IS 'After an answer leaves Going, by any path, settles the counts of the person''s household. SECURITY DEFINER because it reads the household''s other answers and writes a table no member can. The org is the rsvps row''s own, the household the profiles row''s in that org.';



CREATE OR REPLACE FUNCTION "public"."serving_reminder_claim"("_org_id" "uuid", "_send_date" "date", "_service_date" "date", "_team_ids" "uuid"[]) RETURNS TABLE("team_id" "uuid", "profile_id" "uuid", "email" "text", "first_name" "text", "preferred_name" "text")
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _team uuid;
  _team_org uuid;
begin
  foreach _team in array coalesce(_team_ids, '{}') loop
    select t.org_id into _team_org from public.teams t where t.id = _team;
    if _team_org is null or _team_org is distinct from _org_id then
      raise exception 'serving reminder claim rejected: team % is not in org %', _team, _org_id
        using errcode = 'SR001';
    end if;

    insert into public.serving_reminder_passes (org_id, team_id, send_date)
    values (_org_id, _team, _send_date)
    on conflict do nothing;

    if found then
      insert into public.serving_reminder_sends (org_id, team_id, send_date, profile_id)
      select _org_id, _team, _send_date, p.id
      from public.serving_signups s
      join public.serving_signup_attendees a on a.signup_id = s.id and a.org_id = s.org_id
      join public.profiles p on p.id = a.profile_id and p.org_id = a.org_id
      where s.org_id = _org_id
        and s.team_id = _team
        and s.service_date = _service_date
        and p.email is not null
        and p.role <> 'pending';
    end if;
  end loop;

  return query
  with claimed as (
    update public.serving_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.send_date = _send_date
       and x.team_id = any (coalesce(_team_ids, '{}'))
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.team_id, x.profile_id
  )
  select c.team_id, c.profile_id, p.email, p.first_name, p.preferred_name
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  where p.email is not null;
end;
$$;


ALTER FUNCTION "public"."serving_reminder_claim"("_org_id" "uuid", "_send_date" "date", "_service_date" "date", "_team_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_reminder_claim"("_org_id" "uuid", "_send_date" "date", "_service_date" "date", "_team_ids" "uuid"[]) IS 'Starts the day''s reminder pass for each team that has none, fixing its recipients, then claims every unsent reminder in those passes and returns the people to mail. Tenant anchor: each team''s own org_id, compared with _org_id; a mismatch raises SR001. service_role only.';



CREATE OR REPLACE FUNCTION "public"."serving_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  with doomed as (
    select p.team_id, p.send_date
    from public.serving_reminder_passes p
    where p.org_id = _org_id and p.send_date < _before
    order by p.send_date
    limit _limit
  ),
  gone as (
    delete from public.serving_reminder_passes p
    using doomed d
    where p.org_id = _org_id and p.team_id = d.team_id and p.send_date = d.send_date
    returning 1
  )
  select count(*)::integer from gone;
$$;


ALTER FUNCTION "public"."serving_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) IS 'Deletes at most _limit of one church''s reminder passes with a send_date before _before, oldest first, and returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';



CREATE OR REPLACE FUNCTION "public"."serving_signup_apply"("_group_id" "uuid", "_service_date" "date", "_actor_id" "uuid", "_attendee_ids" "uuid"[]) RETURNS TABLE("signup_id" "uuid", "signup_org_id" "uuid", "created" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid;
  _actor_org uuid;
  _family_id uuid;
  _attendee_total bigint;
  _attendee_valid bigint;
  _off_team bigint;
  _enabled boolean;
  _schedule text;
  _window_weeks integer;
  _date_from date;
  _date_to date;
  _zone text;
  _today date;
  _first date;
  _signup_id uuid;
  _existing_by uuid;
  _created boolean;
begin
  -- The org comes from the team row, never from the caller. A cross-org
  -- _group_id resolves to a real org here, and the actor's own profile then
  -- fails the equality check below — there is no caller-supplied org to
  -- subvert.
  select t.org_id into _org
  from public.teams t
  where t.id = _group_id;

  if _org is null then
    raise exception 'serving signup rejected: unknown group %', _group_id
      using errcode = 'SV002';
  end if;

  select p.org_id, p.family_id into _actor_org, _family_id
  from public.profiles p
  where p.id = _actor_id;

  if _actor_org is distinct from _org then
    raise exception 'serving signup rejected: actor % does not carry group org', _actor_id
      using errcode = 'SV002';
  end if;

  if _attendee_ids is null
     or coalesce(array_length(_attendee_ids, 1), 0) = 0
     or not (_actor_id = any (_attendee_ids)) then
    raise exception 'serving signup rejected: attendees must be non-empty and include actor %', _actor_id
      using errcode = 'SV002';
  end if;

  -- Household rule, enforced here as well as in the routes: every attendee
  -- is the actor, or shares the actor's non-null household with relationship
  -- primary/spouse — and carries the team's org_id. count(*) over the
  -- DISTINCT subquery (not count(distinct ...)) so a NULL element still
  -- counts on the total side and fails the comparison.
  select count(*) into _attendee_total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _attendee_valid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org
    and (
      p.id = _actor_id
      or (
        _family_id is not null
        and p.family_id = _family_id
        and p.relationship in ('primary', 'spouse')
      )
    );

  if _attendee_valid <> _attendee_total then
    raise exception 'serving signup rejected: attendee outside actor %''s org or household', _actor_id
      using errcode = 'SV002';
  end if;

  -- Being on the team is the one rule for who can serve: the caller has
  -- already checked the actor's own standing, and everyone else on the
  -- date (the spouse) has to hold a team_members row for this team.
  select count(*) into _off_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  where ids.pid is distinct from _actor_id
    and not exists (
      select 1 from public.team_members tm
      where tm.team_id = _group_id and tm.org_id = _org and tm.profile_id = ids.pid
    );

  if _off_team > 0 then
    raise exception 'serving signup rejected: an attendee is not on team %', _group_id
      using errcode = 'SV004';
  end if;

  select sts.enabled, sts.schedule, sts.window_weeks, sts.date_from, sts.date_to, o.timezone
    into _enabled, _schedule, _window_weeks, _date_from, _date_to, _zone
  from public.serving_team_settings sts
  join public.organizations o on o.id = sts.org_id
  where sts.team_id = _group_id
    and sts.org_id = _org;

  if not coalesce(_enabled, false) then
    raise exception 'serving signups not enabled for group %', _group_id
      using errcode = 'SV003';
  end if;

  -- The first Sunday on or after the church's local date opens the rolling
  -- window; a set block is bounded by its own From and To instead.
  _today := (pg_catalog.now() at time zone _zone)::date;
  _first := _today + (7 - extract(dow from _today)::integer) % 7;

  if _service_date is null
     or extract(dow from _service_date) <> 0
     or _service_date < _today
     or (_schedule = 'set' and (_service_date < _date_from or _service_date > _date_to))
     or (_schedule <> 'set' and _service_date >= _first + _window_weeks * 7) then
    raise exception 'serving signup rejected: % is not one of the dates of group %', _service_date, _group_id
      using errcode = 'SV006';
  end if;

  -- unique (team_id, service_date) is the race guard. DO NOTHING (not
  -- DO UPDATE) so "who already holds this Sunday" is an explicit branch:
  -- the same member re-signing is an idempotent no-op (created = false), a
  -- different member gets SV001. FOR UPDATE serialises two concurrent
  -- re-signups on the existing row.
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by)
  values (_org, _group_id, _service_date, _family_id, _actor_id)
  on conflict (team_id, service_date) do nothing
  returning id into _signup_id;

  if _signup_id is null then
    select s.id, s.created_by into _signup_id, _existing_by
    from public.serving_signups s
    where s.team_id = _group_id
      and s.service_date = _service_date
      and s.org_id = _org
    for update;

    if _existing_by is distinct from _actor_id then
      raise exception 'serving slot already taken for group % on %', _group_id, _service_date
        using errcode = 'SV001';
    end if;
    _created := false;
  else
    _created := true;
  end if;

  -- Additive on re-signup; the (signup_id, profile_id) PK plus DO NOTHING
  -- makes "no duplicate attendee row" structural rather than a race the app
  -- has to avoid. The conflict target is named by constraint: a column list
  -- here would be ambiguous against the signup_id OUT parameter.
  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, _signup_id, ids.pid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  on conflict on constraint serving_signup_attendees_pkey do nothing;

  return query select _signup_id, _org, _created;
end;
$$;


ALTER FUNCTION "public"."serving_signup_apply"("_group_id" "uuid", "_service_date" "date", "_actor_id" "uuid", "_attendee_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_signup_apply"("_group_id" "uuid", "_service_date" "date", "_actor_id" "uuid", "_attendee_ids" "uuid"[]) IS 'Atomic serving signup + attendee insert pair. Tenant anchor: org_id resolved from the teams row named by _group_id (a team id), never a caller parameter; every other row is asserted to carry it. service_role only — the HMAC signed-link route passes its validated profile id as _actor_id.';



CREATE OR REPLACE FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) RETURNS TABLE("signup_id" "uuid", "signup_org_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _org uuid;
  _total bigint;
  _known bigint;
  _on_team bigint;
  _enabled boolean;
  _schedule text;
  _window_weeks integer;
  _date_from date;
  _date_to date;
  _zone text;
  _today date;
  _first date;
  _signup_id uuid;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving assign rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select t.org_id into _org
  from public.teams t
  where t.id = _team_id;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving assign rejected: team % does not resolve to the request org', _team_id
      using errcode = 'SV002';
  end if;

  if not public.can_change_team_members(_team_id, false) then
    raise exception 'serving assign rejected: actor % may not fill dates of team %', _actor, _team_id
      using errcode = 'SV004';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving assign rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  -- count(*) over the DISTINCT subquery so a NULL element still counts on the
  -- total side and fails the comparison.
  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _known
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org and p.role <> 'pending';

  if _known <> _total then
    raise exception 'serving assign rejected: an attendee is not a member of the team''s org'
      using errcode = 'SV002';
  end if;

  select count(*) into _on_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.team_members tm on tm.profile_id = ids.pid
  where tm.team_id = _team_id and tm.org_id = _org;

  if _on_team <> _total then
    raise exception 'serving assign rejected: an attendee is not on team %', _team_id
      using errcode = 'SV004';
  end if;

  select sts.enabled, sts.schedule, sts.window_weeks, sts.date_from, sts.date_to, o.timezone
    into _enabled, _schedule, _window_weeks, _date_from, _date_to, _zone
  from public.serving_team_settings sts
  join public.organizations o on o.id = sts.org_id
  where sts.team_id = _team_id
    and sts.org_id = _org;

  if not coalesce(_enabled, false) then
    raise exception 'serving signups not enabled for team %', _team_id
      using errcode = 'SV003';
  end if;

  _today := (pg_catalog.now() at time zone _zone)::date;
  _first := _today + (7 - extract(dow from _today)::integer) % 7;

  if _service_date is null
     or extract(dow from _service_date) <> 0
     or _service_date < _today
     or (_schedule = 'set' and (_service_date < _date_from or _service_date > _date_to))
     or (_schedule <> 'set' and _service_date >= _first + _window_weeks * 7) then
    raise exception 'serving assign rejected: % is not one of the dates of team %', _service_date, _team_id
      using errcode = 'SV006';
  end if;

  -- unique (team_id, service_date) is the race guard: a date someone holds is
  -- never taken over here, whoever holds it.
  insert into public.serving_signups (org_id, team_id, service_date, family_id, created_by, assigned_by)
  values (_org, _team_id, _service_date, null, _attendee_ids[1], _actor)
  on conflict (team_id, service_date) do nothing
  returning id into _signup_id;

  if _signup_id is null then
    raise exception 'serving slot already taken for team % on %', _team_id, _service_date
      using errcode = 'SV001';
  end if;

  insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
  select _org, _signup_id, ids.pid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  return query select _signup_id, _org;
end;
$$;


ALTER FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) IS 'A leader or team lead puts team members on an open date. Actor from auth.uid(); tenant anchor: the teams row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must pass can_change_team_members(team, false) and every attendee must be a non-pending person on the team in that org. Raises SV001 (date taken), SV002, SV003 (sign-ups off), SV004 (actor not allowed, or an attendee off the team) or SV006 (not one of the team''s dates).';



CREATE OR REPLACE FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) RETURNS TABLE("added" integer, "removed" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _org uuid;
  _team uuid;
  _family uuid;
  _actor_family uuid;
  _actor_relationship text;
  _created_by uuid;
  _involved boolean;
  _total bigint;
  _valid bigint;
  _off_team bigint;
  _added integer;
  _removed integer;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving change rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select s.org_id, s.team_id, s.family_id, s.created_by into _org, _team, _family, _created_by
  from public.serving_signups s
  where s.id = _signup_id
  for update;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving change rejected: signup % does not resolve to the request org', _signup_id
      using errcode = 'SV002';
  end if;

  select p.family_id, p.relationship into _actor_family, _actor_relationship
  from public.profiles p
  where p.id = _actor and p.org_id = _org;

  _involved := _created_by = _actor or exists (
    select 1 from public.serving_signup_attendees a
    where a.signup_id = _signup_id and a.org_id = _org and a.profile_id = _actor
  );
  if not _involved then
    raise exception 'serving change rejected: actor % is not on signup %', _actor, _signup_id
      using errcode = 'SV005';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving change rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  -- The household rule from the actor's side: the actor, or the actor's
  -- spouse when the actor is the primary or spouse of a household. count(*) over the DISTINCT subquery so a NULL element
  -- still counts on the total side and fails the comparison.
  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _valid
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org
    and (
      p.id = _actor
      or (
        _actor_family is not null
        and _actor_relationship in ('primary', 'spouse')
        and p.family_id = _actor_family
        and p.relationship in ('primary', 'spouse')
      )
    );

  if _valid <> _total then
    raise exception 'serving change rejected: attendee outside actor %''s household', _actor
      using errcode = 'SV002';
  end if;

  -- Being on the team is the one rule for who can serve: the actor's own
  -- standing was checked when the date was taken, and anyone else put on
  -- it has to hold a team_members row for the signup's team.
  select count(*) into _off_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  where ids.pid is distinct from _actor
    and not exists (
      select 1 from public.team_members tm
      where tm.team_id = _team and tm.org_id = _org and tm.profile_id = ids.pid
    );

  if _off_team > 0 then
    raise exception 'serving change rejected: an attendee is not on team %', _team
      using errcode = 'SV004';
  end if;

  with gone as (
    delete from public.serving_signup_attendees a
    where a.signup_id = _signup_id
      and a.org_id = _org
      and a.profile_id <> all (_attendee_ids)
    returning 1
  )
  select count(*) into _removed from gone;

  with came as (
    insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select _org, _signup_id, ids.pid
    from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
    on conflict on constraint serving_signup_attendees_pkey do nothing
    returning 1
  )
  select count(*) into _added from came;

  -- The household label on the schedule follows the people now on the date.
  update public.serving_signups s
     set family_id = case when _total > 1 then _actor_family else null end
   where s.id = _signup_id and s.org_id = _org;

  return query select _added, _removed;
end;
$$;


ALTER FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) IS 'Replaces who is serving on one date. Actor from auth.uid(); tenant anchor: the signup row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must have tapped Sign up or be listed on the date, and every new attendee must be the actor or the actor''s spouse, on the team. Raises SV002, SV004 or SV005.';



CREATE OR REPLACE FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) RETURNS TABLE("signup_id" "uuid", "signup_org_id" "uuid", "created" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _org uuid;
  _grp uuid;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving signup rejected: no authenticated principal'
      using errcode = 'SV002';
  end if;

  select t.org_id, t.group_id into _org, _grp
  from public.teams t
  where t.id = _group_id;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving signup rejected: group % does not resolve to the request org', _group_id
      using errcode = 'SV002';
  end if;

  -- The RLS INSERT policy's arms, re-implemented because SECURITY DEFINER
  -- bypasses the policy. Bare helper calls are correct here — the
  -- (select ...) InitPlan rule applies to policy expressions only.
  if not (
    public.is_team_lead(_group_id)
    or public.has_group_permission(_grp, 'teams')
    or exists (
      select 1 from public.team_members tm
      join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
      where tm.profile_id = _actor
        and tm.team_id = _group_id
        and tm.org_id = _org
        and p.role <> 'pending'
    )
  ) then
    raise exception 'serving signup rejected: actor % is not on team %', _actor, _group_id
      using errcode = 'SV004';
  end if;

  return query
  select * from public.serving_signup_apply(_group_id, _service_date, _actor, _attendee_ids);
end;
$$;


ALTER FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) IS 'Authenticated serving signup entry point. Actor from auth.uid(); tenant anchor: the team''s org pinned against app_request_org_id(), fail-closed on NULL; the RLS INSERT-policy arms (non-pending team member, team lead, or the teams permission in the team''s group) are re-checked before delegating to serving_signup_apply().';



CREATE OR REPLACE FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) RETURNS TABLE("added" integer, "removed" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _actor uuid;
  _org uuid;
  _team uuid;
  _assigned_by uuid;
  _service_date date;
  _total bigint;
  _known bigint;
  _on_team bigint;
  _enabled boolean;
  _schedule text;
  _window_weeks integer;
  _date_from date;
  _date_to date;
  _zone text;
  _today date;
  _first date;
  _added integer;
  _removed integer;
begin
  _actor := auth.uid();
  if _actor is null then
    raise exception 'serving reassign rejected: no authenticated principal' using errcode = 'SV002';
  end if;

  select s.org_id, s.team_id, s.assigned_by, s.service_date into _org, _team, _assigned_by, _service_date
  from public.serving_signups s
  where s.id = _signup_id
  for update;

  if _org is null or _org is distinct from public.app_request_org_id() then
    raise exception 'serving reassign rejected: signup % does not resolve to the request org', _signup_id
      using errcode = 'SV002';
  end if;

  if not public.can_change_team_members(_team, false) then
    raise exception 'serving reassign rejected: actor % may not fill dates of team %', _actor, _team
      using errcode = 'SV004';
  end if;

  if _assigned_by is null then
    raise exception 'serving reassign rejected: signup % was not filled by a leader', _signup_id
      using errcode = 'SV005';
  end if;

  select sts.enabled, sts.schedule, sts.window_weeks, sts.date_from, sts.date_to, o.timezone
    into _enabled, _schedule, _window_weeks, _date_from, _date_to, _zone
  from public.serving_team_settings sts
  join public.organizations o on o.id = sts.org_id
  where sts.team_id = _team
    and sts.org_id = _org;

  if not coalesce(_enabled, false) then
    raise exception 'serving signups not enabled for team %', _team
      using errcode = 'SV003';
  end if;

  _today := (pg_catalog.now() at time zone _zone)::date;
  _first := _today + (7 - extract(dow from _today)::integer) % 7;

  -- Who served on a date that has passed is a record, not a plan, and
  -- changing it would email someone about a Sunday that is over.
  if _service_date < _today then
    raise exception 'serving reassign rejected: signup % is for a date that has passed', _signup_id
      using errcode = 'SV006';
  end if;

  -- A schedule shortened since the date was filled no longer offers it.
  if (_schedule = 'set' and (_service_date < _date_from or _service_date > _date_to))
     or (_schedule <> 'set' and _service_date >= _first + _window_weeks * 7) then
    raise exception 'serving reassign rejected: % is not one of the dates of team %', _service_date, _team
      using errcode = 'SV006';
  end if;

  if _attendee_ids is null or coalesce(array_length(_attendee_ids, 1), 0) = 0 then
    raise exception 'serving reassign rejected: attendees must be non-empty' using errcode = 'SV002';
  end if;

  select count(*) into _total
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids;

  select count(*) into _known
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.profiles p on p.id = ids.pid
  where p.org_id = _org and p.role <> 'pending';

  if _known <> _total then
    raise exception 'serving reassign rejected: an attendee is not a member of the team''s org'
      using errcode = 'SV002';
  end if;

  select count(*) into _on_team
  from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
  join public.team_members tm on tm.profile_id = ids.pid
  where tm.team_id = _team and tm.org_id = _org;

  if _on_team <> _total then
    raise exception 'serving reassign rejected: an attendee is not on team %', _team
      using errcode = 'SV004';
  end if;

  with gone as (
    delete from public.serving_signup_attendees a
    where a.signup_id = _signup_id
      and a.org_id = _org
      and a.profile_id <> all (_attendee_ids)
    returning 1
  )
  select count(*) into _removed from gone;

  with came as (
    insert into public.serving_signup_attendees (org_id, signup_id, profile_id)
    select _org, _signup_id, ids.pid
    from (select distinct att.pid from unnest(_attendee_ids) as att(pid)) ids
    on conflict on constraint serving_signup_attendees_pkey do nothing
    returning 1
  )
  select count(*) into _added from came;

  update public.serving_signups s
     set created_by = _attendee_ids[1],
         assigned_by = case when _added > 0 then _actor else s.assigned_by end,
         family_id = null
   where s.id = _signup_id and s.org_id = _org;

  return query select _added, _removed;
end;
$$;


ALTER FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) IS 'Replaces who is serving on a date a leader filled. Actor from auth.uid(); tenant anchor: the signup row''s org pinned against app_request_org_id(), fail-closed on NULL. The actor must pass can_change_team_members(team, false), the date must carry assigned_by, and every attendee must be a non-pending person on the team in that org. Raises SV002, SV003 (sign-ups off), SV004 (actor not allowed, or an attendee off the team), SV005 (the person signed up themselves) or SV006 (the date has passed or is no longer one of the team''s dates).';



CREATE OR REPLACE FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select (
    select count(*)::integer
    from public.team_members tm
    join public.profiles p on p.id = tm.profile_id and p.org_id = tm.org_id
    where tm.team_id = t.id
      and tm.org_id = t.org_id
      and p.email <> ''
      and p.role <> 'pending'
      and p.email_announcements
  )
  from public.teams t
  where t.id = _team_id
    and t.org_id = public.app_request_org_id()
    and (public.is_team_lead(t.id) or public.has_group_permission(t.group_id, 'teams'));
$$;


ALTER FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") IS 'How many people on a team have an address on file, are not pending and take announcements. Null unless the caller leads the team or its group. Tenant anchor: the teams row, read under the caller''s own org.';



CREATE OR REPLACE FUNCTION "public"."shares_group_with"("_profile_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.group_members mine
    join public.group_members theirs
      on theirs.group_id = mine.group_id
     and theirs.org_id = mine.org_id
    where mine.profile_id = auth.uid()
      and theirs.profile_id = _profile_id
      and mine.org_id = public.app_current_org_id()
  );
$$;


ALTER FUNCTION "public"."shares_group_with"("_profile_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."shares_group_with"("_profile_id" "uuid") IS 'True when the caller (auth.uid()) and the given profile are both members of at least one group in the caller''s own org. Caller resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.profiles p
    join public.group_members theirs
      on theirs.profile_id = p.id
     and theirs.org_id = p.org_id
    join public.group_members mine
      on mine.group_id = theirs.group_id
     and mine.org_id = theirs.org_id
    where p.family_id = _family_id
      and p.org_id = public.app_current_org_id()
      and mine.profile_id = auth.uid()
  );
$$;


ALTER FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") IS 'True when the caller (auth.uid()) shares a group with any profile in the given household, in the caller''s own org. Caller resolved from auth.uid() only.';



CREATE OR REPLACE FUNCTION "public"."social_profile_links"("_profiles" "jsonb") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."social_profile_links"("_profiles" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."social_profiles_valid"("_profiles" "jsonb") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE STRICT
    SET "search_path" TO ''
    AS $_$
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
$_$;


ALTER FUNCTION "public"."social_profiles_valid"("_profiles" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."storage_cleanup_pending_settle"("_org_id" "uuid") RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."storage_cleanup_pending_settle"("_org_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."storage_cleanup_pending_settle"("_org_id" "uuid") IS 'Queues each of the church''s stored report photos whose report is gone or has no reporter, then deletes the church''s storage_cleanup_pending rows whose file is no longer stored, or was stored again after the row was written, and returns how many it deleted. Security invoker, for the service role only: the nightly clean-up-expired-data job calls it for every church, suspended ones included, with an org id from its organizations row.';



CREATE OR REPLACE FUNCTION "public"."supper_address_party_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(distinct d.host_party_id), '{}')
  from public.suppers d
  join public.supper_seats hs on hs.table_id = d.table_id and hs.party_id = d.host_party_id
   and hs.org_id = d.org_id and hs.left_at is null
  -- The caller's own seat at the supper's table, in place by the time it starts.
  join public.supper_seats s on s.table_id = d.table_id and s.org_id = d.org_id and s.left_at is null
   and s.seated_at <= d.starts_at
   and s.party_id = any (public.supper_my_party_ids())
  where d.org_id = public.app_current_org_id();
$$;


ALTER FUNCTION "public"."supper_address_party_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_address_party_ids"() IS 'The parties hosting a supper at one of the caller''s tables, still seated there, that the caller''s party was seated in time for: the addresses the caller may read. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_food_note_party_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(distinct s.party_id), '{}')
  from public.suppers d
  -- Seated in time for this supper: a party seated later never ate at it.
  join public.supper_seats s on s.table_id = d.table_id and s.org_id = d.org_id and s.left_at is null
   and s.seated_at <= d.starts_at
  join public.supper_seats hs on hs.table_id = d.table_id and hs.party_id = d.host_party_id
   and hs.org_id = d.org_id and hs.left_at is null
  where d.org_id = public.app_current_org_id()
    and d.host_party_id = any (public.supper_my_party_ids());
$$;


ALTER FUNCTION "public"."supper_food_note_party_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_food_note_party_ids"() IS 'The parties seated, in time for it, at a supper the caller''s party hosts: the food notes the caller may read. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_moved_clear_replies"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  delete from public.supper_replies r
  where r.supper_id = new.id
    and r.org_id = new.org_id;
  return null;
end;
$$;


ALTER FUNCTION "public"."supper_moved_clear_replies"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_my_party_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(pm.party_id), '{}')
  from public.supper_party_members pm
  join public.profiles p on p.id = pm.profile_id and p.org_id = pm.org_id
  where pm.profile_id = auth.uid()
    and pm.org_id = public.app_current_org_id()
    and p.role <> 'pending';
$$;


ALTER FUNCTION "public"."supper_my_party_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_my_party_ids"() IS 'The parties the caller is in, in their own org; none while pending. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_my_party_profile_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(distinct pm.profile_id), '{}')
  from public.supper_party_members pm
  where pm.org_id = public.app_current_org_id()
    and pm.party_id = any (public.supper_my_party_ids());
$$;


ALTER FUNCTION "public"."supper_my_party_profile_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_my_party_profile_ids"() IS 'The caller and their partners: everyone in the caller''s parties. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_my_table_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(distinct s.table_id), '{}')
  from public.supper_seats s
  where s.org_id = public.app_current_org_id()
    and s.left_at is null
    and s.party_id = any (public.supper_my_party_ids());
$$;


ALTER FUNCTION "public"."supper_my_table_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_my_table_ids"() IS 'The tables the caller''s parties are seated at and have not left. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_parties_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.supper_parties := coalesce(new, old);
  _status text;
begin
  if current_user <> 'authenticated' then
    if tg_op = 'UPDATE' then
      new.updated_at := pg_catalog.now();
      return new;
    end if;
    return old;
  end if;

  select s.status into _status from public.supper_rotations s where s.id = _row.rotation_id;

  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      if new.status <> 'withdrawn' or _status not in ('open', 'published') then
        raise exception 'a party can only withdraw' using errcode = 'SC003';
      end if;
      new.withdrawn_at := pg_catalog.now();
    elsif public.has_group_permission(old.group_id, 'supper_club') then
      if _status = 'ended' then
        raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
      end if;
    elsif not public.supper_signup_window_open(old.rotation_id) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
    new.updated_at := pg_catalog.now();
    return new;
  end if;

  if public.has_group_permission(old.group_id, 'supper_club') then
    if _status not in ('draft', 'open') then
      raise exception 'a party at a published table withdraws instead' using errcode = 'SC003';
    end if;
  elsif not public.supper_signup_window_open(old.rotation_id) then
    raise exception 'sign-ups are closed' using errcode = 'SC003';
  end if;
  return old;
end;
$$;


ALTER FUNCTION "public"."supper_parties_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _ids uuid[];
  _leader boolean;
  _status text;
  _valid integer;
  _party uuid;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  -- Conflicts with publish's FOR UPDATE, so the status read is the one that commits.
  select * into _rotation from public.supper_rotations s where s.id = _rotation_id for share;
  if _rotation.id is null or _rotation.org_id is distinct from _org then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  _leader := public.has_group_permission(_rotation.group_id, 'supper_club');
  if not _leader and not public.is_group_member(_rotation.group_id) then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  _ids := array(select distinct x from unnest(_profile_ids) as x where x is not null);
  if cardinality(_ids) not between 1 and 2 or cardinality(_ids) <> cardinality(_profile_ids) then
    raise exception 'a party is one or two people' using errcode = 'SC002';
  end if;
  if not _leader and not (auth.uid() = any (_ids)) then
    raise exception 'sign up a party you are in' using errcode = 'SC001';
  end if;

  if _rotation.status = 'open' then
    if not _leader and not public.supper_signup_window_open(_rotation.id) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
    _status := 'signed_up';
  elsif _rotation.status = 'published' then
    _status := 'waitlisted';
  else
    raise exception 'the rotation is not taking sign-ups' using errcode = 'SC003';
  end if;

  select count(*) into _valid
  from public.group_members gm
  join public.profiles p on p.id = gm.profile_id and p.org_id = gm.org_id
  where gm.org_id = _org
    and gm.group_id = _rotation.group_id
    and gm.profile_id = any (_ids)
    and p.role <> 'pending';
  if _valid <> cardinality(_ids) then
    raise exception 'everyone in a party is in the group' using errcode = 'SC002';
  end if;

  insert into public.supper_parties (org_id, rotation_id, group_id, status, created_by)
  values (_org, _rotation.id, _rotation.group_id, _status, auth.uid())
  returning id into _party;

  insert into public.supper_party_members (org_id, party_id, rotation_id, group_id, profile_id)
  select _org, _party, _rotation.id, _rotation.group_id, x
  from unnest(_ids) as x;

  return _party;
end;
$$;


ALTER FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) IS 'Signs up a party of one or two people for a rotation. Actor from auth.uid(); tenant anchor: the rotation row''s org, pinned against app_request_org_id(). A member must be in the party; someone with the supper_club permission may sign up any member of the group. Raises SC001, SC002, SC003, or 23505 when someone is already in a party this rotation.';



CREATE OR REPLACE FUNCTION "public"."supper_party_detail_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _rotation uuid := coalesce(new.rotation_id, old.rotation_id);
  _group uuid := coalesce(new.group_id, old.group_id);
begin
  if current_user = 'authenticated' then
    if public.has_group_permission(_group, 'supper_club') then
      if exists (select 1 from public.supper_rotations s where s.id = _rotation and s.status = 'ended') then
        raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
      end if;
    elsif not public.supper_signup_window_open(_rotation) then
      raise exception 'sign-ups are closed' using errcode = 'SC003';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and (new.party_id is distinct from old.party_id or new.rotation_id is distinct from old.rotation_id) then
    raise exception 'a detail stays with its party' using errcode = 'SC002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."supper_party_detail_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_party_drop_if_empty"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  delete from public.supper_replies r
  using public.suppers d, public.supper_seats st
  where r.supper_id = d.id
    and r.org_id = old.org_id
    and r.profile_id = old.profile_id
    and d.org_id = old.org_id
    and d.starts_at > pg_catalog.now()
    and st.table_id = d.table_id
    and st.party_id = old.party_id
    and st.org_id = old.org_id;

  -- Two partners leaving at once would each still see the other's row; the
  -- lock makes the second wait and see the party empty.
  perform 1 from public.supper_parties p
   where p.id = old.party_id and p.org_id = old.org_id
   for update;

  delete from public.supper_parties p
  where p.id = old.party_id
    and p.org_id = old.org_id
    and not exists (
      select 1 from public.supper_party_members m
      where m.party_id = old.party_id and m.org_id = old.org_id
    );
  return null;
end;
$$;


ALTER FUNCTION "public"."supper_party_drop_if_empty"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_party_members_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _row public.supper_party_members := coalesce(new, old);
  _party_status text;
  _count integer;
begin
  -- Cascades and definer paths run as the owner: leaving the group or deleting
  -- an account still takes a person out of an ended rotation's party.
  if current_user <> 'authenticated' then
    return _row;
  end if;

  if exists (select 1 from public.supper_rotations s where s.id = _row.rotation_id and s.status = 'ended') then
    raise exception 'an ended rotation keeps its parties' using errcode = 'SC003';
  end if;

  if not public.has_group_permission(_row.group_id, 'supper_club') and not public.supper_signup_window_open(_row.rotation_id) then
    raise exception 'sign-ups are closed' using errcode = 'SC003';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  select p.status into _party_status
  from public.supper_parties p
  where p.id = new.party_id
  for update;

  if _party_status is distinct from 'signed_up' and _party_status is distinct from 'waitlisted' then
    raise exception 'the party has withdrawn' using errcode = 'SC003';
  end if;

  select count(*) into _count from public.supper_party_members m where m.party_id = new.party_id;
  if _count >= 2 then
    raise exception 'a party is one or two people' using errcode = 'SC002';
  end if;

  if exists (select 1 from public.profiles p where p.id = new.profile_id and p.role = 'pending') then
    raise exception 'the person is not approved yet' using errcode = 'SC002';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."supper_party_members_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _rotation uuid;
  _group uuid;
  _n integer;
begin
  -- The lock makes a second save wait and then replace this one's list.
  select p.rotation_id, p.group_id into _rotation, _group from public.supper_parties p where p.id = _party_id
  for update;
  if _rotation is null then
    raise exception 'no party' using errcode = 'SC001';
  end if;
  delete from public.supper_party_unavailable_dates u where u.party_id = _party_id;
  insert into public.supper_party_unavailable_dates (party_id, rotation_date_id, rotation_id, group_id)
  select _party_id, x, _rotation, _group from unnest(coalesce(_rotation_date_ids, '{}')) as x;
  get diagnostics _n = row_count;
  return _n;
end;
$$;


ALTER FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) IS 'Replaces the dates a party can''t host in one transaction and returns how many it added. Security invoker: the unavailable dates rules decide who may.';



CREATE OR REPLACE FUNCTION "public"."supper_party_withdrawn"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.supper_seats
     set left_at = pg_catalog.now()
   where party_id = new.id
     and org_id = new.org_id
     and left_at is null;

  delete from public.supper_replies r
  using public.suppers d
  where r.supper_id = d.id
    and r.org_id = new.org_id
    and d.org_id = new.org_id
    and d.rotation_id = new.rotation_id
    and d.starts_at > pg_catalog.now()
    and r.profile_id in (
      select pm.profile_id from public.supper_party_members pm
      where pm.party_id = new.id and pm.org_id = new.org_id
    );
  return null;
end;
$$;


ALTER FUNCTION "public"."supper_party_withdrawn"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_reminder_claim"("_org_id" "uuid", "_supper_id" "uuid", "_supper_date" "date", "_starts_at" timestamp with time zone, "_host_party_id" "uuid") RETURNS TABLE("profile_id" "uuid", "email" "text", "first_name" "text", "preferred_name" "text")
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _supper public.suppers;
begin
  -- Held to commit, so a move or rehost waits for the claim rather than racing it.
  select * into _supper from public.suppers d where d.id = _supper_id for share;
  if _supper.id is null or _supper.org_id is distinct from _org_id then
    raise exception 'supper reminder claim rejected: supper % is not in org %', _supper_id, _org_id
      using errcode = 'SC010';
  end if;
  if _supper.starts_at is distinct from _starts_at or _supper.host_party_id is distinct from _host_party_id then
    return;
  end if;

  insert into public.supper_reminder_passes (org_id, supper_id, supper_date)
  values (_org_id, _supper_id, _supper_date)
  on conflict do nothing;

  if found then
    insert into public.supper_reminder_sends (org_id, supper_id, supper_date, profile_id)
    select _org_id, _supper_id, _supper_date, p.id
    from public.supper_seats st
    join public.supper_parties pa on pa.id = st.party_id and pa.org_id = _org_id and pa.status <> 'withdrawn'
    join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org_id
    join public.profiles p on p.id = pm.profile_id and p.org_id = _org_id
    where st.table_id = _supper.table_id
      and st.org_id = _org_id
      and st.left_at is null
      and p.email is not null
      and p.role <> 'pending'
      and p.email_supper_club
      and exists (
        select 1 from public.supper_rotations s
        where s.id = _supper.rotation_id and s.org_id = _org_id and s.status = 'published'
      )
      and exists (
        select 1 from public.group_settings gs
        where gs.group_id = _supper.group_id and gs.org_id = _org_id and gs.supper_club_enabled
      )
      and not exists (
        select 1 from public.supper_replies r
        where r.org_id = _org_id and r.supper_id = _supper_id and r.profile_id = p.id and r.status = 'not_going'
      );
  end if;

  return query
  with claimed as (
    update public.supper_reminder_sends x
       set claimed_at = pg_catalog.now()
     where x.org_id = _org_id
       and x.supper_id = _supper_id
       and x.supper_date = _supper_date
       and x.sent_at is null
       and (x.claimed_at is null or x.claimed_at < pg_catalog.now() - interval '10 minutes')
    returning x.profile_id
  )
  select c.profile_id, p.email, p.first_name, p.preferred_name
  from claimed c
  join public.profiles p on p.id = c.profile_id and p.org_id = _org_id
  where p.email is not null
    and p.role <> 'pending'
    and p.email_supper_club
    and exists (
      select 1
      from public.supper_seats st
      join public.supper_parties pa on pa.id = st.party_id and pa.org_id = _org_id and pa.status <> 'withdrawn'
      join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org_id
      where st.table_id = _supper.table_id and st.org_id = _org_id and st.left_at is null
        and pm.profile_id = p.id
    )
    and exists (
      select 1 from public.supper_rotations s
      where s.id = _supper.rotation_id and s.org_id = _org_id and s.status = 'published'
    )
    and exists (
      select 1 from public.group_settings gs
      where gs.group_id = _supper.group_id and gs.org_id = _org_id and gs.supper_club_enabled
    )
    and not exists (
      select 1 from public.supper_replies r
      where r.org_id = _org_id and r.supper_id = _supper_id and r.profile_id = p.id and r.status = 'not_going'
    );
end;
$$;


ALTER FUNCTION "public"."supper_reminder_claim"("_org_id" "uuid", "_supper_id" "uuid", "_supper_date" "date", "_starts_at" timestamp with time zone, "_host_party_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_reminder_claim"("_org_id" "uuid", "_supper_id" "uuid", "_supper_date" "date", "_starts_at" timestamp with time zone, "_host_party_id" "uuid") IS 'Starts the reminder pass for one supper on one local date when it has none, unless its start or host differs from the caller''s _starts_at and _host_party_id, fixing its recipients (the people seated at its table who have not said Not going and get Supper club email), then claims every unsent reminder in it and returns the people to mail who are still seated there. Tenant anchor: the supper''s own org_id, compared with _org_id; a mismatch raises SC010. service_role only.';



CREATE OR REPLACE FUNCTION "public"."supper_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  with doomed as (
    select p.supper_id, p.supper_date
    from public.supper_reminder_passes p
    where p.org_id = _org_id and p.supper_date < _before
    order by p.supper_date
    limit _limit
  ),
  gone as (
    delete from public.supper_reminder_passes p
    using doomed d
    where p.org_id = _org_id and p.supper_id = d.supper_id and p.supper_date = d.supper_date
    returning 1
  )
  select count(*)::integer from gone;
$$;


ALTER FUNCTION "public"."supper_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) IS 'Deletes at most _limit of one church''s supper reminder passes with a supper_date before _before, oldest first, and returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';



CREATE OR REPLACE FUNCTION "public"."supper_replies_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _supper uuid := coalesce(new.supper_id, old.supper_id);
  _profile uuid := coalesce(new.profile_id, old.profile_id);
  _taking_replies boolean;
begin
  if tg_op = 'UPDATE' and (new.supper_id is distinct from old.supper_id or new.profile_id is distinct from old.profile_id) then
    raise exception 'a reply stays with its supper and person' using errcode = 'SC002';
  end if;
  if tg_op <> 'DELETE' then
    new.replied_by := auth.uid();
    new.updated_at := pg_catalog.now();
  end if;

  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;

  -- Locked before the seats are read, so a reply that waited on a publish is
  -- checked against the seats it wrote. A reply that waited on a move finds
  -- the old replies cleared and is kept for the new start.
  _taking_replies := public.supper_reply_lock(_supper);

  if not exists (
    select 1
    from public.suppers d
    join public.supper_seats st on st.table_id = d.table_id and st.left_at is null
    join public.supper_parties p on p.id = st.party_id and p.status <> 'withdrawn'
    join public.supper_party_members pm on pm.party_id = st.party_id
    join public.supper_party_members me on me.party_id = st.party_id
    where d.id = _supper
      and pm.profile_id = _profile
      and me.profile_id = auth.uid()
  ) then
    raise exception 'the person is not at this table' using errcode = 'SC001';
  end if;

  if not _taking_replies then
    raise exception 'the supper is not taking replies' using errcode = 'SC003';
  end if;

  return coalesce(new, old);
end;
$$;


ALTER FUNCTION "public"."supper_replies_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_reply_lock"("_supper_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_request_org_id();
  _rotation uuid;
  _status text;
  _starts timestamptz;
begin
  if _org is null then
    return false;
  end if;

  -- Read unlocked: suppers_guard() keeps a supper in its rotation for every role.
  select d.rotation_id into _rotation
  from public.suppers d
  where d.id = _supper_id
    and d.org_id = _org
    and d.table_id = any (public.supper_my_table_ids());
  if _rotation is null then
    return false;
  end if;

  select s.status into _status
  from public.supper_rotations s
  where s.id = _rotation and s.org_id = _org
  for share;

  select d.starts_at into _starts
  from public.suppers d
  where d.id = _supper_id and d.org_id = _org
  for share;

  -- The clock, not now(): now() is the transaction's start, before any lock wait.
  return coalesce(_status = 'published' and _starts > pg_catalog.clock_timestamp(), false);
end;
$$;


ALTER FUNCTION "public"."supper_reply_lock"("_supper_id" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_reply_lock"("_supper_id" "uuid") IS 'Takes FOR SHARE on a supper''s rotation row and then on the supper row, held to the end of the transaction, and returns whether the rotation is published and the supper has not started, read from the locked rows. Called by supper_replies_guard() so a reply waits for a move, a rotation end or a publish in flight. Tenant anchor: app_request_org_id(), with both rows filtered on it; a caller not seated at the supper''s table locks nothing and gets false. Writes nothing. authenticated only.';



CREATE OR REPLACE FUNCTION "public"."supper_rotation_dates_carry"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  update public.suppers d
     set starts_at = new.starts_at
   where d.rotation_date_id = new.id
     and d.org_id = new.org_id
     and d.follows_rotation_date;
  return null;
end;
$$;


ALTER FUNCTION "public"."supper_rotation_dates_carry"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_rotation_dates_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _rotation uuid := coalesce(new.rotation_id, old.rotation_id);
  _status text;
  _starts date;
  _ends date;
  _zone text;
begin
  select s.status, s.starts_on, s.ends_on, o.timezone into _status, _starts, _ends, _zone
  from public.supper_rotations s
  join public.organizations o on o.id = s.org_id
  where s.id = _rotation;

  if _status = 'ended' then
    raise exception 'an ended rotation keeps its dates' using errcode = 'SC003';
  end if;
  if tg_op = 'DELETE' then
    -- Deleting the date deletes its suppers and their replies. A rotation being
    -- deleted is already gone here, so its dates still go with it.
    if _status is not null and exists (
      select 1 from public.suppers d
      where d.rotation_date_id = old.id and d.org_id = old.org_id and d.starts_at <= pg_catalog.now()
    ) then
      raise exception 'a date whose suppers have happened stays' using errcode = 'SC005';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.rotation_id is distinct from old.rotation_id then
    raise exception 'a date stays in its rotation' using errcode = 'SC002';
  end if;
  if (new.starts_at at time zone _zone)::date not between _starts and _ends then
    raise exception 'the date is outside the rotation' using errcode = 'SC004';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."supper_rotation_dates_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _group uuid;
  _status text;
  _list timestamptz[] := coalesce(_starts_at, '{}');
  _n integer;
begin
  select s.group_id, s.status into _group, _status
  from public.supper_rotations s where s.id = _rotation_id
  for update;
  if _group is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;
  if _status not in ('draft', 'open') then
    raise exception 'a published rotation changes one date at a time' using errcode = 'SC003';
  end if;
  delete from public.supper_rotation_dates sd
  where sd.rotation_id = _rotation_id and not (sd.starts_at = any (_list));
  insert into public.supper_rotation_dates (rotation_id, group_id, starts_at)
  select _rotation_id, _group, x
  from (select distinct x from unnest(_list) as x) as l
  where not exists (
    select 1 from public.supper_rotation_dates sd where sd.rotation_id = _rotation_id and sd.starts_at = l.x
  );
  select count(*)::integer into _n
  from public.supper_rotation_dates sd
  where sd.rotation_id = _rotation_id and sd.starts_at = any (_list);
  return _n;
end;
$$;


ALTER FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) IS 'Replaces a draft or open rotation''s dates in one transaction, keeping the id of each date still listed, and returns how many dates the rotation now has from the list. Raises SC003 once the rotation is published. Security invoker: the rotation dates rules decide who may.';



CREATE OR REPLACE FUNCTION "public"."supper_rotations_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if tg_op = 'INSERT' then
    if current_user = 'authenticated' and new.status <> 'draft' then
      raise exception 'a rotation starts as a draft' using errcode = 'SC003';
    end if;
    return new;
  end if;

  if new.group_id is distinct from old.group_id or new.org_id is distinct from old.org_id then
    raise exception 'a rotation stays in its group' using errcode = 'SC002';
  end if;

  if new.status is distinct from old.status then
    if current_user = 'authenticated'
      and not ((old.status = 'draft' and new.status = 'open') or (old.status = 'published' and new.status = 'ended')) then
      raise exception 'a rotation cannot go from % to %', old.status, new.status using errcode = 'SC003';
    end if;
    if new.status = 'ended' then
      new.ended_at := pg_catalog.now();
    end if;
  end if;

  if old.status in ('published', 'ended') and (
    new.format is distinct from old.format
    or new.starts_on is distinct from old.starts_on
    or new.ends_on is distinct from old.ends_on
    or new.length_months is distinct from old.length_months
    or new.repeat_kind is distinct from old.repeat_kind
    or new.repeat_weeks is distinct from old.repeat_weeks
    or new.repeat_week_of_month is distinct from old.repeat_week_of_month
    or new.weekday is distinct from old.weekday
    or new.table_size_min is distinct from old.table_size_min
    or new.table_size_max is distinct from old.table_size_max
  ) then
    raise exception 'a published rotation keeps its format, dates and table size' using errcode = 'SC003';
  end if;

  new.updated_at := pg_catalog.now();
  return new;
end;
$$;


ALTER FUNCTION "public"."supper_rotations_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_seat_signatures"("_rotation_id" "uuid", "_org_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select coalesce(jsonb_object_agg(x.profile_id, x.sig), '{}'::jsonb)
  from (
    select pm.profile_id,
           string_agg(
             d.rotation_date_id::text || ':' || coalesce(d.host_party_id::text, '-') || ':' || (
               select string_agg(st2.party_id::text, ',' order by st2.party_id)
               from public.supper_seats st2
               where st2.table_id = d.table_id and st2.org_id = _org_id and st2.left_at is null
             ),
             ';' order by d.rotation_date_id
           ) as sig
    from public.supper_party_members pm
    join public.supper_seats st on st.party_id = pm.party_id and st.org_id = _org_id and st.left_at is null
    join public.suppers d on d.table_id = st.table_id and d.org_id = _org_id
    where pm.rotation_id = _rotation_id
      and pm.org_id = _org_id
    group by pm.profile_id
  ) x;
$$;


ALTER FUNCTION "public"."supper_seat_signatures"("_rotation_id" "uuid", "_org_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_signup_window_open"("_rotation_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.supper_rotations s
    join public.organizations o on o.id = s.org_id
    where s.id = _rotation_id
      and s.status = 'open'
      and (pg_catalog.now() at time zone o.timezone)::date <= s.signup_closes_on
  );
$$;


ALTER FUNCTION "public"."supper_signup_window_open"("_rotation_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."supper_tablemate_party_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(distinct s.party_id), '{}')
  from public.supper_seats s
  where s.org_id = public.app_current_org_id()
    and s.left_at is null
    and s.table_id = any (public.supper_my_table_ids());
$$;


ALTER FUNCTION "public"."supper_tablemate_party_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_tablemate_party_ids"() IS 'The parties seated at the caller''s tables. Policy helper.';



CREATE OR REPLACE FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb" DEFAULT NULL::"jsonb") RETURNS TABLE("profile_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  _org uuid := public.app_request_org_id();
  _rotation public.supper_rotations;
  _body jsonb;
  _entry jsonb;
  _ord bigint;
  _table uuid;
  _party_ids uuid[];
  _host_dates uuid[];
  _kept uuid[] := '{}';
  _before jsonb;
  _after jsonb;
  _n integer;
begin
  if _org is null then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;

  select * into _rotation from public.supper_rotations s where s.id = _rotation_id for update;
  if _rotation.id is null or _rotation.org_id is distinct from _org or not public.has_group_permission(_rotation.group_id, 'supper_club') then
    raise exception 'no rotation' using errcode = 'SC001';
  end if;
  if _rotation.status not in ('open', 'published') then
    raise exception 'the rotation is not ready for tables' using errcode = 'SC003';
  end if;

  -- A withdrawal updates its party row, so it either lands before the checks
  -- below or waits for publish and then closes the seats it wrote.
  perform 1 from public.supper_parties p
   where p.rotation_id = _rotation.id and p.org_id = _org
   order by p.id
   for share;

  -- A date deleted after the checks below would leave the rotation published
  -- without its suppers and the draft gone, so a delete waits for publish.
  perform 1 from public.supper_rotation_dates sd
   where sd.rotation_id = _rotation.id and sd.org_id = _org
   order by sd.id
   for share;

  select d.body into _body from public.supper_drafts d
   where d.rotation_id = _rotation.id and d.org_id = _org
   for update;
  -- Compared under the draft row's lock, so a save either lands first and
  -- fails this check or waits for publish. Only the stored body is written.
  if _draft is not null and _body is distinct from _draft then
    raise exception 'the tables changed since they were confirmed' using errcode = 'SC006';
  end if;
  if _body is null or jsonb_typeof(_body -> 'tables') is distinct from 'array' then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;
  if jsonb_array_length(_body -> 'tables') = 0 then
    raise exception 'there is no draft to publish' using errcode = 'SC002';
  end if;

  -- Postgres may evaluate OR arms in any order, so the lists are known to be
  -- arrays before any array-only function reads them.
  if exists (
    select 1 from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
  ) then
    raise exception 'a table has a malformed party or host list' using errcode = 'SC002';
  end if;

  -- Every table lists parties of this rotation that have not withdrawn. Ids
  -- are checked before anything below casts them.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where jsonb_typeof(t -> 'partyIds') is distinct from 'array'
      or jsonb_typeof(t -> 'hosts') is distinct from 'array'
      or coalesce(t ->> 'tableId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or coalesce(t ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      or exists (
        select 1 from jsonb_array_elements(t -> 'partyIds') pid
        where jsonb_typeof(pid) is distinct from 'string'
          or (pid #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      )
      or exists (
        select 1 from jsonb_array_elements(t -> 'hosts') h
        where coalesce(h ->> 'rotationDateId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
          or coalesce(h ->> 'partyId', '') !~* '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$'
      )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;
  -- A table may list nobody only when every supper it sits on has happened:
  -- everyone there withdrew afterwards, and the table keeps that history.
  if exists (
    select 1 from jsonb_array_elements(_body -> 'tables') t
    where jsonb_array_length(t -> 'partyIds') = 0
      and (
        nullif(t ->> 'tableId', '') is null
        or exists (
          select 1 from public.supper_rotation_dates sd
          where sd.rotation_id = _rotation.id and sd.org_id = _org
            and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
            and not exists (
              select 1 from public.suppers d
              where d.table_id = nullif(t ->> 'tableId', '')::uuid and d.rotation_date_id = sd.id
                and d.org_id = _org and d.starts_at <= pg_catalog.now()
            )
        )
      )
  ) then
    raise exception 'a table needs people' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements_text(t -> 'partyIds') pid
    where not exists (
      select 1 from public.supper_parties p
      where p.id = pid::uuid and p.rotation_id = _rotation.id and p.org_id = _org
        and p.status in ('signed_up', 'waitlisted')
    )
  ) then
    raise exception 'a table lists a party not signed up this rotation' using errcode = 'SC002';
  end if;

  -- A table already published keeps its date.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
      and not exists (
        select 1 from public.supper_tables dt
        where dt.id = (t ->> 'tableId')::uuid and dt.rotation_id = _rotation.id and dt.org_id = _org
          and dt.rotation_date_id is not distinct from nullif(t ->> 'rotationDateId', '')::uuid
      )
  ) then
    raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    where nullif(t ->> 'tableId', '') is not null
    group by (t ->> 'tableId')::uuid
    having count(*) > 1
  ) then
    raise exception 'a table is listed twice' using errcode = 'SC002';
  end if;

  if _rotation.format = 'new_tables' then
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where not exists (
        select 1 from public.supper_rotation_dates sd
        where sd.id = nullif(t ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
      )
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by nullif(t ->> 'rotationDateId', '')::uuid, pid::uuid
      having count(*) > 1
    ) or exists (
      select 1 from public.supper_rotation_dates sd
      where sd.rotation_id = _rotation.id and sd.org_id = _org
        and not exists (
          select 1 from jsonb_array_elements(_body -> 'tables') t
          where nullif(t ->> 'rotationDateId', '')::uuid = sd.id
        )
    ) then
      raise exception 'every date has tables, and each date''s tables seat each party once' using errcode = 'SC002';
    end if;
  else
    if exists (
      select 1 from jsonb_array_elements(_body -> 'tables') t
      where nullif(t ->> 'rotationDateId', '') is not null
    ) or exists (
      select 1
      from jsonb_array_elements(_body -> 'tables') t,
           jsonb_array_elements_text(t -> 'partyIds') pid
      group by pid::uuid
      having count(*) > 1
    ) then
      raise exception 'each party sits at one table for the whole rotation' using errcode = 'SC002';
    end if;
  end if;

  if not exists (select 1 from public.supper_rotation_dates sd where sd.rotation_id = _rotation.id and sd.org_id = _org) then
    raise exception 'the rotation has no dates' using errcode = 'SC002';
  end if;

  -- Each table has exactly one host for each of its dates: every rotation date
  -- for a table kept for the whole rotation, its own date otherwise. The host is a party
  -- at the table that offered to host. A supper already held keeps the host
  -- it had, who may since have withdrawn, so the draft's entry for it is
  -- neither required nor checked.
  if exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t
    join public.supper_rotation_dates sd
      on sd.rotation_id = _rotation.id and sd.org_id = _org
     and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
    where (
      select count(*) from jsonb_array_elements(t -> 'hosts') h
      where nullif(h ->> 'rotationDateId', '')::uuid = sd.id and nullif(h ->> 'partyId', '') is not null
    ) <> 1
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid and d.rotation_date_id = sd.id
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
  ) or exists (
    select 1
    from jsonb_array_elements(_body -> 'tables') t,
         jsonb_array_elements(t -> 'hosts') h
    where nullif(h ->> 'partyId', '') is not null
      and not exists (
        select 1 from public.suppers d
        where d.table_id = nullif(t ->> 'tableId', '')::uuid
          and d.rotation_date_id = nullif(h ->> 'rotationDateId', '')::uuid
          and d.org_id = _org and d.starts_at <= pg_catalog.now()
      )
      and (
        not ((t -> 'partyIds') ? (h ->> 'partyId'))
        or not exists (
          select 1 from public.supper_parties p
          where p.id = (h ->> 'partyId')::uuid and p.rotation_id = _rotation.id and p.org_id = _org and p.can_host
        )
        or not exists (
          select 1 from public.supper_rotation_dates sd
          where sd.id = nullif(h ->> 'rotationDateId', '')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
            and (_rotation.format <> 'new_tables' or sd.id = nullif(t ->> 'rotationDateId', '')::uuid)
        )
      )
  ) then
    raise exception 'each supper needs one host from its table' using errcode = 'SC002';
  end if;

  -- A supper that has happened keeps its table: dropping the table would
  -- delete the supper and its replies. Its host is left as it was below.
  if exists (
    select 1 from public.suppers d
    where d.rotation_id = _rotation.id and d.org_id = _org and d.starts_at <= pg_catalog.now()
      and not exists (
        select 1 from jsonb_array_elements(_body -> 'tables') t
        where nullif(t ->> 'tableId', '')::uuid = d.table_id
      )
  ) then
    raise exception 'a supper that has happened keeps its table' using errcode = 'SC005';
  end if;

  _before := public.supper_seat_signatures(_rotation.id, _org);

  update public.supper_rotations
     set status = 'published', published_at = coalesce(published_at, pg_catalog.now())
   where id = _rotation.id and org_id = _org;
  get diagnostics _n = row_count;
  if _n <> 1 then
    raise exception 'the rotation could not be published' using errcode = 'SC003';
  end if;

  for _entry, _ord in
    select t, o from jsonb_array_elements(_body -> 'tables') with ordinality as x(t, o)
  loop
    _table := nullif(_entry ->> 'tableId', '')::uuid;
    if _table is null then
      insert into public.supper_tables (org_id, rotation_id, group_id, rotation_date_id, position)
      values (_org, _rotation.id, _rotation.group_id, nullif(_entry ->> 'rotationDateId', '')::uuid, _ord)
      returning id into _table;
    else
      update public.supper_tables set position = _ord
       where id = _table and rotation_id = _rotation.id and org_id = _org;
      get diagnostics _n = row_count;
      if _n <> 1 then
        raise exception 'a table is not one of this rotation''s' using errcode = 'SC002';
      end if;
    end if;
    _kept := _kept || _table;

    _party_ids := array(select x::uuid from jsonb_array_elements_text(_entry -> 'partyIds') as x);
    -- At a table with a supper held, a party leaves rather than losing the
    -- seat, which would take that supper's host and bring list with it. What
    -- it was to bring to suppers still to come goes.
    with gone as (
      update public.supper_seats st
         set left_at = pg_catalog.now()
       where st.table_id = _table and st.org_id = _org and st.left_at is null
         and not (st.party_id = any (_party_ids))
         and exists (
           select 1 from public.suppers d
           where d.table_id = _table and d.org_id = _org and d.starts_at <= pg_catalog.now()
         )
      returning st.party_id
    )
    delete from public.supper_contributions c
    using public.suppers d, gone
    where c.supper_id = d.id and c.party_id = gone.party_id and c.org_id = _org
      and d.org_id = _org and d.table_id = _table and d.starts_at > pg_catalog.now();
    delete from public.supper_seats st
     where st.table_id = _table and st.org_id = _org and st.left_at is null
       and not (st.party_id = any (_party_ids));
    insert into public.supper_seats as ds (org_id, table_id, party_id, rotation_id, group_id)
    select _org, _table, x, _rotation.id, _rotation.group_id from unnest(_party_ids) as x
    on conflict (table_id, party_id) do update
      set left_at = null, seated_at = pg_catalog.now()
      where ds.left_at is not null;

    _host_dates := array(
      select (h ->> 'rotationDateId')::uuid from jsonb_array_elements(_entry -> 'hosts') h
      where nullif(h ->> 'partyId', '') is not null
    );
    insert into public.suppers as dn (org_id, rotation_id, group_id, table_id, rotation_date_id, starts_at, host_party_id)
    select _org, _rotation.id, _rotation.group_id, _table, sd.id, sd.starts_at, (h ->> 'partyId')::uuid
    from jsonb_array_elements(_entry -> 'hosts') h
    join public.supper_rotation_dates sd
      on sd.id = (h ->> 'rotationDateId')::uuid and sd.rotation_id = _rotation.id and sd.org_id = _org
    where nullif(h ->> 'partyId', '') is not null
    on conflict (table_id, rotation_date_id) do update
      set host_party_id = excluded.host_party_id, host_unavailable = false
      where dn.host_party_id is distinct from excluded.host_party_id
        and dn.starts_at > pg_catalog.now();
    delete from public.suppers d
     where d.table_id = _table and d.org_id = _org
       and d.starts_at > pg_catalog.now()
       and not (d.rotation_date_id = any (_host_dates));
  end loop;

  delete from public.supper_tables dt
   where dt.rotation_id = _rotation.id and dt.org_id = _org
     and not (dt.id = any (_kept));

  -- Someone no longer at a supper's table has no reply to it. A supper that
  -- has happened keeps its replies, as it does on withdrawal.
  delete from public.supper_replies r
  using public.suppers d
  where r.supper_id = d.id
    and r.org_id = _org
    and d.org_id = _org
    and d.rotation_id = _rotation.id
    and d.starts_at > pg_catalog.now()
    and not exists (
      select 1
      from public.supper_seats st
      join public.supper_party_members pm on pm.party_id = st.party_id and pm.org_id = _org
      where st.table_id = d.table_id and st.org_id = _org and st.left_at is null
        and pm.profile_id = r.profile_id
    );

  update public.supper_parties p
     set status = 'signed_up'
   where p.rotation_id = _rotation.id and p.org_id = _org and p.status = 'waitlisted'
     and exists (
       select 1 from public.supper_seats st
       where st.party_id = p.id and st.org_id = _org and st.left_at is null
     );

  delete from public.supper_drafts d where d.rotation_id = _rotation.id and d.org_id = _org;

  _after := public.supper_seat_signatures(_rotation.id, _org);

  return query
  select k.key::uuid
  from (
    select jsonb_object_keys(_before) as key
    union
    select jsonb_object_keys(_after)
  ) k
  where (_before ->> k.key) is distinct from (_after ->> k.key);
end;
$_$;


ALTER FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb") IS 'Publishes the rotation''s stored draft (supper_drafts) as its tables, seats and suppers in one transaction, and returns the people whose tables or hosts changed. _draft, when given, is the draft the caller confirmed: it is compared with the stored draft under its row lock and never written, and a difference raises SC006 with nothing published. Actor from auth.uid(), who must hold the supper_club permission in the group; tenant anchor: the rotation row''s org, pinned against app_request_org_id(). A table may list no parties only when every supper it sits on has happened. Raises SC001, SC002, SC003, SC005 when the draft drops the table of a supper that has happened, or SC006; a held supper keeps its host whatever the draft says.';



CREATE OR REPLACE FUNCTION "public"."suppers_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  _status text;
  _starts date;
  _ends date;
  _zone text;
  -- The clock, not now(): now() is the transaction's start, before any lock wait.
  _now timestamptz := pg_catalog.clock_timestamp();
begin
  if new.table_id is distinct from old.table_id
    or new.rotation_date_id is distinct from old.rotation_date_id
    or new.rotation_id is distinct from old.rotation_id
    or new.group_id is distinct from old.group_id then
    raise exception 'a supper stays at its table and date' using errcode = 'SC002';
  end if;
  new.updated_at := pg_catalog.now();
  -- Depth 1 is a move of this supper itself; the rotation-date carry runs nested.
  if new.starts_at is distinct from old.starts_at and pg_catalog.pg_trigger_depth() = 1 then
    new.follows_rotation_date := false;
  end if;

  if current_user <> 'authenticated' then
    return new;
  end if;

  select s.status, s.starts_on, s.ends_on, o.timezone into _status, _starts, _ends, _zone
  from public.supper_rotations s
  join public.organizations o on o.id = s.org_id
  where s.id = new.rotation_id;

  if _status is distinct from 'published' then
    raise exception 'only a running rotation''s suppers change' using errcode = 'SC003';
  end if;

  if new.starts_at is distinct from old.starts_at then
    if old.starts_at <= _now then
      raise exception 'a supper that has happened keeps its date' using errcode = 'SC005';
    end if;
    if new.starts_at <= _now
      or (new.starts_at at time zone _zone)::date not between _starts and _ends then
      raise exception 'the new date is outside the rotation or has passed' using errcode = 'SC004';
    end if;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."suppers_guard"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.messages_caller_org(false);
  _group uuid;
begin
  select t.group_id into _group
  from public.teams t
  where t.id = _team_id and t.org_id = _org
  for update;
  if not found then
    raise exception 'no such team' using errcode = 'MS006';
  end if;
  if _on is null then
    raise exception 'say on or off' using errcode = 'MS005';
  end if;
  if not (public.is_admin() or public.is_team_lead(_team_id) or public.has_group_permission(_group, 'teams')) then
    raise exception 'only a team lead, someone who manages teams or a church admin sets a team''s chat'
      using errcode = 'MS003';
  end if;

  update public.teams t set chat_enabled = _on where t.id = _team_id and t.org_id = _org;
end;
$$;


ALTER FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) IS 'Turns a team''s chat on or off. For a team lead, someone with the teams permission in its group (leaders included) or a church admin (MS003). Tenant anchor: auth.uid()''s own profile; the team must be in that org (MS006).';



CREATE OR REPLACE FUNCTION "public"."team_member_requires_group_membership"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _group uuid;
begin
  -- A missing team is the FK's to refuse; a team with no group predates the
  -- group model and has nothing to check against. The lock waits out a move to
  -- another group, whose prune cannot see this seat, and reads where it landed.
  select t.group_id into _group
  from public.teams t
  where t.id = new.team_id and t.org_id = new.org_id
  for share of t;
  if _group is null then
    return new;
  end if;
  -- Shared with other seats, exclusive against a permission being given to
  -- the team: the insert policy runs after this, so it sees a permission
  -- committed while this waited.
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('public.team_permissions:team:' || new.team_id::text, 0));
  perform 1 from public.group_members gm
  where gm.group_id = _group
    and gm.org_id = new.org_id
    and gm.profile_id = new.profile_id
  for key share of gm;
  if not found then
    raise exception 'team_members: profile % is not a member of the group that owns team %',
      new.profile_id, new.team_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."team_member_requires_group_membership"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."team_moved_prunes_members"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  delete from public.team_members tm
  where tm.team_id = new.id
    and tm.org_id = new.org_id
    and not exists (
      select 1 from public.group_members gm
      where gm.group_id = new.group_id
        and gm.org_id = new.org_id
        and gm.profile_id = tm.profile_id);
  return new;
end;
$$;


ALTER FUNCTION "public"."team_moved_prunes_members"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."team_permissions_hold_team"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('public.team_permissions:team:' || new.team_id::text, 0));
  return new;
end;
$$;


ALTER FUNCTION "public"."team_permissions_hold_team"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."team_permissions_hold_team"() IS 'Trigger on team_permissions: takes the team''s advisory lock before a permission is given, the lock team_member_requires_group_membership() takes shared for a seat. Reads and writes no table.';



CREATE OR REPLACE FUNCTION "public"."teams_permission_team_guard"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  -- The service role, and a cascade from deleting the group or the church, pass.
  if auth.uid() is null
     or not exists (
       select 1 from public.team_permissions tp
       where tp.team_id = old.id and tp.org_id = old.org_id)
     or not exists (select 1 from public.groups g where g.id = old.group_id and g.org_id = old.org_id)
     or not exists (select 1 from public.organizations o where o.id = old.org_id) then
    return old;
  end if;
  if old.org_id = public.app_current_org_id()
     and (public.is_group_leader(old.group_id) or public.is_admin()) then
    return old;
  end if;
  raise exception 'only a group leader or a church admin deletes a team that carries permissions'
    using errcode = 'TP001';
end;
$$;


ALTER FUNCTION "public"."teams_permission_team_guard"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."teams_permission_team_guard"() IS 'Trigger on teams: refuses deleting a team that carries permissions (TP001) unless the caller leads its group or is a church admin. Tenant anchor: the deleted row''s own org_id, which must be the caller''s. The service role and a cascade from deleting the group or the church pass.';



CREATE OR REPLACE FUNCTION "public"."touch_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."touch_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."unlisted_household_ids"() RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(array_agg(h.family_id), '{}')
  from (select p.family_id
          from public.profiles p
         where p.org_id = public.app_current_org_id()
           and p.family_id is not null
           and p.role = any (array['member'::text, 'admin'::text])
         group by p.family_id
        having coalesce(bool_and(p.is_unlisted) filter (where p.has_login), bool_and(p.is_unlisted))) h;
$$;


ALTER FUNCTION "public"."unlisted_household_ids"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."unlisted_household_ids"() IS 'The caller''s church''s households where every member or church admin with an account is unlisted. A member without an account counts only where nobody in the household has one; pending accounts never count. Org from app_current_org_id(). Read by the family_units policy and families_directory_full; family_directory_people() states the same rule for one household.';



CREATE OR REPLACE FUNCTION "public"."unregister_push_device"("p_token" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _profile uuid := auth.uid();
  _org uuid;
begin
  select p.org_id into _org
  from public.profiles p
  where p.id = _profile;

  if _org is null then
    raise exception 'push device rejected: no profile for the caller'
      using errcode = '42501';
  end if;

  delete from public.push_devices d
  where d.expo_push_token = p_token
    and d.profile_id = _profile
    and d.org_id = _org;
end;
$$;


ALTER FUNCTION "public"."unregister_push_device"("p_token" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  _org uuid := public.app_request_org_id();
begin
  if _org is null
     or _kind is null or _kind not in ('view', 'error')
     or _pattern is null or not (_pattern = any (public.usage_page_patterns())) then
    return false;
  end if;

  -- Concurrent views of one page on one day wait on this row's lock for one
  -- single-row update; other pages and churches do not contend.
  insert into public.usage_counts as u (org_id, usage_date, kind, pattern, total)
  values (_org, (now() at time zone 'utc')::date, _kind, _pattern, 1)
  on conflict (org_id, usage_date, kind, pattern)
  do update set total = u.total + 1;

  return true;
end;
$$;


ALTER FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") IS 'Adds one to today''s count of a page view or error state for the caller''s church. Tenant anchor: app_request_org_id(), never a parameter. Returns false and writes nothing for an unknown pattern or kind, or a caller with no church. authenticated only.';



CREATE OR REPLACE FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) RETURNS TABLE("kind" "text", "pattern" "text", "total" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select u.kind, u.pattern, sum(u.total)::bigint
  from public.usage_counts u
  where u.org_id = _org_id
    and u.usage_date > (now() at time zone 'utc')::date - _days
  group by u.kind, u.pattern;
$$;


ALTER FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) IS 'Totals per kind and pattern for one church over the last _days UTC days. Invoker: RLS bounds request-client callers; _org_id bounds the service role.';



CREATE OR REPLACE FUNCTION "public"."usage_counts_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  with doomed as (
    select u.usage_date, u.kind, u.pattern
    from public.usage_counts u
    where u.org_id = _org_id and u.usage_date < _before
    order by u.usage_date
    limit _limit
  ),
  gone as (
    delete from public.usage_counts u
    using doomed d
    where u.org_id = _org_id and u.usage_date = d.usage_date
      and u.kind = d.kind and u.pattern = d.pattern
    returning 1
  )
  select count(*)::integer from gone;
$$;


ALTER FUNCTION "public"."usage_counts_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) OWNER TO "postgres";


COMMENT ON FUNCTION "public"."usage_counts_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) IS 'Deletes at most _limit of one church''s usage counts dated before _before, oldest first, and returns how many went. Tenant anchor: the _org_id predicate on every row it reads and deletes. service_role only.';



CREATE OR REPLACE FUNCTION "public"."usage_page_patterns"() RETURNS "text"[]
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select array[
    '/',
    '/admin',
    '/admin/families',
    '/admin/groups',
    '/admin/groups/[id]',
    '/admin/invite',
    '/admin/members',
    '/admin/members/[id]',
    '/admin/members/invite',
    '/admin/requests',
    '/admin/settings',
    '/admin/settings/church-records',
    '/admin/settings/email',
    '/admin/settings/role-changes',
    '/admin/usage',
    '/calendar',
    '/dashboard',
    '/directory',
    '/directory/anniversaries',
    '/directory/birthdays',
    '/directory/families',
    '/directory/groups',
    '/find-a-group',
    '/forgot-password',
    '/g/[groupId]/about',
    '/g/[groupId]/about/edit',
    '/g/[groupId]/announcements',
    '/g/[groupId]/announcements/[id]/edit',
    '/g/[groupId]/announcements/new',
    '/g/[groupId]/calendar',
    '/g/[groupId]/calendar/[id]',
    '/g/[groupId]/calendar/[id]/edit',
    '/g/[groupId]/calendar/new',
    '/g/[groupId]/dashboard',
    '/g/[groupId]/directory',
    '/g/[groupId]/directory/anniversaries',
    '/g/[groupId]/directory/birthdays',
    '/g/[groupId]/directory/families',
    '/g/[groupId]/directory/groups',
    '/g/[groupId]/give',
    '/g/[groupId]/give/[fundId]/edit',
    '/g/[groupId]/give/new',
    '/g/[groupId]/lectures',
    '/g/[groupId]/lectures/[id]',
    '/g/[groupId]/lectures/[id]/edit',
    '/g/[groupId]/lectures/new',
    '/g/[groupId]/lectures/series',
    '/g/[groupId]/lectures/series/[id]',
    '/g/[groupId]/lectures/series/[id]/edit',
    '/g/[groupId]/lectures/series/new',
    '/g/[groupId]/prayer',
    '/g/[groupId]/serving',
    '/g/[groupId]/serving/[teamId]',
    '/g/[groupId]/settings',
    '/g/[groupId]/settings/permissions',
    '/g/[groupId]/settings/details',
    '/g/[groupId]/settings/invites',
    '/g/[groupId]/settings/labels',
    '/g/[groupId]/settings/privacy',
    '/g/[groupId]/settings/requests',
    '/g/[groupId]/settings/serving',
    '/g/[groupId]/settings/teams',
    '/g/[groupId]/supper-club',
    '/g/[groupId]/supper-club/rotations/[rotationId]',
    '/g/[groupId]/supper-club/rotations/[rotationId]/edit',
    '/g/[groupId]/supper-club/rotations/[rotationId]/tables',
    '/g/[groupId]/supper-club/rotations/new',
    '/household',
    '/join/[token]',
    '/join/family/[token]',
    '/link-account/[token]',
    '/login',
    '/platform',
    '/platform/organizations',
    '/platform/organizations/[id]',
    '/platform/usage',
    '/privacy',
    '/profile',
    '/profile/setup',
    '/serving/go',
    '/settings',
    '/setup-account',
    '/terms',
    '/update-password'
  ]::text[];
$$;


ALTER FUNCTION "public"."usage_page_patterns"() OWNER TO "postgres";


COMMENT ON FUNCTION "public"."usage_page_patterns"() IS 'The route patterns usage_count_record() accepts: every page under app/, equal to PAGE_PATTERNS in lib/analytics/pagePattern.ts.';



CREATE OR REPLACE FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    AS $$
  select _author is not null and exists (
    select 1 from public.blocked_people b
    where b.blocker_id = _viewer and b.blocked_id = _author
  );
$$;


ALTER FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") OWNER TO "postgres";


COMMENT ON FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") IS 'True when _viewer (the caller''s auth.uid()) blocked _author. Security invoker: blocked_people''s policies limit it to the caller''s own blocks in their own org.';



CREATE TABLE IF NOT EXISTS "public"."about_page" (
    "body" "text" DEFAULT ''::"text" NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."about_page" OWNER TO "postgres";


COMMENT ON TABLE "public"."about_page" IS 'One row per group holding the About page body (BlockNote JSON). Keyed by group_id; created on first save.';



CREATE TABLE IF NOT EXISTS "public"."access_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "message" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "signup_token" "text",
    "token_expires_at" timestamp with time zone,
    "invite_token" "uuid",
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "approved_role" "text",
    "group_id" "uuid",
    "group_invite_id" "uuid",
    "group_approved_by" "uuid",
    "group_approved_at" timestamp with time zone,
    CONSTRAINT "access_requests_approved_role_check" CHECK ((("approved_role" IS NULL) OR ("approved_role" = ANY (ARRAY['member'::"text", 'admin'::"text"])))),
    CONSTRAINT "access_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'denied'::"text", 'awaiting_leader'::"text", 'leader_declined'::"text"])))
);


ALTER TABLE "public"."access_requests" OWNER TO "postgres";


COMMENT ON COLUMN "public"."access_requests"."status" IS 'pending waits for a church admin; approved holds (or held) a setup link; denied refuses the address in this church. awaiting_leader waits for a leader of group_id, through a link that asks first; leader_declined is a leader''s no, which refuses nothing beyond that request.';



COMMENT ON COLUMN "public"."access_requests"."approved_role" IS 'Role handle_new_user() grants when this approved request resolves a signup. NULL means the pre-Phase-4 behavior (member). Set to admin only by provision_organization() for the founding owner, or by an org admin within their own org.';



COMMENT ON COLUMN "public"."access_requests"."group_id" IS 'The group an invite link admits this person into. handle_new_user() enrols them there instead of falling back to the one-group rule.';



COMMENT ON COLUMN "public"."access_requests"."group_approved_by" IS 'The leader or member manager who approved this request into group_id before a church admin''s review; null when no leader was asked.';



COMMENT ON COLUMN "public"."access_requests"."group_approved_at" IS 'When group_approved_by approved the request.';



CREATE TABLE IF NOT EXISTS "public"."announcement_comment_push_sends" (
    "comment_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "claimed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "attempted_at" timestamp with time zone
);


ALTER TABLE "public"."announcement_comment_push_sends" OWNER TO "postgres";


COMMENT ON TABLE "public"."announcement_comment_push_sends" IS 'Which announcement comments the push job has claimed, so the announcement''s author gets one push per comment. Service key only.';



CREATE TABLE IF NOT EXISTS "public"."announcement_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "announcement_id" "uuid" NOT NULL,
    "author_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "body" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "edited_at" timestamp with time zone,
    CONSTRAINT "announcement_comments_body_check" CHECK ((("char_length"("body") <= 500) AND ("btrim"("body", ' 	
'::"text") <> ''::"text")))
);


ALTER TABLE "public"."announcement_comments" OWNER TO "postgres";


COMMENT ON TABLE "public"."announcement_comments" IS 'Comments on announcements. Read and added by whoever can read the announcement; edited by the writer only; deleted by the writer or by whoever manages the group''s announcements. Goes with its announcement and with its writer.';



CREATE TABLE IF NOT EXISTS "public"."announcement_push_sends" (
    "announcement_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "claimed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "attempted_at" timestamp with time zone
);


ALTER TABLE "public"."announcement_push_sends" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."announcement_reactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "announcement_id" "uuid" NOT NULL,
    "profile_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "emoji" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "announcement_reactions_emoji_check" CHECK (((("char_length"("emoji") >= 1) AND ("char_length"("emoji") <= 16)) AND ("octet_length"("emoji") <= 64)))
);


ALTER TABLE "public"."announcement_reactions" OWNER TO "postgres";


COMMENT ON TABLE "public"."announcement_reactions" IS 'Emoji reactions to announcements, one per person per emoji. Read and added by whoever can read the announcement; removed only by the person who reacted. Goes with its announcement and with the person.';



CREATE TABLE IF NOT EXISTS "public"."announcements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "content" "text" NOT NULL,
    "is_published" boolean DEFAULT false NOT NULL,
    "author_id" "uuid",
    "published_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."announcements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."blocked_people" (
    "blocker_id" "uuid" NOT NULL,
    "blocked_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "blocked_people_not_self" CHECK (("blocker_id" <> "blocked_id"))
);


ALTER TABLE "public"."blocked_people" OWNER TO "postgres";


COMMENT ON TABLE "public"."blocked_people" IS 'A person another person blocked. Either side''s row stops a new direct message between the two, either of them adding the other to a chat, and posting in their direct message. It does not stop someone else putting both in one chat: refusing that would tell that person a block exists. A person reads only the rows they made.';



CREATE TABLE IF NOT EXISTS "public"."calendar_subscription_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."calendar_subscription_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."class_teachers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "title" "text" DEFAULT 'Teacher'::"text" NOT NULL,
    "bio" "text" DEFAULT ''::"text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."class_teachers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."conversation_members" (
    "conversation_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "added_by" "uuid",
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "left_at" timestamp with time zone,
    "last_read_seq" bigint DEFAULT 0 NOT NULL,
    "muted" boolean DEFAULT false NOT NULL,
    CONSTRAINT "conversation_members_last_read_seq_check" CHECK (("last_read_seq" >= 0))
);


ALTER TABLE "public"."conversation_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."conversation_members" IS 'One person''s row in a conversation: their read point, as a sequence number, and mute. In a direct message or chat a row with no left_at is also what lets them in. In a group or team chat it grants nothing: access there is computed from group_members and team_members. A person reads only their own row.';



CREATE TABLE IF NOT EXISTS "public"."conversation_pending_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "change" "text" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "device_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "conversation_pending_changes_change_check" CHECK (("change" = ANY (ARRAY['add'::"text", 'remove'::"text"])))
);


ALTER TABLE "public"."conversation_pending_changes" OWNER TO "postgres";


COMMENT ON TABLE "public"."conversation_pending_changes" IS 'A membership change the server made that no commit carries yet: someone joined or left a group, team or chat, or registered or removed a device. Written by triggers once the conversation has its first commit, and by that first commit for each device it left out; the next member device commits it and conversation_commit() deletes the row. Access never waits for that commit: conversation_reader() is computed from current membership. Readable by whoever can read the conversation.';



CREATE TABLE IF NOT EXISTS "public"."conversations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "kind" "text" NOT NULL,
    "group_id" "uuid",
    "team_id" "uuid",
    "direct_key" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "epoch" bigint DEFAULT 0 NOT NULL,
    "last_seq" bigint DEFAULT 0 NOT NULL,
    CONSTRAINT "conversations_direct_matches_kind" CHECK ((("kind" = 'direct'::"text") = ("direct_key" IS NOT NULL))),
    CONSTRAINT "conversations_epoch_check" CHECK (("epoch" >= 0)),
    CONSTRAINT "conversations_group_matches_kind" CHECK ((("kind" = 'group'::"text") = ("group_id" IS NOT NULL))),
    CONSTRAINT "conversations_kind_check" CHECK (("kind" = ANY (ARRAY['direct'::"text", 'chat'::"text", 'group'::"text", 'team'::"text"]))),
    CONSTRAINT "conversations_last_seq_check" CHECK (("last_seq" >= 0)),
    CONSTRAINT "conversations_team_matches_kind" CHECK ((("kind" = 'team'::"text") = ("team_id" IS NOT NULL)))
);


ALTER TABLE "public"."conversations" OWNER TO "postgres";


COMMENT ON TABLE "public"."conversations" IS 'A direct message, a chat, a group''s chat or a team''s chat. Holds no name: a chat''s name travels encrypted inside the conversation. Group and team rows are made by a trigger with the group or team; direct messages and chats only by conversation_start_direct() and conversation_start_chat(). epoch and last_seq move only in mls_message_send() and conversation_commit(), under a lock on the row. Who can read one is decided only by conversation_reader().';



CREATE TABLE IF NOT EXISTS "public"."devices" (
    "id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "credential_key" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "devices_credential_key_check" CHECK ((("octet_length"("credential_key") >= 16) AND ("octet_length"("credential_key") <= 1024)))
);


ALTER TABLE "public"."devices" OWNER TO "postgres";


COMMENT ON TABLE "public"."devices" IS 'A phone that holds MLS keys for a person: one member of every conversation the person is in. Written only by device_register() and device_remove(); at most five per person. A person reads only their own rows.';



CREATE TABLE IF NOT EXISTS "public"."event_answer_counts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "occurrence_date" "date" NOT NULL,
    "family_id" "uuid",
    "profile_id" "uuid",
    "others_adults" smallint DEFAULT 0 NOT NULL,
    "others_kids" smallint DEFAULT 0 NOT NULL,
    "childcare_kids" smallint DEFAULT 0 NOT NULL,
    CONSTRAINT "event_answer_counts_childcare_kids_check" CHECK (("childcare_kids" >= 0)),
    CONSTRAINT "event_answer_counts_one_holder" CHECK ((("family_id" IS NULL) <> ("profile_id" IS NULL))),
    CONSTRAINT "event_answer_counts_others_adults_check" CHECK ((("others_adults" >= 0) AND ("others_adults" <= 9))),
    CONSTRAINT "event_answer_counts_others_kids_check" CHECK ((("others_kids" >= 0) AND ("others_kids" <= 9)))
);


ALTER TABLE "public"."event_answer_counts" OWNER TO "postgres";


COMMENT ON TABLE "public"."event_answer_counts" IS 'Others coming and childcare for one date of an event, one row per household, or per person with no household. Keyed like rsvps: the series'' own row and the series day. Written only by rsvp_set_for() and the settling triggers; a row lives only while someone it covers is Going.';



CREATE TABLE IF NOT EXISTS "public"."event_calendars" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "color" "text" DEFAULT '#B85C38'::"text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    CONSTRAINT "event_calendars_color_hex" CHECK ((("color" IS NULL) OR ("color" ~ '^#[0-9a-fA-F]{6}$'::"text")))
);


ALTER TABLE "public"."event_calendars" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."event_hosts" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."event_hosts" OWNER TO "postgres";


COMMENT ON TABLE "public"."event_hosts" IS 'The co-hosts of an event, on its root row, so they co-host every date of a repeating event. The person who made it is events.created_by and has no row here. Leaving the group removes the row. Decide access only through can_manage_event() and can_delete_event().';



CREATE TABLE IF NOT EXISTS "public"."event_reminder_passes" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "occurrence_date" "date" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."event_reminder_passes" OWNER TO "postgres";


COMMENT ON TABLE "public"."event_reminder_passes" IS 'One event reminder pass per event date. Its existence means that date''s reminder is handled. Read and written by the service key only; deleted with the event, and by the nightly job after its retention.';



CREATE TABLE IF NOT EXISTS "public"."event_reminder_sends" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "occurrence_date" "date" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "claimed_at" timestamp with time zone,
    "sent_at" timestamp with time zone
);


ALTER TABLE "public"."event_reminder_sends" OWNER TO "postgres";


COMMENT ON TABLE "public"."event_reminder_sends" IS 'One person''s reminder in a pass: claimed_at while a send is in flight, sent_at once Resend accepted it. Read and written by the service key only; goes with its pass and with the person.';



CREATE TABLE IF NOT EXISTS "public"."events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "location" "text",
    "start_time" timestamp with time zone NOT NULL,
    "end_time" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "calendar_id" "uuid",
    "is_rsvp_enabled" boolean DEFAULT true NOT NULL,
    "recurrence_frequency" "text",
    "recurrence_interval" integer DEFAULT 1 NOT NULL,
    "recurrence_end_mode" "text",
    "recurrence_count" integer,
    "recurrence_until" timestamp with time zone,
    "series_id" "uuid",
    "series_occurrence_date" timestamp with time zone,
    "meeting_url" "text",
    "meeting_id" "text",
    "meeting_passcode" "text",
    "meeting_show_on_dashboard" boolean DEFAULT true NOT NULL,
    "meeting_lead_minutes" integer DEFAULT 15 NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "is_cancelled" boolean DEFAULT false NOT NULL,
    "calendar_meeting_details" boolean,
    "calendar_event_notes" boolean,
    "calendar_event_location" boolean,
    "reminder_days_before" smallint DEFAULT 1 NOT NULL,
    "ask_head_counts" boolean DEFAULT false NOT NULL,
    "allow_others" boolean DEFAULT false NOT NULL,
    "others_limit" smallint DEFAULT 1 NOT NULL,
    "ask_childcare" boolean DEFAULT false NOT NULL,
    "show_attendee_list" boolean DEFAULT true NOT NULL,
    CONSTRAINT "events_is_cancelled_exception_only" CHECK (((NOT "is_cancelled") OR (("series_id" IS NOT NULL) AND ("series_occurrence_date" IS NOT NULL)))),
    CONSTRAINT "events_meeting_lead_minutes_check" CHECK ((("meeting_lead_minutes" >= 0) AND ("meeting_lead_minutes" <= 1440))),
    CONSTRAINT "events_others_limit_check" CHECK ((("others_limit" >= 1) AND ("others_limit" <= 9))),
    CONSTRAINT "events_recurrence_end_mode_check" CHECK (("recurrence_end_mode" = ANY (ARRAY['never'::"text", 'count'::"text", 'until'::"text"]))),
    CONSTRAINT "events_recurrence_frequency_check" CHECK (("recurrence_frequency" = ANY (ARRAY['daily'::"text", 'weekly'::"text", 'monthly'::"text", 'yearly'::"text"]))),
    CONSTRAINT "events_reminder_days_before_check" CHECK (("reminder_days_before" = ANY (ARRAY[0, 1, 2, 7])))
);


ALTER TABLE "public"."events" OWNER TO "postgres";


COMMENT ON COLUMN "public"."events"."calendar_meeting_details" IS 'Overrides group_settings.calendar_meeting_details for this event or series; null follows the group.';



COMMENT ON COLUMN "public"."events"."calendar_event_notes" IS 'Overrides group_settings.calendar_event_notes for this event or series; null follows the group.';



COMMENT ON COLUMN "public"."events"."calendar_event_location" IS 'Overrides group_settings.calendar_event_location for this event or series; null follows the group.';



COMMENT ON COLUMN "public"."events"."reminder_days_before" IS 'Days before the start that the reminder goes out: 1, 2 or 7, or 0 for none. On a repeating event it applies to every date; a date edited on its own follows its series and this column on its row is not read.';



COMMENT ON COLUMN "public"."events"."ask_head_counts" IS 'Show adult and kid totals on each date. Read only from the row answers name: a series'' own row, never a date edited on its own.';



COMMENT ON COLUMN "public"."events"."allow_others" IS 'A Going answer can bring others. Counts only while ask_head_counts is on, and only on the row answers name.';



COMMENT ON COLUMN "public"."events"."others_limit" IS 'Most others one household can bring to a date, adults and kids together. Kept while allow_others is off.';



COMMENT ON COLUMN "public"."events"."ask_childcare" IS 'A Going answer says how many kids need childcare. Counts only while ask_head_counts is on, and only on the row answers name.';



COMMENT ON COLUMN "public"."events"."show_attendee_list" IS 'Whether the group sees who answered Going or Maybe. Set on the row answers name: the one-time event or the series. Never read it from a date edited on its own, which always holds the default.';



CREATE TABLE IF NOT EXISTS "public"."family_units" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "family_name" "text" NOT NULL,
    "address_line1" "text",
    "address_line2" "text",
    "city" "text",
    "state" "text",
    "postal_code" "text",
    "phone_home" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "anniversary" "date",
    "photo_url" "text",
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "anniversary_month" smallint,
    "anniversary_day" smallint,
    "anniversary_year" smallint,
    "phone_profile_id" "uuid",
    CONSTRAINT "family_units_anniversary_day_check" CHECK ((("anniversary_day" >= 1) AND ("anniversary_day" <= (ARRAY[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])["anniversary_month"]))),
    CONSTRAINT "family_units_anniversary_month_check" CHECK ((("anniversary_month" >= 1) AND ("anniversary_month" <= 12))),
    CONSTRAINT "family_units_anniversary_parts_check" CHECK (((("anniversary_month" IS NULL) = ("anniversary_day" IS NULL)) AND (("anniversary_year" IS NULL) OR ("anniversary_month" IS NOT NULL)))),
    CONSTRAINT "family_units_anniversary_year_check" CHECK ((("anniversary_year" >= 1900) AND ("anniversary_year" <= 2100)))
);


ALTER TABLE "public"."family_units" OWNER TO "postgres";


COMMENT ON COLUMN "public"."family_units"."phone_profile_id" IS 'The household phone is this spouse''s mobile number, read live through the household views. phone_home is null while this is set.';



CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "role" "text" DEFAULT 'pending'::"text" NOT NULL,
    "phone" "text",
    "bio" "text",
    "approved_at" timestamp with time zone,
    "approved_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "first_name" "text",
    "last_name" "text",
    "preferred_name" "text",
    "avatar_url" "text",
    "email" "text",
    "phone_mobile" "text",
    "phone_home" "text",
    "phone_work" "text",
    "address_line1" "text",
    "address_line2" "text",
    "city" "text",
    "state" "text",
    "postal_code" "text",
    "birth_month" smallint,
    "birth_day" smallint,
    "birth_year" smallint,
    "anniversary" "date",
    "occupation" "text",
    "employer" "text",
    "family_id" "uuid",
    "is_unlisted" boolean DEFAULT false NOT NULL,
    "hide_email" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "relationship" "text" DEFAULT 'primary'::"text" NOT NULL,
    "setup_completed" boolean DEFAULT false NOT NULL,
    "email_announcements" boolean DEFAULT true NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "email_event_reminders" boolean DEFAULT true NOT NULL,
    "email_supper_club" boolean DEFAULT true NOT NULL,
    "gender" "text",
    "title" "text",
    "suffix" "text",
    "has_login" boolean DEFAULT true NOT NULL,
    "email_group_announcements" boolean DEFAULT true NOT NULL,
    "phonetic_first_name" "text",
    "phonetic_last_name" "text",
    "work_email" "text",
    "website_url" "text",
    "website_kind" "text",
    "social_profiles" "jsonb",
    CONSTRAINT "profiles_birth_day_check" CHECK ((("birth_day" >= 1) AND ("birth_day" <= 31))),
    CONSTRAINT "profiles_birth_month_check" CHECK ((("birth_month" >= 1) AND ("birth_month" <= 12))),
    CONSTRAINT "profiles_birth_year_check" CHECK ((("birth_year" >= 1900) AND ("birth_year" <= 2100))),
    CONSTRAINT "profiles_gender_check" CHECK (("gender" = ANY (ARRAY['male'::"text", 'female'::"text"]))),
    CONSTRAINT "profiles_phonetic_first_name_check" CHECK (((("char_length"("phonetic_first_name") >= 1) AND ("char_length"("phonetic_first_name") <= 100)) AND ("phonetic_first_name" = "btrim"("phonetic_first_name")))),
    CONSTRAINT "profiles_phonetic_last_name_check" CHECK (((("char_length"("phonetic_last_name") >= 1) AND ("char_length"("phonetic_last_name") <= 100)) AND ("phonetic_last_name" = "btrim"("phonetic_last_name")))),
    CONSTRAINT "profiles_relationship_check" CHECK (("relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text", 'child'::"text", 'parent'::"text", 'sibling'::"text", 'other'::"text"]))),
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['pending'::"text", 'member'::"text", 'admin'::"text"]))),
    CONSTRAINT "profiles_social_profiles_check" CHECK ("public"."social_profiles_valid"("social_profiles")),
    CONSTRAINT "profiles_suffix_check" CHECK ((("suffix" IS NULL) OR ((("char_length"("suffix") >= 1) AND ("char_length"("suffix") <= 20)) AND ("suffix" = "btrim"("suffix"))))),
    CONSTRAINT "profiles_title_check" CHECK ((("title" IS NULL) OR ((("char_length"("title") >= 1) AND ("char_length"("title") <= 40)) AND ("title" = "btrim"("title"))))),
    CONSTRAINT "profiles_website_kind_check" CHECK (("website_kind" = ANY (ARRAY['website'::"text", 'business'::"text"]))),
    CONSTRAINT "profiles_website_kind_needs_url_check" CHECK ((("website_kind" IS NULL) OR ("website_url" IS NOT NULL))),
    CONSTRAINT "profiles_website_url_check" CHECK ((("char_length"("website_url") <= 500) AND ("website_url" ~ '^https://[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:]]*)?$'::"text") AND (COALESCE(("substring"("website_url", '^https://[^/?#:]+:([0-9]+)'::"text"))::integer, 0) <= 65535))),
    CONSTRAINT "profiles_work_email_check" CHECK ((("char_length"("work_email") <= 254) AND ("work_email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'::"text")))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON COLUMN "public"."profiles"."email_event_reminders" IS 'False stops event reminder emails to this person. Separate from email_announcements; only the person can change it.';



COMMENT ON COLUMN "public"."profiles"."email_supper_club" IS 'False stops every Supper club email to this person: tables, moved suppers and reminders. Only the person can change it.';



COMMENT ON COLUMN "public"."profiles"."gender" IS 'Male or female, or null. Filters the directory; never shown as text there, and never a condition of joining a group.';



COMMENT ON COLUMN "public"."profiles"."title" IS 'Shown only on the person''s profile page and a group''s Leadership list.';



COMMENT ON COLUMN "public"."profiles"."suffix" IS 'Part of the name everywhere a name shows.';



COMMENT ON COLUMN "public"."profiles"."has_login" IS 'False for a member a leader added who has no way to sign in. Set only by handle_new_user(); no client can change it.';



COMMENT ON COLUMN "public"."profiles"."email_group_announcements" IS 'False stops announcement emails to this person. Separate from email_announcements, which is the serving switch; only the person can change it.';



COMMENT ON COLUMN "public"."profiles"."phonetic_first_name" IS 'How to say the first name, written as it sounds. Shown under the name in the directory; a saved contact''s phonetic first name.';



COMMENT ON COLUMN "public"."profiles"."phonetic_last_name" IS 'How to say the last name, written as it sounds. Shown under the name in the directory; a saved contact''s phonetic last name.';



COMMENT ON COLUMN "public"."profiles"."work_email" IS 'A work address the person chose to show in the directory. Unlike email, it is not a sign-in address and is not hidden.';



COMMENT ON COLUMN "public"."profiles"."website_url" IS 'One https link the person chose to show in the directory.';



COMMENT ON COLUMN "public"."profiles"."website_kind" IS 'The word shown with website_url: website (also when null) or business.';



COMMENT ON COLUMN "public"."profiles"."social_profiles" IS 'Service to username, one per service, keys from the fixed list in social_profiles_valid(). Never a link: read it through social_profile_links(), which builds the canonical link.';



CREATE OR REPLACE VIEW "public"."families_directory" WITH ("security_invoker"='true') AS
 SELECT "id",
    "family_name",
    "photo_url",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "postal_code",
        CASE
            WHEN ("phone_profile_id" IS NOT NULL) THEN ( SELECT "o"."phone_mobile"
               FROM "public"."profiles" "o"
              WHERE (("o"."id" = "f"."phone_profile_id") AND ("o"."org_id" = "f"."org_id") AND ("o"."family_id" = "f"."id") AND ("o"."is_unlisted" = false) AND ("o"."role" = ANY (ARRAY['member'::"text", 'admin'::"text"]))))
            ELSE "phone_home"
        END AS "phone_home",
    "anniversary",
    "created_at",
    "updated_at",
    "org_id"
   FROM "public"."family_units" "f"
  WHERE ("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"));


ALTER VIEW "public"."families_directory" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."families_directory_full" WITH ("security_invoker"='true') AS
 SELECT "id",
    "family_name",
    "photo_url",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "postal_code",
        CASE
            WHEN ("phone_profile_id" IS NOT NULL) THEN ( SELECT "o"."phone_mobile"
               FROM "public"."profiles" "o"
              WHERE (("o"."id" = "f"."phone_profile_id") AND ("o"."org_id" = "f"."org_id") AND ("o"."family_id" = "f"."id") AND ("o"."is_unlisted" = false) AND ("o"."role" = ANY (ARRAY['member'::"text", 'admin'::"text"]))))
            ELSE "phone_home"
        END AS "phone_home",
    "anniversary",
    "created_at",
    "updated_at",
    COALESCE(( SELECT "jsonb_agg"("jsonb_build_object"('id', "p"."id", 'first_name', "p"."first_name", 'last_name', "p"."last_name", 'preferred_name', "p"."preferred_name", 'suffix', "p"."suffix", 'avatar_url', "p"."avatar_url", 'relationship', "p"."relationship", 'is_class_member', true, 'phone_mobile', "p"."phone_mobile", 'birth_month', "p"."birth_month", 'birth_day', "p"."birth_day", 'birth_year', "p"."birth_year") ORDER BY "p"."relationship") AS "jsonb_agg"
           FROM "public"."profiles" "p"
          WHERE (("p"."family_id" = "f"."id") AND ("p"."org_id" = "f"."org_id") AND ("p"."is_unlisted" = false) AND ("p"."role" = ANY (ARRAY['member'::"text", 'admin'::"text"])))), '[]'::"jsonb") AS "members",
    "public"."family_directory_people"("id") AS "family_members_list",
    "org_id",
    "anniversary_month",
    "anniversary_day",
    "anniversary_year",
    "phone_profile_id"
   FROM "public"."family_units" "f"
  WHERE (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("id" <> ALL (( SELECT "public"."unlisted_household_ids"() AS "unlisted_household_ids")::"uuid"[])));


ALTER VIEW "public"."families_directory_full" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."family_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "family_member_id" "uuid" NOT NULL,
    "family_id" "uuid" NOT NULL,
    "invite_email" "text" NOT NULL,
    "token" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "sent_at" timestamp with time zone,
    "accepted_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."family_invites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."family_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "first_name" "text" NOT NULL,
    "last_name" "text",
    "preferred_name" "text",
    "birth_month" smallint,
    "birth_day" smallint,
    "birth_year" smallint,
    "relationship" "text" NOT NULL,
    "avatar_url" "text",
    "is_class_member" boolean DEFAULT false NOT NULL,
    "claimed_profile_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "graduation_year" smallint,
    "setup_key" "uuid",
    CONSTRAINT "family_members_birth_day_check" CHECK ((("birth_day" >= 1) AND ("birth_day" <= 31))),
    CONSTRAINT "family_members_birth_month_check" CHECK ((("birth_month" >= 1) AND ("birth_month" <= 12))),
    CONSTRAINT "family_members_birth_year_check" CHECK ((("birth_year" >= 1900) AND ("birth_year" <= 2100))),
    CONSTRAINT "family_members_graduation_year_check" CHECK ((("graduation_year" >= 2000) AND ("graduation_year" <= 2100))),
    CONSTRAINT "family_members_relationship_check" CHECK (("relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text", 'child'::"text", 'parent'::"text", 'sibling'::"text", 'other'::"text"])))
);


ALTER TABLE "public"."family_members" OWNER TO "postgres";


COMMENT ON COLUMN "public"."family_members"."graduation_year" IS 'Expected high-school graduation year; the grade shown is worked out from it on each school year''s 1 August. No rule ties it to relationship, so relabelling a graded person never fails; the app shows it for a child only.';



COMMENT ON COLUMN "public"."family_members"."setup_key" IS 'Client-made key, set only for people added in first-time setup. Unique per household, so a repeated save adds each person once.';



CREATE TABLE IF NOT EXISTS "public"."feedback" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "profile_id" "uuid",
    "type" "text" NOT NULL,
    "message" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    CONSTRAINT "feedback_message_check" CHECK ((("char_length"("message") >= 1) AND ("char_length"("message") <= 2000))),
    CONSTRAINT "feedback_type_check" CHECK (("type" = ANY (ARRAY['idea'::"text", 'problem'::"text"])))
);


ALTER TABLE "public"."feedback" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."giving_fund_methods" (
    "fund_id" "uuid" NOT NULL,
    "method" "text" NOT NULL,
    "custom_handle" "text" NOT NULL,
    "display_order" integer DEFAULT 0 NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    CONSTRAINT "giving_fund_methods_custom_handle_check" CHECK ((("char_length"("custom_handle") >= 1) AND ("char_length"("custom_handle") <= 120))),
    CONSTRAINT "giving_fund_methods_method_check" CHECK (("method" = ANY (ARRAY['venmo'::"text", 'paypal'::"text", 'cashapp'::"text", 'zelle'::"text", 'wallet'::"text"])))
);


ALTER TABLE "public"."giving_fund_methods" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."giving_funds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "steward_id" "uuid",
    "co_steward_id" "uuid",
    "steward_role" "text",
    "retire_on" "date",
    "is_active" boolean DEFAULT true NOT NULL,
    "display_order" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "needs_review" boolean DEFAULT false NOT NULL,
    CONSTRAINT "giving_funds_name_check" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 80))),
    CONSTRAINT "giving_funds_no_recipient_needs_review" CHECK ((("steward_id" IS NOT NULL) OR "needs_review")),
    CONSTRAINT "giving_funds_steward_role_check" CHECK ((("steward_role" IS NULL) OR ("char_length"("steward_role") <= 60)))
);


ALTER TABLE "public"."giving_funds" OWNER TO "postgres";


COMMENT ON COLUMN "public"."giving_funds"."needs_review" IS 'Set when the fund loses its recipient. Off Give until a leader of the group clears it. Only ever cleared by that leader; see giving_fund_recipients_guard().';



CREATE TABLE IF NOT EXISTS "public"."group_invite_uses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "invite_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "used_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "email" "text",
    "outcome" "text" NOT NULL,
    "profile_id" "uuid",
    "access_request_id" "uuid",
    CONSTRAINT "group_invite_uses_outcome_check" CHECK (("outcome" = ANY (ARRAY['signup_sent'::"text", 'joined'::"text", 'requested'::"text"]))),
    CONSTRAINT "group_invite_uses_signup_has_email" CHECK ((("outcome" <> 'signup_sent'::"text") OR ("email" IS NOT NULL)))
);


ALTER TABLE "public"."group_invite_uses" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_invite_uses" IS 'One row per redemption of a group invite. Written only by group_invite_redeem() and group_invite_join(); profile_id is stamped by handle_new_user() when the person signs up. outcome is signup_sent when the setup link was mailed at once, requested when the redemption waits for an approval (a church admin''s, or a leader''s through a link that asks first), joined when a member joined. The count per invite is what max_uses is compared against.';



CREATE TABLE IF NOT EXISTS "public"."group_invites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "token" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone,
    "max_uses" integer,
    "revoked_at" timestamp with time zone,
    "requires_approval" boolean DEFAULT false NOT NULL,
    CONSTRAINT "group_invites_max_uses_positive" CHECK ((("max_uses" IS NULL) OR ("max_uses" > 0)))
);


ALTER TABLE "public"."group_invites" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_invites" IS 'A link into one group. token is the plaintext the link carries; the row is read by the service client on /join/<token> and is the org anchor for everything that follows. Dead when revoked_at is set, expires_at has passed, or group_invite_uses holds max_uses rows. The nightly clean-up-expired-data job deletes it 90 days after it is revoked or expires; no client can delete it.';



COMMENT ON COLUMN "public"."group_invites"."requires_approval" IS 'When true, people who use the link wait for a leader or member manager of the group to approve them instead of joining or being mailed a setup link. Read by group_invite_redeem() and group_invite_join() at each use, so a change affects only later uses.';



CREATE TABLE IF NOT EXISTS "public"."group_join_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "group_invite_id" "uuid",
    CONSTRAINT "group_join_requests_reviewed_consistent" CHECK ((("status" = 'pending'::"text") = ("reviewed_at" IS NULL))),
    CONSTRAINT "group_join_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'declined'::"text"])))
);


ALTER TABLE "public"."group_join_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_join_requests" IS 'A member''s request to join a group under the approval policy. Written only by join_group_apply() and review_group_join_request(); read by the requester, the group''s leaders and org admins. Declined rows are the record and are never deleted by the app.';



COMMENT ON COLUMN "public"."group_join_requests"."group_invite_id" IS 'The invite link that asked before letting this member in; null for a request filed from Find a group.';



CREATE TABLE IF NOT EXISTS "public"."group_labels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "color" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "group_labels_color_check" CHECK ((("color" IS NULL) OR ("color" ~ '^#[0-9a-fA-F]{6}$'::"text"))),
    CONSTRAINT "group_labels_name_not_blank" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."group_labels" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_labels" IS 'A filter tag defined inside one group (Men, Women, Tuesday table). Attributes, not roles.';



CREATE TABLE IF NOT EXISTS "public"."group_member_labels" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "group_member_id" "uuid" NOT NULL,
    "label_id" "uuid" NOT NULL,
    "applied_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "applied_by" "uuid"
);


ALTER TABLE "public"."group_member_labels" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."group_member_permissions" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "permission" "public"."group_permission" NOT NULL,
    "granted_by" "uuid",
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_member_permissions" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_member_permissions" IS 'A permission a leader gave one member of their group. Leaving the group removes it. Leaders hold every permission without a row here, and a team can carry permissions for its members (team_permissions). Decide access only through has_group_permission().';



CREATE TABLE IF NOT EXISTS "public"."group_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "role" "text" DEFAULT 'member'::"text" NOT NULL,
    "joined_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "added_by" "uuid",
    CONSTRAINT "group_members_role_check" CHECK (("role" = ANY (ARRAY['leader'::"text", 'member'::"text"])))
);


ALTER TABLE "public"."group_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_members" IS 'Membership of a group. role = leader is the one permission role above member; display titles are free text on the about page, never permissions.';



CREATE TABLE IF NOT EXISTS "public"."group_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "requested_by" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "reviewed_by" "uuid",
    "reviewed_at" timestamp with time zone,
    "group_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "group_requests_name_not_blank" CHECK (("btrim"("name") <> ''::"text")),
    CONSTRAINT "group_requests_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'declined'::"text"])))
);


ALTER TABLE "public"."group_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_requests" IS 'A member''s request for a new group under the approval policy. Approval goes through group_request_approve(), which creates the group and links it here; decline is a plain UPDATE. Declined rows are the record and are never deleted by the app.';



CREATE TABLE IF NOT EXISTS "public"."group_settings" (
    "group_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "serving_link_mode" "text",
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "calendar_meeting_details" boolean DEFAULT true NOT NULL,
    "calendar_event_notes" boolean DEFAULT true NOT NULL,
    "calendar_event_location" boolean DEFAULT true NOT NULL,
    "event_reminders_enabled" boolean DEFAULT true NOT NULL,
    "event_reminder_default_days" smallint DEFAULT 1 NOT NULL,
    "supper_club_enabled" boolean DEFAULT false NOT NULL,
    "prayer_team_id" "uuid",
    "chat_enabled" boolean DEFAULT true NOT NULL,
    CONSTRAINT "group_settings_event_reminder_default_days_check" CHECK (("event_reminder_default_days" = ANY (ARRAY[1, 2, 7]))),
    CONSTRAINT "group_settings_serving_link_mode_check" CHECK (("serving_link_mode" = ANY (ARRAY['signed'::"text", 'login'::"text"])))
);


ALTER TABLE "public"."group_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."group_settings" IS 'Per-group settings: the serving email link mode, what a calendar event shows, event reminders and the Supper club. One row per group, created on first save; an absent row means the defaults.';



COMMENT ON COLUMN "public"."group_settings"."calendar_meeting_details" IS 'Calendar subscriptions include each online meeting''s link, ID and passcode; false links to the event page instead.';



COMMENT ON COLUMN "public"."group_settings"."calendar_event_notes" IS 'Calendar subscriptions include each event''s description; false links to the event page instead.';



COMMENT ON COLUMN "public"."group_settings"."calendar_event_location" IS 'Calendar subscriptions include each event''s location; false links to the event page instead.';



COMMENT ON COLUMN "public"."group_settings"."event_reminders_enabled" IS 'False sends no event reminders for the group, whatever each event chose; the events keep their choice.';



COMMENT ON COLUMN "public"."group_settings"."event_reminder_default_days" IS 'What Add event starts on for reminder_days_before. Changing it changes no existing event.';



COMMENT ON COLUMN "public"."group_settings"."supper_club_enabled" IS 'Shows the Supper club page in the group. Off hides it and sends no supper emails; every rotation and its rows stay.';



COMMENT ON COLUMN "public"."group_settings"."prayer_team_id" IS 'The group''s prayer team; null means it is off. Deleting the team turns it off.';



COMMENT ON COLUMN "public"."group_settings"."chat_enabled" IS 'The group''s chat switch. A group with no settings row has its chat on.';



CREATE TABLE IF NOT EXISTS "public"."groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_private" boolean DEFAULT false NOT NULL,
    "join_policy" "text" DEFAULT 'approval'::"text" NOT NULL,
    CONSTRAINT "groups_join_policy_check" CHECK (("join_policy" = ANY (ARRAY['open'::"text", 'approval'::"text"]))),
    CONSTRAINT "groups_name_not_blank" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."groups" OWNER TO "postgres";


COMMENT ON TABLE "public"."groups" IS 'A class or small group. Holds the content layer (calendar, announcements, lectures, serving, prayer, giving, roster). One level deep: no sub-groups.';



COMMENT ON COLUMN "public"."groups"."is_private" IS 'Hidden from discovery for non-members regardless of the org switch, and join_group() refuses it. Members and org admins still see the row through discoverable_groups().';



COMMENT ON COLUMN "public"."groups"."join_policy" IS 'open: join_group() enrols the caller at once. approval: join_group() files a group_join_requests row for a leader to review. Not consulted while is_private.';



CREATE TABLE IF NOT EXISTS "public"."key_packages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "device_id" "uuid" NOT NULL,
    "key_package" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_at" timestamp with time zone,
    "claimed_by" "uuid",
    "claimed_for_conversation" "uuid",
    CONSTRAINT "key_packages_claim_matches" CHECK ((("claimed_at" IS NULL) = ("claimed_for_conversation" IS NULL))),
    CONSTRAINT "key_packages_key_package_check" CHECK ((("octet_length"("key_package") >= 1) AND ("octet_length"("key_package") <= 4096)))
);


ALTER TABLE "public"."key_packages" OWNER TO "postgres";


COMMENT ON TABLE "public"."key_packages" IS 'A device''s supply of one-time MLS key packages. Written by key_packages_upload(); handed out once each by key_packages_claim(), only to someone who may post in a conversation the device''s owner can read. No client role reads the table.';



CREATE TABLE IF NOT EXISTS "public"."lecture_series" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "teacher" "text",
    "is_archived" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."lecture_series" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lectures" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "video_url" "text" NOT NULL,
    "lecture_date" "date",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "series_id" "uuid",
    "week_number" integer,
    "scripture_reference" "text",
    "summary" "text",
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."lectures" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."member_without_account_adds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "first_name" "text" NOT NULL,
    "last_name" "text" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "member_without_account_adds_first_name_check" CHECK (((("char_length"("first_name") >= 1) AND ("char_length"("first_name") <= 100)) AND ("first_name" = "btrim"("first_name")))),
    CONSTRAINT "member_without_account_adds_last_name_check" CHECK (((("char_length"("last_name") >= 1) AND ("char_length"("last_name") <= 100)) AND ("last_name" = "btrim"("last_name"))))
);


ALTER TABLE "public"."member_without_account_adds" OWNER TO "postgres";


COMMENT ON TABLE "public"."member_without_account_adds" IS 'One row while a leader is adding a member without an account: written by the leader under RLS, then matched by id and deleted by handle_new_user() when the server creates the auth user. Normally empty.';



CREATE TABLE IF NOT EXISTS "public"."message_removals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "message_id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "removed_by" "uuid",
    "removed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."message_removals" OWNER TO "postgres";


COMMENT ON TABLE "public"."message_removals" IS 'A message a church admin removed. The row is the server''s word that a church admin did it: only report_remove_message() writes it, after checking is_admin(), and no client role inserts, updates or deletes. Phones hide the message when they read the row. The mls_messages row stays, so the conversation''s order is untouched. Read by whoever can read the conversation and by whoever can review its reports.';



CREATE TABLE IF NOT EXISTS "public"."messages_backup_tries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "tried_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."messages_backup_tries" OWNER TO "postgres";


COMMENT ON TABLE "public"."messages_backup_tries" IS 'Each time a person''s phone read their backup''s ciphertext to try a key, kept for an hour. Holds a person and a time: nothing of the key or whether it was right. Written and read only by messages_backup_fetch(); no client role reads or writes it.';



CREATE TABLE IF NOT EXISTS "public"."messages_backups" (
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "key_id" "uuid" NOT NULL,
    "ciphertext" "bytea" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "messages_backups_ciphertext_check" CHECK ((("octet_length"("ciphertext") >= 1) AND ("octet_length"("ciphertext") <= 10485760)))
);


ALTER TABLE "public"."messages_backups" OWNER TO "postgres";


COMMENT ON TABLE "public"."messages_backups" IS 'One person''s Messages backup: their opened messages, sealed on their phone with AES-256-GCM under a key derived (Argon2id) from their Messages key, which never leaves the phone except where they save it. One row per person; the server cannot open it and holds nothing that checks a key. The owner writes and deletes their own row; the ciphertext is read only through messages_backup_fetch(), which limits how often. Goes with the profile.';



COMMENT ON COLUMN "public"."messages_backups"."key_id" IS 'A random id the phone makes with each Messages key, not derived from it. A phone keeps the backup current only while this is its own key''s id, so once another phone makes a new key, no phone holding the old one writes over it.';



COMMENT ON COLUMN "public"."messages_backups"."ciphertext" IS 'The sealed backup, opaque to the server. Not granted to any client role for select: read it with messages_backup_fetch().';



CREATE TABLE IF NOT EXISTS "public"."mls_message_senders" (
    "message_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL
);


ALTER TABLE "public"."mls_message_senders" OWNER TO "postgres";


COMMENT ON TABLE "public"."mls_message_senders" IS 'Who sent each application message and proposal, kept when the sending device is removed and deleted with the sender''s account. Written by mls_message_send(), read by message_report(). No client role reads or writes it.';



CREATE TABLE IF NOT EXISTS "public"."mls_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "seq" bigint NOT NULL,
    "sender_device_id" "uuid",
    "content_type" "text" NOT NULL,
    "epoch" bigint NOT NULL,
    "ciphertext" "bytea" NOT NULL,
    "recipient_device_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notify" boolean DEFAULT false NOT NULL,
    CONSTRAINT "mls_messages_ciphertext_check" CHECK ((("octet_length"("ciphertext") >= 1) AND ("octet_length"("ciphertext") <= 1048576))),
    CONSTRAINT "mls_messages_content_type_check" CHECK (("content_type" = ANY (ARRAY['application'::"text", 'commit'::"text", 'welcome'::"text", 'proposal'::"text"]))),
    CONSTRAINT "mls_messages_epoch_check" CHECK (("epoch" >= 0)),
    CONSTRAINT "mls_messages_recipient_only_on_welcome" CHECK ((("content_type" = 'welcome'::"text") OR ("recipient_device_id" IS NULL))),
    CONSTRAINT "mls_messages_seq_check" CHECK (("seq" > 0)),
    CONSTRAINT "mls_messages_welcome_has_recipient" CHECK ((("content_type" <> 'welcome'::"text") OR ("recipient_device_id" IS NOT NULL)))
);


ALTER TABLE "public"."mls_messages" OWNER TO "postgres";


COMMENT ON TABLE "public"."mls_messages" IS 'One MLS message: an application message (text, a reaction, an edit, a delete, a mention, Seen, Typing…, all indistinguishable here but for the notify mark, which says only that the row is worth a notification), a commit, a welcome or a proposal. ciphertext is opaque to the server. Written only by mls_message_send() and conversation_commit(), which assign seq; no client role inserts, updates or deletes. Kept until its conversation goes. The unique (conversation_id, seq) index serves rows after and before a sequence number.';



COMMENT ON COLUMN "public"."mls_messages"."notify" IS 'True when the sender''s phone asked for a notification for this application message: a new text, photo or mention. Edits, deletes, reactions, Seen and Typing… are false, as are commits, welcomes and proposals. It reveals that a row is worth a notification, never its text, its author in the chat or whom it mentions. Set only by mls_message_send(..., _notify).';



CREATE TABLE IF NOT EXISTS "public"."org_domain_worker_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "domain" "text" NOT NULL,
    "event" "text" NOT NULL,
    "detail" "text",
    "acknowledged_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "org_domain_worker_events_event_check" CHECK (("event" = ANY (ARRAY['attach_permanent_failure'::"text", 'detached'::"text"])))
);


ALTER TABLE "public"."org_domain_worker_events" OWNER TO "postgres";


COMMENT ON TABLE "public"."org_domain_worker_events" IS 'Append-only outcome log written by the attach-org-domains worker (service role, explicit org_id on every insert) and acknowledged from /platform/domains. attach_permanent_failure: a Vercel 409/403/402 — the row is skipped until acknowledged. detached: the tombstone was hard-deleted after Vercel confirmed removal — the operator''s cue to delist the name from the auth redirect allowlist.';



CREATE TABLE IF NOT EXISTS "public"."org_domains" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "domain" "text" NOT NULL,
    "status" "public"."org_domain_status" DEFAULT 'pending'::"public"."org_domain_status" NOT NULL,
    "verification_token" "text" DEFAULT "encode"("extensions"."gen_random_bytes"(16), 'hex'::"text") NOT NULL,
    "verified_at" timestamp with time zone,
    "attached_at" timestamp with time zone,
    "attach_claimed_at" timestamp with time zone,
    "attach_claim_token" "uuid",
    "last_checked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "org_domains_domain_shape" CHECK ((("domain" = "lower"("domain")) AND (("length"("domain") >= 4) AND ("length"("domain") <= 253)) AND ("domain" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'::"text")))
);


ALTER TABLE "public"."org_domains" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."org_email_limits" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "daily_cap" integer DEFAULT 500 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "org_email_limits_cap_sane" CHECK ((("daily_cap" >= 0) AND ("daily_cap" <= 100000)))
);


ALTER TABLE "public"."org_email_limits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."org_email_usage" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "usage_date" "date" DEFAULT (("now"() AT TIME ZONE 'utc'::"text"))::"date" NOT NULL,
    "sent_count" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "org_email_usage_sent_count_check" CHECK (("sent_count" >= 0))
);


ALTER TABLE "public"."org_email_usage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."organizations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "branding" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "public"."org_status" DEFAULT 'active'::"public"."org_status" NOT NULL,
    "custom_email_domain_enabled" boolean DEFAULT false NOT NULL,
    "directory_visibility" "text" DEFAULT 'shared_groups'::"text" NOT NULL,
    "group_creation_policy" "text" DEFAULT 'approval'::"text" NOT NULL,
    "group_discovery" boolean DEFAULT true NOT NULL,
    "timezone" "text" DEFAULT 'America/New_York'::"text" NOT NULL,
    "prayer_request_retention_months" integer,
    "invite_link_policy" "text" DEFAULT 'join'::"text" NOT NULL,
    "messages_enabled" boolean DEFAULT false NOT NULL,
    CONSTRAINT "organizations_directory_visibility_check" CHECK (("directory_visibility" = ANY (ARRAY['shared_groups'::"text", 'org'::"text"]))),
    CONSTRAINT "organizations_group_creation_policy_check" CHECK (("group_creation_policy" = ANY (ARRAY['open'::"text", 'approval'::"text", 'admins'::"text"]))),
    CONSTRAINT "organizations_invite_link_policy_check" CHECK (("invite_link_policy" = ANY (ARRAY['join'::"text", 'ask_admin'::"text"]))),
    CONSTRAINT "organizations_prayer_request_retention_months_check" CHECK (("prayer_request_retention_months" = ANY (ARRAY[6, 12, 24])))
);


ALTER TABLE "public"."organizations" OWNER TO "postgres";


COMMENT ON COLUMN "public"."organizations"."custom_email_domain_enabled" IS 'Platform-operator-only gate on custom sending-domain claims. Flippable only from /platform (app/api/platform/organizations/[id]/route.ts); never exposed to the org''s own admin.';



COMMENT ON COLUMN "public"."organizations"."directory_visibility" IS 'Security boundary read by the profiles, family_units and family_members SELECT policies, not a preference. shared_groups: a member reads only people who share a group with them. org: every approved member reads the whole directory.';



COMMENT ON COLUMN "public"."organizations"."group_creation_policy" IS 'Who may create a group. open: any approved member, live at once. approval: a member files a request an org admin approves. admins: org admins only. Read by group_create() and the group_requests INSERT policy, so a security boundary, not a preference.';



COMMENT ON COLUMN "public"."organizations"."group_discovery" IS 'Ceiling for group discovery. false: members see only the groups they belong to and join_group() refuses every group. Read by discoverable_groups() and join_group(), never by a policy.';



COMMENT ON COLUMN "public"."organizations"."timezone" IS 'IANA zone every event time is entered and displayed in. organizations_timezone_check() refuses anything but an exact IANA name; the app falls back to its configured default only when no org row resolves.';



COMMENT ON COLUMN "public"."organizations"."prayer_request_retention_months" IS 'Age in months, from created_at, at which the nightly job deletes a prayer request. NULL keeps them.';



COMMENT ON COLUMN "public"."organizations"."invite_link_policy" IS 'What a group invite link does for someone without an account: ''join'' emails the setup link at once, ''ask_admin'' waits for a church admin to approve the request. Enforced by group_invite_redeem().';



COMMENT ON COLUMN "public"."organizations"."messages_enabled" IS 'Church setting Messages. Off by default. Off hides every conversation and refuses every row, in the policies and in the insert trigger on mls_messages.';



CREATE TABLE IF NOT EXISTS "public"."platform_admins" (
    "profile_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."platform_admins" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."prayer_comments" (
    "id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "request_id" "uuid" NOT NULL,
    "writer_id" "uuid",
    "writer_hash" "text",
    "body_ciphertext" "text" NOT NULL,
    "only_asker" boolean DEFAULT false NOT NULL,
    "hide_name" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "prayer_comments_hidden_has_hash" CHECK (("hide_name" = ("writer_hash" IS NOT NULL))),
    CONSTRAINT "prayer_comments_one_writer" CHECK (("num_nonnulls"("writer_id", "writer_hash") = 1))
);


ALTER TABLE "public"."prayer_comments" OWNER TO "postgres";


COMMENT ON TABLE "public"."prayer_comments" IS 'Comments on prayer requests: text sealed by the server, a hidden-name writer stored only as a keyed hash. Clients read the comments on requests they can read (private ones only as their named writer or named asker) and write nothing; the server writes with the service key after reading the request as the signed-in person. Goes with its request and, when named, with its writer.';



CREATE TABLE IF NOT EXISTS "public"."prayer_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "author_id" "uuid",
    "body" "text",
    "is_anonymous" boolean DEFAULT false NOT NULL,
    "is_answered" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "body_ciphertext" "text",
    "author_hash" "text",
    "audience" "public"."prayer_audience" DEFAULT 'group'::"public"."prayer_audience" NOT NULL,
    "prayer_team_id" "uuid",
    CONSTRAINT "prayer_requests_audience_shape" CHECK (((("audience" = 'group'::"public"."prayer_audience") AND ("prayer_team_id" IS NULL)) OR (("audience" = 'prayer_team'::"public"."prayer_audience") AND (NOT "is_anonymous") AND ("author_id" IS NOT NULL)))),
    CONSTRAINT "prayer_requests_body_check" CHECK ((("char_length"("body") >= 1) AND ("char_length"("body") <= 2000))),
    CONSTRAINT "prayer_requests_named_has_author" CHECK (("is_anonymous" OR ("author_id" IS NOT NULL))),
    CONSTRAINT "prayer_requests_one_author" CHECK (("num_nonnulls"("author_id", "author_hash") = 1)),
    CONSTRAINT "prayer_requests_one_body" CHECK (("num_nonnulls"("body", "body_ciphertext") = 1))
);


ALTER TABLE "public"."prayer_requests" OWNER TO "postgres";


COMMENT ON COLUMN "public"."prayer_requests"."audience" IS 'group: the whole group reads it. prayer_team: only the poster and the members of prayer_team_id while it is the group''s prayer team; always named.';



CREATE TABLE IF NOT EXISTS "public"."prayer_responses" (
    "request_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."prayer_responses" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."prayer_wall" WITH ("security_invoker"='true') AS
 SELECT "r"."id",
    "r"."body",
    "r"."is_anonymous",
    "r"."is_answered",
    "r"."created_at",
    COALESCE(("a"."author_id" = ( SELECT "auth"."uid"() AS "uid")), false) AS "mine",
    "p"."first_name",
    "p"."last_name",
    "p"."preferred_name",
    "p"."avatar_url",
    COALESCE("pc"."praying_count", 0) AS "praying_count",
    COALESCE("pc"."i_am_praying", false) AS "i_am_praying",
    "r"."org_id",
    "r"."group_id",
    "r"."body_ciphertext",
    "r"."author_hash",
    "p"."suffix",
    "r"."audience",
    "r"."prayer_team_id",
    "r"."updated_at",
    "public"."can_moderate_prayer_request"("r"."id") AS "can_moderate"
   FROM ((("public"."prayer_requests" "r"
     CROSS JOIN LATERAL ( SELECT "public"."prayer_request_visible_author"("r"."id") AS "author_id"
         OFFSET 0) "a")
     LEFT JOIN "public"."profiles" "p" ON ((("p"."id" = "a"."author_id") AND ("p"."org_id" = "r"."org_id"))))
     LEFT JOIN LATERAL ( SELECT ("count"(*))::integer AS "praying_count",
            "bool_or"(("pr"."profile_id" = ( SELECT "auth"."uid"() AS "uid"))) AS "i_am_praying"
           FROM "public"."prayer_responses" "pr"
          WHERE (("pr"."request_id" = "r"."id") AND ("pr"."org_id" = "r"."org_id"))) "pc" ON (true))
  WHERE ("r"."org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"));


ALTER VIEW "public"."prayer_wall" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."profiles_directory" AS
SELECT
    NULL::"uuid" AS "id",
    NULL::"text" AS "first_name",
    NULL::"text" AS "last_name",
    NULL::"text" AS "preferred_name",
    NULL::"text" AS "avatar_url",
    NULL::"text" AS "role",
    NULL::"text" AS "relationship",
    NULL::"text" AS "bio",
    NULL::"uuid" AS "family_id",
    NULL::timestamp with time zone AS "created_at",
    NULL::"text" AS "email",
    NULL::"text" AS "phone_mobile",
    NULL::"text" AS "phone_home",
    NULL::"text" AS "phone_work",
    NULL::"text" AS "address_line1",
    NULL::"text" AS "address_line2",
    NULL::"text" AS "city",
    NULL::"text" AS "state",
    NULL::"text" AS "postal_code",
    NULL::smallint AS "birth_month",
    NULL::smallint AS "birth_day",
    NULL::smallint AS "birth_year",
    NULL::"date" AS "anniversary",
    NULL::"text" AS "occupation",
    NULL::"text" AS "employer",
    NULL::"jsonb" AS "groups",
    NULL::"uuid" AS "org_id",
    NULL::"text" AS "suffix",
    NULL::"text" AS "gender",
    NULL::boolean AS "has_login",
    NULL::"text" AS "phonetic_first_name",
    NULL::"text" AS "phonetic_last_name",
    NULL::"text" AS "work_email",
    NULL::"text" AS "website_url",
    NULL::"text" AS "website_kind",
    NULL::"jsonb" AS "social_profiles";


ALTER VIEW "public"."profiles_directory" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."push_devices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "expo_push_token" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "event_reminders" boolean DEFAULT true NOT NULL,
    "announcements" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "messages" boolean DEFAULT true NOT NULL,
    CONSTRAINT "push_devices_expo_push_token_check" CHECK (("expo_push_token" ~ '^Expo(nent)?PushToken\[[^]]{1,200}\]$'::"text")),
    CONSTRAINT "push_devices_platform_check" CHECK (("platform" = ANY (ARRAY['ios'::"text", 'android'::"text"])))
);


ALTER TABLE "public"."push_devices" OWNER TO "postgres";


COMMENT ON COLUMN "public"."push_devices"."messages" IS 'This phone''s switch for message notifications.';



CREATE TABLE IF NOT EXISTS "public"."queued_emails" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid",
    "announcement_id" "uuid",
    "payload" "jsonb" NOT NULL,
    "idempotency_key" "text" NOT NULL,
    "send_after" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "claimed_at" timestamp with time zone,
    "attempts" smallint DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "queued_emails_expires_after_created" CHECK (("expires_at" > "created_at"))
);


ALTER TABLE "public"."queued_emails" OWNER TO "postgres";


COMMENT ON TABLE "public"."queued_emails" IS 'Emails waiting to be sent: new announcements, and emails Resend refused for its quota. Deleted once sent or expired. Service key only.';



CREATE TABLE IF NOT EXISTS "public"."records_child_suggestions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "external_person_id" "text" NOT NULL,
    "state" "text" DEFAULT 'open'::"text" NOT NULL,
    "first_name" "text",
    "last_name" "text",
    "birth_month" smallint,
    "birth_day" smallint,
    "graduation_year" smallint,
    "photo" "text",
    "family_member_id" "uuid",
    "decided_by" "uuid",
    "decided_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_child_suggestions_birth_month_check" CHECK ((("birth_month" >= 1) AND ("birth_month" <= 12))),
    CONSTRAINT "records_child_suggestions_birthday_check" CHECK ((("birth_month" IS NULL) = ("birth_day" IS NULL))),
    CONSTRAINT "records_child_suggestions_check" CHECK ((("birth_day" >= 1) AND ("birth_day" <= (ARRAY[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])["birth_month"]))),
    CONSTRAINT "records_child_suggestions_decided_check" CHECK ((("state" = 'open'::"text") OR (("first_name" IS NULL) AND ("last_name" IS NULL) AND ("birth_month" IS NULL) AND ("birth_day" IS NULL) AND ("graduation_year" IS NULL)))),
    CONSTRAINT "records_child_suggestions_dismissed_check" CHECK ((("state" <> 'dismissed'::"text") OR ("photo" IS NULL))),
    CONSTRAINT "records_child_suggestions_external_person_id_check" CHECK ((("char_length"("external_person_id") >= 1) AND ("char_length"("external_person_id") <= 100))),
    CONSTRAINT "records_child_suggestions_first_name_check" CHECK ((("char_length"("first_name") >= 1) AND ("char_length"("first_name") <= 100))),
    CONSTRAINT "records_child_suggestions_graduation_year_check" CHECK ((("graduation_year" >= 2000) AND ("graduation_year" <= 2100))),
    CONSTRAINT "records_child_suggestions_last_name_check" CHECK ((("char_length"("last_name") >= 1) AND ("char_length"("last_name") <= 100))),
    CONSTRAINT "records_child_suggestions_open_check" CHECK ((("state" <> 'open'::"text") OR (("first_name" IS NOT NULL) AND ("last_name" IS NOT NULL)))),
    CONSTRAINT "records_child_suggestions_photo_check" CHECK ((("char_length"("photo") >= 1) AND ("char_length"("photo") <= 100))),
    CONSTRAINT "records_child_suggestions_state_check" CHECK (("state" = ANY (ARRAY['open'::"text", 'added'::"text", 'dismissed'::"text"])))
);


ALTER TABLE "public"."records_child_suggestions" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_child_suggestions" IS 'Children of a linked household''s family, suggested to the household''s primary and spouse while the church''s children switch is on, and the household''s decision on each. Never holds a birth year. Members read their own household''s open suggestions and decide through records_add_suggested_child() and records_dismiss_suggested_child().';



CREATE TABLE IF NOT EXISTS "public"."records_connections" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "provider" "text" NOT NULL,
    "base_url" "text" NOT NULL,
    "key_ciphertext" "text" NOT NULL,
    "key_hint" "text" NOT NULL,
    "connected_by" "uuid",
    "connected_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "connection_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    CONSTRAINT "records_connections_base_url_check" CHECK ((("base_url" ~ '^https://[^/?#@]+$'::"text") AND ("char_length"("base_url") <= 300))),
    CONSTRAINT "records_connections_key_hint_check" CHECK ((("char_length"("key_hint") >= 1) AND ("char_length"("key_hint") <= 4))),
    CONSTRAINT "records_connections_provider_check" CHECK (("provider" = 'rock'::"text"))
);


ALTER TABLE "public"."records_connections" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_connections" IS 'A church''s connection to its church records: which provider, its address, and its key sealed by the server with RECORDS_KEY_SECRET. One row per church. Read and written by the service key only, after a church admin check; the key never leaves the server.';



CREATE TABLE IF NOT EXISTS "public"."records_field_settings" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "field" "text" NOT NULL,
    "mode" "text" NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_field_settings_field_check" CHECK (("field" = ANY (ARRAY['name'::"text", 'suffix'::"text", 'title'::"text", 'gender'::"text", 'phone_mobile'::"text", 'phone_work'::"text", 'birthday'::"text", 'anniversary'::"text", 'photo'::"text", 'grade'::"text", 'address'::"text", 'phone_home'::"text"]))),
    CONSTRAINT "records_field_settings_lockable" CHECK ((("mode" = 'member'::"text") OR ("field" = ANY (ARRAY['name'::"text", 'suffix'::"text", 'title'::"text", 'gender'::"text", 'grade'::"text"])))),
    CONSTRAINT "records_field_settings_mode_check" CHECK (("mode" = ANY (ARRAY['locked'::"text", 'member'::"text"])))
);


ALTER TABLE "public"."records_field_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_field_settings" IS 'Which fields a church fills from its church records, and whether members may change them. No row: not from the records. Members read it; only the service key writes it, through records_save_field_settings().';



CREATE TABLE IF NOT EXISTS "public"."records_field_values" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "field" "text" NOT NULL,
    "state" "text" NOT NULL,
    "church_value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_field_values_church_value_check" CHECK (("jsonb_typeof"("church_value") = 'object'::"text")),
    CONSTRAINT "records_field_values_field_check" CHECK (("field" = ANY (ARRAY['name'::"text", 'preferred_name'::"text", 'suffix'::"text", 'title'::"text", 'gender'::"text", 'phone_mobile'::"text", 'phone_work'::"text", 'birthday'::"text", 'anniversary'::"text", 'photo'::"text", 'grade'::"text"]))),
    CONSTRAINT "records_field_values_state_check" CHECK (("state" = ANY (ARRAY['records'::"text", 'changed'::"text", 'cleared'::"text"])))
);


ALTER TABLE "public"."records_field_values" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_field_values" IS 'Per linked person and field: whether the value came from the church''s records or the member changed or cleared it, and the church''s last value. A person reads their own rows and a church admin every row; only the service key and the member-edit triggers write it. Goes with the link.';



CREATE TABLE IF NOT EXISTS "public"."records_household_anniversary" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "state" "text" NOT NULL,
    "church_value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_household_anniversary_church_value_check" CHECK (("jsonb_typeof"("church_value") = 'object'::"text")),
    CONSTRAINT "records_household_anniversary_state_check" CHECK (("state" = ANY (ARRAY['records'::"text", 'changed'::"text", 'cleared'::"text"])))
);


ALTER TABLE "public"."records_household_anniversary" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_household_anniversary" IS 'Per household: whether its anniversary came from the church''s records or the household changed or cleared it, and the church''s last value. Read by the household''s members and church admins; written only by the service key, records_household_member_edit() and records_live_hide(). Goes with the household and the connection.';



CREATE TABLE IF NOT EXISTS "public"."records_household_links" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "external_family_id" "text" NOT NULL,
    "confirmed_by" "uuid",
    "confirmed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_household_links_external_family_id_check" CHECK ((("char_length"("external_family_id") >= 1) AND ("char_length"("external_family_id") <= 100)))
);


ALTER TABLE "public"."records_household_links" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_household_links" IS 'A household a church admin confirmed as one family in the church''s records. Service key only; goes with the connection.';



CREATE TABLE IF NOT EXISTS "public"."records_household_suggestions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "external_family_id" "text" NOT NULL,
    "target_family_id" "uuid",
    "family_name" "text",
    "people" "jsonb" NOT NULL,
    "basis" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "ready" boolean NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_household_suggestions_basis_check" CHECK (("jsonb_typeof"("basis") = 'array'::"text")),
    CONSTRAINT "records_household_suggestions_external_family_id_check" CHECK ((("char_length"("external_family_id") >= 1) AND ("char_length"("external_family_id") <= 100))),
    CONSTRAINT "records_household_suggestions_family_name_check" CHECK ((("char_length"("family_name") >= 1) AND ("char_length"("family_name") <= 200))),
    CONSTRAINT "records_household_suggestions_people_check" CHECK (("jsonb_typeof"("people") = 'array'::"text")),
    CONSTRAINT "records_household_suggestions_target_check" CHECK ((("target_family_id" IS NULL) = ("family_name" IS NOT NULL)))
);


ALTER TABLE "public"."records_household_suggestions" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_household_suggestions" IS 'The church records refresh''s household groupings for the church admin to confirm. Service key only; goes with the connection.';



CREATE TABLE IF NOT EXISTS "public"."records_household_values" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "field" "text" NOT NULL,
    "state" "text" NOT NULL,
    "church_value" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_household_values_church_value_check" CHECK (("jsonb_typeof"("church_value") = 'object'::"text")),
    CONSTRAINT "records_household_values_field_check" CHECK (("field" = ANY (ARRAY['address'::"text", 'phone_home'::"text"]))),
    CONSTRAINT "records_household_values_state_check" CHECK (("state" = ANY (ARRAY['records'::"text", 'changed'::"text", 'cleared'::"text"])))
);


ALTER TABLE "public"."records_household_values" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_household_values" IS 'Per linked household: whether its address and home phone came from the church''s records or the household changed or cleared them, and the church''s last value. Read by the household''s members and church admins; written only by the service key and records_household_value_edit(). Goes with the household''s link.';



CREATE TABLE IF NOT EXISTS "public"."records_intake_requests" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "state" "public"."records_intake_state" NOT NULL,
    "failure" "public"."records_failure",
    "setting_id" "uuid",
    "accept_id" "uuid",
    "consented_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    CONSTRAINT "records_intake_requests_failed_has_failure" CHECK ((("state" = 'failed'::"public"."records_intake_state") = ("failure" IS NOT NULL)))
);


ALTER TABLE "public"."records_intake_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_intake_requests" IS 'Each person''s consent to be sent to the church''s records, and whether they were sent: at most one row per person, so nobody is sent twice. Holds no details, only the state and its times. Read and written by the service key only.';



CREATE TABLE IF NOT EXISTS "public"."records_intake_settings" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "setting_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "key_ciphertext" "text" NOT NULL,
    "key_hint" "text" NOT NULL,
    "destination_id" "text" NOT NULL,
    "destination_name" "text" NOT NULL,
    "enabled_by" "uuid",
    "enabled_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_intake_settings_destination_id_check" CHECK (("destination_id" ~ '^[A-Za-z0-9_-]{1,64}$'::"text")),
    CONSTRAINT "records_intake_settings_destination_name_check" CHECK ((("char_length"("destination_name") >= 1) AND ("char_length"("destination_name") <= 200))),
    CONSTRAINT "records_intake_settings_key_hint_check" CHECK ((("char_length"("key_hint") >= 1) AND ("char_length"("key_hint") <= 4)))
);


ALTER TABLE "public"."records_intake_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_intake_settings" IS 'A church''s setting for sending new people to its church records: the write key sealed by the server with RECORDS_KEY_SECRET (separate from the read key), and where in the records new people go. One row per church while it is on; none while it is off. Read and written by the service key only, after a church admin check.';



CREATE TABLE IF NOT EXISTS "public"."records_org_settings" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "suggest_children" boolean DEFAULT false NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "mode" "text" DEFAULT 'copy'::"text" NOT NULL,
    CONSTRAINT "records_org_settings_mode_check" CHECK (("mode" = ANY (ARRAY['copy'::"text", 'live'::"text"])))
);


ALTER TABLE "public"."records_org_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_org_settings" IS 'A church''s church-records switches: whether its records'' details are copied into two42 or shown live (mode, copy by default), and whether children in a linked household''s family are suggested to its adults (off by default). Members read suggest_children; only the service key writes it, through records_save_children_setting() and records_save_mode().';



CREATE TABLE IF NOT EXISTS "public"."records_pending_household_clears" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "family_id" "uuid" NOT NULL,
    "field" "text" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    CONSTRAINT "records_pending_household_clears_field_check" CHECK (("field" = ANY (ARRAY['address'::"text", 'phone_home'::"text"])))
);


ALTER TABLE "public"."records_pending_household_clears" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_pending_household_clears" IS 'A member''s clear of a household''s address or home phone made while the church''s records are connected and the household isn''t confirmed yet; carried into records_household_values as ''cleared'' when it is. Written only by records_household_value_edit(). Goes with the household and the connection.';



CREATE TABLE IF NOT EXISTS "public"."records_pending_person_clears" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "field" "text" NOT NULL,
    "connection_id" "uuid" NOT NULL,
    CONSTRAINT "records_pending_person_clears_field_check" CHECK (("field" = ANY (ARRAY['name'::"text", 'preferred_name'::"text", 'suffix'::"text", 'title'::"text", 'gender'::"text", 'phone_mobile'::"text", 'phone_work'::"text", 'birthday'::"text", 'photo'::"text", 'grade'::"text"])))
);


ALTER TABLE "public"."records_pending_person_clears" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_pending_person_clears" IS 'A member''s clear of a person''s detail made while the church''s records are connected and the person isn''t linked, yet or any more; carried into records_field_values as ''cleared'' when they are. Written only by the member-edit triggers and records_person_unlinked_keep_clears(). Goes with the person and the connection.';



CREATE TABLE IF NOT EXISTS "public"."records_person_links" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "external_person_id" "text" NOT NULL,
    "linked_by" "uuid",
    "linked_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "records_person_links_external_person_id_check" CHECK (("external_person_id" ~ '^[A-Za-z0-9_-]{1,64}$'::"text"))
);


ALTER TABLE "public"."records_person_links" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_person_links" IS 'Which person in the church''s records a two42 profile is, as a church admin confirmed it. Goes with the profile, and with the connection when the records are disconnected. Read and written by the service key only.';



CREATE TABLE IF NOT EXISTS "public"."records_person_state" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "copied_at" timestamp with time zone,
    "notice_filled_at" timestamp with time zone,
    "notice_seen_at" timestamp with time zone,
    "review_reason" "text",
    "review_since" timestamp with time zone,
    CONSTRAINT "records_person_state_review_reason_check" CHECK (("review_reason" = ANY (ARRAY['inactive'::"text", 'missing'::"text"])))
);


ALTER TABLE "public"."records_person_state" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_person_state" IS 'Per linked person: whether their first copy is done, their one-time notice, and why a church admin should review them. A member reads their notice columns and marks it seen; everything else is the service key''s.';



CREATE TABLE IF NOT EXISTS "public"."records_refresh_state" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "connection_id" "uuid" NOT NULL,
    "cursor" "text",
    "last_refreshed_at" timestamp with time zone,
    "last_counts" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "running_since" timestamp with time zone,
    CONSTRAINT "records_refresh_state_cursor_check" CHECK (("char_length"("cursor") <= 100))
);


ALTER TABLE "public"."records_refresh_state" OWNER TO "postgres";


COMMENT ON TABLE "public"."records_refresh_state" IS 'The church records refresh''s mark in the records, its last run and its claim against overlapping runs. Service key only; goes with the connection.';



CREATE TABLE IF NOT EXISTS "public"."removed_device_sends" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "sent" integer NOT NULL,
    "removed_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "removed_device_sends_sent_check" CHECK (("sent" > 0))
);


ALTER TABLE "public"."removed_device_sends" OWNER TO "postgres";


COMMENT ON TABLE "public"."removed_device_sends" IS 'How many rows a device stored in the minute before it was removed, counted against its owner''s send limit for the next minute. Holds a person, a number and a time: no device, conversation or message. Written by the trigger on devices, read by mls_send_allowed(), and cleared for a person the next time one of their devices is removed. No client role reads or writes it.';



CREATE TABLE IF NOT EXISTS "public"."reported_message_context" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "report_id" "uuid" NOT NULL,
    "position" smallint NOT NULL,
    "message_id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "sender_profile_id" "uuid",
    "body" "text",
    "has_photo" boolean DEFAULT false NOT NULL,
    CONSTRAINT "reported_message_context_body_check" CHECK ((("char_length"("body") >= 1) AND ("char_length"("body") <= 4000))),
    CONSTRAINT "reported_message_context_body_or_photo" CHECK ((("body" IS NOT NULL) OR "has_photo")),
    CONSTRAINT "reported_message_context_position_check" CHECK ((("position" >= 1) AND ("position" <= 5)))
);


ALTER TABLE "public"."reported_message_context" OWNER TO "postgres";


COMMENT ON TABLE "public"."reported_message_context" IS 'An earlier message sent with a report, at most five per report: the copy of its text the reporter''s phone opened, and whether it had a photo. Written only by message_report(); deleted with the report, with the conversation, and by delete_person() with the reporter''s account. Read by the report''s reporter and by whoever can review it.';



CREATE TABLE IF NOT EXISTS "public"."reported_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "message_id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "reporter_id" "uuid",
    "sender_profile_id" "uuid",
    "reported_text" "text",
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "resolution" "text",
    "photo_count" smallint DEFAULT 0 NOT NULL,
    CONSTRAINT "reported_messages_note_check" CHECK (("char_length"("note") <= 1000)),
    CONSTRAINT "reported_messages_photo_count_check" CHECK ((("photo_count" >= 0) AND ("photo_count" <= 10))),
    CONSTRAINT "reported_messages_reported_text_check" CHECK ((("char_length"("reported_text") >= 1) AND ("char_length"("reported_text") <= 4000))),
    CONSTRAINT "reported_messages_resolution_check" CHECK (("resolution" = ANY (ARRAY['dismissed'::"text", 'removed'::"text"]))),
    CONSTRAINT "reported_messages_resolution_matches" CHECK ((("resolved_at" IS NULL) = ("resolution" IS NULL))),
    CONSTRAINT "reported_messages_text_or_photo" CHECK ((("reported_text" IS NOT NULL) OR ("photo_count" > 0)))
);


ALTER TABLE "public"."reported_messages" OWNER TO "postgres";


COMMENT ON TABLE "public"."reported_messages" IS 'A report on a message. reported_text is the copy of the message the reporter''s phone sent; with reported_message_context and the report-photos bucket it is the only readable message content the server stores. Written only by message_report(), report_dismiss(), report_remove_message() and delete_person(). Read by the reporter, by church admins, and by the group''s leaders when the message is in a group chat.';



COMMENT ON COLUMN "public"."reported_messages"."photo_count" IS 'How many photos the reporter said the reported message has. Their phone uploads a copy of each to the report-photos bucket as <org_id>/reports/<report id>/<n>.jpg, n from 0. A file may be missing: the upload can fail, and the files go with the reporter''s account.';



CREATE TABLE IF NOT EXISTS "public"."role_changes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "profile_id" "uuid",
    "actor_id" "uuid",
    "change" "text" NOT NULL,
    "permission" "public"."group_permission",
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "team_id" "uuid",
    "team_name" "text",
    CONSTRAINT "role_changes_change_check" CHECK (("change" = ANY (ARRAY['leader_added'::"text", 'leader_removed'::"text", 'permission_added'::"text", 'permission_removed'::"text", 'prayer_team_joined'::"text", 'prayer_team_left'::"text", 'team_permission_added'::"text", 'team_permission_removed'::"text", 'team_joined'::"text", 'team_left'::"text"]))),
    CONSTRAINT "role_changes_permission_check" CHECK ((("permission" IS NOT NULL) = ("change" = ANY (ARRAY['permission_added'::"text", 'permission_removed'::"text", 'team_permission_added'::"text", 'team_permission_removed'::"text"])))),
    CONSTRAINT "role_changes_profile_check" CHECK ((("profile_id" IS NULL) = ("change" = ANY (ARRAY['team_permission_added'::"text", 'team_permission_removed'::"text"])))),
    CONSTRAINT "role_changes_team_name_check" CHECK ((("team_name" IS NOT NULL) = ("change" = ANY (ARRAY['team_permission_added'::"text", 'team_permission_removed'::"text", 'team_joined'::"text", 'team_left'::"text"]))))
);


ALTER TABLE "public"."role_changes" OWNER TO "postgres";


COMMENT ON TABLE "public"."role_changes" IS 'One row each time someone becomes or stops being a group leader, gains or loses a permission, joins or leaves a group''s prayer team, or starts or stops getting permissions from a team (team_joined, team_left), and each time a team is given or loses a permission (team_permission_added, team_permission_removed: no person, the team''s name kept). Written only by the role_change triggers on group_members, group_member_permissions, team_permissions, team_members, teams and group_settings; no client can write it. Church admins read it. Deleting the person or the group deletes its rows.';



CREATE TABLE IF NOT EXISTS "public"."rsvps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "occurrence_date" "date" NOT NULL,
    CONSTRAINT "rsvps_status_check" CHECK (("status" = ANY (ARRAY['yes'::"text", 'no'::"text", 'maybe'::"text"])))
);


ALTER TABLE "public"."rsvps" OWNER TO "postgres";


COMMENT ON COLUMN "public"."rsvps"."occurrence_date" IS 'The calendar day, in the church''s zone, of the date this reply answers; for a date edited on its own, the day it stood on in the series, on the series'' event_id. Keyed like event_reminder_passes.';



CREATE TABLE IF NOT EXISTS "public"."serving_broadcasts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "sent_by" "uuid",
    "subject" "text" NOT NULL,
    "open_dates" "date"[] DEFAULT '{}'::"date"[] NOT NULL,
    "recipient_count" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."serving_broadcasts" OWNER TO "postgres";


COMMENT ON COLUMN "public"."serving_broadcasts"."team_id" IS 'Team id (references teams).';



CREATE TABLE IF NOT EXISTS "public"."serving_reminder_passes" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "send_date" "date" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."serving_reminder_passes" OWNER TO "postgres";


COMMENT ON TABLE "public"."serving_reminder_passes" IS 'One serving reminder pass per team per local day. Its existence means that day''s reminder is handled for the team. Read and written by the service key only; deleted by the nightly job after its retention.';



CREATE TABLE IF NOT EXISTS "public"."serving_reminder_sends" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "send_date" "date" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "claimed_at" timestamp with time zone,
    "sent_at" timestamp with time zone
);


ALTER TABLE "public"."serving_reminder_sends" OWNER TO "postgres";


COMMENT ON TABLE "public"."serving_reminder_sends" IS 'One person''s reminder in a pass: claimed_at while a send is in flight, sent_at once Resend accepted it. Read and written by the service key only; goes with its pass and with the person.';



CREATE TABLE IF NOT EXISTS "public"."serving_signup_attendees" (
    "signup_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."serving_signup_attendees" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."serving_signups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "service_date" "date" NOT NULL,
    "family_id" "uuid",
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "assigned_by" "uuid"
);


ALTER TABLE "public"."serving_signups" OWNER TO "postgres";


COMMENT ON COLUMN "public"."serving_signups"."team_id" IS 'Team id (references teams).';



COMMENT ON COLUMN "public"."serving_signups"."assigned_by" IS 'The leader or team lead who put the person on the date; null when the person signed up themselves.';



CREATE TABLE IF NOT EXISTS "public"."serving_team_settings" (
    "team_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "reminder_days" integer[] DEFAULT '{4,5}'::integer[] NOT NULL,
    "reminder_method" "text" DEFAULT 'email'::"text" NOT NULL,
    "window_weeks" integer DEFAULT 8 NOT NULL,
    "updated_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "schedule" "text" DEFAULT 'rolling'::"text" NOT NULL,
    "date_from" "date",
    "date_to" "date",
    "extra_weeks" smallint DEFAULT 0 NOT NULL,
    "send_hour" smallint,
    CONSTRAINT "serving_team_settings_dates_check" CHECK (((("schedule" = 'rolling'::"text") AND ("date_from" IS NULL) AND ("date_to" IS NULL)) OR (("schedule" = 'set'::"text") AND ("date_from" IS NOT NULL) AND ("date_to" IS NOT NULL) AND ("date_to" > "date_from") AND ("date_to" <= (("date_from" + '1 year'::interval))::"date")))),
    CONSTRAINT "serving_team_settings_extra_weeks_check" CHECK ((("extra_weeks" >= 0) AND ("extra_weeks" <= 3))),
    CONSTRAINT "serving_team_settings_reminder_days_check" CHECK (("reminder_days" <@ ARRAY[0, 1, 2, 3, 4, 5, 6])),
    CONSTRAINT "serving_team_settings_reminder_method_check" CHECK (("reminder_method" = 'email'::"text")),
    CONSTRAINT "serving_team_settings_schedule_check" CHECK (("schedule" = ANY (ARRAY['rolling'::"text", 'set'::"text"]))),
    CONSTRAINT "serving_team_settings_send_hour_check" CHECK ((("send_hour" >= 6) AND ("send_hour" <= 21))),
    CONSTRAINT "serving_team_settings_window_weeks_check" CHECK ((("window_weeks" >= 1) AND ("window_weeks" <= 26)))
);


ALTER TABLE "public"."serving_team_settings" OWNER TO "postgres";


COMMENT ON COLUMN "public"."serving_team_settings"."team_id" IS 'Team id (references teams).';



COMMENT ON COLUMN "public"."serving_team_settings"."schedule" IS 'rolling: the next window_weeks Sundays. set: the Sundays from date_from to date_to.';



COMMENT ON COLUMN "public"."serving_team_settings"."date_from" IS 'First day of a set block; null on rolling.';



COMMENT ON COLUMN "public"."serving_team_settings"."date_to" IS 'Last day of a set block, after date_from and within a year of it; null on rolling.';



COMMENT ON COLUMN "public"."serving_team_settings"."extra_weeks" IS 'How many following weeks a sign-up offers in one go, 0 to 3. 0 asks nothing.';



COMMENT ON COLUMN "public"."serving_team_settings"."send_hour" IS 'Whole hour in the church''s time zone the serving reminder goes out, 6 to 21. NULL means not chosen, and the job uses its default hour.';



CREATE TABLE IF NOT EXISTS "public"."site_settings" (
    "key" "text" NOT NULL,
    "value" "text",
    "updated_by" "uuid",
    "updated_at" timestamp with time zone,
    "is_public" boolean DEFAULT false NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."site_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."storage_cleanup_pending" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "bucket" "text" NOT NULL,
    "object_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "storage_cleanup_pending_bucket_check" CHECK (("bucket" = ANY (ARRAY['message-photos'::"text", 'report-photos'::"text"]))),
    CONSTRAINT "storage_cleanup_pending_key_in_org" CHECK (("object_key" ~~ (("org_id")::"text" || '/%'::"text")))
);


ALTER TABLE "public"."storage_cleanup_pending" OWNER TO "postgres";


COMMENT ON TABLE "public"."storage_cleanup_pending" IS 'A stored file nobody can use any more, waiting to be removed from Storage: a message photo or a report photo. Written by delete_person() and by the triggers that run when a conversation or a report is deleted; a row goes once Storage confirms the file removed, by deletePerson() or the nightly clean-up-expired-data job, or once storage_cleanup_pending_settle() finds the file already gone or replaced by a newer one. Service role only.';



CREATE TABLE IF NOT EXISTS "public"."supper_contributions" (
    "supper_id" "uuid" NOT NULL,
    "party_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "table_id" "uuid" NOT NULL,
    "item" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_contributions_item_check" CHECK ((("char_length"("btrim"("item")) >= 1) AND ("char_length"("btrim"("item")) <= 60)))
);


ALTER TABLE "public"."supper_contributions" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_contributions" IS 'What a guest party brings to one supper, set by its host or a leader. The party is always seated at the supper''s table.';



CREATE TABLE IF NOT EXISTS "public"."supper_drafts" (
    "rotation_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "body" "jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_drafts" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_drafts" IS 'The leaders'' unpublished tables for a rotation, in the shape lib/supperClub/shuffle.ts builds. supper_tables_publish() reads this row, never a payload from the caller, and deletes it.';



CREATE TABLE IF NOT EXISTS "public"."supper_feed_tokens" (
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "token_hash" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_feed_tokens" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_feed_tokens" IS 'A person''s private Supper club calendar link: the SHA-256 of its token. Minting again replaces the hash, which ends the old link.';



CREATE TABLE IF NOT EXISTS "public"."supper_parties" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'signed_up'::"text" NOT NULL,
    "can_host" boolean DEFAULT false NOT NULL,
    "seats" smallint,
    "preferred_rotation_date_id" "uuid",
    "kids_welcome" boolean,
    "access_notes" "text",
    "pets" "text",
    "withdrawn_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_parties_access_notes_check" CHECK (("char_length"("access_notes") <= 500)),
    CONSTRAINT "supper_parties_host_seats_check" CHECK (((NOT "can_host") OR ("seats" IS NOT NULL))),
    CONSTRAINT "supper_parties_pets_check" CHECK (("char_length"("pets") <= 200)),
    CONSTRAINT "supper_parties_seats_check" CHECK ((("seats" >= 2) AND ("seats" <= 20))),
    CONSTRAINT "supper_parties_status_check" CHECK (("status" = ANY (ARRAY['signed_up'::"text", 'waitlisted'::"text", 'withdrawn'::"text"])))
);


ALTER TABLE "public"."supper_parties" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_parties" IS 'One or two members who sign up together and are always seated together. A sign-up made after the tables are published is waitlisted; a withdrawn party keeps its past seats.';



COMMENT ON COLUMN "public"."supper_parties"."seats" IS 'How many people fit at the host''s table, their own party included.';



CREATE TABLE IF NOT EXISTS "public"."supper_party_addresses" (
    "party_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "address_line1" "text" NOT NULL,
    "address_line2" "text",
    "city" "text",
    "state" "text",
    "postal_code" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_party_addresses_city_check" CHECK (("char_length"("city") <= 100)),
    CONSTRAINT "supper_party_addresses_line1_check" CHECK ((("char_length"("btrim"("address_line1")) >= 1) AND ("char_length"("btrim"("address_line1")) <= 200))),
    CONSTRAINT "supper_party_addresses_line2_check" CHECK (("char_length"("address_line2") <= 200)),
    CONSTRAINT "supper_party_addresses_postal_code_check" CHECK (("char_length"("postal_code") <= 20)),
    CONSTRAINT "supper_party_addresses_state_check" CHECK (("char_length"("state") <= 100))
);


ALTER TABLE "public"."supper_party_addresses" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_party_addresses" IS 'Where a hosting party''s suppers are. Private: readable by the party, the group''s leaders and the parties seated at a table one of its suppers is at, never before publish.';



CREATE TABLE IF NOT EXISTS "public"."supper_party_members" (
    "party_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_party_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_party_members" IS 'The people in a party: one or two members of the group, each in one party per rotation. Leaving the group removes the person; a party left with nobody is deleted.';



CREATE TABLE IF NOT EXISTS "public"."supper_party_notes" (
    "party_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "food_notes" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_party_notes_food_notes_check" CHECK ((("char_length"("btrim"("food_notes")) >= 1) AND ("char_length"("btrim"("food_notes")) <= 500)))
);


ALTER TABLE "public"."supper_party_notes" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_party_notes" IS 'A party''s allergies and food needs. Private: readable by the party, the group''s leaders and the host of a supper the party is seated at.';



CREATE TABLE IF NOT EXISTS "public"."supper_party_unavailable_dates" (
    "party_id" "uuid" NOT NULL,
    "rotation_date_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL
);


ALTER TABLE "public"."supper_party_unavailable_dates" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_party_unavailable_dates" IS 'Dates a hosting party can''t host, for a rotation whose tables change each supper.';



CREATE TABLE IF NOT EXISTS "public"."supper_reminder_passes" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "supper_id" "uuid" NOT NULL,
    "supper_date" "date" NOT NULL,
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_reminder_passes" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_reminder_passes" IS 'One supper reminder pass per supper and local date. Its existence means that reminder is handled. Read and written by the service key only.';



CREATE TABLE IF NOT EXISTS "public"."supper_reminder_sends" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "supper_id" "uuid" NOT NULL,
    "supper_date" "date" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "claimed_at" timestamp with time zone,
    "sent_at" timestamp with time zone
);


ALTER TABLE "public"."supper_reminder_sends" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_reminder_sends" IS 'One person''s supper reminder in a pass: claimed_at while a send is in flight, sent_at once Resend accepted it. Read and written by the service key only.';



CREATE TABLE IF NOT EXISTS "public"."supper_replies" (
    "supper_id" "uuid" NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "status" "text" NOT NULL,
    "replied_by" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_replies_status_check" CHECK (("status" = ANY (ARRAY['going'::"text", 'not_going'::"text"])))
);


ALTER TABLE "public"."supper_replies" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_replies" IS 'Each person''s Going or Not going for one supper, given by them or their partner, until the supper starts.';



CREATE TABLE IF NOT EXISTS "public"."supper_rotation_dates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_rotation_dates" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_rotation_dates" IS 'The rotation''s supper dates. Each table''s supper takes its date''s time when published and can move on its own afterwards.';



CREATE TABLE IF NOT EXISTS "public"."supper_rotations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "format" "text" NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "starts_on" "date" NOT NULL,
    "ends_on" "date" NOT NULL,
    "length_months" smallint,
    "repeat_kind" "text" NOT NULL,
    "repeat_weeks" smallint,
    "repeat_week_of_month" smallint,
    "weekday" smallint NOT NULL,
    "default_start_time" time without time zone DEFAULT '18:00:00'::time without time zone NOT NULL,
    "table_size_min" smallint DEFAULT 6 NOT NULL,
    "table_size_max" smallint DEFAULT 8 NOT NULL,
    "signup_closes_on" "date" NOT NULL,
    "allow_back_to_back_hosting" boolean DEFAULT false NOT NULL,
    "bring_list_enabled" boolean DEFAULT true NOT NULL,
    "previous_rotation_id" "uuid",
    "published_at" timestamp with time zone,
    "ended_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "supper_rotations_ends_after_start" CHECK (("ends_on" >= "starts_on")),
    CONSTRAINT "supper_rotations_format_check" CHECK (("format" = ANY (ARRAY['same_table_one_host'::"text", 'same_table_rotating'::"text", 'new_tables'::"text"]))),
    CONSTRAINT "supper_rotations_length_months_check" CHECK ((("length_months" >= 1) AND ("length_months" <= 24))),
    CONSTRAINT "supper_rotations_repeat_kind_check" CHECK (("repeat_kind" = ANY (ARRAY['weeks'::"text", 'monthly_weekday'::"text"]))),
    CONSTRAINT "supper_rotations_repeat_shape_check" CHECK (((("repeat_kind" = 'weeks'::"text") AND ("repeat_weeks" IS NOT NULL) AND ("repeat_week_of_month" IS NULL)) OR (("repeat_kind" = 'monthly_weekday'::"text") AND ("repeat_week_of_month" IS NOT NULL) AND ("repeat_weeks" IS NULL)))),
    CONSTRAINT "supper_rotations_repeat_week_of_month_check" CHECK ((("repeat_week_of_month" >= 1) AND ("repeat_week_of_month" <= 5))),
    CONSTRAINT "supper_rotations_repeat_weeks_check" CHECK ((("repeat_weeks" >= 1) AND ("repeat_weeks" <= 12))),
    CONSTRAINT "supper_rotations_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'open'::"text", 'published'::"text", 'ended'::"text"]))),
    CONSTRAINT "supper_rotations_table_size_check" CHECK ((("table_size_min" >= 2) AND ("table_size_min" <= "table_size_max") AND ("table_size_max" <= 20))),
    CONSTRAINT "supper_rotations_title_check" CHECK ((("char_length"("btrim"("title")) >= 1) AND ("char_length"("btrim"("title")) <= 80))),
    CONSTRAINT "supper_rotations_weekday_check" CHECK ((("weekday" >= 0) AND ("weekday" <= 6)))
);


ALTER TABLE "public"."supper_rotations" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_rotations" IS 'One run of a group''s Supper club. Status runs draft, open (sign-ups), published (tables), ended; only supper_tables_publish() sets published. Members read every rotation but a draft; only the group''s leaders write.';



COMMENT ON COLUMN "public"."supper_rotations"."length_months" IS 'Set when the leader gave the length in months; ends_on is always stored.';



COMMENT ON COLUMN "public"."supper_rotations"."repeat_week_of_month" IS 'For a monthly rotation: which weekday of the month, 1 to 4, or 5 for the last.';



COMMENT ON COLUMN "public"."supper_rotations"."weekday" IS '0 is Sunday.';



COMMENT ON COLUMN "public"."supper_rotations"."bring_list_enabled" IS 'Whether a supper''s host gives each guest party something to bring (supper_contributions).';



COMMENT ON COLUMN "public"."supper_rotations"."previous_rotation_id" IS 'The rotation this one was started from, whose parties are invited again and whose tables the shuffle keeps apart.';



CREATE TABLE IF NOT EXISTS "public"."supper_seats" (
    "table_id" "uuid" NOT NULL,
    "party_id" "uuid" NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "seated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "left_at" timestamp with time zone
);


ALTER TABLE "public"."supper_seats" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_seats" IS 'A party seated at a table. left_at is set when the party withdraws: it frees the party''s place at later suppers and keeps the record of who shared a table.';



CREATE TABLE IF NOT EXISTS "public"."supper_tables" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "rotation_date_id" "uuid",
    "position" smallint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."supper_tables" OWNER TO "postgres";


COMMENT ON TABLE "public"."supper_tables" IS 'A published table. rotation_date_id is set when the rotation''s tables change each supper, and null when a table keeps its parties for the whole rotation. Written only by supper_tables_publish().';



CREATE TABLE IF NOT EXISTS "public"."suppers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "rotation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "table_id" "uuid" NOT NULL,
    "rotation_date_id" "uuid" NOT NULL,
    "starts_at" timestamp with time zone NOT NULL,
    "host_party_id" "uuid",
    "host_unavailable" boolean DEFAULT false NOT NULL,
    "follows_rotation_date" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "length_minutes" smallint DEFAULT 180 NOT NULL,
    CONSTRAINT "suppers_length_minutes_allowed" CHECK (("length_minutes" = ANY (ARRAY[90, 120, 150, 180, 210, 240])))
);


ALTER TABLE "public"."suppers" OWNER TO "postgres";


COMMENT ON TABLE "public"."suppers" IS 'One table''s one date. Not an events row, so it never reaches the group calendar. The host of the supper or a leader can move it within the rotation; moving it clears its replies.';



COMMENT ON COLUMN "public"."suppers"."host_party_id" IS 'Who hosts this one supper. Set per supper, so another party at the table can host one date.';



COMMENT ON COLUMN "public"."suppers"."host_unavailable" IS 'The host said they can''t host this supper.';



COMMENT ON COLUMN "public"."suppers"."follows_rotation_date" IS 'False once the supper is moved on its own; moving its rotation date then leaves it where it is.';



COMMENT ON COLUMN "public"."suppers"."length_minutes" IS 'How long the supper lasts, in minutes: 1½ to 4 hours in half hours. Changing it alone keeps replies and sends no email; it stays when the supper or its rotation date moves.';



CREATE TABLE IF NOT EXISTS "public"."team_members" (
    "profile_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "assigned_by" "uuid",
    "assigned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_leader" boolean DEFAULT false NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL
);


ALTER TABLE "public"."team_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."team_members" IS 'Membership of a team; is_leader marks the team lead. Renamed from profile_groups (group_id → team_id).';



CREATE TABLE IF NOT EXISTS "public"."team_permissions" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "team_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "permission" "public"."group_permission" NOT NULL,
    "granted_by" "uuid",
    "granted_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."team_permissions" OWNER TO "postgres";


COMMENT ON TABLE "public"."team_permissions" IS 'A permission a leader gave a team of their group: everyone on the team holds it while they are on it. Only a group leader writes it. Deleting the team removes it. Decide access only through has_group_permission().';



CREATE TABLE IF NOT EXISTS "public"."teams" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "color" "text",
    "icon" "text",
    "display_order" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_serving_role" boolean DEFAULT false NOT NULL,
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "chat_enabled" boolean DEFAULT true NOT NULL,
    CONSTRAINT "teams_name_not_blank" CHECK (("btrim"("name") <> ''::"text"))
);


ALTER TABLE "public"."teams" OWNER TO "postgres";


COMMENT ON TABLE "public"."teams" IS 'A team inside one group (greeters, prayer team, hospitality): carries serving signups, reminders and serving_team_settings. Renamed from member_groups.';



COMMENT ON COLUMN "public"."teams"."group_id" IS 'The group this team belongs to. Required: a team never exists outside a group.';



COMMENT ON COLUMN "public"."teams"."chat_enabled" IS 'The team''s chat switch. A team lead sets it through team_chat_set(), since the update policy on teams admits no team lead.';



CREATE TABLE IF NOT EXISTS "public"."usage_counts" (
    "org_id" "uuid" DEFAULT "public"."app_current_org_id"() NOT NULL,
    "usage_date" "date" NOT NULL,
    "kind" "text" NOT NULL,
    "pattern" "text" NOT NULL,
    "total" integer NOT NULL,
    CONSTRAINT "usage_counts_kind_check" CHECK (("kind" = ANY (ARRAY['view'::"text", 'error'::"text"]))),
    CONSTRAINT "usage_counts_total_check" CHECK (("total" > 0))
);


ALTER TABLE "public"."usage_counts" OWNER TO "postgres";


COMMENT ON TABLE "public"."usage_counts" IS 'Page views and error states per church, per UTC day, per route pattern. No column identifies a person. Written only by usage_count_record().';



ALTER TABLE ONLY "public"."about_page"
    ADD CONSTRAINT "about_page_pkey" PRIMARY KEY ("group_id");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_signup_token_key" UNIQUE ("signup_token");



ALTER TABLE ONLY "public"."announcement_comment_push_sends"
    ADD CONSTRAINT "announcement_comment_push_sends_pkey" PRIMARY KEY ("comment_id");



ALTER TABLE ONLY "public"."announcement_comments"
    ADD CONSTRAINT "announcement_comments_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."announcement_comments"
    ADD CONSTRAINT "announcement_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."announcement_push_sends"
    ADD CONSTRAINT "announcement_push_sends_pkey" PRIMARY KEY ("announcement_id");



ALTER TABLE ONLY "public"."announcement_reactions"
    ADD CONSTRAINT "announcement_reactions_one_per_person" UNIQUE ("announcement_id", "profile_id", "emoji");



ALTER TABLE ONLY "public"."announcement_reactions"
    ADD CONSTRAINT "announcement_reactions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."blocked_people"
    ADD CONSTRAINT "blocked_people_pkey" PRIMARY KEY ("blocker_id", "blocked_id");



ALTER TABLE ONLY "public"."calendar_subscription_tokens"
    ADD CONSTRAINT "calendar_subscription_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."calendar_subscription_tokens"
    ADD CONSTRAINT "calendar_subscription_tokens_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."calendar_subscription_tokens"
    ADD CONSTRAINT "calendar_subscription_tokens_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."class_teachers"
    ADD CONSTRAINT "class_teachers_group_id_profile_id_key" UNIQUE ("group_id", "profile_id");



ALTER TABLE ONLY "public"."class_teachers"
    ADD CONSTRAINT "class_teachers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."conversation_members"
    ADD CONSTRAINT "conversation_members_pkey" PRIMARY KEY ("conversation_id", "profile_id");



ALTER TABLE ONLY "public"."conversation_pending_changes"
    ADD CONSTRAINT "conversation_pending_changes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_household_key" UNIQUE ("event_id", "occurrence_date", "family_id");



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_person_key" UNIQUE ("event_id", "occurrence_date", "profile_id");



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_id_org_group_unique" UNIQUE ("id", "org_id", "group_id");



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."event_hosts"
    ADD CONSTRAINT "event_hosts_pkey" PRIMARY KEY ("event_id", "profile_id");



ALTER TABLE ONLY "public"."event_reminder_passes"
    ADD CONSTRAINT "event_reminder_passes_event_id_occurrence_date_org_id_key" UNIQUE ("event_id", "occurrence_date", "org_id");



ALTER TABLE ONLY "public"."event_reminder_passes"
    ADD CONSTRAINT "event_reminder_passes_pkey" PRIMARY KEY ("event_id", "occurrence_date");



ALTER TABLE ONLY "public"."event_reminder_sends"
    ADD CONSTRAINT "event_reminder_sends_pkey" PRIMARY KEY ("event_id", "occurrence_date", "profile_id");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_id_org_group_unique" UNIQUE ("id", "org_id", "group_id");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_token_key" UNIQUE ("token");



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_token_org_unique" UNIQUE ("token", "org_id");



ALTER TABLE ONLY "public"."family_members"
    ADD CONSTRAINT "family_members_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."family_members"
    ADD CONSTRAINT "family_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."family_units"
    ADD CONSTRAINT "family_units_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."family_units"
    ADD CONSTRAINT "family_units_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."feedback"
    ADD CONSTRAINT "feedback_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."giving_fund_methods"
    ADD CONSTRAINT "giving_fund_methods_pkey" PRIMARY KEY ("fund_id", "method");



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_id_org_group_unique" UNIQUE ("id", "org_id", "group_id");



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_invite_uses"
    ADD CONSTRAINT "group_invite_uses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_id_group_org_unique" UNIQUE ("id", "group_id", "org_id");



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_token_key" UNIQUE ("token");



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_labels"
    ADD CONSTRAINT "group_labels_group_name_key" UNIQUE ("group_id", "name");



ALTER TABLE ONLY "public"."group_labels"
    ADD CONSTRAINT "group_labels_id_group_org_unique" UNIQUE ("id", "group_id", "org_id");



ALTER TABLE ONLY "public"."group_labels"
    ADD CONSTRAINT "group_labels_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_member_labels"
    ADD CONSTRAINT "group_member_labels_pkey" PRIMARY KEY ("group_member_id", "label_id");



ALTER TABLE ONLY "public"."group_member_permissions"
    ADD CONSTRAINT "group_member_permissions_pkey" PRIMARY KEY ("group_id", "profile_id", "permission");



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_group_profile_key" UNIQUE ("group_id", "profile_id");



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_group_profile_org_unique" UNIQUE ("group_id", "profile_id", "org_id");



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_id_group_org_unique" UNIQUE ("id", "group_id", "org_id");



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_requests"
    ADD CONSTRAINT "group_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."group_settings"
    ADD CONSTRAINT "group_settings_pkey" PRIMARY KEY ("group_id");



ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."key_packages"
    ADD CONSTRAINT "key_packages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lecture_series"
    ADD CONSTRAINT "lecture_series_id_org_group_unique" UNIQUE ("id", "org_id", "group_id");



ALTER TABLE ONLY "public"."lecture_series"
    ADD CONSTRAINT "lecture_series_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."lecture_series"
    ADD CONSTRAINT "lecture_series_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lectures"
    ADD CONSTRAINT "lectures_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."member_without_account_adds"
    ADD CONSTRAINT "member_without_account_adds_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."message_removals"
    ADD CONSTRAINT "message_removals_message_unique" UNIQUE ("message_id");



ALTER TABLE ONLY "public"."message_removals"
    ADD CONSTRAINT "message_removals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."messages_backup_tries"
    ADD CONSTRAINT "messages_backup_tries_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."messages_backups"
    ADD CONSTRAINT "messages_backups_pkey" PRIMARY KEY ("profile_id");



ALTER TABLE ONLY "public"."messages_backups"
    ADD CONSTRAINT "messages_backups_profile_org_unique" UNIQUE ("profile_id", "org_id");



ALTER TABLE ONLY "public"."mls_message_senders"
    ADD CONSTRAINT "mls_message_senders_pkey" PRIMARY KEY ("message_id");



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_conversation_seq_unique" UNIQUE ("conversation_id", "seq");



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_id_conversation_org_unique" UNIQUE ("id", "conversation_id", "org_id");



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."org_domain_worker_events"
    ADD CONSTRAINT "org_domain_worker_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."org_domains"
    ADD CONSTRAINT "org_domains_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."org_email_domains"
    ADD CONSTRAINT "org_email_domains_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."org_email_limits"
    ADD CONSTRAINT "org_email_limits_pkey" PRIMARY KEY ("org_id");



ALTER TABLE ONLY "public"."org_email_usage"
    ADD CONSTRAINT "org_email_usage_pkey" PRIMARY KEY ("org_id", "usage_date");



ALTER TABLE ONLY "public"."organizations"
    ADD CONSTRAINT "organizations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("profile_id");



ALTER TABLE ONLY "public"."prayer_comments"
    ADD CONSTRAINT "prayer_comments_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."prayer_comments"
    ADD CONSTRAINT "prayer_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_id_org_group_unique" UNIQUE ("id", "org_id", "group_id");



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prayer_responses"
    ADD CONSTRAINT "prayer_responses_pkey" PRIMARY KEY ("request_id", "profile_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_devices"
    ADD CONSTRAINT "push_devices_expo_push_token_key" UNIQUE ("expo_push_token");



ALTER TABLE ONLY "public"."push_devices"
    ADD CONSTRAINT "push_devices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."queued_emails"
    ADD CONSTRAINT "queued_emails_idempotency_key_unique" UNIQUE ("idempotency_key");



ALTER TABLE ONLY "public"."queued_emails"
    ADD CONSTRAINT "queued_emails_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_id_org_id_key" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_org_id_family_id_external_person__key" UNIQUE ("org_id", "family_id", "external_person_id");



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."records_connections"
    ADD CONSTRAINT "records_connections_connection_key" UNIQUE ("org_id", "connection_id");



ALTER TABLE ONLY "public"."records_connections"
    ADD CONSTRAINT "records_connections_pkey" PRIMARY KEY ("org_id");



ALTER TABLE ONLY "public"."records_field_settings"
    ADD CONSTRAINT "records_field_settings_pkey" PRIMARY KEY ("org_id", "field");



ALTER TABLE ONLY "public"."records_field_values"
    ADD CONSTRAINT "records_field_values_pkey" PRIMARY KEY ("org_id", "profile_id", "field");



ALTER TABLE ONLY "public"."records_household_anniversary"
    ADD CONSTRAINT "records_household_anniversary_pkey" PRIMARY KEY ("org_id", "family_id");



ALTER TABLE ONLY "public"."records_household_links"
    ADD CONSTRAINT "records_household_links_org_id_connection_id_external_famil_key" UNIQUE ("org_id", "connection_id", "external_family_id");



ALTER TABLE ONLY "public"."records_household_links"
    ADD CONSTRAINT "records_household_links_pkey" PRIMARY KEY ("org_id", "family_id");



ALTER TABLE ONLY "public"."records_household_suggestions"
    ADD CONSTRAINT "records_household_suggestions_id_org_id_key" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."records_household_suggestions"
    ADD CONSTRAINT "records_household_suggestions_org_id_connection_id_external_key" UNIQUE ("org_id", "connection_id", "external_family_id");



ALTER TABLE ONLY "public"."records_household_suggestions"
    ADD CONSTRAINT "records_household_suggestions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."records_household_values"
    ADD CONSTRAINT "records_household_values_pkey" PRIMARY KEY ("org_id", "family_id", "field");



ALTER TABLE ONLY "public"."records_intake_requests"
    ADD CONSTRAINT "records_intake_requests_pkey" PRIMARY KEY ("org_id", "profile_id");



ALTER TABLE ONLY "public"."records_intake_settings"
    ADD CONSTRAINT "records_intake_settings_pkey" PRIMARY KEY ("org_id");



ALTER TABLE ONLY "public"."records_org_settings"
    ADD CONSTRAINT "records_org_settings_pkey" PRIMARY KEY ("org_id");



ALTER TABLE ONLY "public"."records_pending_household_clears"
    ADD CONSTRAINT "records_pending_household_clears_pkey" PRIMARY KEY ("org_id", "family_id", "field");



ALTER TABLE ONLY "public"."records_pending_person_clears"
    ADD CONSTRAINT "records_pending_person_clears_pkey" PRIMARY KEY ("org_id", "profile_id", "field");



ALTER TABLE ONLY "public"."records_person_links"
    ADD CONSTRAINT "records_person_links_one_profile_per_person" UNIQUE ("org_id", "external_person_id");



ALTER TABLE ONLY "public"."records_person_links"
    ADD CONSTRAINT "records_person_links_pkey" PRIMARY KEY ("org_id", "profile_id");



ALTER TABLE ONLY "public"."records_person_state"
    ADD CONSTRAINT "records_person_state_pkey" PRIMARY KEY ("org_id", "profile_id");



ALTER TABLE ONLY "public"."records_refresh_state"
    ADD CONSTRAINT "records_refresh_state_pkey" PRIMARY KEY ("org_id");



ALTER TABLE ONLY "public"."removed_device_sends"
    ADD CONSTRAINT "removed_device_sends_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_message_unique" UNIQUE ("report_id", "message_id");



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_position_unique" UNIQUE ("report_id", "position");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_once_per_reporter" UNIQUE ("message_id", "reporter_id");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."role_changes"
    ADD CONSTRAINT "role_changes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rsvps"
    ADD CONSTRAINT "rsvps_event_id_user_id_occurrence_date_key" UNIQUE ("event_id", "user_id", "occurrence_date");



ALTER TABLE ONLY "public"."rsvps"
    ADD CONSTRAINT "rsvps_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."serving_broadcasts"
    ADD CONSTRAINT "serving_broadcasts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."serving_reminder_passes"
    ADD CONSTRAINT "serving_reminder_passes_pkey" PRIMARY KEY ("team_id", "send_date");



ALTER TABLE ONLY "public"."serving_reminder_passes"
    ADD CONSTRAINT "serving_reminder_passes_team_id_org_id_key" UNIQUE ("team_id", "send_date", "org_id");



ALTER TABLE ONLY "public"."serving_reminder_sends"
    ADD CONSTRAINT "serving_reminder_sends_pkey" PRIMARY KEY ("team_id", "send_date", "profile_id");



ALTER TABLE ONLY "public"."serving_signup_attendees"
    ADD CONSTRAINT "serving_signup_attendees_pkey" PRIMARY KEY ("signup_id", "profile_id");



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_team_id_service_date_key" UNIQUE ("team_id", "service_date");



ALTER TABLE ONLY "public"."serving_team_settings"
    ADD CONSTRAINT "serving_team_settings_pkey" PRIMARY KEY ("team_id");



ALTER TABLE ONLY "public"."site_settings"
    ADD CONSTRAINT "site_settings_pkey" PRIMARY KEY ("org_id", "key");



ALTER TABLE ONLY "public"."storage_cleanup_pending"
    ADD CONSTRAINT "storage_cleanup_pending_key_unique" UNIQUE ("bucket", "object_key");



ALTER TABLE ONLY "public"."storage_cleanup_pending"
    ADD CONSTRAINT "storage_cleanup_pending_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."supper_contributions"
    ADD CONSTRAINT "supper_contributions_pkey" PRIMARY KEY ("supper_id", "party_id");



ALTER TABLE ONLY "public"."supper_drafts"
    ADD CONSTRAINT "supper_drafts_pkey" PRIMARY KEY ("rotation_id");



ALTER TABLE ONLY "public"."supper_feed_tokens"
    ADD CONSTRAINT "supper_feed_tokens_pkey" PRIMARY KEY ("profile_id");



ALTER TABLE ONLY "public"."supper_feed_tokens"
    ADD CONSTRAINT "supper_feed_tokens_token_hash_key" UNIQUE ("token_hash");



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_id_rotation_org_unique" UNIQUE ("id", "rotation_id", "org_id");



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."supper_party_addresses"
    ADD CONSTRAINT "supper_party_addresses_pkey" PRIMARY KEY ("party_id");



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_one_party_per_rotation" UNIQUE ("rotation_id", "profile_id");



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_pkey" PRIMARY KEY ("party_id", "profile_id");



ALTER TABLE ONLY "public"."supper_party_notes"
    ADD CONSTRAINT "supper_party_notes_pkey" PRIMARY KEY ("party_id");



ALTER TABLE ONLY "public"."supper_party_unavailable_dates"
    ADD CONSTRAINT "supper_party_unavailable_dates_pkey" PRIMARY KEY ("party_id", "rotation_date_id");



ALTER TABLE ONLY "public"."supper_reminder_passes"
    ADD CONSTRAINT "supper_reminder_passes_pkey" PRIMARY KEY ("supper_id", "supper_date");



ALTER TABLE ONLY "public"."supper_reminder_passes"
    ADD CONSTRAINT "supper_reminder_passes_supper_id_supper_date_org_id_key" UNIQUE ("supper_id", "supper_date", "org_id");



ALTER TABLE ONLY "public"."supper_reminder_sends"
    ADD CONSTRAINT "supper_reminder_sends_pkey" PRIMARY KEY ("supper_id", "supper_date", "profile_id");



ALTER TABLE ONLY "public"."supper_replies"
    ADD CONSTRAINT "supper_replies_pkey" PRIMARY KEY ("supper_id", "profile_id");



ALTER TABLE ONLY "public"."supper_rotation_dates"
    ADD CONSTRAINT "supper_rotation_dates_id_rotation_org_unique" UNIQUE ("id", "rotation_id", "org_id");



ALTER TABLE ONLY "public"."supper_rotation_dates"
    ADD CONSTRAINT "supper_rotation_dates_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_id_group_org_unique" UNIQUE ("id", "group_id", "org_id");



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_pkey" PRIMARY KEY ("table_id", "party_id");



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_table_party_org_unique" UNIQUE ("table_id", "party_id", "org_id");



ALTER TABLE ONLY "public"."supper_tables"
    ADD CONSTRAINT "supper_tables_id_rotation_org_unique" UNIQUE ("id", "rotation_id", "org_id");



ALTER TABLE ONLY "public"."supper_tables"
    ADD CONSTRAINT "supper_tables_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_id_table_org_unique" UNIQUE ("id", "table_id", "org_id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_id_table_rotation_org_unique" UNIQUE ("id", "table_id", "rotation_id", "group_id", "org_id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_table_date_unique" UNIQUE ("table_id", "rotation_date_id");



ALTER TABLE ONLY "public"."team_members"
    ADD CONSTRAINT "team_members_pkey" PRIMARY KEY ("profile_id", "team_id");



ALTER TABLE ONLY "public"."team_permissions"
    ADD CONSTRAINT "team_permissions_pkey" PRIMARY KEY ("team_id", "permission");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_id_group_org_unique" UNIQUE ("id", "group_id", "org_id");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_id_org_unique" UNIQUE ("id", "org_id");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."usage_counts"
    ADD CONSTRAINT "usage_counts_pkey" PRIMARY KEY ("org_id", "usage_date", "kind", "pattern");



CREATE INDEX "about_page_group_id_idx" ON "public"."about_page" USING "btree" ("group_id");



CREATE INDEX "access_requests_group_invite_id_idx" ON "public"."access_requests" USING "btree" ("group_invite_id");



CREATE INDEX "access_requests_invite_token_idx" ON "public"."access_requests" USING "btree" ("invite_token");



CREATE UNIQUE INDEX "access_requests_one_founding_admin" ON "public"."access_requests" USING "btree" ("lower"("email")) WHERE (("approved_role" = 'admin'::"text") AND ("status" = 'approved'::"text"));



COMMENT ON INDEX "public"."access_requests_one_founding_admin" IS 'One approved founding (first admin) request per email across churches, so a concurrent second Add organization fails with TN005. Retry and resend update the same row.';



CREATE INDEX "access_requests_org_id_idx" ON "public"."access_requests" USING "btree" ("org_id");



CREATE INDEX "announcement_comment_push_sends_org_id_idx" ON "public"."announcement_comment_push_sends" USING "btree" ("org_id");



CREATE INDEX "announcement_comments_announcement_idx" ON "public"."announcement_comments" USING "btree" ("org_id", "announcement_id", "created_at");



CREATE INDEX "announcement_comments_author_id_idx" ON "public"."announcement_comments" USING "btree" ("author_id");



CREATE INDEX "announcement_push_sends_org_id_idx" ON "public"."announcement_push_sends" USING "btree" ("org_id");



CREATE INDEX "announcement_reactions_org_id_idx" ON "public"."announcement_reactions" USING "btree" ("org_id");



CREATE INDEX "announcement_reactions_profile_id_idx" ON "public"."announcement_reactions" USING "btree" ("profile_id");



CREATE INDEX "announcements_group_id_idx" ON "public"."announcements" USING "btree" ("group_id");



CREATE INDEX "announcements_org_id_idx" ON "public"."announcements" USING "btree" ("org_id");



CREATE INDEX "blocked_people_blocked_idx" ON "public"."blocked_people" USING "btree" ("blocked_id", "org_id");



CREATE INDEX "blocked_people_org_id_idx" ON "public"."blocked_people" USING "btree" ("org_id");



CREATE INDEX "calendar_subscription_tokens_org_id_idx" ON "public"."calendar_subscription_tokens" USING "btree" ("org_id");



CREATE INDEX "class_teachers_group_id_idx" ON "public"."class_teachers" USING "btree" ("group_id");



CREATE INDEX "content_reports_announcement_comment_idx" ON "public"."content_reports" USING "btree" ("announcement_comment_id", "org_id") WHERE ("announcement_comment_id" IS NOT NULL);



CREATE INDEX "content_reports_author_idx" ON "public"."content_reports" USING "btree" ("author_profile_id", "org_id") WHERE ("author_profile_id" IS NOT NULL);



CREATE INDEX "content_reports_group_idx" ON "public"."content_reports" USING "btree" ("group_id", "org_id") WHERE ("group_id" IS NOT NULL);



CREATE UNIQUE INDEX "content_reports_one_open_per_reporter" ON "public"."content_reports" USING "btree" ("kind", "target_id", "reporter_id") WHERE ("resolved_at" IS NULL);



CREATE INDEX "content_reports_open_idx" ON "public"."content_reports" USING "btree" ("org_id", "created_at" DESC) WHERE ("resolved_at" IS NULL);



CREATE INDEX "content_reports_org_id_idx" ON "public"."content_reports" USING "btree" ("org_id");



CREATE INDEX "content_reports_prayer_comment_idx" ON "public"."content_reports" USING "btree" ("prayer_comment_id", "org_id") WHERE ("prayer_comment_id" IS NOT NULL);



CREATE INDEX "content_reports_prayer_request_idx" ON "public"."content_reports" USING "btree" ("prayer_request_id", "org_id") WHERE ("prayer_request_id" IS NOT NULL);



CREATE INDEX "content_reports_reported_profile_idx" ON "public"."content_reports" USING "btree" ("reported_profile_id", "org_id") WHERE ("reported_profile_id" IS NOT NULL);



CREATE INDEX "content_reports_reporter_idx" ON "public"."content_reports" USING "btree" ("reporter_id", "org_id") WHERE ("reporter_id" IS NOT NULL);



CREATE INDEX "content_reports_resolved_by_idx" ON "public"."content_reports" USING "btree" ("resolved_by", "org_id") WHERE ("resolved_by" IS NOT NULL);



CREATE INDEX "content_reports_target_idx" ON "public"."content_reports" USING "btree" ("org_id", "kind", "target_id");



CREATE INDEX "conversation_members_added_by_idx" ON "public"."conversation_members" USING "btree" ("added_by") WHERE ("added_by" IS NOT NULL);



CREATE INDEX "conversation_members_org_id_idx" ON "public"."conversation_members" USING "btree" ("org_id");



CREATE INDEX "conversation_members_profile_idx" ON "public"."conversation_members" USING "btree" ("profile_id", "org_id");



CREATE INDEX "conversation_pending_changes_conversation_idx" ON "public"."conversation_pending_changes" USING "btree" ("conversation_id", "created_at");



CREATE INDEX "conversation_pending_changes_org_id_idx" ON "public"."conversation_pending_changes" USING "btree" ("org_id");



CREATE INDEX "conversations_created_by_idx" ON "public"."conversations" USING "btree" ("created_by") WHERE ("created_by" IS NOT NULL);



CREATE UNIQUE INDEX "conversations_direct_unique" ON "public"."conversations" USING "btree" ("org_id", "direct_key") WHERE ("kind" = 'direct'::"text");



CREATE UNIQUE INDEX "conversations_group_unique" ON "public"."conversations" USING "btree" ("org_id", "group_id") WHERE ("kind" = 'group'::"text");



CREATE UNIQUE INDEX "conversations_team_unique" ON "public"."conversations" USING "btree" ("org_id", "team_id") WHERE ("kind" = 'team'::"text");



CREATE INDEX "devices_org_id_idx" ON "public"."devices" USING "btree" ("org_id");



CREATE INDEX "devices_profile_idx" ON "public"."devices" USING "btree" ("profile_id", "org_id");



CREATE INDEX "event_answer_counts_family_id_idx" ON "public"."event_answer_counts" USING "btree" ("family_id", "org_id");



CREATE INDEX "event_answer_counts_org_id_idx" ON "public"."event_answer_counts" USING "btree" ("org_id");



CREATE INDEX "event_answer_counts_profile_id_idx" ON "public"."event_answer_counts" USING "btree" ("profile_id", "org_id");



CREATE INDEX "event_calendars_group_id_idx" ON "public"."event_calendars" USING "btree" ("group_id");



CREATE INDEX "event_calendars_org_id_idx" ON "public"."event_calendars" USING "btree" ("org_id");



CREATE INDEX "event_hosts_member_idx" ON "public"."event_hosts" USING "btree" ("group_id", "profile_id", "org_id");



CREATE INDEX "event_hosts_profile_idx" ON "public"."event_hosts" USING "btree" ("profile_id", "org_id");



CREATE INDEX "event_reminder_passes_org_occurrence_date_idx" ON "public"."event_reminder_passes" USING "btree" ("org_id", "occurrence_date");



CREATE INDEX "event_reminder_sends_profile_id_idx" ON "public"."event_reminder_sends" USING "btree" ("profile_id");



CREATE INDEX "events_calendar_id_idx" ON "public"."events" USING "btree" ("calendar_id");



CREATE INDEX "events_group_id_idx" ON "public"."events" USING "btree" ("group_id");



CREATE INDEX "events_org_id_idx" ON "public"."events" USING "btree" ("org_id");



CREATE INDEX "events_series_id_idx" ON "public"."events" USING "btree" ("series_id") WHERE ("series_id" IS NOT NULL);



CREATE INDEX "events_start_time_idx" ON "public"."events" USING "btree" ("start_time");



CREATE INDEX "family_invites_family_id_idx" ON "public"."family_invites" USING "btree" ("family_id");



CREATE INDEX "family_invites_family_member_id_idx" ON "public"."family_invites" USING "btree" ("family_member_id");



CREATE INDEX "family_invites_org_id_idx" ON "public"."family_invites" USING "btree" ("org_id");



CREATE INDEX "family_members_claimed_profile_idx" ON "public"."family_members" USING "btree" ("claimed_profile_id");



CREATE INDEX "family_members_family_id_idx" ON "public"."family_members" USING "btree" ("family_id");



CREATE INDEX "family_members_org_id_idx" ON "public"."family_members" USING "btree" ("org_id");



CREATE UNIQUE INDEX "family_members_setup_key_unique" ON "public"."family_members" USING "btree" ("org_id", "family_id", "setup_key");



CREATE INDEX "family_units_org_id_idx" ON "public"."family_units" USING "btree" ("org_id");



CREATE INDEX "feedback_org_id_idx" ON "public"."feedback" USING "btree" ("org_id");



CREATE INDEX "giving_fund_methods_group_id_idx" ON "public"."giving_fund_methods" USING "btree" ("group_id");



CREATE INDEX "giving_fund_methods_org_id_idx" ON "public"."giving_fund_methods" USING "btree" ("org_id");



CREATE INDEX "giving_funds_group_id_idx" ON "public"."giving_funds" USING "btree" ("group_id");



CREATE INDEX "giving_funds_org_id_idx" ON "public"."giving_funds" USING "btree" ("org_id");



CREATE INDEX "group_invite_uses_invite_id_idx" ON "public"."group_invite_uses" USING "btree" ("invite_id");



CREATE INDEX "group_invite_uses_org_id_idx" ON "public"."group_invite_uses" USING "btree" ("org_id");



CREATE INDEX "group_invites_group_org_idx" ON "public"."group_invites" USING "btree" ("group_id", "org_id");



CREATE INDEX "group_invites_org_id_idx" ON "public"."group_invites" USING "btree" ("org_id");



CREATE INDEX "group_join_requests_group_invite_id_idx" ON "public"."group_join_requests" USING "btree" ("group_invite_id");



CREATE INDEX "group_join_requests_group_status_idx" ON "public"."group_join_requests" USING "btree" ("group_id", "status");



CREATE UNIQUE INDEX "group_join_requests_one_pending_idx" ON "public"."group_join_requests" USING "btree" ("group_id", "profile_id") WHERE ("status" = 'pending'::"text");



CREATE INDEX "group_join_requests_org_id_idx" ON "public"."group_join_requests" USING "btree" ("org_id");



CREATE INDEX "group_join_requests_org_status_idx" ON "public"."group_join_requests" USING "btree" ("org_id", "status");



CREATE INDEX "group_labels_org_id_idx" ON "public"."group_labels" USING "btree" ("org_id");



CREATE INDEX "group_member_labels_label_id_idx" ON "public"."group_member_labels" USING "btree" ("label_id");



CREATE INDEX "group_member_labels_org_id_idx" ON "public"."group_member_labels" USING "btree" ("org_id");



CREATE INDEX "group_member_permissions_profile_idx" ON "public"."group_member_permissions" USING "btree" ("profile_id", "org_id");



CREATE INDEX "group_members_org_id_idx" ON "public"."group_members" USING "btree" ("org_id");



CREATE INDEX "group_members_profile_org_idx" ON "public"."group_members" USING "btree" ("profile_id", "org_id");



CREATE UNIQUE INDEX "group_requests_one_pending_per_name" ON "public"."group_requests" USING "btree" ("org_id", "requested_by", "name") WHERE ("status" = 'pending'::"text");



CREATE INDEX "group_requests_org_id_idx" ON "public"."group_requests" USING "btree" ("org_id");



CREATE INDEX "group_requests_org_status_idx" ON "public"."group_requests" USING "btree" ("org_id", "status");



CREATE INDEX "group_settings_org_id_idx" ON "public"."group_settings" USING "btree" ("org_id");



CREATE INDEX "groups_org_id_idx" ON "public"."groups" USING "btree" ("org_id");



CREATE INDEX "key_packages_claimed_by_idx" ON "public"."key_packages" USING "btree" ("claimed_by", "claimed_at") WHERE ("claimed_by" IS NOT NULL);



CREATE UNIQUE INDEX "key_packages_device_package_unique" ON "public"."key_packages" USING "btree" ("device_id", "org_id", "sha256"("key_package"));



CREATE INDEX "key_packages_org_id_idx" ON "public"."key_packages" USING "btree" ("org_id");



CREATE INDEX "key_packages_unclaimed_idx" ON "public"."key_packages" USING "btree" ("device_id", "created_at") WHERE ("claimed_at" IS NULL);



CREATE INDEX "lecture_series_group_id_idx" ON "public"."lecture_series" USING "btree" ("group_id");



CREATE INDEX "lecture_series_org_id_idx" ON "public"."lecture_series" USING "btree" ("org_id");



CREATE INDEX "lectures_group_id_idx" ON "public"."lectures" USING "btree" ("group_id");



CREATE INDEX "lectures_org_id_idx" ON "public"."lectures" USING "btree" ("org_id");



CREATE INDEX "lectures_series_id_idx" ON "public"."lectures" USING "btree" ("series_id");



CREATE INDEX "member_account_requests_account_id_idx" ON "public"."member_account_requests" USING "btree" ("account_id");



CREATE INDEX "member_account_requests_created_by_idx" ON "public"."member_account_requests" USING "btree" ("created_by");



CREATE INDEX "member_account_requests_group_id_idx" ON "public"."member_account_requests" USING "btree" ("group_id");



CREATE INDEX "member_account_requests_member_id_idx" ON "public"."member_account_requests" USING "btree" ("member_id");



CREATE UNIQUE INDEX "member_account_requests_one_live_link_idx" ON "public"."member_account_requests" USING "btree" ("member_id") WHERE (("kind" = 'link'::"text") AND ("used_at" IS NULL) AND ("armed_at" IS NOT NULL));



CREATE UNIQUE INDEX "member_account_requests_one_open_invite_idx" ON "public"."member_account_requests" USING "btree" ("member_id") WHERE (("kind" = 'invite'::"text") AND ("used_at" IS NULL));



CREATE INDEX "member_account_requests_org_id_idx" ON "public"."member_account_requests" USING "btree" ("org_id");



CREATE INDEX "member_without_account_adds_created_by_idx" ON "public"."member_without_account_adds" USING "btree" ("created_by");



CREATE INDEX "member_without_account_adds_group_id_idx" ON "public"."member_without_account_adds" USING "btree" ("group_id");



CREATE INDEX "member_without_account_adds_org_id_idx" ON "public"."member_without_account_adds" USING "btree" ("org_id");



CREATE INDEX "message_removals_conversation_idx" ON "public"."message_removals" USING "btree" ("conversation_id", "org_id");



CREATE INDEX "message_removals_org_id_idx" ON "public"."message_removals" USING "btree" ("org_id");



CREATE INDEX "message_removals_removed_by_idx" ON "public"."message_removals" USING "btree" ("removed_by", "org_id") WHERE ("removed_by" IS NOT NULL);



CREATE INDEX "messages_backup_tries_org_id_idx" ON "public"."messages_backup_tries" USING "btree" ("org_id");



CREATE INDEX "messages_backup_tries_profile_idx" ON "public"."messages_backup_tries" USING "btree" ("profile_id", "org_id", "tried_at");



CREATE INDEX "messages_backups_org_id_idx" ON "public"."messages_backups" USING "btree" ("org_id");



CREATE INDEX "mls_message_senders_org_id_idx" ON "public"."mls_message_senders" USING "btree" ("org_id");



CREATE INDEX "mls_message_senders_profile_idx" ON "public"."mls_message_senders" USING "btree" ("profile_id", "org_id");



CREATE INDEX "mls_messages_org_id_idx" ON "public"."mls_messages" USING "btree" ("org_id");



CREATE INDEX "mls_messages_recipient_device_idx" ON "public"."mls_messages" USING "btree" ("recipient_device_id") WHERE ("recipient_device_id" IS NOT NULL);



CREATE INDEX "mls_messages_sender_recent_idx" ON "public"."mls_messages" USING "btree" ("sender_device_id", "created_at") WHERE ("content_type" <> 'welcome'::"text");



CREATE INDEX "org_domain_worker_events_unacknowledged_idx" ON "public"."org_domain_worker_events" USING "btree" ("org_id", "domain") WHERE ("acknowledged_at" IS NULL);



CREATE INDEX "org_domains_domain_idx" ON "public"."org_domains" USING "btree" ("domain") WHERE ("status" = 'verified'::"public"."org_domain_status");



CREATE UNIQUE INDEX "org_domains_org_domain_key" ON "public"."org_domains" USING "btree" ("org_id", "domain") WHERE ("status" <> 'removing'::"public"."org_domain_status");



CREATE UNIQUE INDEX "org_domains_verified_domain_key" ON "public"."org_domains" USING "btree" ("domain") WHERE ("status" = ANY (ARRAY['verified'::"public"."org_domain_status", 'removing'::"public"."org_domain_status"]));



CREATE UNIQUE INDEX "org_email_domains_org_key" ON "public"."org_email_domains" USING "btree" ("org_id");



CREATE INDEX "prayer_comments_request_idx" ON "public"."prayer_comments" USING "btree" ("org_id", "request_id", "created_at");



CREATE INDEX "prayer_comments_writer_id_idx" ON "public"."prayer_comments" USING "btree" ("writer_id") WHERE ("writer_id" IS NOT NULL);



CREATE INDEX "prayer_requests_author_id_idx" ON "public"."prayer_requests" USING "btree" ("author_id");



CREATE INDEX "prayer_requests_created_at_idx" ON "public"."prayer_requests" USING "btree" ("created_at" DESC);



CREATE INDEX "prayer_requests_group_id_idx" ON "public"."prayer_requests" USING "btree" ("group_id");



CREATE INDEX "prayer_requests_org_id_idx" ON "public"."prayer_requests" USING "btree" ("org_id");



CREATE INDEX "prayer_responses_group_id_idx" ON "public"."prayer_responses" USING "btree" ("group_id");



CREATE INDEX "prayer_responses_org_id_idx" ON "public"."prayer_responses" USING "btree" ("org_id");



CREATE INDEX "prayer_responses_profile_id_idx" ON "public"."prayer_responses" USING "btree" ("profile_id");



CREATE INDEX "profiles_family_id_idx" ON "public"."profiles" USING "btree" ("family_id");



CREATE INDEX "profiles_org_id_last_first_idx" ON "public"."profiles" USING "btree" ("org_id", "last_name", "first_name");



CREATE INDEX "push_devices_org_profile_idx" ON "public"."push_devices" USING "btree" ("org_id", "profile_id");



CREATE INDEX "queued_emails_announcement_id_idx" ON "public"."queued_emails" USING "btree" ("announcement_id", "org_id") WHERE ("announcement_id" IS NOT NULL);



CREATE INDEX "queued_emails_org_due_idx" ON "public"."queued_emails" USING "btree" ("org_id", "send_after");



CREATE INDEX "queued_emails_profile_id_idx" ON "public"."queued_emails" USING "btree" ("profile_id", "org_id") WHERE ("profile_id" IS NOT NULL);



CREATE INDEX "records_child_suggestions_decided_by_idx" ON "public"."records_child_suggestions" USING "btree" ("decided_by") WHERE ("decided_by" IS NOT NULL);



CREATE INDEX "records_child_suggestions_family_id_idx" ON "public"."records_child_suggestions" USING "btree" ("family_id");



CREATE INDEX "records_child_suggestions_family_member_id_idx" ON "public"."records_child_suggestions" USING "btree" ("family_member_id") WHERE ("family_member_id" IS NOT NULL);



CREATE INDEX "records_connections_connected_by_idx" ON "public"."records_connections" USING "btree" ("connected_by") WHERE ("connected_by" IS NOT NULL);



CREATE INDEX "records_field_settings_updated_by_idx" ON "public"."records_field_settings" USING "btree" ("updated_by") WHERE ("updated_by" IS NOT NULL);



CREATE INDEX "records_field_values_profile_id_idx" ON "public"."records_field_values" USING "btree" ("profile_id");



CREATE INDEX "records_household_anniversary_connection_idx" ON "public"."records_household_anniversary" USING "btree" ("org_id", "connection_id");



CREATE INDEX "records_household_anniversary_family_id_idx" ON "public"."records_household_anniversary" USING "btree" ("family_id");



CREATE INDEX "records_household_links_confirmed_by_idx" ON "public"."records_household_links" USING "btree" ("confirmed_by") WHERE ("confirmed_by" IS NOT NULL);



CREATE INDEX "records_household_links_family_id_idx" ON "public"."records_household_links" USING "btree" ("family_id");



CREATE INDEX "records_household_suggestions_target_family_id_idx" ON "public"."records_household_suggestions" USING "btree" ("target_family_id") WHERE ("target_family_id" IS NOT NULL);



CREATE INDEX "records_household_values_family_id_idx" ON "public"."records_household_values" USING "btree" ("family_id");



CREATE INDEX "records_intake_requests_profile_id_idx" ON "public"."records_intake_requests" USING "btree" ("profile_id");



CREATE INDEX "records_intake_requests_state_idx" ON "public"."records_intake_requests" USING "btree" ("org_id", "state", "finished_at");



CREATE INDEX "records_intake_settings_connection_idx" ON "public"."records_intake_settings" USING "btree" ("org_id", "connection_id");



CREATE INDEX "records_intake_settings_enabled_by_idx" ON "public"."records_intake_settings" USING "btree" ("enabled_by") WHERE ("enabled_by" IS NOT NULL);



CREATE INDEX "records_org_settings_updated_by_idx" ON "public"."records_org_settings" USING "btree" ("updated_by") WHERE ("updated_by" IS NOT NULL);



CREATE INDEX "records_pending_household_clears_connection_idx" ON "public"."records_pending_household_clears" USING "btree" ("org_id", "connection_id");



CREATE INDEX "records_pending_household_clears_family_id_idx" ON "public"."records_pending_household_clears" USING "btree" ("family_id");



CREATE INDEX "records_pending_person_clears_connection_idx" ON "public"."records_pending_person_clears" USING "btree" ("org_id", "connection_id");



CREATE INDEX "records_pending_person_clears_profile_id_idx" ON "public"."records_pending_person_clears" USING "btree" ("profile_id");



CREATE INDEX "records_person_links_connection_idx" ON "public"."records_person_links" USING "btree" ("org_id", "connection_id");



CREATE INDEX "records_person_links_linked_by_idx" ON "public"."records_person_links" USING "btree" ("linked_by") WHERE ("linked_by" IS NOT NULL);



CREATE INDEX "records_person_links_profile_id_idx" ON "public"."records_person_links" USING "btree" ("profile_id");



CREATE INDEX "records_person_state_profile_id_idx" ON "public"."records_person_state" USING "btree" ("profile_id");



CREATE INDEX "removed_device_sends_org_id_idx" ON "public"."removed_device_sends" USING "btree" ("org_id");



CREATE INDEX "removed_device_sends_profile_idx" ON "public"."removed_device_sends" USING "btree" ("profile_id", "org_id", "removed_at");



CREATE INDEX "reported_message_context_message_idx" ON "public"."reported_message_context" USING "btree" ("message_id", "conversation_id", "org_id");



CREATE INDEX "reported_message_context_org_id_idx" ON "public"."reported_message_context" USING "btree" ("org_id");



CREATE INDEX "reported_message_context_sender_idx" ON "public"."reported_message_context" USING "btree" ("sender_profile_id", "org_id") WHERE ("sender_profile_id" IS NOT NULL);



CREATE INDEX "reported_messages_conversation_idx" ON "public"."reported_messages" USING "btree" ("conversation_id");



CREATE INDEX "reported_messages_open_idx" ON "public"."reported_messages" USING "btree" ("org_id", "created_at" DESC) WHERE ("resolved_at" IS NULL);



CREATE INDEX "reported_messages_reporter_idx" ON "public"."reported_messages" USING "btree" ("reporter_id") WHERE ("reporter_id" IS NOT NULL);



CREATE INDEX "reported_messages_resolved_by_idx" ON "public"."reported_messages" USING "btree" ("resolved_by") WHERE ("resolved_by" IS NOT NULL);



CREATE INDEX "reported_messages_sender_idx" ON "public"."reported_messages" USING "btree" ("sender_profile_id") WHERE ("sender_profile_id" IS NOT NULL);



CREATE INDEX "role_changes_actor_id_idx" ON "public"."role_changes" USING "btree" ("actor_id");



CREATE INDEX "role_changes_group_id_idx" ON "public"."role_changes" USING "btree" ("group_id");



CREATE INDEX "role_changes_org_created_idx" ON "public"."role_changes" USING "btree" ("org_id", "created_at" DESC, "id" DESC);



CREATE INDEX "role_changes_profile_id_idx" ON "public"."role_changes" USING "btree" ("profile_id");



CREATE INDEX "rsvps_org_id_idx" ON "public"."rsvps" USING "btree" ("org_id");



CREATE INDEX "rsvps_user_id_idx" ON "public"."rsvps" USING "btree" ("user_id");



CREATE INDEX "serving_broadcasts_org_id_idx" ON "public"."serving_broadcasts" USING "btree" ("org_id");



CREATE INDEX "serving_reminder_passes_org_send_date_idx" ON "public"."serving_reminder_passes" USING "btree" ("org_id", "send_date");



CREATE INDEX "serving_reminder_sends_profile_id_idx" ON "public"."serving_reminder_sends" USING "btree" ("profile_id");



CREATE INDEX "serving_signup_attendees_org_id_idx" ON "public"."serving_signup_attendees" USING "btree" ("org_id");



CREATE INDEX "serving_signup_attendees_profile_idx" ON "public"."serving_signup_attendees" USING "btree" ("profile_id");



CREATE INDEX "serving_signups_assigned_by_idx" ON "public"."serving_signups" USING "btree" ("assigned_by");



CREATE INDEX "serving_signups_org_id_idx" ON "public"."serving_signups" USING "btree" ("org_id");



CREATE INDEX "serving_signups_service_date_idx" ON "public"."serving_signups" USING "btree" ("service_date");



CREATE INDEX "serving_team_settings_org_id_idx" ON "public"."serving_team_settings" USING "btree" ("org_id");



CREATE INDEX "storage_cleanup_pending_org_idx" ON "public"."storage_cleanup_pending" USING "btree" ("org_id", "bucket", "created_at");



CREATE INDEX "supper_contributions_rotation_idx" ON "public"."supper_contributions" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_contributions_seat_idx" ON "public"."supper_contributions" USING "btree" ("table_id", "party_id", "org_id");



CREATE INDEX "supper_contributions_supper_idx" ON "public"."supper_contributions" USING "btree" ("supper_id", "table_id", "rotation_id", "group_id", "org_id");



CREATE INDEX "supper_drafts_rotation_group_idx" ON "public"."supper_drafts" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_feed_tokens_org_idx" ON "public"."supper_feed_tokens" USING "btree" ("org_id");



CREATE INDEX "supper_feed_tokens_profile_org_idx" ON "public"."supper_feed_tokens" USING "btree" ("profile_id", "org_id");



CREATE INDEX "supper_parties_created_by_idx" ON "public"."supper_parties" USING "btree" ("created_by");



CREATE INDEX "supper_parties_preferred_date_idx" ON "public"."supper_parties" USING "btree" ("preferred_rotation_date_id");



CREATE INDEX "supper_parties_rotation_idx" ON "public"."supper_parties" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_party_addresses_party_rotation_idx" ON "public"."supper_party_addresses" USING "btree" ("party_id", "rotation_id", "org_id");



CREATE INDEX "supper_party_addresses_rotation_idx" ON "public"."supper_party_addresses" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_party_members_group_member_idx" ON "public"."supper_party_members" USING "btree" ("group_id", "profile_id", "org_id");



CREATE INDEX "supper_party_members_profile_idx" ON "public"."supper_party_members" USING "btree" ("profile_id");



CREATE INDEX "supper_party_members_rotation_group_idx" ON "public"."supper_party_members" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_party_notes_party_rotation_idx" ON "public"."supper_party_notes" USING "btree" ("party_id", "rotation_id", "org_id");



CREATE INDEX "supper_party_notes_rotation_idx" ON "public"."supper_party_notes" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_party_unavailable_dates_date_idx" ON "public"."supper_party_unavailable_dates" USING "btree" ("rotation_date_id", "rotation_id", "org_id");



CREATE INDEX "supper_party_unavailable_dates_party_idx" ON "public"."supper_party_unavailable_dates" USING "btree" ("party_id", "rotation_id", "org_id");



CREATE INDEX "supper_party_unavailable_dates_rotation_idx" ON "public"."supper_party_unavailable_dates" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_reminder_passes_org_date_idx" ON "public"."supper_reminder_passes" USING "btree" ("org_id", "supper_date");



CREATE INDEX "supper_reminder_passes_supper_org_idx" ON "public"."supper_reminder_passes" USING "btree" ("supper_id", "org_id");



CREATE INDEX "supper_reminder_sends_profile_idx" ON "public"."supper_reminder_sends" USING "btree" ("profile_id", "org_id");



CREATE INDEX "supper_replies_profile_idx" ON "public"."supper_replies" USING "btree" ("profile_id", "org_id");



CREATE INDEX "supper_replies_replied_by_idx" ON "public"."supper_replies" USING "btree" ("replied_by", "org_id");



CREATE INDEX "supper_replies_supper_org_idx" ON "public"."supper_replies" USING "btree" ("supper_id", "org_id");



CREATE INDEX "supper_rotation_dates_rotation_idx" ON "public"."supper_rotation_dates" USING "btree" ("rotation_id", "group_id", "org_id", "starts_at");



CREATE INDEX "supper_rotations_created_by_idx" ON "public"."supper_rotations" USING "btree" ("created_by");



CREATE INDEX "supper_rotations_group_idx" ON "public"."supper_rotations" USING "btree" ("group_id", "org_id");



CREATE UNIQUE INDEX "supper_rotations_one_running" ON "public"."supper_rotations" USING "btree" ("group_id") WHERE ("status" = ANY (ARRAY['open'::"text", 'published'::"text"]));



CREATE INDEX "supper_rotations_previous_idx" ON "public"."supper_rotations" USING "btree" ("previous_rotation_id");



CREATE INDEX "supper_seats_party_idx" ON "public"."supper_seats" USING "btree" ("party_id", "rotation_id", "org_id");



CREATE INDEX "supper_seats_rotation_idx" ON "public"."supper_seats" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "supper_seats_table_rotation_idx" ON "public"."supper_seats" USING "btree" ("table_id", "rotation_id", "org_id");



CREATE INDEX "supper_tables_date_idx" ON "public"."supper_tables" USING "btree" ("rotation_date_id", "rotation_id", "org_id");



CREATE INDEX "supper_tables_rotation_idx" ON "public"."supper_tables" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "suppers_date_idx" ON "public"."suppers" USING "btree" ("rotation_date_id", "rotation_id", "org_id");



CREATE INDEX "suppers_host_idx" ON "public"."suppers" USING "btree" ("table_id", "host_party_id", "org_id");



CREATE INDEX "suppers_org_starts_idx" ON "public"."suppers" USING "btree" ("org_id", "starts_at");



CREATE INDEX "suppers_rotation_group_idx" ON "public"."suppers" USING "btree" ("rotation_id", "group_id", "org_id");



CREATE INDEX "suppers_rotation_starts_idx" ON "public"."suppers" USING "btree" ("rotation_id", "starts_at");



CREATE INDEX "suppers_table_rotation_idx" ON "public"."suppers" USING "btree" ("table_id", "rotation_id", "org_id");



CREATE INDEX "team_members_org_id_idx" ON "public"."team_members" USING "btree" ("org_id");



CREATE INDEX "team_members_team_id_idx" ON "public"."team_members" USING "btree" ("team_id");



CREATE INDEX "team_permissions_group_idx" ON "public"."team_permissions" USING "btree" ("group_id", "permission");



CREATE INDEX "team_permissions_org_id_idx" ON "public"."team_permissions" USING "btree" ("org_id");



CREATE INDEX "teams_group_id_idx" ON "public"."teams" USING "btree" ("group_id");



CREATE INDEX "teams_org_id_idx" ON "public"."teams" USING "btree" ("org_id");



CREATE OR REPLACE VIEW "public"."profiles_directory" WITH ("security_invoker"='true') AS
 SELECT "p"."id",
    "p"."first_name",
    "p"."last_name",
    "p"."preferred_name",
    "p"."avatar_url",
    "p"."role",
    "p"."relationship",
    "p"."bio",
    "p"."family_id",
    "p"."created_at",
    "public"."profile_directory_email"("p"."id") AS "email",
    "p"."phone_mobile",
    "p"."phone_home",
    "p"."phone_work",
    "p"."address_line1",
    "p"."address_line2",
    "p"."city",
    "p"."state",
    "p"."postal_code",
    "p"."birth_month",
    "p"."birth_day",
    "p"."birth_year",
    "p"."anniversary",
    "p"."occupation",
    "p"."employer",
    COALESCE("jsonb_agg"("jsonb_build_object"('id', "mg"."id", 'name', "mg"."name", 'color', "mg"."color", 'icon', "mg"."icon") ORDER BY "mg"."display_order") FILTER (WHERE ("mg"."id" IS NOT NULL)), '[]'::"jsonb") AS "groups",
    "p"."org_id",
    "p"."suffix",
    "p"."gender",
    "p"."has_login",
    "p"."phonetic_first_name",
    "p"."phonetic_last_name",
    "p"."work_email",
    "p"."website_url",
    "p"."website_kind",
    "public"."social_profile_links"("p"."social_profiles") AS "social_profiles"
   FROM (("public"."profiles" "p"
     LEFT JOIN "public"."team_members" "pg" ON ((("p"."id" = "pg"."profile_id") AND ("pg"."org_id" = "p"."org_id"))))
     LEFT JOIN "public"."teams" "mg" ON ((("pg"."team_id" = "mg"."id") AND ("mg"."org_id" = "p"."org_id"))))
  WHERE (("p"."is_unlisted" = false) AND ("p"."role" = ANY (ARRAY['member'::"text", 'admin'::"text"])) AND ("p"."org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")))
  GROUP BY "p"."id";



CREATE OR REPLACE TRIGGER "access_requests_member_without_account_email_lock" BEFORE INSERT OR UPDATE OF "email", "status" ON "public"."access_requests" FOR EACH ROW EXECUTE FUNCTION "public"."member_without_account_email_lock"();



CREATE OR REPLACE TRIGGER "announcement_comments_mark_edited" BEFORE UPDATE ON "public"."announcement_comments" FOR EACH ROW EXECUTE FUNCTION "public"."announcement_comments_mark_edited"();



CREATE OR REPLACE TRIGGER "conversation_members_clamp_read_point" BEFORE INSERT OR UPDATE OF "last_read_seq" ON "public"."conversation_members" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_members_clamp_read_point"();



CREATE OR REPLACE TRIGGER "conversation_members_conversation_change" AFTER INSERT OR DELETE OR UPDATE OF "left_at" ON "public"."conversation_members" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_membership_changed"();



CREATE OR REPLACE TRIGGER "conversations_queue_photo_cleanup" BEFORE DELETE ON "public"."conversations" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_queue_photo_cleanup"();



CREATE OR REPLACE TRIGGER "devices_conversation_change" AFTER INSERT OR DELETE ON "public"."devices" FOR EACH ROW EXECUTE FUNCTION "public"."device_changed"();



CREATE OR REPLACE TRIGGER "devices_keep_send_count" BEFORE DELETE ON "public"."devices" FOR EACH ROW EXECUTE FUNCTION "public"."device_keep_send_count"();



CREATE OR REPLACE TRIGGER "event_answer_counts_check" BEFORE INSERT OR UPDATE ON "public"."event_answer_counts" FOR EACH ROW EXECUTE FUNCTION "public"."event_answer_counts_check"();



CREATE OR REPLACE TRIGGER "events_identity_guard" BEFORE UPDATE ON "public"."events" FOR EACH ROW WHEN ((((((((((("old"."created_by" IS DISTINCT FROM "new"."created_by") OR ("old"."group_id" IS DISTINCT FROM "new"."group_id")) OR ("old"."org_id" IS DISTINCT FROM "new"."org_id")) OR ("old"."series_id" IS DISTINCT FROM "new"."series_id")) OR ("old"."series_occurrence_date" IS DISTINCT FROM "new"."series_occurrence_date")) OR ("old"."recurrence_frequency" IS DISTINCT FROM "new"."recurrence_frequency")) OR ("old"."recurrence_interval" IS DISTINCT FROM "new"."recurrence_interval")) OR ("old"."recurrence_end_mode" IS DISTINCT FROM "new"."recurrence_end_mode")) OR ("old"."recurrence_count" IS DISTINCT FROM "new"."recurrence_count")) OR ("old"."recurrence_until" IS DISTINCT FROM "new"."recurrence_until"))) EXECUTE FUNCTION "public"."events_identity_guard"();



CREATE OR REPLACE TRIGGER "family_invites_member_without_account_email_lock" BEFORE INSERT OR UPDATE OF "invite_email" ON "public"."family_invites" FOR EACH ROW EXECUTE FUNCTION "public"."member_without_account_email_lock"();



CREATE OR REPLACE TRIGGER "family_invites_refuse_child" BEFORE INSERT OR UPDATE OF "family_member_id", "family_id", "org_id" ON "public"."family_invites" FOR EACH ROW EXECUTE FUNCTION "public"."family_invites_refuse_child"();



CREATE OR REPLACE TRIGGER "family_members_clear_child_year" BEFORE INSERT OR UPDATE ON "public"."family_members" FOR EACH ROW EXECUTE FUNCTION "public"."family_members_clear_child_year"();



CREATE OR REPLACE TRIGGER "family_members_photo_own_folder" BEFORE INSERT OR UPDATE OF "avatar_url" ON "public"."family_members" FOR EACH ROW EXECUTE FUNCTION "public"."family_members_photo_own_folder"();



CREATE OR REPLACE TRIGGER "family_members_retire_child_invites" AFTER UPDATE OF "relationship", "claimed_profile_id" ON "public"."family_members" FOR EACH ROW EXECUTE FUNCTION "public"."family_members_retire_child_invites"();



CREATE OR REPLACE TRIGGER "family_members_touch_updated_at" BEFORE UPDATE ON "public"."family_members" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "family_units_phone_owner_guard" BEFORE INSERT OR UPDATE ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."family_units_phone_owner_guard"();



CREATE OR REPLACE TRIGGER "family_units_photo_own_folder" BEFORE INSERT OR UPDATE OF "photo_url" ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."family_units_photo_own_folder"();



CREATE OR REPLACE TRIGGER "family_units_sync_anniversary" BEFORE INSERT OR UPDATE ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."family_units_sync_anniversary"();



CREATE OR REPLACE TRIGGER "family_units_touch_updated_at" BEFORE UPDATE ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "giving_funds_keep_recipients_in_group" BEFORE INSERT OR UPDATE OF "steward_id", "co_steward_id", "group_id", "org_id", "needs_review" ON "public"."giving_funds" FOR EACH ROW EXECUTE FUNCTION "public"."giving_fund_recipients_guard"();



CREATE OR REPLACE TRIGGER "group_invites_revoke_is_final" BEFORE UPDATE OF "revoked_at", "requires_approval" ON "public"."group_invites" FOR EACH ROW EXECUTE FUNCTION "public"."group_invites_revoke_is_final"();



CREATE OR REPLACE TRIGGER "group_member_permissions_role_change" AFTER INSERT OR DELETE OR UPDATE ON "public"."group_member_permissions" FOR EACH ROW EXECUTE FUNCTION "public"."role_change_on_permission"();



CREATE OR REPLACE TRIGGER "group_members_conversation_change" AFTER INSERT OR DELETE OR UPDATE OF "group_id", "profile_id" ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_membership_changed"();



CREATE OR REPLACE TRIGGER "group_members_keep_a_leader" BEFORE DELETE OR UPDATE ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."group_members_keep_a_leader"();



CREATE OR REPLACE TRIGGER "group_members_leave_funds" AFTER DELETE OR UPDATE OF "group_id", "profile_id", "org_id" ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."group_member_removed_leaves_funds"();



CREATE OR REPLACE TRIGGER "group_members_leave_teams" AFTER DELETE OR UPDATE OF "group_id", "profile_id", "org_id" ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."group_member_removed_leaves_teams"();



CREATE OR REPLACE TRIGGER "group_members_role_change" AFTER INSERT OR DELETE OR UPDATE ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."role_change_on_group_member"();



CREATE OR REPLACE TRIGGER "group_requests_text_length_check" BEFORE INSERT OR UPDATE OF "name", "description" ON "public"."group_requests" FOR EACH ROW EXECUTE FUNCTION "public"."group_text_length_check"();



CREATE OR REPLACE TRIGGER "group_settings_role_change" AFTER INSERT OR DELETE OR UPDATE OF "prayer_team_id" ON "public"."group_settings" FOR EACH ROW EXECUTE FUNCTION "public"."role_change_on_prayer_team_setting"();



CREATE OR REPLACE TRIGGER "groups_conversation" AFTER INSERT ON "public"."groups" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_for_group_or_team"();



CREATE OR REPLACE TRIGGER "groups_text_length_check" BEFORE INSERT OR UPDATE OF "name", "description" ON "public"."groups" FOR EACH ROW EXECUTE FUNCTION "public"."group_text_length_check"();



CREATE OR REPLACE TRIGGER "groups_touch_updated_at" BEFORE UPDATE ON "public"."groups" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "message_removals_broadcast" AFTER INSERT ON "public"."message_removals" REFERENCING NEW TABLE AS "inserted" FOR EACH STATEMENT EXECUTE FUNCTION "public"."message_removals_broadcast"();



CREATE OR REPLACE TRIGGER "messages_backups_touch" BEFORE INSERT OR UPDATE ON "public"."messages_backups" FOR EACH ROW EXECUTE FUNCTION "public"."messages_backups_touch"();



CREATE OR REPLACE TRIGGER "mls_messages_before_insert" BEFORE INSERT ON "public"."mls_messages" FOR EACH ROW EXECUTE FUNCTION "public"."mls_messages_before_insert"();



CREATE OR REPLACE TRIGGER "mls_messages_broadcast" AFTER INSERT ON "public"."mls_messages" REFERENCING NEW TABLE AS "inserted" FOR EACH STATEMENT EXECUTE FUNCTION "public"."mls_messages_broadcast"();



CREATE OR REPLACE TRIGGER "mls_messages_push" AFTER INSERT ON "public"."mls_messages" FOR EACH ROW WHEN ((("new"."content_type" = 'application'::"text") AND "new"."notify")) EXECUTE FUNCTION "public"."mls_messages_push"();



CREATE OR REPLACE TRIGGER "organizations_timezone_check" BEFORE INSERT OR UPDATE OF "timezone" ON "public"."organizations" FOR EACH ROW EXECUTE FUNCTION "public"."organizations_timezone_check"();



CREATE OR REPLACE TRIGGER "profiles_email_by_owner_or_admin" BEFORE UPDATE OF "email" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."profiles_email_by_owner_or_admin"();



CREATE OR REPLACE TRIGGER "profiles_keep_has_login" BEFORE UPDATE OF "has_login" ON "public"."profiles" FOR EACH ROW WHEN (("old"."has_login" IS DISTINCT FROM "new"."has_login")) EXECUTE FUNCTION "public"."profiles_keep_has_login"();



CREATE OR REPLACE TRIGGER "profiles_keep_id" BEFORE UPDATE OF "id" ON "public"."profiles" FOR EACH ROW WHEN (("old"."id" IS DISTINCT FROM "new"."id")) EXECUTE FUNCTION "public"."profiles_keep_id"();



CREATE OR REPLACE TRIGGER "profiles_keep_one_church_admin" BEFORE DELETE OR UPDATE OF "role" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."profiles_keep_one_church_admin"();



CREATE OR REPLACE TRIGGER "profiles_member_invite_claim_guard" BEFORE UPDATE OF "email" ON "public"."profiles" FOR EACH ROW WHEN (((NOT "new"."has_login") AND ("lower"("new"."email") IS DISTINCT FROM "lower"("old"."email")))) EXECUTE FUNCTION "public"."profiles_member_invite_claim_guard"();



CREATE OR REPLACE TRIGGER "profiles_member_without_account_email" BEFORE UPDATE OF "email" ON "public"."profiles" FOR EACH ROW WHEN (((NOT "new"."has_login") AND ("new"."email" IS NOT NULL) AND ("lower"("new"."email") IS DISTINCT FROM "lower"("old"."email")))) EXECUTE FUNCTION "public"."profiles_member_without_account_email"();



CREATE OR REPLACE TRIGGER "profiles_own_event_reminders" BEFORE UPDATE OF "email_event_reminders" ON "public"."profiles" FOR EACH ROW WHEN (("old"."email_event_reminders" IS DISTINCT FROM "new"."email_event_reminders")) EXECUTE FUNCTION "public"."profiles_own_event_reminders"();



CREATE OR REPLACE TRIGGER "profiles_own_group_announcements_email" BEFORE UPDATE OF "email_group_announcements" ON "public"."profiles" FOR EACH ROW WHEN (("old"."email_group_announcements" IS DISTINCT FROM "new"."email_group_announcements")) EXECUTE FUNCTION "public"."profiles_own_group_announcements_email"();



CREATE OR REPLACE TRIGGER "profiles_own_supper_club_email" BEFORE UPDATE OF "email_supper_club" ON "public"."profiles" FOR EACH ROW WHEN (("old"."email_supper_club" IS DISTINCT FROM "new"."email_supper_club")) EXECUTE FUNCTION "public"."profiles_own_supper_club_email"();



CREATE OR REPLACE TRIGGER "profiles_photo_own_folder" BEFORE INSERT OR UPDATE OF "avatar_url" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."profiles_photo_own_folder"();



CREATE OR REPLACE TRIGGER "profiles_settle_counts_on_delete" AFTER DELETE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."profiles_settle_counts"();



CREATE OR REPLACE TRIGGER "profiles_settle_counts_on_update" AFTER UPDATE OF "family_id", "relationship" ON "public"."profiles" FOR EACH ROW WHEN ((("old"."family_id" IS DISTINCT FROM "new"."family_id") OR ("old"."relationship" IS DISTINCT FROM "new"."relationship"))) EXECUTE FUNCTION "public"."profiles_settle_counts"();



CREATE OR REPLACE TRIGGER "profiles_touch_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "records_anniversary_unlinked" AFTER DELETE OR UPDATE OF "family_id", "relationship" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."records_anniversary_unlinked"();



CREATE OR REPLACE TRIGGER "records_anniversary_unlinked" AFTER DELETE ON "public"."records_person_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_anniversary_unlinked"();



CREATE OR REPLACE TRIGGER "records_grade_member_edit" BEFORE UPDATE OF "graduation_year" ON "public"."family_members" FOR EACH ROW EXECUTE FUNCTION "public"."records_grade_member_edit"();



CREATE OR REPLACE TRIGGER "records_household_changed" AFTER UPDATE OF "family_id" ON "public"."profiles" FOR EACH ROW WHEN (("old"."family_id" IS DISTINCT FROM "new"."family_id")) EXECUTE FUNCTION "public"."records_household_changed"();



CREATE OR REPLACE TRIGGER "records_household_member_edit" BEFORE UPDATE OF "anniversary_month", "anniversary_day", "anniversary_year" ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."records_household_member_edit"();



CREATE OR REPLACE TRIGGER "records_household_value_edit" BEFORE UPDATE OF "address_line1", "address_line2", "city", "state", "postal_code", "phone_home", "phone_profile_id" ON "public"."family_units" FOR EACH ROW EXECUTE FUNCTION "public"."records_household_value_edit"();



CREATE OR REPLACE TRIGGER "records_intake_consent_guard" BEFORE INSERT OR UPDATE ON "public"."records_intake_requests" FOR EACH ROW WHEN (("new"."state" = 'consented'::"public"."records_intake_state")) EXECUTE FUNCTION "public"."records_intake_consent_guard"();



CREATE OR REPLACE TRIGGER "records_intake_link_cleanup" AFTER INSERT OR UPDATE OF "profile_id" ON "public"."records_person_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_intake_link_cleanup"();



CREATE OR REPLACE TRIGGER "records_intake_settings_cleanup" AFTER DELETE ON "public"."records_intake_settings" FOR EACH ROW EXECUTE FUNCTION "public"."records_intake_settings_cleanup"();



CREATE OR REPLACE TRIGGER "records_live_anniversary_guard" BEFORE INSERT OR UPDATE ON "public"."records_household_anniversary" FOR EACH ROW EXECUTE FUNCTION "public"."records_live_anniversary_guard"();



CREATE OR REPLACE TRIGGER "records_live_child_guard" BEFORE INSERT OR UPDATE ON "public"."records_child_suggestions" FOR EACH ROW EXECUTE FUNCTION "public"."records_live_child_guard"();



CREATE OR REPLACE TRIGGER "records_live_value_guard" BEFORE INSERT OR UPDATE ON "public"."records_field_values" FOR EACH ROW EXECUTE FUNCTION "public"."records_live_value_guard"();



CREATE OR REPLACE TRIGGER "records_live_value_guard" BEFORE INSERT OR UPDATE ON "public"."records_household_values" FOR EACH ROW EXECUTE FUNCTION "public"."records_live_value_guard"();



CREATE OR REPLACE TRIGGER "records_pending_clears_carry" AFTER INSERT ON "public"."records_household_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_pending_clears_carry"();



CREATE OR REPLACE TRIGGER "records_pending_clears_carry" AFTER INSERT OR UPDATE OF "profile_id" ON "public"."records_person_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_pending_clears_carry"();



CREATE OR REPLACE TRIGGER "records_person_link_lock" BEFORE INSERT OR UPDATE OF "profile_id" ON "public"."records_person_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_person_link_lock"();



CREATE OR REPLACE TRIGGER "records_person_unlinked_keep_clears" BEFORE DELETE ON "public"."records_person_links" FOR EACH ROW EXECUTE FUNCTION "public"."records_person_unlinked_keep_clears"();



CREATE OR REPLACE TRIGGER "records_profile_member_edit" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."records_profile_member_edit"();



CREATE OR REPLACE TRIGGER "reported_messages_queue_photo_cleanup" BEFORE DELETE ON "public"."reported_messages" FOR EACH ROW EXECUTE FUNCTION "public"."reported_message_queue_photo_cleanup"();



CREATE OR REPLACE TRIGGER "rsvps_settle_counts_on_delete" AFTER DELETE ON "public"."rsvps" FOR EACH ROW WHEN (("old"."status" = 'yes'::"text")) EXECUTE FUNCTION "public"."rsvps_settle_counts"();



CREATE OR REPLACE TRIGGER "rsvps_settle_counts_on_update" AFTER UPDATE ON "public"."rsvps" FOR EACH ROW WHEN ((("old"."status" = 'yes'::"text") AND ("old".* IS DISTINCT FROM "new".*))) EXECUTE FUNCTION "public"."rsvps_settle_counts"();



CREATE OR REPLACE TRIGGER "supper_contributions_touch_updated_at" BEFORE UPDATE ON "public"."supper_contributions" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "supper_drafts_touch_updated_at" BEFORE UPDATE ON "public"."supper_drafts" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "supper_moved_clear_replies" AFTER UPDATE OF "starts_at" ON "public"."suppers" FOR EACH ROW WHEN (("old"."starts_at" IS DISTINCT FROM "new"."starts_at")) EXECUTE FUNCTION "public"."supper_moved_clear_replies"();



CREATE OR REPLACE TRIGGER "supper_parties_guard" BEFORE DELETE OR UPDATE ON "public"."supper_parties" FOR EACH ROW EXECUTE FUNCTION "public"."supper_parties_guard"();



CREATE OR REPLACE TRIGGER "supper_party_addresses_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."supper_party_addresses" FOR EACH ROW EXECUTE FUNCTION "public"."supper_party_detail_guard"();



CREATE OR REPLACE TRIGGER "supper_party_addresses_touch_updated_at" BEFORE UPDATE ON "public"."supper_party_addresses" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "supper_party_drop_if_empty" AFTER DELETE ON "public"."supper_party_members" FOR EACH ROW EXECUTE FUNCTION "public"."supper_party_drop_if_empty"();



CREATE OR REPLACE TRIGGER "supper_party_members_guard" BEFORE INSERT OR DELETE ON "public"."supper_party_members" FOR EACH ROW EXECUTE FUNCTION "public"."supper_party_members_guard"();



CREATE OR REPLACE TRIGGER "supper_party_notes_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."supper_party_notes" FOR EACH ROW EXECUTE FUNCTION "public"."supper_party_detail_guard"();



CREATE OR REPLACE TRIGGER "supper_party_notes_touch_updated_at" BEFORE UPDATE ON "public"."supper_party_notes" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



CREATE OR REPLACE TRIGGER "supper_party_unavailable_dates_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."supper_party_unavailable_dates" FOR EACH ROW EXECUTE FUNCTION "public"."supper_party_detail_guard"();



CREATE OR REPLACE TRIGGER "supper_party_withdrawn" AFTER UPDATE OF "status" ON "public"."supper_parties" FOR EACH ROW WHEN ((("new"."status" = 'withdrawn'::"text") AND ("old"."status" IS DISTINCT FROM 'withdrawn'::"text"))) EXECUTE FUNCTION "public"."supper_party_withdrawn"();



CREATE OR REPLACE TRIGGER "supper_replies_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."supper_replies" FOR EACH ROW EXECUTE FUNCTION "public"."supper_replies_guard"();



CREATE OR REPLACE TRIGGER "supper_rotation_dates_carry" AFTER UPDATE OF "starts_at" ON "public"."supper_rotation_dates" FOR EACH ROW WHEN (("old"."starts_at" IS DISTINCT FROM "new"."starts_at")) EXECUTE FUNCTION "public"."supper_rotation_dates_carry"();



CREATE OR REPLACE TRIGGER "supper_rotation_dates_guard" BEFORE INSERT OR DELETE OR UPDATE ON "public"."supper_rotation_dates" FOR EACH ROW EXECUTE FUNCTION "public"."supper_rotation_dates_guard"();



CREATE OR REPLACE TRIGGER "supper_rotations_guard" BEFORE INSERT OR UPDATE ON "public"."supper_rotations" FOR EACH ROW EXECUTE FUNCTION "public"."supper_rotations_guard"();



CREATE OR REPLACE TRIGGER "suppers_guard" BEFORE UPDATE ON "public"."suppers" FOR EACH ROW EXECUTE FUNCTION "public"."suppers_guard"();



CREATE OR REPLACE TRIGGER "team_members_conversation_change" AFTER INSERT OR DELETE OR UPDATE OF "team_id", "profile_id" ON "public"."team_members" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_membership_changed"();



CREATE OR REPLACE TRIGGER "team_members_require_group_membership" BEFORE INSERT OR UPDATE OF "team_id", "profile_id", "org_id" ON "public"."team_members" FOR EACH ROW EXECUTE FUNCTION "public"."team_member_requires_group_membership"();



CREATE OR REPLACE TRIGGER "team_members_role_change" AFTER INSERT OR DELETE OR UPDATE ON "public"."team_members" FOR EACH ROW EXECUTE FUNCTION "public"."role_change_on_team_member"();



CREATE OR REPLACE TRIGGER "team_permissions_hold_team" BEFORE INSERT ON "public"."team_permissions" FOR EACH ROW EXECUTE FUNCTION "public"."team_permissions_hold_team"();



CREATE OR REPLACE TRIGGER "team_permissions_role_change_delete" AFTER DELETE ON "public"."team_permissions" REFERENCING OLD TABLE AS "changed_old" FOR EACH STATEMENT EXECUTE FUNCTION "public"."role_change_on_team_permission"();



CREATE OR REPLACE TRIGGER "team_permissions_role_change_insert" AFTER INSERT ON "public"."team_permissions" REFERENCING NEW TABLE AS "changed_new" FOR EACH STATEMENT EXECUTE FUNCTION "public"."role_change_on_team_permission"();



CREATE OR REPLACE TRIGGER "team_permissions_role_change_update" AFTER UPDATE ON "public"."team_permissions" REFERENCING OLD TABLE AS "changed_old" NEW TABLE AS "changed_new" FOR EACH STATEMENT EXECUTE FUNCTION "public"."role_change_on_team_permission"();



CREATE OR REPLACE TRIGGER "teams_conversation" AFTER INSERT ON "public"."teams" FOR EACH ROW EXECUTE FUNCTION "public"."conversation_for_group_or_team"();



CREATE OR REPLACE TRIGGER "teams_permission_team_guard" BEFORE DELETE ON "public"."teams" FOR EACH ROW EXECUTE FUNCTION "public"."teams_permission_team_guard"();



CREATE OR REPLACE TRIGGER "teams_prune_members_on_move" AFTER UPDATE OF "group_id" ON "public"."teams" FOR EACH ROW WHEN (("old"."group_id" IS DISTINCT FROM "new"."group_id")) EXECUTE FUNCTION "public"."team_moved_prunes_members"();



CREATE OR REPLACE TRIGGER "teams_role_change" BEFORE DELETE ON "public"."teams" FOR EACH ROW EXECUTE FUNCTION "public"."role_change_on_team_delete"();



CREATE OR REPLACE TRIGGER "teams_touch_updated_at" BEFORE UPDATE ON "public"."teams" FOR EACH ROW EXECUTE FUNCTION "public"."touch_updated_at"();



ALTER TABLE ONLY "public"."about_page"
    ADD CONSTRAINT "about_page_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."about_page"
    ADD CONSTRAINT "about_page_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."about_page"
    ADD CONSTRAINT "about_page_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_group_approved_by_fkey" FOREIGN KEY ("group_approved_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE SET NULL ("group_id");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_group_invite_id_fkey" FOREIGN KEY ("group_invite_id", "org_id") REFERENCES "public"."group_invites"("id", "org_id") ON DELETE SET NULL ("group_invite_id");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_invite_token_fkey" FOREIGN KEY ("invite_token", "org_id") REFERENCES "public"."family_invites"("token", "org_id") ON DELETE SET NULL ("invite_token");



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."access_requests"
    ADD CONSTRAINT "access_requests_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."announcement_comment_push_sends"
    ADD CONSTRAINT "announcement_comment_push_sends_comment_fkey" FOREIGN KEY ("comment_id", "org_id") REFERENCES "public"."announcement_comments"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_comment_push_sends"
    ADD CONSTRAINT "announcement_comment_push_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_comments"
    ADD CONSTRAINT "announcement_comments_announcement_fkey" FOREIGN KEY ("announcement_id", "org_id") REFERENCES "public"."announcements"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_comments"
    ADD CONSTRAINT "announcement_comments_author_fkey" FOREIGN KEY ("author_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_comments"
    ADD CONSTRAINT "announcement_comments_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_push_sends"
    ADD CONSTRAINT "announcement_push_sends_announcement_fkey" FOREIGN KEY ("announcement_id", "org_id") REFERENCES "public"."announcements"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_push_sends"
    ADD CONSTRAINT "announcement_push_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_reactions"
    ADD CONSTRAINT "announcement_reactions_announcement_fkey" FOREIGN KEY ("announcement_id", "org_id") REFERENCES "public"."announcements"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_reactions"
    ADD CONSTRAINT "announcement_reactions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcement_reactions"
    ADD CONSTRAINT "announcement_reactions_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_author_id_fkey" FOREIGN KEY ("author_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("author_id");



ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."announcements"
    ADD CONSTRAINT "announcements_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blocked_people"
    ADD CONSTRAINT "blocked_people_blocked_fkey" FOREIGN KEY ("blocked_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blocked_people"
    ADD CONSTRAINT "blocked_people_blocker_fkey" FOREIGN KEY ("blocker_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blocked_people"
    ADD CONSTRAINT "blocked_people_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."calendar_subscription_tokens"
    ADD CONSTRAINT "calendar_subscription_tokens_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."calendar_subscription_tokens"
    ADD CONSTRAINT "calendar_subscription_tokens_user_id_fkey" FOREIGN KEY ("user_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."class_teachers"
    ADD CONSTRAINT "class_teachers_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."class_teachers"
    ADD CONSTRAINT "class_teachers_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."class_teachers"
    ADD CONSTRAINT "class_teachers_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_announcement_comment_fkey" FOREIGN KEY ("announcement_comment_id", "org_id") REFERENCES "public"."announcement_comments"("id", "org_id") ON DELETE SET NULL ("announcement_comment_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_author_fkey" FOREIGN KEY ("author_profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("author_profile_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_group_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE SET NULL ("group_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_prayer_comment_fkey" FOREIGN KEY ("prayer_comment_id", "org_id") REFERENCES "public"."prayer_comments"("id", "org_id") ON DELETE SET NULL ("prayer_comment_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_prayer_request_fkey" FOREIGN KEY ("prayer_request_id", "org_id") REFERENCES "public"."prayer_requests"("id", "org_id") ON DELETE SET NULL ("prayer_request_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_reported_profile_fkey" FOREIGN KEY ("reported_profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("reported_profile_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_reporter_fkey" FOREIGN KEY ("reporter_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("reporter_id");



ALTER TABLE ONLY "public"."content_reports"
    ADD CONSTRAINT "content_reports_resolved_by_fkey" FOREIGN KEY ("resolved_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("resolved_by");



ALTER TABLE ONLY "public"."conversation_members"
    ADD CONSTRAINT "conversation_members_added_by_fkey" FOREIGN KEY ("added_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("added_by");



ALTER TABLE ONLY "public"."conversation_members"
    ADD CONSTRAINT "conversation_members_conversation_fkey" FOREIGN KEY ("conversation_id", "org_id") REFERENCES "public"."conversations"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversation_members"
    ADD CONSTRAINT "conversation_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversation_members"
    ADD CONSTRAINT "conversation_members_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversation_pending_changes"
    ADD CONSTRAINT "conversation_pending_changes_conversation_fkey" FOREIGN KEY ("conversation_id", "org_id") REFERENCES "public"."conversations"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversation_pending_changes"
    ADD CONSTRAINT "conversation_pending_changes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_group_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."conversations"
    ADD CONSTRAINT "conversations_team_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_event_fkey" FOREIGN KEY ("event_id", "org_id") REFERENCES "public"."events"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_family_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_answer_counts"
    ADD CONSTRAINT "event_answer_counts_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_calendars"
    ADD CONSTRAINT "event_calendars_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_hosts"
    ADD CONSTRAINT "event_hosts_event_fkey" FOREIGN KEY ("event_id", "org_id", "group_id") REFERENCES "public"."events"("id", "org_id", "group_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_hosts"
    ADD CONSTRAINT "event_hosts_member_fkey" FOREIGN KEY ("group_id", "profile_id", "org_id") REFERENCES "public"."group_members"("group_id", "profile_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_hosts"
    ADD CONSTRAINT "event_hosts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_hosts"
    ADD CONSTRAINT "event_hosts_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_passes"
    ADD CONSTRAINT "event_reminder_passes_event_id_fkey" FOREIGN KEY ("event_id", "org_id") REFERENCES "public"."events"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_passes"
    ADD CONSTRAINT "event_reminder_passes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_sends"
    ADD CONSTRAINT "event_reminder_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_sends"
    ADD CONSTRAINT "event_reminder_sends_pass_fkey" FOREIGN KEY ("event_id", "occurrence_date", "org_id") REFERENCES "public"."event_reminder_passes"("event_id", "occurrence_date", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_sends"
    ADD CONSTRAINT "event_reminder_sends_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_calendar_id_fkey" FOREIGN KEY ("calendar_id", "org_id", "group_id") REFERENCES "public"."event_calendars"("id", "org_id", "group_id") ON DELETE SET NULL ("calendar_id");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_series_id_fkey" FOREIGN KEY ("series_id", "org_id", "group_id") REFERENCES "public"."events"("id", "org_id", "group_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_family_id_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_family_member_id_fkey" FOREIGN KEY ("family_member_id", "org_id") REFERENCES "public"."family_members"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_invites"
    ADD CONSTRAINT "family_invites_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_members"
    ADD CONSTRAINT "family_members_claimed_profile_id_fkey" FOREIGN KEY ("claimed_profile_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."family_members"
    ADD CONSTRAINT "family_members_family_id_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_members"
    ADD CONSTRAINT "family_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_units"
    ADD CONSTRAINT "family_units_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."family_units"
    ADD CONSTRAINT "family_units_phone_profile_id_fkey" FOREIGN KEY ("phone_profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("phone_profile_id");



ALTER TABLE ONLY "public"."feedback"
    ADD CONSTRAINT "feedback_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."feedback"
    ADD CONSTRAINT "feedback_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("profile_id");



ALTER TABLE ONLY "public"."giving_fund_methods"
    ADD CONSTRAINT "giving_fund_methods_fund_id_fkey" FOREIGN KEY ("fund_id", "org_id", "group_id") REFERENCES "public"."giving_funds"("id", "org_id", "group_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."giving_fund_methods"
    ADD CONSTRAINT "giving_fund_methods_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."giving_fund_methods"
    ADD CONSTRAINT "giving_fund_methods_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_co_steward_id_fkey" FOREIGN KEY ("co_steward_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("co_steward_id");



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."giving_funds"
    ADD CONSTRAINT "giving_funds_steward_id_fkey" FOREIGN KEY ("steward_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("steward_id");



ALTER TABLE ONLY "public"."group_invite_uses"
    ADD CONSTRAINT "group_invite_uses_access_request_id_fkey" FOREIGN KEY ("access_request_id", "org_id") REFERENCES "public"."access_requests"("id", "org_id") ON DELETE SET NULL ("access_request_id");



ALTER TABLE ONLY "public"."group_invite_uses"
    ADD CONSTRAINT "group_invite_uses_invite_id_fkey" FOREIGN KEY ("invite_id", "group_id", "org_id") REFERENCES "public"."group_invites"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_invite_uses"
    ADD CONSTRAINT "group_invite_uses_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_invite_uses"
    ADD CONSTRAINT "group_invite_uses_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("profile_id");



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_invites"
    ADD CONSTRAINT "group_invites_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_group_invite_id_fkey" FOREIGN KEY ("group_invite_id", "group_id", "org_id") REFERENCES "public"."group_invites"("id", "group_id", "org_id") ON DELETE SET NULL ("group_invite_id");



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_join_requests"
    ADD CONSTRAINT "group_join_requests_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_labels"
    ADD CONSTRAINT "group_labels_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_labels"
    ADD CONSTRAINT "group_labels_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_member_labels"
    ADD CONSTRAINT "group_member_labels_applied_by_fkey" FOREIGN KEY ("applied_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_member_labels"
    ADD CONSTRAINT "group_member_labels_label_fkey" FOREIGN KEY ("label_id", "group_id", "org_id") REFERENCES "public"."group_labels"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_member_labels"
    ADD CONSTRAINT "group_member_labels_member_fkey" FOREIGN KEY ("group_member_id", "group_id", "org_id") REFERENCES "public"."group_members"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_member_labels"
    ADD CONSTRAINT "group_member_labels_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_member_permissions"
    ADD CONSTRAINT "group_member_permissions_granted_by_fkey" FOREIGN KEY ("granted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_member_permissions"
    ADD CONSTRAINT "group_member_permissions_member_fkey" FOREIGN KEY ("group_id", "profile_id", "org_id") REFERENCES "public"."group_members"("group_id", "profile_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_member_permissions"
    ADD CONSTRAINT "group_member_permissions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_added_by_fkey" FOREIGN KEY ("added_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_requests"
    ADD CONSTRAINT "group_requests_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE SET NULL ("group_id");



ALTER TABLE ONLY "public"."group_requests"
    ADD CONSTRAINT "group_requests_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_requests"
    ADD CONSTRAINT "group_requests_requested_by_fkey" FOREIGN KEY ("requested_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_requests"
    ADD CONSTRAINT "group_requests_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."group_settings"
    ADD CONSTRAINT "group_settings_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_settings"
    ADD CONSTRAINT "group_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."group_settings"
    ADD CONSTRAINT "group_settings_prayer_team_fkey" FOREIGN KEY ("prayer_team_id", "group_id", "org_id") REFERENCES "public"."teams"("id", "group_id", "org_id") ON DELETE SET NULL ("prayer_team_id");



ALTER TABLE ONLY "public"."group_settings"
    ADD CONSTRAINT "group_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."key_packages"
    ADD CONSTRAINT "key_packages_claimed_by_fkey" FOREIGN KEY ("claimed_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("claimed_by");



ALTER TABLE ONLY "public"."key_packages"
    ADD CONSTRAINT "key_packages_device_fkey" FOREIGN KEY ("device_id", "org_id") REFERENCES "public"."devices"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."key_packages"
    ADD CONSTRAINT "key_packages_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lecture_series"
    ADD CONSTRAINT "lecture_series_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lecture_series"
    ADD CONSTRAINT "lecture_series_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lectures"
    ADD CONSTRAINT "lectures_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."lectures"
    ADD CONSTRAINT "lectures_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lectures"
    ADD CONSTRAINT "lectures_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lectures"
    ADD CONSTRAINT "lectures_series_id_fkey" FOREIGN KEY ("series_id", "org_id", "group_id") REFERENCES "public"."lecture_series"("id", "org_id", "group_id") ON DELETE SET NULL ("series_id");



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_account_id_fkey" FOREIGN KEY ("account_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_member_id_fkey" FOREIGN KEY ("member_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_account_requests"
    ADD CONSTRAINT "member_account_requests_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_without_account_adds"
    ADD CONSTRAINT "member_without_account_adds_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_without_account_adds"
    ADD CONSTRAINT "member_without_account_adds_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."member_without_account_adds"
    ADD CONSTRAINT "member_without_account_adds_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."message_removals"
    ADD CONSTRAINT "message_removals_message_fkey" FOREIGN KEY ("message_id", "conversation_id", "org_id") REFERENCES "public"."mls_messages"("id", "conversation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."message_removals"
    ADD CONSTRAINT "message_removals_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."message_removals"
    ADD CONSTRAINT "message_removals_removed_by_fkey" FOREIGN KEY ("removed_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("removed_by");



ALTER TABLE ONLY "public"."messages_backup_tries"
    ADD CONSTRAINT "messages_backup_tries_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."messages_backup_tries"
    ADD CONSTRAINT "messages_backup_tries_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."messages_backups"
    ADD CONSTRAINT "messages_backups_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."messages_backups"
    ADD CONSTRAINT "messages_backups_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_message_senders"
    ADD CONSTRAINT "mls_message_senders_message_fkey" FOREIGN KEY ("message_id", "conversation_id", "org_id") REFERENCES "public"."mls_messages"("id", "conversation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_message_senders"
    ADD CONSTRAINT "mls_message_senders_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_message_senders"
    ADD CONSTRAINT "mls_message_senders_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_conversation_fkey" FOREIGN KEY ("conversation_id", "org_id") REFERENCES "public"."conversations"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_recipient_device_fkey" FOREIGN KEY ("recipient_device_id", "org_id") REFERENCES "public"."devices"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."mls_messages"
    ADD CONSTRAINT "mls_messages_sender_device_fkey" FOREIGN KEY ("sender_device_id", "org_id") REFERENCES "public"."devices"("id", "org_id") ON DELETE SET NULL ("sender_device_id");



ALTER TABLE ONLY "public"."org_domain_worker_events"
    ADD CONSTRAINT "org_domain_worker_events_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."org_domains"
    ADD CONSTRAINT "org_domains_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."org_email_domains"
    ADD CONSTRAINT "org_email_domains_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."org_email_limits"
    ADD CONSTRAINT "org_email_limits_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."org_email_usage"
    ADD CONSTRAINT "org_email_usage_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_comments"
    ADD CONSTRAINT "prayer_comments_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_comments"
    ADD CONSTRAINT "prayer_comments_request_id_fkey" FOREIGN KEY ("request_id", "org_id") REFERENCES "public"."prayer_requests"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_comments"
    ADD CONSTRAINT "prayer_comments_writer_id_fkey" FOREIGN KEY ("writer_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_author_id_fkey" FOREIGN KEY ("author_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_requests"
    ADD CONSTRAINT "prayer_requests_prayer_team_fkey" FOREIGN KEY ("prayer_team_id", "group_id", "org_id") REFERENCES "public"."teams"("id", "group_id", "org_id") ON DELETE SET NULL ("prayer_team_id");



ALTER TABLE ONLY "public"."prayer_responses"
    ADD CONSTRAINT "prayer_responses_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_responses"
    ADD CONSTRAINT "prayer_responses_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_responses"
    ADD CONSTRAINT "prayer_responses_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."prayer_responses"
    ADD CONSTRAINT "prayer_responses_request_id_fkey" FOREIGN KEY ("request_id", "org_id", "group_id") REFERENCES "public"."prayer_requests"("id", "org_id", "group_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_family_id_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE SET NULL ("family_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_devices"
    ADD CONSTRAINT "push_devices_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_devices"
    ADD CONSTRAINT "push_devices_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."queued_emails"
    ADD CONSTRAINT "queued_emails_announcement_fkey" FOREIGN KEY ("announcement_id", "org_id") REFERENCES "public"."announcements"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."queued_emails"
    ADD CONSTRAINT "queued_emails_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."queued_emails"
    ADD CONSTRAINT "queued_emails_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_decided_by_fkey" FOREIGN KEY ("decided_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("decided_by");



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_link_fkey" FOREIGN KEY ("org_id", "family_id") REFERENCES "public"."records_household_links"("org_id", "family_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_child_suggestions"
    ADD CONSTRAINT "records_child_suggestions_member_fkey" FOREIGN KEY ("family_member_id", "org_id") REFERENCES "public"."family_members"("id", "org_id") ON DELETE SET NULL ("family_member_id");



ALTER TABLE ONLY "public"."records_connections"
    ADD CONSTRAINT "records_connections_connected_by_fkey" FOREIGN KEY ("connected_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("connected_by");



ALTER TABLE ONLY "public"."records_connections"
    ADD CONSTRAINT "records_connections_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_field_settings"
    ADD CONSTRAINT "records_field_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_field_settings"
    ADD CONSTRAINT "records_field_settings_updated_by_fkey" FOREIGN KEY ("updated_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("updated_by");



ALTER TABLE ONLY "public"."records_field_values"
    ADD CONSTRAINT "records_field_values_link_fkey" FOREIGN KEY ("org_id", "profile_id") REFERENCES "public"."records_person_links"("org_id", "profile_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_anniversary"
    ADD CONSTRAINT "records_household_anniversary_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_anniversary"
    ADD CONSTRAINT "records_household_anniversary_family_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_links"
    ADD CONSTRAINT "records_household_links_confirmed_by_fkey" FOREIGN KEY ("confirmed_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("confirmed_by");



ALTER TABLE ONLY "public"."records_household_links"
    ADD CONSTRAINT "records_household_links_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_links"
    ADD CONSTRAINT "records_household_links_family_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_suggestions"
    ADD CONSTRAINT "records_household_suggestions_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_suggestions"
    ADD CONSTRAINT "records_household_suggestions_target_fkey" FOREIGN KEY ("target_family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_household_values"
    ADD CONSTRAINT "records_household_values_link_fkey" FOREIGN KEY ("org_id", "family_id") REFERENCES "public"."records_household_links"("org_id", "family_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_intake_requests"
    ADD CONSTRAINT "records_intake_requests_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_intake_settings"
    ADD CONSTRAINT "records_intake_settings_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_intake_settings"
    ADD CONSTRAINT "records_intake_settings_enabled_by_fkey" FOREIGN KEY ("enabled_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("enabled_by");



ALTER TABLE ONLY "public"."records_org_settings"
    ADD CONSTRAINT "records_org_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_org_settings"
    ADD CONSTRAINT "records_org_settings_updated_by_fkey" FOREIGN KEY ("updated_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("updated_by");



ALTER TABLE ONLY "public"."records_pending_household_clears"
    ADD CONSTRAINT "records_pending_household_clears_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_pending_household_clears"
    ADD CONSTRAINT "records_pending_household_clears_family_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_pending_person_clears"
    ADD CONSTRAINT "records_pending_person_clears_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_pending_person_clears"
    ADD CONSTRAINT "records_pending_person_clears_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_person_links"
    ADD CONSTRAINT "records_person_links_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_person_links"
    ADD CONSTRAINT "records_person_links_linked_by_fkey" FOREIGN KEY ("linked_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("linked_by");



ALTER TABLE ONLY "public"."records_person_links"
    ADD CONSTRAINT "records_person_links_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_person_state"
    ADD CONSTRAINT "records_person_state_link_fkey" FOREIGN KEY ("org_id", "profile_id") REFERENCES "public"."records_person_links"("org_id", "profile_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_refresh_state"
    ADD CONSTRAINT "records_refresh_state_connection_fkey" FOREIGN KEY ("org_id", "connection_id") REFERENCES "public"."records_connections"("org_id", "connection_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."records_refresh_state"
    ADD CONSTRAINT "records_refresh_state_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."removed_device_sends"
    ADD CONSTRAINT "removed_device_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."removed_device_sends"
    ADD CONSTRAINT "removed_device_sends_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_message_fkey" FOREIGN KEY ("message_id", "conversation_id", "org_id") REFERENCES "public"."mls_messages"("id", "conversation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_report_fkey" FOREIGN KEY ("report_id", "org_id") REFERENCES "public"."reported_messages"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_message_context"
    ADD CONSTRAINT "reported_message_context_sender_fkey" FOREIGN KEY ("sender_profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("sender_profile_id");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_message_fkey" FOREIGN KEY ("message_id", "conversation_id", "org_id") REFERENCES "public"."mls_messages"("id", "conversation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_reporter_fkey" FOREIGN KEY ("reporter_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("reporter_id");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_resolved_by_fkey" FOREIGN KEY ("resolved_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("resolved_by");



ALTER TABLE ONLY "public"."reported_messages"
    ADD CONSTRAINT "reported_messages_sender_fkey" FOREIGN KEY ("sender_profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("sender_profile_id");



ALTER TABLE ONLY "public"."role_changes"
    ADD CONSTRAINT "role_changes_actor_id_fkey" FOREIGN KEY ("actor_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("actor_id");



ALTER TABLE ONLY "public"."role_changes"
    ADD CONSTRAINT "role_changes_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."role_changes"
    ADD CONSTRAINT "role_changes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."role_changes"
    ADD CONSTRAINT "role_changes_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rsvps"
    ADD CONSTRAINT "rsvps_event_id_fkey" FOREIGN KEY ("event_id", "org_id") REFERENCES "public"."events"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rsvps"
    ADD CONSTRAINT "rsvps_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rsvps"
    ADD CONSTRAINT "rsvps_user_id_fkey" FOREIGN KEY ("user_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_broadcasts"
    ADD CONSTRAINT "serving_broadcasts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_broadcasts"
    ADD CONSTRAINT "serving_broadcasts_sent_by_fkey" FOREIGN KEY ("sent_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("sent_by");



ALTER TABLE ONLY "public"."serving_broadcasts"
    ADD CONSTRAINT "serving_broadcasts_team_id_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_reminder_passes"
    ADD CONSTRAINT "serving_reminder_passes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_reminder_passes"
    ADD CONSTRAINT "serving_reminder_passes_team_id_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_reminder_sends"
    ADD CONSTRAINT "serving_reminder_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_reminder_sends"
    ADD CONSTRAINT "serving_reminder_sends_pass_fkey" FOREIGN KEY ("team_id", "send_date", "org_id") REFERENCES "public"."serving_reminder_passes"("team_id", "send_date", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_reminder_sends"
    ADD CONSTRAINT "serving_reminder_sends_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signup_attendees"
    ADD CONSTRAINT "serving_signup_attendees_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signup_attendees"
    ADD CONSTRAINT "serving_signup_attendees_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signup_attendees"
    ADD CONSTRAINT "serving_signup_attendees_signup_id_fkey" FOREIGN KEY ("signup_id", "org_id") REFERENCES "public"."serving_signups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_assigned_by_fkey" FOREIGN KEY ("assigned_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("assigned_by");



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_family_id_fkey" FOREIGN KEY ("family_id", "org_id") REFERENCES "public"."family_units"("id", "org_id") ON DELETE SET NULL ("family_id");



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_signups"
    ADD CONSTRAINT "serving_signups_team_id_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_team_settings"
    ADD CONSTRAINT "serving_team_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_team_settings"
    ADD CONSTRAINT "serving_team_settings_team_id_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."serving_team_settings"
    ADD CONSTRAINT "serving_team_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."site_settings"
    ADD CONSTRAINT "site_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."site_settings"
    ADD CONSTRAINT "site_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."storage_cleanup_pending"
    ADD CONSTRAINT "storage_cleanup_pending_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_contributions"
    ADD CONSTRAINT "supper_contributions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_contributions"
    ADD CONSTRAINT "supper_contributions_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_contributions"
    ADD CONSTRAINT "supper_contributions_seat_fkey" FOREIGN KEY ("table_id", "party_id", "org_id") REFERENCES "public"."supper_seats"("table_id", "party_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_contributions"
    ADD CONSTRAINT "supper_contributions_supper_fkey" FOREIGN KEY ("supper_id", "table_id", "rotation_id", "group_id", "org_id") REFERENCES "public"."suppers"("id", "table_id", "rotation_id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_drafts"
    ADD CONSTRAINT "supper_drafts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_drafts"
    ADD CONSTRAINT "supper_drafts_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_feed_tokens"
    ADD CONSTRAINT "supper_feed_tokens_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_feed_tokens"
    ADD CONSTRAINT "supper_feed_tokens_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_preferred_date_fkey" FOREIGN KEY ("preferred_rotation_date_id", "rotation_id", "org_id") REFERENCES "public"."supper_rotation_dates"("id", "rotation_id", "org_id") ON DELETE SET NULL ("preferred_rotation_date_id");



ALTER TABLE ONLY "public"."supper_parties"
    ADD CONSTRAINT "supper_parties_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_addresses"
    ADD CONSTRAINT "supper_party_addresses_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_addresses"
    ADD CONSTRAINT "supper_party_addresses_party_fkey" FOREIGN KEY ("party_id", "rotation_id", "org_id") REFERENCES "public"."supper_parties"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_addresses"
    ADD CONSTRAINT "supper_party_addresses_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_group_member_fkey" FOREIGN KEY ("group_id", "profile_id", "org_id") REFERENCES "public"."group_members"("group_id", "profile_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_party_fkey" FOREIGN KEY ("party_id", "rotation_id", "org_id") REFERENCES "public"."supper_parties"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_members"
    ADD CONSTRAINT "supper_party_members_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_notes"
    ADD CONSTRAINT "supper_party_notes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_notes"
    ADD CONSTRAINT "supper_party_notes_party_fkey" FOREIGN KEY ("party_id", "rotation_id", "org_id") REFERENCES "public"."supper_parties"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_notes"
    ADD CONSTRAINT "supper_party_notes_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_unavailable_dates"
    ADD CONSTRAINT "supper_party_unavailable_dates_date_fkey" FOREIGN KEY ("rotation_date_id", "rotation_id", "org_id") REFERENCES "public"."supper_rotation_dates"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_unavailable_dates"
    ADD CONSTRAINT "supper_party_unavailable_dates_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_unavailable_dates"
    ADD CONSTRAINT "supper_party_unavailable_dates_party_fkey" FOREIGN KEY ("party_id", "rotation_id", "org_id") REFERENCES "public"."supper_parties"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_party_unavailable_dates"
    ADD CONSTRAINT "supper_party_unavailable_dates_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_reminder_passes"
    ADD CONSTRAINT "supper_reminder_passes_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_reminder_passes"
    ADD CONSTRAINT "supper_reminder_passes_supper_fkey" FOREIGN KEY ("supper_id", "org_id") REFERENCES "public"."suppers"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_reminder_sends"
    ADD CONSTRAINT "supper_reminder_sends_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_reminder_sends"
    ADD CONSTRAINT "supper_reminder_sends_pass_fkey" FOREIGN KEY ("supper_id", "supper_date", "org_id") REFERENCES "public"."supper_reminder_passes"("supper_id", "supper_date", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_reminder_sends"
    ADD CONSTRAINT "supper_reminder_sends_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_replies"
    ADD CONSTRAINT "supper_replies_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_replies"
    ADD CONSTRAINT "supper_replies_profile_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_replies"
    ADD CONSTRAINT "supper_replies_replied_by_fkey" FOREIGN KEY ("replied_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("replied_by");



ALTER TABLE ONLY "public"."supper_replies"
    ADD CONSTRAINT "supper_replies_supper_fkey" FOREIGN KEY ("supper_id", "org_id") REFERENCES "public"."suppers"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_rotation_dates"
    ADD CONSTRAINT "supper_rotation_dates_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_rotation_dates"
    ADD CONSTRAINT "supper_rotation_dates_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_created_by_fkey" FOREIGN KEY ("created_by", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE SET NULL ("created_by");



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_rotations"
    ADD CONSTRAINT "supper_rotations_previous_rotation_id_fkey" FOREIGN KEY ("previous_rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE SET NULL ("previous_rotation_id");



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_party_fkey" FOREIGN KEY ("party_id", "rotation_id", "org_id") REFERENCES "public"."supper_parties"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_seats"
    ADD CONSTRAINT "supper_seats_table_fkey" FOREIGN KEY ("table_id", "rotation_id", "org_id") REFERENCES "public"."supper_tables"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_tables"
    ADD CONSTRAINT "supper_tables_date_fkey" FOREIGN KEY ("rotation_date_id", "rotation_id", "org_id") REFERENCES "public"."supper_rotation_dates"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_tables"
    ADD CONSTRAINT "supper_tables_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."supper_tables"
    ADD CONSTRAINT "supper_tables_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_date_fkey" FOREIGN KEY ("rotation_date_id", "rotation_id", "org_id") REFERENCES "public"."supper_rotation_dates"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_host_seat_fkey" FOREIGN KEY ("table_id", "host_party_id", "org_id") REFERENCES "public"."supper_seats"("table_id", "party_id", "org_id") ON DELETE SET NULL ("host_party_id");



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_rotation_fkey" FOREIGN KEY ("rotation_id", "group_id", "org_id") REFERENCES "public"."supper_rotations"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."suppers"
    ADD CONSTRAINT "suppers_table_fkey" FOREIGN KEY ("table_id", "rotation_id", "org_id") REFERENCES "public"."supper_tables"("id", "rotation_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_members"
    ADD CONSTRAINT "team_members_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."team_members"
    ADD CONSTRAINT "team_members_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_members"
    ADD CONSTRAINT "team_members_profile_id_fkey" FOREIGN KEY ("profile_id", "org_id") REFERENCES "public"."profiles"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_members"
    ADD CONSTRAINT "team_members_team_id_fkey" FOREIGN KEY ("team_id", "org_id") REFERENCES "public"."teams"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_permissions"
    ADD CONSTRAINT "team_permissions_granted_by_fkey" FOREIGN KEY ("granted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."team_permissions"
    ADD CONSTRAINT "team_permissions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."team_permissions"
    ADD CONSTRAINT "team_permissions_team_fkey" FOREIGN KEY ("team_id", "group_id", "org_id") REFERENCES "public"."teams"("id", "group_id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_group_id_fkey" FOREIGN KEY ("group_id", "org_id") REFERENCES "public"."groups"("id", "org_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."usage_counts"
    ADD CONSTRAINT "usage_counts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE CASCADE;



CREATE POLICY "A household's adults read its suggested children" ON "public"."records_child_suggestions" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("state" = 'open'::"text") AND ("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_household_manager"() AS "is_household_manager") AND (EXISTS ( SELECT 1
   FROM "public"."records_org_settings" "s"
  WHERE (("s"."org_id" = "records_child_suggestions"."org_id") AND "s"."suggest_children")))));



CREATE POLICY "A person keeps their own feed link" ON "public"."supper_feed_tokens" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "A person or their partner replies" ON "public"."supper_replies" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ANY (( SELECT "public"."supper_my_party_profile_ids"() AS "supper_my_party_profile_ids")::"uuid"[])))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ANY (( SELECT "public"."supper_my_party_profile_ids"() AS "supper_my_party_profile_ids")::"uuid"[]))));



CREATE POLICY "Addresses read by party, its guests and managers" ON "public"."supper_party_addresses" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("party_id" = ANY (( SELECT "public"."supper_address_party_ids"() AS "supper_address_party_ids")::"uuid"[])))));



CREATE POLICY "Admins and household leaders can delete family members" ON "public"."family_members" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member") AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text"])))))))));



CREATE POLICY "Admins and household leaders can insert family members" ON "public"."family_members" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member") AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text"])))))))));



CREATE POLICY "Admins and household leaders can update family members" ON "public"."family_members" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member") AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text"]))))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member") AND (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."relationship" = ANY (ARRAY['primary'::"text", 'spouse'::"text"])))))))));



CREATE POLICY "Admins and household primary can insert family invites" ON "public"."family_invites" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."family_id" = "family_invites"."family_id") AND ("self"."family_id" IS NOT NULL) AND ("self"."relationship" = 'primary'::"text")))))));



CREATE POLICY "Admins and household primary can update family invites" ON "public"."family_invites" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."family_id" = "family_invites"."family_id") AND ("self"."family_id" IS NOT NULL) AND ("self"."relationship" = 'primary'::"text"))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "self"
  WHERE (("self"."id" = ( SELECT "auth"."uid"() AS "uid")) AND ("self"."family_id" = "family_invites"."family_id") AND ("self"."family_id" IS NOT NULL) AND ("self"."relationship" = 'primary'::"text")))))));



CREATE POLICY "Admins and members can update family units" ON "public"."family_units" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member")))));



CREATE POLICY "Admins can delete family units" ON "public"."family_units" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can delete groups" ON "public"."groups" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can insert family units" ON "public"."family_units" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can insert groups" ON "public"."groups" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can read feedback" ON "public"."feedback" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can review group requests" ON "public"."group_requests" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin") AND ("status" = 'pending'::"text"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin") AND ("group_id" IS NULL) AND ((("status" = 'pending'::"text") AND ("reviewed_by" IS NULL) AND ("reviewed_at" IS NULL)) OR (("status" = 'declined'::"text") AND ("reviewed_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("reviewed_at" IS NOT NULL)))));



CREATE POLICY "Admins can set org settings" ON "public"."organizations" FOR UPDATE TO "authenticated" USING ((("id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin"))) WITH CHECK ((("id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can update access requests" ON "public"."access_requests" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can update settings" ON "public"."site_settings" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins can view access requests" ON "public"."access_requests" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins delete unattached org domains" ON "public"."org_domains" AS RESTRICTIVE FOR DELETE TO "authenticated" USING ((("attached_at" IS NULL) AND ("status" <> 'removing'::"public"."org_domain_status")));



CREATE POLICY "Admins manage org domains" ON "public"."org_domains" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Admins manage org email domains" ON "public"."org_email_domains" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Announcement managers can delete announcements" ON "public"."announcements" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'announcements'::"public"."group_permission")));



CREATE POLICY "Announcement managers can insert announcements" ON "public"."announcements" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'announcements'::"public"."group_permission")));



CREATE POLICY "Announcement managers can update announcements" ON "public"."announcements" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'announcements'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'announcements'::"public"."group_permission")));



CREATE POLICY "Anon can read public settings" ON "public"."site_settings" FOR SELECT TO "authenticated", "anon" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "is_public"));



CREATE POLICY "Calendar managers and hosts can insert events" ON "public"."events" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission") OR (("series_id" IS NOT NULL) AND ("series_occurrence_date" IS NOT NULL) AND ("recurrence_frequency" IS NULL) AND "public"."event_is_root"("series_id") AND "public"."can_manage_event"("series_id") AND ((NOT "is_cancelled") OR "public"."can_delete_event"("series_id"))))));



CREATE POLICY "Calendar managers and hosts can update events" ON "public"."events" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission") OR ("public"."can_manage_event"("id") AND ((NOT "is_cancelled") OR "public"."can_delete_event"("id")))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission") OR ("public"."can_manage_event"("id") AND ((NOT "is_cancelled") OR "public"."can_delete_event"("id"))))));



CREATE POLICY "Calendar managers and makers can delete events" ON "public"."events" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_delete_event"("id")));



CREATE POLICY "Calendar managers can insert event calendars" ON "public"."event_calendars" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission")));



CREATE POLICY "Calendar managers can update event calendars" ON "public"."event_calendars" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'calendar'::"public"."group_permission")));



CREATE POLICY "Church admins can read usage counts" ON "public"."usage_counts" FOR SELECT TO "authenticated" USING (( SELECT "public"."is_admin"() AS "is_admin"));



CREATE POLICY "Church admins can view role changes" ON "public"."role_changes" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Contributions read with their supper" ON "public"."supper_contributions" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE ("d"."id" = "supper_contributions"."supper_id")))));



CREATE POLICY "Event owners can add co-hosts" ON "public"."event_hosts" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_delete_event"("event_id") AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "event_hosts"."event_id") AND ("e"."org_id" = "event_hosts"."org_id") AND ("e"."series_id" IS NULL) AND ("e"."created_by" IS DISTINCT FROM "event_hosts"."profile_id"))))));



CREATE POLICY "Event owners can remove co-hosts" ON "public"."event_hosts" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_delete_event"("event_id")));



CREATE POLICY "Food notes read by party, its hosts and managers" ON "public"."supper_party_notes" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("party_id" = ANY (( SELECT "public"."supper_food_note_party_ids"() AS "supper_food_note_party_ids")::"uuid"[])))));



CREATE POLICY "Fund managers can add methods" ON "public"."giving_fund_methods" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."giving_can_manage_fund"("fund_id")));



CREATE POLICY "Fund managers can remove methods" ON "public"."giving_fund_methods" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."giving_can_manage_fund"("fund_id")));



CREATE POLICY "Fund managers can update methods" ON "public"."giving_fund_methods" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."giving_can_manage_fund"("fund_id"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."giving_can_manage_fund"("fund_id")));



CREATE POLICY "Giving managers and self-stewards can create funds" ON "public"."giving_funds" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("public"."has_group_permission"("group_id", 'giving'::"public"."group_permission") OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND "public"."is_group_member"("group_id") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Giving managers and stewards can delete funds" ON "public"."giving_funds" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'giving'::"public"."group_permission") OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id")))));



CREATE POLICY "Giving managers and stewards can update funds" ON "public"."giving_funds" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'giving'::"public"."group_permission") OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ("public"."has_group_permission"("group_id", 'giving'::"public"."group_permission") OR (( SELECT "public"."giving_stewards_can_manage"() AS "giving_stewards_can_manage") AND ("steward_id" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Group leaders can delete class teachers" ON "public"."class_teachers" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can insert about page" ON "public"."about_page" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can insert class teachers" ON "public"."class_teachers" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can insert group settings" ON "public"."group_settings" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can update about page" ON "public"."about_page" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can update class teachers" ON "public"."class_teachers" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group leaders can update group settings" ON "public"."group_settings" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Group members and admins can view permissions" ON "public"."group_member_permissions" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("group_id"))));



CREATE POLICY "Group members and admins can view team members" ON "public"."team_members" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "team_members"."team_id") AND ("t"."org_id" = "team_members"."org_id") AND "public"."is_group_member"("t"."group_id")))))));



CREATE POLICY "Group members and admins can view team permissions" ON "public"."team_permissions" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("group_id"))));



CREATE POLICY "Group members and admins can view teams" ON "public"."teams" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("group_id"))));



CREATE POLICY "Group members can pray for visible requests" ON "public"."prayer_responses" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."prayer_requests" "r"
  WHERE ("r"."id" = "prayer_responses"."request_id")))));



CREATE POLICY "Group members can read about page" ON "public"."about_page" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can read class teachers" ON "public"."class_teachers" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can read group settings" ON "public"."group_settings" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view event calendars" ON "public"."event_calendars" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view event hosts" ON "public"."event_hosts" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view events" ON "public"."events" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view fund methods" ON "public"."giving_fund_methods" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND (EXISTS ( SELECT 1
   FROM "public"."giving_funds" "f"
  WHERE (("f"."id" = "giving_fund_methods"."fund_id") AND ("f"."org_id" = "giving_fund_methods"."org_id"))))));



CREATE POLICY "Group members can view giving funds" ON "public"."giving_funds" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ((("steward_id" IS NOT NULL) AND (NOT "needs_review")) OR "public"."has_group_permission"("group_id", 'giving'::"public"."group_permission") OR ("steward_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Group members can view lectures" ON "public"."lectures" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view prayer requests" ON "public"."prayer_requests" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."prayer_request_admits_reader"("group_id", "audience", "author_id", "prayer_team_id", ( SELECT "auth"."uid"() AS "uid")) AND ("is_anonymous" OR (NOT "public"."viewer_blocked"("author_id", ( SELECT "auth"."uid"() AS "uid"))) OR "public"."can_moderate_prayer_request"("id"))));



CREATE POLICY "Group members can view prayer responses" ON "public"."prayer_responses" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND (EXISTS ( SELECT 1
   FROM "public"."prayer_requests" "r"
  WHERE ("r"."id" = "prayer_responses"."request_id")))));



CREATE POLICY "Group members can view published announcements" ON "public"."announcements" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id") AND ("is_published" OR "public"."has_group_permission"("group_id", 'announcements'::"public"."group_permission"))));



CREATE POLICY "Group members can view series" ON "public"."lecture_series" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_member"("group_id")));



CREATE POLICY "Group members can view serving settings" ON "public"."serving_team_settings" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."is_group_member"("t"."group_id"))))));



CREATE POLICY "Group members can view serving signups" ON "public"."serving_signups" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_signups"."team_id") AND ("t"."org_id" = "serving_signups"."org_id") AND "public"."is_group_member"("t"."group_id"))))));



CREATE POLICY "Host or managers change a supper" ON "public"."suppers" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[]))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])))));



CREATE POLICY "Host or managers set contributions" ON "public"."supper_contributions" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE (("d"."id" = "supper_contributions"."supper_id") AND ("d"."host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE (("d"."id" = "supper_contributions"."supper_id") AND ("d"."host_party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[]))))))));



CREATE POLICY "Household members read their household's anniversary source" ON "public"."records_household_anniversary" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member")))));



CREATE POLICY "Household members read their household's value sources" ON "public"."records_household_values" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member")))));



CREATE POLICY "Households read their own counts" ON "public"."event_answer_counts" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "event_answer_counts"."event_id") AND ("e"."org_id" = "event_answer_counts"."org_id")))) AND (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) OR ("profile_id" = ( SELECT "auth"."uid"() AS "uid")))));



CREATE POLICY "Leaders and admins can update group members" ON "public"."group_members" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id"))));



CREATE POLICY "Leaders and admins can update groups" ON "public"."groups" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("id")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("id"))));



CREATE POLICY "Leaders can give permissions" ON "public"."group_member_permissions" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id") AND ("granted_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Leaders can give team permissions" ON "public"."team_permissions" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id") AND ("granted_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Leaders can take permissions" ON "public"."group_member_permissions" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Leaders can take team permissions" ON "public"."team_permissions" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."is_group_leader"("group_id")));



CREATE POLICY "Lesson managers and creators can update lectures" ON "public"."lectures" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission") OR (("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission") OR (("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_group_member"("group_id")))));



CREATE POLICY "Lesson managers can delete lectures" ON "public"."lectures" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission")));



CREATE POLICY "Lesson managers can delete series" ON "public"."lecture_series" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission")));



CREATE POLICY "Lesson managers can insert lectures" ON "public"."lectures" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission")));



CREATE POLICY "Lesson managers can insert series" ON "public"."lecture_series" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission")));



CREATE POLICY "Lesson managers can update series" ON "public"."lecture_series" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'lessons'::"public"."group_permission")));



CREATE POLICY "Managers add rotation dates" ON "public"."supper_rotation_dates" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Managers add rotations" ON "public"."supper_rotations" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Managers delete draft rotations" ON "public"."supper_rotations" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") AND ("status" = 'draft'::"text")));



CREATE POLICY "Managers delete rotation dates" ON "public"."supper_rotation_dates" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Managers edit rotation dates" ON "public"."supper_rotation_dates" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Managers edit rotations" ON "public"."supper_rotations" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Managers keep drafts" ON "public"."supper_drafts" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")));



CREATE POLICY "Member managers and admins can change invite approval" ON "public"."group_invites" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("revoked_at" IS NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("revoked_at" IS NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can create group invites" ON "public"."group_invites" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("revoked_at" IS NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can delete group labels" ON "public"."group_labels" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can delete group member labels" ON "public"."group_member_labels" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can delete group members" ON "public"."group_members" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id") OR (("role" = 'member'::"text") AND "public"."has_group_permission"("group_id", 'members'::"public"."group_permission")))));



CREATE POLICY "Member managers and admins can insert group labels" ON "public"."group_labels" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can insert group member labels" ON "public"."group_member_labels" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can insert group members" ON "public"."group_members" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id") OR (("role" = 'member'::"text") AND "public"."has_group_permission"("group_id", 'members'::"public"."group_permission")))));



CREATE POLICY "Member managers and admins can revoke group invites" ON "public"."group_invites" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("revoked_at" IS NOT NULL) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can update group labels" ON "public"."group_labels" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can view group invite uses" ON "public"."group_invite_uses" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins can view group invites" ON "public"."group_invites" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Member managers and admins start adding a member without an acc" ON "public"."member_without_account_adds" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Members and admins can view group labels" ON "public"."group_labels" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("group_id"))));



CREATE POLICY "Members and admins can view group member labels" ON "public"."group_member_labels" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("group_id"))));



CREATE POLICY "Members and admins can view group members" ON "public"."group_members" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("profile_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_group_member"("group_id") OR ( SELECT "public"."is_admin"() AS "is_admin"))));



CREATE POLICY "Members and admins can view groups" ON "public"."groups" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_member"("id"))));



CREATE POLICY "Members can change their own phones' switches" ON "public"."push_devices" FOR UPDATE TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Members can create own subscription token" ON "public"."calendar_subscription_tokens" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "auth"."uid"() AS "uid") = "user_id")));



CREATE POLICY "Members can delete own rsvps" ON "public"."rsvps" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("user_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Members can insert own rsvps on visible events" ON "public"."rsvps" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "rsvps"."event_id") AND ("e"."org_id" = "rsvps"."org_id"))))));



CREATE POLICY "Members can read settings" ON "public"."site_settings" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."is_member"() AS "is_member")));



CREATE POLICY "Members can request a group under approval mode" ON "public"."group_requests" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("requested_by" = ( SELECT "auth"."uid"() AS "uid")) AND ( SELECT "public"."is_member"() AS "is_member") AND ("status" = 'pending'::"text") AND ("reviewed_by" IS NULL) AND ("reviewed_at" IS NULL) AND ("group_id" IS NULL) AND (( SELECT "public"."org_group_creation_policy"() AS "org_group_creation_policy") = 'approval'::"text")));



CREATE POLICY "Members can submit their own feedback" ON "public"."feedback" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "auth"."uid"() AS "uid") = "profile_id") AND ( SELECT "public"."is_member"() AS "is_member")));



CREATE POLICY "Members can update own rsvps on visible events" ON "public"."rsvps" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "rsvps"."event_id") AND ("e"."org_id" = "rsvps"."org_id")))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "rsvps"."event_id") AND ("e"."org_id" = "rsvps"."org_id"))))));



CREATE POLICY "Members can update own subscription token" ON "public"."calendar_subscription_tokens" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "auth"."uid"() AS "uid") = "user_id"))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "auth"."uid"() AS "uid") = "user_id")));



CREATE POLICY "Members can view attendees of visible signups" ON "public"."serving_signup_attendees" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."serving_signups" "s"
  WHERE (("s"."id" = "serving_signup_attendees"."signup_id") AND ("s"."org_id" = "serving_signup_attendees"."org_id"))))));



CREATE POLICY "Members can view family invites" ON "public"."family_invites" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member")))));



CREATE POLICY "Members can view family members" ON "public"."family_members" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_member"() AS "is_member")))));



CREATE POLICY "Members can view family units" ON "public"."family_units" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ( SELECT "public"."household_visible"("family_units"."id", ( SELECT "public"."is_admin"() AS "is_admin"), ( SELECT "public"."is_member"() AS "is_member"), ( SELECT "public"."current_family_id"() AS "current_family_id"), ( SELECT "public"."org_directory_visible"() AS "org_directory_visible"), ( SELECT "public"."unlisted_household_ids"() AS "unlisted_household_ids")) AS "household_visible")));



CREATE POLICY "Members can view own subscription token" ON "public"."calendar_subscription_tokens" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "auth"."uid"() AS "uid") = "user_id")));



CREATE POLICY "Members can view their own phones" ON "public"."push_devices" FOR SELECT TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Members can withdraw own prayer responses" ON "public"."prayer_responses" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Members edit their own comments" ON "public"."announcement_comments" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("author_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_comments"."announcement_id") AND ("a"."org_id" = "announcement_comments"."org_id")))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("author_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_comments"."announcement_id") AND ("a"."org_id" = "announcement_comments"."org_id"))))));



CREATE POLICY "Members mark their own notice seen" ON "public"."records_person_state" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Members read rotation dates" ON "public"."supper_rotation_dates" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("public"."is_group_member"("group_id") AND (EXISTS ( SELECT 1
   FROM "public"."supper_rotations" "s"
  WHERE (("s"."id" = "supper_rotation_dates"."rotation_id") AND ("s"."status" <> 'draft'::"text"))))))));



CREATE POLICY "Members read rotations" ON "public"."supper_rotations" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR (("status" <> 'draft'::"text") AND "public"."is_group_member"("group_id")))));



CREATE POLICY "Members read the answers they may see" ON "public"."rsvps" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "rsvps"."event_id") AND ("e"."org_id" = "rsvps"."org_id") AND (("rsvps"."user_id" = ( SELECT "auth"."uid"() AS "uid")) OR (("rsvps"."status" = ANY (ARRAY['yes'::"text", 'maybe'::"text"])) AND "e"."show_attendee_list") OR ("rsvps"."user_id" = ANY (( SELECT "public"."my_household_profile_ids"("e"."group_id") AS "my_household_profile_ids")::"uuid"[])) OR ( SELECT "public"."can_manage_event"("e"."id") AS "can_manage_event")))))));



CREATE POLICY "Members read the church's field settings" ON "public"."records_field_settings" FOR SELECT TO "authenticated" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "Members read the church's records settings" ON "public"."records_org_settings" FOR SELECT TO "authenticated" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "Members read their own notice" ON "public"."records_person_state" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Members remove their own reactions" ON "public"."announcement_reactions" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_reactions"."announcement_id") AND ("a"."org_id" = "announcement_reactions"."org_id"))))));



CREATE POLICY "Org readable within request org" ON "public"."organizations" FOR SELECT TO "authenticated", "anon" USING (("id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "Owners, attendees, team leads and team managers delete signups" ON "public"."serving_signups" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("created_by" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_serving_signup_attendee"("id") OR "public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_signups"."team_id") AND ("t"."org_id" = "serving_signups"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission")))))));



CREATE POLICY "Parties read by party, tablemates and managers" ON "public"."supper_parties" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));



CREATE POLICY "Party members read by party, tablemates and managers" ON "public"."supper_party_members" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("party_id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));



CREATE POLICY "Party or managers add a party member" ON "public"."supper_party_members" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers delete a party" ON "public"."supper_parties" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers edit a party" ON "public"."supper_parties" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers remove a party member" ON "public"."supper_party_members" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers write an address" ON "public"."supper_party_addresses" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers write food notes" ON "public"."supper_party_notes" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "Party or managers write unavailable dates" ON "public"."supper_party_unavailable_dates" TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission"))));



CREATE POLICY "People can add their own backup" ON "public"."messages_backups" FOR INSERT TO "authenticated" WITH CHECK (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can add their own row to a conversation they can read" ON "public"."conversation_members" FOR INSERT TO "authenticated" WITH CHECK ((("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND ( SELECT "public"."can_read_conversation"("conversation_members"."conversation_id") AS "can_read_conversation")));



CREATE POLICY "People can block someone" ON "public"."blocked_people" FOR INSERT TO "authenticated" WITH CHECK (("blocker_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can change their own backup" ON "public"."messages_backups" FOR UPDATE TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can change their own read point and mute" ON "public"."conversation_members" FOR UPDATE TO "authenticated" USING ((("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND ( SELECT "public"."can_read_conversation"("conversation_members"."conversation_id") AS "can_read_conversation"))) WITH CHECK ((("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND ( SELECT "public"."can_read_conversation"("conversation_members"."conversation_id") AS "can_read_conversation")));



CREATE POLICY "People can delete their own backup" ON "public"."messages_backups" FOR DELETE TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can unblock someone" ON "public"."blocked_people" FOR DELETE TO "authenticated" USING (("blocker_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can view their own backup" ON "public"."messages_backups" FOR SELECT TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can view their own conversation row" ON "public"."conversation_members" FOR SELECT TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can view their own devices" ON "public"."devices" FOR SELECT TO "authenticated" USING (("profile_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People can view who they blocked" ON "public"."blocked_people" FOR SELECT TO "authenticated" USING (("blocker_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "People in a conversation and report reviewers can view removals" ON "public"."message_removals" FOR SELECT TO "authenticated" USING ((( SELECT "public"."can_read_conversation"("message_removals"."conversation_id") AS "can_read_conversation") OR ( SELECT "public"."can_review_reports"("message_removals"."conversation_id") AS "can_review_reports")));



CREATE POLICY "People in a conversation can view it" ON "public"."conversations" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_read_conversation"("conversations"."id") AS "can_read_conversation"));



CREATE POLICY "People in a conversation can view its pending changes" ON "public"."conversation_pending_changes" FOR SELECT TO "authenticated" USING (( SELECT "public"."can_read_conversation"("conversation_pending_changes"."conversation_id") AS "can_read_conversation"));



CREATE POLICY "People in a conversation can view its rows" ON "public"."mls_messages" FOR SELECT TO "authenticated" USING ((( SELECT "public"."can_read_conversation"("mls_messages"."conversation_id") AS "can_read_conversation") AND (("content_type" <> 'welcome'::"text") OR ("recipient_device_id" IN ( SELECT "d"."id"
   FROM "public"."devices" "d"
  WHERE ("d"."profile_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "People read the value sources of details they edit" ON "public"."records_field_values" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("profile_id" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."is_admin"() AS "is_admin") OR (EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "records_field_values"."profile_id") AND ("p"."org_id" = "records_field_values"."org_id") AND ("p"."family_id" IS NOT NULL) AND ("p"."family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND (("records_field_values"."field" = 'anniversary'::"text") OR ( SELECT "public"."is_household_manager"() AS "is_household_manager"))))))));



CREATE POLICY "Profiles are updatable per access rules" ON "public"."profiles" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ((( SELECT "auth"."uid"() AS "uid") = "id") OR ( SELECT "public"."is_admin"() AS "is_admin") OR ((( SELECT "auth"."uid"() AS "uid") <> "id") AND ("family_id" IS NOT NULL) AND ("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ( SELECT "public"."is_household_manager"() AS "is_household_manager"))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (((( SELECT "auth"."uid"() AS "uid") = "id") AND ("role" = ( SELECT "public"."get_own_role"() AS "get_own_role")) AND (NOT ("email" IS DISTINCT FROM ( SELECT "public"."get_own_email"() AS "get_own_email")))) OR ( SELECT "public"."is_admin"() AS "is_admin") OR ((( SELECT "auth"."uid"() AS "uid") <> "id") AND ("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND ("role" = "public"."get_profile_role"("id"))))));



CREATE POLICY "Profiles are visible per access rules" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ((( SELECT "auth"."uid"() AS "uid") = "id") OR ( SELECT "public"."is_admin"() AS "is_admin") OR (("family_id" IS NOT NULL) AND ("family_id" = ( SELECT "public"."current_family_id"() AS "current_family_id")) AND (( SELECT "auth"."uid"() AS "uid") <> "id") AND ( SELECT "public"."is_member"() AS "is_member")) OR (( SELECT "public"."is_member"() AS "is_member") AND ("is_unlisted" = false) AND ("role" = ANY (ARRAY['member'::"text", 'admin'::"text"])) AND (( SELECT "public"."org_directory_visible"() AS "org_directory_visible") OR "public"."shares_group_with"("id"))))));



CREATE POLICY "Readers of a request read its comments" ON "public"."prayer_comments" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."prayer_requests" "r"
  WHERE (("r"."id" = "prayer_comments"."request_id") AND ("r"."org_id" = "prayer_comments"."org_id")))) AND ((NOT "only_asker") OR ("writer_id" = ( SELECT "auth"."uid"() AS "uid")) OR ("public"."prayer_request_visible_author"("request_id") = ( SELECT "auth"."uid"() AS "uid"))) AND ("hide_name" OR (NOT "public"."viewer_blocked"("writer_id", ( SELECT "auth"."uid"() AS "uid"))) OR "public"."can_moderate_prayer_request"("request_id"))));



CREATE POLICY "Readers of an announcement add their own comments" ON "public"."announcement_comments" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("author_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_comments"."announcement_id") AND ("a"."org_id" = "announcement_comments"."org_id"))))));



CREATE POLICY "Readers of an announcement add their own reactions" ON "public"."announcement_reactions" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("profile_id" = ( SELECT "auth"."uid"() AS "uid")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_reactions"."announcement_id") AND ("a"."org_id" = "announcement_reactions"."org_id"))))));



CREATE POLICY "Readers of an announcement read its comments" ON "public"."announcement_comments" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_comments"."announcement_id") AND ("a"."org_id" = "announcement_comments"."org_id") AND ((NOT "public"."viewer_blocked"("announcement_comments"."author_id", ( SELECT "auth"."uid"() AS "uid"))) OR "public"."has_group_permission"("a"."group_id", 'announcements'::"public"."group_permission")))))));



CREATE POLICY "Readers of an announcement read its reactions" ON "public"."announcement_reactions" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_reactions"."announcement_id") AND ("a"."org_id" = "announcement_reactions"."org_id"))))));



CREATE POLICY "Replies read with their supper" ON "public"."supper_replies" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."suppers" "d"
  WHERE ("d"."id" = "supper_replies"."supper_id")))));



CREATE POLICY "Reporters and church admins can view content reports" ON "public"."content_reports" FOR SELECT TO "authenticated" USING ((("reporter_id" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."is_admin"() AS "is_admin")));



CREATE POLICY "Reporters, church admins and group leaders can view reports" ON "public"."reported_messages" FOR SELECT TO "authenticated" USING ((("reporter_id" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."can_review_reports"("reported_messages"."conversation_id") AS "can_review_reports")));



CREATE POLICY "Requesters and admins can view group requests" ON "public"."group_requests" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("requested_by" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."is_admin"() AS "is_admin"))));



CREATE POLICY "Requesters, member managers and admins can view join requests" ON "public"."group_join_requests" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("profile_id" = ( SELECT "auth"."uid"() AS "uid")) OR ( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'members'::"public"."group_permission"))));



CREATE POLICY "Seats read by their tables and managers" ON "public"."supper_seats" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("table_id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));



CREATE POLICY "Signup owners can remove attendees" ON "public"."serving_signup_attendees" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."serving_signups" "s"
  WHERE (("s"."id" = "serving_signup_attendees"."signup_id") AND ("s"."org_id" = "serving_signup_attendees"."org_id") AND (("s"."created_by" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."is_team_lead"("s"."team_id") OR (EXISTS ( SELECT 1
           FROM "public"."teams" "t"
          WHERE (("t"."id" = "s"."team_id") AND ("t"."org_id" = "s"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission"))))))))));



CREATE POLICY "Suppers read by their tables and managers" ON "public"."suppers" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("table_id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));



CREATE POLICY "Tables read by their parties and managers" ON "public"."supper_tables" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("id" = ANY (( SELECT "public"."supper_my_table_ids"() AS "supper_my_table_ids")::"uuid"[])))));



CREATE POLICY "Team leads and team managers can insert serving settings" ON "public"."serving_team_settings" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission")))))));



CREATE POLICY "Team leads and team managers can log serving broadcasts" ON "public"."serving_broadcasts" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("sent_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_broadcasts"."team_id") AND ("t"."org_id" = "serving_broadcasts"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission")))))));



CREATE POLICY "Team leads and team managers can update serving settings" ON "public"."serving_team_settings" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission"))))))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission")))))));



CREATE POLICY "Team leads and team managers can view serving broadcasts" ON "public"."serving_broadcasts" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("public"."is_team_lead"("team_id") OR (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_broadcasts"."team_id") AND ("t"."org_id" = "serving_broadcasts"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission")))))));



CREATE POLICY "Team managers and admins can delete teams" ON "public"."teams" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."is_group_leader"("group_id") OR ("public"."has_group_permission"("group_id", 'teams'::"public"."group_permission") AND (NOT "public"."is_prayer_team"("id"))))));



CREATE POLICY "Team managers and admins can insert teams" ON "public"."teams" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'teams'::"public"."group_permission"))));



CREATE POLICY "Team managers and admins can update teams" ON "public"."teams" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'teams'::"public"."group_permission")))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (( SELECT "public"."is_admin"() AS "is_admin") OR "public"."has_group_permission"("group_id", 'teams'::"public"."group_permission"))));



CREATE POLICY "Team managers and team leads can delete team members" ON "public"."team_members" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_change_team_members"("team_id", "is_leader")));



CREATE POLICY "Team managers and team leads can insert team members" ON "public"."team_members" FOR INSERT TO "authenticated" WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_change_team_members"("team_id", "is_leader")));



CREATE POLICY "Team managers can delete serving settings" ON "public"."serving_team_settings" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."teams" "t"
  WHERE (("t"."id" = "serving_team_settings"."team_id") AND ("t"."org_id" = "serving_team_settings"."org_id") AND "public"."has_group_permission"("t"."group_id", 'teams'::"public"."group_permission"))))));



CREATE POLICY "Team managers can update team members" ON "public"."team_members" FOR UPDATE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_change_team_members"("team_id", true))) WITH CHECK ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND "public"."can_change_team_members"("team_id", true)));



CREATE POLICY "Unavailable dates read by party, tablemates and managers" ON "public"."supper_party_unavailable_dates" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (("party_id" = ANY (( SELECT "public"."supper_my_party_ids"() AS "supper_my_party_ids")::"uuid"[])) OR "public"."has_group_permission"("group_id", 'supper_club'::"public"."group_permission") OR ("party_id" = ANY (( SELECT "public"."supper_tablemate_party_ids"() AS "supper_tablemate_party_ids")::"uuid"[])))));



CREATE POLICY "Whoever can read a report can view its earlier messages" ON "public"."reported_message_context" FOR SELECT TO "authenticated" USING (( SELECT "public"."report_readable"("reported_message_context"."report_id") AS "report_readable"));



CREATE POLICY "Whoever started an add reads it" ON "public"."member_without_account_adds" FOR SELECT TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Whoever started an add withdraws it" ON "public"."member_without_account_adds" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND ("created_by" = ( SELECT "auth"."uid"() AS "uid"))));



CREATE POLICY "Writers and announcement managers delete comments" ON "public"."announcement_comments" FOR DELETE TO "authenticated" USING ((("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")) AND (EXISTS ( SELECT 1
   FROM "public"."announcements" "a"
  WHERE (("a"."id" = "announcement_comments"."announcement_id") AND ("a"."org_id" = "announcement_comments"."org_id") AND (("announcement_comments"."author_id" = ( SELECT "auth"."uid"() AS "uid")) OR "public"."has_group_permission"("a"."group_id", 'announcements'::"public"."group_permission")))))));



ALTER TABLE "public"."about_page" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."access_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcement_comment_push_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcement_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcement_push_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcement_reactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."announcements" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."blocked_people" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."calendar_subscription_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."class_teachers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."content_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversation_pending_changes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."conversations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."devices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_answer_counts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_calendars" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_hosts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_reminder_passes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_reminder_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."family_invites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."family_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."family_units" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."feedback" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."giving_fund_methods" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."giving_funds" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_invite_uses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_invites" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_join_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_labels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_member_labels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_member_permissions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."group_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."groups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."key_packages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lecture_series" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lectures" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."member_account_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."member_without_account_adds" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."message_removals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."messages_backup_tries" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."messages_backups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mls_message_senders" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mls_messages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "org isolation" ON "public"."about_page" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."access_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."announcement_comment_push_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."announcement_comments" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."announcement_push_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."announcement_reactions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."announcements" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."blocked_people" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."calendar_subscription_tokens" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."class_teachers" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."content_reports" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."conversation_members" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."conversation_pending_changes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."conversations" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."devices" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."event_answer_counts" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."event_calendars" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."event_hosts" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."event_reminder_passes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."event_reminder_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."events" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."family_invites" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."family_members" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."family_units" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."feedback" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."giving_fund_methods" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."giving_funds" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_invite_uses" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_invites" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_join_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_labels" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_member_labels" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_member_permissions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_members" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."group_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."groups" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."key_packages" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."lecture_series" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."lectures" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."member_account_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."member_without_account_adds" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."message_removals" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."messages_backup_tries" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."messages_backups" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."mls_message_senders" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."mls_messages" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."org_domain_worker_events" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."org_domains" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."org_email_domains" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."org_email_limits" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."org_email_usage" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."organizations" AS RESTRICTIVE TO "authenticated", "anon" USING (("id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."prayer_comments" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."prayer_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."prayer_responses" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."profiles" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."push_devices" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."queued_emails" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_child_suggestions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_connections" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_field_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_field_values" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_household_anniversary" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_household_links" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_household_suggestions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_household_values" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_intake_requests" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_intake_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_org_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_pending_household_clears" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_pending_person_clears" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_person_links" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_person_state" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."records_refresh_state" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."removed_device_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."reported_message_context" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."reported_messages" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."role_changes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."rsvps" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_broadcasts" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_reminder_passes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_reminder_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_signup_attendees" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_signups" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."serving_team_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."site_settings" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."storage_cleanup_pending" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_contributions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_drafts" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_feed_tokens" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_parties" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_party_addresses" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_party_members" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_party_notes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_party_unavailable_dates" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_reminder_passes" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_reminder_sends" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_replies" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_rotation_dates" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_rotations" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_seats" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."supper_tables" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."suppers" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."team_members" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."team_permissions" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."teams" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



CREATE POLICY "org isolation" ON "public"."usage_counts" AS RESTRICTIVE TO "authenticated", "anon" USING (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id"))) WITH CHECK (("org_id" = ( SELECT "public"."app_request_org_id"() AS "app_request_org_id")));



ALTER TABLE "public"."org_domain_worker_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_domains" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_email_domains" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_email_limits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_email_usage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."organizations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "platform admins can view platform admins" ON "public"."platform_admins" FOR SELECT USING (( SELECT "public"."is_platform_admin"() AS "is_platform_admin"));



ALTER TABLE "public"."platform_admins" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."prayer_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."prayer_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."prayer_responses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_devices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."queued_emails" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_child_suggestions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_field_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_field_values" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_household_anniversary" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_household_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_household_suggestions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_household_values" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_intake_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_intake_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_org_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_pending_household_clears" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_pending_person_clears" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_person_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_person_state" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."records_refresh_state" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."removed_device_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reported_message_context" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reported_messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."role_changes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rsvps" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_broadcasts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_reminder_passes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_reminder_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_signup_attendees" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_signups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."serving_team_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."storage_cleanup_pending" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_contributions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_drafts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_feed_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_parties" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_party_addresses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_party_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_party_notes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_party_unavailable_dates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_reminder_passes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_reminder_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_replies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_rotation_dates" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_rotations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_seats" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."supper_tables" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."suppers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_permissions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."usage_counts" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_member_emails"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_member_emails"() TO "authenticated";



REVOKE ALL ON FUNCTION "public"."announcement_comments_mark_edited"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."announcement_comments_mark_edited"() TO "service_role";



GRANT ALL ON FUNCTION "public"."app_current_org_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."app_current_org_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."app_current_org_id"() TO "service_role";



GRANT ALL ON FUNCTION "public"."app_request_org_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."app_request_org_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."app_request_org_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_change_team_members"("_team_id" "uuid", "_row_is_lead" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_delete_event"("_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_delete_event"("_event_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_delete_event"("_event_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_manage_event"("_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_manage_event"("_event_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_manage_event"("_event_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_moderate_prayer_request"("_request_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_post_conversation"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_read_conversation"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."can_review_reports"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_report"("_kind" "text", "_target_id" "uuid", "_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_report_delete"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_report_delete"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_report_delete"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."content_report_dismiss"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."content_report_file"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."content_report_file"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_add_members"("_conversation_id" "uuid", "_member_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[], "_welcomes" "bytea"[], "_settles" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[], "_welcomes" "bytea"[], "_settles" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_commit"("_conversation_id" "uuid", "_device_id" "uuid", "_epoch" bigint, "_commit" "bytea", "_welcome_device_ids" "uuid"[], "_welcomes" "bytea"[], "_settles" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_devices"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_for_group_or_team"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_for_group_or_team"() TO "service_role";



GRANT ALL ON FUNCTION "public"."conversation_id_or_null"("_text" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."conversation_id_or_null"("_text" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_id_or_null"("_text" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_leave"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_list"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_list"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_list"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_members_clamp_read_point"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_members_clamp_read_point"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_membership_changed"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_membership_changed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_people"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_people"("_conversation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_people"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_queue_photo_cleanup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_queue_photo_cleanup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_reader"("_conversation_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_reader"("_conversation_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_readers"("_conversation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_readers"("_conversation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_start_chat"("_member_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."conversation_start_direct"("_other" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."conversation_start_direct"("_other" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."conversation_start_direct"("_other" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_own_household"("_family_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_own_household"("_family_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_own_household"("_family_name" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."current_family_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."current_family_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."current_family_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_person"("_person_id" "uuid", "_org_id" "uuid", "_anonymous_request_ids" "uuid"[], "_hidden_comment_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_person"("_person_id" "uuid", "_org_id" "uuid", "_anonymous_request_ids" "uuid"[], "_hidden_comment_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."device_changed"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."device_changed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."device_keep_send_count"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."device_keep_send_count"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."device_register"("_device_id" "uuid", "_credential_key" "bytea") TO "service_role";



REVOKE ALL ON FUNCTION "public"."device_remove"("_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."device_remove"("_device_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."device_remove"("_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."discoverable_groups"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."discoverable_groups"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."discoverable_groups"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."email_quota_consume"("_org_id" "uuid", "_n" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."email_quota_consume"("_org_id" "uuid", "_n" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_answer_counts_check"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_answer_counts_check"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_answer_counts_lock"("_event_id" "uuid", "_occurrence_date" "date", "_holder" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_answer_counts_lock"("_event_id" "uuid", "_occurrence_date" "date", "_holder" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_answer_counts_settle"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_family_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_answer_counts_settle"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_family_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."event_attendee_counts"("_event_id" "uuid", "_occurrence_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_going_people"("_event_id" "uuid", "_occurrence_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_going_people"("_event_id" "uuid", "_occurrence_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_group_people"("_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_group_people"("_event_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."event_group_people"("_event_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."event_head_count_totals"("_event_id" "uuid", "_occurrence_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_is_root"("_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_is_root"("_event_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."event_is_root"("_event_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_reminder_claim"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_reply_event_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_reminder_claim"("_org_id" "uuid", "_event_id" "uuid", "_occurrence_date" "date", "_reply_event_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."event_reply_counts"("_event_id" "uuid", "_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."events_identity_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."events_identity_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."events_identity_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_directory_people"("_family_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_directory_people"("_family_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."family_invites_refuse_child"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_invites_refuse_child"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_members_clear_child_year"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_members_clear_child_year"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_members_photo_own_folder"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_members_photo_own_folder"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."family_members_photo_own_folder"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_members_retire_child_details"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."family_members_retire_child_invites"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_members_retire_child_invites"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_units_phone_owner_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_units_phone_owner_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_units_photo_own_folder"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_units_photo_own_folder"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."family_units_photo_own_folder"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."family_units_sync_anniversary"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."family_units_sync_anniversary"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_own_email"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_own_email"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_own_email"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_own_role"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_own_role"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_own_role"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_profile_role"("profile_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_profile_role"("profile_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_profile_role"("profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."giving_can_manage_fund"("_fund_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."giving_fund_recipients_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."giving_fund_recipients_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."giving_funds_apply_recipient_rules"(OUT "promoted" bigint, OUT "no_recipient" bigint, OUT "second_person_removed" bigint) FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."giving_stewards_can_manage"() TO "anon";
GRANT ALL ON FUNCTION "public"."giving_stewards_can_manage"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."giving_stewards_can_manage"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_create"("_name" "text", "_description" "text", "_leader_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_create"("_name" "text", "_description" "text", "_leader_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."group_create"("_name" "text", "_description" "text", "_leader_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_create_for"("_org" "uuid", "_name" "text", "_description" "text", "_leader" "uuid", "_created_by" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."group_invite_join"("_token" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_invite_join"("_token" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."group_invite_redeem"("_token" "uuid", "_name" "text", "_email" "text", "_signup_token" "text", "_token_expires_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_invite_redeem"("_token" "uuid", "_name" "text", "_email" "text", "_signup_token" "text", "_token_expires_at" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_invites_revoke_is_final"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_invites_revoke_is_final"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_member_removed_leaves_funds"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_member_removed_leaves_funds"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_member_removed_leaves_teams"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_member_removed_leaves_teams"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."group_member_without_account_update"("_group_id" "uuid", "_profile_id" "uuid", "_first_name" "text", "_last_name" "text", "_email" "text", "_phone" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_members_keep_a_leader"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_members_keep_a_leader"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_model_backfill"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."group_request_approve"("_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_request_approve"("_request_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."group_request_approve"("_request_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."group_text_length_check"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."group_text_length_check"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_auth_user_email_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_auth_user_email_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_auth_user_email_change"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_group_permission"("_group_id" "uuid", "_permission" "public"."group_permission") TO "service_role";



GRANT ALL ON TABLE "public"."content_reports" TO "service_role";
GRANT SELECT ON TABLE "public"."content_reports" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_reported_photo"("_r" "public"."content_reports") TO "service_role";



REVOKE ALL ON FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."household_visible"("_family_id" "uuid", "_is_admin" boolean, "_is_member" boolean, "_own_family_id" "uuid", "_directory_open" boolean, "_hidden_family_ids" "uuid"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."is_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_child_without_account"("_relationship" "text", "_claimed_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_group_leader"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_group_leader"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_group_leader"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_group_member"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_group_member"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_group_member"("_group_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."is_household_manager"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_household_manager"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_household_manager"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_member"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_member"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_member"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_prayer_team"("_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_prayer_team"("_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_prayer_team"("_team_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_prayer_team_member"("_group_id" "uuid", "_team_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_serving_signup_attendee"("_signup_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_team_lead"("_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_team_lead"("_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_team_lead"("_team_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."join_group"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_group"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_group"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."join_group_apply"("_group_id" "uuid", "_actor_id" "uuid") FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."key_packages_claim"("_conversation_id" "uuid", "_profile_id" "uuid", "_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."key_packages_remaining"("_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."key_packages_upload"("_device_id" "uuid", "_key_packages" "bytea"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_invite_arm"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_invite_arm"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_invite_claim"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_invite_claim"("_request_id" "uuid", "_org_id" "uuid", "_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_invite_complete"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_invite_complete"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_invite_fence"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_invite_fence"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_invite_release"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_invite_release"("_request_id" "uuid", "_org_id" "uuid", "_claim" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_account_link_arm"("_request_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."member_account_requests" TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_link_resolve"("_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_link_resolve"("_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_account_request_withdraw"("_request_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_caller_holds_all_groups"("_org_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_caller_holds_all_groups"("_org_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_convertible"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_email_lock"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_email_lock"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_invite"("_group_id" "uuid", "_profile_id" "uuid", "_email" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_link_confirm"("_token_hash" "text", "_household_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_link_decline"("_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_link_preview"("_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."member_without_account_link_request"("_group_id" "uuid", "_profile_id" "uuid", "_account_id" "uuid", "_token_hash" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."message_push_recipients"("_message_id" "uuid", "_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."message_push_recipients"("_message_id" "uuid", "_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."message_removals_broadcast"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."message_removals_broadcast"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text", "_note" "text", "_earlier" "jsonb", "_photo_count" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text", "_note" "text", "_earlier" "jsonb", "_photo_count" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."message_report"("_message_id" "uuid", "_text" "text", "_note" "text", "_earlier" "jsonb", "_photo_count" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."messageable_people"("_me" "uuid", "_org" "uuid", "_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."messageable_people"("_me" "uuid", "_org" "uuid", "_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."messages_backup_fetch"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."messages_backup_fetch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."messages_backup_fetch"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."messages_backups_touch"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."messages_backups_touch"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."messages_caller_org"("_require_on" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."messages_caller_org"("_require_on" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."mls_message_send"("_conversation_id" "uuid", "_device_id" "uuid", "_content_type" "text", "_epoch" bigint, "_ciphertext" "bytea", "_id" "uuid", "_notify" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_messages_before_insert"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_messages_before_insert"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_messages_broadcast"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_messages_broadcast"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint, "_before_seq" bigint, "_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint, "_before_seq" bigint, "_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."mls_messages_fetch"("_conversation_id" "uuid", "_device_id" "uuid", "_after_seq" bigint, "_before_seq" bigint, "_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_messages_push"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_messages_push"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_send_allowed"("_org" "uuid", "_me" "uuid", "_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_send_allowed"("_org" "uuid", "_me" "uuid", "_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."mls_send_lock"("_org" "uuid", "_me" "uuid", "_device_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mls_send_lock"("_org" "uuid", "_me" "uuid", "_device_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."my_group_permissions"("_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_group_permissions"("_org_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_group_permissions"("_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."my_household_profile_ids"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."org_directory_visible"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."org_directory_visible"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."org_directory_visible"() TO "service_role";



GRANT ALL ON TABLE "public"."org_email_domains" TO "service_role";
GRANT SELECT,DELETE ON TABLE "public"."org_email_domains" TO "authenticated";



GRANT INSERT("domain") ON TABLE "public"."org_email_domains" TO "authenticated";



REVOKE ALL ON FUNCTION "public"."org_email_domain_claim"("_org_id" "uuid", "_domain" "text", "_cap" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."org_email_domain_claim"("_org_id" "uuid", "_domain" "text", "_cap" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."org_group_creation_policy"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."org_group_creation_policy"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."org_group_creation_policy"() TO "service_role";



GRANT ALL ON FUNCTION "public"."organizations_timezone_check"() TO "anon";
GRANT ALL ON FUNCTION "public"."organizations_timezone_check"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."organizations_timezone_check"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pending_group_access_requests"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."pending_group_join_requests"("_group_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."person_deletion_outcomes"("_person_id" "uuid", "_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."person_deletion_outcomes"("_person_id" "uuid", "_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."photo_url_in_folder"("_url" "text", "_org" "uuid", "_kind" "text", "_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."place_member_as_listing"("_member_id" "uuid", "_listing_id" "uuid", "_household_id" "uuid", "_relationship" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."prayer_content_report"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prayer_content_report"("_reporter" "uuid", "_kind" "text", "_target_id" "uuid", "_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."prayer_request_admits_reader"("_group_id" "uuid", "_audience" "public"."prayer_audience", "_author_id" "uuid", "_prayer_team_id" "uuid", "_viewer" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."prayer_request_visible_author"("_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."prayer_request_visible_author"("_request_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."profile_directory_email"("_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profile_directory_email"("_profile_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."profile_photo_key"("_org" "uuid", "_profile" "uuid", "_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."profile_photo_version"("_key" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profile_photo_version"("_key" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."profile_photo_version"("_key" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_email_by_owner_or_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_email_by_owner_or_admin"() TO "service_role";



GRANT ALL ON FUNCTION "public"."profiles_keep_has_login"() TO "anon";
GRANT ALL ON FUNCTION "public"."profiles_keep_has_login"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_keep_has_login"() TO "service_role";



GRANT ALL ON FUNCTION "public"."profiles_keep_id"() TO "anon";
GRANT ALL ON FUNCTION "public"."profiles_keep_id"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_keep_id"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_keep_one_church_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_keep_one_church_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_member_invite_claim_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_member_invite_claim_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_member_without_account_email"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_member_without_account_email"() TO "service_role";



GRANT ALL ON FUNCTION "public"."profiles_own_event_reminders"() TO "anon";
GRANT ALL ON FUNCTION "public"."profiles_own_event_reminders"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_own_event_reminders"() TO "service_role";



GRANT ALL ON FUNCTION "public"."profiles_own_group_announcements_email"() TO "anon";
GRANT ALL ON FUNCTION "public"."profiles_own_group_announcements_email"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_own_group_announcements_email"() TO "service_role";



GRANT ALL ON FUNCTION "public"."profiles_own_supper_club_email"() TO "anon";
GRANT ALL ON FUNCTION "public"."profiles_own_supper_club_email"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_own_supper_club_email"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_photo_own_folder"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_photo_own_folder"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."profiles_photo_own_folder"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."profiles_settle_counts"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."profiles_settle_counts"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."provision_organization"("_name" "text", "_owner_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."provision_organization"("_name" "text", "_owner_email" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."records_add_suggested_child"("_suggestion_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_anniversary_connection"("_org_id" "uuid", "_family_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_anniversary_connection"("_org_id" "uuid", "_family_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_anniversary_unlinked"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_anniversary_unlinked"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_apply_copy"("_org_id" "uuid", "_profile_id" "uuid", "_expected" "jsonb", "_profile" "jsonb", "_household" "jsonb", "_grade" "jsonb", "_values" "jsonb", "_filled" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_apply_copy"("_org_id" "uuid", "_profile_id" "uuid", "_expected" "jsonb", "_profile" "jsonb", "_household" "jsonb", "_grade" "jsonb", "_values" "jsonb", "_filled" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_apply_household_copy"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_expected" "jsonb", "_household" "jsonb", "_values" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_apply_household_copy"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_expected" "jsonb", "_household" "jsonb", "_values" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_confirm_household"("_org_id" "uuid", "_suggestion_id" "uuid", "_confirmed_by" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_confirm_household"("_org_id" "uuid", "_suggestion_id" "uuid", "_confirmed_by" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."records_dismiss_suggested_child"("_suggestion_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_edit_state"("_new" "jsonb", "_church_value" "jsonb", "_columns" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_edit_state"("_new" "jsonb", "_church_value" "jsonb", "_columns" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_field_columns"("_field" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_field_columns"("_field" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_grade_member_edit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_grade_member_edit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_household_changed"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_household_changed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_household_member_edit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_household_member_edit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_household_value_edit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_household_value_edit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_accept"("_org_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_accept"("_org_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_claim"("_org_id" "uuid", "_profile_id" "uuid", "_accept_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_claim"("_org_id" "uuid", "_profile_id" "uuid", "_accept_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_consent"("_org_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_consent"("_org_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_consent_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_consent_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_link_cleanup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_link_cleanup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_settings_cleanup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_settings_cleanup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_intake_withdraw"("_org_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_intake_withdraw"("_org_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_is_empty"("_value" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_is_empty"("_value" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_anniversary_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_anniversary_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_anniversary_households"("_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_anniversary_households"("_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_child_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_child_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_copied_count"("_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_copied_count"("_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."records_live_hide"("_field" "text", "_hidden" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_only_field"("_field" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_only_field"("_field" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_live_value_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_live_value_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_pending_clears_carry"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_pending_clears_carry"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_person_link_lock"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_person_link_lock"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_person_lock"("_org_id" "uuid", "_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_person_lock"("_org_id" "uuid", "_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_person_unlinked_keep_clears"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_person_unlinked_keep_clears"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_pick"("_row" "jsonb", "_columns" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_pick"("_row" "jsonb", "_columns" "text"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_profile_member_edit"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_profile_member_edit"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_replace_household_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_suggestions" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_replace_household_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_suggestions" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_save_children_setting"("_org_id" "uuid", "_on" boolean, "_updated_by" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_save_children_setting"("_org_id" "uuid", "_on" boolean, "_updated_by" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_save_connection"("_org_id" "uuid", "_provider" "text", "_base_url" "text", "_key_ciphertext" "text", "_key_hint" "text", "_connected_by" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_save_connection"("_org_id" "uuid", "_provider" "text", "_base_url" "text", "_key_ciphertext" "text", "_key_hint" "text", "_connected_by" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_save_field_settings"("_org_id" "uuid", "_settings" "jsonb", "_updated_by" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_save_field_settings"("_org_id" "uuid", "_settings" "jsonb", "_updated_by" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_save_mode"("_org_id" "uuid", "_mode" "text", "_updated_by" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_save_mode"("_org_id" "uuid", "_mode" "text", "_updated_by" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."records_sync_child_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_external_family_id" "text", "_children" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."records_sync_child_suggestions"("_org_id" "uuid", "_connection_id" "uuid", "_family_id" "uuid", "_external_family_id" "text", "_children" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."register_push_device"("p_token" "text", "p_platform" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_push_device"("p_token" "text", "p_platform" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."register_push_device"("p_token" "text", "p_platform" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."report_dismiss"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_dismiss"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."report_dismiss"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."report_photo_reviewable"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."report_photo_uploadable"("_report_id" "uuid", "_file" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."report_readable"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_readable"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."report_readable"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."report_remove_message"("_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_remove_message"("_report_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."report_remove_message"("_report_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."reported_message_queue_photo_cleanup"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reported_message_queue_photo_cleanup"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."review_group_access_request"("_group_id" "uuid", "_request_id" "uuid", "_approve" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."review_group_access_request"("_group_id" "uuid", "_request_id" "uuid", "_approve" boolean) TO "authenticated";



REVOKE ALL ON FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."review_group_join_request"("_request_id" "uuid", "_approve" boolean) TO "service_role";



GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "anon";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."rls_auto_enable"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_group_member"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_group_member"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_permission"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_permission"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_prayer_team_setting"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_prayer_team_setting"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_team_delete"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_team_delete"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_team_member"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_team_member"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_on_team_permission"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_on_team_permission"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_record"("_org_id" "uuid", "_group_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_record"("_org_id" "uuid", "_group_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."role_change_record_team"("_org_id" "uuid", "_group_id" "uuid", "_team_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."role_change_record_team"("_org_id" "uuid", "_group_id" "uuid", "_team_id" "uuid", "_profile_id" "uuid", "_change" "text", "_permission" "public"."group_permission", "_recorded_actor" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."rsvp_set"("_event_id" "uuid", "_occurrence_date" "date", "_status" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text", "_others_adults" smallint, "_others_kids" smallint, "_childcare_kids" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text", "_others_adults" smallint, "_others_kids" smallint, "_childcare_kids" smallint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."rsvp_set_for"("_event_id" "uuid", "_occurrence_date" "date", "_profile_ids" "uuid"[], "_status" "text", "_others_adults" smallint, "_others_kids" smallint, "_childcare_kids" smallint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."rsvps_settle_counts"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rsvps_settle_counts"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_reminder_claim"("_org_id" "uuid", "_send_date" "date", "_service_date" "date", "_team_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_reminder_claim"("_org_id" "uuid", "_send_date" "date", "_service_date" "date", "_team_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_signup_apply"("_group_id" "uuid", "_service_date" "date", "_actor_id" "uuid", "_attendee_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_signup_apply"("_group_id" "uuid", "_service_date" "date", "_actor_id" "uuid", "_attendee_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."serving_signup_assign"("_team_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."serving_signup_change"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."serving_signup_create"("_group_id" "uuid", "_service_date" "date", "_attendee_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."serving_signup_reassign"("_signup_id" "uuid", "_attendee_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."serving_team_email_count"("_team_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."shares_group_with"("_profile_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."shares_group_with"("_profile_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."shares_group_with"("_profile_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."shares_group_with_household"("_family_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."social_profile_links"("_profiles" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."social_profile_links"("_profiles" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."social_profile_links"("_profiles" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."social_profiles_valid"("_profiles" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."social_profiles_valid"("_profiles" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."social_profiles_valid"("_profiles" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."storage_cleanup_pending_settle"("_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."storage_cleanup_pending_settle"("_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_address_party_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_address_party_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_address_party_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_food_note_party_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_food_note_party_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_food_note_party_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_moved_clear_replies"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_moved_clear_replies"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_my_party_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_my_party_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_my_party_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_my_party_profile_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_my_party_profile_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_my_party_profile_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_my_table_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_my_table_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_my_table_ids"() TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_parties_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_parties_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_parties_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_party_create"("_rotation_id" "uuid", "_profile_ids" "uuid"[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_party_detail_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_party_detail_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_party_detail_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_party_drop_if_empty"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_party_drop_if_empty"() TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_party_members_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_party_members_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_party_members_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_party_unavailable_dates_replace"("_party_id" "uuid", "_rotation_date_ids" "uuid"[]) TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_party_withdrawn"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_party_withdrawn"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_reminder_claim"("_org_id" "uuid", "_supper_id" "uuid", "_supper_date" "date", "_starts_at" timestamp with time zone, "_host_party_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_reminder_claim"("_org_id" "uuid", "_supper_id" "uuid", "_supper_date" "date", "_starts_at" timestamp with time zone, "_host_party_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_reminder_passes_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_replies_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_replies_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_replies_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_reply_lock"("_supper_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_reply_lock"("_supper_id" "uuid") TO "authenticated";



GRANT ALL ON FUNCTION "public"."supper_rotation_dates_carry"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_carry"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_carry"() TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_rotation_dates_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_rotation_dates_replace"("_rotation_id" "uuid", "_starts_at" timestamp with time zone[]) TO "service_role";



GRANT ALL ON FUNCTION "public"."supper_rotations_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."supper_rotations_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_rotations_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_seat_signatures"("_rotation_id" "uuid", "_org_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_seat_signatures"("_rotation_id" "uuid", "_org_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_signup_window_open"("_rotation_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_signup_window_open"("_rotation_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_signup_window_open"("_rotation_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_tablemate_party_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_tablemate_party_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_tablemate_party_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."supper_tables_publish"("_rotation_id" "uuid", "_draft" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."suppers_guard"() TO "anon";
GRANT ALL ON FUNCTION "public"."suppers_guard"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."suppers_guard"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."team_chat_set"("_team_id" "uuid", "_on" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."team_member_requires_group_membership"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."team_member_requires_group_membership"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."team_moved_prunes_members"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."team_moved_prunes_members"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."team_permissions_hold_team"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."team_permissions_hold_team"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."teams_permission_team_guard"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."teams_permission_team_guard"() TO "service_role";



GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."touch_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."unlisted_household_ids"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unlisted_household_ids"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."unlisted_household_ids"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."unregister_push_device"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unregister_push_device"("p_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."unregister_push_device"("p_token" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."usage_count_record"("_pattern" "text", "_kind" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."usage_count_totals"("_org_id" "uuid", "_days" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."usage_counts_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."usage_counts_prune"("_org_id" "uuid", "_before" "date", "_limit" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."usage_page_patterns"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."usage_page_patterns"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."viewer_blocked"("_author" "uuid", "_viewer" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."about_page" TO "anon";
GRANT ALL ON TABLE "public"."about_page" TO "authenticated";
GRANT ALL ON TABLE "public"."about_page" TO "service_role";



GRANT ALL ON TABLE "public"."access_requests" TO "anon";
GRANT ALL ON TABLE "public"."access_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."access_requests" TO "service_role";



GRANT ALL ON TABLE "public"."announcement_comment_push_sends" TO "service_role";



GRANT ALL ON TABLE "public"."announcement_comments" TO "service_role";
GRANT SELECT,DELETE ON TABLE "public"."announcement_comments" TO "authenticated";



GRANT INSERT("announcement_id") ON TABLE "public"."announcement_comments" TO "authenticated";



GRANT INSERT("body"),UPDATE("body") ON TABLE "public"."announcement_comments" TO "authenticated";



GRANT ALL ON TABLE "public"."announcement_push_sends" TO "service_role";



GRANT ALL ON TABLE "public"."announcement_reactions" TO "service_role";
GRANT SELECT,DELETE ON TABLE "public"."announcement_reactions" TO "authenticated";



GRANT INSERT("announcement_id") ON TABLE "public"."announcement_reactions" TO "authenticated";



GRANT INSERT("emoji") ON TABLE "public"."announcement_reactions" TO "authenticated";



GRANT ALL ON TABLE "public"."announcements" TO "anon";
GRANT ALL ON TABLE "public"."announcements" TO "authenticated";
GRANT ALL ON TABLE "public"."announcements" TO "service_role";



GRANT ALL ON TABLE "public"."blocked_people" TO "service_role";
GRANT SELECT,DELETE ON TABLE "public"."blocked_people" TO "authenticated";



GRANT INSERT("blocker_id") ON TABLE "public"."blocked_people" TO "authenticated";



GRANT INSERT("blocked_id") ON TABLE "public"."blocked_people" TO "authenticated";



GRANT ALL ON TABLE "public"."calendar_subscription_tokens" TO "anon";
GRANT ALL ON TABLE "public"."calendar_subscription_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."calendar_subscription_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."class_teachers" TO "anon";
GRANT ALL ON TABLE "public"."class_teachers" TO "authenticated";
GRANT ALL ON TABLE "public"."class_teachers" TO "service_role";



GRANT ALL ON TABLE "public"."conversation_members" TO "service_role";
GRANT SELECT ON TABLE "public"."conversation_members" TO "authenticated";



GRANT INSERT("conversation_id") ON TABLE "public"."conversation_members" TO "authenticated";



GRANT INSERT("profile_id") ON TABLE "public"."conversation_members" TO "authenticated";



GRANT INSERT("last_read_seq"),UPDATE("last_read_seq") ON TABLE "public"."conversation_members" TO "authenticated";



GRANT INSERT("muted"),UPDATE("muted") ON TABLE "public"."conversation_members" TO "authenticated";



GRANT ALL ON TABLE "public"."conversation_pending_changes" TO "service_role";
GRANT SELECT ON TABLE "public"."conversation_pending_changes" TO "authenticated";



GRANT ALL ON TABLE "public"."conversations" TO "service_role";
GRANT SELECT ON TABLE "public"."conversations" TO "authenticated";



GRANT ALL ON TABLE "public"."devices" TO "service_role";
GRANT SELECT ON TABLE "public"."devices" TO "authenticated";



GRANT ALL ON TABLE "public"."event_answer_counts" TO "service_role";
GRANT SELECT ON TABLE "public"."event_answer_counts" TO "authenticated";



GRANT ALL ON TABLE "public"."event_calendars" TO "anon";
GRANT ALL ON TABLE "public"."event_calendars" TO "authenticated";
GRANT ALL ON TABLE "public"."event_calendars" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN ON TABLE "public"."event_hosts" TO "authenticated";
GRANT ALL ON TABLE "public"."event_hosts" TO "service_role";



GRANT ALL ON TABLE "public"."event_reminder_passes" TO "service_role";



GRANT ALL ON TABLE "public"."event_reminder_sends" TO "service_role";



GRANT ALL ON TABLE "public"."events" TO "anon";
GRANT ALL ON TABLE "public"."events" TO "authenticated";
GRANT ALL ON TABLE "public"."events" TO "service_role";



GRANT ALL ON TABLE "public"."family_units" TO "anon";
GRANT ALL ON TABLE "public"."family_units" TO "authenticated";
GRANT ALL ON TABLE "public"."family_units" TO "service_role";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."profiles" TO "anon";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN,UPDATE ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("id") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("role") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("role") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phone") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phone") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("bio") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("bio") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("approved_at") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("approved_at") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("approved_by") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("approved_by") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("created_at") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("first_name") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("first_name") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("last_name") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("last_name") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("preferred_name") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("preferred_name") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("avatar_url") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("avatar_url") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phone_mobile") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phone_mobile") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phone_home") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phone_home") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phone_work") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phone_work") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("address_line1") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("address_line1") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("address_line2") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("address_line2") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("city") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("city") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("state") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("state") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("postal_code") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("postal_code") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("birth_month") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("birth_month") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("birth_day") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("birth_day") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("birth_year") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("birth_year") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("anniversary") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("anniversary") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("occupation") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("occupation") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("employer") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("employer") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("family_id") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("family_id") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("is_unlisted") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("is_unlisted") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("hide_email") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("hide_email") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("updated_at") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("relationship") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("relationship") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("setup_completed") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("setup_completed") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("email_announcements") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("email_announcements") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("org_id") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("org_id") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("email_event_reminders") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("email_event_reminders") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("email_supper_club") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("email_supper_club") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("gender") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("gender") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("title") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("title") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("suffix") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("suffix") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("has_login") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("has_login") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("email_group_announcements") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("email_group_announcements") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phonetic_first_name") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phonetic_first_name") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("phonetic_last_name") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("phonetic_last_name") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("work_email") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("work_email") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("website_url") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("website_url") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("website_kind") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("website_kind") ON TABLE "public"."profiles" TO "authenticated";



GRANT SELECT("social_profiles") ON TABLE "public"."profiles" TO "anon";
GRANT SELECT("social_profiles") ON TABLE "public"."profiles" TO "authenticated";



GRANT ALL ON TABLE "public"."families_directory" TO "anon";
GRANT ALL ON TABLE "public"."families_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."families_directory" TO "service_role";



GRANT ALL ON TABLE "public"."families_directory_full" TO "anon";
GRANT ALL ON TABLE "public"."families_directory_full" TO "authenticated";
GRANT ALL ON TABLE "public"."families_directory_full" TO "service_role";



GRANT ALL ON TABLE "public"."family_invites" TO "anon";
GRANT ALL ON TABLE "public"."family_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."family_invites" TO "service_role";



GRANT ALL ON TABLE "public"."family_members" TO "anon";
GRANT ALL ON TABLE "public"."family_members" TO "authenticated";
GRANT ALL ON TABLE "public"."family_members" TO "service_role";



GRANT ALL ON TABLE "public"."feedback" TO "anon";
GRANT ALL ON TABLE "public"."feedback" TO "authenticated";
GRANT ALL ON TABLE "public"."feedback" TO "service_role";



GRANT ALL ON TABLE "public"."giving_fund_methods" TO "anon";
GRANT ALL ON TABLE "public"."giving_fund_methods" TO "authenticated";
GRANT ALL ON TABLE "public"."giving_fund_methods" TO "service_role";



GRANT ALL ON TABLE "public"."giving_funds" TO "anon";
GRANT ALL ON TABLE "public"."giving_funds" TO "authenticated";
GRANT ALL ON TABLE "public"."giving_funds" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_invite_uses" TO "authenticated";
GRANT ALL ON TABLE "public"."group_invite_uses" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_invites" TO "authenticated";
GRANT ALL ON TABLE "public"."group_invites" TO "service_role";



GRANT UPDATE("revoked_at") ON TABLE "public"."group_invites" TO "authenticated";



GRANT UPDATE("requires_approval") ON TABLE "public"."group_invites" TO "authenticated";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_join_requests" TO "anon";
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_join_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."group_join_requests" TO "service_role";



GRANT ALL ON TABLE "public"."group_labels" TO "anon";
GRANT ALL ON TABLE "public"."group_labels" TO "authenticated";
GRANT ALL ON TABLE "public"."group_labels" TO "service_role";



GRANT ALL ON TABLE "public"."group_member_labels" TO "anon";
GRANT ALL ON TABLE "public"."group_member_labels" TO "authenticated";
GRANT ALL ON TABLE "public"."group_member_labels" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN ON TABLE "public"."group_member_permissions" TO "authenticated";
GRANT ALL ON TABLE "public"."group_member_permissions" TO "service_role";



GRANT ALL ON TABLE "public"."group_members" TO "anon";
GRANT ALL ON TABLE "public"."group_members" TO "authenticated";
GRANT ALL ON TABLE "public"."group_members" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_requests" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."group_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."group_requests" TO "service_role";



GRANT UPDATE("status") ON TABLE "public"."group_requests" TO "authenticated";



GRANT UPDATE("reviewed_by") ON TABLE "public"."group_requests" TO "authenticated";



GRANT UPDATE("reviewed_at") ON TABLE "public"."group_requests" TO "authenticated";



GRANT ALL ON TABLE "public"."group_settings" TO "anon";
GRANT ALL ON TABLE "public"."group_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."group_settings" TO "service_role";



GRANT ALL ON TABLE "public"."groups" TO "anon";
GRANT ALL ON TABLE "public"."groups" TO "authenticated";
GRANT ALL ON TABLE "public"."groups" TO "service_role";



GRANT ALL ON TABLE "public"."key_packages" TO "service_role";



GRANT ALL ON TABLE "public"."lecture_series" TO "anon";
GRANT ALL ON TABLE "public"."lecture_series" TO "authenticated";
GRANT ALL ON TABLE "public"."lecture_series" TO "service_role";



GRANT ALL ON TABLE "public"."lectures" TO "anon";
GRANT ALL ON TABLE "public"."lectures" TO "authenticated";
GRANT ALL ON TABLE "public"."lectures" TO "service_role";



GRANT ALL ON TABLE "public"."member_without_account_adds" TO "service_role";
GRANT SELECT,INSERT,DELETE ON TABLE "public"."member_without_account_adds" TO "authenticated";



GRANT ALL ON TABLE "public"."message_removals" TO "service_role";
GRANT SELECT ON TABLE "public"."message_removals" TO "authenticated";



GRANT ALL ON TABLE "public"."messages_backup_tries" TO "service_role";



GRANT ALL ON TABLE "public"."messages_backups" TO "service_role";
GRANT DELETE ON TABLE "public"."messages_backups" TO "authenticated";



GRANT SELECT("profile_id"),INSERT("profile_id") ON TABLE "public"."messages_backups" TO "authenticated";



GRANT SELECT("org_id") ON TABLE "public"."messages_backups" TO "authenticated";



GRANT SELECT("key_id"),INSERT("key_id"),UPDATE("key_id") ON TABLE "public"."messages_backups" TO "authenticated";



GRANT INSERT("ciphertext"),UPDATE("ciphertext") ON TABLE "public"."messages_backups" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."messages_backups" TO "authenticated";



GRANT ALL ON TABLE "public"."mls_message_senders" TO "service_role";



GRANT ALL ON TABLE "public"."mls_messages" TO "service_role";
GRANT SELECT ON TABLE "public"."mls_messages" TO "authenticated";



GRANT ALL ON TABLE "public"."org_domain_worker_events" TO "service_role";



GRANT ALL ON TABLE "public"."org_domains" TO "service_role";
GRANT SELECT,DELETE ON TABLE "public"."org_domains" TO "authenticated";



GRANT INSERT("domain") ON TABLE "public"."org_domains" TO "authenticated";



GRANT ALL ON TABLE "public"."org_email_limits" TO "service_role";



GRANT ALL ON TABLE "public"."org_email_usage" TO "service_role";



GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."organizations" TO "anon";
GRANT INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."organizations" TO "authenticated";
GRANT ALL ON TABLE "public"."organizations" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."organizations" TO "authenticated";
GRANT SELECT("id") ON TABLE "public"."organizations" TO "anon";



GRANT SELECT("name") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("branding") ON TABLE "public"."organizations" TO "authenticated";
GRANT SELECT("branding") ON TABLE "public"."organizations" TO "anon";



GRANT SELECT("directory_visibility"),UPDATE("directory_visibility") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("group_creation_policy"),UPDATE("group_creation_policy") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("group_discovery"),UPDATE("group_discovery") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("timezone"),UPDATE("timezone") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("prayer_request_retention_months"),UPDATE("prayer_request_retention_months") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("invite_link_policy"),UPDATE("invite_link_policy") ON TABLE "public"."organizations" TO "authenticated";



GRANT SELECT("messages_enabled"),UPDATE("messages_enabled") ON TABLE "public"."organizations" TO "authenticated";



GRANT ALL ON TABLE "public"."platform_admins" TO "anon";
GRANT ALL ON TABLE "public"."platform_admins" TO "authenticated";
GRANT ALL ON TABLE "public"."platform_admins" TO "service_role";



GRANT ALL ON TABLE "public"."prayer_comments" TO "service_role";
GRANT SELECT ON TABLE "public"."prayer_comments" TO "authenticated";



GRANT MAINTAIN ON TABLE "public"."prayer_requests" TO "anon";
GRANT MAINTAIN ON TABLE "public"."prayer_requests" TO "authenticated";
GRANT ALL ON TABLE "public"."prayer_requests" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("id") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("body") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("body") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("is_anonymous") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("is_anonymous") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("is_answered") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("is_answered") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("created_at") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("updated_at") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("updated_at") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("org_id") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("org_id") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("group_id") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("group_id") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("body_ciphertext") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("body_ciphertext") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("author_hash") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("author_hash") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("audience") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("audience") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT SELECT("prayer_team_id") ON TABLE "public"."prayer_requests" TO "anon";
GRANT SELECT("prayer_team_id") ON TABLE "public"."prayer_requests" TO "authenticated";



GRANT ALL ON TABLE "public"."prayer_responses" TO "anon";
GRANT ALL ON TABLE "public"."prayer_responses" TO "authenticated";
GRANT ALL ON TABLE "public"."prayer_responses" TO "service_role";



GRANT ALL ON TABLE "public"."prayer_wall" TO "anon";
GRANT ALL ON TABLE "public"."prayer_wall" TO "authenticated";
GRANT ALL ON TABLE "public"."prayer_wall" TO "service_role";



GRANT ALL ON TABLE "public"."profiles_directory" TO "anon";
GRANT ALL ON TABLE "public"."profiles_directory" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles_directory" TO "service_role";



GRANT ALL ON TABLE "public"."push_devices" TO "service_role";
GRANT SELECT ON TABLE "public"."push_devices" TO "authenticated";



GRANT UPDATE("event_reminders") ON TABLE "public"."push_devices" TO "authenticated";



GRANT UPDATE("announcements") ON TABLE "public"."push_devices" TO "authenticated";



GRANT UPDATE("messages") ON TABLE "public"."push_devices" TO "authenticated";



GRANT ALL ON TABLE "public"."queued_emails" TO "service_role";



GRANT ALL ON TABLE "public"."records_child_suggestions" TO "service_role";



GRANT SELECT("id") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("org_id") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("family_id") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("state") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("first_name") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("last_name") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("birth_month") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("birth_day") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("graduation_year") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT SELECT("created_at") ON TABLE "public"."records_child_suggestions" TO "authenticated";



GRANT ALL ON TABLE "public"."records_connections" TO "service_role";



GRANT ALL ON TABLE "public"."records_field_settings" TO "service_role";
GRANT SELECT ON TABLE "public"."records_field_settings" TO "authenticated";



GRANT ALL ON TABLE "public"."records_field_values" TO "service_role";
GRANT SELECT ON TABLE "public"."records_field_values" TO "authenticated";



GRANT ALL ON TABLE "public"."records_household_anniversary" TO "service_role";



GRANT SELECT("org_id") ON TABLE "public"."records_household_anniversary" TO "authenticated";



GRANT SELECT("family_id") ON TABLE "public"."records_household_anniversary" TO "authenticated";



GRANT SELECT("state") ON TABLE "public"."records_household_anniversary" TO "authenticated";



GRANT SELECT("church_value") ON TABLE "public"."records_household_anniversary" TO "authenticated";



GRANT ALL ON TABLE "public"."records_household_links" TO "service_role";



GRANT ALL ON TABLE "public"."records_household_suggestions" TO "service_role";



GRANT ALL ON TABLE "public"."records_household_values" TO "service_role";



GRANT SELECT("org_id") ON TABLE "public"."records_household_values" TO "authenticated";



GRANT SELECT("family_id") ON TABLE "public"."records_household_values" TO "authenticated";



GRANT SELECT("field") ON TABLE "public"."records_household_values" TO "authenticated";



GRANT SELECT("state") ON TABLE "public"."records_household_values" TO "authenticated";



GRANT SELECT("church_value") ON TABLE "public"."records_household_values" TO "authenticated";



GRANT ALL ON TABLE "public"."records_intake_requests" TO "service_role";



GRANT ALL ON TABLE "public"."records_intake_settings" TO "service_role";



GRANT ALL ON TABLE "public"."records_org_settings" TO "service_role";



GRANT SELECT("org_id") ON TABLE "public"."records_org_settings" TO "authenticated";



GRANT SELECT("suggest_children") ON TABLE "public"."records_org_settings" TO "authenticated";



GRANT ALL ON TABLE "public"."records_pending_household_clears" TO "service_role";



GRANT ALL ON TABLE "public"."records_pending_person_clears" TO "service_role";



GRANT ALL ON TABLE "public"."records_person_links" TO "service_role";



GRANT ALL ON TABLE "public"."records_person_state" TO "service_role";



GRANT SELECT("org_id") ON TABLE "public"."records_person_state" TO "authenticated";



GRANT SELECT("profile_id") ON TABLE "public"."records_person_state" TO "authenticated";



GRANT SELECT("notice_filled_at") ON TABLE "public"."records_person_state" TO "authenticated";



GRANT SELECT("notice_seen_at"),UPDATE("notice_seen_at") ON TABLE "public"."records_person_state" TO "authenticated";



GRANT ALL ON TABLE "public"."records_refresh_state" TO "service_role";



GRANT ALL ON TABLE "public"."removed_device_sends" TO "service_role";



GRANT ALL ON TABLE "public"."reported_message_context" TO "service_role";
GRANT SELECT ON TABLE "public"."reported_message_context" TO "authenticated";



GRANT ALL ON TABLE "public"."reported_messages" TO "service_role";
GRANT SELECT ON TABLE "public"."reported_messages" TO "authenticated";



GRANT ALL ON TABLE "public"."role_changes" TO "service_role";
GRANT SELECT ON TABLE "public"."role_changes" TO "authenticated";



GRANT ALL ON TABLE "public"."rsvps" TO "anon";
GRANT ALL ON TABLE "public"."rsvps" TO "authenticated";
GRANT ALL ON TABLE "public"."rsvps" TO "service_role";



GRANT ALL ON TABLE "public"."serving_broadcasts" TO "anon";
GRANT ALL ON TABLE "public"."serving_broadcasts" TO "authenticated";
GRANT ALL ON TABLE "public"."serving_broadcasts" TO "service_role";



GRANT ALL ON TABLE "public"."serving_reminder_passes" TO "service_role";



GRANT ALL ON TABLE "public"."serving_reminder_sends" TO "service_role";



GRANT ALL ON TABLE "public"."serving_signup_attendees" TO "anon";
GRANT ALL ON TABLE "public"."serving_signup_attendees" TO "authenticated";
GRANT ALL ON TABLE "public"."serving_signup_attendees" TO "service_role";



GRANT ALL ON TABLE "public"."serving_signups" TO "anon";
GRANT ALL ON TABLE "public"."serving_signups" TO "authenticated";
GRANT ALL ON TABLE "public"."serving_signups" TO "service_role";



GRANT ALL ON TABLE "public"."serving_team_settings" TO "anon";
GRANT ALL ON TABLE "public"."serving_team_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."serving_team_settings" TO "service_role";



GRANT ALL ON TABLE "public"."site_settings" TO "anon";
GRANT ALL ON TABLE "public"."site_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."site_settings" TO "service_role";



GRANT ALL ON TABLE "public"."storage_cleanup_pending" TO "service_role";



GRANT ALL ON TABLE "public"."supper_contributions" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_contributions" TO "service_role";



GRANT ALL ON TABLE "public"."supper_drafts" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_drafts" TO "service_role";



GRANT ALL ON TABLE "public"."supper_feed_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_feed_tokens" TO "service_role";



GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."supper_parties" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_parties" TO "service_role";



GRANT UPDATE("status") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("can_host") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("seats") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("preferred_rotation_date_id") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("kids_welcome") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("access_notes") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT UPDATE("pets") ON TABLE "public"."supper_parties" TO "authenticated";



GRANT ALL ON TABLE "public"."supper_party_addresses" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_party_addresses" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."supper_party_members" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_party_members" TO "service_role";



GRANT ALL ON TABLE "public"."supper_party_notes" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_party_notes" TO "service_role";



GRANT ALL ON TABLE "public"."supper_party_unavailable_dates" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_party_unavailable_dates" TO "service_role";



GRANT ALL ON TABLE "public"."supper_reminder_passes" TO "service_role";



GRANT ALL ON TABLE "public"."supper_reminder_sends" TO "service_role";



GRANT ALL ON TABLE "public"."supper_replies" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_replies" TO "service_role";



GRANT ALL ON TABLE "public"."supper_rotation_dates" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_rotation_dates" TO "service_role";



GRANT ALL ON TABLE "public"."supper_rotations" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_rotations" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."supper_seats" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_seats" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."supper_tables" TO "authenticated";
GRANT ALL ON TABLE "public"."supper_tables" TO "service_role";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."suppers" TO "authenticated";
GRANT ALL ON TABLE "public"."suppers" TO "service_role";



GRANT UPDATE("starts_at") ON TABLE "public"."suppers" TO "authenticated";



GRANT UPDATE("host_party_id") ON TABLE "public"."suppers" TO "authenticated";



GRANT UPDATE("host_unavailable") ON TABLE "public"."suppers" TO "authenticated";



GRANT UPDATE("length_minutes") ON TABLE "public"."suppers" TO "authenticated";



GRANT ALL ON TABLE "public"."team_members" TO "anon";
GRANT ALL ON TABLE "public"."team_members" TO "authenticated";
GRANT ALL ON TABLE "public"."team_members" TO "service_role";



GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,MAINTAIN ON TABLE "public"."team_permissions" TO "authenticated";
GRANT ALL ON TABLE "public"."team_permissions" TO "service_role";



GRANT ALL ON TABLE "public"."teams" TO "anon";
GRANT ALL ON TABLE "public"."teams" TO "authenticated";
GRANT ALL ON TABLE "public"."teams" TO "service_role";



GRANT ALL ON TABLE "public"."usage_counts" TO "service_role";
GRANT SELECT ON TABLE "public"."usage_counts" TO "authenticated";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







