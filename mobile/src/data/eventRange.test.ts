import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { NOT_CANCELLED } from "./cancelledEvents";
import { currentAndUpcomingEvents } from "./currentEvents";
import { occurrenceWindow, occurrencesBetween, readEventsBetween } from "./eventRange";
import type { Event, Viewer } from "./types";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";

const ZONE = "America/New_York";

function row(fields: Partial<Event> & Pick<Event, "id" | "start_time">): Event {
  return {
    group_id: "g1",
    title: fields.id,
    description: null,
    location: null,
    end_time: null,
    calendar_id: null,
    is_rsvp_enabled: true,
    show_attendee_list: true,
    recurrence_frequency: null,
    recurrence_interval: 1,
    recurrence_end_mode: null,
    recurrence_count: null,
    recurrence_until: null,
    series_id: null,
    series_occurrence_date: null,
    series_home_date: null,
    ...NOT_CANCELLED,
    meeting_url: null,
    meeting_id: null,
    meeting_passcode: null,
    meeting_show_on_dashboard: false,
    meeting_lead_minutes: 15,
    reminder_days_before: 1,
    ask_food_needs: false,
    chat_enabled: false,
    spot_limit: null,
    reply_by: null,
    cover_photo_url: null,
    cover_photo_shape: null,
    cover_photo_description: null,
    ...NO_HEAD_COUNT_SETTINGS,
    ...fields,
  };
}

// Tuesdays at 7:00 PM in New York, begun long before the month shown.
const series = row({
  id: "s1",
  start_time: "2025-01-08T00:00:00Z",
  recurrence_frequency: "weekly",
  recurrence_end_mode: "never",
});
const cancelled = row({
  id: "x1",
  series_id: "s1",
  series_occurrence_date: "2026-11-11T00:00:00Z",
  start_time: "2026-11-11T00:00:00Z",
  is_cancelled: true,
});
// Moved from Tuesday the 17th to Thursday the 19th.
const moved = row({
  id: "x2",
  title: "Moved study",
  series_id: "s1",
  series_occurrence_date: "2026-11-18T00:00:00Z",
  start_time: "2026-11-20T00:00:00Z",
});
const oneOff = row({ id: "o1", start_time: "2026-11-21T15:00:00Z" });

const from = new Date("2026-11-01T04:00:00Z");
const to = new Date("2026-12-06T05:00:00Z");
const starts = (events: Event[]) => events.map((e) => `${e.id} ${e.start_time}`);

describe("occurrencesBetween", () => {
  it("lists an event set to every 2 weeks on every other week, at the same hour across the clock change", () => {
    // Sundays at 10:00 AM in New York from Oct 25; the clocks go back on Nov 1.
    const fortnight = row({ id: "f1", start_time: "2026-10-25T14:00:00Z", recurrence_frequency: "weekly", recurrence_interval: 2, recurrence_end_mode: "never" });
    expect(starts(occurrencesBetween([fortnight], ZONE, from, to))).toEqual([
      "f1 2026-11-08T15:00:00.000Z",
      "f1 2026-11-22T15:00:00.000Z",
    ]);
  });

  it("lists an event set to every 3 months once in every third month", () => {
    const quarterly = row({ id: "q1", start_time: "2026-10-25T14:00:00Z", recurrence_frequency: "monthly", recurrence_interval: 3, recurrence_end_mode: "never" });
    const found = occurrencesBetween([quarterly], ZONE, new Date("2026-10-01T04:00:00Z"), new Date("2027-08-01T04:00:00Z"));
    expect(found.map((e) => e.start_time.slice(0, 10))).toEqual(["2026-10-25", "2027-01-25", "2027-04-25", "2027-07-25"]);
  });

  it("lists a long-running series' dates in the range, with cancelled and edited dates applied", () => {
    expect(starts(occurrencesBetween([series, cancelled, moved, oneOff], ZONE, from, to))).toEqual([
      "s1 2026-11-04T00:00:00.000Z",
      "x2 2026-11-20T00:00:00Z",
      "o1 2026-11-21T15:00:00Z",
      "s1 2026-11-25T00:00:00.000Z",
      "s1 2026-12-02T00:00:00.000Z",
    ]);
  });

  it("keeps the wall-clock time across the end of daylight saving", () => {
    const dates = occurrencesBetween([series], ZONE, new Date("2026-10-20T04:00:00Z"), to);
    expect(dates[0].start_time).toBe("2026-10-20T23:00:00.000Z");
    expect(dates.map((d) => new Date(d.start_time).toLocaleTimeString("en-US", { timeZone: ZONE }))).toEqual(
      Array(dates.length).fill("7:00:00 PM"),
    );
  });

  it("drops a date moved out of the range and its series date", () => {
    const movedOut = { ...moved, start_time: "2026-12-10T00:00:00Z" };
    const ids = starts(occurrencesBetween([series, movedOut], ZONE, from, to));
    expect(ids).not.toContain("s1 2026-11-18T00:00:00.000Z");
    expect(ids.some((id) => id.startsWith("x2"))).toBe(false);
  });

  it("stops a series that ends by count", () => {
    const four = { ...series, start_time: "2026-11-04T00:00:00Z", recurrence_end_mode: "count" as const, recurrence_count: 2 };
    expect(occurrencesBetween([four], ZONE, from, to)).toHaveLength(2);
  });

  it("counts a row read by both reads once", () => {
    expect(occurrencesBetween([oneOff, oneOff], ZONE, from, to)).toHaveLength(1);
  });

  it("returns a one-off begun before the range that is still running at its start", () => {
    const retreat = row({ id: "r1", start_time: "2026-10-30T23:00:00Z", end_time: "2026-11-02T16:00:00Z" });
    const ended = row({ id: "r0", start_time: "2026-10-30T23:00:00Z", end_time: "2026-11-01T04:00:00Z" });
    const open = row({ id: "r2", start_time: "2026-10-31T23:00:00Z" });
    expect(starts(occurrencesBetween([retreat, ended, open, oneOff], ZONE, from, to))).toEqual([
      "r1 2026-10-30T23:00:00Z",
      "o1 2026-11-21T15:00:00Z",
    ]);
  });

  it("returns a one-off still running that began longer ago than any repeating date runs", () => {
    const sabbatical = row({ id: "long", start_time: "2026-06-01T12:00:00Z", end_time: "2026-11-03T12:00:00Z" });
    const nightly = row({
      id: "n1",
      start_time: "2026-01-01T23:00:00Z",
      end_time: "2026-01-02T01:00:00Z",
      recurrence_frequency: "weekly",
      recurrence_end_mode: "never",
    });
    const ids = starts(occurrencesBetween([nightly, sabbatical], ZONE, from, to));
    expect(ids[0]).toBe("long 2026-06-01T12:00:00Z");
    expect(ids.filter((id) => id.startsWith("long"))).toHaveLength(1);
    expect(ids.filter((id) => id.startsWith("n1"))).toHaveLength(5);
  });

  // Fridays 7:00 PM to Sunday noon in New York; the date of Friday, October 30 runs into November 1, the day clocks go back.
  const weekend = row({
    id: "w1",
    start_time: "2026-10-02T23:00:00Z",
    end_time: "2026-10-04T16:00:00Z",
    recurrence_frequency: "weekly",
    recurrence_end_mode: "never",
  });

  it("returns a repeating event's date begun before the range that is still running at its start", () => {
    const dates = occurrencesBetween([weekend], ZONE, from, to);
    expect(dates[0]).toMatchObject({ start_time: "2026-10-30T23:00:00.000Z", end_time: "2026-11-01T17:00:00.000Z" });
    expect(dates).toHaveLength(6);
    expect(dates.every((date) => Date.parse(date.end_time!) > from.getTime())).toBe(true);
  });

  it("returns such a date in the hour the clocks going back add to it", () => {
    const dates = occurrencesBetween([weekend], ZONE, new Date("2026-11-01T16:30:00Z"), to);
    expect(dates[0]).toMatchObject({ start_time: "2026-10-30T23:00:00.000Z", end_time: "2026-11-01T17:00:00.000Z" });
    expect(occurrencesBetween([weekend], ZONE, new Date("2026-11-01T17:00:00Z"), to)[0].start_time).toBe("2026-11-07T00:00:00.000Z");
  });

  it("leaves out such a date when it was deleted, and shows it as edited when it was moved", () => {
    const deleted = row({
      id: "wx",
      series_id: "w1",
      series_occurrence_date: "2026-10-30T23:00:00Z",
      start_time: "2026-10-30T23:00:00Z",
      end_time: "2026-11-01T17:00:00Z",
      is_cancelled: true,
    });
    expect(starts(occurrencesBetween([weekend, deleted], ZONE, from, to))[0]).toBe("w1 2026-11-07T00:00:00.000Z");
    const shortened = { ...deleted, is_cancelled: false, end_time: "2026-11-01T14:00:00Z" };
    expect(occurrencesBetween([weekend, shortened], ZONE, from, to)[0]).toMatchObject({ id: "wx", end_time: "2026-11-01T14:00:00Z" });
    const endsBefore = { ...deleted, is_cancelled: false, end_time: "2026-10-31T16:00:00Z" };
    expect(starts(occurrencesBetween([weekend, endsBefore], ZONE, from, to))[0]).toBe("w1 2026-11-07T00:00:00.000Z");
  });

  it("does not return a date that ends exactly as the range starts", () => {
    const untilMidnight = row({ id: "m1", start_time: "2026-10-31T23:00:00Z", end_time: from.toISOString() });
    expect(occurrencesBetween([untilMidnight], ZONE, from, to)).toEqual([]);
  });

  it("agrees with the upcoming list on dates still to come", () => {
    const now = new Date("2026-11-15T12:00:00Z");
    const rows = [series, cancelled, moved, oneOff];
    const upcoming = currentAndUpcomingEvents(rows, ZONE, now, to).filter((e) => Date.parse(e.start_time) < to.getTime());
    expect(starts(occurrencesBetween(rows, ZONE, now, to))).toEqual(starts(upcoming));
  });
});

describe("an event the member took off their calendar", () => {
  const off = { ...oneOff, id: "off", event_cancelled_at: "2026-11-02T00:00:00Z", event_cancel_shown_until: "2026-11-30T00:00:00Z" };
  const shown = (removals: { event_id: string; occurrence_date: string | null }[]) =>
    occurrencesBetween([oneOff, off], ZONE, from, to, removals).map((e) => e.id).sort();

  it("is left out once it is cancelled, and only it", () => {
    expect(shown([])).toEqual(["o1", "off"]);
    expect(shown([{ event_id: "off", occurrence_date: null }])).toEqual(["o1"]);
    expect(shown([{ event_id: "another", occurrence_date: null }])).toEqual(["o1", "off"]);
    expect(shown([{ event_id: "o1", occurrence_date: null }])).toEqual(["o1", "off"]);
  });

  it("is left out of a month read from the database, by the removals read with it", async () => {
    const read = async (removals: unknown[]) => {
      const query = (data: unknown[]): unknown =>
        new Proxy({}, { get: (_, key) => (key === "then" ? (resolve: (r: Result) => void) => resolve({ data, error: null }) : () => query(data)) });
      const client = { from: (table: string) => query(table === "events" ? [off] : removals) } as unknown as SupabaseClient;
      return (await readEventsBetween(client, "id", viewer, "g1", from, to)).map((e) => e.id);
    };
    expect(await read([{ event_id: "off", occurrence_date: null }])).toEqual([]);
    expect(await read([{ event_id: "another", occurrence_date: null }])).toEqual(["off"]);
  });
});

describe("occurrenceWindow", () => {
  const now = new Date("2026-11-15T12:00:00Z");

  it("spans the day from the date asked for, past or ahead", () => {
    expect(occurrenceWindow("2026-11-04T00:00:00.000Z", now)).toEqual({
      from: new Date("2026-11-04T00:00:00.000Z"),
      to: new Date("2026-11-05T00:00:00.000Z"),
    });
    expect(occurrenceWindow("2030-02-03T00:00:00.000Z", now)).toEqual({
      from: new Date("2030-02-03T00:00:00.000Z"),
      to: new Date("2030-02-04T00:00:00.000Z"),
    });
  });

  it("starts from now when no date, or one that does not parse, is asked for", () => {
    expect(occurrenceWindow(null, now)).toEqual({ from: now });
    expect(occurrenceWindow("not a date", now)).toEqual({ from: now });
  });
});

type Result = { data: unknown; error: unknown };

/** Records each events read's filters; `pages` answers the reads in the order their range() is called. */
function stubClient(pages: (filters: string[], offset: number) => Result) {
  const calls: string[][] = [];
  const query = (filters: string[]): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => (...args: unknown[]) => {
          const next = [...filters, `${String(key)}(${args.map(String).join(",")})`];
          if (key !== "range") return query(next);
          calls.push(next);
          const result = pages(next, args[0] as number);
          return { then: (resolve: (r: Result) => void) => resolve(result) };
        },
      },
    );
  return { client: { from: (table: string) => query([`from(${table})`]) } as unknown as SupabaseClient, calls };
}

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  lastName: null,
  suffix: null,
  preferredName: null,
  timeZone: ZONE,
  churchName: null,
};

describe("readEventsBetween", () => {
  it("reads in pages until a short one, scoped to the church and the group", async () => {
    const page = (n: number, prefix: string) =>
      Array.from({ length: n }, (_, i) => row({ id: `${prefix}${i}`, start_time: "2026-11-10T15:00:00Z" }));
    const { client, calls } = stubClient((filters, offset) => {
      const inRange = filters.some((f) => f.startsWith("gte(start_time"));
      if (!inRange) return { data: [], error: null };
      return { data: offset === 0 ? page(500, "a") : page(3, "b"), error: null };
    });
    const dates = await readEventsBetween(client, "id", viewer, "g1", from, to);
    expect(dates).toHaveLength(503);
    const events = calls.filter((call) => call[0] === "from(events)");
    expect(events).toHaveLength(3);
    for (const call of events) {
      expect(call).toContain("eq(org_id,o1)");
      expect(call).toContain("eq(group_id,g1)");
    }
  });

  it("asks for rows begun before the range that end in it, and for series and edited dates near enough to reach it", async () => {
    const { client, calls } = stubClient(() => ({ data: [], error: null }));
    await readEventsBetween(client, "id", viewer, "g1", from, to);
    const outside = calls.flat().find((filter) => filter.startsWith("or("))!;
    const start = from.toISOString();
    const reach = "2026-10-01T04:00:00.000Z";
    expect(outside).toContain(`and(start_time.lt.${start},end_time.gt.${start})`);
    expect(outside).toContain(`or(recurrence_until.is.null,recurrence_until.gte.${reach})`);
    expect(outside).toContain(`and(series_occurrence_date.gte.${reach},series_occurrence_date.lt.${to.toISOString()})`);
  });

  it("returns a date begun before the range when the earlier read finds it", async () => {
    const retreat = row({ id: "r1", start_time: "2026-10-30T23:00:00Z", end_time: "2026-11-02T16:00:00Z" });
    const { client } = stubClient((filters) => ({ data: filters.some((f) => f.startsWith("or(")) ? [retreat] : [], error: null }));
    expect(starts(await readEventsBetween(client, "id", viewer, "g1", from, to))).toEqual(["r1 2026-10-30T23:00:00Z"]);
  });

  it("fails rather than showing a partial month", async () => {
    const { client } = stubClient((filters) =>
      filters.some((f) => f.startsWith("or(")) ? { data: null, error: { message: "boom" } } : { data: [], error: null },
    );
    await expect(readEventsBetween(client, "id", viewer, "g1", from, to)).rejects.toBeInstanceOf(ReadError);
  });
});
