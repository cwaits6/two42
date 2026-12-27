import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { ActiveGroup } from "@/lib/groups/active";
import { GROUP_PERMISSIONS } from "@/lib/groups/permissions";
import { GROUP_DEFAULT_COLOR } from "@/lib/groups/calendar";
import { loadHomeCards } from "@/lib/groups/home";
import { loggedLines } from "@/lib/log/testing";

const A: ActiveGroup = { id: "a", name: "Grace", color: GROUP_DEFAULT_COLOR, role: "leader", permissions: [...GROUP_PERMISSIONS] };
const B: ActiveGroup = { id: "b", name: "Hope", color: GROUP_DEFAULT_COLOR, role: "member", permissions: [] };

type Result = { data?: unknown[] | null; error: unknown };

function makeClient(results: Record<string, Result>) {
  const eqs: Record<string, [string, unknown][]> = {};
  const ins: Record<string, [string, unknown][]> = {};
  const ors: Record<string, string> = {};
  const client = {
    from(table: string) {
      eqs[table] = [];
      ins[table] = [];
      const chain = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          eqs[table].push([col, val]);
          return chain;
        },
        in: (col: string, val: unknown) => {
          ins[table].push([col, val]);
          return chain;
        },
        or: (filter: string) => {
          ors[table] = filter;
          return chain;
        },
        lte: () => chain,
        order: () => chain,
        limit: () => chain,
        then: (resolve: (v: Result) => unknown, reject?: (e: unknown) => unknown) =>
          Promise.resolve(results[table]).then(resolve, reject),
      };
      return chain;
    },
  } as unknown as SupabaseClient<Database>;
  return { client, eqs, ins, ors };
}

const NOW = new Date("2026-10-09T12:00:00Z");

async function loadOrFail(client: SupabaseClient<Database>, groups: ActiveGroup[]) {
  const result = await loadHomeCards(client, { orgId: "org-1", timeZone: "America/New_York", removals: [], groups });
  if (!result) throw new Error("loadHomeCards reported a failed read");
  return result;
}

function event(id: string, start: string, groupId = "a") {
  return {
    id,
    group_id: groupId,
    title: `Event ${id}`,
    start_time: start,
    end_time: null,
    location: "Room 1",
    recurrence_frequency: null,
    recurrence_until: null,
    series_id: null,
  };
}

const groupRows = (...ids: string[]) => ids.map((group_id) => ({ group_id }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadHomeCards", () => {
  it("scopes every chain to the caller's org and the member's groups", async () => {
    const { client, eqs, ins } = makeClient({
      events: { data: [], error: null },
      announcements: { data: [], error: null },
      prayer_wall: { data: [], error: null },
    });

    await loadHomeCards(client, { orgId: "org-1", timeZone: "America/New_York", removals: [], groups: [A, B] });

    for (const table of ["events", "announcements", "prayer_wall"]) {
      expect(eqs[table]).toContainEqual(["org_id", "org-1"]);
      expect(ins[table]).toEqual([["group_id", ["a", "b"]]]);
    }
  });

  it("returns one card per group with that group's next event and counts", async () => {
    const { client } = makeClient({
      events: {
        data: [
          event("e1", "2026-10-10T18:00:00Z", "a"),
          event("e2", "2026-10-11T18:00:00Z", "b"),
          event("e3", "2026-10-20T18:00:00Z", "a"),
        ],
        error: null,
      },
      announcements: { data: groupRows("a", "a", "b"), error: null },
      prayer_wall: { data: groupRows("b"), error: null },
    });

    const { cards } = await loadOrFail(client, [A, B]);

    expect(cards.map((c) => c.group)).toEqual([A, B]);
    expect(cards[0].nextEvent).toEqual({
      id: "e1",
      title: "Event e1",
      start_time: "2026-10-10T18:00:00Z",
      location: "Room 1",
    });
    expect(cards[0].announcementCount).toBe(2);
    expect(cards[0].prayerCount).toBe(0);
    expect(cards[1].nextEvent?.id).toBe("e2");
    expect(cards[1].announcementCount).toBe(1);
    expect(cards[1].prayerCount).toBe(1);
  });

  it("gives a group with nothing scheduled no next event and zero counts", async () => {
    const { client } = makeClient({
      events: { data: [event("e1", "2026-10-10T18:00:00Z", "a")], error: null },
      announcements: { data: groupRows("a"), error: null },
      prayer_wall: { data: [], error: null },
    });

    const { cards } = await loadOrFail(client, [A, B]);

    expect(cards[1]).toEqual({ group: B, nextEvent: null, announcementCount: 0, prayerCount: 0 });
  });

  it("lists the next seven days across groups, each row carrying its group", async () => {
    const { client } = makeClient({
      events: {
        data: [
          event("past", "2026-10-08T18:00:00Z", "a"),
          event("soon", "2026-10-12T18:00:00Z", "b"),
          event("later", "2026-10-20T18:00:00Z", "a"),
        ],
        error: null,
      },
      announcements: { data: null, error: null },
      prayer_wall: { data: null, error: null },
    });

    const { thisWeek, cards } = await loadOrFail(client, [A, B]);

    expect(thisWeek).toEqual([
      { event: { id: "soon", title: "Event soon", start_time: "2026-10-12T18:00:00Z", location: "Room 1" }, groupId: "b", coverRow: { id: "soon", series_id: null } },
    ]);
    expect(cards[0].announcementCount).toBe(0);
    expect(cards[0].prayerCount).toBe(0);
  });

  it("hands on an event's cover photo, and a date saved on its own with the event that holds its photo", async () => {
    const photo = { cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An invitation" };
    const none = { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
    const moved = { ...event("moved", "2026-10-13T18:00:00Z"), ...none, series_id: "series", series_occurrence_date: "2026-10-12T18:00:00Z" };
    const { client } = makeClient({
      events: { data: [{ ...event("once", "2026-10-12T18:00:00Z"), ...photo }, moved], error: null },
      announcements: { data: [], error: null },
      prayer_wall: { data: [], error: null },
    });

    const { thisWeek } = await loadOrFail(client, [A]);

    expect(thisWeek.map((row) => row.coverRow)).toEqual([
      { id: "once", series_id: null, ...photo },
      { id: "moved", series_id: "series", ...none },
    ]);
  });

  it("drops the old day of a date moved into the past, which it reads by that day", async () => {
    const weekly = {
      ...event("series", "2026-09-04T18:00:00Z"),
      recurrence_frequency: "weekly",
      recurrence_interval: 1,
      recurrence_end_mode: "never",
    };
    const moved = { ...event("moved", "2026-10-01T18:00:00Z"), series_id: "series", series_occurrence_date: "2026-10-09T18:00:00Z" };
    const { client, ors } = makeClient({
      events: { data: [weekly, moved], error: null },
      announcements: { data: [], error: null },
      prayer_wall: { data: [], error: null },
    });

    const { thisWeek, cards } = await loadOrFail(client, [A, B]);

    expect(ors.events.split(",").at(-1)).toBe("series_occurrence_date.gte.2026-10-08T12:00:00.000Z");
    expect(thisWeek).toEqual([]);
    expect(cards[0].nextEvent?.start_time).toBe("2026-10-16T18:00:00.000Z");
  });

  it("reports a failed read as null instead of an empty week and zero counts", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { client } = makeClient({
      events: { data: [event("soon", "2026-10-12T18:00:00Z")], error: null },
      announcements: { data: null, error: { message: "boom" } },
      prayer_wall: { data: [], error: null },
    });

    const result = await loadHomeCards(client, { orgId: "org-1", timeZone: "America/New_York", removals: [], groups: [A] });

    expect(result).toBeNull();
    expect(loggedLines(vi.mocked(console.log))).toEqual([
      expect.objectContaining({ what: "Home read failed", step: "announcements" }),
    ]);
  });
});

describe("cancelled events", () => {
  const potluck = {
    ...event("potluck", "2026-10-12T18:00:00Z"),
    title: "Potluck",
    event_cancelled_at: "2026-10-08T12:00:00Z",
    event_cancel_shown_until: "2026-11-05T12:00:00Z",
  };
  const load = (removals: { event_id: string; occurrence_date: string | null }[]) => {
    const { client } = makeClient({
      events: { data: [potluck, event("on", "2026-10-13T18:00:00Z")], error: null },
      announcements: { data: [], error: null },
      prayer_wall: { data: [], error: null },
    });
    return loadHomeCards(client, { orgId: "org-1", timeZone: "America/New_York", removals, groups: [A] });
  };

  it("puts a cancelled event in a notice, and off the card and This week", async () => {
    const home = await load([]);
    expect(home?.notices).toEqual([
      expect.objectContaining({
        kind: "cancelled",
        title: "Potluck on Oct 12 is cancelled",
        href: expect.stringContaining("/g/a/calendar/potluck"),
      }),
    ]);
    expect(home?.cards[0].nextEvent?.id).toBe("on");
    expect(home?.thisWeek.map((row) => row.event.id)).toEqual(["on"]);
  });

  it("leaves out what the reader removed", async () => {
    expect((await load([{ event_id: "potluck", occurrence_date: null }]))?.notices).toEqual([]);
  });
});
