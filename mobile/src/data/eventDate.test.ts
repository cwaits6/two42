import { expandUpcomingEvents } from "@/shared/recurrence";

import { NOT_CANCELLED } from "./cancelledEvents";
import { eventDate, hasDateToCome } from "./eventDate";
import type { Event } from "./types";

const ZONE = "America/New_York";
// Tuesday, Nov 3, 2026, 9:00 AM in New York.
const NOW = new Date("2026-11-03T14:00:00Z");

const series = {
  ...NOT_CANCELLED,
  id: "s1",
  title: "Weekly study",
  start_time: "2026-10-06T23:00:00.000Z",
  end_time: null,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
  series_id: null,
  series_occurrence_date: null,
} as Event;
const NOV_3 = "2026-11-04T00:00:00.000Z";
const NOV_10 = "2026-11-11T00:00:00.000Z";
const NOV_17 = "2026-11-18T00:00:00.000Z";
const own = (start: string, over: Partial<Event>) =>
  ({ ...series, id: `x-${start}`, series_id: "s1", series_occurrence_date: start, start_time: start, recurrence_frequency: null, ...over }) as Event;
const cancelledDate = (start: string) => own(start, { is_cancelled: true, date_cancelled_at: "2026-11-01T00:00:00Z", cancel_placeholder: true });
const cancelled = { ...series, event_cancelled_at: "2026-11-02T00:00:00Z", event_cancel_shown_until: "2026-11-30T00:00:00Z" };

describe("the date an event's page shows", () => {
  it("is the next one that is on when none is asked for", () => {
    expect(eventDate(series, [cancelledDate(NOV_3)], null, ZONE, NOW)?.start_time).toBe(NOV_10);
  });

  it("is the next one by the time it shows, not by the day it was moved from", () => {
    const later = own(NOV_3, { start_time: "2026-11-20T00:00:00.000Z" });
    expect(eventDate(series, [later], null, ZONE, NOW)?.start_time).toBe(NOV_10);
  });

  it("names a cancelled date by its series, marked", () => {
    expect(eventDate(series, [cancelledDate(NOV_10)], NOV_10, ZONE, NOW)).toMatchObject({
      id: "s1",
      start_time: NOV_10,
      date_cancelled_at: "2026-11-01T00:00:00Z",
    });
  });

  it("is a cancelled date later than the calendar shows, from a link to it", () => {
    const later = "2027-03-10T00:00:00.000Z";
    expect(eventDate(cancelled, [], later, ZONE, NOW)).toMatchObject({ start_time: later, event_cancelled_at: "2026-11-02T00:00:00Z" });
  });

  it("is a cancelled date on its own day after the event moved to others", () => {
    const wednesdays = { ...series, start_time: "2026-10-07T23:00:00.000Z" };
    expect(eventDate(wednesdays, [cancelledDate(NOV_10)], NOV_10, ZONE, NOW)?.start_time).toBe(NOV_10);
  });

  it("counts a date that stayed on its day when the event moved, and opens it from an older link", () => {
    const stayed = own("2054-11-04T00:00:00.000Z", { start_time: "2026-11-04T23:00:00.000Z", series_home_date: "2026-11-04" });
    const fridays = { ...series, start_time: "2026-10-09T23:00:00.000Z" };
    expect(eventDate(fridays, [stayed], null, ZONE, NOW)?.id).toBe(stayed.id);
    expect(eventDate(fridays, [stayed], "2026-11-04T23:00:00.000Z", ZONE, NOW)?.id).toBe(stayed.id);
    expect(eventDate(fridays, [{ ...stayed, is_cancelled: true }], "2026-11-04T23:00:00.000Z", ZONE, NOW)).toBeNull();
    // The event's own date on that day wins.
    const wednesdays = { ...series, start_time: "2026-10-08T00:00:00.000Z" };
    expect(eventDate(wednesdays, [stayed], "2026-11-05T01:00:00.000Z", ZONE, NOW)?.id).toBe("s1");
  });

  it("is nothing for a deleted date", () => {
    expect(eventDate(series, [own(NOV_10, { is_cancelled: true })], NOV_10, ZONE, NOW)).toBeNull();
    expect(eventDate(cancelled, [own(NOV_10, { is_cancelled: true })], NOV_10, ZONE, NOW)).toBeNull();
  });
});

describe("whether an event has a date to come", () => {
  const ending = { ...series, recurrence_end_mode: "until", recurrence_until: "2026-11-05T00:00:00Z" } as Event;

  it("counts a cancelled one and not a deleted one", () => {
    expect(hasDateToCome(ending, [cancelledDate(NOV_3)], ZONE, NOW)).toBe(true);
    expect(hasDateToCome(ending, [own(NOV_3, { is_cancelled: true })], ZONE, NOW)).toBe(false);
  });

  it("goes by a moved date's own start", () => {
    const moved = own(NOV_3, { start_time: "2026-11-03T13:00:00.000Z" });
    expect(hasDateToCome(ending, [moved], ZONE, NOW)).toBe(false);
  });

  it("finds the next date of an event that repeats every few years", () => {
    expect(hasDateToCome({ ...series, recurrence_frequency: "yearly", recurrence_interval: 3 }, [], ZONE, NOW)).toBe(true);
  });

  it("still finds one after the four weeks of a cancelled event", () => {
    expect(hasDateToCome(cancelled, [], ZONE, new Date("2027-01-10T00:00:00Z"))).toBe(true);
  });
});

it("an expansion that doesn't ask for cancelled dates, as an older app's doesn't, never gives one", () => {
  const starts = (events: Event[]) => expandUpcomingEvents(events, ZONE, NOW, new Date("2026-11-20T00:00:00Z")).map((e) => e.start_time);
  expect(starts([series, cancelledDate(NOV_10)])).toEqual([NOV_3, NOV_17]);
  expect(starts([cancelled])).toEqual([]);
});
