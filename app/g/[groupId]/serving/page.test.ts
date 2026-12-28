import Link from "next/link";
import { afterEach, describe, expect, it, vi } from "vitest";
import { orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { teamServiceDates, todayIn } from "@/lib/serving/dates";

const ZONE = "America/New_York";
const supabase = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase.current }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
const viewer = vi.hoisted(() => ({ role: "member", permissions: [] as string[] }));
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async () => ({ id: "group", name: "Group", color: "", ...viewer }),
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => ZONE }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: unknown[]) => urls }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/components/serving/RoleRoster", () => ({ RoleRoster: () => null }));

const { default: ServingPage } = await import("./page");
const { RoleRoster } = await import("@/components/serving/RoleRoster");

const { ErrorState } = await import("@/components/states/ErrorState");

type Element = { type?: unknown; props?: { children?: unknown; members?: unknown[]; href?: string } };

function elementsIn(node: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    for (const child of node) elementsIn(child, found);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  found.push(node as Element);
  return elementsIn((node as Element).props?.children, found);
}

/** Every piece of text an element holds directly, alone or beside other children. */
const strings = (elements: Element[]) =>
  elements
    .flatMap((element) => element.props?.children)
    .filter((child): child is string => typeof child === "string");

/** What serving_team_access() says of a team for a group member who is on no team and holds nothing. */
const access = (team_id: string, over: Record<string, unknown> = {}) => ({
  team_id,
  signups_on: true,
  sees_dates: false,
  can_answer: false,
  on_team: false,
  request_asked_at: null,
  can_open: true,
  ...over,
});
const team = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  description: null,
  color: null,
  is_serving_role: false,
  join_requests_open: false,
  ...over,
});
const SETTINGS = { enabled: true, schedule: "rolling", window_weeks: 8 };

async function render(tables: Record<string, unknown[] | { error: { code: string; message: string } }>) {
  const fake = pagedTestClient({ tables: { team_members: [], serving_signups: [], serving_team_settings: [], ...tables } });
  supabase.current = fake.client;
  const elements = elementsIn(await ServingPage({ params: Promise.resolve({ groupId: "group" }) }));
  return {
    elements,
    text: strings(elements),
    links: elements.filter((element) => element.type === Link).map((element) => element.props?.href),
  };
}

describe("ServingPage for a member who is not on the team", () => {
  it("shows a sign-up team's card with no line about its dates and nothing about who signs up", async () => {
    const { text, links } = await render({
      teams: [team("Greeters")],
      serving_team_access: [access("Greeters")],
      // The database gives this person neither row; a stray one must still not be counted.
      serving_team_settings: [{ team_id: "Greeters", ...SETTINGS }],
    });
    expect(text.filter((line) => /dates covered|next open/.test(line))).toEqual([]);
    expect(text).not.toContain("Team members sign up");
    expect(text).not.toContain("You can ask to join");
    expect(links).toEqual(["/g/group/serving/Greeters"]);
  });

  it("says they can ask on the card of a team that takes requests, with sign-ups on or off", async () => {
    const { text, links } = await render({
      teams: [team("Greeters", { join_requests_open: true }), team("Prayer", { join_requests_open: true })],
      serving_team_access: [access("Greeters"), access("Prayer", { signups_on: false })],
    });
    expect(text.filter((line) => line === "You can ask to join")).toHaveLength(2);
    expect(links).toEqual(["/g/group/serving/Greeters", "/g/group/serving/Prayer"]);
  });

  it("says Request sent while their request waits, and keeps the card once the team stops taking requests", async () => {
    const { text, links } = await render({
      teams: [team("Prayer")],
      serving_team_access: [access("Prayer", { signups_on: false, request_asked_at: "2026-11-01T12:00:00Z" })],
    });
    expect(text).toContain("Request sent");
    expect(text).not.toContain("You can ask to join");
    expect(links).toEqual(["/g/group/serving/Prayer"]);
  });

  it("lists a serving role with sign-ups off without a link, and leaves out a team that is none of theirs", async () => {
    const { text, links } = await render({
      teams: [team("Ushers", { is_serving_role: true }), team("Staff")],
      serving_team_access: [
        access("Ushers", { signups_on: false, can_open: false }),
        access("Staff", { signups_on: false, can_open: false }),
      ],
    });
    expect(text).toContain("Ushers");
    expect(text).not.toContain("Staff");
    expect(links).toEqual([]);
  });
});

describe("ServingPage and a team with something to read", () => {
  it("lists it under Teams with a link, though it is no serving role and takes no requests", async () => {
    const { text, links } = await render({
      teams: [team("Class team", { description: "Runs the class." })],
      serving_team_access: [access("Class team", { signups_on: false })],
    });
    expect(text).toContain("Teams");
    expect(text).toContain("Runs the class.");
    expect(links).toEqual(["/g/group/serving/Class team"]);
  });
});

describe("ServingPage for the people of a team with sign-ups off", () => {
  afterEach(() => Object.assign(viewer, { role: "member", permissions: [] }));

  it("gives a person on the team its card, with a link to its page", async () => {
    const { text, links } = await render({
      teams: [team("Staff")],
      serving_team_access: [access("Staff", { signups_on: false, on_team: true, sees_dates: true })],
      team_members: [{ team_id: "Staff", is_leader: false, profiles: null }],
    });
    expect(text).toContain("Staff");
    expect(links).toEqual(["/g/group/serving/Staff"]);
  });

  it("gives someone who manages teams every team's card, and says nothing about asking", async () => {
    Object.assign(viewer, { role: "member", permissions: ["teams"] });
    const { text, links } = await render({
      teams: [team("Staff", { join_requests_open: true })],
      serving_team_access: [access("Staff", { signups_on: false, sees_dates: true, can_answer: true })],
    });
    expect(links).toEqual(["/g/group/serving/Staff"]);
    expect(text).not.toContain("You can ask to join");
  });
});

describe("ServingPage", () => {
  it("says the teams couldn't be loaded when what the person may open can't be read", async () => {
    const { elements } = await render({
      teams: [team("Greeters")],
      serving_team_access: { error: { code: "57014", message: "timeout" } },
    });
    expect(elements.some((element) => element.type === ErrorState)).toBe(true);
    expect(elements.some((element) => element.type === Link)).toBe(false);
  });

  it("shows every team member and counts every covered date past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn(ZONE));
    const fake = pagedTestClient({
      tables: {
        teams: [{ id: "team", name: "Greeters", color: null, is_serving_role: true }],
        serving_team_access: [access("team", { sees_dates: true })],
        serving_team_settings: [{ team_id: "team", enabled: true, schedule: "rolling", window_weeks: 8 }],
        team_members: (calls) =>
          calls.some(([method, column]) => method === "eq" && column === "profile_id")
            ? []
            : rowsOf(1001, (i) => ({
                team_id: "team",
                is_leader: false,
                profiles: { id: `p${i}`, role: "member", first_name: "Sam", last_name: `${i}`, avatar_url: null },
              })),
        serving_signups: [
          ...rowsOf(1000, () => ({ team_id: "another", service_date: dates[0] })),
          ...dates.map((service_date) => ({ team_id: "team", service_date })),
        ],
      },
    });
    supabase.current = fake.client;

    const elements = elementsIn(await ServingPage({ params: Promise.resolve({ groupId: "group" }) }));

    const [roster] = elements.filter((element) => element.type === RoleRoster);
    expect(roster.props?.members).toHaveLength(1001);
    expect(strings(elements)).toContain("8 of 8 dates covered");
    expect(orderOf(fake.readsOf("team_members")[0])).toEqual(["team_id", "profile_id"]);
    expect(orderOf(fake.readsOf("serving_signups")[0])).toEqual(["team_id", "service_date"]);
  });
});
