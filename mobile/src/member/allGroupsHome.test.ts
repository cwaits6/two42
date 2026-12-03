import type { Announcement, Event, GroupMembership, Viewer } from "@/data/types";

import { buildAllGroupsHome, nextLine, readAllGroupsHome } from "./allGroupsHome";

const now = new Date("2026-12-01T12:00:00Z");
const zone = "America/Chicago";
const a: GroupMembership = { groupId: "a", name: "Tuesday Group", isLeader: false, color: "#b5552f" };
const b: GroupMembership = { groupId: "b", name: "Young Couples", isLeader: true, color: "#2f6fb5" };
const viewer: Viewer = {
  userId: "u",
  orgId: "o",
  role: "member",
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
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    is_cancelled: false,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: false,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
  };
}

function announcement(id: string, groupId: string, publishedAt: string | null, createdAt = "2026-11-01T00:00:00Z"): Announcement {
  return { id, group_id: groupId, title: id, content: "", published_at: publishedAt, created_at: createdAt };
}

describe("All groups Home", () => {
  it("lists the week's events across groups in start order, each with its group", () => {
    const home = buildAllGroupsHome(
      [
        { group: a, events: [event("a1", "a", "2026-12-02T01:00:00Z"), event("a2", "a", "2026-12-04T01:00:00Z")], announcements: [] },
        { group: b, events: [event("b1", "b", "2026-12-03T01:00:00Z")], announcements: [] },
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
        },
      ],
      now,
    );
    expect(home.thisWeek).toEqual([]);
    expect(home.cards[0].next?.id).toBe("started");
  });

  it("keeps the three newest announcements across groups, newest first", () => {
    const home = buildAllGroupsHome(
      [
        {
          group: a,
          events: [],
          announcements: [announcement("a1", "a", "2026-11-30T00:00:00Z"), announcement("a2", "a", "2026-11-20T00:00:00Z")],
        },
        {
          group: b,
          events: [],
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
        { group: b, events: [event("b1", "b", "2026-12-03T01:00:00Z")], announcements: [] },
        { group: a, events: [], announcements: [] },
      ],
      now,
    );
    expect(home.cards.map((card) => [card.group.groupId, card.next?.id ?? null])).toEqual([
      ["b", "b1"],
      ["a", null],
    ]);
  });

  it("writes the next line as the web does", () => {
    expect(nextLine(null, zone)).toBe("No upcoming events");
    expect(nextLine(event("e", "a", "2026-12-02T01:00:00Z"), zone)).toBe("Next: Tuesday · 7:00 PM");
  });

  it("reads every group's events and three newest announcements", async () => {
    const backend = {
      upcomingEvents: jest.fn(async (_viewer: Viewer, groupId: string) => [event(`${groupId}1`, groupId, "2026-12-02T01:00:00Z")]),
      announcements: jest.fn(async (_viewer: Viewer, _groupId: string, _limit?: number) => [] as Announcement[]),
    };
    const home = await readAllGroupsHome(backend, viewer, [a, b], now);
    expect(backend.upcomingEvents.mock.calls.map((call) => call[1])).toEqual(["a", "b"]);
    expect(backend.announcements.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ["a", 3],
      ["b", 3],
    ]);
    expect(home.thisWeek).toHaveLength(2);
  });

  it("fails when any group's read fails, rather than showing a partial week", async () => {
    const backend = {
      upcomingEvents: jest.fn(async (_viewer: Viewer, groupId: string) => {
        if (groupId === "b") throw new Error("offline");
        return [];
      }),
      announcements: jest.fn(async () => [] as Announcement[]),
    };
    await expect(readAllGroupsHome(backend, viewer, [a, b], now)).rejects.toThrow("offline");
  });
});
