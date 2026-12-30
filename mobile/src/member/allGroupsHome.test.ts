import { ReadError } from "@/data/backend";
import { NOT_CANCELLED, type HomeDates } from "@/data/cancelledEvents";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import type { Announcement, Event, GroupMembership, Viewer } from "@/data/types";

import {
  buildAllGroupsHome,
  countsLine,
  keepCounts,
  nextEvent,
  nextLine,
  OPTIONAL_READ_DEADLINE_MS,
  readAllGroupsHome,
  thisWeek,
} from "./allGroupsHome";

const now = new Date("2026-12-01T12:00:00Z");
const zone = "America/Chicago";
const a: GroupMembership = { groupId: "a", name: "Tuesday Group", isLeader: false, permissions: [], color: "#b5552f" };
const b: GroupMembership = { groupId: "b", name: "Young Couples", isLeader: true, permissions: [], color: "#2f6fb5" };
const viewer: Viewer = {
  userId: "u",
  orgId: "o",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  lastName: null,
  suffix: null,
  preferredName: null,
  timeZone: zone,
  churchName: null,
};

function event(id: string, groupId: string, start: string): Event {
  return {
    id,
    group_id: groupId,
    title: id,
    description: null,
    location: null,
    start_time: start,
    end_time: null,
    calendar_id: null,
    is_rsvp_enabled: false,
    show_attendee_list: true,
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    series_home_date: null,
    ...NOT_CANCELLED,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: false,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
    ask_food_needs: false,
    chat_enabled: false,
    spot_limit: null,
    reply_by: null,
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
    ...NO_HEAD_COUNT_SETTINGS,
  };
}

function announcement(id: string, groupId: string, publishedAt: string | null, createdAt = "2026-11-01T00:00:00Z"): Announcement {
  return { id, group_id: groupId, title: id, content: "", published_at: publishedAt, created_at: createdAt };
}

describe("All groups Home", () => {
  it("lists the week's events across groups in start order, each with its group", () => {
    const home = buildAllGroupsHome(
      [
        { group: a, events: [event("a1", "a", "2026-12-02T01:00:00Z"), event("a2", "a", "2026-12-04T01:00:00Z")], announcements: [], notices: [] },
        { group: b, events: [event("b1", "b", "2026-12-03T01:00:00Z")], announcements: [], notices: [] },
      ],
      now,
    );
    expect(home.thisWeek.map(({ item, group }) => [item.id, group.name])).toEqual([
      ["a1", "Tuesday Group"],
      ["b1", "Young Couples"],
      ["a2", "Tuesday Group"],
    ]);
  });

  it("leaves out events that started already or are more than a week away", () => {
    const home = buildAllGroupsHome(
      [
        {
          group: a,
          events: [event("started", "a", "2026-12-01T11:00:00Z"), event("later", "a", "2026-12-09T01:00:00Z")],
          announcements: [],
          notices: [],
        },
      ],
      now,
    );
    expect(home.thisWeek).toEqual([]);
    expect(home.cards[0].next?.id).toBe("started");
  });

  it("keeps an event as a card's Next for three hours after it ends, then moves on", () => {
    const ended = (hoursAgo: number) => ({
      ...event("ended", "a", new Date(now.getTime() - (hoursAgo + 1) * 3_600_000).toISOString()),
      end_time: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(),
    });
    const later = event("later", "a", "2026-12-03T01:00:00Z");
    expect(nextEvent([ended(2), later], now)?.id).toBe("ended");
    expect(nextEvent([ended(4), later], now)?.id).toBe("later");
    expect(nextEvent([ended(4)], now)).toBeNull();
    const home = buildAllGroupsHome([{ group: a, events: [ended(2), later], announcements: [], notices: [] }], now);
    expect(home.cards[0].next?.id).toBe("ended");
    expect(home.thisWeek.map(({ item }) => item.id)).toEqual(["later"]);
  });

  it("lists the groups' cancelled dates soonest first, each with its group", () => {
    const notice = (key: string, at: number) => ({ key, at, title: key, detail: null, occurrence: event(key, "a", "2026-12-03T01:00:00Z") });
    const home = buildAllGroupsHome(
      [
        { group: a, events: [], announcements: [], notices: [notice("later", 2)] },
        { group: b, events: [], announcements: [], notices: [notice("sooner", 1)] },
      ],
      now,
    );
    expect(home.notices.map(({ item, group }) => [item.key, group.groupId])).toEqual([
      ["sooner", "b"],
      ["later", "a"],
    ]);
    expect(home.thisWeek).toEqual([]);
  });

  it("keeps the three newest announcements across groups, newest first", () => {
    const home = buildAllGroupsHome(
      [
        {
          group: a,
          events: [],
          notices: [],
          announcements: [announcement("a1", "a", "2026-11-30T00:00:00Z"), announcement("a2", "a", "2026-11-20T00:00:00Z")],
        },
        {
          group: b,
          events: [],
          notices: [],
          announcements: [announcement("b1", "b", null, "2026-11-28T00:00:00Z"), announcement("b2", "b", "2026-11-10T00:00:00Z")],
        },
      ],
      now,
    );
    expect(home.announcements.map(({ item, group }) => [item.id, group.groupId])).toEqual([
      ["a1", "a"],
      ["b1", "b"],
      ["a2", "a"],
    ]);
  });

  it("gives each group a card in membership order with its next event", () => {
    const home = buildAllGroupsHome(
      [
        { group: b, events: [event("b1", "b", "2026-12-03T01:00:00Z")], announcements: [], notices: [] },
        { group: a, events: [], announcements: [], notices: [] },
      ],
      now,
    );
    expect(home.cards.map((card) => [card.group.groupId, card.next?.id ?? null])).toEqual([
      ["b", "b1"],
      ["a", null],
    ]);
  });

  it("lists the same week on a group's own Home: not yet started, and inside seven days", () => {
    const events = [
      event("under-way", "a", "2026-12-01T11:30:00Z"),
      event("starting", "a", "2026-12-01T12:00:00Z"),
      event("sixth-day", "a", "2026-12-07T12:00:00Z"),
      event("a-week-out", "a", "2026-12-08T12:00:00Z"),
    ];
    expect(thisWeek(events, now).map((e) => e.id)).toEqual(["starting", "sixth-day"]);
    const home = buildAllGroupsHome([{ group: a, events, announcements: [], notices: [] }], now);
    expect(home.thisWeek.map(({ item }) => item.id)).toEqual(thisWeek(events, now).map((e) => e.id));
  });

  it("writes the next line as the web does", () => {
    expect(nextLine(null, zone)).toBe("No upcoming events");
    expect(nextLine(event("e", "a", "2026-12-02T01:00:00Z"), zone)).toBe("Next: Tuesday · 7:00 PM");
  });

  const fakeBackend = () => ({
    homeDates: jest.fn(async (_viewer: Viewer, groupId: string, _endedGraceMs?: number): Promise<HomeDates> => ({
      events: [event(`${groupId}1`, groupId, "2026-12-02T01:00:00Z")],
      notices: [],
    })),
    announcements: jest.fn(async (_viewer: Viewer, _groupId: string, _limit?: number) => [] as Announcement[]),
    announcementCounts: jest.fn(async (_viewer: Viewer, _groupIds: string[]) => ({ a: 1 }) as Record<string, number>),
    openPrayerCounts: jest.fn(async (_viewer: Viewer, _groupIds: string[]) => ({ a: 2 }) as Record<string, number>),
    discoveryOn: jest.fn(async (_viewer: Viewer) => true),
  });

  it("reads every group's events and three newest announcements", async () => {
    const backend = fakeBackend();
    const home = await readAllGroupsHome(backend, viewer, [a, b], now);
    expect(backend.homeDates.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["a", 3 * 60 * 60 * 1000],
      ["b", 3 * 60 * 60 * 1000],
    ]);
    expect(backend.announcements.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["a", 3],
      ["b", 3],
    ]);
    expect(home.thisWeek).toHaveLength(2);
  });

  it("fails when any group's read fails, rather than showing a partial week", async () => {
    const backend = {
      ...fakeBackend(),
      homeDates: jest.fn(async (_viewer: Viewer, groupId: string): Promise<HomeDates> => {
        if (groupId === "b") throw new Error("offline");
        return { events: [], notices: [] };
      }),
    };
    await expect(readAllGroupsHome(backend, viewer, [a, b], now)).rejects.toThrow("offline");
  });

  it("counts each card's published announcements and open prayer requests", async () => {
    const backend = fakeBackend();
    const home = await readAllGroupsHome(backend, viewer, [a, b], now);
    expect(backend.announcementCounts).toHaveBeenCalledWith(viewer, ["a", "b"]);
    expect(backend.openPrayerCounts).toHaveBeenCalledWith(viewer, ["a", "b"]);
    expect(home.cards.map((card) => [card.group.groupId, card.counts])).toEqual([
      ["a", { announcements: 1, prayers: 2 }],
      ["b", { announcements: 0, prayers: 0 }],
    ]);
  });

  it("writes the counts as the web does", () => {
    expect(countsLine({ announcements: 1, prayers: 1 })).toBe("1 announcement · 1 prayer request");
    expect(countsLine({ announcements: 0, prayers: 3 })).toBe("0 announcements · 3 prayer requests");
  });

  it("leaves the counts off when the prayer requests couldn't be counted, and keeps the rest of Home", async () => {
    const backend = {
      ...fakeBackend(),
      openPrayerCounts: jest.fn(async (): Promise<Record<string, number>> => {
        throw new ReadError("ref");
      }),
    };
    const home = await readAllGroupsHome(backend, viewer, [a, b], now);
    expect(home.cards.map((card) => card.counts)).toEqual([null, null]);
    expect(home.thisWeek).toHaveLength(2);
  });

  it("shows Home without a count still pending at the deadline", async () => {
    jest.useFakeTimers();
    try {
      const backend = {
        ...fakeBackend(),
        openPrayerCounts: jest.fn(() => new Promise<Record<string, number>>(() => {})),
        discoveryOn: jest.fn(() => new Promise<boolean>(() => {})),
      };
      const pending = readAllGroupsHome(backend, viewer, [a, b], now);
      await jest.advanceTimersByTimeAsync(OPTIONAL_READ_DEADLINE_MS);
      const home = await pending;
      expect(home.cards.map((card) => card.counts)).toEqual([null, null]);
      expect(home.thisWeek).toHaveLength(2);
      expect(home.discoveryOn).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it("leaves the counts off every card when the announcement counts couldn't be read", async () => {
    const backend = {
      ...fakeBackend(),
      announcementCounts: jest.fn(async () => {
        throw new ReadError("ref");
      }),
    };
    const home = await readAllGroupsHome(backend, viewer, [a, b], now);
    expect(home.cards.map((card) => card.counts)).toEqual([null, null]);
  });

  it("keeps the counts a card showed when they couldn't be read again", async () => {
    const shown = await readAllGroupsHome(fakeBackend(), viewer, [a], now);
    const uncounted = {
      ...fakeBackend(),
      openPrayerCounts: jest.fn(async (): Promise<Record<string, number>> => {
        throw new ReadError("ref");
      }),
    };
    const next = keepCounts(shown, await readAllGroupsHome(uncounted, viewer, [a, b], now));
    expect(next.cards.map((card) => card.counts)).toEqual([{ announcements: 1, prayers: 2 }, null]);
  });

  it("offers Find a group only when the church lists groups to join", async () => {
    expect((await readAllGroupsHome(fakeBackend(), viewer, [a, b], now)).discoveryOn).toBe(true);
    const off = { ...fakeBackend(), discoveryOn: jest.fn(async () => false) };
    expect((await readAllGroupsHome(off, viewer, [a, b], now)).discoveryOn).toBe(false);
    const failed = {
      ...fakeBackend(),
      discoveryOn: jest.fn(async (): Promise<boolean> => {
        throw new Error("offline");
      }),
    };
    expect(await readAllGroupsHome(failed, viewer, [a, b], now)).toMatchObject({ discoveryOn: false, unreadParts: ["discoveryOn"] });
  });
});
