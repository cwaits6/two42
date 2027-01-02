import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { readAnnouncementCounts, readDiscoveryOn, readGroupHome, readNewPrayerCount, readOpenPrayerCounts, type HomeSources } from "./homeReads";
import type { DirectoryHouseholdFull, DirectoryPerson, PrayerWallRow, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
// Tuesday, Nov 3, 2026, 9:00 AM in New York.
const NOW = new Date("2026-11-03T14:00:00Z");

type Call = [method: string, ...args: unknown[]];
type Result = { data?: unknown; error?: unknown; count?: number | null };

/** A client that records each chain and answers it by table and selected columns. */
function stubClient(answer: (table: string, select: string, calls: Call[]) => Result) {
  const chains: { table: string; calls: Call[] }[] = [];
  const client = {
    from(table: string) {
      const chain = { table, calls: [] as Call[] };
      chains.push(chain);
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "or", "gt", "gte", "lte", "order", "limit", "range", "maybeSingle"]) {
        query[method] = (...args: unknown[]) => (chain.calls.push([method, ...args]), query);
      }
      query.then = (resolve: (r: Result) => void) => {
        const select = String(chain.calls.find(([method]) => method === "select")?.[1] ?? "");
        resolve({ data: [], error: null, ...answer(table, select, chain.calls) });
      };
      return query;
    },
    rpc: async () => ({ data: ["asks-first"], error: null }),
  } as unknown as SupabaseClient;
  return { client, chains };
}

const request = (id: string, over: Partial<PrayerWallRow> = {}) =>
  ({ id, body: `body of ${id}`, is_answered: false, mine: false, i_am_praying: false, ...over }) as PrayerWallRow;

const sources = (over: Partial<HomeSources> = {}): HomeSources => ({
  directory: async () => ({ people: [{ id: "p1" } as DirectoryPerson], households: [{ id: "h1" } as DirectoryHouseholdFull] }),
  prayerBoard: async () => ({ requests: [] }),
  ...over,
});

const read = (client: SupabaseClient, over: Partial<HomeSources> = {}) =>
  readGroupHome(client, "id, title", viewer, "g1", sources(over), NOW);

describe("readGroupHome", () => {
  it("filters every read on the member's church, and every group read on the group", async () => {
    const { client, chains } = stubClient(() => ({}));
    await read(client);
    expect(chains.map((c) => c.table).sort()).toEqual(
      ["announcements", "event_removals", "events", "group_members", "lectures", "lectures", "prayer_wall", "rsvps", "serving_signups"].sort(),
    );
    for (const { table, calls } of chains) {
      expect([table, calls.some(([m, column, value]) => m === "eq" && column === "org_id" && value === "o1")]).toEqual([table, true]);
      const scoped = calls.find(([m, column]) => m === "eq" && (column === "group_id" || column === "teams.group_id" || column === "user_id" || column === "profile_id"));
      expect([table, scoped?.[2]]).toEqual([table, table === "rsvps" || table === "event_removals" ? "u1" : "g1"]);
    }
  });

  it("returns what the member removed from their own calendar", async () => {
    const removals = [{ event_id: "potluck", occurrence_date: null }];
    const { client } = stubClient((table) => (table === "event_removals" ? { data: removals } : {}));
    expect((await read(client)).removals).toEqual(removals);
  });

  it("asks the prayer wall for ids and times only, never the text", async () => {
    const { client, chains } = stubClient(() => ({}));
    await read(client);
    const wall = chains.find((c) => c.table === "prayer_wall")!;
    expect(wall.calls).toEqual([
      ["select", "id, updated_at"],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["eq", "is_answered", true],
      ["gte", "updated_at", "2026-10-20T14:00:00.000Z"],
      ["order", "updated_at", { ascending: false }],
      ["limit", 3],
    ]);
  });

  it("reads the web's windows: a day back for events, 14 days for lessons, a week of serving dates", async () => {
    const { client, chains } = stubClient(() => ({}));
    await read(client);
    const calls = (table: string, select?: string) =>
      chains.find((c) => c.table === table && (!select || c.calls.some(([m, columns]) => m === "select" && columns === select)))!.calls;
    expect(calls("events")).toContainEqual([
      "or",
      "start_time.gte.2026-11-02T14:00:00.000Z,end_time.gte.2026-11-03T11:00:00.000Z,and(recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.2026-11-02T14:00:00.000Z)),series_occurrence_date.gte.2026-11-02T14:00:00.000Z",
    ]);
    expect(calls("events")).toContainEqual(["select", "id, title"]);
    expect(calls("lectures", "id, title, video_url, lecture_date, scripture_reference, created_at")).toContainEqual([
      "or",
      "and(lecture_date.gte.2026-10-20,lecture_date.lte.2026-11-03),and(lecture_date.is.null,created_at.gte.2026-10-20T14:00:00.000Z)",
    ]);
    expect(calls("serving_signups")).toEqual(
      expect.arrayContaining([
        ["gte", "service_date", "2026-11-03"],
        ["lte", "service_date", "2026-11-10"],
      ]),
    );
    expect(calls("announcements")).toEqual(
      expect.arrayContaining([
        ["eq", "is_published", true],
        ["lte", "published_at", "2026-11-03T14:00:00.000Z"],
        ["limit", 3],
      ]),
    );
    expect(calls("rsvps")).toContainEqual(["select", "event_id, user_id, status, occurrence_date, waiting_order, from_series"]);
  });

  it("returns each list, the lesson count, and the directory it was handed", async () => {
    const { client } = stubClient((table, select) => {
      if (table === "lectures" && select === "id") return { data: null, count: 4 };
      if (table === "group_members") return { data: [{ profile_id: "p1", joined_at: "2026-11-01T00:00:00Z" }] };
      return {};
    });
    const home = await read(client);
    expect(home).toMatchObject({
      events: [],
      rsvps: [],
      formEventIds: ["asks-first"],
      lessonCount: 4,
      people: [{ id: "p1" }],
      households: [{ id: "h1" }],
      roster: [{ profile_id: "p1", joined_at: "2026-11-01T00:00:00Z" }],
      signups: [],
      lessons: [],
      announcements: [],
      answeredPrayers: [],
      openPrayers: [],
      hasOpenPrayer: false,
      failed: {},
    });
  });

  it("reads events a page at a time after the last row read, until a short page", async () => {
    let pages = 0;
    const { client, chains } = stubClient((table) => {
      if (table !== "events") return {};
      pages += 1;
      const start = `2026-11-0${pages + 2}T19:00:00+00:00`;
      return { data: Array.from({ length: pages === 1 ? 500 : 2 }, (_, i) => ({ id: `e${pages}-${i}`, start_time: start })) };
    });
    const home = await read(client);
    expect(home.events).toHaveLength(502);
    const events = chains.filter((c) => c.table === "events");
    expect(events.map((c) => c.calls.find(([m]) => m === "limit"))).toEqual([
      ["limit", 500],
      ["limit", 500],
    ]);
    expect(String(events[1].calls.find(([m]) => m === "or")?.[1])).toMatch(
      /^and\(or\(start_time\.gte\..*\),or\(start_time\.gt\."2026-11-03T19:00:00\+00:00",and\(start_time\.eq\."2026-11-03T19:00:00\+00:00",id\.gt\.e1-499\)\)\)$/,
    );
  });

  it("reads the series of a date edited on its own when the window left it out", async () => {
    const moved = { id: "x1", series_id: "s1", start_time: "2026-11-05T19:00:00+00:00" };
    const { client, chains } = stubClient((table, _select, calls) => {
      if (table !== "events") return {};
      if (calls.some(([m]) => m === "in")) return { data: [{ id: "s1", series_id: null }] };
      return { data: [moved, { id: "s2", series_id: null }, { id: "x2", series_id: "s2" }] };
    });
    const home = await read(client);
    expect(home.events?.map((e) => e.id)).toEqual(["x1", "s2", "x2", "s1"]);
    const anchors = chains.find((c) => c.table === "events" && c.calls.some(([m]) => m === "in"))!;
    expect(anchors.calls).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "g1"],
        ["in", "id", ["s1"]],
      ]),
    );
  });

  it("gives a date edited on its own its event's cover photo, whether that event is in the window or read apart", async () => {
    const cover = { cover_photo_url: "u", cover_photo_shape: "wide", cover_photo_description: "A red canoe" };
    const none = { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
    const root = { id: "s1", series_id: null, ...cover };
    const moved = { id: "x1", series_id: "s1", ...none };
    for (const isInWindow of [true, false]) {
      const { client } = stubClient((table, _select, calls) => {
        if (table !== "events") return {};
        if (calls.some(([m]) => m === "in")) return { data: [root] };
        return { data: isInWindow ? [root, moved] : [moved] };
      });
      expect((await read(client)).events?.find((e) => e.id === "x1")).toEqual({ ...moved, ...cover });
    }
  });

  it("reads the roster and the viewer's replies a page at a time, so a large group keeps every row", async () => {
    let rosterPages = 0;
    let replyPages = 0;
    const { client, chains } = stubClient((table) => {
      if (table === "group_members") {
        rosterPages += 1;
        const length = rosterPages === 1 ? 500 : 2;
        return { data: Array.from({ length }, (_, i) => ({ profile_id: `p${rosterPages}-${i}`, joined_at: "2026-11-01T00:00:00Z" })) };
      }
      if (table === "rsvps") {
        replyPages += 1;
        const length = replyPages === 1 ? 500 : 1;
        return { data: Array.from({ length }, (_, i) => ({ event_id: `e${i}`, user_id: "u1", status: "yes", occurrence_date: "2026-11-05" })) };
      }
      return {};
    });
    const home = await read(client);
    expect(home.roster).toHaveLength(502);
    expect(home.rsvps).toHaveLength(501);
    const roster = chains.filter((c) => c.table === "group_members");
    expect(roster[0].calls).toContainEqual(["order", "profile_id"]);
    expect(roster[1].calls).toContainEqual(["gt", "profile_id", "p1-499"]);
    const replies = chains.filter((c) => c.table === "rsvps");
    expect(replies[1].calls).toContainEqual(["or", "event_id.gt.e499,and(event_id.eq.e499,occurrence_date.gt.2026-11-05)"]);
  });

  it("reads every serving date of the week past one page, in a unique order", async () => {
    const all = Array.from({ length: 1001 }, (_, i) => ({ team_id: "t1", service_date: `date-${i}`, serving_signup_attendees: [] }));
    const { client, chains } = stubClient((table, _select, calls) => {
      if (table !== "serving_signups") return {};
      const [, from, to] = calls.find(([method]) => method === "range") ?? ["range", 0, 999];
      return { data: all.slice(from as number, (to as number) + 1) };
    });
    const home = await read(client);
    expect(home.signups).toHaveLength(1001);
    expect(home.signups?.[1000].service_date).toBe("date-1000");
    const signups = chains.filter((c) => c.table === "serving_signups");
    for (const { calls } of signups) {
      expect(calls.filter(([method]) => method === "order").map(([, column]) => column)).toEqual(["service_date", "id"]);
      expect(calls).toContainEqual(["eq", "org_id", "o1"]);
    }
  });

  it("fails one list only, under its own reference, when its read fails", async () => {
    for (const [table, list, name] of [
      ["events", "events", "events"],
      ["rsvps", "rsvps", "rsvps"],
      ["group_members", "roster", "roster"],
      ["serving_signups", "signups", "signups"],
      ["announcements", "announcements", "announcements"],
    ] as const) {
      const { client } = stubClient((asked) => (asked === table ? { data: null, error: { code: "42501" } } : {}));
      const home = await read(client);
      expect([table, home[list]]).toEqual([table, null]);
      expect(Object.keys(home.failed)).toEqual([name]);
      expect(home.failed[name]).toEqual(expect.any(String));
      const others = (["events", "rsvps", "roster", "signups", "announcements", "lessons"] as const).filter((key) => key !== list);
      for (const key of others) expect([table, key, home[key]]).toEqual([table, key, []]);
    }
  });

  it("reads a failed lesson count as not known, and a failed lessons read as its own failure", async () => {
    const { client } = stubClient((table, select) =>
      table === "lectures" ? (select === "id" ? { count: null, error: { code: "500" } } : { data: null, error: { code: "500" } }) : {},
    );
    const home = await read(client);
    expect(home.lessonCount).toBeNull();
    expect(home.lessons).toBeNull();
    expect(Object.keys(home.failed)).toEqual(["lessons"]);
  });

  it("fails the people and households together when the directory read fails, keeping its reference", async () => {
    const { client } = stubClient(() => ({}));
    const home = await read(client, {
      directory: async () => {
        throw new ReadError("ref-directory");
      },
    });
    expect(home.people).toBeNull();
    expect(home.households).toBeNull();
    expect(home.failed).toEqual({ directory: "ref-directory" });
    expect(home.events).toEqual([]);
  });

  it("takes prayer text from the web's route: the newest open request that is not the viewer's or prayed for", async () => {
    const { client } = stubClient(() => ({}));
    const requests = [
      request("mine", { mine: true }),
      request("praying", { i_am_praying: true }),
      request("answered", { is_answered: true }),
      request("pick"),
      request("older"),
    ];
    const home = await read(client, { prayerBoard: async () => ({ requests }) });
    expect(home.openPrayers).toEqual([requests[3]]);
    expect(home.hasOpenPrayer).toBe(true);
  });

  it("has no request to show when every open one is the viewer's or prayed for, and still knows one is open", async () => {
    const { client } = stubClient(() => ({}));
    const home = await read(client, { prayerBoard: async () => ({ requests: [request("mine", { mine: true })] }) });
    expect(home.openPrayers).toEqual([]);
    expect(home.hasOpenPrayer).toBe(true);
  });

  it("gives newly answered requests the route's text and the wall's answered time, in the wall's order", async () => {
    const { client } = stubClient((table) =>
      table === "prayer_wall"
        ? {
            data: [
              { id: "b", updated_at: "2026-11-02T10:00:00Z" },
              { id: "gone", updated_at: "2026-11-01T10:00:00Z" },
              { id: "a", updated_at: "2026-10-30T10:00:00Z" },
            ],
          }
        : {},
    );
    const requests = [request("a", { is_answered: true }), request("b", { is_answered: true })];
    const home = await read(client, { prayerBoard: async () => ({ requests }) });
    expect(home.answeredPrayers).toEqual([
      { ...requests[1], answered_at: "2026-11-02T10:00:00Z" },
      { ...requests[0], answered_at: "2026-10-30T10:00:00Z" },
    ]);
  });

  it("fails all of prayer when the route does, and the answered list alone when the wall read does", async () => {
    const route = await read(stubClient(() => ({})).client, {
      prayerBoard: async () => {
        throw new ReadError("ref-prayer");
      },
    });
    expect([route.openPrayers, route.hasOpenPrayer, route.answeredPrayers]).toEqual([null, null, null]);
    expect(route.failed).toEqual({ prayer: "ref-prayer" });

    const wall = await read(stubClient((table) => (table === "prayer_wall" ? { data: null, error: { code: "500" } } : {})).client, {
      prayerBoard: async () => ({ requests: [request("open")] }),
    });
    expect(wall.answeredPrayers).toBeNull();
    expect(wall.openPrayers).toHaveLength(1);
    expect(Object.keys(wall.failed)).toEqual(["answered"]);
  });
});

describe("readAnnouncementCounts", () => {
  it("counts each group's published announcements in the member's church", async () => {
    const totals: Record<string, number> = { a: 1200, b: 1, c: 0 };
    const { client, chains } = stubClient((_table, _select, calls) => ({
      data: null,
      count: totals[String(calls.find(([, column]) => column === "group_id")?.[2])],
    }));
    expect(await readAnnouncementCounts(client, viewer, ["a", "b", "c"], NOW)).toEqual({ a: 1200, b: 1 });
    expect(chains.map((c) => c.calls)).toEqual(
      ["a", "b", "c"].map((groupId) => [
        ["select", "id", { count: "exact", head: true }],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", groupId],
        ["eq", "is_published", true],
        ["lte", "published_at", "2026-11-03T14:00:00.000Z"],
      ]),
    );
  });

  it("reads nothing for no groups, and fails as a read error", async () => {
    const none = stubClient(() => ({}));
    expect(await readAnnouncementCounts(none.client, viewer, [], NOW)).toEqual({});
    expect(none.chains).toEqual([]);
    const failing = stubClient(() => ({ data: null, error: { code: "500" } }));
    await expect(readAnnouncementCounts(failing.client, viewer, ["a"], NOW)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readOpenPrayerCounts", () => {
  it("counts each group's open requests in the database, never reading their text", async () => {
    const totals: Record<string, number> = { a: 1500, b: 0 };
    const { client, chains } = stubClient((_table, _select, calls) => ({
      data: null,
      count: totals[String(calls.find(([, column]) => column === "group_id")?.[2])],
    }));
    expect(await readOpenPrayerCounts(client, viewer, ["a", "b"])).toEqual({ a: 1500 });
    expect(chains[0]).toEqual({
      table: "prayer_wall",
      calls: [
        ["select", "id", { count: "exact", head: true }],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "a"],
        ["eq", "is_answered", false],
      ],
    });
    const failing = stubClient(() => ({ data: null, error: { code: "500" } }));
    await expect(readOpenPrayerCounts(failing.client, viewer, ["a"])).rejects.toBeInstanceOf(ReadError);
  });
});

describe("readNewPrayerCount", () => {
  it("counts the group's open requests of the last 14 days in the database, never reading their text", async () => {
    const { client, chains } = stubClient(() => ({ data: null, count: 3 }));
    expect(await readNewPrayerCount(client, viewer, "a", new Date("2026-03-15T00:00:00.000Z"))).toBe(3);
    expect(chains[0]).toEqual({
      table: "prayer_wall",
      calls: [
        ["select", "id", { count: "exact", head: true }],
        ["eq", "org_id", "o1"],
        ["eq", "group_id", "a"],
        ["eq", "is_answered", false],
        ["gte", "created_at", "2026-03-01T00:00:00.000Z"],
      ],
    });
  });

  it("is null when the count failed, so the row shows no number", async () => {
    const failing = stubClient(() => ({ data: null, error: { code: "500" } }));
    expect(await readNewPrayerCount(failing.client, viewer, "a")).toBeNull();
  });
});

describe("readDiscoveryOn", () => {
  it("reads the church's own setting, and gives no answer when it can't", async () => {
    const on = stubClient(() => ({ data: { group_discovery: true } }));
    expect(await readDiscoveryOn(on.client, viewer)).toBe(true);
    expect(on.chains[0]).toEqual({ table: "organizations", calls: [["select", "group_discovery"], ["eq", "id", "o1"], ["maybeSingle"]] });
    expect(await readDiscoveryOn(stubClient(() => ({ data: { group_discovery: false } })).client, viewer)).toBe(false);
    await expect(readDiscoveryOn(stubClient(() => ({ data: null, error: { code: "500" } })).client, viewer)).rejects.toMatchObject({ refused: false });
    await expect(readDiscoveryOn(stubClient(() => ({ data: null })).client, viewer)).rejects.toMatchObject({ refused: true });
  });
});
