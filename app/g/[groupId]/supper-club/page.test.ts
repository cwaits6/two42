import { createElement, type ReactNode } from "react";
import { prerender } from "react-dom/static.edge";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RotationData, RotationRow } from "./load";

const ME = "me";
const TEXT = "The host makes the main dish.\n\nA simple meal is fine.";

let aboutHosting: string | null;
let rotations: RotationRow[];
let data: RotationData;

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/groups/server", () => ({ requireActiveGroup: async () => ({ id: "g1", name: "Group", isLeader: true, permissions: [] }) }));
vi.mock("@/lib/groups/permissions", () => ({ can: () => true }));
vi.mock("@/lib/groups/settings", () => ({ getGroupSettings: async () => ({ supper_about_hosting: aboutHosting }) }));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: async () => "o1" }));
vi.mock("@/lib/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: ME }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
  return { createClient: async () => ({ from: () => query }) };
});
vi.mock("@/components/supperClub/SupperCard", () => ({ SupperCard: () => createElement("p", null, "A supper") }));
vi.mock("@/components/supperClub/CalendarLinkCard", () => ({ CalendarLinkCard: () => createElement("p", null, "Calendar link") }));
vi.mock("./load", async (actual) => ({
  ...(await actual<typeof import("./load")>()),
  loadRotations: async () => rotations,
  loadRotationData: async () => data,
  loadGroupPeople: async () => [{ id: ME, name: "Ann Lee", firstName: "Ann", familyId: null }],
  loadPeople: async () => [{ id: ME, name: "Ann Lee", firstName: "Ann", familyId: null }],
}));

const { default: SupperClubPage } = await import("./page");

const rotation = (status: string, closes = "2020-01-01") =>
  ({
    id: "r1",
    title: "Winter suppers",
    status,
    format: "new_tables",
    signup_closes_on: closes,
    previous_rotation_id: null,
    bring_list_enabled: false,
    table_size_max: 8,
  }) as unknown as RotationRow;

const none: RotationData = {
  dates: [],
  parties: [],
  members: [],
  addresses: [],
  notes: [],
  unavailable: [],
  tables: [],
  seats: [],
  suppers: [],
  replies: [],
  contributions: [],
};
const party = (status: string): RotationData => ({
  ...none,
  parties: [{ id: "p1", status, can_host: false, seats: null } as unknown as RotationData["parties"][number]],
  members: [{ party_id: "p1", profile_id: ME }],
});
const seated: RotationData = {
  ...party("signed_up"),
  tables: [{ id: "t1", rotation_date_id: null, position: 1 }],
  seats: [{ table_id: "t1", party_id: "p1", left_at: null }],
  suppers: [
    { id: "s1", table_id: "t1", rotation_date_id: "d1", starts_at: "2099-01-01T23:00:00Z", length_minutes: 120, host_party_id: "p1", host_unavailable: false },
    { id: "s2", table_id: "t1", rotation_date_id: "d2", starts_at: "2020-01-01T23:00:00Z", length_minutes: 120, host_party_id: "p1", host_unavailable: false },
  ],
};

async function html(): Promise<string> {
  const page = await SupperClubPage({ params: Promise.resolve({ groupId: "g1" }) });
  const { prelude } = await prerender(page);
  return new Response(prelude).text();
}
const count = (page: string, text: string) => page.split(text).length - 1;

beforeEach(() => {
  aboutHosting = TEXT;
  rotations = [];
  data = none;
});

const STATES: [string, RotationRow[], RotationData, string][] = [
  ["no rotation", [], none, "No Supper club rotation yet"],
  ["a draft", [rotation("draft")], none, "This rotation is a draft."],
  ["sign-ups closed", [rotation("open")], none, "Sign-ups are closed."],
  ["no table", [rotation("published")], none, "Join the waiting list"],
  ["the waiting list", [rotation("published")], party("waitlisted"), "Leave the waiting list"],
  ["a withdrawn sign-up", [rotation("published")], party("withdrawn"), "withdrawn from this rotation"],
  ["a table", [rotation("published")], seated, "Withdraw from this rotation"],
  ["an ended rotation", [rotation("ended")], seated, "Past suppers"],
  ["an ended rotation they weren't in", [rotation("ended")], none, "not at a table"],
];

describe("About hosting on the Supper club page", () => {
  it.each(STATES)("shows once and in full, below the page's own content, with %s", async (_, list, read, own) => {
    rotations = list;
    data = read;
    const page = await html();
    expect(count(page, "About hosting")).toBe(1);
    expect(page).toContain(TEXT);
    expect(page).not.toContain("line-clamp-4");
    expect(page).toContain(own);
    expect(page.indexOf("About hosting")).toBeGreaterThan(page.lastIndexOf(own));
  });

  it.each([
    ["before signing up", none],
    ["once signed up", party("signed_up")],
  ])("shows once, above I can host, while the form shows %s", async (_, read) => {
    rotations = [rotation("open", "2099-01-01")];
    data = read;
    const page = await html();
    expect(count(page, "About hosting")).toBe(1);
    expect(page).toContain(TEXT);
    expect(page.indexOf("About hosting")).toBeLessThan(page.indexOf("I can host"));
    expect(page.indexOf(TEXT)).toBeLessThan(page.indexOf("I can host"));
  });

  it.each([null, "", " \n "])("shows no heading in any state for %j", async (text) => {
    aboutHosting = text;
    for (const [, list, read] of [...STATES, ["the form", [rotation("open", "2099-01-01")], none] as const]) {
      rotations = [...list];
      data = read;
      expect(await html()).not.toContain("About hosting");
    }
  });
});
