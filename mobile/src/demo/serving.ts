// Serving for the demo backend. The seed has the Serving Team and nothing
// else: who is on it, its sign-up settings, its dates and the second team are
// the demo's own, so the simulator flow has a schedule to show.
import type {
  ServingBackend,
  ServingIndexRead,
  ServingLinkMode,
  ServingPerson,
  ServingSettings,
  ServingSignup,
  ServingTeam,
  ServingTeamRead,
  ServingTeamRow,
  ServingTeamSettings,
  TeamRequest,
  TeamRosterMember,
  TeamRosterPerson,
} from "@/data/servingBackend";
import { emailSentCopy } from "@/data/servingTeamWrites";
import { managesTeams } from "@/data/servingBackend";
import type { GroupPermission } from "@/data/groupPermissions";
import type { GroupMembership } from "@/data/types";
import { ASSIGN_CHANGE_COPY, ASSIGN_TAKEN_COPY } from "@/shared/assignCopy";
import { bookingMessage, type BookedDate, type BookingOutcome } from "@/shared/bookingOutcome";
import { spousesOnTeam } from "@/shared/couple";
import { failureMessage } from "@/shared/errorCopy";
import { servingCards, teamCoverage } from "@/shared/servingCards";
import { formatMonthDay, pastServiceDates, teamServiceDates, todayIn, upcomingServiceDates } from "@/shared/servingDates";
import type { TeamRequestCount } from "@/shared/servingCards";
import { personInitials, personName, spouseFirstName } from "@/shared/servingDisplay";
import { TEAM_REQUEST_COPY, approvedLine, type TeamAccess } from "@/shared/teamRequests";
import { teamNote } from "@/shared/teamNote";

import { servingTally } from "@/data/servingTeamReads";

import type { DemoDeletions } from "./deletion";
import type { DemoTeamPages } from "./teamPage";
import { demoStoredPhoto } from "./photos";
import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";

const ZONE = "America/New_York";
const GROUP_A = DEMO_GROUPS[0].id;

export const DEMO_SERVING_TEAM = "b0000000-0000-0000-0000-000000000001";
/** Takes requests to join, and starts with two waiting. */
export const DEMO_WELCOME_TEAM = "b0000000-0000-0000-0000-000000000002";
const WELCOME_TEAM = DEMO_WELCOME_TEAM;

const TEAMS: (ServingTeamRow & { group_id: string })[] = [
  {
    id: DEMO_SERVING_TEAM,
    group_id: GROUP_A,
    name: "Serving Team",
    description: "Signs up to serve on Sundays",
    color: "#7C9885",
    icon: "hand-helping",
    is_serving_role: true,
    join_requests_open: false,
    display_order: 0,
  },
  {
    id: WELCOME_TEAM,
    group_id: GROUP_A,
    name: "Welcome Team",
    description: "Greets people at the door",
    color: null,
    icon: "users",
    is_serving_role: true,
    join_requests_open: true,
    display_order: 1,
  },
];

/** The group a demo team belongs to, for a serving link to open its page. */
export function demoTeamGroup(teamId: string): string | null {
  return TEAMS.find((t) => t.id === teamId)?.group_id ?? null;
}

const SETTINGS: Record<string, ServingTeamSettings> = {
  [DEMO_SERVING_TEAM]: {
    enabled: true,
    schedule: "rolling",
    window_weeks: 8,
    date_from: null,
    date_to: null,
    extra_weeks: 2,
    reminder_days: [4, 5],
    send_hour: null,
  },
};

const id = (first: string, last: string) => DEMO_PEOPLE.find((p) => p.first_name === first && p.last_name === last)!.id;
const AVA = id("Ava", "Sampleton");
const NOAH = id("Noah", "Sampleton");
const HENRY = id("Henry", "Mockingham");
const CHLOE = id("Chloe", "Mockingham");
const GRACE = id("Grace", "Testwell");
const OWEN = id("Owen", "Testwell");
const MIA = id("Mia", "Fakeworth");
const ETHAN = id("Ethan", "Placeholder");

const ROSTERS: Record<string, { profile_id: string; is_leader: boolean }[]> = {
  [DEMO_SERVING_TEAM]: [
    { profile_id: AVA, is_leader: true },
    { profile_id: NOAH, is_leader: false },
    { profile_id: HENRY, is_leader: false },
    { profile_id: CHLOE, is_leader: false },
  ],
  [WELCOME_TEAM]: [
    { profile_id: GRACE, is_leader: true },
    { profile_id: OWEN, is_leader: false },
  ],
};

type StoredRequest = { id: string; team_id: string; profile_id: string; asked_at: string };
const DAY_MS = 24 * 60 * 60 * 1000;
/** Oldest first, as the server lists them. */
const seededRequests = (): StoredRequest[] => [
  { id: "7a000000-0000-0000-0000-000000000001", team_id: WELCOME_TEAM, profile_id: MIA, asked_at: new Date(Date.now() - 2 * DAY_MS).toISOString() },
  { id: "7a000000-0000-0000-0000-000000000002", team_id: WELCOME_TEAM, profile_id: ETHAN, asked_at: new Date(Date.now() - DAY_MS).toISOString() },
];

type Stored = { id: string; team_id: string; service_date: string; created_by: string; assigned_by: string | null; attendeeIds: string[] };

/** How the rest of the demo backend shows a person now: their name and household with any edits made in the session. */
export type DemoServingPeople = {
  name: (profileId: string) => Omit<ServingPerson, "id">;
  household: (profileId: string) => { family_id: string | null; relationship: string };
};

/** Each seeded group's members, and whether each can sign in. */
const groupMembers = (groupId: string) => DEMO_PEOPLE.filter((p) => p.groups.some((g) => g.id === groupId));
const hasLogin = (profileId: string) => DEMO_PEOPLE.find((p) => p.id === profileId)?.email != null;

const SEEDED: DemoServingPeople = {
  name: (profileId) => {
    const p = DEMO_PEOPLE.find((person) => person.id === profileId);
    return { first_name: p?.first_name ?? null, last_name: p?.last_name ?? null, preferred_name: null, suffix: null };
  },
  household: (profileId) => {
    const p = DEMO_PEOPLE.find((person) => person.id === profileId);
    return { family_id: p?.family_id ?? null, relationship: p?.relationship ?? "" };
  },
};

export function createDemoServing(
  me: () => string,
  people: DemoServingPeople = SEEDED,
  deletions?: DemoDeletions,
  pages?: Pick<DemoTeamPages, "hasReading" | "drop">,
): ServingBackend {
  return createDemoServingStore(me, people, deletions, pages).backend;
}

/** Serving's backend, and what the demo's Messages asks of the same teams. */
export type DemoServingStore = {
  backend: ServingBackend;
  /** Whether the team's chat is on, as it is until someone turns it off; false for no such team. */
  teamChatOn: (teamId: string) => boolean;
  /** Whether the person is on the team now. */
  onTeam: (teamId: string, profileId: string) => boolean;
  /** The group's teams as they are now, with who is on each. */
  teamsIn: (groupId: string) => { id: string; name: string; memberIds: string[]; leadIds: string[] }[];
  /** How many requests wait on each of the group's teams for the viewer to answer, for Home's To do. */
  waitingRequests: (group: GroupMembership) => TeamRequestCount[];
  /** What the team gives its members; the one record of it, which Group settings also saves to. */
  permissionsOf: (teamId: string) => GroupPermission[];
  setPermissions: (teamId: string, permissions: GroupPermission[]) => void;
};

export function createDemoServingStore(
  me: () => string,
  people: DemoServingPeople = SEEDED,
  deletions?: DemoDeletions,
  pages?: Pick<DemoTeamPages, "hasReading" | "drop">,
): DemoServingStore {
  const named = (profileId: string): ServingPerson => ({ id: profileId, ...people.name(profileId) });
  // Each backend holds its own copy, so a session's changes to teams start from the seed.
  let teamRows = TEAMS.map((t) => ({ ...t }));
  const rosters: Record<string, { profile_id: string; is_leader: boolean }[]> = Object.fromEntries(
    Object.entries(ROSTERS).map(([teamId, rows]) => [teamId, rows.map((r) => ({ ...r }))]),
  );
  const settingsOf: Record<string, ServingTeamSettings> = Object.fromEntries(
    Object.entries(SETTINGS).map(([teamId, row]) => [teamId, { ...row, reminder_days: [...row.reminder_days] }]),
  );
  const linkModes: Record<string, ServingLinkMode> = {};
  const chatOff = new Set<string>();
  const teamGrants = new Map<string, GroupPermission[]>();
  const permissionsOf = (teamId: string) => teamGrants.get(teamId) ?? [];
  let requests = seededRequests();
  let nextRequest = requests.length;
  let nextTeam = 2;
  const rosterPerson = (profileId: string): TeamRosterPerson => ({
    ...named(profileId),
    avatar_url: demoStoredPhoto(profileId),
    ...people.household(profileId),
    has_login: hasLogin(profileId),
  });
  const byName = (a: ServingPerson, b: ServingPerson) => personName(a).localeCompare(personName(b));
  const today = () => todayIn(ZONE);
  const upcoming = upcomingServiceDates(8, today());
  const past = pastServiceDates("2000-01-01", today()).slice(0, 3);
  let next = 0;
  const stored = (service_date: string, created_by: string, attendeeIds: string[]): Stored => ({
    id: `5e000000-0000-0000-0000-${String(++next).padStart(12, "0")}`,
    team_id: DEMO_SERVING_TEAM,
    service_date,
    created_by,
    assigned_by: null,
    attendeeIds,
  });
  let signups: Stored[] = [
    stored(past[2], HENRY, [HENRY, CHLOE]),
    stored(past[0], AVA, [AVA]),
    stored(upcoming[0], AVA, [AVA, NOAH]),
    stored(upcoming[2], CHLOE, [CHLOE]),
  ];

  // The newest note sent with each team's open dates, and the last of those dates.
  const notes: Record<string, { note: string; sent_at: string; sent_by: string | null; lastDate: string }> = {
    [DEMO_SERVING_TEAM]: {
      note: "We especially need help on the last two Sundays.\nThank you for serving!",
      sent_at: new Date().toISOString(),
      sent_by: AVA,
      lastDate: upcoming[upcoming.length - 1],
    },
  };

  const deleted = new Set<string>();
  // As the server's delete does: a date shared with someone stays with them, and one left with nobody
  // goes if it is still to come or they booked it.
  deletions?.onDelete((profileId) => {
    deleted.add(profileId);
    // A note stays, without its sender's name.
    for (const sent of Object.values(notes)) if (sent.sent_by === profileId) sent.sent_by = null;
    for (const teamId of Object.keys(rosters)) rosters[teamId] = rosters[teamId].filter((r) => r.profile_id !== profileId);
    requests = requests.filter((r) => r.profile_id !== profileId);
    signups = signups.flatMap((s) => {
      if (s.created_by !== profileId && !s.attendeeIds.includes(profileId)) return [s];
      const attendeeIds = s.attendeeIds.filter((a) => a !== profileId);
      if (attendeeIds.length) return [{ ...s, attendeeIds, created_by: s.created_by === profileId ? attendeeIds[0] : s.created_by }];
      return s.service_date >= today() || s.created_by === profileId ? [] : [{ ...s, attendeeIds }];
    });
  });

  const inGroup = (groupId: string) =>
    teamRows.filter((t) => t.group_id === groupId).sort((a, b) => a.display_order - b.display_order);
  const servingSettings = (teamId: string): ServingSettings | undefined => {
    const row = settingsOf[teamId];
    if (!row) return undefined;
    const { reminder_days: _days, send_hour: _hour, ...settings } = row;
    return settings;
  };
  const signup = (s: Stored): ServingSignup => ({
    id: s.id,
    service_date: s.service_date,
    created_by: s.created_by,
    assigned_by: s.assigned_by,
    attendees: s.attendeeIds.map((profileId) => ({ ...named(profileId), ...people.household(profileId) })),
  });
  // As the web app's route decides it: whoever is on a date and is not me or my spouse stays on it.
  const staying = (s: Stored) => {
    const self = people.household(me());
    const couple = (p: { family_id: string | null; relationship: string }) =>
      p.family_id !== null && (p.relationship === "primary" || p.relationship === "spouse");
    return s.attendeeIds.filter((profileId) => {
      if (profileId === me()) return false;
      const other = people.household(profileId);
      return !(couple(self) && couple(other) && other.family_id === self.family_id);
    });
  };
  const membership = (teamId: string) => rosters[teamId]?.find((m) => m.profile_id === me()) ?? null;
  const teamOf = (team: ServingTeamRow & { group_id: string }): ServingTeam => ({
    id: team.id,
    name: team.name,
    description: team.description,
    color: team.color,
    is_serving_role: team.is_serving_role,
    join_requests_open: team.join_requests_open,
  });
  // As serving_team_access() decides it. The demo has no prayer team.
  const accessOf = (team: { id: string; join_requests_open: boolean }, group: GroupMembership): TeamAccess => {
    const own = membership(team.id);
    const manages = managesTeams(group);
    const mine = requests.find((r) => r.team_id === team.id && r.profile_id === me());
    const signups_on = settingsOf[team.id]?.enabled === true;
    return {
      team_id: team.id,
      signups_on,
      sees_dates: !!own || manages,
      can_answer: permissionsOf(team.id).length > 0 ? group.isLeader : manages || own?.is_leader === true,
      on_team: !!own,
      request_asked_at: mine?.asked_at ?? null,
      can_open: signups_on || !!own || manages || team.join_requests_open || !!mine || pages?.hasReading(team.id) === true,
    };
  };
  const answerable = (group: GroupMembership) =>
    requests.filter((r) => {
      const team = inGroup(group.groupId).find((t) => t.id === r.team_id);
      return !!team && accessOf(team, group).can_answer;
    });

  const backend: ServingBackend = {
    async servingOffered(_viewer, group) {
      return (
        managesTeams(group) ||
        inGroup(group.groupId).some(
          (t) => membership(t.id) || t.join_requests_open || accessOf(t, group).request_asked_at || pages?.hasReading(t.id),
        )
      );
    },

    async servingTeams(_viewer, group): Promise<ServingIndexRead> {
      const teams = inGroup(group.groupId).map(teamOf);
      const read: ServingIndexRead = { today: today(), teams, access: {}, settings: {}, rosters: {}, memberships: {}, covered: {} };
      for (const team of teams) {
        const access = accessOf(team, group);
        read.access[team.id] = access;
        const settings = servingSettings(team.id);
        if (settings && access.sees_dates) read.settings[team.id] = settings;
        read.rosters[team.id] = (rosters[team.id] ?? []).map((m) => ({
          ...named(m.profile_id),
          avatar_url: demoStoredPhoto(m.profile_id),
          is_leader: m.is_leader,
        }));
        const own = membership(team.id);
        if (own) read.memberships[team.id] = own.is_leader;
        if (!access.sees_dates) continue;
        read.covered[team.id] = signups.filter((s) => s.team_id === team.id && s.service_date >= read.today).map((s) => s.service_date);
      }
      return read;
    },

    async servingTeam(_viewer, group, teamId): Promise<ServingTeamRead | null> {
      const row = inGroup(group.groupId).find((t) => t.id === teamId);
      if (!row) return null;
      const team = teamOf(row);
      const access = accessOf(row, group);
      if (!access.can_open) return null;
      const settings = access.sees_dates ? (servingSettings(teamId) ?? null) : null;
      const own = membership(teamId);
      const dates = settings ? teamServiceDates(settings, today()) : [];
      const self = people.household(me());
      const couple = (relationship: string) => relationship === "primary" || relationship === "spouse";
      const spouse =
        self.family_id && couple(self.relationship)
          ? (rosters[teamId] ?? [])
              .map((m) => ({ id: m.profile_id, ...people.household(m.profile_id) }))
              .find((p) => p.id !== me() && p.family_id === self.family_id && couple(p.relationship))
          : undefined;
      const mine = access.sees_dates ? signups.filter((s) => s.team_id === teamId) : [];
      return {
        today: today(),
        team,
        access,
        settings,
        membership: own ? { is_leader: own.is_leader } : null,
        dates,
        signups: mine.filter((s) => dates.includes(s.service_date)).map(signup),
        past: mine
          .filter((s) => s.service_date < (dates[0] ?? today()))
          .sort((a, b) => b.service_date.localeCompare(a.service_date))
          .map(signup),
        self,
        spouse: spouse ? { id: spouse.id, name: spouseFirstName(named(spouse.id)) } : null,
      };
    },

    async servingSignUp(input) {
      const taken = (date: string) => signups.some((s) => s.team_id === input.teamId && s.service_date === date);
      if (input.date < today()) return { ok: false, message: failureMessage("sign you up", 400) };
      if (taken(input.date)) {
        return { ok: false, message: failureMessage("sign you up", 409, { 409: "Someone just signed up for that date. Thank you anyway." }) };
      }
      const booked: BookedDate[] = [];
      let stopped: BookingOutcome["stopped"] = null;
      for (const date of [input.date, ...input.extraDates]) {
        if (taken(date)) {
          stopped = { date, reason: "taken" };
          break;
        }
        const row = { ...stored(date, me(), input.attendeeIds), team_id: input.teamId };
        signups.push(row);
        booked.push({ date, signupId: row.id, created: true });
      }
      return { ok: true, message: bookingMessage({ booked, stopped }, (date) => formatMonthDay(date, input.today)) };
    },

    async servingChange(signupId, attendeeIds) {
      const row = signups.find((s) => s.id === signupId);
      if (!row) return { ok: false, message: failureMessage("change who's serving", 404) };
      if (staying(row).length > 0) return { ok: false, message: failureMessage("change who's serving", 409) };
      row.attendeeIds = attendeeIds;
      return { ok: true, message: "Saved." };
    },

    async servingCancel(signupId) {
      const row = signups.find((s) => s.id === signupId);
      if (!row) return { ok: false, message: failureMessage("cancel this serving", 404) };
      if (staying(row).length > 0) {
        if (row.attendeeIds.includes(me())) {
          row.attendeeIds = row.attendeeIds.filter((profileId) => profileId !== me());
          return { ok: true, message: "You're off this date." };
        }
        // Only the team's lead removes a date they are not on.
        if (!membership(row.team_id)?.is_leader) return { ok: false, message: failureMessage("cancel this serving", 403) };
      }
      signups = signups.filter((s) => s.id !== signupId);
      return { ok: true, message: "Serving cancelled." };
    },

    async servingAssign({ teamId, date, signupId }, profileIds) {
      const action = signupId ? "change who's serving" : "add them to the date";
      const no = (status: number) => ({
        ok: false,
        message: failureMessage(action, status, signupId ? ASSIGN_CHANGE_COPY : ASSIGN_TAKEN_COPY),
      });
      const row = signupId ? signups.find((s) => s.id === signupId) : undefined;
      if (signupId && !row) return no(404);
      // A date someone took themselves is theirs to change.
      if (row && !row.assigned_by) return no(403);
      const team = row?.team_id ?? teamId;
      const settings = servingSettings(team);
      if (!settings?.enabled) return no(404);
      const onDate = row?.service_date ?? date;
      if (!teamServiceDates(settings, today()).includes(onDate)) return no(400);
      if (!row && signups.some((s) => s.team_id === team && s.service_date === onDate)) return no(409);
      if (!profileIds.length || !profileIds.every((p) => rosters[team]?.some((m) => m.profile_id === p))) return no(403);
      if (profileIds.length > 1) {
        const couple = spousesOnTeam((rosters[team] ?? []).map((m) => ({ id: m.profile_id, ...people.household(m.profile_id) })));
        if (profileIds.length !== 2 || couple.get(profileIds[0]) !== profileIds[1]) return no(400);
      }
      if (row) {
        const added = profileIds.some((p) => !row.attendeeIds.includes(p));
        Object.assign(row, { attendeeIds: profileIds, created_by: profileIds[0], assigned_by: added ? me() : row.assigned_by });
      } else signups.push({ ...stored(onDate, profileIds[0], profileIds), team_id: team, assigned_by: me() });
      return { ok: true, message: "" };
    },

    async servingHome(viewer, group) {
      if (group.isLeader) return [];
      const teams = inGroup(group.groupId).filter((t) => settingsOf[t.id]?.enabled);
      const coverage = teamCoverage(
        teams.map((t) => ({ ...servingSettings(t.id)!, team_id: t.id, teams: { name: t.name } })),
        signups.map((s) => ({
          team_id: s.team_id,
          service_date: s.service_date,
          teams: { name: teamRows.find((t) => t.id === s.team_id)?.name ?? "" },
          serving_signup_attendees: s.attendeeIds.map((profile_id) => ({ profile_id })),
        })),
        viewer.userId,
        today(),
      );
      const myTeamIds = teams.filter((t) => membership(t.id)).map((t) => t.id);
      return servingCards(coverage, myTeamIds, group.groupId, today());
    },

    async servingPrayerTeam() {
      return null;
    },

    async servingPermissionTeams(_viewer, group) {
      return inGroup(group.groupId)
        .map((t) => t.id)
        .filter((teamId) => permissionsOf(teamId).length > 0);
    },

    async servingTeamRoster(_viewer, group, teamId) {
      const rows = rosters[teamId] ?? [];
      const onTeam = new Set(rows.map((r) => r.profile_id));
      const members: TeamRosterMember[] = rows
        .map((r) => ({ ...rosterPerson(r.profile_id), is_leader: r.is_leader }))
        .sort((a, b) => (a.is_leader !== b.is_leader ? (a.is_leader ? -1 : 1) : byName(a, b)));
      const candidates = groupMembers(group.groupId)
        .filter((p) => !onTeam.has(p.id) && !deleted.has(p.id))
        .map((p) => rosterPerson(p.id))
        .sort(byName);
      const coupleHousehold = (id: string) => {
        const { family_id, relationship } = people.household(id);
        return !deleted.has(id) && ["primary", "spouse"].includes(relationship) ? family_id : null;
      };
      const couples = new Map<string, number>();
      for (const p of DEMO_PEOPLE) {
        const familyId = coupleHousehold(p.id);
        if (familyId) couples.set(familyId, (couples.get(familyId) ?? 0) + 1);
      }
      // Only households reached through the team's group, as the server answers.
      const inTeamGroup = new Set(groupMembers(group.groupId).map((p) => coupleHousehold(p.id)));
      const coupleHouseholds = [...couples]
        .filter(([familyId, count]) => count === 2 && inTeamGroup.has(familyId))
        .map(([familyId]) => familyId);
      return { members, candidates, coupleHouseholds, hiddenCount: 0 };
    },

    async servingSetMember(person, team, member) {
      const rows = rosters[team.id] ?? [];
      if (member) {
        if (rows.some((r) => r.profile_id === person.id)) {
          return { ok: false, message: `${person.name} is already on ${team.name}.` };
        }
        // A seat given any way answers the person's waiting request.
        requests = requests.filter((r) => !(r.team_id === team.id && r.profile_id === person.id));
        rosters[team.id] = [...rows, { profile_id: person.id, is_leader: false }];
        return { ok: true, message: `Added ${person.name} to ${team.name}.` };
      }
      if (!rows.some((r) => r.profile_id === person.id)) {
        return { ok: false, message: failureMessage(`remove ${person.name} from ${team.name}`) };
      }
      rosters[team.id] = rows.filter((r) => r.profile_id !== person.id);
      return { ok: true, message: `Removed ${person.name} from ${team.name}.` };
    },

    async servingSetLead(teamId, profileId, lead) {
      const row = rosters[teamId]?.find((r) => r.profile_id === profileId);
      if (!row) return { ok: false, message: failureMessage("change the team lead") };
      row.is_leader = lead;
      return { ok: true, message: "" };
    },

    async servingTeamSettings(_viewer, teamId) {
      const row = settingsOf[teamId];
      return row ? { ...row, reminder_days: [...row.reminder_days] } : null;
    },

    async servingSaveSettings(_viewer, teamId, input) {
      settingsOf[teamId] = {
        ...input,
        date_from: input.schedule === "set" ? input.date_from : null,
        date_to: input.schedule === "set" ? input.date_to : null,
      };
      return { ok: true, message: "Team settings saved." };
    },

    async servingTeamChat(_viewer, teamId) {
      if (!teamRows.some((t) => t.id === teamId)) throw new Error("no such team");
      return !chatOff.has(teamId);
    },

    async servingSetTeamChat(teamId, on) {
      if (!teamRows.some((t) => t.id === teamId)) return { ok: false, message: "Couldn’t change Team chat. Try again." };
      if (on) chatOff.delete(teamId);
      else chatOff.add(teamId);
      return { ok: true, message: "" };
    },

    async servingTeamRequestsOpen(_viewer, teamId) {
      const team = teamRows.find((t) => t.id === teamId);
      if (!team) throw new Error("no such team");
      return team.join_requests_open;
    },

    async servingSetTeamRequests(teamId, on) {
      const team = teamRows.find((t) => t.id === teamId);
      if (!team) return { ok: false, message: failureMessage(`change ${TEAM_REQUEST_COPY.setting}`) };
      team.join_requests_open = on;
      return { ok: true, message: "" };
    },

    async servingTeamRequests(viewer, group, teamId): Promise<TeamRequest[]> {
      return answerable(group)
        .filter((r) => r.team_id === teamId)
        .map((r) => ({
          id: r.id,
          profileId: r.profile_id,
          name: personName(named(r.profile_id)),
          initials: personInitials(named(r.profile_id)),
          avatar_url: demoStoredPhoto(r.profile_id),
          askedOn: todayIn(viewer.timeZone, new Date(r.asked_at)),
        }));
    },

    async servingAskToJoin(teamId) {
      const team = teamRows.find((t) => t.id === teamId);
      if (!team) return { ok: false, message: TEAM_REQUEST_COPY.askFailed };
      if (membership(teamId)) return { ok: false, message: TEAM_REQUEST_COPY.alreadyOn };
      if (!team.join_requests_open) return { ok: false, message: TEAM_REQUEST_COPY.notTaking };
      // Asking twice leaves one request.
      if (!requests.some((r) => r.team_id === teamId && r.profile_id === me())) {
        requests.push({
          id: `7a000000-0000-0000-0000-${String(++nextRequest).padStart(12, "0")}`,
          team_id: teamId,
          profile_id: me(),
          asked_at: new Date().toISOString(),
        });
      }
      return { ok: true, message: "" };
    },

    async servingCancelRequest(teamId, askedAt) {
      requests = requests.filter((r) => !(r.team_id === teamId && r.profile_id === me() && r.asked_at === askedAt));
      return { ok: true, message: TEAM_REQUEST_COPY.cancelled };
    },

    async servingAnswerRequest(request, approve) {
      const found = requests.find((r) => r.id === request.id);
      if (!found) return { ok: false, message: TEAM_REQUEST_COPY.notWaiting, gone: true };
      requests = requests.filter((r) => r.id !== request.id);
      if (!approve) return { ok: true, message: TEAM_REQUEST_COPY.declined };
      // Approval seats a member, never a team lead.
      rosters[found.team_id] = [...(rosters[found.team_id] ?? []), { profile_id: found.profile_id, is_leader: false }];
      return { ok: true, message: approvedLine(request.name) };
    },

    async servingEmailReach(teamId) {
      return (rosters[teamId] ?? []).filter((r) => hasLogin(r.profile_id)).length;
    },

    async servingTeamNote(viewer, group, teamId) {
      const sent = notes[teamId];
      if (!sent || !settingsOf[teamId]?.enabled || sent.lastDate < today()) return null;
      if (!inGroup(group.groupId).some((t) => t.id === teamId)) return null;
      if (!membership(teamId) && !managesTeams(group)) return null;
      const sender = sent.sent_by ? named(sent.sent_by) : null;
      return teamNote(
        {
          note: sent.note,
          sent_at: sent.sent_at,
          sender_first_name: sender?.first_name ?? null,
          sender_last_name: sender?.last_name ?? null,
          sender_preferred_name: sender?.preferred_name ?? null,
          sender_suffix: sender?.suffix ?? null,
        },
        viewer.timeZone,
      );
    },

    async servingEmailTeam(teamId, message) {
      if (!settingsOf[teamId]?.enabled) return { ok: false, message: failureMessage("ask the team", 404) };
      const settings = servingSettings(teamId);
      const dates = settings ? teamServiceDates(settings, today()) : [];
      const open = dates.filter((d) => !signups.some((s) => s.team_id === teamId && s.service_date === d));
      if (message.trim() && open.length > 0) {
        notes[teamId] = { note: message.trim(), sent_at: new Date().toISOString(), sent_by: me(), lastDate: open[open.length - 1] };
      }
      // The demo sends nothing; it answers as the web app would.
      return { ok: true, message: emailSentCopy((rosters[teamId] ?? []).filter((r) => hasLogin(r.profile_id)).length) };
    },

    async servingTeamsAdmin(_viewer, group) {
      const teams = inGroup(group.groupId).map(({ group_id: _group, ...team }) => team);
      const counts: Record<string, number> = {};
      const settings: Record<string, ServingTeamSettings> = {};
      for (const team of teams) {
        if (rosters[team.id]?.length) counts[team.id] = rosters[team.id].length;
        if (settingsOf[team.id]) settings[team.id] = { ...settingsOf[team.id] };
      }
      const ledTeamIds = Object.entries(rosters)
        .filter(([, rows]) => rows.some((r) => r.profile_id === me() && r.is_leader))
        .map(([teamId]) => teamId);
      const giving = teams.filter((t) => permissionsOf(t.id).length > 0);
      return {
        teams,
        counts,
        settings,
        prayerTeamId: null,
        ledTeamIds,
        permissionTeamIds: giving.map((t) => t.id),
        teamPermissions: Object.fromEntries(giving.map((t) => [t.id, [...permissionsOf(t.id)]])),
        linkMode: linkModes[group.groupId] ?? "signed",
      };
    },

    async servingSaveTeam(groupId, teamId, form, nextOrder) {
      if (!form.name.trim()) return { ok: false, message: "Team name is required." };
      const fields = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        color: form.color || null,
        icon: form.icon || null,
        is_serving_role: form.is_serving_role,
      };
      if (teamId) {
        const row = teamRows.find((t) => t.id === teamId && t.group_id === groupId);
        if (!row) return { ok: false, message: failureMessage("save the team") };
        Object.assign(row, fields);
        return { ok: true, message: "Team updated." };
      }
      const id = `b0000000-0000-0000-0000-${String(++nextTeam).padStart(12, "0")}`;
      teamRows = [...teamRows, { id, group_id: groupId, display_order: nextOrder, join_requests_open: false, ...fields }];
      return { ok: true, message: "Team added." };
    },

    async servingDeleteTeam(groupId, teamId) {
      if (!teamRows.some((t) => t.id === teamId && t.group_id === groupId)) {
        return { ok: false, message: failureMessage("delete the team") };
      }
      teamRows = teamRows.filter((t) => t.id !== teamId);
      delete rosters[teamId];
      delete settingsOf[teamId];
      chatOff.delete(teamId);
      teamGrants.delete(teamId);
      pages?.drop(teamId);
      requests = requests.filter((r) => r.team_id !== teamId);
      signups = signups.filter((s) => s.team_id !== teamId);
      return { ok: true, message: "Team deleted." };
    },

    async servingMoveTeam(groupId, team, other) {
      const a = teamRows.find((t) => t.id === team.id && t.group_id === groupId);
      const b = teamRows.find((t) => t.id === other.id && t.group_id === groupId);
      if (!a || !b || a.display_order !== team.display_order || b.display_order !== other.display_order) {
        return { ok: false, message: failureMessage("reorder teams") };
      }
      a.display_order = other.display_order;
      b.display_order = team.display_order;
      return { ok: true, message: "" };
    },

    async servingSaveLinkMode(_viewer, groupId, mode) {
      linkModes[groupId] = mode;
      return { ok: true, message: "Email setting saved." };
    },

    async servingStats(_viewer, group, start, end) {
      const teams = inGroup(group.groupId)
        .filter((t) => settingsOf[t.id]?.enabled)
        .map((t) => ({ team_id: t.id, name: t.name }));
      const ids = new Set(teams.map((t) => t.team_id));
      const counted = signups.filter(
        (s) => ids.has(s.team_id) && (!start || s.service_date >= start) && (!end || s.service_date <= end),
      );
      return {
        teams,
        rows: servingTally(
          counted.map((s) => ({
            team_id: s.team_id,
            serving_signup_attendees: s.attendeeIds.map((profile_id) => ({ profile_id, profiles: people.name(profile_id) })),
          })),
        ),
      };
    },
  };

  const onTeam = (teamId: string, profileId: string) => (rosters[teamId] ?? []).some((r) => r.profile_id === profileId);
  return {
    backend,
    teamChatOn: (teamId) => teamRows.some((t) => t.id === teamId) && !chatOff.has(teamId),
    onTeam,
    permissionsOf,
    setPermissions: (teamId, permissions) => void teamGrants.set(teamId, permissions),
    waitingRequests: (group) => {
      const counts = new Map<string, number>();
      for (const r of answerable(group)) counts.set(r.team_id, (counts.get(r.team_id) ?? 0) + 1);
      return inGroup(group.groupId)
        .filter((t) => counts.has(t.id))
        .map((t) => ({ team_id: t.id, name: t.name, count: counts.get(t.id) ?? 0 }));
    },
    teamsIn: (groupId) =>
      inGroup(groupId).map((t) => ({
        id: t.id,
        name: t.name,
        memberIds: (rosters[t.id] ?? []).map((r) => r.profile_id),
        leadIds: (rosters[t.id] ?? []).filter((r) => r.is_leader).map((r) => r.profile_id),
      })),
  };
}
