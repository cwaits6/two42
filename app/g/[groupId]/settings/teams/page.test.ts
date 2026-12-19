import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { ActiveGroup } from "@/lib/groups/active";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";

class RedirectSentinel extends Error {
  constructor(public readonly target: string) {
    super(`redirect:${target}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new RedirectSentinel(target);
  },
}));

const requireGroupSettingsAccess = vi.fn();
vi.mock("@/lib/groups/server", () => ({
  requireGroupSettingsAccess: (groupId: string, needs: string) => requireGroupSettingsAccess(groupId, needs),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));
let ledTeams: { data: { team_id: string }[] | null; error: unknown };
const ledTeamFilters: [string, unknown][] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === "profiles") {
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { org_id: "o1" }, error: null }) }) }) };
      }
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          ledTeamFilters.push([column, value]);
          return chain;
        },
        then: (resolve: (v: unknown) => unknown) => resolve(ledTeams),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
let settings: Promise<unknown>;
vi.mock("@/lib/groups/settings", () => ({ getGroupSettings: () => settings }));
let messagesOn = false;
vi.mock("@/lib/messages/web", () => ({ getMessagesOn: async () => messagesOn }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
let prayerTeam: { id: string; name: string } | null | Error;
vi.mock("@/lib/groups/prayerTeam", () => ({
  getPrayerTeam: async () => {
    if (prayerTeam instanceof Error) throw prayerTeam;
    return prayerTeam;
  },
}));
vi.mock("./TeamsManager", () => ({ TeamsManager: () => null }));
vi.mock("./ServingLinkModeForm", () => ({ ServingLinkModeForm: () => null }));
vi.mock("./ServingStats", () => ({ ServingStats: () => null }));

const { ErrorState } = await import("@/components/states/ErrorState");
const { TeamsManager } = await import("./TeamsManager");
const { ServingLinkModeForm } = await import("./ServingLinkModeForm");
const { ServingStats } = await import("./ServingStats");
const { default: GroupTeamsSettingsPage } = await import("./page");

const A_ID = "11111111-1111-4111-8111-111111111111";
const leader: ActiveGroup = { id: A_ID, name: "Grace", color: GROUP_DEFAULT_COLOR, role: "leader", permissions: [...GROUP_PERMISSIONS] };
type Element = ReactElement<{ children?: ReactNode; [key: string]: unknown }>;

function flatten(node: ReactNode, out: Element[] = []): Element[] {
  if (Array.isArray(node)) {
    node.forEach((n) => flatten(n, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as Element;
  out.push(element);
  flatten(element.props.children, out);
  return out;
}

const render = async () => (await GroupTeamsSettingsPage({ params: Promise.resolve({ groupId: A_ID }) })) as Element;

beforeEach(() => {
  requireGroupSettingsAccess.mockReset();
  requireGroupSettingsAccess.mockResolvedValue(leader);
  settings = Promise.resolve({ serving_link_mode: "login" });
  prayerTeam = null;
  ledTeams = { data: [], error: null };
  ledTeamFilters.length = 0;
});

describe("GroupTeamsSettingsPage", () => {
  it("does not render for a member who cannot manage teams", async () => {
    requireGroupSettingsAccess.mockRejectedValue(new RedirectSentinel(`/g/${A_ID}/dashboard`));
    await expect(render()).rejects.toMatchObject({ target: `/g/${A_ID}/dashboard` });
    expect(requireGroupSettingsAccess).toHaveBeenCalledWith(A_ID, "/settings/teams");
  });

  it("holds the group's teams and its serving settings in one place", async () => {
    const element = await render();
    expect(element.type).toBe(TeamsManager);
    expect(element.props).toMatchObject({ groupId: A_ID, groupName: "Grace", prayerTeamId: null, isLeader: true });
    const nodes = flatten(element.props.children);
    expect(nodes.find((e) => e.type === ServingLinkModeForm)?.props).toEqual({ groupId: A_ID, initialMode: "login" });
    expect(nodes.find((e) => e.type === ServingStats)?.props).toMatchObject({ groupId: A_ID });
  });

  it("keeps the teams and says so when the serving setting can't be read", async () => {
    settings = Promise.reject(new Error("boom"));
    const element = await render();
    const nodes = flatten(element.props.children);
    expect(nodes.some((e) => e.type === ServingLinkModeForm)).toBe(false);
    expect(nodes.find((e) => e.type === ErrorState)?.props.thing).toBe("the serving email setting");
    expect(nodes.some((e) => e.type === ServingStats)).toBe(true);
  });

  it("tells the teams whether the church has Messages on", async () => {
    expect((await render()).props).toMatchObject({ messagesOn: false });
    messagesOn = true;
    expect((await render()).props).toMatchObject({ messagesOn: true });
    messagesOn = false;
  });

  it("tells the teams which one is the prayer team", async () => {
    prayerTeam = { id: "t1", name: "Care team" };
    expect((await render()).props).toMatchObject({ prayerTeamId: "t1" });
  });

  it("still renders when the prayer team can't be read, and says it is unknown", async () => {
    prayerTeam = new Error("boom");
    const element = await render();
    expect(element.type).toBe(TeamsManager);
    expect(element.props.prayerTeamId).toBeUndefined();
  });

  it("gives someone who manages teams the teams and serving counts, not the leader-only serving email setting", async () => {
    requireGroupSettingsAccess.mockResolvedValue({ ...leader, role: "member", permissions: ["teams"] });
    const element = await render();
    expect(element.props).toMatchObject({ isLeader: false });
    const nodes = flatten(element.props.children);
    expect(nodes.some((e) => e.type === ServingLinkModeForm)).toBe(false);
    expect(nodes.some((e) => e.type === ErrorState)).toBe(false);
    expect(nodes.some((e) => e.type === ServingStats)).toBe(true);
  });

  it("tells the teams which ones the viewer leads, and none when that can't be read", async () => {
    ledTeams = { data: [{ team_id: "t1" }], error: null };
    expect((await render()).props).toMatchObject({ ledTeamIds: ["t1"] });
    expect(ledTeamFilters).toEqual(
      expect.arrayContaining([
        ["org_id", "o1"],
        ["profile_id", "me"],
        ["is_leader", true],
      ]),
    );
    ledTeams = { data: null, error: { message: "boom" } };
    expect((await render()).props).toMatchObject({ ledTeamIds: [] });
  });
});
