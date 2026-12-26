import { describe, expect, it, vi } from "vitest";
import { calendarEntries, eventToICSAttributes, generateCombinedICS, servingToICSAttributes } from "@/lib/calendar/ics";
import { loggedLines } from "@/lib/log/testing";
import type { Removal } from "@/lib/events/cancelled";
import type { Event } from "@/lib/types";

const event = {
  id: "e1",
  group_id: "g1",
  title: "Potluck",
  description: null,
  location: null,
  start_time: "2026-10-20T18:00:00Z",
  end_time: null,
} as Event;

describe("summary prefix", () => {
  it("prefixes an event title with the group name on the merged feed", () => {
    expect(eventToICSAttributes(event, { summaryPrefix: "Grace" }).title).toBe("Grace: Potluck");
  });

  it("leaves an event title alone without a prefix", () => {
    expect(eventToICSAttributes(event).title).toBe("Potluck");
  });

  it("prefixes a serving signup with the group name on the merged feed", () => {
    expect(
      servingToICSAttributes({
        signupId: "s1",
        serviceDate: "2026-10-25",
        teamName: "Greeters",
        summaryPrefix: "Grace",
      }).title
    ).toBe("Grace: Serving: Greeters");
  });

  it("leaves a serving signup alone without a prefix", () => {
    expect(
      servingToICSAttributes({ signupId: "s1", serviceDate: "2026-10-25", teamName: "Greeters" }).title
    ).toBe("Serving: Greeters");
  });
});

describe("online meeting", () => {
  const zoom = {
    meeting_url: "https://zoom.us/j/123?pwd=abc",
    meeting_id: "123 456 7890",
    meeting_passcode: "faith",
  };

  it("puts the link in the event URL and the details in the notes", () => {
    const attrs = eventToICSAttributes({ ...event, ...zoom, description: "Bring a dish" } as Event);
    expect(attrs.url).toBe(zoom.meeting_url);
    expect(attrs.description).toBe(
      "Bring a dish\n\nOnline meeting\nJoin: https://zoom.us/j/123?pwd=abc\nMeeting ID: 123 456 7890\nPasscode: faith"
    );
  });

  it("carries a meeting ID and passcode with no link", () => {
    const attrs = eventToICSAttributes({
      ...event,
      meeting_url: null,
      meeting_id: "123 456 7890",
      meeting_passcode: "faith",
    } as Event);
    expect(attrs.url).toBeUndefined();
    expect(attrs.description).toBe("Online meeting\nMeeting ID: 123 456 7890\nPasscode: faith");
  });

  it("uses the series meeting for an exception row", () => {
    const attrs = eventToICSAttributes({ ...event, series_id: "anchor" } as Event, { meeting: zoom });
    expect(attrs.url).toBe(zoom.meeting_url);
    expect(attrs.description).toContain("Meeting ID: 123 456 7890");
  });

  it("adds nothing for an event without a meeting", () => {
    const attrs = eventToICSAttributes(event);
    expect(attrs.url).toBeUndefined();
    expect(attrs.description).toBeUndefined();
  });
});

describe("calendarEntries", () => {
  const series = {
    ...event,
    id: "s1",
    title: "Study",
    // 7:00 PM in Chicago, during daylight time.
    start_time: "2026-10-23T00:00:00.000Z",
    end_time: "2026-10-23T01:30:00.000Z",
    is_cancelled: false,
    series_id: null,
    recurrence_frequency: "weekly",
    recurrence_interval: 1,
    recurrence_end_mode: "never",
  } as Event;
  const window = { start: new Date("2026-10-20T00:00:00Z"), end: new Date("2026-11-21T00:00:00Z") };
  const entries = (events: Event[], removals: Removal[] = []) =>
    calendarEntries(events, "America/Chicago", window.start, window.end, removals);

  it("gives every date in the window its own UID", () => {
    expect(entries([series]).map((e) => e.uid)).toEqual([
      "s1-2026-10-22",
      "s1-2026-10-29",
      "s1-2026-11-05",
      "s1-2026-11-12",
      "s1-2026-11-19",
    ]);
  });

  it("gives an event set to every 2 weeks an entry on each of its dates, none in a week it skips, and no repeat rule", () => {
    const fortnight = { ...series, recurrence_interval: 2 } as Event;
    const found = entries([fortnight]);
    expect(found.map((e) => e.uid)).toEqual(["s1-2026-10-22", "s1-2026-11-05", "s1-2026-11-19"]);
    expect(found.map((e) => e.event.start_time)).toEqual([
      "2026-10-23T00:00:00.000Z",
      "2026-11-06T01:00:00.000Z",
      "2026-11-20T01:00:00.000Z",
    ]);
    const file = generateCombinedICS(found, []);
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    expect(file).not.toContain("RRULE");
  });

  it("gives an event set to every 3 months one entry in every third month", () => {
    const quarterly = { ...series, recurrence_frequency: "monthly", recurrence_interval: 3 } as Event;
    const found = calendarEntries([quarterly], "America/Chicago", window.start, new Date("2027-08-01T00:00:00Z"), []);
    expect(found.map((e) => e.uid)).toEqual(["s1-2026-10-22", "s1-2027-01-22", "s1-2027-04-22", "s1-2027-07-22"]);
  });

  it("keeps the local time across a daylight-saving change", () => {
    const starts = entries([series]).map((e) => e.event.start_time);
    expect(starts[1]).toBe("2026-10-30T00:00:00.000Z");
    expect(starts[2]).toBe("2026-11-06T01:00:00.000Z");
  });

  it("drops a deleted date and lists a moved one once, at its new time", () => {
    const deleted = {
      ...series,
      id: "x1",
      series_id: "s1",
      series_occurrence_date: "2026-10-30T00:00:00.000Z",
      recurrence_frequency: null,
      is_cancelled: true,
    } as Event;
    const moved = {
      ...deleted,
      id: "x2",
      series_occurrence_date: "2026-11-06T01:00:00.000Z",
      start_time: "2026-11-07T15:00:00.000Z",
      is_cancelled: false,
    } as Event;

    expect(entries([series, deleted, moved]).map((e) => e.uid)).toEqual([
      "s1-2026-10-22",
      "x2",
      "s1-2026-11-12",
      "s1-2026-11-19",
    ]);
  });

  const cancelledDate = {
    ...series,
    id: "x1",
    series_id: "s1",
    series_occurrence_date: "2026-10-30T00:00:00.000Z",
    start_time: "2026-10-30T00:00:00.000Z",
    recurrence_frequency: null,
    is_cancelled: true,
    date_cancelled_at: "2026-10-20T00:00:00.000Z",
    cancel_placeholder: true,
  } as Event;
  const wholeCancelled = {
    ...series,
    event_cancelled_at: "2026-10-20T00:00:00.000Z",
    event_cancel_shown_until: "2026-11-10T00:00:00.000Z",
  } as Event;

  it("keeps a cancelled date's entry under the same UID, marked in its title", () => {
    const before = entries([series]);
    const during = entries([series, cancelledDate]);
    expect(during.map((e) => e.uid)).toEqual(before.map((e) => e.uid));
    expect(during.map((e) => eventToICSAttributes(e.event).title)).toEqual(["Study", "Cancelled: Study", "Study", "Study", "Study"]);
    expect(eventToICSAttributes(during[1].event, { summaryPrefix: "Grace" }).title).toBe("Grace: Cancelled: Study");
  });

  it("marks the dates of the next 4 weeks of a whole cancel and leaves out later ones", () => {
    const during = entries([wholeCancelled]);
    expect(during.map((e) => e.uid)).toEqual(["s1-2026-10-22", "s1-2026-10-29", "s1-2026-11-05"]);
    expect(during.every((e) => eventToICSAttributes(e.event).title === "Cancelled: Study")).toBe(true);
  });

  it("leaves out only the cancelled dates its owner removed", () => {
    expect(entries([series, cancelledDate], [{ event_id: "s1", occurrence_date: "2026-10-29" }]).map((e) => e.uid)).toEqual([
      "s1-2026-10-22",
      "s1-2026-11-05",
      "s1-2026-11-12",
      "s1-2026-11-19",
    ]);
    expect(entries([wholeCancelled], [{ event_id: "s1", occurrence_date: null }])).toEqual([]);
    expect(entries([series], [{ event_id: "s1", occurrence_date: null }])).toHaveLength(5);
  });

  it("leaves out a series that was deleted", () => {
    expect(entries([{ ...series, is_cancelled: true }])).toEqual([]);
  });

  it("keeps a one-off event under its own id", () => {
    const oneOff = { ...event, start_time: "2026-11-01T18:00:00Z", is_cancelled: false } as Event;
    expect(entries([oneOff]).map((e) => e.uid)).toEqual(["e1"]);
  });
});

describe("details kept out of calendars", () => {
  const page = "https://two42.io/g/g1/calendar/e1";
  const zoom = { meeting_url: "https://zoom.us/j/123?pwd=abc", meeting_id: "123", meeting_passcode: "faith" };
  const full = { ...event, ...zoom, description: "Bring a dish", location: "Smith home" } as Event;
  const keepOut = (joinDetails: boolean, notes: boolean, location: boolean) => ({
    keepOut: { joinDetails, notes, location, eventPageUrl: page },
  });

  it("links to the event page in place of the join details, keeping notes and location", () => {
    const attrs = eventToICSAttributes(full, keepOut(true, false, false));
    expect(attrs.url).toBe(page);
    expect(attrs.location).toBe("Smith home");
    expect(attrs.description).toBe(`Bring a dish\n\nSee the event page for the join details: ${page}`);
  });

  it("keeps out the notes alone", () => {
    const attrs = eventToICSAttributes(full, keepOut(false, true, false));
    expect(attrs.url).toBe(zoom.meeting_url);
    expect(attrs.location).toBe("Smith home");
    expect(attrs.description).toBe(
      `Online meeting\nJoin: ${zoom.meeting_url}\nMeeting ID: 123\nPasscode: faith\n\nSee the event page for the notes: ${page}`
    );
  });

  it("keeps out the location alone", () => {
    const attrs = eventToICSAttributes(full, keepOut(false, false, true));
    expect(attrs.location).toBeUndefined();
    expect(attrs.description).toContain("Bring a dish");
    expect(attrs.description).toContain(`See the event page for the location: ${page}`);
  });

  it("names everything kept out behind one link", () => {
    const attrs = eventToICSAttributes(full, keepOut(true, true, true));
    expect(attrs.url).toBe(page);
    expect(attrs.location).toBeUndefined();
    expect(attrs.description).toBe(
      `See the event page for the join details, notes and location: ${page}`
    );
  });

  it("points only to what the event has", () => {
    const attrs = eventToICSAttributes({ ...event, location: "Smith home" } as Event, keepOut(true, true, true));
    expect(attrs.description).toBe(`See the event page for the location: ${page}`);
  });

  it("adds nothing when there was nothing to keep out", () => {
    const attrs = eventToICSAttributes(event, keepOut(true, true, true));
    expect(attrs.url).toBeUndefined();
    expect(attrs.description).toBeUndefined();
    expect(attrs.location).toBeUndefined();
  });
});

describe("an event the calendar library refuses", () => {
  // The thrown Error is a new object, so the route's catch sees no cause; this line keeps it.
  it("logs the library's error class before the failure is rethrown as text", () => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {});
    const refused = { ...event, meeting_url: "https://zoom.us/j/1 2" } as Event;

    let thrown: unknown;
    try {
      generateCombinedICS([{ event: refused, meeting: refused }], []);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("Failed to generate ICS");
    expect((thrown as Error).message).not.toContain("zoom.us");

    expect(loggedLines(logged)).toEqual([
      { level: "error", what: "ICS generation failed", code: "ValidationError", ref: expect.any(String) },
    ]);
    logged.mockRestore();
  });
});
