import { ReadError } from "@/data/backend";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { colors } from "@/theme/tokens";

import { dayMarks, eventHref, readBetweenAcross, readUpcomingAcross, visibleEvents } from "./allGroups";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const group = (groupId: string, color: string) => ({ groupId, name: groupId, isLeader: false, permissions: [], color }) as GroupMembership;
const a = group("a", "#111111");
const b = group("b", "#222222");
const event = (id: string, group_id: string, start_time: string) => ({ id, group_id, start_time }) as Event;

const a1 = event("a1", "a", "2099-03-01T15:00:00Z");
const a2 = event("a2", "a", "2099-03-03T15:00:00Z");
const b1 = event("b1", "b", "2099-03-02T15:00:00Z");

describe("reading every group's events", () => {
  it("reads each group once and merges them in start order", async () => {
    const upcomingEvents = jest.fn(async (_viewer: Viewer, groupId: string) => (groupId === "a" ? [a1, a2] : [b1]));
    expect(await readUpcomingAcross({ upcomingEvents }, viewer, [a, b])).toEqual([a1, b1, a2]);
    expect(upcomingEvents.mock.calls.map(([, groupId]) => groupId)).toEqual(["a", "b"]);
  });

  it("reads each group's dates in a period with the same bounds", async () => {
    const from = new Date("2099-03-01T00:00:00Z");
    const to = new Date("2099-03-08T00:00:00Z");
    const eventsBetween = jest.fn(async (_viewer: Viewer, groupId: string) => (groupId === "a" ? [a2] : [b1]));
    expect(await readBetweenAcross({ eventsBetween }, viewer, [a, b], from, to)).toEqual([b1, a2]);
    expect(eventsBetween).toHaveBeenCalledWith(viewer, "b", from, to);
  });

  it("fails as a whole when one group's read fails, so a group is never silently missing", async () => {
    const upcomingEvents = jest.fn(async (_viewer: Viewer, groupId: string) => {
      if (groupId === "b") throw new ReadError("REF");
      return [a1];
    });
    await expect(readUpcomingAcross({ upcomingEvents }, viewer, [a, b])).rejects.toBeInstanceOf(ReadError);
  });
});

describe("the Showing filter", () => {
  it("keeps the events of the groups left on", () => {
    expect(visibleEvents([a1, b1, a2], new Set(["a"]))).toEqual([a1, a2]);
    expect(visibleEvents([a1, b1, a2], new Set())).toEqual([]);
  });
});

describe("a day's dot", () => {
  it("is the group's color when one group has events that day, and Clay when several do", () => {
    const marks = dayMarks(
      new Map([
        ["2099-03-01", [a1]],
        ["2099-03-02", [b1, a2]],
        ["2099-03-03", []],
      ]),
      [a, b],
      colors.clay,
    );
    expect(marks.get("2099-03-01")).toBe(a.color);
    expect(marks.get("2099-03-02")).toBe(colors.clay);
    expect(marks.has("2099-03-03")).toBe(false);
  });
});

describe("an event's screen", () => {
  it("is the calendar's own for the tabs' group", () => {
    expect(eventHref("a", a1)).toBe(`/g/a/calendar/a1?occurrence=${encodeURIComponent(a1.start_time)}`);
  });

  it("is scoped to its own group inside the tabs' group for another group's event", () => {
    expect(eventHref("a", b1)).toBe(`/g/a/calendar/in/b/b1?occurrence=${encodeURIComponent(b1.start_time)}`);
  });
});
