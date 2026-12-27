import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { ActiveGroup } from "@/lib/groups/active";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import { loggedLines } from "@/lib/log/testing";
import { authorHash, encryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";
import type { Removal } from "@/lib/events/cancelled";
import { placeLines, spotsLine, type DateSpots } from "@/lib/events/spots";

type Read = { data: unknown; error: { code: string; message: string } | null; count?: number };

const FAILED: Read = { data: null, error: { code: "57014", message: "timeout" } };

let reads: Record<string, Read | ((filters: Record<string, unknown>) => Read)>;
let filtersByTable: Record<string, Record<string, unknown>[]>;
let zone: string;
let prayerKeys: PrayerKeys | null;
const KEYS = testKeys();

/** A query builder whose every call chains, resolving to the table's canned read, cut to a `range` window; `eq` and `gte` arguments are recorded per chain. */
function query(table: string, args: Record<string, unknown> = {}) {
  const filters: Record<string, unknown> = { ...args };
  (filtersByTable[table] ??= []).push(filters);
  let window: [number, number] | null = null;
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "then") {
          const read = reads[table] ?? { data: [], error: null };
          const result = typeof read === "function" ? read(filters) : read;
          // A function read answers page by page itself.
          const page =
            window && typeof read !== "function" && Array.isArray(result.data)
              ? { ...result, data: result.data.slice(window[0], window[1] + 1) }
              : result;
          return (resolve: (r: Read) => unknown) => Promise.resolve(page).then(resolve);
        }
        if (prop === "range") {
          return (from: number, to: number) => {
            window = [from, to];
            return builder;
          };
        }
        if (prop === "eq" || prop === "gte") {
          return (column: string, value: unknown) => {
            filters[`${String(prop)}:${column}`] = value;
            return builder;
          };
        }
        return () => builder;
      },
    }
  );
  return builder;
}

/** A function's canned read. Row security scopes it, so it carries none of the filters kept above; a function read is given its arguments. */
function rpc(fn: string, args?: Record<string, unknown>) {
  const read = query(fn, args);
  delete filtersByTable[fn];
  return read;
}

let hidden: HiddenPerson[];
// Row security scopes this read to the viewer; it takes no org.
let removals: Removal[];
vi.mock("@/lib/events/cancelledEvents", () => ({ getRemovals: async () => removals }));
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: query, rpc }) }));
// The church's switch is read from the caller's own organizations row, which has no org_id to filter on.
let messagesOn: boolean;
vi.mock("@/lib/messages/web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/messages/web")>()),
  getMessagesOn: async () => messagesOn,
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => zone }));
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => prayerKeys }));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrl: async (url: string | null) => url,
  mintSignedUrls: async (urls: (string | null)[]) => urls.map((url) => url && `signed:${url}`),
}));
vi.mock("@/components/states/ErrorState", () => ({ ErrorState: () => null }));
vi.mock("@/components/events/RsvpControl", () => ({ RsvpControl: () => null }));
vi.mock("@/components/groups/home/StartingNowPanel", () => ({ StartingNowPanel: () => null }));
vi.mock("@/components/groups/home/HomePrayerCard", () => ({ HomePrayerCard: () => null }));

const { default: Link } = await import("next/link");
const { ErrorState } = await import("@/components/states/ErrorState");
const { RsvpControl } = await import("@/components/events/RsvpControl");
const { StartingNowPanel } = await import("@/components/groups/home/StartingNowPanel");
const { HomePrayerCard } = await import("@/components/groups/home/HomePrayerCard");
const { GroupDashboard } = await import("./GroupDashboard");

const MEMBER: ActiveGroup = { id: "b", name: "Hope", color: GROUP_DEFAULT_COLOR, role: "member", permissions: [] };
const LEADER: ActiveGroup = { ...MEMBER, role: "leader", permissions: [...GROUP_PERMISSIONS] };

const STUBS = new Set<unknown>([ErrorState, Link, RsvpControl, StartingNowPanel, HomePrayerCard]);

/** Renders nested server components so the whole page's text is visible; stubs stay as elements. */
function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand);
  if (!node || typeof node !== "object" || !("props" in node)) return node;
  const element = node as ReactElement<{ children?: ReactNode; action?: ReactNode; title?: ReactNode }>;
  if (typeof element.type === "function" && !STUBS.has(element.type)) {
    const Component = element.type as (props: unknown) => ReactNode;
    return expand(Component(element.props));
  }
  return { ...element, props: { ...element.props, children: expand(element.props.children) } };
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
  texts((node as ReactElement<{ children?: ReactNode }>).props.children, out);
  return out;
}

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

/** Every element of `type` in the tree. */
function elementsOf<P>(node: ReactNode, type: unknown, out: ReactElement<P>[] = []): ReactElement<P>[] {
  if (Array.isArray(node)) {
    node.forEach((n) => elementsOf(n, type, out));
    return out;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return out;
  const element = node as ReactElement<P & { children?: ReactNode }>;
  if (element.type === type) out.push(element);
  elementsOf(element.props.children, type, out);
  return out;
}

function propsOf<P>(node: ReactNode, type: unknown): P[] {
  return elementsOf<P>(node, type).map((element) => element.props);
}

function linkHrefs(node: ReactNode): string[] {
  return propsOf<{ href: string }>(node, Link).map((l) => l.href);
}

async function render(group: ActiveGroup = MEMBER) {
  return expand(await GroupDashboard({ group }));
}

const NOW = new Date("2026-11-03T14:00:00Z");
const ORG = "org-1";
const weeklyEvent = {
  id: "e1",
  group_id: "b",
  title: "Sunday morning",
  start_time: "2026-10-04T13:30:00Z",
  end_time: null,
  location: "Room 204",
  is_rsvp_enabled: true,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
  series_id: null,
  meeting_url: null,
  meeting_id: null,
  meeting_show_on_dashboard: true,
  meeting_lead_minutes: 15,
};
const oneTimeEvent = {
  ...weeklyEvent,
  id: "e2",
  title: "Fall potluck",
  start_time: "2026-11-07T22:30:00Z",
  location: "The Okafors' home",
  recurrence_frequency: null,
  recurrence_end_mode: null,
};
const openPrayer = {
  id: "p1",
  body: "Pray for the move",
  is_anonymous: true,
  is_answered: false,
  mine: false,
  praying_count: 2,
  i_am_praying: false,
  created_at: "2026-11-02T14:00:00Z",
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  zone = "America/New_York";
  prayerKeys = KEYS;
  messagesOn = true;
  hidden = [];
  removals = [];
  filtersByTable = {};
  reads = {
    profiles: { data: { org_id: ORG, preferred_name: null, first_name: "Ann" }, error: null },
    lectures: { data: null, error: null, count: 0 },
    group_join_requests: { data: null, error: null, count: 0 },
  };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GroupDashboard", () => {
  it("greets by name above the group's name and the date", async () => {
    const text = texts(await render()).join("");
    expect(text).toContain("Ann");
    expect(text).toContain("Hope · Tuesday, November 3");
  });

  it("greets without a stand-in name when the profile has none", async () => {
    reads.profiles = { data: { org_id: ORG, preferred_name: null, first_name: null }, error: null };

    const text = texts(await render()).join("");

    expect(text).not.toContain("Friend");
    expect(text).toMatch(/Good (morning|afternoon|evening)\./);
  });

  it("reports the page as failed when the viewer's org can't be read, and asks for nothing else", async () => {
    reads.profiles = FAILED;

    const tree = await render();

    expect(failedSections(tree)).toEqual(["Home"]);
    expect(Object.keys(filtersByTable)).toEqual(["profiles"]);
  });

  // The failed state shows the request's reference, which exists only once a line is logged.
  it("logs the failed viewer read with the database's code", async () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    reads.profiles = FAILED;

    await render();

    expect(loggedLines(logged)).toEqual([
      { level: "error", what: "Failed to load the viewer for group Home", code: "57014", ref: expect.any(String) },
    ]);
  });

  it("filters every read on the viewer's org", async () => {
    await render(LEADER);
    for (const [table, chains] of Object.entries(filtersByTable)) {
      if (table === "profiles") continue;
      for (const filters of chains) expect(filters["eq:org_id"], table).toBe(ORG);
    }
  });

  it("filters every group-owned read on this group", async () => {
    await render(LEADER);

    const expectOnGroup = (tables: string[], column: string) => {
      for (const table of tables) {
        expect(filtersByTable[table], table).toBeDefined();
        for (const filters of filtersByTable[table]) expect(filters[column], table).toBe("b");
      }
    };
    expectOnGroup(
      [
        "events",
        "lectures",
        "group_members",
        "announcements",
        "prayer_wall",
        "group_join_requests",
        "group_settings",
      ],
      "eq:group_id",
    );
    expectOnGroup(["serving_signups", "serving_team_settings"], "eq:teams.group_id");
    expect(filtersByTable.prayer_wall).toHaveLength(3);
  });

  it("offers the group chat, by the group's id, while both switches are on", async () => {
    const hrefs = async () => elementsOf<{ href: string }>(await render(), Link).map((link) => link.props.href);
    expect(await hrefs()).toContain("/messages?group=b");

    reads.group_settings = { data: { chat_enabled: false }, error: null };
    expect(await hrefs()).not.toContain("/messages?group=b");

    reads.group_settings = { data: null, error: { code: "57014", message: "timeout" } };
    expect(await hrefs()).not.toContain("/messages?group=b");
  });

  it("offers the person's own team chats whose team page they can't open, and no roster", async () => {
    let signupsOn = false;
    reads.team_members = (filters) =>
      filters["eq:profile_id"] === "user-1" && filters["eq:is_leader"] === false
        ? { data: [{ teams: { id: "t1", name: "Welcome team", group_id: "b", chat_enabled: true } }], error: null }
        : { data: [], error: null };
    reads.serving_team_settings = (filters) =>
      filters["eq:teams.group_id"] === undefined && signupsOn
        ? { data: [{ team_id: "t1" }], error: null }
        : { data: [], error: null };

    const tree = await render();
    expect(linkHrefs(tree)).toContain("/messages?team=t1");
    expect(texts(tree).join("")).toContain("For everyone on Welcome team.");
    expect(filtersByTable.team_members.some((f) => f["eq:org_id"] === ORG && f["eq:teams.group_id"] === "b")).toBe(true);

    signupsOn = true;
    expect(linkHrefs(await render())).not.toContain("/messages?team=t1");

    signupsOn = false;
    expect(linkHrefs(await render(LEADER))).not.toContain("/messages?team=t1");

    messagesOn = false;
    expect(linkHrefs(await render())).not.toContain("/messages?team=t1");
  });

  it("offers no group chat while the church has Messages off", async () => {
    messagesOn = false;
    const tree = await render();
    expect(elementsOf<{ href: string }>(tree, Link).map((link) => link.props.href)).not.toContain("/messages?group=b");
  });

  it("keeps the empty states for a group with nothing at all, with the add actions for a leader only", async () => {
    const leader = await render(LEADER);
    const leaderText = texts(leader).join("");
    const memberText = texts(await render(MEMBER)).join("");

    for (const text of [leaderText, memberText]) {
      expect(text).toContain("No upcoming events.");
      expect(text).toContain("No announcements yet.");
      expect(text).toContain("No prayer requests yet.");
    }
    expect(leaderText).toContain("Add event");
    expect(leaderText).toContain("Add announcement");
    expect(linkHrefs(leader)).toContain("/g/b/announcements/new");
    expect(memberText).not.toContain("Add event");
    expect(memberText).not.toContain("Add announcement");
    expect(failedSections(leader)).toEqual([]);
  });

  it("shows a quiet week with only what exists, and no empty boxes", async () => {
    reads.events = { data: [weeklyEvent], error: null };

    const text = texts(await render()).join("");

    expect(text).toContain("This week");
    expect(text).toContain("Sunday morning");
    expect(text).not.toContain("New in the group");
    expect(text).not.toContain("Prayer");
    expect(text).not.toContain("To do");
    expect(text).not.toContain("No upcoming events.");
  });

  it.each([
    [
      "an event past the week",
      () => {
        reads.events = { data: [{ ...oneTimeEvent, start_time: "2026-11-13T14:00:00Z" }], error: null };
      },
    ],
    [
      "an announcement past the new window",
      () => {
        reads.announcements = {
          data: [
            {
              id: "a1",
              title: "Old news",
              content: "",
              published_at: "2026-10-01T14:00:00Z",
              created_at: "2026-10-01T14:00:00Z",
            },
          ],
          error: null,
        };
      },
    ],
    [
      "only requests the viewer can't be shown",
      () => {
        reads.prayer_wall = (filters) =>
          filters["eq:mine"] === false ? { data: [], error: null } : { data: [{ id: "mine" }], error: null };
      },
    ],
  ])("doesn't claim the group has nothing when it has %s", async (_, seed) => {
    seed();

    const text = texts(await render()).join("");

    expect(text).not.toContain("No upcoming events.");
    expect(text).not.toContain("No announcements yet.");
    expect(text).not.toContain("No prayer requests yet.");
    expect(text).not.toContain("Old news");
  });

  it("keeps a leader's add action where a section is empty", async () => {
    reads.events = { data: [weeklyEvent], error: null };

    const tree = await render(LEADER);

    expect(texts(tree).join("")).toContain("Add announcement");
    expect(linkHrefs(tree)).toContain("/g/b/announcements/new");
  });

  it("offers a leader Add event when only the week is empty", async () => {
    reads.prayer_wall = { data: [openPrayer], error: null };

    const tree = await render(LEADER);

    expect(texts(tree).join("")).toContain("Add event");
    expect(linkHrefs(tree)).toContain("/g/b/calendar/new");
  });

  it("gives reply buttons to a one-time event with RSVPs on, and none to a weekly one", async () => {
    reads.events = { data: [weeklyEvent, oneTimeEvent], error: null };
    reads.rsvps = {
      data: [{ event_id: "e2", user_id: "user-1", status: "yes", occurrence_date: "2026-11-07" }],
      error: null,
    };

    const tree = await render();
    const replies = propsOf<{ eventId: string; occurrenceDate: string; currentStatus: string; tone: string }>(
      tree,
      RsvpControl,
    );

    expect(replies).toEqual([
      expect.objectContaining({ eventId: "e2", occurrenceDate: "2026-11-07", currentStatus: "yes", tone: "quiet" }),
    ]);
    expect(texts(tree).join("")).toContain("5:30 PM · The Okafors' home");
  });

  it("shows a full date's spots and the member's place on its waiting list", async () => {
    reads.events = { data: [{ ...oneTimeEvent, spot_limit: 1, reply_by: null }], error: null };
    reads.rsvps = {
      data: [{ event_id: "e2", user_id: "user-1", status: "yes", occurrence_date: "2026-11-07", waiting_order: 4, from_series: false }],
      error: null,
    };
    reads.event_spots = { data: [{ event_id: "e2", occurrence_date: "2026-11-07", taken: 1, waiting: 1 }], error: null };
    reads.my_waiting_positions = {
      data: [{ event_id: "e2", occurrence_date: "2026-11-07", profile_id: "user-1", first_name: "Ann", position: 1, from_series: false }],
      error: null,
    };

    const [{ isWaiting, spots }] = propsOf<{ isWaiting: boolean; spots: DateSpots }>(await render(), RsvpControl);

    expect(isWaiting).toBe(true);
    expect(spotsLine(spots.left!)).toBe("Full");
    expect(placeLines(spots, { status: "yes", isWaiting }, "user-1").own).toBe("You're number 1 on the waiting list.");
  });

  it("shows a date moved here from months away as full, by the day it stood on", async () => {
    const monthly = { ...oneTimeEvent, id: "s", start_time: "2026-10-20T22:30:00Z", recurrence_frequency: "monthly", recurrence_interval: 1, recurrence_end_mode: "never", spot_limit: 10, reply_by: null };
    const moved = { ...oneTimeEvent, series_id: "s", series_occurrence_date: "2027-01-20T23:30:00Z" };
    reads.events = { data: [monthly, moved], error: null };
    const row = { event_id: "s", occurrence_date: "2027-01-20", taken: 10, waiting: 0 };
    let pages = 0;
    reads.event_spots = ({ _from, _to }) => ({
      data: pages++ === 0 && row.occurrence_date >= String(_from) && row.occurrence_date <= String(_to) ? [row] : [],
      error: null,
    });

    const [{ spots }] = propsOf<{ spots: DateSpots }>(await render(), RsvpControl);

    expect(spotsLine(spots.left!)).toBe("Full");
  });

  it("keeps the spots of a date under way when its repeating event was cancelled after it started", async () => {
    const monthly = {
      ...oneTimeEvent, id: "s", start_time: "2026-11-03T13:00:00Z", end_time: "2026-11-03T16:00:00Z",
      recurrence_frequency: "monthly", recurrence_interval: 1, recurrence_end_mode: "never", spot_limit: 10, reply_by: null,
      event_cancelled_at: "2026-11-03T13:30:00Z", event_cancel_shown_until: "2026-12-01T13:30:00Z",
    };
    reads.events = { data: [monthly], error: null };
    reads.event_spots = { data: [{ event_id: "s", occurrence_date: "2026-11-03", taken: 10, waiting: 0 }], error: null };

    const [{ spots }] = propsOf<{ spots: DateSpots }>(await render(), RsvpControl);

    expect(spotsLine(spots.left!)).toBe("Full");
  });

  it("says an event is cancelled until the person removes it", async () => {
    const cancelled = { event_cancelled_at: "2026-11-02T14:00:00Z", event_cancel_shown_until: "2026-11-30T14:00:00Z" };
    reads.events = { data: [{ ...oneTimeEvent, ...cancelled }], error: null };
    expect(texts(await render()).join("")).toContain("Fall potluck on Nov 7 is cancelled");

    removals = [{ event_id: "e2", occurrence_date: null }];
    expect(texts(await render()).join("")).not.toContain("Fall potluck");
  });

  it("keeps a closed date open to someone with Manage calendar, and asks who else hosts it", async () => {
    reads.events = { data: [{ ...oneTimeEvent, spot_limit: null, reply_by: "2026-11-02T14:00:00Z" }], error: null };
    reads.can_manage_event = { data: false, error: null };
    const spotsFor = async (group: ActiveGroup) => propsOf<{ spots: DateSpots }>(await render(group), RsvpControl)[0].spots;

    expect(await spotsFor(LEADER)).toMatchObject({ closed: true, isHost: true });
    expect(await spotsFor(MEMBER)).toMatchObject({ closed: true, isHost: false });
    reads.can_manage_event = { data: true, error: null };
    expect(await spotsFor(MEMBER)).toMatchObject({ closed: true, isHost: true });
  });

  it("opens the event's page on Going where Going needs its form, or where that can't be read", async () => {
    reads.events = { data: [oneTimeEvent], error: null };
    const formHref = async () => propsOf<{ formHref?: string }>(await render(), RsvpControl)[0].formHref;

    expect(await formHref()).toBeUndefined();
    reads.event_ids_opening_form = { data: ["e2"], error: null };
    expect(await formHref()).toBe("/g/b/calendar/e2?answer=yes");
    reads.event_ids_opening_form = FAILED;
    expect(await formHref()).toBe("/g/b/calendar/e2?answer=yes");
  });

  it("asks nothing of an event with RSVPs off", async () => {
    reads.events = { data: [{ ...oneTimeEvent, is_rsvp_enabled: false }], error: null };

    expect(propsOf(await render(), RsvpControl)).toEqual([]);
  });

  it("says You're serving on the matching event", async () => {
    reads.events = { data: [weeklyEvent], error: null };
    reads.serving_signups = {
      data: [
        {
          team_id: "t1",
          service_date: "2026-11-08",
          teams: { name: "Greeters" },
          serving_signup_attendees: [{ profile_id: "user-1" }],
        },
      ],
      error: null,
    };

    expect(texts(await render()).join("")).toContain("You're serving");
  });

  it("takes serving dates from today in the church's time zone", async () => {
    vi.setSystemTime(new Date("2026-11-02T02:30:00Z"));

    await render();
    expect(filtersByTable.serving_signups[0]["gte:service_date"]).toBe("2026-11-01");

    zone = "UTC";
    filtersByTable = {};
    await render();
    expect(filtersByTable.serving_signups[0]["gte:service_date"]).toBe("2026-11-02");
  });

  it("asks a member on a team with a Clay link, and opens the team's schedule", async () => {
    reads.serving_team_settings = {
      data: [{ team_id: "t1", window_weeks: 4, teams: { name: "Greeters" } }],
      error: null,
    };
    reads.team_members = { data: [{ team_id: "t1" }], error: null };

    const tree = await render();
    const text = texts(tree).join("");

    expect(text).toContain("Greeters needs people");
    expect(text).toContain("4 open dates · next is Sun, Nov 8");
    expect(linkHrefs(tree)).toContain("/g/b/serving/t1");
    expect(text).not.toContain("You're signed up");
  });

  it("shows the check instead of the ask once they're on a date", async () => {
    reads.serving_team_settings = {
      data: [{ team_id: "t1", window_weeks: 4, teams: { name: "Greeters" } }],
      error: null,
    };
    reads.team_members = { data: [{ team_id: "t1" }], error: null };
    reads.serving_signups = {
      data: [
        {
          team_id: "t1",
          service_date: "2026-11-15",
          teams: { name: "Greeters" },
          serving_signup_attendees: [{ profile_id: "user-1" }],
        },
      ],
      error: null,
    };

    const tree = await render();
    const text = texts(tree).join("");

    expect(text).toContain("You're signed up");
    expect(text).toContain("See open dates");
    expect(text).not.toContain("next is");
  });

  it("shows To do to a leader with each row's page, and never to a member", async () => {
    const waiting = () => {
      reads.group_join_requests = { data: null, error: null, count: 2 };
      reads.announcements = (filters) =>
        filters["eq:is_published"] === false
          ? { data: [{ id: "d1", title: "Meal train" }], error: null }
          : { data: [], error: null };
    };
    waiting();

    const leader = await render(LEADER);
    const leaderText = texts(leader).join("");
    expect(leaderText).toContain("To do");
    expect(leaderText).toContain("2 people asked to join");
    expect(leaderText).toContain("1 announcement to publish");
    expect(linkHrefs(leader)).toEqual(
      expect.arrayContaining(["/g/b/settings/requests", "/g/b/announcements"]),
    );

    expect(texts(await render(MEMBER)).join("")).not.toContain("To do");
  });

  it("passes the newest open request that isn't yours to the prayer card", async () => {
    reads.prayer_wall = (filters) =>
      filters["eq:is_answered"] === false ? { data: [openPrayer], error: null } : { data: [], error: null };

    const tree = await render();
    const cards = propsOf<{ request: { id: string } }>(tree, HomePrayerCard);

    expect(cards.map((c) => c.request.id)).toEqual(["p1"]);
    expect(filtersByTable.prayer_wall.at(-1)).toMatchObject({
      "eq:mine": false,
      "eq:i_am_praying": false,
    });
  });

  it("names a hidden person who joined, asked for prayer or hosts the next supper", async () => {
    hidden = [hiddenPerson("hana")];
    reads.group_members = { data: [{ profile_id: "hana", joined_at: "2026-11-02T14:00:00Z" }], error: null };
    reads.prayer_wall = (filters) =>
      filters["eq:is_answered"] === false
        ? { data: [{ ...openPrayer, is_anonymous: false, hidden_author_id: "hana" }], error: null }
        : { data: [], error: null };
    reads.group_settings = { data: { supper_club_enabled: true, chat_enabled: false }, error: null };
    reads.supper_rotations = { data: [{ id: "r1", title: "Fall suppers", bring_list_enabled: false }], error: null };
    reads.supper_party_members = (filters) => ({
      data: filters["eq:profile_id"] === "user-1" ? [{ party_id: "mine" }] : [{ profile_id: "hana" }],
      error: null,
    });
    reads.supper_seats = { data: [{ table_id: "t1" }], error: null };
    reads.suppers = { data: [{ id: "s1", starts_at: "2026-11-20T23:00:00Z", host_party_id: "theirs" }], error: null };
    // The page's own read is the viewer's row; the supper's host lookup finds nobody.
    reads.profiles = (filters) =>
      "eq:id" in filters
        ? { data: { org_id: ORG, preferred_name: null, first_name: "Ann" }, error: null }
        : { data: [], error: null };

    const tree = await render();
    const text = texts(tree).join("|");

    expect(text).toContain("Hana Hidden");
    expect(text).toContain("Host|Hana|");
    const [card] = propsOf<{ request: { first_name: string; last_name: string } }>(tree, HomePrayerCard);
    expect(card.request).toMatchObject({ first_name: "Hana", last_name: "Hidden" });
  });

  it("skips your own anonymous request, which only the server can recognise", async () => {
    const yours = (id: string) => ({
      ...openPrayer,
      id,
      org_id: ORG,
      body: null,
      body_ciphertext: encryptBody(KEYS, ORG, id, "Mine"),
      author_hash: authorHash(KEYS, ORG, id, "user-1"),
    });
    const sealed = { ...openPrayer, org_id: ORG, body: null, body_ciphertext: encryptBody(KEYS, ORG, "p1", "Sealed") };
    const pages = [Array.from({ length: 10 }, (_, i) => yours(`own-${i}`)), [yours("own-10"), sealed]];
    let page = 0;
    reads.prayer_wall = (filters) =>
      filters["eq:mine"] === false ? { data: pages[page++] ?? [], error: null } : { data: [], error: null };

    const cards = propsOf<{ request: { id: string; body: string } }>(await render(), HomePrayerCard);

    expect(cards.map((c) => [c.request.id, c.request.body])).toEqual([["p1", "Sealed"]]);
    expect(page).toBe(2);
  });

  it("shows prayer as failed, never an empty section, when the server has no keys", async () => {
    prayerKeys = null;
    reads.prayer_wall = { data: [openPrayer], error: null };

    const tree = await render();

    expect(failedSections(tree)).toContain("prayer requests");
    expect(propsOf(tree, HomePrayerCard)).toEqual([]);
    expect(texts(tree).join("")).not.toContain("No prayer requests yet.");
  });

  it("gives each request its own card, so a response never carries over to the next one", async () => {
    reads.prayer_wall = { data: [openPrayer], error: null };

    const [card] = elementsOf(await render(), HomePrayerCard);

    expect(card.key).toBe("p1");
  });

  it("reads an answered request's time and text from the wall, which masks its author", async () => {
    reads.prayer_wall = (filters) =>
      filters["eq:is_answered"] === false
        ? { data: [], error: null }
        : {
            data: [{ id: "p2", body: "Eli arrived safely.", is_anonymous: true, updated_at: "2026-11-02T14:00:00Z" }],
            error: null,
          };

    const text = texts(await render()).join("");

    expect(text).toContain("Prayer answered · Yesterday");
    expect(text).toContain("Eli arrived safely.");
    expect(text).not.toContain("Anonymous");
  });

  it("opens the join panel during the window, with the recording link when there are lessons", async () => {
    reads.events = {
      data: [
        {
          ...oneTimeEvent,
          start_time: "2026-11-03T14:10:00Z",
          meeting_url: "https://zoom.us/j/1",
          title: "Prayer call",
        },
      ],
      error: null,
    };
    reads.lectures = (filters) =>
      "eq:group_id" in filters ? { data: [], error: null, count: 2 } : { data: [], error: null };

    const [panel] = propsOf<{ event: { title: string; recordingsHref: string | null } }>(
      await render(),
      StartingNowPanel,
    );

    expect(panel.event.title).toBe("Prayer call");
    expect(panel.event.recordingsHref).toBe("/g/b/lectures");
  });
});

describe("GroupDashboard's failed reads", () => {
  const someContent = () => {
    reads.events = { data: [weeklyEvent], error: null };
    reads.prayer_wall = { data: [openPrayer], error: null };
  };

  it.each([
    ["events", "this week's events"],
    ["rsvps", "this week's events"],
    ["profiles_directory", "birthdays and anniversaries"],
    ["families_directory_full", "birthdays and anniversaries"],
    ["prayer_wall", "prayer requests"],
    ["serving_signups", "serving dates"],
    ["serving_team_settings", "serving dates"],
    ["team_members", "serving dates"],
    ["lectures", "what's new in the group"],
    ["announcements", "what's new in the group"],
  ])("shows a failed %s read as a failed section, not an empty one", async (table, thing) => {
    someContent();
    reads[table] = FAILED;

    const tree = await render();
    const text = texts(tree).join("");

    expect(failedSections(tree)).toContain(thing);
    expect(text).not.toContain("No upcoming events.");
    expect(text).not.toContain("No announcements yet.");
  });

  it("reports failed serving dates on This week too, for a member and a leader", async () => {
    someContent();
    reads.serving_signups = FAILED;

    for (const group of [MEMBER, LEADER]) {
      const tree = await render(group);
      expect(failedSections(tree)).toContain("this week's events");
      expect(texts(tree).join("")).not.toContain("Sunday morning");
    }
  });

  it("shows a failed check for any request as a failed section when there's no request to show", async () => {
    reads.prayer_wall = (filters) =>
      filters["eq:mine"] === false ? { data: [], error: null } : FAILED;

    const tree = await render();

    expect(failedSections(tree)).toEqual(["prayer requests"]);
    expect(texts(tree).join("")).not.toContain("No prayer requests yet.");
  });

  it("reports a failed roster in both sections that need it", async () => {
    reads.group_members = FAILED;

    expect(failedSections(await render())).toEqual([
      "birthdays and anniversaries",
      "what's new in the group",
    ]);
  });

  it("keeps the rest of the page when one read fails", async () => {
    someContent();
    reads.announcements = FAILED;

    const tree = await render();

    expect(failedSections(tree)).toEqual(["what's new in the group"]);
    expect(texts(tree).join("")).toContain("Sunday morning");
    expect(propsOf(tree, HomePrayerCard)).toHaveLength(1);
  });

  it.each([
    ["group_join_requests", "your to do list"],
    ["announcements", "your to do list"],
    ["serving_signups", "your to do list"],
  ])("shows a leader's failed %s read as a failed To do", async (table, thing) => {
    someContent();
    reads[table] = FAILED;

    const tree = await render(LEADER);

    expect(failedSections(tree)).toContain(thing);
    expect(texts(tree).join("")).toContain("To do");
  });
});

describe("GroupDashboard cover photos", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the event's photo in This week, on a date saved on its own too", async () => {
    const photo = { cover_photo_url: "1", cover_photo_shape: "card", cover_photo_description: "An oak" };
    const moved = {
      ...weeklyEvent,
      id: "x1",
      start_time: "2026-11-09T00:30:00Z",
      recurrence_frequency: null,
      series_id: "e1",
      series_occurrence_date: "2026-11-08T14:30:00Z",
    };
    reads.events = { data: [{ ...weeklyEvent, ...photo }, moved, oneTimeEvent], error: null };
    const images = propsOf<{ src: string; alt: string; className: string }>(await render(), "img").filter((i) => i.src.startsWith("signed:"));
    expect(images.map(({ src, alt }) => ({ src, alt }))).toEqual([{ src: "signed:1", alt: "An oak" }]);
    expect(images[0].className).toContain("h-12");
  });
});
