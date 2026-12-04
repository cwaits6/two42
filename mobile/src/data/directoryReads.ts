import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { CONTROL } from "@/shared/branding";
import { toDiscoverableGroup, type DiscoverableGroup } from "@/shared/joining";

import { ReadError } from "./backend";
import type { DirectoryHouseholdFull, DirectoryPerson, DirectoryRead, Viewer } from "./types";

const ROUTE = "/g/[groupId]/directory";
const PAGE = 500;

type Page = { data: unknown[] | null; error: unknown };

function fail(what: string, error: unknown, step: string): never {
  throw new ReadError(logError(what, error, { route: ROUTE, step }));
}

/** Every row of an ordered read, a page at a time, so the row limit never drops any. */
async function allRows(read: (from: number, to: number) => PromiseLike<Page>, what: string, step: string) {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) fail(what, error, step);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/** The web app's name for a church that has set no display name. */
const DEFAULT_NAME = "two42";

/** The church's display name as the web app shows it: control characters stripped, and the web's default when blank. */
export function directoryOrgName(displayName: unknown): string {
  const name = typeof displayName === "string" ? displayName.replace(CONTROL, "").trim() : "";
  return name !== "" ? name : DEFAULT_NAME;
}

export type HouseholdRow = Omit<DirectoryHouseholdFull, "people">;

/**
 * Everyone the member may read: RLS on profiles_directory and families_directory_full decides who, as it
 * does on the web, and the "Show people from" choice filters within that on the device.
 */
export async function readDirectory(
  client: SupabaseClient,
  viewer: Viewer,
  groupIds: string[],
  peopleColumns: string,
  householdColumns: string,
): Promise<Omit<DirectoryRead, "households"> & { households: HouseholdRow[] }> {
  const [people, households, roster, settings] = await Promise.all([
    allRows(
      (from, to) =>
        client
          .from("profiles_directory")
          .select(peopleColumns)
          .eq("org_id", viewer.orgId)
          .order("last_name")
          .order("first_name")
          .order("id")
          .range(from, to) as PromiseLike<Page>,
      "Directory read failed",
      "profiles_directory",
    ),
    allRows(
      (from, to) =>
        client
          .from("families_directory_full")
          .select(
            `${householdColumns}, anniversary_month, anniversary_day, anniversary_year, members, family_members_list`,
          )
          .eq("org_id", viewer.orgId)
          .order("family_name")
          .order("id")
          .range(from, to) as PromiseLike<Page>,
      "Households read failed",
      "families_directory_full",
    ),
    groupIds.length === 0
      ? Promise.resolve([])
      : allRows(
          (from, to) =>
            client
              .from("group_members")
              .select("group_id, profile_id")
              .eq("org_id", viewer.orgId)
              .in("group_id", groupIds)
              .order("group_id")
              .order("profile_id")
              .range(from, to) as PromiseLike<Page>,
          "Group roster read failed",
          "group_members",
        ),
    client
      .from("organizations")
      .select("directory_visibility, group_discovery, display_name:branding->>display_name")
      .eq("id", viewer.orgId)
      .maybeSingle(),
  ]);

  const rosters: Record<string, Set<string>> = {};
  for (const row of roster as { group_id: string; profile_id: string }[]) {
    (rosters[row.group_id] ??= new Set()).add(row.profile_id);
  }

  // Without the settings the member keeps their own groups: no one outside them is offered, as on the web.
  if (settings.error || !settings.data) {
    logWarn("Directory settings read failed", settings.error ?? { code: "no_rows" }, { route: ROUTE, step: "organizations" });
  }
  const org = (settings.error ? null : settings.data) as {
    directory_visibility?: unknown;
    group_discovery?: unknown;
    display_name?: unknown;
  } | null;

  return {
    people: (people as Omit<DirectoryPerson, "groups">[]).map((person) => ({ ...person, groups: [] })),
    households: (households as HouseholdRow[]).map((household) => ({
      ...household,
      members: Array.isArray(household.members) ? household.members : [],
      family_members_list: Array.isArray(household.family_members_list) ? household.family_members_list : [],
    })),
    rosters,
    orgVisible: org?.directory_visibility === "org",
    discoveryOn: org?.group_discovery === true,
    orgName: directoryOrgName(org?.display_name),
  };
}

export async function readDirectoryGroups(client: SupabaseClient): Promise<DiscoverableGroup[]> {
  const { data, error } = await client.rpc("discoverable_groups");
  if (error) fail("Groups read failed", error, "discoverable_groups");
  return ((data ?? []) as Parameters<typeof toDiscoverableGroup>[0][]).map(toDiscoverableGroup);
}
