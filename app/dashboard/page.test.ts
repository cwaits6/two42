import Link from "next/link";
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

const getOptionalUser = vi.fn();
vi.mock("@/lib/supabase/current-user", () => ({
  getOptionalUser: () => getOptionalUser(),
}));

const profileResult = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => profileResult(),
        }),
      }),
    }),
  }),
}));

const requirePlatformAdmin = vi.fn();
vi.mock("@/lib/platform/access", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

const getGroupMemberships = vi.fn();
vi.mock("@/lib/groups/server", () => ({
  getGroupMemberships: () => getGroupMemberships(),
}));

const getDiscoveryOn = vi.fn();
vi.mock("@/lib/groups/discovery", () => ({
  getDiscoveryOn: () => getDiscoveryOn(),
}));

vi.mock("@/components/groups/GroupDashboard", () => ({ GroupDashboard: () => null }));
vi.mock("@/components/groups/HomeLauncher", () => ({ HomeLauncher: () => null }));
vi.mock("@/components/groups/NoGroupCard", () => ({ NoGroupCard: () => null }));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));
vi.mock("@/app/join/[token]/SignOutButton", () => ({ SignOutButton: () => null }));

const { GroupDashboard } = await import("@/components/groups/GroupDashboard");
const { HomeLauncher } = await import("@/components/groups/HomeLauncher");
const { NoGroupCard } = await import("@/components/groups/NoGroupCard");
const { ErrorState } = await import("@/components/states/ErrorState");
const { SignOutButton } = await import("@/app/join/[token]/SignOutButton");
const { default: DashboardPage } = await import("./page");

function childTypes(element: { props: { children?: unknown } }): unknown[] {
  const children = element.props.children;
  return (Array.isArray(children) ? children : [children]).flatMap((child) => {
    const node = child as { type?: unknown; props: { children?: unknown } } | null;
    return node?.type === "div" ? childTypes(node) : [node?.type];
  });
}

const A: ActiveGroup = { id: "a", name: "Grace", color: GROUP_DEFAULT_COLOR, role: "leader", permissions: [...GROUP_PERMISSIONS] };
const B: ActiveGroup = { id: "b", name: "Hope", color: GROUP_DEFAULT_COLOR, role: "member", permissions: [] };

beforeEach(() => {
  getOptionalUser.mockReset();
  getOptionalUser.mockResolvedValue({ id: "user-1" });
  profileResult.mockReset();
  profileResult.mockResolvedValue({
    data: { role: "member", org_id: "org-1", preferred_name: null, first_name: "Ann" },
  });
  requirePlatformAdmin.mockReset();
  requirePlatformAdmin.mockResolvedValue({ ok: false, status: 403 });
  getGroupMemberships.mockReset();
  getDiscoveryOn.mockReset();
  getDiscoveryOn.mockResolvedValue(false);
});

describe("DashboardPage", () => {
  it("redirects an anonymous visitor to login", async () => {
    getOptionalUser.mockResolvedValue(null);

    await expect(DashboardPage()).rejects.toMatchObject({ target: "/login" });
  });

  it("tells a pending profile who reviews it and offers Sign out, without loading groups", async () => {
    profileResult.mockResolvedValue({ data: { role: "pending", org_id: "org-1" }, error: null });

    const element = await DashboardPage();

    const [header] = (element.props as { children: { type: unknown; props: { title: string; subtitle: string } }[] })
      .children;
    expect(header.props.title).toBe("Waiting for approval");
    expect(header.props.subtitle).toContain("A church admin reviews your account.");
    expect(childTypes(element)).toEqual([header.type, Link, SignOutButton]);
    expect(getGroupMemberships).not.toHaveBeenCalled();
  });

  it("shows the failed read, not the pending page, when the profile read errors", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "57014", message: "timeout" } });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const element = await DashboardPage();

    expect(childTypes(element)).toContain(ErrorState);
    expect(getGroupMemberships).not.toHaveBeenCalled();
  });

  it("treats a missing profile as pending, with no Settings to open", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "PGRST116", message: "no rows" } });

    const element = await DashboardPage();

    expect(childTypes(element)).toContain(SignOutButton);
    expect(childTypes(element)).not.toContain(Link);
  });

  it("sends an operator with no profile to Platform", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "PGRST116", message: "no rows" } });
    requirePlatformAdmin.mockResolvedValue({ ok: true, user: { id: "user-1" } });

    await expect(DashboardPage()).rejects.toMatchObject({ target: "/platform" });
  });

  it("shows the failed read, not the waiting screen, when the operator check goes unanswered", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "PGRST116", message: "no rows" } });
    requirePlatformAdmin.mockResolvedValue({ ok: false, status: 403, unavailable: true });

    const element = await DashboardPage();

    expect(childTypes(element)).toContain(ErrorState);
    expect(childTypes(element)).not.toContain(SignOutButton);
  });

  it("shows the failed read, not the waiting screen, when the operator check finds no session", async () => {
    profileResult.mockResolvedValue({ data: null, error: { code: "PGRST116", message: "no rows" } });
    requirePlatformAdmin.mockResolvedValue({ ok: false, status: 401 });

    const element = await DashboardPage();

    expect(childTypes(element)).toContain(ErrorState);
    expect(childTypes(element)).not.toContain(SignOutButton);
  });

  it("does not ask the operator gate about a person who has a profile", async () => {
    getGroupMemberships.mockResolvedValue([A]);

    await DashboardPage();

    expect(requirePlatformAdmin).not.toHaveBeenCalled();
  });

  it("renders the no-group card with discovery forwarded", async () => {
    getGroupMemberships.mockResolvedValue([]);
    getDiscoveryOn.mockResolvedValue(true);

    const element = await DashboardPage();

    expect(element.type).toBe(NoGroupCard);
    expect(element.props).toEqual({ discoveryOn: true });
  });

  it("renders the group dashboard directly for a one-group member, with no launcher", async () => {
    getGroupMemberships.mockResolvedValue([A]);

    const element = await DashboardPage();

    expect(element.type).toBe(GroupDashboard);
    expect(element.props).toEqual({ group: A });
  });

  it("passes no stand-in name to the launcher when the profile has none", async () => {
    getGroupMemberships.mockResolvedValue([A, B]);
    profileResult.mockResolvedValue({
      data: { role: "member", org_id: "org-1", preferred_name: null, first_name: null },
    });

    const element = await DashboardPage();

    expect(element.props.displayName).toBeNull();
  });

  it("renders the launcher for a member of two or more groups", async () => {
    getGroupMemberships.mockResolvedValue([A, B]);

    const element = await DashboardPage();

    expect(element.type).toBe(HomeLauncher);
    expect(element.props).toEqual({
      memberships: [A, B],
      discoveryOn: false,
      displayName: "Ann",
      orgId: "org-1",
    });
  });
});
