import { NOT_CANCELLED } from "@/data/cancelledEvents";
import type { Event } from "@/data/types";

import { cancelOptions, cancelSubject } from "./cancelOptions";

const NOW = new Date("2026-11-03T14:00:00Z");
const AT = "2026-11-02T00:00:00Z";
const LATER = "2026-11-10T00:00:00Z";
const EARLIER = "2026-11-03T13:00:00Z";
const one = { ...NOT_CANCELLED, id: "e1", start_time: LATER, series_id: null, series_occurrence_date: null, recurrence_frequency: null } as Event;
const weekly = { ...one, id: "s1", recurrence_frequency: "weekly" } as Event;
const edited = { ...one, id: "x1", series_id: "s1", series_occurrence_date: LATER } as Event;

describe("what a host may cancel", () => {
  it("is the event when it has one date, until it starts", () => {
    expect(cancelOptions(one, true, null, NOW)).toMatchObject({ cancels: ["event"], editable: true, cancelled: false });
    expect(cancelOptions({ ...one, start_time: EARLIER }, false, null, NOW).cancels).toEqual([]);
  });

  it("is the date or all of a repeating event opened on a date, and only all of it opened as a whole", () => {
    expect(cancelOptions(weekly, true, LATER, NOW).cancels).toEqual(["date", "series"]);
    expect(cancelOptions(edited, true, null, NOW).cancels).toEqual(["date", "series"]);
    expect(cancelOptions(weekly, true, null, NOW).cancels).toEqual(["series"]);
  });

  it("is only the dates to come once the one shown has started", () => {
    expect(cancelOptions({ ...weekly, start_time: EARLIER }, true, EARLIER, NOW).cancels).toEqual(["series"]);
  });
});

describe("what a host may restore", () => {
  it("is one date cancelled on its own, until it starts", () => {
    const date = { ...weekly, is_cancelled: true, date_cancelled_at: AT };
    expect(cancelOptions(date, true, LATER, NOW)).toEqual({ cancelled: true, target: "date", restorable: true, cancels: [], editable: false });
    expect(cancelOptions({ ...date, start_time: EARLIER }, true, EARLIER, NOW).restorable).toBe(false);
  });

  it("is every date while the whole event is cancelled, as long as one is to come", () => {
    const date = { ...weekly, event_cancelled_at: AT, is_cancelled: true, date_cancelled_at: AT };
    expect(cancelOptions(date, true, LATER, NOW)).toMatchObject({ target: "series", restorable: true, cancels: [] });
    expect(cancelOptions({ ...date, start_time: EARLIER }, false, EARLIER, NOW).restorable).toBe(false);
    expect(cancelOptions({ ...one, event_cancelled_at: AT }, true, null, NOW)).toMatchObject({ target: "event", restorable: true });
  });

  it("is nothing on a date that started before the cancel, which can't be edited either", () => {
    const before = { ...weekly, start_time: "2026-11-01T00:00:00Z", event_cancelled_at: AT };
    expect(cancelOptions(before, true, before.start_time, NOW)).toMatchObject({ cancelled: false, restorable: false, cancels: [], editable: false });
  });
});

it("a cancel names the event's own row and the day the date had in it", () => {
  const moved = { ...edited, start_time: "2026-11-13T00:00:00Z", series_occurrence_date: "2026-11-10T00:00:00Z" };
  expect(cancelSubject(moved, "date", "America/New_York")).toEqual({ eventId: "s1", date: "2026-11-09", target: "date" });
});
