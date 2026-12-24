import { describe, expect, it } from "vitest";
import { cancelledNotices, markedTitle, withoutRemoved } from "@/lib/events/cancelledNotices";
import { expandUpcomingEvents } from "@/lib/recurrence";
import type { Event } from "@/lib/types";

const ZONE = "America/New_York";
const NOW = new Date("2026-11-04T17:00:00Z");
const CTX = { now: NOW, timeZone: ZONE };

const event = (over: Partial<Event>): Event =>
  ({
    id: "s1",
    group_id: "g1",
    title: "Sunday class",
    start_time: "2026-10-04T13:00:00Z",
    end_time: "2026-10-04T14:00:00Z",
    recurrence_frequency: "weekly",
    recurrence_interval: 1,
    recurrence_end_mode: "never",
    series_id: null,
    series_occurrence_date: null,
    is_cancelled: false,
    date_cancelled_at: null,
    cancel_placeholder: false,
    cancel_hidden: false,
    event_cancelled_at: null,
    event_cancel_shown_until: null,
    ...over,
  }) as Event;

const WHOLE = { event_cancelled_at: "2026-11-02T17:00:00Z", event_cancel_shown_until: "2026-11-30T17:00:00Z" };
const date = (day: string, over: Partial<Event> = {}) =>
  event({
    id: `d-${day}`,
    series_id: "s1",
    series_occurrence_date: `${day}T14:00:00Z`,
    start_time: `${day}T14:00:00Z`,
    end_time: `${day}T15:00:00Z`,
    recurrence_frequency: null,
    is_cancelled: true,
    date_cancelled_at: "2026-11-01T12:00:00Z",
    ...over,
  });

describe("cancelledNotices", () => {
  it("names one cancelled date and the next one that is on", () => {
    expect(cancelledNotices([event({}), date("2026-11-08", { cancel_placeholder: true })], [], CTX)).toMatchObject([
      { title: "Sunday class on Nov 8 is cancelled", detail: "The next one is Sun, Nov 15 at 9:00 AM.", occurrence: { id: "s1" } },
    ]);
  });

  it("gives an event cancelled whole one notice, however many of its dates are this week", () => {
    const daily = event({ ...WHOLE, recurrence_frequency: "daily" });
    expect(cancelledNotices([daily], [], CTX)).toMatchObject([
      { title: "Sunday class is cancelled", detail: "Every date still to come is cancelled." },
    ]);
  });

  it("names the date of an event with one date", () => {
    const once = event({ recurrence_frequency: null, start_time: "2026-11-07T15:00:00Z", event_cancelled_at: WHOLE.event_cancelled_at });
    expect(cancelledNotices([once], [], CTX)).toMatchObject([{ title: "Sunday class on Nov 7 is cancelled", detail: null }]);
  });

  it("counts the 7 days to a moved date's own start", () => {
    const moved = (start: string) => date("2026-11-08", { start_time: start });
    expect(cancelledNotices([event({}), moved("2026-11-20T14:00:00Z")], [], CTX)).toEqual([]);
    expect(cancelledNotices([event({}), date("2026-11-22", { start_time: "2026-11-06T14:00:00Z" })], [], CTX)).toHaveLength(1);
  });

  it("says nothing to someone who removed it, or of a deleted date", () => {
    const events = [event({}), date("2026-11-08")];
    expect(cancelledNotices(events, [{ event_id: "s1", occurrence_date: "2026-11-08" }], CTX)).toEqual([]);
    expect(cancelledNotices(events, [{ event_id: "s1", occurrence_date: "2026-11-15" }], CTX)).toHaveLength(1);
    expect(cancelledNotices([event({}), date("2026-11-08", { date_cancelled_at: null })], [], CTX)).toEqual([]);
  });
});

describe("withoutRemoved", () => {
  it("takes out only the reader's cancelled dates, and leaves the ones that are on", () => {
    const events = [event({}), date("2026-11-08", { cancel_placeholder: true })];
    const dates = expandUpcomingEvents(events, ZONE, NOW, new Date("2026-11-20T00:00:00Z"), { cancelled: true });
    expect(dates.map(markedTitle)).toEqual(["Cancelled Sunday class", "Sunday class"]);
    expect(withoutRemoved(dates, [{ event_id: "s1", occurrence_date: null }], ZONE).map((e) => e.start_time)).toEqual(["2026-11-15T14:00:00.000Z"]);
  });
});
