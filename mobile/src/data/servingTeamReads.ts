import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { todayIn } from "@/shared/servingDates";
import { personInitials, personName } from "@/shared/servingDisplay";
import { teamNote, type TeamNote, type TeamNoteRow } from "@/shared/teamNote";

import { ReadError, unreadParts } from "./backend";
import { isGroupPermission, type GroupPermission } from "./groupPermissions";
import { fetchHiddenPeople, fillPeople, fillPerson, hiddenById, NO_HIDDEN_PEOPLE, type HiddenById } from "./hiddenPeople";
import type {
  ServingStatsRead,
  ServingTeamRow,
  ServingTeamsAdminRead,
  ServingTeamSettings,
  TeamRequest,
  TeamRosterMember,
  TeamRosterPerson,
  TeamRosterRead,
} from "./servingBackend";
import type { GroupMembership, Viewer } from "./types";

const TEAM_ROUTE = "/g/[groupId]/group/serving/[teamId]";
const TEAMS_ROUTE = "/g/[groupId]/group/settings/teams";

/** The roster's people, the web roster's columns; never the address. */
const ROSTER_PROFILE =
  "profiles(id, role, first_name, last_name, preferred_name, suffix, avatar_url, family_id, relationship, has_login)";
const SETTINGS_COLUMNS = "enabled, reminder_days, schedule, window_weeks, date_from, date_to, extra_weeks, send_hour";
const TEAM_ROW_COLUMNS = "id, name, description, color, icon, is_serving_role, join_requests_open, display_order";

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

/** A hidden person has no role or household role to read. */
type RosterProfile = Omit<TeamRosterPerson, "has_login" | "relationship"> & {
  role?: string | null;
  relationship?: string | null;
  has_login: boolean | null;
};

const byName = (a: TeamRosterPerson, b: TeamRosterPerson) => personName(a).localeCompare(personName(b));

function person(p: RosterProfile): TeamRosterPerson {
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    preferred_name: p.preferred_name,
    suffix: p.suffix,
    avatar_url: p.avatar_url,
    family_id: p.family_id,
    relationship: p.relationship ?? null,
    has_login: p.has_login !== false,
  };
}

export async function readPrayerTeamId(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<string | null> {
  const settings = await client
    .from("group_settings")
    .select("prayer_team_id")
    .eq("org_id", viewer.orgId)
    .eq("group_id", group.groupId)
    .maybeSingle();
  if (settings.error) fail("Prayer team read failed", settings.error, TEAM_ROUTE, "group_settings");
  const id = (settings.data as { prayer_team_id: string | null } | null)?.prayer_team_id ?? null;
  if (!id) return null;
  // The setting can outlive its team; only a team the viewer can read is the prayer team.
  const team = await client.from("teams").select("id").eq("org_id", viewer.orgId).eq("id", id).maybeSingle();
  if (team.error) fail("Prayer team read failed", team.error, TEAM_ROUTE, "teams");
  return (team.data as { id: string } | null)?.id ?? null;
}

type TeamPermissionRow = { team_id: string; permission: string };

async function readTeamPermissionRows(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<TeamPermissionRow[]> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .from("team_permissions")
      .select("team_id, permission")
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .order("team_id")
      .order("permission")
      .range(from, to),
  );
  if (error) fail("Team permissions read failed", error, TEAM_ROUTE, "team_permissions");
  return (data ?? []) as TeamPermissionRow[];
}

const teamIdsOf = (rows: TeamPermissionRow[]) => [...new Set(rows.map((r) => r.team_id))];

/** The group's teams that give their members permissions. Only a leader changes who is on one. */
export async function readPermissionTeamIds(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<string[]> {
  return teamIdsOf(await readTeamPermissionRows(client, viewer, group));
}

function permissionsByTeam(rows: TeamPermissionRow[]): Record<string, GroupPermission[]> {
  const given: Record<string, GroupPermission[]> = {};
  for (const { team_id, permission } of rows) {
    if (isGroupPermission(permission)) (given[team_id] ??= []).push(permission);
  }
  return given;
}

/**
 * Who is on the team and who in the group could be added, as the team page's
 * roster lists them. Pending profiles never signed in and are left out; a
 * null embed is a profile the viewer may not read, named when they share a
 * group with the viewer and otherwise counted as hidden.
 */
export async function readTeamRoster(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  teamId: string,
): Promise<TeamRosterRead> {
  const [members, groupRows, couples, hiddenPeople] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("team_members")
        .select(`is_leader, profile_id, ${ROSTER_PROFILE}`)
        .eq("org_id", viewer.orgId)
        .eq("team_id", teamId)
        .order("profile_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client
        .from("group_members")
        .select(`profile_id, ${ROSTER_PROFILE}`)
        .eq("org_id", viewer.orgId)
        .eq("group_id", group.groupId)
        .order("profile_id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      client.rpc("team_couple_households", { _team_id: teamId }).order("family_id").range(from, to),
    ),
    fetchHiddenPeople(client),
  ]);
  if (members.error) fail("Team roster read failed", members.error, TEAM_ROUTE, "team_members");
  if (groupRows.error) fail("Team roster group read failed", groupRows.error, TEAM_ROUTE, "group_members");
  if (hiddenPeople.error) fail("Team roster read failed", hiddenPeople.error, TEAM_ROUTE, "hidden_group_people");
  // The roster works without it, and no spouse question is asked.
  if (couples.error) logWarn("Team couples read failed", couples.error, { route: TEAM_ROUTE, step: "team_couple_households" });
  const hidden = hiddenById(hiddenPeople.data);

  const onTeam = new Set<string>();
  const rosterMembers: TeamRosterMember[] = [];
  let hiddenCount = 0;
  for (const row of (members.data ?? []) as unknown as { is_leader: boolean; profile_id: string; profiles: RosterProfile | null }[]) {
    const p = fillPerson(row.profiles, row.profile_id, hidden);
    if (!p) {
      hiddenCount += 1;
      continue;
    }
    onTeam.add(p.id);
    if (p.role === "pending") continue;
    rosterMembers.push({ ...person(p), is_leader: row.is_leader === true });
  }
  const candidates: TeamRosterPerson[] = [];
  for (const row of (groupRows.data ?? []) as unknown as { profile_id: string; profiles: RosterProfile | null }[]) {
    const p = fillPerson(row.profiles, row.profile_id, hidden);
    if (!p || p.role === "pending" || onTeam.has(p.id)) continue;
    candidates.push(person(p));
  }
  rosterMembers.sort((a, b) => (a.is_leader !== b.is_leader ? (a.is_leader ? -1 : 1) : byName(a, b)));
  candidates.sort(byName);
  const coupleHouseholds = ((couples.data ?? []) as { family_id: string }[]).map((row) => row.family_id);
  return { members: rosterMembers, candidates, coupleHouseholds, hiddenCount, ...unreadParts([couples.error, "coupleHouseholds"]) };
}

export async function readTeamSettings(client: SupabaseClient, viewer: Viewer, teamId: string): Promise<ServingTeamSettings | null> {
  const { data, error } = await client
    .from("serving_team_settings")
    .select(SETTINGS_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (error) fail("Team settings read failed", error, TEAM_ROUTE, "serving_team_settings");
  return data ? settingsOf(data as unknown as ServingTeamSettings) : null;
}

export async function readTeamChat(client: SupabaseClient, viewer: Viewer, teamId: string): Promise<boolean> {
  const { data, error } = await client.from("teams").select("chat_enabled").eq("org_id", viewer.orgId).eq("id", teamId).maybeSingle();
  if (error || !data) fail("Team chat read failed", error ?? { code: "no_rows" }, TEAM_ROUTE, "teams");
  return (data as { chat_enabled: boolean }).chat_enabled;
}

export async function readTeamRequestsOpen(client: SupabaseClient, viewer: Viewer, teamId: string): Promise<boolean> {
  const { data, error } = await client.from("teams").select("join_requests_open").eq("org_id", viewer.orgId).eq("id", teamId).maybeSingle();
  if (error || !data) fail("Team requests setting read failed", error ?? { code: "no_rows" }, TEAM_ROUTE, "teams");
  return (data as { join_requests_open: boolean }).join_requests_open;
}

type RequesterProfile = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
  avatar_url: string | null;
};

/**
 * The requests that wait on a team, oldest first. The server returns only the ones the viewer can
 * answer, so everyone else gets none. Someone hidden from the directory is still named.
 */
export async function readTeamRequests(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  teamId: string,
): Promise<TeamRequest[]> {
  const { data, error } = await fetchAll((from, to) =>
    client
      .rpc("team_join_requests_waiting", { _group_id: group.groupId })
      .eq("team_id", teamId)
      .order("asked_at")
      .order("request_id")
      .range(from, to),
  );
  if (error) fail("Team requests read failed", error, TEAM_ROUTE, "team_join_requests_waiting");
  const waiting = (data ?? []) as { request_id: string; profile_id: string; asked_at: string }[];
  if (waiting.length === 0) return [];
  const ids = waiting.map((row) => row.profile_id);
  const [askers, hiddenPeople] = await Promise.all([
    client.from("profiles").select("id, first_name, last_name, preferred_name, suffix, avatar_url").eq("org_id", viewer.orgId).in("id", ids),
    fetchHiddenPeople(client),
  ]);
  if (askers.error) fail("Team requesters read failed", askers.error, TEAM_ROUTE, "profiles");
  if (hiddenPeople.error) fail("Team requesters read failed", hiddenPeople.error, TEAM_ROUTE, "hidden_group_people");
  const people = new Map(
    fillPeople<RequesterProfile>((askers.data ?? []) as RequesterProfile[], ids, hiddenById(hiddenPeople.data)).map((p) => [p.id, p]),
  );
  return waiting.map((row) => {
    const person = people.get(row.profile_id);
    return {
      id: row.request_id,
      profileId: row.profile_id,
      name: person ? personName(person) : "Someone",
      initials: person ? personInitials(person) : "?",
      avatar_url: person?.avatar_url ?? null,
      askedOn: todayIn(viewer.timeZone, new Date(row.asked_at)),
    };
  });
}

function settingsOf(row: ServingTeamSettings): ServingTeamSettings {
  return {
    enabled: row.enabled ?? false,
    reminder_days: row.reminder_days ?? [4, 5],
    schedule: row.schedule === "set" ? "set" : "rolling",
    window_weeks: row.window_weeks,
    date_from: row.date_from,
    date_to: row.date_to,
    extra_weeks: row.extra_weeks ?? 0,
    send_hour: row.send_hour ?? null,
  };
}

/** The server decides who may read the note and when it stops showing, and answers no row otherwise. */
export async function readTeamNote(client: SupabaseClient, viewer: Viewer, teamId: string): Promise<TeamNote | null> {
  const { data, error } = await client.rpc("serving_team_note", { _team_id: teamId });
  if (error) fail("Team note read failed", error, TEAM_ROUTE, "serving_team_note");
  const row = (data as TeamNoteRow[] | null)?.[0];
  return row ? teamNote(row, viewer.timeZone) : null;
}

/** How many people the open dates reach. Only the server knows who has an address or a phone registered. */
export async function readEmailReach(client: SupabaseClient, teamId: string): Promise<number | null> {
  const { data, error } = await client.rpc("serving_team_email_count", { _team_id: teamId });
  if (error) {
    logWarn("Team email count read failed", error, { route: TEAM_ROUTE, step: "serving_team_email_count" });
    return null;
  }
  return typeof data === "number" ? data : null;
}

/** Everything the Teams page shows, read as the web's Teams page reads it. */
export async function readTeamsAdmin(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<ServingTeamsAdminRead> {
  const [teamRead, prayer, permissionRows, led, linkMode] = await Promise.all([
    client
      .from("teams")
      .select(TEAM_ROW_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .order("display_order"),
    // Undefined keeps every roster leader-only, as on the web.
    readPrayerTeamId(client, viewer, group).catch(() => undefined),
    readTeamPermissionRows(client, viewer, group).catch(() => undefined),
    client.from("team_members").select("team_id").eq("org_id", viewer.orgId).eq("profile_id", viewer.userId).eq("is_leader", true),
    client.from("group_settings").select("serving_link_mode").eq("org_id", viewer.orgId).eq("group_id", group.groupId).maybeSingle(),
  ]);
  if (teamRead.error) fail("Teams read failed", teamRead.error, TEAMS_ROUTE, "teams");
  // Without it the viewer is treated as leading no team, as the web does.
  if (led.error) logWarn("Led teams read failed", led.error, { route: TEAMS_ROUTE, step: "led_teams" });
  if (linkMode.error) logWarn("Serving email setting read failed", linkMode.error, { route: TEAMS_ROUTE, step: "group_settings" });

  const teams = (teamRead.data ?? []) as ServingTeamRow[];
  const stored = (linkMode.data as { serving_link_mode: string | null } | null)?.serving_link_mode;
  const read: ServingTeamsAdminRead = {
    teams,
    counts: {},
    settings: {},
    prayerTeamId: prayer,
    ledTeamIds: ((led.data ?? []) as { team_id: string }[]).map((r) => r.team_id),
    permissionTeamIds: permissionRows && teamIdsOf(permissionRows),
    teamPermissions: permissionRows && permissionsByTeam(permissionRows),
    // An unset group takes the default the web app is deployed with, which is signed links.
    linkMode: linkMode.error ? null : stored === "login" ? "login" : "signed",
    ...unreadParts([led.error, "ledTeamIds"]),
  };
  if (teams.length === 0) return read;
  const teamIds = teams.map((t) => t.id);

  const [counts, settings] = await Promise.all([
    fetchAll((from, to) =>
      client
        .from("team_members")
        .select("team_id")
        .eq("org_id", viewer.orgId)
        .in("team_id", teamIds)
        .order("team_id")
        .order("profile_id")
        .range(from, to),
    ),
    client.from("serving_team_settings").select(`team_id, ${SETTINGS_COLUMNS}`).eq("org_id", viewer.orgId).in("team_id", teamIds),
  ]);
  // Showing every team as empty would also drop the member count from Delete team's question.
  if (counts.error) fail("Team member counts read failed", counts.error, TEAMS_ROUTE, "team_members");
  if (settings.error) fail("Serving settings read failed", settings.error, TEAMS_ROUTE, "serving_team_settings");
  for (const row of (counts.data ?? []) as { team_id: string }[]) {
    read.counts[row.team_id] = (read.counts[row.team_id] ?? 0) + 1;
  }
  for (const row of (settings.data ?? []) as unknown as (ServingTeamSettings & { team_id: string })[]) {
    read.settings[row.team_id] = settingsOf(row);
  }
  return read;
}

type StatsSignup = {
  team_id: string;
  serving_signup_attendees:
    | { profile_id: string; profiles: { first_name: string | null; last_name: string | null; preferred_name: string | null; suffix: string | null } | null }[]
    | null;
};

/** How often each member served on each team that lets people sign up, between two dates. */
export async function readServingStats(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  start: string | null,
  end: string | null,
): Promise<ServingStatsRead> {
  const teamRead = await client
    .from("serving_team_settings")
    .select("team_id, teams!inner(name, group_id)")
    .eq("org_id", viewer.orgId)
    .eq("enabled", true)
    .eq("teams.group_id", group.groupId);
  if (teamRead.error) fail("Serving teams read failed", teamRead.error, TEAMS_ROUTE, "stats_teams");
  const teams = ((teamRead.data ?? []) as unknown as { team_id: string; teams: { name: string } | null }[]).map((t) => ({
    team_id: t.team_id,
    name: t.teams?.name ?? "Unknown team",
  }));
  if (teams.length === 0) return { teams, rows: [] };

  const [signups, hiddenPeople] = await Promise.all([
    fetchAll((from, to) => {
      let query = client
        .from("serving_signups")
        .select("id, service_date, team_id, serving_signup_attendees(profile_id, profiles(id, first_name, last_name, preferred_name, suffix))")
        .eq("org_id", viewer.orgId)
        .in(
          "team_id",
          teams.map((t) => t.team_id),
        );
      if (start) query = query.gte("service_date", start);
      if (end) query = query.lte("service_date", end);
      return query.order("service_date", { ascending: false }).order("id").range(from, to);
    }),
    fetchHiddenPeople(client),
  ]);
  if (signups.error) fail("Serving history read failed", signups.error, TEAMS_ROUTE, "stats_signups");
  if (hiddenPeople.error) fail("Serving history read failed", hiddenPeople.error, TEAMS_ROUTE, "hidden_group_people");
  return { teams, rows: servingTally((signups.data ?? []) as unknown as StatsSignup[], hiddenById(hiddenPeople.data)) };
}

/** Each attendee's turns by team, most first, then by name. */
export function servingTally(signups: StatsSignup[], hidden: HiddenById = NO_HIDDEN_PEOPLE): ServingStatsRead["rows"] {
  const counts = new Map<string, Map<string, number>>();
  const names = new Map<string, string>();
  for (const signup of signups) {
    for (const a of signup.serving_signup_attendees ?? []) {
      const person = fillPerson(a.profiles, a.profile_id, hidden);
      if (!person) continue;
      if (!names.has(a.profile_id)) names.set(a.profile_id, personName(person));
      const byTeam = counts.get(a.profile_id) ?? new Map<string, number>();
      byTeam.set(signup.team_id, (byTeam.get(signup.team_id) ?? 0) + 1);
      counts.set(a.profile_id, byTeam);
    }
  }
  return [...counts.entries()]
    .map(([profileId, byTeam]) => {
      const row = { profileId, name: names.get(profileId) ?? "", counts: {} as Record<string, number>, total: 0 };
      for (const [teamId, n] of byTeam) {
        row.counts[teamId] = n;
        row.total += n;
      }
      return row;
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

