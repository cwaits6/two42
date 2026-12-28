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
vi.mock("@/components/serving/AskToJoin", () => ({ AskToJoin: () => null }));
vi.mock("@/components/serving/TeamAbout", () => ({ TeamAbout: () => null }));
vi.mock("@/components/serving/TeamFiles", () => ({ TeamFiles: () => null }));
vi.mock("@/components/serving/TeamJoinRequests", () => ({ TeamJoinRequests: () => null }));

const { default: ServingSchedulePage } = await import("./page");
const { ServingSchedule } = await import("@/components/serving/ServingSchedule");
const { ServingHistory } = await import("@/components/serving/ServingHistory");
const { TeamRoster } = await import("@/components/serving/TeamRoster");
const { TeamMemberList } = await import("@/components/serving/TeamMemberList");
const { TeamNote } = await import("@/components/serving/TeamNote");
const { EmailTeamButton } = await import("@/components/serving/EmailTeamButton");
const { ServingSettingsDialog } = await import("@/components/serving/ServingSettingsDialog");
const { AskToJoin } = await import("@/components/serving/AskToJoin");
const { TeamAbout } = await import("@/components/serving/TeamAbout");
const { TeamFiles } = await import("@/components/serving/TeamFiles");
const { TeamJoinRequests } = await import("@/components/serving/TeamJoinRequests");
const { ErrorState } = await import("@/components/states/ErrorState");
const { redirect } = await import("next/navigation");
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
  teams: { id: "team", name: "Greeters", description: null, color: null, join_requests_open: false },
  serving_team_settings: { team_id: "team", enabled: true, schedule: "rolling", window_weeks: 8 },
  team_members: { is_leader: false },
};
/** What serving_team_access() says of the team: on it, with sign-ups on, unless a test says otherwise. */
const ACCESS = {
  team_id: "team",
  signups_on: true,
  sees_dates: true,
  can_answer: false,
  on_team: true,
  request_asked_at: null as string | null,
  can_open: true,
};
/** A group member who is not on the team, holds nothing and has not asked. */
const OUTSIDER = { ...ACCESS, sees_dates: false, on_team: false };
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

async function render(
  tables: Record<string, PagedTable>,
  singles: Record<string, unknown> = SINGLES,
  access: Partial<typeof ACCESS> = {},
) {
  const fake = pagedTestClient({
    singles,
    rpcs: { serving_team_email_count: 3 },
    tables: { serving_team_access: [{ ...ACCESS, ...access }], ...tables },
  });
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

describe("ServingSchedulePage and the households with a couple", () => {
  afterEach(() => vi.mocked(logError).mockClear());

  it("hands the roster every household the database names, past one page", async () => {
    const { fake, propsOf } = await render({
      team_members: ROSTER,
      serving_signups: [],
      team_couple_households: rowsOf(1001, (i) => ({ family_id: `f${i}` })),
    });
    expect(propsOf(TeamRoster)?.coupleHouseholds).toHaveLength(1001);
    expect(orderOf(fake.readsOf("team_couple_households")[0])).toEqual(["family_id"]);
  });

  it("keeps the roster and names no household when the read fails, and logs it", async () => {
    const { propsOf } = await render({
      team_members: ROSTER,
      serving_signups: [],
      team_couple_households: { error: { code: "XX000", message: "boom" } },
    });
    expect(propsOf(TeamRoster)).toMatchObject({ coupleHouseholds: [] });
    expect((propsOf(TeamRoster) as { members: unknown[] }).members).toHaveLength(3);
    expect(logError).toHaveBeenCalledWith("team couples read failed", expect.anything(), { route: "/g/[groupId]/serving/[teamId]" });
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
    expect(fake.readsOf("team_couple_households")).toHaveLength(0);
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
        teams: { id: "team", name: "Greeters", description: null, color: null, join_requests_open: false },
        serving_team_settings: { team_id: "team", enabled: true, schedule: "rolling", window_weeks: 8 },
        team_members: { is_leader: false },
      },
      rpcs: { serving_team_email_count: 3 },
      tables: {
        serving_team_access: [ACCESS],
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
    const { fake, propsOf } = await render(tables([NOTE_ROW]), { ...SINGLES, team_members: null }, OUTSIDER);
    expect(fake.readsOf("serving_team_note")).toHaveLength(0);
    expect(propsOf(TeamNote)).toBeUndefined();
  });

  it("never asks for the note while signing up is off for the team", async () => {
    const { fake, propsOf } = await render(
      tables([NOTE_ROW]),
      { ...SINGLES, serving_team_settings: { ...SINGLES.serving_team_settings, enabled: false } },
      { signups_on: false },
    );
    expect(fake.readsOf("serving_team_note")).toHaveLength(0);
    expect(propsOf(TeamNote)).toBeUndefined();
  });
});

describe("ServingSchedulePage and who sees the team's dates", () => {
  afterEach(() => {
    Object.assign(viewer, { role: "leader", permissions: ["teams"] });
    vi.mocked(redirect).mockClear();
    vi.mocked(logError).mockClear();
  });
  const member = () => Object.assign(viewer, { role: "member", permissions: [] });
  const offTeam = { ...SINGLES, team_members: null };
  const signupsOff = { ...SINGLES, serving_team_settings: null };
  const DESCRIBED = { ...SINGLES.teams, description: "Greets at the door." };

  it("shows a member who is not on the team the description and the members, and asks for no dates", async () => {
    member();
    const { fake, elements, propsOf } = await render(
      { team_members: ROSTER, serving_signups: [signup("s", "2999-01-03")] },
      { ...offTeam, teams: DESCRIBED, serving_team_settings: null },
      OUTSIDER,
    );
    expect(redirect).not.toHaveBeenCalled();
    expect(fake.readsOf("serving_signups")).toHaveLength(0);
    expect(propsOf(ServingSchedule)).toBeUndefined();
    expect(propsOf(ServingHistory)).toBeUndefined();
    expect(propsOf(TeamMemberList)).toBeDefined();
    // The description takes the place of the line that counts the open dates.
    expect(elements.some((element) => element.props?.subtitle === "Greets at the door.")).toBe(true);
    // Nothing says a person can ask while the team takes no requests, or that dates are hidden.
    expect(propsOf(AskToJoin)).toBeUndefined();
    expect(JSON.stringify(elements.map((element) => element.props?.children).filter((c) => typeof c === "string"))).not.toMatch(
      /sign up|hidden/i,
    );
  });

  it("offers Ask to join on a team that takes requests, with sign-ups on or off", async () => {
    member();
    const asking = { ...offTeam, teams: { ...SINGLES.teams, join_requests_open: true } };
    expect((await render({ team_members: ROSTER }, asking, OUTSIDER)).propsOf(AskToJoin)).toEqual({
      teamId: "team",
      request: { askedAt: null },
    });
    const off = await render({ team_members: ROSTER }, { ...asking, serving_team_settings: null }, { ...OUTSIDER, signups_on: false });
    expect(off.propsOf(AskToJoin)).toEqual({ teamId: "team", request: { askedAt: null } });
    expect(off.propsOf(ServingSchedule)).toBeUndefined();
  });

  it("shows Request sent while the person's request waits, also once the team stopped taking requests", async () => {
    member();
    const { propsOf, fake } = await render({ team_members: ROSTER }, offTeam, {
      ...OUTSIDER,
      signups_on: false,
      request_asked_at: "2026-11-01T12:00:00Z",
    });
    expect(propsOf(AskToJoin)).toEqual({ teamId: "team", request: { askedAt: "2026-11-01T12:00:00Z" } });
    expect(fake.readsOf("serving_signups")).toHaveLength(0);
  });

  it("offers nothing to ask to someone on the team, or who can answer for it", async () => {
    member();
    const asking = { ...SINGLES, teams: { ...SINGLES.teams, join_requests_open: true } };
    expect((await render({ team_members: ROSTER }, asking)).propsOf(AskToJoin)).toBeUndefined();
    Object.assign(viewer, { role: "member", permissions: ["teams"] });
    const manager = await render({ team_members: ROSTER }, { ...asking, team_members: null }, { ...ACCESS, on_team: false, can_answer: true });
    expect(manager.propsOf(AskToJoin)).toBeUndefined();
  });

  it("sends a person who can't open the team's page back to Serving", async () => {
    member();
    await render({ team_members: ROSTER }, { ...offTeam, serving_team_settings: null }, { ...OUTSIDER, signups_on: false, can_open: false });
    expect(redirect).toHaveBeenCalledWith("/g/group/serving");
  });

  it("opens for a person on the team with sign-ups and requests both off, with no dates", async () => {
    member();
    const { fake, propsOf } = await render({ team_members: ROSTER }, signupsOff, { signups_on: false });
    expect(redirect).not.toHaveBeenCalled();
    expect(propsOf(TeamMemberList)).toBeDefined();
    expect(propsOf(ServingSchedule)).toBeUndefined();
    expect(fake.readsOf("serving_signups")).toHaveLength(0);
  });

  it("keeps the dates for someone who manages the team while sign-ups are off, as before", async () => {
    const { propsOf } = await render({ team_members: ROSTER, serving_signups: [] }, signupsOff, {
      signups_on: false,
      on_team: false,
    });
    expect(propsOf(ServingSchedule)).toBeDefined();
  });

  it("says the team couldn't be loaded when what the person may open can't be read", async () => {
    member();
    const { propsOf, fake } = await render({
      team_members: ROSTER,
      serving_team_access: { error: { code: "57014", message: "timeout" } },
    });
    expect(propsOf(ErrorState)).toEqual({ thing: "the team" });
    expect(propsOf(TeamMemberList)).toBeUndefined();
    expect(fake.readsOf("serving_signups")).toHaveLength(0);
    expect(logError).toHaveBeenCalledWith("team access read failed", expect.anything(), {
      route: "/g/[groupId]/serving/[teamId]",
    });
  });
});

describe("ServingSchedulePage and the requests to join the team", () => {
  afterEach(() => {
    Object.assign(viewer, { role: "leader", permissions: ["teams"] });
    vi.mocked(logError).mockClear();
  });
  const WAITING = [
    { request_id: "r1", team_id: "team", profile_id: "isaac", asked_at: "2026-11-02T03:30:00Z" },
    { request_id: "r9", team_id: "other-team", profile_id: "henry", asked_at: "2026-11-03T15:00:00Z" },
    { request_id: "r2", team_id: "team", profile_id: "hana", asked_at: "2026-11-04T15:00:00Z" },
  ];
  const answering = { can_answer: true };
  const tables = (waiting: PagedTable, note: PagedTable = []) => ({
    team_members: ROSTER,
    serving_signups: [],
    serving_team_note: note,
    // The page asks the function for one team's rows.
    team_join_requests_waiting: Array.isArray(waiting)
      ? (calls: [string, ...unknown[]][]) =>
          (waiting as typeof WAITING).filter((row) =>
            calls.every(([method, column, value]) => method !== "eq" || column !== "team_id" || row.team_id === value),
          )
      : waiting,
    profiles: [{ id: "isaac", first_name: "Isaac", last_name: "Seedly", preferred_name: null, suffix: null, avatar_url: "isaac.jpg" }],
    hidden_group_people: [hiddenPerson("hana")],
  });

  it("lists this team's waiting requests oldest first, above the note and the dates, with no address or phone", async () => {
    const note = { note: "Bring a coat.", sent_at: "2026-11-02T03:30:00Z", sender_first_name: "Ava", sender_last_name: "Sampleton", sender_preferred_name: null, sender_suffix: null };
    const { elements, propsOf, fake } = await render(tables(WAITING, [note]), SINGLES, answering);
    const { requests } = propsOf(TeamJoinRequests) as { requests: Record<string, unknown>[] };
    expect(requests.map((r) => [r.id, r.name, r.avatarUrl])).toEqual([
      ["r1", "Isaac Seedly", "isaac.jpg"],
      // Hidden from the directory: their name and photo are all the page is told.
      ["r2", "Hana Hidden", null],
    ]);
    // Late on the 1st in the church's zone, already the 2nd in UTC.
    expect(requests[0].asked).toMatch(/^Asked Sun, Nov 1/);
    expect(Object.keys(requests[0]).sort()).toEqual(["asked", "avatarUrl", "id", "initials", "name"]);
    const asked = fake.readsOf("profiles").find((read) => read.calls.some(([method]) => method === "in"))!;
    expect(asked.calls.find(([method]) => method === "select")?.[1]).toBe(
      "id, first_name, last_name, preferred_name, suffix, avatar_url",
    );
    const order = elements
      .map((element) => element.type)
      .filter((type) => [TeamJoinRequests, TeamNote, ServingSchedule].includes(type as never));
    expect(order).toEqual([TeamJoinRequests, TeamNote, ServingSchedule]);
  });

  it("shows no section while no request waits on this team", async () => {
    const { propsOf } = await render(tables([WAITING[1]]), SINGLES, answering);
    expect(propsOf(TeamJoinRequests)).toBeUndefined();
  });

  it("never asks for the requests for someone who can't answer them", async () => {
    Object.assign(viewer, { role: "member", permissions: [] });
    const { fake, propsOf } = await render(tables(WAITING));
    expect(fake.readsOf("team_join_requests_waiting")).toHaveLength(0);
    expect(propsOf(TeamJoinRequests)).toBeUndefined();
  });

  it("says the requests couldn't be loaded when the read fails, and keeps the dates", async () => {
    const { propsOf } = await render(tables({ error: { code: "57014", message: "timeout" } }), SINGLES, answering);
    expect(propsOf(TeamJoinRequests)).toEqual({ requests: null });
    expect(propsOf(ServingSchedule)).toBeDefined();
    expect(logError).toHaveBeenCalledWith("team join requests read failed", expect.anything(), {
      route: "/g/[groupId]/serving/[teamId]",
    });
  });

  it("gives Team settings the switch as saved and the help for who approves", async () => {
    const { propsOf } = await render(tables([]), { ...SINGLES, teams: { ...SINGLES.teams, join_requests_open: true } });
    expect((propsOf(ServingSettingsDialog) as { requests: unknown }).requests).toEqual({
      open: true,
      help: "Members of the group who aren't on this team can ask to join it. Requests wait on the team's page until someone approves or declines them.",
    });
  });
});

describe("ServingSchedulePage and what the team's page holds to read", () => {
  afterEach(() => {
    Object.assign(viewer, { role: "leader", permissions: ["teams"] });
    vi.mocked(redirect).mockClear();
    vi.mocked(logError).mockClear();
  });
  const member = () => Object.assign(viewer, { role: "member", permissions: [] });
  const ITEMS = [{ id: "i1", kind: "link", title: "Slides", url: "https://slides.example.test" }];
  const ABOUT = { about: "What we do." };
  const failed = { error: { code: "57014", message: "timeout" } };
  const off = { ...OUTSIDER, signups_on: false };
  const outside = { ...SINGLES, team_members: null, serving_team_settings: null };
  const order = (elements: Element[]) =>
    elements
      .map((element) => element.type)
      .filter((type) => [ServingSchedule, TeamAbout, TeamFiles, TeamRoster, TeamMemberList].includes(type as never));
  /** The classes of the box right around a section, or around the pair. */
  const boxAround = (elements: Element[], type: unknown) =>
    elements
      .filter((element) => [element.props?.children].flat().some((child) => (child as Element | null)?.type === type))
      .at(-1)?.props?.className as string | undefined;

  it("shows a member the sections that hold something, with no way to edit, before the team's members", async () => {
    member();
    const { elements, propsOf, fake } = await render(
      { team_members: ROSTER, team_page_items: ITEMS },
      { ...outside, team_pages: ABOUT },
      off,
    );
    expect(redirect).not.toHaveBeenCalled();
    expect(propsOf(TeamAbout)).toEqual({ teamId: "team", read: { text: "What we do.", failed: false }, canEdit: false });
    expect(propsOf(TeamFiles)).toEqual({ teamId: "team", items: ITEMS, canEdit: false });
    expect(order(elements)).toEqual([TeamAbout, TeamFiles, TeamMemberList]);
    for (const table of ["team_pages", "team_page_items"]) {
      const calls = fake.readsOf(table)[0].calls;
      expect(calls).toContainEqual(["eq", "org_id", "org"]);
      expect(calls).toContainEqual(["eq", "team_id", "team"]);
    }
    expect(orderOf(fake.readsOf("team_page_items")[0])).toEqual(["position", "created_at", "id"]);
  });

  it("leaves an empty section out for a member, and gives the other the full width", async () => {
    member();
    const about = await render({ team_members: ROSTER }, { ...outside, team_pages: ABOUT }, off);
    expect(about.propsOf(TeamFiles)).toBeUndefined();
    expect(boxAround(about.elements, TeamAbout) ?? "").not.toContain("grid-cols-2");
    const files = await render({ team_members: ROSTER, team_page_items: ITEMS }, outside, off);
    expect(files.propsOf(TeamAbout)).toBeUndefined();
    expect(boxAround(files.elements, TeamFiles) ?? "").not.toContain("grid-cols-2");
  });

  it.each([
    ["a leader", { role: "leader", permissions: ["teams"] }, { ...SINGLES, team_members: null }],
    ["someone with Manage teams", { role: "member", permissions: ["teams"] }, { ...SINGLES, team_members: null }],
    ["the team's lead", { role: "member", permissions: [] }, { ...SINGLES, team_members: { is_leader: true } }],
  ])("shows %s both sections while they are empty, to edit", async (_who, group, singles) => {
    Object.assign(viewer, group);
    const { propsOf } = await render({ team_members: ROSTER, group_members: [], serving_signups: [] }, singles);
    expect(propsOf(TeamAbout)).toEqual({ teamId: "team", read: { text: null, failed: false }, canEdit: true });
    expect(propsOf(TeamFiles)).toEqual({ teamId: "team", items: [], canEdit: true });
  });

  it("puts them after the dates and before the team's people, across both columns side by side", async () => {
    const { elements } = await render(
      { team_members: ROSTER, group_members: [], serving_signups: [], team_page_items: ITEMS },
      { ...SINGLES, team_pages: ABOUT },
    );
    expect(order(elements)).toEqual([ServingSchedule, TeamAbout, TeamFiles, TeamRoster]);
    expect(boxAround(elements, TeamAbout)).toContain("@4xl:grid-cols-2");
    expect(elements.some((element) => String(element.props?.className).includes("@4xl:col-span-2 @4xl:col-start-1 @4xl:row-start-3"))).toBe(true);
  });

  it("leaves no second column for a person who sees no dates", async () => {
    member();
    const { elements } = await render({ team_members: ROSTER }, { ...outside, team_pages: ABOUT }, off);
    expect(elements.some((element) => String(element.props?.className).includes("minmax(0,3fr)"))).toBe(false);
  });

  it("says which section couldn't be loaded and shows the rest of the page, to a member too", async () => {
    member();
    const { propsOf } = await render({ team_members: ROSTER, team_page_items: failed }, { ...outside, team_pages: failed }, off);
    expect(propsOf(TeamAbout)).toMatchObject({ read: { text: null, failed: true }, canEdit: false });
    expect(propsOf(TeamFiles)).toMatchObject({ items: null, canEdit: false });
    expect(propsOf(TeamMemberList)).toBeDefined();
    expect(vi.mocked(logError).mock.calls.map(([what]) => what)).toEqual([
      "team About read failed",
      "team links and PDFs read failed",
    ]);
  });

  it("says what the team's members get while sign-ups are off, and not to someone kept from the dates while they are on", async () => {
    member();
    const given = { team_members: ROSTER, team_permissions: [{ permission: "prayer" }] };
    const line = (elements: Element[]) => elements.some((e) => [e.props?.children].flat().includes("Members get: "));
    expect(line((await render(given, outside, { ...off, on_team: true })).elements)).toBe(true);
    expect(line((await render(given, outside, OUTSIDER)).elements)).toBe(false);
  });
});
