import { describe, expect, it, vi } from "vitest";
import { orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { teamServiceDates, todayIn } from "@/lib/serving/dates";

const ZONE = "America/New_York";
const supabase = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabase.current }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async () => ({ id: "group", name: "Group", color: "", role: "member", permissions: [] }),
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => ZONE }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: unknown[]) => urls }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/components/serving/RoleRoster", () => ({ RoleRoster: () => null }));

const { default: ServingPage } = await import("./page");
const { RoleRoster } = await import("@/components/serving/RoleRoster");

type Element = { type?: unknown; props?: { children?: unknown; members?: unknown[] } };

function elementsIn(node: unknown, found: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    for (const child of node) elementsIn(child, found);
    return found;
  }
  if (!node || typeof node !== "object") return found;
  found.push(node as Element);
  return elementsIn((node as Element).props?.children, found);
}

const strings = (elements: Element[]) =>
  elements.map((element) => element.props?.children).filter((child): child is string => typeof child === "string");

describe("ServingPage", () => {
  it("shows every team member and counts every covered date past one page", async () => {
    const dates = teamServiceDates({ schedule: "rolling", window_weeks: 8, date_from: null, date_to: null }, todayIn(ZONE));
    const fake = pagedTestClient({
      tables: {
        teams: [{ id: "team", name: "Greeters", color: null, is_serving_role: true }],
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
