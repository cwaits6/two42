// Serving for the demo backend. The seed has the Serving Team and nothing
// else: who is on it, its sign-up settings, its dates and the second team are
// the demo's own, so the simulator flow has a schedule to show.
import type {
  ServingBackend,
  ServingIndexRead,
  ServingPerson,
  ServingSettings,
  ServingSignup,
  ServingTeam,
  ServingTeamRead,
} from "@/data/servingBackend";
import { managesTeams } from "@/data/servingBackend";
import { bookingMessage, type BookedDate, type BookingOutcome } from "@/shared/bookingOutcome";
import { failureMessage } from "@/shared/errorCopy";
import { servingCards, teamCoverage } from "@/shared/servingCards";
import { formatMonthDay, pastServiceDates, teamServiceDates, todayIn, upcomingServiceDates } from "@/shared/servingDates";
import { spouseFirstName } from "@/shared/servingDisplay";

import { demoStoredPhoto } from "./photos";
import { DEMO_GROUPS, DEMO_PEOPLE } from "./seedPeople";

const ZONE = "America/New_York";
const GROUP_A = DEMO_GROUPS[0].id;

export const DEMO_SERVING_TEAM = "b0000000-0000-0000-0000-000000000001";
const WELCOME_TEAM = "b0000000-0000-0000-0000-000000000002";

const TEAMS: (ServingTeam & { group_id: string })[] = [
  {
    id: DEMO_SERVING_TEAM,
    group_id: GROUP_A,
    name: "Serving Team",
    description: "Signs up to serve on Sundays",
    color: "#7C9885",
    is_serving_role: true,
  },
  {
    id: WELCOME_TEAM,
    group_id: GROUP_A,
    name: "Welcome Team",
    description: "Greets people at the door",
    color: null,
    is_serving_role: true,
  },
];

/** The group a demo team belongs to, for a serving link to open its page. */
export function demoTeamGroup(teamId: string): string | null {
  return TEAMS.find((t) => t.id === teamId)?.group_id ?? null;
}

const SETTINGS: Record<string, ServingSettings> = {
  [DEMO_SERVING_TEAM]: { enabled: true, schedule: "rolling", window_weeks: 8, date_from: null, date_to: null, extra_weeks: 2 },
};

const id = (first: string, last: string) => DEMO_PEOPLE.find((p) => p.first_name === first && p.last_name === last)!.id;
const AVA = id("Ava", "Sampleton");
const NOAH = id("Noah", "Sampleton");
const HENRY = id("Henry", "Mockingham");
const CHLOE = id("Chloe", "Mockingham");
const GRACE = id("Grace", "Testwell");
const OWEN = id("Owen", "Testwell");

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

/** A group's seeded teams and who is on each, for the prayer team setting. */
export function demoGroupTeams(groupId: string): { id: string; name: string; memberIds: string[] }[] {
  return TEAMS.filter((t) => t.group_id === groupId).map((t) => ({
    id: t.id,
    name: t.name,
    memberIds: (ROSTERS[t.id] ?? []).map((m) => m.profile_id),
  }));
}

type Stored = { id: string; team_id: string; service_date: string; created_by: string; attendeeIds: string[] };

/** How the rest of the demo backend shows a person now: their name and household with any edits made in the session. */
export type DemoServingPeople = {
  name: (profileId: string) => Omit<ServingPerson, "id">;
  household: (profileId: string) => { family_id: string | null; relationship: string };
};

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

export function createDemoServing(me: () => string, people: DemoServingPeople = SEEDED): ServingBackend {
  const named = (profileId: string): ServingPerson => ({ id: profileId, ...people.name(profileId) });
  const today = () => todayIn(ZONE);
  const upcoming = upcomingServiceDates(8, today());
  const past = pastServiceDates("2000-01-01", today()).slice(0, 3);
  let next = 0;
  const stored = (service_date: string, created_by: string, attendeeIds: string[]): Stored => ({
    id: `5e000000-0000-0000-0000-${String(++next).padStart(12, "0")}`,
    team_id: DEMO_SERVING_TEAM,
    service_date,
    created_by,
    attendeeIds,
  });
  let signups: Stored[] = [
    stored(past[2], HENRY, [HENRY, CHLOE]),
    stored(past[0], AVA, [AVA]),
    stored(upcoming[0], AVA, [AVA, NOAH]),
    stored(upcoming[2], CHLOE, [CHLOE]),
  ];

  const inGroup = (groupId: string) => TEAMS.filter((t) => t.group_id === groupId);
  const signup = (s: Stored): ServingSignup => ({
    id: s.id,
    service_date: s.service_date,
    created_by: s.created_by,
    attendees: s.attendeeIds.map(named),
  });
  const membership = (teamId: string) => ROSTERS[teamId]?.find((m) => m.profile_id === me()) ?? null;

  return {
    async servingOffered(_viewer, group) {
      return managesTeams(group) || inGroup(group.groupId).some((t) => membership(t.id));
    },

    async servingTeams(_viewer, group): Promise<ServingIndexRead> {
      const teams = inGroup(group.groupId);
      const read: ServingIndexRead = { today: today(), teams, settings: {}, rosters: {}, memberships: {}, covered: {} };
      for (const team of teams) {
        if (SETTINGS[team.id]) read.settings[team.id] = SETTINGS[team.id];
        read.rosters[team.id] = (ROSTERS[team.id] ?? []).map((m) => ({
          ...named(m.profile_id),
          avatar_url: demoStoredPhoto(m.profile_id),
          is_leader: m.is_leader,
        }));
        const own = membership(team.id);
        if (own) read.memberships[team.id] = own.is_leader;
        read.covered[team.id] = signups.filter((s) => s.team_id === team.id && s.service_date >= read.today).map((s) => s.service_date);
      }
      return read;
    },

    async servingTeam(_viewer, group, teamId): Promise<ServingTeamRead | null> {
      const team = inGroup(group.groupId).find((t) => t.id === teamId);
      if (!team) return null;
      const settings = SETTINGS[teamId] ?? null;
      const own = membership(teamId);
      if (!settings?.enabled && !(managesTeams(group) || own?.is_leader)) return null;
      const dates = settings ? teamServiceDates(settings, today()) : [];
      const self = people.household(me());
      const couple = (relationship: string) => relationship === "primary" || relationship === "spouse";
      const spouse =
        self.family_id && couple(self.relationship)
          ? (ROSTERS[teamId] ?? [])
              .map((m) => ({ id: m.profile_id, ...people.household(m.profile_id) }))
              .find((p) => p.id !== me() && p.family_id === self.family_id && couple(p.relationship))
          : undefined;
      const mine = signups.filter((s) => s.team_id === teamId);
      return {
        today: today(),
        team,
        settings,
        membership: own ? { is_leader: own.is_leader } : null,
        dates,
        signups: mine.filter((s) => dates.includes(s.service_date)).map(signup),
        past: mine
          .filter((s) => s.service_date < (dates[0] ?? today()))
          .sort((a, b) => b.service_date.localeCompare(a.service_date))
          .map(signup),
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
      row.attendeeIds = attendeeIds;
      return { ok: true, message: "Saved." };
    },

    async servingCancel(signupId) {
      if (!signups.some((s) => s.id === signupId)) return { ok: false, message: failureMessage("cancel this serving", 404) };
      signups = signups.filter((s) => s.id !== signupId);
      return { ok: true, message: "Serving cancelled." };
    },

    async servingHome(viewer, group) {
      if (group.isLeader) return [];
      const teams = inGroup(group.groupId).filter((t) => SETTINGS[t.id]?.enabled);
      const coverage = teamCoverage(
        teams.map((t) => ({ ...SETTINGS[t.id], team_id: t.id, teams: { name: t.name } })),
        signups.map((s) => ({
          team_id: s.team_id,
          service_date: s.service_date,
          teams: { name: TEAMS.find((t) => t.id === s.team_id)!.name },
          serving_signup_attendees: s.attendeeIds.map((profile_id) => ({ profile_id })),
        })),
        viewer.userId,
        today(),
      );
      const myTeamIds = teams.filter((t) => membership(t.id)).map((t) => t.id);
      return servingCards(coverage, myTeamIds, group.groupId, today());
    },
  };
}
