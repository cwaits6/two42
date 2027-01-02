import type { SupabaseClient } from "@supabase/supabase-js";

import { logError, logWarn } from "@/log";
import { fetchAll } from "@/shared/fetchAll";
import { servingCards, teamCoverage, type ServingCard, type ServingSignupRow, type ServingTeamRow } from "@/shared/servingCards";
import { DEFAULT_TEAM_DATES, SIGNUP_SETTINGS_SELECT, teamServiceDates, todayIn } from "@/shared/servingDates";
import { spouseFirstName } from "@/shared/servingDisplay";
import type { TeamAccess } from "@/shared/teamRequests";
import type { PartRead } from "@/shared/unreadParts";

import { ReadError, unreadParts } from "./backend";
import { fetchHiddenPeople, fillPerson, hiddenById, type HiddenById } from "./hiddenPeople";
import {
  type ServingIndexRead,
  type ServingAttendee,
  type ServingPerson,
  type ServingRosterMember,
  type ServingSettings,
  type ServingSignup,
  type ServingTeam,
  type ServingTeamRead,
} from "./servingBackend";
import type { GroupMembership, Viewer } from "./types";

const LIST_ROUTE = "/g/[groupId]/group/serving";
const TEAM_ROUTE = "/g/[groupId]/group/serving/[teamId]";
const HOME_ROUTE = "/g/[groupId]";
const DAY_MS = 24 * 60 * 60 * 1000;

const TEAM_COLUMNS = "id, name, description, color, is_serving_role, join_requests_open";
const PERSON_COLUMNS = "id, first_name, last_name, preferred_name, suffix";
const SIGNUP_SELECT = `id, service_date, created_by, assigned_by, serving_signup_attendees(profile_id, profiles(${PERSON_COLUMNS}, family_id, relationship))`;

/** The two household roles that make a couple, as the sign-up route checks them. */
const COUPLE_RELATIONSHIPS = ["primary", "spouse"];

export function isCoupleMember(p: { family_id: string | null; relationship: string | null }): p is {
  family_id: string;
  relationship: string;
} {
  return p.family_id !== null && COUPLE_RELATIONSHIPS.includes(p.relationship ?? "");
}

function fail(what: string, error: unknown, route: string, step: string): never {
  throw new ReadError(logError(what, error, { route, step }), error);
}

type RosterRow = {
  team_id: string;
  profile_id: string;
  is_leader: boolean;
  profiles: (ServingPerson & { role?: string | null; avatar_url: string | null }) | null;
};

/** A hidden person has no household role to read. */
type AttendeeRow = Omit<ServingAttendee, "relationship"> & { relationship?: ServingAttendee["relationship"] };

type SignupRow = {
  id: string;
  service_date: string;
  created_by: string | null;
  assigned_by: string | null;
  serving_signup_attendees: { profile_id: string; profiles: AttendeeRow | null }[] | null;
};

function signup(row: SignupRow, hidden: HiddenById): ServingSignup {
  const rows = row.serving_signup_attendees ?? [];
  const attendees = rows.flatMap((a): ServingAttendee[] => {
    const person = fillPerson(a.profiles, a.profile_id, hidden);
    return person ? [{ ...person, relationship: person.relationship ?? null }] : [];
  });
  return {
    id: row.id,
    service_date: row.service_date,
    created_by: row.created_by,
    assigned_by: row.assigned_by ?? null,
    attendees,
    hidden: rows.length - attendees.length,
  };
}

/**
 * Whether the group's menu shows Serving, which the server decides. The Group tab
 * reads this on its own, so a failed read costs at most this row.
 */
export async function servingOffered(client: SupabaseClient, _viewer: Viewer, group: GroupMembership): Promise<boolean> {
  const { data, error } = await client.rpc("serving_menu_groups");
  if (error) throw new ReadError(logWarn("Serving row read failed", error, { route: "/g/[groupId]/group", step: "serving_menu_groups" }), error);
  return ((data ?? []) as string[]).includes(group.groupId);
}

export async function readServingTeams(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<ServingIndexRead> {
  const today = todayIn(viewer.timeZone);
  const teamRead = await client
    .from("teams")
    .select(TEAM_COLUMNS)
    .eq("org_id", viewer.orgId)
    .eq("group_id", group.groupId)
    .order("display_order");
  if (teamRead.error) fail("Serving teams read failed", teamRead.error, LIST_ROUTE, "teams");
  const teams = (teamRead.data ?? []) as ServingTeam[];
  const empty: ServingIndexRead = { today, teams, access: {}, settings: {}, rosters: {}, memberships: {}, covered: {} };
  if (teams.length === 0) return empty;
  const teamIds = teams.map((t) => t.id);

  const [access, settings, roster, memberships, signups, hiddenPeople] = await Promise.all([
    // Whether sign-ups are on comes from here: the settings rows come only for the teams whose dates the viewer sees.
    client.rpc("serving_team_access", { _group_id: group.groupId }),
    client.from("serving_team_settings").select(`team_id, ${SIGNUP_SETTINGS_SELECT}`).eq("org_id", viewer.orgId).in("team_id", teamIds),
    fetchAll((from, to) =>
      client
        .from("team_members")
        .select(`team_id, profile_id, is_leader, profiles(${PERSON_COLUMNS}, role, avatar_url)`)
        .eq("org_id", viewer.orgId)
        .in("team_id", teamIds)
        .order("team_id")
        .order("profile_id")
        .range(from, to),
    ),
    client
      .from("team_members")
      .select("team_id, is_leader")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", viewer.userId)
      .in("team_id", teamIds),
    fetchAll((from, to) =>
      client
        .from("serving_signups")
        .select("team_id, service_date")
        .eq("org_id", viewer.orgId)
        .in("team_id", teamIds)
        .gte("service_date", today)
        .order("team_id")
        .order("service_date")
        .range(from, to),
    ),
    fetchHiddenPeople(client),
  ]);
  if (access.error) fail("Team access read failed", access.error, LIST_ROUTE, "serving_team_access");
  if (settings.error) fail("Serving settings read failed", settings.error, LIST_ROUTE, "serving_team_settings");
  if (roster.error) fail("Team rosters read failed", roster.error, LIST_ROUTE, "team_members");
  if (memberships.error) fail("Own teams read failed", memberships.error, LIST_ROUTE, "own_team_members");
  if (signups.error) fail("Serving dates read failed", signups.error, LIST_ROUTE, "serving_signups");
  if (hiddenPeople.error) fail("Hidden people read failed", hiddenPeople.error, LIST_ROUTE, "hidden_group_people");
  const hidden = hiddenById(hiddenPeople.data);

  const read = { ...empty };
  for (const row of (access.data ?? []) as TeamAccess[]) read.access[row.team_id] = row;
  for (const row of (settings.data ?? []) as unknown as (ServingSettings & { team_id: string })[]) {
    read.settings[row.team_id] = row;
  }
  for (const row of (roster.data ?? []) as unknown as RosterRow[]) {
    // A null embed is a profile the viewer may not read; a pending one never signed in.
    const found = fillPerson(row.profiles, row.profile_id, hidden);
    if (!found || found.role === "pending") continue;
    const { role: _role, ...person } = found;
    const member: ServingRosterMember = { ...person, is_leader: row.is_leader };
    read.rosters[row.team_id] = [...(read.rosters[row.team_id] ?? []), member];
  }
  for (const row of (memberships.data ?? []) as { team_id: string; is_leader: boolean }[]) {
    read.memberships[row.team_id] = row.is_leader === true;
  }
  for (const row of (signups.data ?? []) as { team_id: string; service_date: string }[]) {
    read.covered[row.team_id] = [...(read.covered[row.team_id] ?? []), row.service_date];
  }
  return read;
}

/**
 * The viewer's spouse as someone who can serve with them: the other primary
 * or spouse of their household, while that person is on the team. Read as the
 * member, so a spouse row-level security hides is not offered; the sign-up
 * route reads attendees the same way and would refuse them. A failed read
 * leaves the choice out.
 */
export async function findSpouse(
  client: SupabaseClient,
  viewer: Viewer,
  self: { family_id: string | null; relationship: string | null },
  teamId: string,
): Promise<{ spouse: { id: string; name: string } | null } & PartRead> {
  if (!isCoupleMember(self)) return { spouse: null };
  const { data, error } = await client
    .from("team_members")
    .select(`profiles!inner(${PERSON_COLUMNS})`)
    .eq("team_id", teamId)
    .eq("org_id", viewer.orgId)
    .eq("profiles.family_id", self.family_id)
    .in("profiles.relationship", COUPLE_RELATIONSHIPS)
    .neq("profiles.id", viewer.userId)
    .limit(1)
    .maybeSingle();
  if (error) {
    logWarn("Serving spouse read failed", error, { route: TEAM_ROUTE, step: "spouse" });
    return { spouse: null, ...unreadParts([error, "spouse"]) };
  }
  const spouse = (data as { profiles: ServingPerson | null } | null)?.profiles;
  return { spouse: spouse ? { id: spouse.id, name: spouseFirstName(spouse) } : null };
}

export async function readServingTeam(
  client: SupabaseClient,
  viewer: Viewer,
  group: GroupMembership,
  teamId: string,
): Promise<ServingTeamRead | null> {
  const [self, team, settings, membership, accessRead] = await Promise.all([
    client.from("profiles").select("id, family_id, relationship").eq("id", viewer.userId).maybeSingle(),
    client
      .from("teams")
      .select(TEAM_COLUMNS)
      .eq("org_id", viewer.orgId)
      .eq("group_id", group.groupId)
      .eq("id", teamId)
      .maybeSingle(),
    client
      .from("serving_team_settings")
      .select(SIGNUP_SETTINGS_SELECT)
      .eq("org_id", viewer.orgId)
      .eq("team_id", teamId)
      .maybeSingle(),
    client
      .from("team_members")
      .select("is_leader")
      .eq("org_id", viewer.orgId)
      .eq("profile_id", viewer.userId)
      .eq("team_id", teamId)
      .maybeSingle(),
    client.rpc("serving_team_access", { _group_id: group.groupId }),
  ]);
  if (self.error) fail("Own profile read failed", self.error, TEAM_ROUTE, "profiles");
  if (team.error) fail("Serving team read failed", team.error, TEAM_ROUTE, "teams");
  if (settings.error) fail("Serving settings read failed", settings.error, TEAM_ROUTE, "serving_team_settings");
  if (membership.error) fail("Own team read failed", membership.error, TEAM_ROUTE, "team_members");
  if (accessRead.error) fail("Team access read failed", accessRead.error, TEAM_ROUTE, "serving_team_access");
  if (!team.data) return null;
  const access = ((accessRead.data ?? []) as TeamAccess[]).find((row) => row.team_id === teamId);
  if (!access?.can_open) return null;

  const teamSettings = settings.data as unknown as ServingSettings | null;
  const own = membership.data ? { is_leader: membership.data.is_leader === true } : null;

  const today = todayIn(viewer.timeZone);
  const dates = teamServiceDates(teamSettings ?? DEFAULT_TEAM_DATES, today);
  const ownHousehold = {
    family_id: self.data?.family_id ?? null,
    relationship: self.data?.relationship ?? null,
  };
  // The server gives a team's dates only to the people who see them, so nobody else asks.
  const seesDates = access.sees_dates;
  const noRows = Promise.resolve({ data: [], error: null });
  const [signups, past, foundSpouse, hiddenPeople] = await Promise.all([
    seesDates && dates.length > 0
      ? fetchAll((from, to) =>
          client
            .from("serving_signups")
            .select(SIGNUP_SELECT)
            .eq("org_id", viewer.orgId)
            .eq("team_id", teamId)
            .gte("service_date", dates[0])
            .lte("service_date", dates[dates.length - 1])
            .order("service_date")
            .range(from, to),
        )
      : noRows,
    // A team has one signup per date, so the date alone is a unique order.
    seesDates
      ? fetchAll((from, to) =>
          client
            .from("serving_signups")
            .select(SIGNUP_SELECT)
            .eq("org_id", viewer.orgId)
            .eq("team_id", teamId)
            .lt("service_date", dates[0] ?? today)
            .order("service_date", { ascending: false })
            .range(from, to),
        )
      : noRows,
    seesDates ? findSpouse(client, viewer, ownHousehold, teamId) : Promise.resolve({ spouse: null }),
    fetchHiddenPeople(client),
  ]);
  if (signups.error) fail("Serving schedule read failed", signups.error, TEAM_ROUTE, "serving_signups");
  if (past.error) fail("Past serving dates read failed", past.error, TEAM_ROUTE, "past_serving_signups");
  if (hiddenPeople.error) fail("Hidden people read failed", hiddenPeople.error, TEAM_ROUTE, "hidden_group_people");
  const hidden = hiddenById(hiddenPeople.data);

  return {
    today,
    team: team.data as ServingTeam,
    access,
    settings: teamSettings,
    membership: own,
    dates: seesDates ? dates : [],
    signups: ((signups.data ?? []) as unknown as SignupRow[]).map((row) => signup(row, hidden)),
    past: ((past.data ?? []) as unknown as SignupRow[]).map((row) => signup(row, hidden)),
    self: ownHousehold,
    ...foundSpouse,
  };
}

/** Home's serving cards, from the reads the web's Home makes. A leader gets none: theirs is a To do. */
export async function readServingHome(client: SupabaseClient, viewer: Viewer, group: GroupMembership): Promise<ServingCard[]> {
  if (group.isLeader) return [];
  const today = todayIn(viewer.timeZone);
  const lastDate = new Date(Date.parse(`${today}T00:00:00Z`) + 366 * DAY_MS).toISOString().slice(0, 10);
  const [teams, mine, signups] = await Promise.all([
    client
      .from("serving_team_settings")
      .select("team_id, schedule, window_weeks, date_from, date_to, teams!inner(name, group_id)")
      .eq("org_id", viewer.orgId)
      .eq("enabled", true)
      .eq("teams.group_id", group.groupId),
    client.from("team_members").select("team_id").eq("org_id", viewer.orgId).eq("profile_id", viewer.userId),
    fetchAll((from, to) =>
      client
        .from("serving_signups")
        .select("team_id, service_date, teams!inner(name, group_id), serving_signup_attendees(profile_id)")
        .eq("org_id", viewer.orgId)
        .eq("teams.group_id", group.groupId)
        .gte("service_date", today)
        .lte("service_date", lastDate)
        .order("service_date")
        .order("id")
        .range(from, to),
    ),
  ]);
  if (teams.error) fail("Home serving teams read failed", teams.error, HOME_ROUTE, "serving_team_settings");
  if (mine.error) fail("Home own teams read failed", mine.error, HOME_ROUTE, "team_members");
  if (signups.error) fail("Home serving dates read failed", signups.error, HOME_ROUTE, "serving_signups");
  const coverage = teamCoverage(
    (teams.data ?? []) as unknown as ServingTeamRow[],
    (signups.data ?? []) as unknown as ServingSignupRow[],
    viewer.userId,
    today,
  );
  const myTeamIds = ((mine.data ?? []) as { team_id: string }[]).map((m) => m.team_id);
  return servingCards(coverage, myTeamIds, group.groupId, today);
}
