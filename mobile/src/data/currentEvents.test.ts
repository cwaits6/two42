import { currentAndUpcomingEvents } from "./currentEvents";
import type { Event } from "./types";

const now = new Date("2026-12-06T15:05:00Z");

function event(id: string, start: string, end: string | null): Event {
  return {
    id,
    group_id: "g",
    title: id,
    start_time: start,
    end_time: end,
    recurrence_frequency: null,
    series_id: null,
    is_cancelled: false,
  } as unknown as Event;
}

describe("currentAndUpcomingEvents", () => {
  it("keeps a meeting under way and upcoming ones, and drops ended ones", () => {
    const events = [
      event("ended", "2026-12-06T13:00:00Z", "2026-12-06T14:00:00Z"),
      event("under-way", "2026-12-06T15:00:00Z", "2026-12-06T16:00:00Z"),
      event("later", "2026-12-07T15:00:00Z", "2026-12-07T16:00:00Z"),
    ];
    expect(currentAndUpcomingEvents(events, "UTC", now).map((e) => e.id)).toEqual(["under-way", "later"]);
  });

  it("keeps an ended event for as long as the grace asked for", () => {
    const events = [
      event("ended-4h", "2026-12-06T10:00:00Z", "2026-12-06T11:00:00Z"),
      event("ended-1h", "2026-12-06T13:00:00Z", "2026-12-06T14:00:00Z"),
      event("later", "2026-12-07T15:00:00Z", null),
    ];
    const threeHours = 3 * 60 * 60 * 1000;
    expect(currentAndUpcomingEvents(events, "UTC", now, undefined, threeHours).map((e) => e.id)).toEqual(["ended-1h", "later"]);
    expect(currentAndUpcomingEvents(events, "UTC", now).map((e) => e.id)).toEqual(["later"]);
  });

  it("keeps a multi-day event that started more than a day ago and ended within the grace", () => {
    const events = [event("two-day", "2026-12-05T14:00:00Z", "2026-12-06T14:00:00Z")];
    const threeHours = 3 * 60 * 60 * 1000;
    expect(currentAndUpcomingEvents(events, "UTC", now, undefined, threeHours).map((e) => e.id)).toEqual(["two-day"]);
    expect(currentAndUpcomingEvents(events, "UTC", now).map((e) => e.id)).toEqual([]);
  });

  it("counts an event with no end as running for the default length", () => {
    const events = [event("open", "2026-12-06T14:00:00Z", null), event("old", "2026-12-06T12:00:00Z", null)];
    expect(currentAndUpcomingEvents(events, "UTC", now).map((e) => e.id)).toEqual(["open"]);
  });
});
