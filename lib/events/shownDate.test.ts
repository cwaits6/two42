import { describe, expect, it } from "vitest";
import type { Event } from "@/lib/types";
import { shownDate } from "./shownDate";

const ZONE = "America/New_York";
const MARKS = { is_cancelled: false, date_cancelled_at: null, cancel_hidden: false, event_cancelled_at: null, event_cancel_shown_until: null };
const event = (of: Partial<Event>) =>
  ({ id: "s1", title: "Class", start_time: "2026-10-04T13:00:00Z", end_time: "2026-10-04T14:00:00Z", series_id: null, series_occurrence_date: null,
    recurrence_frequency: null, recurrence_interval: 1, recurrence_end_mode: "never", cancel_placeholder: false, ...MARKS, ...of }) as Event;
const series = event({ recurrence_frequency: "weekly" });
const dated = (of: Partial<Event>) => event({ id: "x1", title: "Moved", series_id: "s1", series_occurrence_date: "2026-10-11T13:00:00Z", start_time: "2026-10-12T22:00:00Z", end_time: null, ...of });

describe("shownDate", () => {
  it("is the row itself for one date and for a date saved on its own, whatever day was asked", () => {
    expect(shownDate(event({}), [], "2026-01-01", ZONE)).toMatchObject({ row: { id: "s1" }, start: "2026-10-04T13:00:00Z", state: "on" });
    expect(shownDate(dated({}), [], "2026-10-11", ZONE)).toMatchObject({ row: { id: "x1" }, start: "2026-10-12T22:00:00Z", end: null });
  });

  it.each(["2026-10-04T04:30:00Z", "2026-10-04T13:00:00Z", "2026-10-05T03:30:00Z"])("finds a series date by its day in the church's zone, starting %s", (start) => {
    const early = event({ recurrence_frequency: "weekly", start_time: start, end_time: null });
    const shown = shownDate(early, [], "2026-11-08", ZONE);
    // The clocks change on November 1, so the instant moves an hour and the time of day doesn't.
    expect(shown?.start).toBe(new Date(Date.parse(start) + 35 * 86400000 + 3600000).toISOString());
    expect(shown?.row.id).toBe("s1");
  });

  it("is null on a day the series doesn't have, and on a deleted date or event", () => {
    expect(shownDate(series, [], "2026-10-12", ZONE)).toBeNull();
    expect(shownDate(series, [dated({ is_cancelled: true })], "2026-10-11", ZONE)).toBeNull();
    expect(shownDate(event({ is_cancelled: true }), [], "2026-10-04", ZONE)).toBeNull();
  });

  it("gives a date edited on its own its own title and times", () => {
    expect(shownDate(series, [dated({})], "2026-10-11", ZONE)).toMatchObject({ row: { id: "x1", title: "Moved" }, start: "2026-10-12T22:00:00Z" });
  });

  it("gives a date cancelled in place the series' title and the row's times, cancelled", () => {
    const row = dated({ title: "Old title", cancel_placeholder: true, is_cancelled: true, date_cancelled_at: "2026-10-01T00:00:00Z", start_time: "2026-10-11T13:00:00Z" });
    expect(shownDate(series, [row], "2026-10-11", ZONE)).toMatchObject({ row: { id: "s1", title: "Class" }, start: "2026-10-11T13:00:00Z", state: "date_cancelled" });
  });

  it("is cancelled with its whole event, unless it started before that", () => {
    const cancelled = { ...series, event_cancelled_at: "2026-10-08T00:00:00Z" };
    expect(shownDate(cancelled, [], "2026-10-11", ZONE)?.state).toBe("event_cancelled");
    expect(shownDate(cancelled, [], "2026-10-04", ZONE)?.state).toBe("on");
  });
});
