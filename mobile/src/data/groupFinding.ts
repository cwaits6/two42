import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { failureMessage } from "@/shared/errorCopy";
import {
  creationActionFor,
  groupCreationErrorMessage,
  parseGroupCreationPolicy,
  type CreationAction,
} from "@/shared/groupCreation";
import { joinErrorMessage, toDiscoverableGroup, type DiscoverableGroup } from "@/shared/joining";
import { displayName } from "@/shared/names";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts } from "./backend";
import type { Viewer } from "./types";

const ROUTE = "/find-a-group";
const READ_PAGE = 500;

/** A group the member asked their church for, still waiting on a church admin. */
export type PendingGroupRequest = { id: string; name: string };

export type GroupFinding = {
  /** The church lists groups a member may find. When it doesn't, `groups` is empty. */
  discoveryOn: boolean;
  /** The button the church's setting gives this member, or null when only church admins add groups. */
  creation: CreationAction | null;
  groups: DiscoverableGroup[];
  pendingRequests: PendingGroupRequest[];
} & PartRead;

/** `joined` puts the member in the group at once; `requested` waits on its leader. */
export type JoinResult = { ok: true; outcome: "joined" | "requested" } | { ok: false; message: string };

/** `viewerIsLeader` is false when a church admin named someone else as leader: the admin is not in the group. */
export type GroupAdded = { ok: true; groupId: string; viewerIsLeader: boolean } | { ok: false; message: string };

/** `closed` marks a church that stopped taking requests, so the form closes and the screen reads the setting again. */
export type GroupRequested =
  | { ok: true; request: PendingGroupRequest }
  | { ok: false; message: string; closed?: true };

export type NewGroup = { name: string; description: string | null };

/** Someone a church admin may name as a new group's leader. */
export type LeaderChoice = { id: string; name: string };

function fail(what: string, error: unknown, step: string): never {
  throw new ReadError(logError(what, error, { route: ROUTE, step }), error);
}

/**
 * What Find a group shows: the church's two group settings, the groups the member may find, and the
 * groups they asked for. discoverable_groups() and the group_requests policy decide what comes back.
 */
export async function findAGroup(client: SupabaseClient, viewer: Viewer): Promise<GroupFinding> {
  const { data: org, error: orgError } = await client
    .from("organizations")
    .select("group_discovery, group_creation_policy")
    .eq("id", viewer.orgId)
    .maybeSingle();
  if (orgError || !org) fail("Group settings read failed", orgError ?? { code: "no_rows" }, "organizations");
  const discoveryOn = org.group_discovery === true;
  const creation = creationActionFor(parseGroupCreationPolicy(org.group_creation_policy), viewer.role === "admin");

  let groups: DiscoverableGroup[] = [];
  if (discoveryOn) {
    const { data, error } = await client.rpc("discoverable_groups");
    if (error) fail("Groups read failed", error, "discoverable_groups");
    groups = ((data ?? []) as Parameters<typeof toDiscoverableGroup>[0][]).map(toDiscoverableGroup);
  }

  let unread: PartRead = {};
  let pendingRequests: PendingGroupRequest[] = [];
  // Read whatever the church's setting is now, so a request sent before it changed stays in view.
  // A church admin reviews requests on Requests and files none.
  if (viewer.role !== "admin") {
    const { data, error } = await client
      .from("group_requests")
      .select("id, name")
      .eq("org_id", viewer.orgId)
      .eq("requested_by", viewer.userId)
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    // The list is a reminder; the page still works without it.
    if (error) {
      logWarn("Group requests read failed", error, { route: ROUTE, step: "group_requests" });
      unread = unreadParts([error, "pendingRequests"]);
    } else pendingRequests = (data ?? []) as PendingGroupRequest[];
  }

  return { discoveryOn, creation, groups, pendingRequests, ...unread };
}

/** join_group() decides whether the member joins or files a request to join. */
export async function joinGroup(client: SupabaseClient, groupId: string): Promise<JoinResult> {
  const { data, error } = await client.rpc("join_group", { _group_id: groupId });
  if (error) {
    logError("Group join failed", error, { route: ROUTE, step: "join_group", ids: { group: groupId } });
    return { ok: false, message: joinErrorMessage(error.code) };
  }
  return { ok: true, outcome: data === "joined" ? "joined" : "requested" };
}

/** `leaderId` is sent for a church admin only; group_create() refuses it from anyone else. */
export async function addGroup(
  client: SupabaseClient,
  viewer: Viewer,
  group: NewGroup,
  leaderId: string | null,
): Promise<GroupAdded> {
  const leader = viewer.role === "admin" && leaderId ? leaderId : null;
  const { data, error } = await client.rpc("group_create", {
    _name: group.name,
    ...(group.description ? { _description: group.description } : {}),
    ...(leader ? { _leader_id: leader } : {}),
  });
  if (error || typeof data !== "string" || !data) {
    logError("Group add failed", error ?? { code: "no_id" }, { route: ROUTE, step: "group_create" });
    return { ok: false, message: groupCreationErrorMessage(error?.code) };
  }
  return { ok: true, groupId: data, viewerIsLeader: !leader || leader === viewer.userId };
}

export async function requestGroup(client: SupabaseClient, viewer: Viewer, group: NewGroup): Promise<GroupRequested> {
  const { data, error } = await client
    .from("group_requests")
    .insert({ org_id: viewer.orgId, requested_by: viewer.userId, name: group.name, description: group.description })
    .select("id, name");
  const row = (data as PendingGroupRequest[] | null)?.[0];
  if (!error && row) return { ok: true, request: { id: row.id, name: row.name } };
  logError("Group request failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "group_requests" });
  if (error?.code === "42501") return { ok: false, message: "Your church no longer takes group requests.", closed: true };
  if (error?.code === "23505") return { ok: false, message: "You already asked for a group with this name." };
  return { ok: false, message: failureMessage("send the request") };
}

/** Everyone approved in the church, by last name. Only a church admin's read returns the whole church. */
export async function leaderChoices(client: SupabaseClient, viewer: Viewer): Promise<LeaderChoice[]> {
  if (viewer.role !== "admin") return [];
  const rows: ({ id: string } & Parameters<typeof displayName>[0])[] = [];
  // Paged so the server's row limit never drops anyone from the picker; id keeps the pages stable.
  for (let from = 0; ; from += READ_PAGE) {
    const { data, error } = await client
      .from("profiles")
      .select("id, first_name, last_name, preferred_name, suffix")
      .eq("org_id", viewer.orgId)
      .neq("role", "pending")
      .order("last_name", { ascending: true })
      .order("first_name", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + READ_PAGE - 1);
    if (error) fail("Member list read failed", error, "profiles");
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < READ_PAGE) break;
  }
  return rows.map((person) => ({ id: person.id, name: displayName(person) }));
}
