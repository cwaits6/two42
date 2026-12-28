import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { isRotationStatus, isSupperFormat } from "@/shared/supperLabels";

import { ReadError } from "./backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "./hiddenPeople";
import { byIdChunks, loadPeople, loadRotationData, personOf } from "./supperReads";
import {
  LEADER_ROTATION_COLUMNS,
  type LeaderRotation,
  type LeaderRotationData,
  type RotationFormRead,
  type SupperRotationRead,
  type SupperTablesRead,
} from "./supperLeaderTypes";
import type { Person } from "./supperTypes";
import type { GroupMembership, Viewer } from "./types";

const ROUTE = "/g/[groupId]/group/supper-club/rotation";

type Result = { data: unknown; error: unknown };

function rows<T>(result: Result, step: string): T[] {
  if (result.error) throw new ReadError(logError("Supper club read failed", result.error, { route: ROUTE, step }), result.error);
  return (Array.isArray(result.data) ? result.data : []) as T[];
}

function known(read: (Omit<LeaderRotation, "status" | "format"> & { status: string; format: string })[]): LeaderRotation[] {
  return read.flatMap(({ status, format, ...row }) => {
    if (isSupperFormat(format) && isRotationStatus(status)) return [{ ...row, status, format }];
    logError("Supper club rotation has a format or status the app does not know", undefined, {
      route: ROUTE,
      ids: { rotation: row.id },
    });
    return [];
  });
}

export async function loadLeaderRotation(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  rotationId: string,
): Promise<LeaderRotation | null> {
  const read = rows<Omit<LeaderRotation, "status" | "format"> & { status: string; format: string }>(
    await client
      .from("supper_rotations")
      .select(LEADER_ROTATION_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("id", rotationId)
      .limit(1),
    "supper_rotations",
  );
  return known(read)[0] ?? null;
}

async function loadTables(client: SupabaseClient, viewer: Viewer, rotationId: string): Promise<LeaderRotationData["tables"]> {
  return rows(
    await fetchAll((from, to) =>
      client
        .from("supper_tables")
        .select("id, rotation_date_id, position")
        .eq("org_id", viewer.orgId)
        .eq("rotation_id", rotationId)
        .order("position")
        .order("id")
        .range(from, to),
    ),
    "supper_tables",
  );
}

type NameRow = Parameters<typeof personOf>[0] & { has_login: boolean | null };

/** The group's approved members who can sign in: signing up, replying and hosting all take a sign-in. */
async function loadGroupPeople(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<Person[]> {
  const members = rows<{ profile_id: string }>(
    await fetchAll((from, to) =>
      client
        .from("group_members")
        .select("profile_id")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .order("profile_id")
        .range(from, to),
    ),
    "group_members",
  );
  const ids = members.map((m) => m.profile_id);
  const [read, hidden] = await Promise.all([
    byIdChunks<NameRow>(ids, (chunk) =>
      client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix, family_id, role, has_login")
        .eq("org_id", viewer.orgId)
        .in("id", chunk),
    ),
    fetchHiddenPeople(client),
  ]);
  return fillPeople(read, ids, hiddenById(rows(hidden, "hidden_group_people")))
    .filter((p) => p.role !== "pending" && p.has_login !== false)
    .map(personOf)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function readSupperRotation(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  rotationId: string,
): Promise<SupperRotationRead> {
  const rotation = await loadLeaderRotation(client, viewer, group.groupId, rotationId);
  if (!rotation) return { rotation: null, data: null, partyPeople: [], groupPeople: [] };
  const [data, tables, groupPeople] = await Promise.all([
    loadRotationData(client, viewer, rotation.id),
    loadTables(client, viewer, rotation.id),
    loadGroupPeople(client, viewer, group.groupId),
  ]);
  // A party can hold a member without an account, whom the group's people leave out, so they are named on their own.
  const partyPeople = await loadPeople(
    client,
    viewer,
    data.members.map((m) => m.profile_id),
  );
  return { rotation, data: { ...data, tables }, partyPeople, groupPeople };
}

/**
 * The tables of the two rotations before this one, as each table's parties'
 * people, for the shuffle to keep tablemates apart. A rotation since deleted ends the chain.
 */
async function loadPastTables(client: SupabaseClient, viewer: Viewer, rotation: LeaderRotation): Promise<string[][][]> {
  const rotationIds: string[] = [];
  let previous = rotation.previous_rotation_id;
  while (previous && rotationIds.length < 2) {
    rotationIds.push(previous);
    const read = rows<{ previous_rotation_id: string | null }>(
      await client
        .from("supper_rotations")
        .select("previous_rotation_id")
        .eq("org_id", viewer.orgId)
        .eq("id", previous)
        .limit(1),
      "supper_rotations_previous",
    );
    previous = read[0]?.previous_rotation_id ?? null;
  }
  if (rotationIds.length === 0) return [];
  const [seats, members] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("supper_seats")
        .select("table_id, party_id")
        .eq("org_id", viewer.orgId)
        .in("rotation_id", rotationIds)
        .order("table_id")
        .order("party_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("supper_party_members")
        .select("party_id, profile_id")
        .eq("org_id", viewer.orgId)
        .in("rotation_id", rotationIds)
        .order("party_id")
        .order("profile_id")
        .range(from, to),
    ),
  ]);
  const partyPeople = new Map<string, string[]>();
  for (const m of rows<{ party_id: string; profile_id: string }>(members, "supper_party_members_past")) {
    partyPeople.set(m.party_id, [...(partyPeople.get(m.party_id) ?? []), m.profile_id]);
  }
  const tables = new Map<string, string[][]>();
  for (const seat of rows<{ table_id: string; party_id: string }>(seats, "supper_seats_past")) {
    const table = tables.get(seat.table_id) ?? [];
    table.push(partyPeople.get(seat.party_id) ?? []);
    tables.set(seat.table_id, table);
  }
  return [...tables.values()];
}

export async function readSupperTables(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  rotationId: string,
): Promise<SupperTablesRead> {
  const read = await readSupperRotation(client, viewer, group, rotationId);
  if (!read.rotation) return { ...read, draft: null, pastTables: [] };
  const [draft, pastTables] = await Promise.all([
    client.from("supper_drafts").select("body").eq("org_id", viewer.orgId).eq("rotation_id", rotationId).limit(1),
    loadPastTables(client, viewer, read.rotation),
  ]);
  return { ...read, draft: rows<{ body: unknown }>(draft, "supper_drafts")[0]?.body ?? null, pastTables };
}

export async function readRotationForm(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  { rotationId, fromId }: { rotationId?: string; fromId?: string },
): Promise<RotationFormRead> {
  const editing = rotationId ?? fromId;
  const [rotation, titles] = await Promise.all([
    editing ? loadLeaderRotation(client, viewer, group.groupId, editing) : null,
    (() => {
      const query = client.from("supper_rotations").select("title").eq("org_id", viewer.orgId).eq("group_id", group.groupId);
      return rotationId ? query.neq("id", rotationId) : query;
    })(),
  ]);
  // A title that clashes is only a suggestion the leader can change, so a failed read still opens the form.
  if (titles.error) logError("Supper club read failed", titles.error, { route: ROUTE, step: "supper_rotation_titles" });
  const takenTitles = titles.error ? [] : ((titles.data ?? []) as { title: string }[]).map((r) => r.title);
  return { rotation, takenTitles };
}
