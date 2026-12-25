import { afterEach, describe, expect, it, vi } from "vitest";
import { hiddenPerson } from "@/lib/people/testPeople";
import { orderOf, pagedTestClient, rowsOf, type PagedTable } from "@/lib/supabase/pagedTestClient";
import { teamServiceDates, todayIn } from "@/lib/serving/dates";

const ZONE = "America/New_York";
const supabase = vi.hoisted(() => ({ current: null as unknown }));
const viewer = vi.hoisted(() => ({ role: "leader", permissions: ["teams"] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabase.current,
  createServiceClient: async () => ({}),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
// A leader unless a test says otherwise, so the page reads the roster and the group's people to add.
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async () => ({ id: "group", name: "Group", color: "", ...viewer }),
}));
vi.mock("@/lib/groups/prayerTeam", () => ({ getPrayerTeam: async () => null }));
vi.mock("@/lib/serving/server", () => ({ findSpouse: async () => null }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => ZONE }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: unknown[]) => urls }));
vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/components/serving/ServingSchedule", () => ({ ServingSchedule: () => null }));
vi.mock("@/components/serving/ServingHistory", () => ({ ServingHistory: () => null }));
vi.mock("@/components/serving/TeamRoster", () => ({ TeamRoster: () => null }));
vi.mock("@/components/serving/EmailTeamButton", () => ({ EmailTeamButton: () => null }));
vi.mock("@/components/serving/ServingSettingsDialog", () => ({ ServingSettingsDialog: () => null }));

const { default: ServingSchedulePage } = await import("./page");
const { ServingSchedule } = await import("@/components/serving/ServingSchedule");
const { ServingHistory } = await import("@/components/serving/ServingHistory");
const { TeamRoster } = await import("@/components/serving/TeamRoster");
const { TeamMemberList } = await import("@/components/serving/TeamMemberList");
const { TeamNote } = await import("@/components/serving/TeamNote");
const { EmailTeamButton } = await import("@/components/serving/EmailTeamButton");
const { logError } = await import("@/lib/log");

type Element = { type?: unknown; props?: Record<string, unknown> };

function elementsIn(node: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    for (const child of node) elementsIn(child, found);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  found.push(node as Element);
  return elementsIn((node as Element).props?.children, found);
}

const person = (id: string) => ({ id, role: "member", first_name: "Sam", last_name: id, avatar_url: null, has_login: true });
const signup = (id: string, service_date: string) => ({
  id,
  service_date,
  created_by: "me",
  assigned_by: null,
  serving_signup_attendees: [],
});

const SINGLES = {
  profiles: { id: "me", org_id: "org", role: "member", family_id: null, relationship: null },
  teams: { id: "team", name: "Greeters", description: null, color: null },
  serving_team_settings: { team_id: "team", enabled: true, schedule: "rolling", window_weeks: 8 },
  team_members: { is_leader: false },
};
const named = (id: string, first_name: string, over: Record<string, unknown> = {}) => ({
  ...person(id),
  first_name,
  last_name: "Mockingham",
  ...over,
});
const ROSTER = [
  { is_leader: false, profiles: named("henry", "Henry", { family_id: "f1", relationship: "primary" }) },
  { is_leader: true, profiles: named("chloe", "Chloe", { family_id: "f1", relationship: "spouse" }) },
  { is_leader: false, profiles: named("kid", "Kit", { family_id: "f1", relationship: "child" }) },
  { is_leader: false, profiles: named("peer", "Pat", { role: "pending" }) },
  { is_leader: false, profiles: null },
];

async function render(tables: Record<string, PagedTable>, singles: Record<string, unknown> = SINGLES) {
  const fake = pagedTestClient({ singles, rpcs: { serving_team_email_count: 3 }, tables });
  supabase.current = fake.client;
  const elements = elementsIn(await ServingSchedulePage({ params: Promise.resolve({ groupId: "group", teamId: "team" }) }));
  return {
    fake,
    elements,
    propsOf: (component: unknown) => elements.find((element) => element.type === component)?.props,
  };
}

describe("ServingSchedulePage for someone who fills the team's dates", () => {
  it("offers each team member's spouse on the team, and the rest of the group apart from the team", async () => {
    const { propsOf } = await render({
      team_members: ROSTER,
      group_members: [...ROSTER, { profiles: named("isaac", "Isaac", { last_name: "Seedly" }) }],
      serving_signups: [],
    });
    const schedule = propsOf(ServingSchedule) as {
      teamMembers: { id: string; spouse?: { id: string; coupleName: string } }[];
      groupMembers: { id: string; name: string }[];
    };
    expect(schedule.teamMembers.map((m) => [m.id, m.spouse?.id])).toEqual([
      ["chloe", "henry"],
      ["henry", "chloe"],
      ["kid", undefined],
    ]);
    expect(schedule.teamMembers[1].spouse?.coupleName).toBe("Henry & Chloe Mockingham");
    expect(schedule.groupMembers).toMatchObject([{ id: "isaac", name: "Isaac Seedly" }]);
    expect(propsOf(TeamMemberList)).toBeUndefined();
  });

  it("names a hidden person on an upcoming and a past date, and among those who stay when the viewer cancels", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn(ZONE));
    const hana = { profile_id: "hana", profiles: null };
    const mine = { profile_id: "me", profiles: named("me", "Mia", { family_id: null, relationship: null }) };
    const { propsOf } = await render({
      hidden_group_people: [hiddenPerson("hana")],
      serving_signups: (calls) =>
        calls.some(([method]) => method === "lt")
          ? [{ ...signup("past", "2020-01-05"), serving_signup_attendees: [hana] }]
          : [
              { ...signup("alone", dates[0]), serving_signup_attendees: [hana] },
              { ...signup("with-me", dates[1]), serving_signup_attendees: [mine, hana] },
            ],
    });
    const { entries } = propsOf(ServingSchedule) as { entries: Record<string, { label: string; stays: string[] }> };
    expect(entries[dates[0]].label).toBe("Hana Hidden");
    expect(entries[dates[1]].stays).toEqual(["Hana Hidden"]);
    const history = propsOf(ServingHistory) as { entries: { date: string; entry: { label: string } | null }[] };
    expect(history.entries.at(-1)).toMatchObject({ date: "2020-01-05", entry: { label: "Hana Hidden" } });
  });
});

describe("ServingSchedulePage for a member", () => {
  afterEach(() => Object.assign(viewer, { role: "leader", permissions: ["teams"] }));

  it("lists the team's members to read, lead first, and reads nobody else in the group", async () => {
    Object.assign(viewer, { role: "member", permissions: [] });
    const { fake, propsOf } = await render({ team_members: ROSTER, serving_signups: [] });
    const list = propsOf(TeamMemberList) as { members: { id: string; is_leader: boolean }[] };
    expect(list.members.map((m) => [m.id, m.is_leader])).toEqual([
      ["chloe", true],
      ["henry", false],
      ["kid", false],
    ]);
    expect(fake.readsOf("group_members")).toHaveLength(0);
    expect(propsOf(TeamRoster)).toBeUndefined();
    const schedule = propsOf(ServingSchedule) as { teamMembers?: unknown; groupMembers?: unknown };
    expect(schedule.teamMembers).toBeUndefined();
    expect(schedule.groupMembers).toBeUndefined();
  });
});

describe("ServingSchedulePage", () => {
  it("reads the whole roster, the group's people and both ends of the schedule past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn(ZONE));
    const fake = pagedTestClient({
      singles: {
        profiles: { id: "me", org_id: "org", role: "member", family_id: null, relationship: null },
        teams: { id: "team", name: "Greeters", description: null, color: null },
        serving_team_settings: { team_id: "team", enabled: true, schedule: "rolling", window_weeks: 8 },
        team_members: { is_leader: false },
      },
      rpcs: { serving_team_email_count: 3 },
      tables: {
        team_members: rowsOf(1001, (i) => ({ is_leader: false, profiles: person(`member-${i}`) })),
        group_members: rowsOf(1001, (i) => ({ profiles: person(`other-${i}`) })),
        serving_signups: (calls) =>
          calls.some(([method]) => method === "lt")
            ? [...rowsOf(1000, (i) => signup(`past-${i}`, "2026-01-04")), signup("first", "2020-01-05")]
            : [...rowsOf(1000, (i) => signup(`far-${i}`, `2999-${i}`)), signup("soon", dates[0])],
      },
    });
    supabase.current = fake.client;

    const elements = elementsIn(await ServingSchedulePage({ params: Promise.resolve({ groupId: "group", teamId: "team" }) }));
    const propsOf = (component: unknown) => elements.find((element) => element.type === component)!.props!;

    const roster = propsOf(TeamRoster) as { members: unknown[]; candidates: unknown[] };
    expect(roster.members).toHaveLength(1001);
    expect(roster.candidates).toHaveLength(1001);
    const schedule = propsOf(ServingSchedule) as { entries: Record<string, { id: string }> };
    expect(schedule.entries[dates[0]]?.id).toBe("soon");
    const history = propsOf(ServingHistory) as { entries: { date: string; entry: { id: string } | null }[] };
    expect(history.entries.at(-1)).toMatchObject({ date: "2020-01-05", entry: { id: "first" } });

    expect(orderOf(fake.readsOf("team_members").find((read) => orderOf(read).length > 0)!)).toEqual(["profile_id"]);
    expect(orderOf(fake.readsOf("group_members")[0])).toEqual(["profile_id"]);
    for (const read of fake.readsOf("serving_signups")) expect(orderOf(read)).toEqual(["service_date"]);
  });
});

describe("ServingSchedulePage and the note sent with the open dates", () => {
  afterEach(() => Object.assign(viewer, { role: "leader", permissions: ["teams"] }));

  const NOTE_ROW = {
    note: "Nursery is short this month.",
    // Late on the 1st in the church's zone, already the 2nd in UTC.
    sent_at: "2026-11-02T03:30:00Z",
    sender_first_name: "Ava",
    sender_last_name: "Sampleton",
    sender_preferred_name: null,
    sender_suffix: null,
  };
  const tables = (note: PagedTable) => ({ team_members: ROSTER, serving_signups: [], serving_team_note: note });
  /** The components the page shows, in reading order. */
  const orderOfParts = (elements: Element[]) =>
    elements.map((element) => element.type).filter((type) => [EmailTeamButton, TeamNote, ServingSchedule].includes(type as never));

  it("shows a team member the note directly above the dates, dated by the church's day", async () => {
    Object.assign(viewer, { role: "member", permissions: [] });
    const { fake, elements, propsOf } = await render(tables([NOTE_ROW]));
    expect(propsOf(TeamNote)).toMatchObject({
      note: { heading: "Note from Ava Sampleton", sentOn: "2026-11-01", note: "Nursery is short this month." },
      today: todayIn(ZONE),
    });
    expect(orderOfParts(elements)).toEqual([TeamNote, ServingSchedule]);
    expect(fake.readsOf("serving_team_note")[0].calls).toEqual([]);
  });

  it("puts the note between the button that sends one and the dates, for someone who can send it", async () => {
    const { elements } = await render(tables([NOTE_ROW]));
    expect(orderOfParts(elements)).toEqual([EmailTeamButton, TeamNote, ServingSchedule]);
  });

  it("shows nothing where the team has no note to show", async () => {
    const { fake, propsOf } = await render(tables([]));
    expect(fake.readsOf("serving_team_note")).toHaveLength(1);
    expect(propsOf(TeamNote)).toBeUndefined();
  });

  it("says the note couldn't be loaded when the read fails, and keeps the dates", async () => {
    const { propsOf } = await render(tables({ error: { code: "57014", message: "timeout" } }));
    expect(propsOf(TeamNote)).toMatchObject({ note: null });
    expect(propsOf(ServingSchedule)).toBeDefined();
    expect(logError).toHaveBeenCalledWith("team note read failed", expect.anything(), {
      route: "/g/[groupId]/serving/[teamId]",
    });
  });

  it("never asks for the note for a group member who is not on the team", async () => {
    Object.assign(viewer, { role: "member", permissions: [] });
    const { fake, propsOf } = await render(tables([NOTE_ROW]), { ...SINGLES, team_members: null });
    expect(fake.readsOf("serving_team_note")).toHaveLength(0);
    expect(propsOf(TeamNote)).toBeUndefined();
    expect((propsOf(ServingSchedule) as { canSignUp: boolean }).canSignUp).toBe(false);
  });

  it("never asks for the note while signing up is off for the team", async () => {
    const { fake, propsOf } = await render(tables([NOTE_ROW]), {
      ...SINGLES,
      serving_team_settings: { ...SINGLES.serving_team_settings, enabled: false },
    });
    expect(fake.readsOf("serving_team_note")).toHaveLength(0);
    expect(propsOf(TeamNote)).toBeUndefined();
  });
});
