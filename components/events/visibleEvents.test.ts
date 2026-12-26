import { describe, expect, it } from "vitest";
import { isCancelledOccurrence } from "@/lib/events/cancelledNotices";
import { expandVisibleEvents } from "./visibleEvents";
import type { Event } from "@/lib/types";

const NY = "America/New_York";

const event = (overrides: Partial<Event>): Event =>
  ({
    id: "e",
    group_id: "g1",
    title: "Event",
    start_time: "2026-09-29T18:00:00.000Z",
    end_time: null,
    series_id: null,
    recurrence_frequency: null,
    ...overrides,
  }) as Event;

describe("expandVisibleEvents", () => {
  it("includes a visible group's events and excludes a hidden group's", () => {
    const events = [
      event({ id: "a", group_id: "g1" }),
      event({ id: "b", group_id: "g2" }),
    ];
    expect(expandVisibleEvents(events, new Set(["g1"]), NY, []).map((e) => e.id)).toEqual(["a"]);
  });

  it("lets an exception row of a hidden group still suppress its series occurrence", () => {
    const series = event({
      id: "s",
      group_id: "g1",
      start_time: "2026-09-01T18:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_end_mode: "count",
      recurrence_count: 3,
    });
    const exception = event({
      id: "x",
      group_id: "g2",
      series_id: "s",
      series_occurrence_date: "2026-09-08T18:00:00.000Z",
      start_time: "2026-09-09T18:00:00.000Z",
    });
    const visibleOnly = new Set(["g1"]);
    const withException = expandVisibleEvents([series, exception], visibleOnly, NY, []);
    const without = expandVisibleEvents([series], visibleOnly, NY, []);
    expect(without.some((e) => e.start_time.startsWith("2026-09-08"))).toBe(true);
    expect(withException.some((e) => e.start_time.startsWith("2026-09-08"))).toBe(false);
  });

  it("draws an event set to every 2 weeks on every other week, and nothing in a week it skips", () => {
    const fortnight = event({
      id: "s",
      // 10:00 AM in New York, a week before the clocks go back.
      start_time: "2026-10-25T14:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_interval: 2,
      recurrence_end_mode: "count",
      recurrence_count: 4,
    });
    const drawn = expandVisibleEvents([fortnight], new Set(["g1"]), NY, []);
    expect(drawn.map((e) => e.start_time)).toEqual([
      "2026-10-25T14:00:00.000Z",
      "2026-11-08T15:00:00.000Z",
      "2026-11-22T15:00:00.000Z",
      "2026-12-06T15:00:00.000Z",
    ]);
  });

  it("draws an event set to every 3 months once in every third month", () => {
    const quarterly = event({
      id: "s",
      start_time: "2026-10-25T14:00:00.000Z",
      recurrence_frequency: "monthly",
      recurrence_interval: 3,
      recurrence_end_mode: "count",
      recurrence_count: 4,
    });
    const months = expandVisibleEvents([quarterly], new Set(["g1"]), NY, []).map((e) => e.start_time.slice(0, 7));
    expect(months).toEqual(["2026-10", "2027-01", "2027-04", "2027-07"]);
  });

  it("removes a cancelled date from the calendar and draws nothing in its place", () => {
    const series = event({
      id: "s",
      start_time: "2026-09-01T18:00:00.000Z",
      recurrence_frequency: "weekly",
      recurrence_end_mode: "count",
      recurrence_count: 3,
    });
    const cancelled = event({
      id: "x",
      series_id: "s",
      series_occurrence_date: "2026-09-08T18:00:00.000Z",
      start_time: "2026-09-08T18:00:00.000Z",
      is_cancelled: true,
    });
    const drawn = expandVisibleEvents([series, cancelled], new Set(["g1"]), NY, []);
    expect(drawn.map((e) => e.start_time)).toEqual([
      "2026-09-01T18:00:00.000Z",
      "2026-09-15T18:00:00.000Z",
    ]);
    expect(drawn.some((e) => e.id === "x")).toBe(false);
  });

  describe("with cancelled dates", () => {
    const series = event({ id: "s", start_time: "2026-09-01T18:00:00.000Z", recurrence_frequency: "weekly", recurrence_end_mode: "count", recurrence_count: 8 });
    const cancelled = event({
      id: "x",
      series_id: "s",
      series_occurrence_date: "2026-09-08T18:00:00.000Z",
      start_time: "2026-09-08T18:00:00.000Z",
      is_cancelled: true,
      date_cancelled_at: "2026-09-02T12:00:00Z",
      cancel_placeholder: true,
    });
    const drawn = (events: Event[], removals: { event_id: string; occurrence_date: string | null }[] = []) =>
      expandVisibleEvents(events, new Set(["g1"]), NY, removals)
        .map((e) => [e.id, e.start_time.slice(0, 10), isCancelledOccurrence(e)])
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));

    it("keeps one cancelled date, as a date of its series", () => {
      expect(drawn([series, cancelled]).slice(0, 3)).toEqual([["s", "2026-09-01", false], ["s", "2026-09-08", true], ["s", "2026-09-15", false]]);
    });

    it("keeps four weeks of an event cancelled whole, and what had started before", () => {
      const marks = { event_cancelled_at: "2026-09-02T12:00:00Z", event_cancel_shown_until: "2026-09-30T12:00:00Z" };
      expect(drawn([{ ...series, ...marks }])).toEqual([
        ["s", "2026-09-01", false], ["s", "2026-09-08", true], ["s", "2026-09-15", true], ["s", "2026-09-22", true], ["s", "2026-09-29", true],
      ]);
      expect(drawn([{ ...series, ...marks }], [{ event_id: "s", occurrence_date: null }])).toEqual([["s", "2026-09-01", false]]);
    });

    it("leaves out only the date the reader removed", () => {
      expect(drawn([series, cancelled], [{ event_id: "s", occurrence_date: "2026-09-08" }]).map(([, day]) => day)).not.toContain("2026-09-08");
      expect(drawn([series, cancelled], [{ event_id: "s", occurrence_date: "2026-09-08" }])).toHaveLength(7);
    });
  });
});
