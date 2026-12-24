import { describe, expect, it } from "vitest";
import {
  cancelCopy,
  cancelledEventLine,
  cancelRefusal,
  dateState,
  isRemoved,
  isShown,
  removeCopy,
  restoreCopy,
  type CancelMarks,
} from "@/lib/events/cancelled";

const ON: CancelMarks = {
  is_cancelled: false,
  date_cancelled_at: null,
  cancel_hidden: false,
  event_cancelled_at: null,
  event_cancel_shown_until: null,
};
const START = "2026-11-08T14:00:00Z";
const DATE_CANCELLED = { ...ON, is_cancelled: true, date_cancelled_at: "2026-11-01T12:00:00Z" };
const EVENT_CANCELLED = { ...ON, event_cancelled_at: "2026-11-01T12:00:00+00:00", event_cancel_shown_until: "2026-11-29T12:00:00+00:00" };

describe("dateState", () => {
  it("reads the deleted mark alone as deleted, whatever else is cancelled", () => {
    expect(dateState({ ...ON, is_cancelled: true }, START)).toBe("deleted");
    expect(dateState({ ...EVENT_CANCELLED, is_cancelled: true }, START)).toBe("deleted");
  });

  it("tells a date cancelled on its own from one cancelled with its event", () => {
    expect(dateState(ON, START)).toBe("on");
    expect(dateState(DATE_CANCELLED, START)).toBe("date_cancelled");
    expect(dateState(EVENT_CANCELLED, START)).toBe("event_cancelled");
    expect(dateState({ ...DATE_CANCELLED, ...{ event_cancelled_at: "2026-11-02T12:00:00Z" } }, START)).toBe("event_cancelled");
  });

  it("leaves a date on when it started before or as its event was cancelled", () => {
    expect(dateState(EVENT_CANCELLED, "2026-10-25T14:00:00Z")).toBe("on");
    expect(dateState(EVENT_CANCELLED, "2026-11-01T12:00:00Z")).toBe("on");
  });
});

describe("isShown", () => {
  it("leaves every cancelled date out unless it is asked for", () => {
    expect(isShown(ON, START)).toBe(true);
    expect(isShown(DATE_CANCELLED, START)).toBe(false);
    expect(isShown(EVENT_CANCELLED, START)).toBe(false);
    expect(isShown(DATE_CANCELLED, START, { cancelled: true })).toBe(true);
    expect(isShown(EVENT_CANCELLED, START, { cancelled: true })).toBe(true);
  });

  it("never shows a deleted date", () => {
    expect(isShown({ ...ON, is_cancelled: true }, START, { cancelled: true })).toBe(false);
  });

  it("shows a cancelled event's dates up to and at the end of its four weeks", () => {
    expect(isShown(EVENT_CANCELLED, "2026-11-29T12:00:00Z", { cancelled: true })).toBe(true);
    expect(isShown(EVENT_CANCELLED, "2026-11-29T12:00:01Z", { cancelled: true })).toBe(false);
  });

  it("applies the four weeks to a date cancelled on its own only while its whole event is cancelled", () => {
    const late = "2027-03-07T14:00:00Z";
    expect(isShown(DATE_CANCELLED, late, { cancelled: true })).toBe(true);
    expect(isShown({ ...EVENT_CANCELLED, is_cancelled: true, date_cancelled_at: DATE_CANCELLED.date_cancelled_at }, late, { cancelled: true })).toBe(false);
  });

  it("shows a cancelled event with one date whatever its date, and never a date that passed out of sight", () => {
    expect(isShown({ ...EVENT_CANCELLED, event_cancel_shown_until: null }, "2027-06-01T14:00:00Z", { cancelled: true })).toBe(true);
    expect(isShown({ ...DATE_CANCELLED, cancel_hidden: true }, START, { cancelled: true })).toBe(false);
  });
});

describe("isRemoved", () => {
  const key = { eventId: "s1", date: "2026-11-08" };
  it("covers every cancelled date of an event removed whole, and one date removed alone", () => {
    expect(isRemoved([{ event_id: "s1", occurrence_date: null }], key, "event_cancelled")).toBe(true);
    expect(isRemoved([{ event_id: "s1", occurrence_date: null }], key, "date_cancelled")).toBe(true);
    expect(isRemoved([{ event_id: "s1", occurrence_date: "2026-11-08" }], key, "date_cancelled")).toBe(true);
    expect(isRemoved([{ event_id: "s1", occurrence_date: "2026-11-15" }], key, "date_cancelled")).toBe(false);
    expect(isRemoved([{ event_id: "s2", occurrence_date: null }], key, "date_cancelled")).toBe(false);
  });

  it("never hides a date that is on", () => {
    expect(isRemoved([{ event_id: "s1", occurrence_date: null }], key, "on")).toBe(false);
  });
});

describe("the words", () => {
  it("says for each refusal why, and nothing for any other failure", () => {
    expect(cancelRefusal("EC001")).toBe("This event is cancelled, so it takes no answers.");
    expect(cancelRefusal("EC002")).toBe("This event is cancelled. Restore it before you edit it.");
    expect(cancelRefusal("EC003")).toBe("This event has started, so it can't be changed.");
    expect(cancelRefusal("42501")).toBeNull();
    expect(cancelRefusal(undefined)).toBeNull();
  });

  it("asks about the event, one date or every date", () => {
    expect(cancelCopy("event", "")).toMatchObject({ title: "Cancel this event?", confirm: "Cancel event", keep: "Keep event" });
    expect(cancelCopy("date", "Sunday, November 8")).toMatchObject({ title: "Cancel this date?", confirm: "Cancel this date", keep: "Keep this date" });
    expect(cancelCopy("date", "Sunday, November 8").text).toContain("Only Sunday, November 8 is cancelled.");
    expect(cancelCopy("series", "")).toMatchObject({ title: "Cancel every date?", confirm: "Cancel all dates", done: "Event cancelled." });
    expect(restoreCopy("series")).toMatchObject({ title: "Restore every date?", confirm: "Restore event" });
    expect(restoreCopy("date")).toMatchObject({ title: "Restore this date?", done: "Date restored." });
    expect(removeCopy("date").text).toMatch(/^This date comes off/);
    expect(removeCopy("series").text).toMatch(/^This event comes off/);
  });

  it("says when a cancelled event was next", () => {
    const row = { starts_at: START, is_every_date: false };
    expect(cancelledEventLine(row, "America/New_York")).toBe("Sun, Nov 8 · 9:00 AM");
    expect(cancelledEventLine({ ...row, is_every_date: true }, "America/New_York")).toBe("Every date · next was Sun, Nov 8");
  });
});
