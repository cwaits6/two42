import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { failureMessage } from "@/shared/errorCopy";

import { ReadError, type WriteResult } from "./backend";
import type { AnnouncementChange, AnnouncementInput, ManagedAnnouncement, Viewer } from "./types";

const ROUTE = "/g/[groupId]/announcements";
const COLUMNS = "id, group_id, title, content, is_published, published_at, created_at";

/** The web page's Drafts and scheduled list: not yet published, or published for a later time. */
export async function readUnpublishedAnnouncements(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  now: Date = new Date(),
): Promise<ManagedAnnouncement[]> {
  const { data, error } = await client
    .from("announcements")
    .select(COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .or(`is_published.eq.false,published_at.gt.${now.toISOString()}`)
    .order("created_at", { ascending: false });
  if (error) throw new ReadError(logError("Unpublished announcements read failed", error, { route: ROUTE, step: "announcements" }));
  return (data ?? []) as ManagedAnnouncement[];
}

export async function readManagedAnnouncement(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
): Promise<ManagedAnnouncement | null> {
  const { data, error } = await client
    .from("announcements")
    .select(COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    throw new ReadError(
      logError("Announcement read failed", error, { route: `${ROUTE}/[id]/edit`, step: "announcements" }),
    );
  }
  return (data as ManagedAnnouncement | null) ?? null;
}

function failed(what: string, action: string, step: string, error: unknown): WriteResult {
  logError(what, error, { route: ROUTE, step });
  return { ok: false, message: failureMessage(action) };
}

/** The org comes from the column's default, the signed-in member's own org, as it does for the web form. */
export async function addAnnouncement(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  input: AnnouncementInput,
): Promise<WriteResult> {
  try {
    const { error } = await client.from("announcements").insert({
      group_id: groupId,
      title: input.title,
      content: input.content,
      author_id: viewer.userId,
      is_published: input.is_published,
      published_at: input.published_at,
    });
    if (error) return failed("Announcement add failed", "add the announcement", "announcements_insert", error);
    return { ok: true };
  } catch (error) {
    return failed("Announcement add failed", "add the announcement", "announcements_insert", error);
  }
}

export async function saveAnnouncement(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
  input: AnnouncementChange,
): Promise<WriteResult> {
  try {
    const { data, error } = await client
      .from("announcements")
      .update({
        title: input.title,
        ...(input.content !== undefined ? { content: input.content } : {}),
        is_published: input.is_published,
        published_at: input.published_at,
      })
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    // A write the row-level security policy filters out matches no rows and reports no error.
    if (error || !data?.length) {
      return failed("Announcement save failed", "save the announcement", "announcements_update", error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Announcement save failed", "save the announcement", "announcements_update", error);
  }
}

export async function deleteAnnouncement(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  id: string,
): Promise<WriteResult> {
  try {
    const { data, error } = await client
      .from("announcements")
      .delete()
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", id)
      .select("id");
    if (error || !data?.length) {
      return failed("Announcement delete failed", "delete the announcement", "announcements_delete", error ?? { code: "no_rows" });
    }
    return { ok: true };
  } catch (error) {
    return failed("Announcement delete failed", "delete the announcement", "announcements_delete", error);
  }
}
