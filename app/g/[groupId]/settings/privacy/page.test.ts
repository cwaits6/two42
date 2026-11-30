import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { ActiveGroup } from "@/lib/groups/active";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import { loggedLines } from "@/lib/log/testing";

class GuardRefusal extends Error {}

const requireGroupSettingsAccessMock = vi.fn();
vi.mock("@/lib/groups/server", () => ({
  requireGroupSettingsAccess: (groupId: string, section: string) => requireGroupSettingsAccessMock(groupId, section),
}));

const getDiscoveryOn = vi.fn();
vi.mock("@/lib/groups/discovery", () => ({
  getDiscoveryOn: () => getDiscoveryOn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const groupFlags = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => groupFlags(),
        }),
      }),
    }),
  }),
}));

vi.mock("./PrivacyAndJoiningManager", () => ({ PrivacyAndJoiningManager: () => null }));

const { ErrorState } = await import("@/components/states/ErrorState");
const { PrivacyAndJoiningManager } = await import("./PrivacyAndJoiningManager");
const { default: GroupPrivacySettingsPage } = await import("./page");

const A_ID = "11111111-1111-4111-8111-111111111111";
const leader: ActiveGroup = { id: A_ID, name: "Grace", color: GROUP_DEFAULT_COLOR, role: "leader", permissions: [...GROUP_PERMISSIONS] };
type Element = ReactElement<{ children?: ReactNode; thing?: string }>;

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

function expectUnavailable(element: ReactElement) {
  const nodes = flatten(element);
  expect(nodes.some((e) => e.type === PrivacyAndJoiningManager)).toBe(false);
  expect(nodes.find((e) => e.type === ErrorState)?.props.thing).toBe("this group's privacy settings");
}

beforeEach(() => {
  requireGroupSettingsAccessMock.mockReset();
  getDiscoveryOn.mockReset();
  groupFlags.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("GroupPrivacySettingsPage", () => {
  it("does not render for a member who does not lead the group", async () => {
    requireGroupSettingsAccessMock.mockRejectedValue(new GuardRefusal("sent to Home"));

    await expect(
      GroupPrivacySettingsPage({ params: Promise.resolve({ groupId: A_ID }) }),
    ).rejects.toBeInstanceOf(GuardRefusal);
    expect(requireGroupSettingsAccessMock).toHaveBeenCalledWith(A_ID, "/settings/privacy");
  });

  it("renders the manager with the group's flags and the org switch when the viewer leads it", async () => {
    requireGroupSettingsAccessMock.mockResolvedValue(leader);
    getDiscoveryOn.mockResolvedValue(true);
    groupFlags.mockReturnValue({ data: { is_private: true, join_policy: "open" }, error: null });

    const element = await GroupPrivacySettingsPage({ params: Promise.resolve({ groupId: A_ID }) });

    expect(element.type).toBe(PrivacyAndJoiningManager);
    expect(element.props).toEqual({
      groupId: A_ID,
      groupName: "Grace",
      initialPrivate: true,
      initialPolicy: "open",
      orgDiscoveryOn: true,
    });
  });

  it("shows the unavailable notice, not the controls, when the flags read fails", async () => {
    requireGroupSettingsAccessMock.mockResolvedValue(leader);
    getDiscoveryOn.mockResolvedValue(true);
    groupFlags.mockReturnValue({ data: null, error: { code: "57014", message: "canceled" } });

    const element = await GroupPrivacySettingsPage({ params: Promise.resolve({ groupId: A_ID }) });

    expectUnavailable(element);
    expect(loggedLines(vi.mocked(console.log)).map((line) => line.code)).toEqual(["57014"]);
  });

  it("shows the unavailable notice when the flags read returns no row", async () => {
    requireGroupSettingsAccessMock.mockResolvedValue(leader);
    getDiscoveryOn.mockResolvedValue(false);
    groupFlags.mockReturnValue({ data: null, error: null });

    const element = await GroupPrivacySettingsPage({ params: Promise.resolve({ groupId: A_ID }) });

    expectUnavailable(element);
  });
});
