import { beforeEach, describe, expect, it, vi } from "vitest";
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

const requireActiveGroup = vi.fn();
const requireGroupSettingsAccess = vi.fn();
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: (groupId: string) => requireActiveGroup(groupId),
  requireGroupSettingsAccess: (groupId: string, section: string) => requireGroupSettingsAccess(groupId, section),
}));

const { default: GroupSettingsPage } = await import("./page");
const { default: GroupServingSettingsPage } = await import("./serving/page");

const A_ID = "11111111-1111-4111-8111-111111111111";
const group = (over: Partial<ActiveGroup>): ActiveGroup => ({
  id: A_ID,
  name: "Grace",
  color: GROUP_DEFAULT_COLOR,
  role: "member",
  permissions: [],
  ...over,
});
const leader = group({ role: "leader", permissions: [...GROUP_PERMISSIONS] });
const params = Promise.resolve({ groupId: A_ID });

beforeEach(() => {
  requireActiveGroup.mockReset();
  requireGroupSettingsAccess.mockReset();
  requireActiveGroup.mockResolvedValue(leader);
  requireGroupSettingsAccess.mockResolvedValue(leader);
});

describe("Group settings' own address", () => {
  it("opens a leader's Group settings on Details", async () => {
    await expect(GroupSettingsPage({ params })).rejects.toMatchObject({ target: `/g/${A_ID}/settings/details` });
    expect(requireActiveGroup).toHaveBeenCalledWith(A_ID);
  });

  it("opens on the first section a member's permissions reach", async () => {
    requireActiveGroup.mockResolvedValue(group({ permissions: ["calendar", "teams"] }));
    await expect(GroupSettingsPage({ params })).rejects.toMatchObject({ target: `/g/${A_ID}/settings/teams` });
  });

  it("sends a member whose permissions reach no section to the group's Home", async () => {
    requireActiveGroup.mockResolvedValue(group({ permissions: ["calendar"] }));
    await expect(GroupSettingsPage({ params })).rejects.toMatchObject({ target: `/g/${A_ID}/dashboard` });
  });
});

describe("old serving settings address", () => {
  it("sends the serving settings address to Teams, for whoever opens Teams", async () => {
    await expect(GroupServingSettingsPage({ params })).rejects.toMatchObject({ target: `/g/${A_ID}/settings/teams` });
    expect(requireGroupSettingsAccess).toHaveBeenCalledWith(A_ID, "/settings/teams");
  });

  it("sends a member who can't open Teams wherever the guard sends them", async () => {
    requireGroupSettingsAccess.mockRejectedValue(new RedirectSentinel(`/g/${A_ID}/dashboard`));
    await expect(GroupServingSettingsPage({ params })).rejects.toMatchObject({ target: `/g/${A_ID}/dashboard` });
  });
});
