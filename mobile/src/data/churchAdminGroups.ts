// Church admin's Groups: the reads and writes the web's admin Groups page and its leaders dialog
// make, as the signed-in member, so the admin arms of the groups and group_members policies decide.
// A write those policies narrow to nothing reports success with no rows, so each selects what it
// touched and treats none as a refusal. The messages are the web's.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { byName, type LeaderPerson, type LeaderRoster } from "@/shared/groupLeaders";
import { LAST_LEADER, LAST_LEADER_MESSAGE } from "@/shared/lastLeader";
import { displayName, type NameParts } from "@/shared/names";
import { STORED_MEMBER_ROLES } from "@/shared/roles";

import { ReadError, type WriteResult } from "./backend";
import type { Viewer } from "./types";

const GROUPS = "/profile/admin/groups";
const GROUP = "/profile/admin/groups/[id]";
const LEADERS = "/profile/admin/groups/[id]/leaders";

const UNIQUE_VIOLATION = "23505";

/** A row of the church's groups, as the web's admin Groups list shows it. */
export type ChurchGroupRow = {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  /** Display names of the group's leaders, sorted. */
  leaderNames: string[];
};

export type ChurchGroupPerson = { id: string; name: string; leader: boolean };

/** One group as a church admin sees it without being in it: its people, leaders first. */
export type ChurchGroup = { id: string; name: string; description: string | null; people: ChurchGroupPerson[] };

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

/** A many-to-one embed through a composite key may come back as an array. */
function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

type GroupRow = {
  id: string;
  name: string;
  description: string | null;
  members: { count: number }[];
  leaders: { profiles: NameParts | NameParts[] | null }[];
};

/**
 * Every group in the church with its member count and leaders. The role filter applies to the
 * aliased leaders embed only, so a group with no leader still comes back, with an empty list.
 */
export async function readChurchGroups(client: SupabaseClient, viewer: Viewer): Promise<ChurchGroupRow[]> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("groups")
      .select(
        "id, name, description, members:group_members(count), leaders:group_members(profiles(first_name, last_name, preferred_name, suffix))",
      )
      .eq("org_id", viewer.orgId)
      .eq("leaders.role", "leader")
      .order("name", { ascending: true })
      .order("id")
      .range(from, to),
  );
  if (error) fail("Groups read failed", error, GROUPS, "groups");
  return ((data ?? []) as GroupRow[]).map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    memberCount: g.members[0]?.count ?? 0,
    leaderNames: g.leaders.map((l) => displayName(one(l.profiles))).sort((a, b) => a.localeCompare(b)),
  }));
}

type MemberRow = { role: string; profile_id: string; profiles: NameParts | NameParts[] | null };

/** One group and its people, leaders first, then by name. Null when the church has no such group. */
export async function readChurchGroup(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<ChurchGroup | null> {
  const [group, members] = await Promise.all([
    client.from("groups").select("id, name, description").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle(),
    fetchAll((from, to) =>
      client
        .from("group_members")
        .select("role, profile_id, profiles(first_name, last_name, preferred_name, suffix)")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (group.error) fail("Group read failed", group.error, GROUP, "groups");
  if (members.error) fail("Group read failed", members.error, GROUP, "group_members");
  if (!group.data) return null;
  const { id, name, description } = group.data as { id: string; name: string; description: string | null };
  const people = ((members.data ?? []) as MemberRow[])
    .map((m) => ({ id: m.profile_id, leader: m.role === "leader", name: displayName(one(m.profiles)) }))
    .sort((a, b) => Number(b.leader) - Number(a.leader) || a.name.localeCompare(b.name));
  return { id, name, description, people };
}

type RosterRow = { profile_id: string; role: string; profiles: LeaderPerson | LeaderPerson[] | null };

/**
 * The group's memberships and the approved people with a sign-in the admin can name. A current
 * leader is listed even when they no longer qualify, such as after a move to pending, so they can
 * still be replaced or removed; the candidates leave leaders out either way.
 */
export async function readLeaderRoster(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<LeaderRoster> {
  const [members, people] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("group_members")
        .select("profile_id, role, profiles(id, first_name, last_name, preferred_name, suffix)")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("profiles")
        .select("id, first_name, last_name, preferred_name, suffix")
        .eq("org_id", viewer.orgId)
        .in("role", STORED_MEMBER_ROLES)
        // A leader needs a sign-in.
        .eq("has_login", true)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (members.error) fail("Group leaders read failed", members.error, LEADERS, "group_members");
  if (people.error) fail("Group leaders read failed", people.error, LEADERS, "profiles");
  const rows = (members.data ?? []) as RosterRow[];
  const roles = new Map<string, "leader" | "member">(rows.map((m) => [m.profile_id, m.role === "leader" ? "leader" : "member"]));
  const named = (people.data ?? []) as LeaderPerson[];
  const ids = new Set(named.map((p) => p.id));
  const leaders = rows
    .filter((m) => m.role === "leader" && !ids.has(m.profile_id))
    .map((m) => one(m.profiles))
    .filter((p): p is LeaderPerson => p !== null);
  return { people: [...named, ...leaders].sort(byName), roles };
}

const refused = (message: string): WriteResult => ({ ok: false, message });

/**
 * Makes someone a leader: a current member is promoted in place, anyone else joins as a leader.
 * The insert names the viewer's org, which the policy's WITH CHECK pins to their own.
 */
export async function addGroupLeader(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  profileId: string,
  inGroup: boolean,
): Promise<WriteResult> {
  if (inGroup) {
    const { data, error } = await client
      .from("group_members")
      .update({ role: "leader" })
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .eq("profile_id", profileId)
      .select("id");
    if (error || !data?.length) {
      logError("Leader add failed", error ?? { code: "no_rows" }, { route: LEADERS, step: "promote" });
      return refused("Couldn't make them a leader. Reload the page and try again.");
    }
    return { ok: true };
  }
  const { data, error } = await client
    .from("group_members")
    .insert({ org_id: viewer.orgId, group_id: groupId, profile_id: profileId, role: "leader", added_by: viewer.userId })
    .select("id");
  if (error?.code === UNIQUE_VIOLATION) return refused("They joined this group a moment ago. Reload the page and try again.");
  if (error || !data?.length) {
    logError("Leader add failed", error ?? { code: "no_rows" }, { route: LEADERS, step: "insert" });
    return refused("Couldn't add them as a leader. Reload the page and try again.");
  }
  return { ok: true };
}

/** Takes someone off the group's leaders; they stay in the group as a member. */
export async function removeGroupLeader(
  client: SupabaseClient,
  viewer: Viewer,
  groupId: string,
  profileId: string,
): Promise<WriteResult> {
  const { data, error } = await client
    .from("group_members")
    .update({ role: "member" })
    .eq("org_id", viewer.orgId)
    .eq("group_id", groupId)
    .eq("profile_id", profileId)
    .eq("role", "leader")
    .select("id");
  if (error?.code === LAST_LEADER) return refused(LAST_LEADER_MESSAGE);
  if (error || !data?.length) {
    logError("Leader remove failed", error ?? { code: "no_rows" }, { route: LEADERS, step: "demote" });
    return refused("Couldn't remove them as a leader. Reload the page and try again.");
  }
  return { ok: true };
}
