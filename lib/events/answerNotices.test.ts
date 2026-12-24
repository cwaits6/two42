import { describe, expect, it } from "vitest";
import { ANSWER_CHOICES, DEFAULT_ANSWER_CHOICE, reachLine, SETTINGS_LINK, takesAnswers } from "./answerNotices";
import type { Event } from "@/lib/types";

const ZONE = "America/New_York";
const NOW = new Date("2026-11-10T17:00:00Z");
const event = (over: Partial<Event>) =>
  ({
    id: "e1",
    start_time: "2026-11-01T15:00:00Z",
    end_time: "2026-11-01T16:00:00Z",
    is_rsvp_enabled: true,
    is_cancelled: false,
    recurrence_frequency: null,
    series_id: null,
    series_occurrence_date: null,
    ...over,
  }) as Event;
const weekly = (over: Partial<Event> = {}) =>
  event({ recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "count", recurrence_count: 2, ...over });

it("offers three choices, and Once a day to a host who never chose", () => {
  expect(ANSWER_CHOICES.map((c) => c.label)).toEqual(["Each answer", "Once a day", "Off"]);
  expect(ANSWER_CHOICES.find((c) => c.value === DEFAULT_ANSWER_CHOICE)?.label).toBe("Once a day");
});

it.each([
  [true, true, "You get a notification, or an email if we can't reach your phone."],
  [
    true,
    false,
    "You get a notification in the two42 iPhone app. To get an email when we can't reach your phone, turn on Email in Settings.",
  ],
  [false, true, "You get an email. Push is off in your Settings."],
  [false, false, "You get nothing, because Push and Email are off in your Settings."],
])("with Push %s and Email %s, says how a notice reaches the host", (push, email, line) => {
  const [before, after] = reachLine({ push, email });
  expect(after === undefined ? before : `${before}${SETTINGS_LINK}${after}`).toBe(line);
});

describe("an event has answers to come", () => {
  const takes = (row: Event, edited: Event[] = []) => takesAnswers(row, edited, ZONE, NOW);

  it("until its one date has ended, and only while it asks for RSVPs", () => {
    expect(takes(event({}))).toBe(false);
    expect(takes(event({ start_time: "2026-11-10T16:30:00Z", end_time: "2026-11-10T18:00:00Z" }))).toBe(true);
    const later = { start_time: "2026-12-01T15:00:00Z", end_time: null };
    expect(takes(event(later))).toBe(true);
    expect(takes(event({ ...later, is_rsvp_enabled: false }))).toBe(false);
    expect(takes(event({ ...later, is_cancelled: true }))).toBe(false);
  });

  it("until the last date of a repeating one, far off or not", () => {
    expect(takes(weekly())).toBe(false);
    expect(takes(weekly({ recurrence_count: 3 }))).toBe(true);
    expect(takes(weekly({ recurrence_end_mode: "until", recurrence_until: "2026-11-09T00:00:00Z" }))).toBe(false);
    expect(takes(weekly({ recurrence_end_mode: "never" }))).toBe(true);
    expect(takes(weekly({ recurrence_frequency: "yearly", recurrence_interval: 5 }))).toBe(true);
    expect(takes(weekly({ start_time: "2030-11-01T15:00:00Z", end_time: null }))).toBe(true);
  });

  it("when one date edited on its own asks and the rest do not, and not when only that one does not", () => {
    const moved = { series_id: "e1", series_occurrence_date: "2026-11-15T15:00:00Z", start_time: "2026-11-15T15:00:00Z", end_time: null };
    const quiet = weekly({ recurrence_end_mode: "never", is_rsvp_enabled: false });
    expect(takes(quiet)).toBe(false);
    expect(takes(quiet, [event({ ...moved, is_rsvp_enabled: false })])).toBe(false);
    expect(takes(quiet, [event(moved)])).toBe(true);
    expect(takes(quiet, [event({ ...moved, is_cancelled: true })])).toBe(false);
    expect(takes(quiet, [event({ ...moved, start_time: "2026-11-05T15:00:00Z" })])).toBe(false);
    expect(takes(weekly({ recurrence_count: 3 }), [event({ ...moved, is_rsvp_enabled: false })])).toBe(false);
  });

  it("by the dates edited on their own, not the ones they replace", () => {
    const last = { series_id: "e1", series_occurrence_date: "2026-11-15T15:00:00Z" };
    const series = weekly({ recurrence_count: 3 });
    expect(takes(series, [event({ ...last, is_cancelled: true })])).toBe(false);
    expect(takes(series, [event(last)])).toBe(false);
    expect(takes(weekly(), [event({ ...last, series_occurrence_date: "2026-11-08T15:00:00Z", start_time: "2026-11-20T15:00:00Z", end_time: null })])).toBe(true);
  });

  it("counts a date still running though a later one should have followed it", () => {
    const long = weekly({ recurrence_frequency: "daily", start_time: "2026-11-05T18:00:00Z", end_time: "2026-11-09T18:00:00Z" });
    expect(takes(long)).toBe(true);
  });
});
