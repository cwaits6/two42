import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { ADD_FAILED, byLastName, REMOVE_FAILED, type CoHost, type EventHosts, type HostPerson } from "@/shared/coHosts";
import { fetchAll } from "@/shared/fetchAll";
import { STORED_MEMBER_ROLES } from "@/shared/roles";

import { ReadError, type WriteResult } from "./backend";
import { fetchHiddenPeople, fillPeople, fillPerson, hiddenById, inGroup } from "./hiddenPeople";
import type { Viewer } from "./types";

const ROUTE = "/g/[groupId]/calendar/[id]";
const EDIT_ROUTE = "/g/[groupId]/calendar/[id]/edit";
const HOST_COLUMNS = "id, first_name, last_name, preferred_name, suffix, avatar_url";
const UNIQUE_VIOLATION = "23505";

/** `canEdit` covers the event's host tools; `canDelete` its dates and its co-hosts too. */
export type EventAccess = { canEdit: boolean; canDelete: boolean };

/** An event's hosts. `eventId` is always the event itself or its series, never one date of it. */
export type EventHostsBackend = {
  /** Throws ReadError when they couldn't be read. */
  eventHosts(viewer: Viewer, groupId: string, eventId: string): Promise<EventHosts>;
  /** What someone without Manage calendar may do to the event; throws ReadError when it couldn't be checked. */
  eventAccess(viewer: Viewer, groupId: string, eventId: string): Promise<EventAccess>;
  /** The group's approved members, by last name. */
  coHostCandidates(viewer: Viewer, groupId: string): Promise<HostPerson[]>;
  addCoHost(viewer: Viewer, groupId: string, eventId: string, profileId: string): Promise<WriteResult>;
  removeCoHost(viewer: Viewer, groupId: string, eventId: string, profileId: string): Promise<WriteResult>;
};

export async function readEventHosts(client: SupabaseClient, viewer: Viewer, groupId: string, eventId: string): Promise<EventHosts> {
  const [{ data, error }, hiddenPeople] = await Promise.all([
    client
      .from("events")
      .select(
        `created_by, show_maker_as_host, maker:profiles!events_created_by_fkey(${HOST_COLUMNS}), event_hosts(profile_id, person:profiles!event_hosts_profile_fkey(${HOST_COLUMNS}))`,
      )
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", eventId)
      .order("created_at", { referencedTable: "event_hosts" })
      .order("profile_id", { referencedTable: "event_hosts" })
      .maybeSingle(),
    fetchHiddenPeople(client),
  ]);
  if (error || !data) {
    throw new ReadError(logError("Event hosts read failed", error ?? { code: "no_rows" }, { route: ROUTE, step: "event_hosts" }), error ?? { code: "no_rows" });
  }
  if (hiddenPeople.error) {
    throw new ReadError(logError("Event hosts read failed", hiddenPeople.error, { route: ROUTE, step: "hidden_group_people" }), hiddenPeople.error);
  }
  const hidden = hiddenById(hiddenPeople.data);
  const row = data as unknown as {
    created_by: string | null;
    show_maker_as_host: boolean | null;
    maker: HostPerson | null;
    event_hosts: { profile_id: string; person: HostPerson | null }[];
  };
  return {
    maker: row.created_by ? { id: row.created_by, person: fillPerson(row.maker, row.created_by, hidden) } : null,
    makerShown: row.show_maker_as_host ?? true,
    coHosts: row.event_hosts.map((h): CoHost => ({ id: h.profile_id, person: fillPerson(h.person, h.profile_id, hidden) })),
  };
}

export async function readEventAccess(client: SupabaseClient, eventId: string): Promise<EventAccess> {
  const [edit, remove] = await Promise.all([
    client.rpc("can_manage_event", { _event_id: eventId }),
    client.rpc("can_delete_event", { _event_id: eventId }),
  ]);
  const error = edit.error ?? remove.error;
  if (error) throw new ReadError(logError("Event access check failed", error, { route: ROUTE, step: "can_manage_event" }), error);
  return { canEdit: edit.data === true, canDelete: remove.data === true };
}

export async function coHostCandidates(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<HostPerson[]> {
  const [{ data, error }, hidden] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("group_members")
        .select(`profiles!inner(${HOST_COLUMNS}, role)`)
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .in("profiles.role", STORED_MEMBER_ROLES)
        .order("profile_id")
        .range(from, to),
    ),
    fetchHiddenPeople(client),
  ]);
  if (error) throw new ReadError(logError("Group members read failed", error, { route: EDIT_ROUTE, step: "group_members" }), error);
  if (hidden.error) throw new ReadError(logError("Group members read failed", hidden.error, { route: EDIT_ROUTE, step: "hidden_group_people" }), hidden.error);
  const read = ((data ?? []) as unknown as { profiles: HostPerson & { role?: string } }[]).map(
    ({ profiles: { role: _role, ...person } }) => person,
  );
  const here = inGroup(hidden.data, groupId);
  return fillPeople(
    read,
    here.map((p) => p.id),
    hiddenById(here),
  ).sort(byLastName);
}

export async function addCoHost(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  profileId: string,
): Promise<WriteResult> {
  const { error } = await client
    .from("event_hosts")
    .insert({ org_id: viewer.orgId, event_id: eventId, group_id: groupId, profile_id: profileId });
  // Someone else added them first, which is what was asked for.
  if (!error || (error as { code?: string }).code === UNIQUE_VIOLATION) return { ok: true };
  logError("Co-host add failed", error, { route: EDIT_ROUTE, step: "event_hosts", ids: { event: eventId } });
  return { ok: false, message: ADD_FAILED };
}

export async function removeCoHost(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  eventId: string,
  profileId: string,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("event_hosts")
    .delete()
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("event_id", eventId)
    .eq("profile_id", profileId)
    .select("profile_id");
  // A delete that matched no row reports no error.
  if (!error && (data ?? []).length > 0) return { ok: true };
  logError("Co-host remove failed", error ?? { code: "no_rows" }, { route: EDIT_ROUTE, step: "event_hosts", ids: { event: eventId } });
  return { ok: false, message: REMOVE_FAILED };
}

export function createSupabaseEventHosts(client: SupabaseClient): EventHostsBackend {
  return {
    eventHosts: (viewer, groupId, eventId) => readEventHosts(client, viewer, groupId, eventId),
    eventAccess: (_viewer, _groupId, eventId) => readEventAccess(client, eventId),
    coHostCandidates: (viewer, groupId) => coHostCandidates(client, viewer, groupId),
    addCoHost: (viewer, groupId, eventId, profileId) => addCoHost(client, viewer, groupId, eventId, profileId),
    removeCoHost: (viewer, groupId, eventId, profileId) => removeCoHost(client, viewer, groupId, eventId, profileId),
  };
}
