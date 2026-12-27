import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActiveGroup } from "@/lib/groups/active";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import type { Removal } from "@/lib/events/cancelled";
import type { HomeData } from "@/lib/groups/home";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));

let removals: Removal[];
vi.mock("@/lib/events/cancelledEvents", () => ({ getRemovals: async () => removals }));

const loadHomeCards = vi.fn<(client: unknown, opts: { removals: readonly Removal[] }) => Promise<HomeData | null>>();
vi.mock("@/lib/groups/home", () => ({
  loadHomeCards: (...args: Parameters<typeof loadHomeCards>) => loadHomeCards(...args),
}));

vi.mock("@/lib/storage/read", () => ({ mintSignedUrls: async (urls: string[]) => urls.map((url) => `signed:${url}`) }));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));

const { ErrorState } = await import("@/components/states/ErrorState");
const { HomeLauncher } = await import("./HomeLauncher");

const A: ActiveGroup = { id: "a", name: "Grace", color: GROUP_DEFAULT_COLOR, role: "leader", permissions: [...GROUP_PERMISSIONS] };
const B: ActiveGroup = { id: "b", name: "Hope", color: GROUP_DEFAULT_COLOR, role: "member", permissions: [] };

function failedSections(node: ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((n) => failedSections(n, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as ReactElement<{ thing?: string; children?: ReactNode }>;
  if (element.type === ErrorState) out.push(element.props.thing ?? "");
  failedSections(element.props.children, out);
  return out;
}

function texts(node: ReactNode, out: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((n) => texts(n, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as ReactElement<{ children?: ReactNode }>;
  texts(element.props.children, out);
  return out;
}

function hrefs(node: ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((n) => hrefs(n, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as ReactElement<{ href?: string; children?: ReactNode }>;
  if (typeof element.props.href === "string") out.push(element.props.href);
  hrefs(element.props.children, out);
  return out;
}

/** Function components nested in the tree are rendered so their text is visible. */
function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== "object" || !("props" in node)) return node;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (typeof element.type === "function" && element.type !== ErrorState) {
    const Component = element.type as (props: unknown) => ReactNode;
    return expand(Component(element.props));
  }
  return { ...element, props: { ...element.props, children: expand(element.props.children) } };
}

async function render() {
  const element = await HomeLauncher({
    memberships: [A, B],
    discoveryOn: false,
    displayName: null,
    orgId: "org-1",
  });
  return expand(element);
}

beforeEach(() => {
  loadHomeCards.mockReset();
  removals = [];
});

describe("HomeLauncher", () => {
  it("shows each group's activity and the week when the loader succeeds", async () => {
    loadHomeCards.mockResolvedValue({
      notices: [],
      cards: [
        { group: A, nextEvent: null, announcementCount: 4, prayerCount: 1 },
        { group: B, nextEvent: null, announcementCount: 4, prayerCount: 1 },
      ],
      thisWeek: [],
    });

    const tree = await render();
    const text = texts(tree).join("");

    expect(text).toContain("4 announcements");
    expect(text).toContain("1 prayer request");
    expect(text).toContain("This week");
    expect(failedSections(tree)).toEqual([]);
  });

  it("puts each cancelled event above the week", async () => {
    loadHomeCards.mockResolvedValue({
      notices: [{ kind: "cancelled", key: "c1", title: "Picnic on Nov 8 is cancelled", detail: null, href: "/g/a/calendar/e1" }],
      cards: [],
      thisWeek: [],
    });

    const tree = await render();
    const text = texts(tree).join("");

    expect(text.indexOf("Picnic on Nov 8 is cancelled")).toBeGreaterThan(-1);
    expect(text.indexOf("Picnic on Nov 8 is cancelled")).toBeLessThan(text.indexOf("This week"));
    expect(hrefs(tree)).toContain("/g/a/calendar/e1");
  });

  it("shows no notice for a cancelled event the person removed", async () => {
    const title = "Picnic on Nov 8 is cancelled";
    loadHomeCards.mockImplementation(async (_client, opts) => ({
      notices: opts.removals.some((r) => r.event_id === "e1")
        ? []
        : [{ kind: "cancelled", key: "c1", title, detail: null, href: "/g/a/calendar/e1" }],
      cards: [],
      thisWeek: [],
    }));
    expect(texts(await render()).join("")).toContain(title);

    removals = [{ event_id: "e1", occurrence_date: null }];
    expect(texts(await render()).join("")).not.toContain(title);
  });

  it("shows a small cover photo on this week's rows, and leaves a row without one as it was", async () => {
    const event = (id: string) => ({ id, title: `Event ${id}`, start_time: "2026-10-12T18:00:00Z", location: null });
    const none = { series_id: null, cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
    loadHomeCards.mockResolvedValue({
      notices: [],
      cards: [],
      thisWeek: [
        { event: event("e1"), groupId: "a", coverRow: { ...none, id: "e1", cover_photo_url: "1", cover_photo_shape: "card", cover_photo_description: "An oak" } },
        { event: event("e2"), groupId: "a", coverRow: { ...none, id: "e2" } },
      ],
    });
    const html = renderToStaticMarkup(await render());
    const [first, second] = html.split("<li").slice(1);
    expect(first).toMatch(/<img[^>]*src="signed:1"[^>]*alt="An oak"/);
    expect(first).toContain("h-12");
    expect(second).not.toContain("<img");
    expect(second).toMatch(/^ class="border-t border-border py-4 first:border-0 first:pt-0"><div/);
  });

  it("greets without a stand-in name when there is none", async () => {
    loadHomeCards.mockResolvedValue({ notices: [], cards: [], thisWeek: [] });

    const text = texts(await render()).join("");

    expect(text).not.toContain("Friend");
    expect(text).toMatch(/Good (morning|afternoon|evening)\./);
  });

  it("says the read failed and keeps the group links, with no counts or week", async () => {
    loadHomeCards.mockResolvedValue(null);

    const tree = await render();
    const text = texts(tree).join("");

    expect(failedSections(tree)).toEqual(["your groups' activity"]);
    expect(text).not.toContain("announcement");
    expect(text).not.toContain("No upcoming events");
    expect(text).not.toContain("This week");
    expect(hrefs(tree)).toEqual(["/g/a/dashboard", "/g/b/dashboard"]);
  });
});
