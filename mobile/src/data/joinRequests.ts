import type { SupabaseClient } from "@supabase/supabase-js";

import { logWarn } from "@/log";

import type { Viewer } from "./types";

/**
 * How many requests to join the group are waiting, as row-level security
 * shows them to the viewer: church admins and holders of the group's Members
 * permission see every one, a requester only their own. Null when the
 * count couldn't be read: the number is a hint beside a row, never a reason to
 * fail the page.
 */
export async function waitingJoinRequests(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<number | null> {
  const { count, error } = await client
    .from("group_join_requests")
    .select("id", { count: "exact", head: true })
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("status", "pending");
  if (error || typeof count !== "number") {
    logWarn("Join request count failed", error, { route: "/g/[groupId]/group", step: "group_join_requests" });
    return null;
  }
  return count;
}
