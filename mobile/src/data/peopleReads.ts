// The reads behind a leader's people pages: Home's To do, requests to join, invite links, labels and
// the Directory's member actions. Each runs as the signed-in member, so row-level security decides
// what it returns, and each names the church and the group.
import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { memberDatesByPerson, type MemberDates, type MemberDatesRow, type MemberSince } from "@/shared/memberSince";
import { NO_PENDING_TEXT, parseJoinPolicy, pendingRequestsEmptyText } from "@/shared/joining";
import {
  moreDatesRows,
  teamCoverage,
  teamRequestRows,
  todoRows,
  type DraftRow,
  type ServingSignupRow,
  type ServingTeamRow,
  type TeamRequestCount,
} from "@/shared/servingCards";
import { todayIn } from "@/shared/servingDates";

import { ReadError, unreadParts } from "./backend";
import { fetchHiddenPeople, fillPeople, hiddenById } from "./hiddenPeople";
import type {
  GroupLabel,
  GroupLabelCount,
  InviteLink,
  JoinRequest,
  JoinRequestsRead,
  MemberAdmin,
  MemberRole,
  NewPersonRequest,
} from "./peopleBackend";
import { withDraftId, type ToDoItem } from "./toDoItem";
import type { GroupMembership, Viewer } from "./types";

type Page = { data: unknown[] | null; error: unknown };

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

/**
 * How many requests to join wait on each team of the group for the viewer to answer, in the
 * teams' own order. The server returns only the requests they can answer, so everyone else gets none.
 */
async function readWaitingTeamRequests(client: SupabaseClient, viewer: Viewer, group: GroupMembership, route: string): Promise<TeamRequestCount[]> {
  const waiting = await fetchAll(
    (from, to) => client.rpc("team_join_requests_waiting", { _group_id: group.groupId }).order("request_id").range(from, to) as PromiseLike<Page>,
  );
  if (waiting.error) fail("To do team requests read failed", waiting.error, route, "team_join_requests_waiting");
  const counts = new Map<string, number>();
  for (const row of (waiting.data ?? []) as { team_id: string }[]) counts.set(row.team_id, (counts.get(row.team_id) ?? 0) + 1);
  if (counts.size === 0) return [];
  const teams = await client
    .from("teams")
    .select("id, name")
    .eq("org_id", viewer.orgId)
    .eq("group_id", group.groupId)
    .in("id", [...counts.keys()])
    .order("display_order");
  if (teams.error) fail("To do team requests read failed", teams.error, route, "teams");
  return ((teams.data ?? []) as { id: string; name: string }[]).map((team) => ({ team_id: team.id, name: team.name, count: counts.get(team.id) ?? 0 }));
}

/**
 * Home's To do as the web builds it: a leader's covers the group's requests to join, its teams'
 * requests, open dates and dates running out, and its drafts; anyone else's the requests to join
 * the teams they can answer for and the set-date teams they lead that are running out of dates.
 */
export async function readGroupToDo(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<ToDoItem[]> {
  const route = "/g/[groupId]";
  const today = todayIn(viewer.timeZone);
  const settings = client
    .from("serving_team_settings")
    .select("team_id, schedule, window_weeks, date_from, date_to, teams!inner(name, group_id)")
    .eq("org_id", viewer.orgId)
    .eq("enabled", true)
    .eq("teams.group_id", group.groupId);

  if (!group.isLeader) {
    const [teamRequests, teams, mine] = await Promise.all([
      readWaitingTeamRequests(client, viewer, group, route),
      settings,
      client.from("team_members").select("team_id, is_leader").eq("org_id", viewer.orgId).eq("profile_id", viewer.userId),
    ]);
    if (mine.error) fail("To do teams read failed", mine.error, route, "team_members");
    const leads = ((mine.data ?? []) as { team_id: string; is_leader: boolean }[]).filter((m) => m.is_leader).map((m) => m.team_id);
    const requestRows = teamRequestRows(teamRequests, group.groupId);
    if (leads.length === 0) return requestRows;
    if (teams.error) fail("To do serving teams read failed", teams.error, route, "serving_team_settings");
    const led = ((teams.data ?? []) as unknown as ServingTeamRow[]).filter((team) => leads.includes(team.team_id));
    return [...requestRows, ...moreDatesRows(led, group.groupId, today)];
  }

  // Every booking from today on: a set block can end more than a year out, and coverage counts all of its dates.
  const [teamRequests, teams, signups, waiting, drafts] = await Promise.all([
    readWaitingTeamRequests(client, viewer, group, route),
    settings,
    fetchAll(
      (from, to) =>
        client
          .from("serving_signups")
          .select("team_id, service_date, teams!inner(name, group_id), serving_signup_attendees(profile_id)")
          .eq("org_id", viewer.orgId)
          .eq("teams.group_id", group.groupId)
          .gte("service_date", today)
          .order("id")
          .range(from, to) as PromiseLike<Page>,
    ),
    client
      .from("group_join_requests")
      .select("id", { count: "exact", head: true })
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .eq("status", "pending"),
    client
      .from("announcements")
      .select("id, title")
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .eq("is_published", false)
      .order("created_at", { ascending: false }),
  ]);
  if (teams.error) fail("To do serving teams read failed", teams.error, route, "serving_team_settings");
  if (signups.error) fail("To do serving dates read failed", signups.error, route, "serving_signups");
  if (waiting.error) fail("To do join requests count failed", waiting.error, route, "group_join_requests");
  if (drafts.error) fail("To do drafts read failed", drafts.error, route, "announcements");
  const servingTeams = (teams.data ?? []) as unknown as ServingTeamRow[];
  const coverage = teamCoverage(servingTeams, (signups.data ?? []) as unknown as ServingSignupRow[], viewer.userId, today);
  const toPublish = (drafts.data ?? []) as DraftRow[];
  return withDraftId(todoRows(waiting.count ?? 0, teamRequests, coverage, servingTeams, toPublish, group.groupId, today), toPublish);
}

/** The group's waiting requests and the empty list's sentence, which the join policy words. */
export async function readJoinRequests(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<JoinRequestsRead> {
  const route = "/g/[groupId]/settings/requests";
  const [requests, newPeople, flags] = await Promise.all([
    client.rpc("pending_group_join_requests", { _group_id: groupId }),
    client.rpc("pending_group_access_requests", { _group_id: groupId }),
    client.from("groups").select("join_policy").eq("org_id", viewer.orgId).eq("id", groupId).maybeSingle(),
  ]);
  if (requests.error) fail("Join requests read failed", requests.error, route, "pending_group_join_requests");
  if (newPeople.error) fail("New people's requests read failed", newPeople.error, route, "pending_group_access_requests");
  // The policy only words the empty list, so a failed read still shows the requests.
  if (flags.error || !flags.data) logWarn("Join policy read failed", flags.error ?? undefined, { route, step: "groups" });
  const policy = flags.data as { join_policy: unknown } | null;
  return {
    requests: (requests.data ?? []) as JoinRequest[],
    newPeople: (newPeople.data ?? []) as NewPersonRequest[],
    emptyText: policy ? pendingRequestsEmptyText(parseJoinPolicy(policy.join_policy)) : NO_PENDING_TEXT,
    ...unreadParts([flags.error, "emptyText"]),
  };
}

type InviteRow = Omit<InviteLink, "uses" | "creator"> & { created_by: string | null };
type NameRow = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null };

/** The group's invite links, newest first, each with its use count and who made it. */
export async function readInviteLinks(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<InviteLink[]> {
  const route = "/g/[groupId]/settings/invites";
  const [invites, uses] = await Promise.all([
    client
      .from("group_invites")
      .select("id, token, created_by, created_at, expires_at, max_uses, revoked_at, requires_approval")
      .eq("org_id", viewer.orgId)
      .eq("group_id", groupId)
      .order("created_at", { ascending: false }),
    fetchAll(
      (from, to) =>
        client
          .from("group_invite_uses")
          .select("invite_id")
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .order("id")
          .range(from, to) as PromiseLike<Page>,
    ),
  ]);
  if (invites.error) fail("Invite links read failed", invites.error, route, "group_invites");
  if (uses.error) fail("Invite link uses read failed", uses.error, route, "group_invite_uses");
  const rows = (invites.data ?? []) as InviteRow[];
  const counts: Record<string, number> = {};
  for (const row of (uses.data ?? []) as { invite_id: string }[]) counts[row.invite_id] = (counts[row.invite_id] ?? 0) + 1;
  const creatorIds = [...new Set(rows.map((r) => r.created_by).filter((id): id is string => id !== null))];
  const creators = new Map<string, NameRow>();
  let namesError: unknown = null;
  if (creatorIds.length > 0) {
    // A creator the viewer can't read falls back to "a leader"; the name is a courtesy, not a gate.
    const [{ data, error }, hidden] = await Promise.all([
      client
        .from("profiles_directory")
        .select("id, first_name, last_name, preferred_name, suffix")
        .eq("org_id", viewer.orgId)
        .in("id", creatorIds),
      fetchHiddenPeople(client),
    ]);
    if (error) logWarn("Invite link creators read failed", error, { route, step: "profiles_directory" });
    if (hidden.error) logWarn("Invite link creators read failed", hidden.error, { route, step: "hidden_group_people" });
    namesError = error ?? hidden.error;
    for (const row of fillPeople((data ?? []) as NameRow[], creatorIds, hiddenById(hidden.data))) creators.set(row.id, row);
  }
  return rows.map(({ created_by, ...row }) => {
    const found = created_by ? creators.get(created_by) : undefined;
    return {
      ...row,
      uses: counts[row.id] ?? 0,
      creator: found
        ? { first_name: found.first_name, last_name: found.last_name, preferred_name: found.preferred_name, suffix: found.suffix }
        : null,
      ...(created_by && !found ? unreadParts([namesError, "creator"]) : {}),
    };
  });
}

/** The group's labels by name, each with how many members carry it. */
export async function readGroupLabels(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<GroupLabelCount[]> {
  const route = "/g/[groupId]/settings/labels";
  const [labels, applied] = await Promise.all([
    client.from("group_labels").select("id, name, color").eq("org_id", viewer.orgId).eq("group_id", groupId).order("name").order("id"),
    fetchAll(
      (from, to) =>
        client
          .from("group_member_labels")
          .select("label_id")
          .eq("org_id", viewer.orgId)
          .eq("group_id", groupId)
          .order("group_member_id")
          .order("label_id")
          .range(from, to) as PromiseLike<Page>,
    ),
  ]);
  if (labels.error) fail("Labels read failed", labels.error, route, "group_labels");
  if (applied.error) fail("Label members read failed", applied.error, route, "group_member_labels");
  const counts: Record<string, number> = {};
  for (const row of (applied.data ?? []) as { label_id: string }[]) counts[row.label_id] = (counts[row.label_id] ?? 0) + 1;
  return ((labels.data ?? []) as GroupLabel[]).map((label) => ({ ...label, members: counts[label.id] ?? 0 }));
}

/** Who is in the group with which role and labels, and who among the people the viewer can read or see by name has no account. */
export async function readMemberAdmin(client: SupabaseClient, viewer: Viewer, groupId: string): Promise<MemberAdmin> {
  const route = "/g/[groupId]/directory";
  const page = (read: (from: number, to: number) => PromiseLike<unknown>) => fetchAll(read as (from: number, to: number) => PromiseLike<Page>);
  const [members, labels, applied, noAccount, hidden] = await Promise.all([
    page((from, to) =>
      client.from("group_members").select("id, profile_id, role").eq("org_id", viewer.orgId).eq("group_id", groupId).order("id").range(from, to),
    ),
    client.from("group_labels").select("id, name, color").eq("org_id", viewer.orgId).eq("group_id", groupId).order("name").order("id"),
    page((from, to) =>
      client
        .from("group_member_labels")
        .select("group_member_id, label_id")
        .eq("org_id", viewer.orgId)
        .eq("group_id", groupId)
        .order("group_member_id")
        .order("label_id")
        .range(from, to),
    ),
    page((from, to) =>
      client.from("profiles_directory").select("id").eq("org_id", viewer.orgId).eq("has_login", false).order("id").range(from, to),
    ),
    fetchHiddenPeople(client),
  ]);
  if (members.error) fail("Group members read failed", members.error, route, "group_members");
  if (labels.error) fail("Group labels read failed", labels.error, route, "group_labels");
  if (applied.error) fail("Member labels read failed", applied.error, route, "group_member_labels");
  if (noAccount.error) fail("Members without an account read failed", noAccount.error, route, "profiles_directory");
  if (hidden.error) fail("Members without an account read failed", hidden.error, route, "hidden_group_people");
  const memberships = ((members.data ?? []) as { id: string; profile_id: string; role: string }[]).map((m) => ({
    id: m.id,
    profileId: m.profile_id,
    role: (m.role === "leader" ? "leader" : "member") as MemberRole,
  }));
  const profileOf = new Map(memberships.map((m) => [m.id, m.profileId]));
  const byProfile: Record<string, string[]> = {};
  for (const row of (applied.data ?? []) as { group_member_id: string; label_id: string }[]) {
    const profileId = profileOf.get(row.group_member_id);
    if (profileId) (byProfile[profileId] ??= []).push(row.label_id);
  }
  return {
    memberships,
    labels: (labels.data ?? []) as GroupLabel[],
    applied: byProfile,
    noAccount: [
      ...((noAccount.data ?? []) as { id: string }[]).map((p) => p.id),
      ...(hidden.data ?? []).filter((p) => !p.has_login).map((p) => p.id),
    ],
  };
}

/** The group's dates from group_member_dates(), which leaves out what this viewer may not read. */
export async function readGroupDates(client: SupabaseClient, groupId: string): Promise<Record<string, MemberDates>> {
  const { data, error } = await fetchAll((from, to) =>
    client.rpc("group_member_dates", { _group_id: groupId }).order("profile_id").range(from, to),
  );
  if (error) fail("Group dates read failed", error, "/g/[groupId]/directory", "group_member_dates");
  return memberDatesByPerson((data ?? []) as MemberDatesRow[]);
}

export async function readOwnMemberSince(client: SupabaseClient): Promise<Record<string, MemberSince | null>> {
  const { data, error } = await client.rpc("own_member_since");
  if (error) fail("Own Member since read failed", error, "/profile/my-profile", "own_member_since");
  const found: Record<string, MemberSince | null> = {};
  for (const row of (data ?? []) as { group_id: string; since_year: number | null; since_month: number | null; since_day: number | null }[]) {
    found[row.group_id] =
      row.since_year !== null && row.since_month !== null ? { year: row.since_year, month: row.since_month, day: row.since_day } : null;
  }
  return found;
}
