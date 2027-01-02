import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { displayName, type NameParts } from "@/shared/names";
import { roleChangeLine, type RoleChangeLine, type RoleChangeRow } from "@/shared/roleChanges";

import { ReadError } from "./backend";
import type { Viewer } from "./types";

const ROUTE = "/profile/admin/role-changes";

/** As many as the web's Role changes page shows at a time. */
export const ROLE_CHANGES_PAGE = 50;
// Ids in one `in` filter: they travel in the address, which has a length limit.
const IDS_PER_READ = 200;

/** The last line read, which the next page starts after. */
export type RoleChangeCursor = Pick<RoleChangeRow, "id" | "created_at">;

export type RoleChangesPage = {
  /** Newest first. */
  lines: RoleChangeLine[];
  /** Where the next page starts, or null at the end of the list. */
  next: RoleChangeCursor | null;
};

export type RoleChangesBackend = {
  /** The church's role changes, as the web's page words them. Throws ReadError. */
  roleChanges(viewer: Viewer, after: RoleChangeCursor | null): Promise<RoleChangesPage>;
};

function fail(error: unknown, step: string): never {
  throw new ReadError(logError("Role changes read failed", error, { route: ROUTE, step }));
}

/** The filter for the rows that sort after `row` in the list's order. */
const olderThan = (row: RoleChangeCursor) =>
  `created_at.lt."${row.created_at}",and(created_at.eq."${row.created_at}",id.lt.${row.id})`;

function batches(ids: Iterable<string>): string[][] {
  const all = [...new Set(ids)];
  const found: string[][] = [];
  for (let from = 0; from < all.length; from += IDS_PER_READ) found.push(all.slice(from, from + IDS_PER_READ));
  return found;
}

export async function readRoleChanges(client: SupabaseClient, viewer: Viewer, after: RoleChangeCursor | null): Promise<RoleChangesPage> {
  const all = client
    .from("role_changes")
    .select("id, change, permission, profile_id, team_name, actor_id, group_id, created_at")
    .eq("org_id", viewer.orgId);
  // After the last row read, not at an offset, which a change recorded between two reads would shift.
  const { data, error } = await (after ? all.or(olderThan(after)) : all)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    // One more than shown, to know whether there is more to show.
    .limit(ROLE_CHANGES_PAGE + 1);
  if (error) fail(error, "role_changes");
  const rows = (data ?? []) as RoleChangeRow[];
  const shown = rows.slice(0, ROLE_CHANGES_PAGE);

  const people = batches(shown.flatMap((row) => [row.profile_id, row.actor_id].filter((id): id is string => id !== null)));
  const groups = batches(shown.map((row) => row.group_id));
  const [peopleReads, groupReads] = await Promise.all([
    Promise.all(
      people.map((ids) =>
        client.from("profiles").select("id, first_name, last_name, preferred_name, suffix").eq("org_id", viewer.orgId).in("id", ids),
      ),
    ),
    Promise.all(groups.map((ids) => client.from("groups").select("id, name").eq("org_id", viewer.orgId).in("id", ids))),
  ]);
  const personNames = new Map<string, string>();
  for (const read of peopleReads) {
    if (read.error) fail(read.error, "profiles");
    for (const person of (read.data ?? []) as (NameParts & { id: string })[]) personNames.set(person.id, displayName(person));
  }
  const groupNames = new Map<string, string>();
  for (const read of groupReads) {
    if (read.error) fail(read.error, "groups");
    for (const group of (read.data ?? []) as { id: string; name: string }[]) groupNames.set(group.id, group.name);
  }

  const last = shown.at(-1);
  return {
    lines: shown.map((row) => roleChangeLine(row, personNames, groupNames, viewer.timeZone)),
    next: rows.length > shown.length && last ? { id: last.id, created_at: last.created_at } : null,
  };
}

export function createSupabaseRoleChanges(client: SupabaseClient): RoleChangesBackend {
  return { roleChanges: (viewer, after) => readRoleChanges(client, viewer, after) };
}
