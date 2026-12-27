import { createClient } from "@/lib/supabase/server";
import { PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { CARD_HOUSEHOLD_COLUMNS, CARD_PROFILE_COLUMNS } from "@/lib/directory/contactCard";
import { logError } from "@/lib/log";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

// Keeps each `.in()` filter well inside PostgREST's URL length.
const IDS_PER_READ = 100;

/** Ids in parts small enough for one `.in()` filter each. */
export function idChunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += IDS_PER_READ) out.push(items.slice(i, i + IDS_PER_READ));
  return out;
}

/** The two routes that read a group's directory whole. */
export type DirectoryCaller = "contacts" | "contact-list";

function logFailed(caller: DirectoryCaller, error: unknown, step: string): void {
  if (caller === "contacts") logError("Group directory read failed", error, { route: "/api/groups/[groupId]/contacts", step });
  else logError("Group directory read failed", error, { route: "/api/groups/[groupId]/contact-list", step });
}

export interface GroupDirectory {
  /** Each group's profile ids as `group_members` shows them to the viewer, hidden people included. */
  rosters: Map<string, string[]>;
  /** The directory's entry for each roster member it shows the viewer, once each. */
  people: DirectoryProfile[];
  /** The household of each of those people, where the viewer can read it. */
  households: FamilyDirectoryFull[];
}

/**
 * What the directory shows the viewer of the people in these groups; null when any part fails, so
 * a caller never sends a list with people missing. It makes the cookie-bound request client
 * itself: RLS and the directory views decide who and what is read. `groupIds` must already be
 * groups the caller's memberships hold. `caller` picks the log's fixed route. The columns are
 * the contact card's, with the gender and household photo its two callers add.
 */
export async function readGroupDirectory({
  groupIds,
  caller,
}: {
  groupIds: string[];
  caller: DirectoryCaller;
}): Promise<GroupDirectory | null> {
  const supabase = await createClient();

  /** Rows by id, read in parts; null when any part fails. */
  async function readByIds<T>(
    ids: string[],
    step: string,
    read: (part: string[]) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  ): Promise<T[] | null> {
    const results = await Promise.all(idChunks(ids).map(read));
    const failed = results.find((r) => r.error);
    if (failed) {
      logFailed(caller, failed.error, step);
      return null;
    }
    return results.flatMap((r) => (r.data ?? []) as T[]);
  }

  /**
   * The group's profile ids, null when a page fails. Keyset, not offset: a member removed mid-read
   * must not shift an unread member past the cursor. Only an empty page ends it, as in `fetchAll`.
   */
  async function readRoster(groupId: string): Promise<string[] | null> {
    const ids = new Set<string>();
    let after: string | null = null;
    for (;;) {
      let query = supabase.from("group_members").select("profile_id").eq("group_id", groupId);
      if (after) query = query.gt("profile_id", after);
      const { data, error } = await query.order("profile_id").limit(PAGE_SIZE);
      if (error) {
        logFailed(caller, error, "group_members");
        return null;
      }
      const batch = (data ?? []) as { profile_id: string }[];
      if (batch.length === 0) return [...ids];
      for (const row of batch) ids.add(row.profile_id);
      after = batch[batch.length - 1].profile_id;
    }
  }

  const rosters = new Map<string, string[]>();
  for (const groupId of new Set(groupIds)) {
    const roster = await readRoster(groupId);
    if (!roster) return null;
    rosters.set(groupId, roster);
  }

  const rosterIds = [...new Set([...rosters.values()].flat())];
  const people = await readByIds<DirectoryProfile>(rosterIds, "profiles_directory", (part) =>
    supabase.from("profiles_directory").select(`${CARD_PROFILE_COLUMNS}, gender`).in("id", part),
  );
  if (!people) return null;

  const familyIds = [...new Set(people.flatMap((p) => (p.family_id ? [p.family_id] : [])))];
  const households = familyIds.length
    ? await readByIds<FamilyDirectoryFull>(familyIds, "families_directory_full", (part) =>
        supabase.from("families_directory_full").select(`${CARD_HOUSEHOLD_COLUMNS}, photo_url`).in("id", part),
      )
    : [];
  if (!households) return null;

  return { rosters, people, households };
}
