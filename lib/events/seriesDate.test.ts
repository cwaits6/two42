import { describe, expect, it } from "vitest";
import { seriesHeldOn } from "@/lib/events/seriesDate";
import type { Event } from "@/lib/types";

const ZONE = "America/New_York";
// 8:30 PM on the 5th of each month in New York, the 6th in UTC.
const monthly = {
  id: "s1",
  start_time: "2030-01-06T01:30:00.000Z",
  end_time: null,
  series_id: null,
  recurrence_frequency: "monthly",
  recurrence_interval: 1,
  recurrence_end_mode: "count",
  recurrence_count: 6,
} as Event;

describe("seriesHeldOn", () => {
  it("finds a date by its day in the church's zone, whatever time the link holds", () => {
    // Daylight saving has started, so 8:30 PM is an hour earlier in UTC.
    for (const instant of ["2030-04-06T00:30:00.000Z", "2030-04-05T13:00:00.000Z", "2030-04-06T03:30:00.000Z"]) {
      expect(seriesHeldOn(monthly, instant, ZONE), instant).toBe(true);
    }
    expect(seriesHeldOn(monthly, "2030-01-06T01:30:00.000Z", ZONE)).toBe(true);
  });

  it("is not held on a day off its schedule, before it starts or after it ends", () => {
    for (const instant of ["2030-04-07T00:30:00.000Z", "2029-12-06T01:30:00.000Z", "2030-07-06T00:30:00.000Z"]) {
      expect(seriesHeldOn(monthly, instant, ZONE), instant).toBe(false);
    }
  });

  it("reaches the end of a day the clocks go back on", () => {
    // 11:30 PM on 2 November 2031 in New York, a 25-hour day, asked for by its first minute.
    const late = { ...monthly, start_time: "2031-11-03T04:30:00.000Z" } as Event;
    expect(seriesHeldOn(late, "2031-11-02T04:00:00.000Z", ZONE)).toBe(true);
  });

  it("still falls on its days while the whole event is cancelled, past the four weeks calendars show too", () => {
    const cancelled = {
      ...monthly,
      event_cancelled_at: "2030-01-10T12:00:00.000Z",
      event_cancel_shown_until: "2030-02-07T12:00:00.000Z",
    };
    expect(seriesHeldOn(cancelled, "2030-04-06T00:30:00.000Z", ZONE)).toBe(true);
    expect(seriesHeldOn(cancelled, "2030-04-07T00:30:00.000Z", ZONE)).toBe(false);
  });
});
