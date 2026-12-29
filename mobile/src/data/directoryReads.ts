import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { CONTROL } from "@/shared/branding";
import { toDiscoverableGroup, type DiscoverableGroup } from "@/shared/joining";
import type { RosterIndex } from "@/shared/rosterFilter";

import { ReadError, unreadParts } from "./backend";
import { fetchHiddenPeople, hiddenDirectoryRow } from "./hiddenPeople";
import type { DirectoryHouseholdFull, DirectoryPerson, DirectoryRead, Viewer } from "./types";

const ROUTE = "/g/[groupId]/directory";
const PAGE = 500;

type Page = { data: unknown[] | null; error: unknown };

function fail(what: string, error: unknown, step: string): never {
  throw new ReadError(logError(what, error, { route: ROUTE, step }), error);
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
 * does on the web, and the "Show people from" choice filters within that on the device. The hidden people
 * in the member's groups follow, as rows of a name and photo.
 */
export async function readDirectory(
  client: SupabaseClient,
  viewer: Viewer,
  groupIds: string[],
  peopleColumns: string,
  householdColumns: string,
): Promise<Omit<DirectoryRead, "households"> & { households: HouseholdRow[] }> {
  const [people, households, roster, settings, own, hidden] = await Promise.all([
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
    client.from("profiles").select("family_id").eq("org_id", viewer.orgId).eq("id", viewer.userId).maybeSingle(),
    fetchHiddenPeople(client),
  ]);
  if (hidden.error) fail("Hidden people read failed", hidden.error, "hidden_group_people");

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

  // Without it the member's own household offers no Edit household; nothing else depends on it.
  if (own.error) logWarn("Own household read failed", own.error, { route: ROUTE, step: "profiles" });
  const viewerFamilyId = (own.error ? null : (own.data as { family_id?: string | null } | null)?.family_id) ?? null;

  // Someone who hid their details between the two reads is in both; the name-and-photo row wins.
  const hiddenIds = new Set((hidden.data ?? []).map((person) => person.id));

  return {
    people: [
      ...(people as DirectoryPerson[]).filter((person) => !hiddenIds.has(person.id)).map((person) => ({
        ...person,
        groups: Array.isArray(person.groups) ? person.groups : [],
      })),
      ...(hidden.data ?? []).map(hiddenDirectoryRow),
    ],
    households: (households as HouseholdRow[]).map((household) => ({
      ...household,
      members: Array.isArray(household.members) ? household.members : [],
      family_members_list: Array.isArray(household.family_members_list) ? household.family_members_list : [],
    })),
    rosters,
    orgVisible: org?.directory_visibility === "org",
    discoveryOn: org?.group_discovery === true,
    orgName: directoryOrgName(org?.display_name),
    viewerFamilyId,
    ...unreadParts([settings.error, "orgVisible", "discoveryOn", "orgName"], [own.error, "viewerFamilyId"]),
  };
}

export type RosterTeam = { id: string; name: string; color: string | null; icon: string | null };
export type RosterLabel = { id: string; name: string; color: string | null };

/** One group's teams and labels, and who holds each, for the Members filter. */
export type GroupRoster = { teams: RosterTeam[]; labels: RosterLabel[]; index: RosterIndex };

function add(map: Map<string, Set<string>>, key: string, value: string) {
  const held = map.get(key);
  if (held) held.add(value);
  else map.set(key, new Set([value]));
}

/** The reads the web's roster makes for one group, as the member: RLS decides what comes back. */
export async function readGroupRoster(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<GroupRoster> {
  const rows = (table: string, columns: string, order: string[], group = "group_id") =>
    allRows(
      (from, to) => {
        let query = client.from(table).select(columns).eq("org_id", viewer.orgId).eq(group, groupId);
        for (const column of order) query = query.order(column);
        return query.range(from, to) as PromiseLike<Page>;
      },
      "Teams and labels read failed",
      table,
    );
  const [members, teams, teamMembers, labels, memberLabels] = await Promise.all([
    rows("group_members", "id, profile_id", ["id"]),
    rows("teams", "id, name, color, icon", ["display_order", "id"]),
    rows("team_members", "team_id, profile_id, teams!inner(group_id)", ["team_id", "profile_id"], "teams.group_id"),
    rows("group_labels", "id, name, color", ["name", "id"]),
    rows("group_member_labels", "group_member_id, label_id", ["group_member_id", "label_id"]),
  ]);

  const teamsByProfile = new Map<string, Set<string>>();
  for (const row of teamMembers as { team_id: string; profile_id: string }[]) add(teamsByProfile, row.profile_id, row.team_id);
  const profileOf = new Map((members as { id: string; profile_id: string }[]).map((m) => [m.id, m.profile_id]));
  const labelsByProfile = new Map<string, Set<string>>();
  for (const row of memberLabels as { group_member_id: string; label_id: string }[]) {
    const profileId = profileOf.get(row.group_member_id);
    if (profileId) add(labelsByProfile, profileId, row.label_id);
  }
  return {
    teams: (teams as RosterTeam[]).map(({ id, name, color, icon }) => ({ id, name, color, icon })),
    labels: (labels as RosterLabel[]).map(({ id, name, color }) => ({ id, name, color })),
    index: { teamsByProfile, labelsByProfile },
  };
}

export async function readDirectoryGroups(client: SupabaseClient): Promise<DiscoverableGroup[]> {
  const { data, error } = await client.rpc("discoverable_groups");
  if (error) fail("Groups read failed", error, "discoverable_groups");
  return ((data ?? []) as Parameters<typeof toDiscoverableGroup>[0][]).map(toDiscoverableGroup);
}
