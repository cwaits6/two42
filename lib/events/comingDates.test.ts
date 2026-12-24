import { describe, expect, it } from "vitest";
import { nextComingDate } from "@/lib/events/comingDates";
import type { Event } from "@/lib/types";

const NOW = new Date("2026-11-04T17:00:00Z");
const row = (over: Partial<Event>): Event =>
  ({
    id: "s1",
    start_time: "2026-10-04T13:00:00Z",
    end_time: null,
    recurrence_frequency: "weekly",
    recurrence_interval: 1,
    recurrence_end_mode: "count",
    recurrence_count: 6,
    series_id: null,
    series_occurrence_date: null,
    is_cancelled: false,
    date_cancelled_at: null,
    ...over,
  }) as Event;
const last = (over: Partial<Event>) =>
  row({ id: "d", series_id: "s1", series_occurrence_date: "2026-11-08T14:00:00Z", start_time: "2026-11-08T14:00:00Z", recurrence_frequency: null, is_cancelled: true, ...over });
const next = (...rows: Event[]) => nextComingDate(rows, "America/New_York", NOW)?.start_time ?? null;

describe("nextComingDate", () => {
  it("counts the last date when it is cancelled on its own, and not when it is deleted", () => {
    expect(next(row({}), last({ date_cancelled_at: "2026-11-01T12:00:00Z" }))).toBe("2026-11-08T14:00:00Z");
    expect(next(row({}), last({}))).toBeNull();
  });

  it("finds a date beyond the four weeks of a cancelled event", () => {
    const yearly = row({
      recurrence_frequency: "yearly",
      recurrence_end_mode: "never",
      event_cancelled_at: "2026-11-01T12:00:00Z",
      event_cancel_shown_until: "2026-11-29T12:00:00Z",
    });
    expect(next(yearly)).toBe("2027-10-04T13:00:00.000Z");
  });

  it("is nothing once an event with one date has started", () => {
    expect(next(row({ recurrence_frequency: null }))).toBeNull();
    expect(next(row({ recurrence_frequency: null, start_time: "2026-11-05T13:00:00Z" }))).toBe("2026-11-05T13:00:00Z");
  });
});
