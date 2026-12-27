import { createClient } from "@/lib/supabase/server";
import { PAGE_SIZE } from "@/lib/supabase/fetchAll";
import { CARD_HOUSEHOLD_COLUMNS, CARD_PROFILE_COLUMNS } from "@/lib/directory/contactCard";
import type { NameCardPerson } from "@/lib/directory/print/nameCards";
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

/** The routes that read a group's directory whole. */
export type DirectoryCaller = "contacts" | "contact-list" | "name-cards";

function logFailed(caller: DirectoryCaller, error: unknown, step: string): void {
  if (caller === "contacts") logError("Group directory read failed", error, { route: "/api/groups/[groupId]/contacts", step });
  else if (caller === "contact-list") logError("Group directory read failed", error, { route: "/api/groups/[groupId]/contact-list", step });
  else logError("Group directory read failed", error, { route: "/api/groups/[groupId]/name-cards", step });
}

/** The contact card's columns with the gender its two callers add, or only what a name card shows. */
interface PersonByColumns {
  "contact-card": DirectoryProfile;
  "name-and-photo": NameCardPerson;
}

export interface GroupPeople<P> {
  /** Each group's profile ids as `group_members` shows them to the viewer, hidden people included. */
  rosters: Map<string, string[]>;
  /** The directory's entry for each roster member it shows the viewer, once each. */
  people: P[];
}

export interface GroupDirectory extends GroupPeople<DirectoryProfile> {
  /** The household of each of those people, where the viewer can read it. */
  households: FamilyDirectoryFull[];
}

/** Rows by id, read in parts; null when any part fails. */
async function readByIds<T>(
  ids: string[],
  caller: DirectoryCaller,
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

/** The directory's entries for these people; null when any part fails. Hidden and pending people have none. */
export async function readListedPeople<C extends keyof PersonByColumns>({
  ids,
  caller,
  columns,
}: {
  ids: string[];
  caller: DirectoryCaller;
  columns: C;
}): Promise<PersonByColumns[C][] | null> {
  const supabase = await createClient();
  return readByIds<PersonByColumns[C]>(ids, caller, "profiles_directory", (part) =>
    columns === "contact-card"
      ? supabase.from("profiles_directory").select(`${CARD_PROFILE_COLUMNS}, gender`).in("id", part)
      : supabase.from("profiles_directory").select("id, first_name, last_name, preferred_name, suffix, avatar_url").in("id", part),
  );
}

/**
 * The rosters of these groups and what the directory shows the viewer of the people on them; null
 * when any part fails, so a caller never sends a list with people missing. It makes the
 * cookie-bound request client itself: RLS and the directory views decide who and what is read.
 * `groupIds` must already be groups the caller's memberships hold. `caller` picks the log's fixed
 * route.
 */
export async function readGroupPeople<C extends keyof PersonByColumns>({
  groupIds,
  caller,
  columns,
}: {
  groupIds: string[];
  caller: DirectoryCaller;
  columns: C;
}): Promise<GroupPeople<PersonByColumns[C]> | null> {
  const supabase = await createClient();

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
  const people = await readListedPeople({ ids: rosterIds, caller, columns });
  return people && { rosters, people };
}

/** `readGroupPeople()` with the contact card's columns, and each person's household with its photo. */
export async function readGroupDirectory({
  groupIds,
  caller,
}: {
  groupIds: string[];
  caller: DirectoryCaller;
}): Promise<GroupDirectory | null> {
  const read = await readGroupPeople({ groupIds, caller, columns: "contact-card" });
  if (!read) return null;

  const supabase = await createClient();
  const familyIds = [...new Set(read.people.flatMap((p) => (p.family_id ? [p.family_id] : [])))];
  const households = await readByIds<FamilyDirectoryFull>(familyIds, caller, "families_directory_full", (part) =>
    supabase.from("families_directory_full").select(`${CARD_HOUSEHOLD_COLUMNS}, photo_url`).in("id", part),
  );
  return households && { ...read, households };
}
