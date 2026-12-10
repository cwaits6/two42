import { describe, expect, it, vi } from "vitest";
import { orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { teamServiceDates, todayIn } from "@/lib/serving/dates";

const ZONE = "America/New_York";
const supabase = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabase.current,
  createServiceClient: async () => ({}),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
// A leader, so the page reads the roster and the group's people to add.
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async () => ({ id: "group", name: "Group", color: "", role: "leader", permissions: ["teams"] }),
}));
vi.mock("@/lib/groups/prayerTeam", () => ({ getPrayerTeam: async () => null }));
vi.mock("@/lib/serving/server", () => ({ findSpouse: async () => null }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => ZONE }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: unknown[]) => urls }));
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
