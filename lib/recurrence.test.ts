import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addRecurrenceInterval,
  buildExceptionMap,
  countUpcomingOccurrences,
  expandOccurrences,
  expandUpcomingEvents,
  occurrenceEndTime,
} from "./recurrence";
import { dayKey, formatEventTime } from "@/lib/time/zone";
import { localDay, seriesDatesBetween, stepOccurrence } from "@/supabase/functions/_shared/event-dates";
import type { Event } from "@/lib/types";

const NY = "America/New_York";
// 7:00 PM on Tuesday 27 October 2026 in New York (EDT); clocks go back on 1 November.
const SEVEN_PM_BEFORE_CHANGE = "2026-10-27T23:00:00.000Z";

const series = (overrides: Partial<Event> = {}): Event =>
  ({
    id: "s",
    group_id: "g1",
    title: "Weekly",
    start_time: SEVEN_PM_BEFORE_CHANGE,
    end_time: "2026-10-28T00:30:00.000Z",
    series_id: null,
    recurrence_frequency: "weekly",
    recurrence_interval: 1,
    recurrence_end_mode: "count",
    recurrence_count: 3,
    recurrence_until: null,
    ...overrides,
  }) as Event;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("addRecurrenceInterval", () => {
  it("steps by the calendar in the zone, keeping the wall-clock time", () => {
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "daily", 1, NY)).toBe("2026-10-28T23:00:00.000Z");
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "weekly", 1, NY)).toBe("2026-11-04T00:00:00.000Z");
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "monthly", 1, NY)).toBe("2026-11-28T00:00:00.000Z");
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "yearly", 1, NY)).toBe("2027-10-27T23:00:00.000Z");
  });

  it("keeps the wall-clock time in the zone it is given, not the process zone", () => {
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "weekly", 1, "UTC")).toBe("2026-11-03T23:00:00.000Z");
    expect(addRecurrenceInterval(SEVEN_PM_BEFORE_CHANGE, "weekly", 1, "Asia/Tokyo")).toBe("2026-11-03T23:00:00.000Z");
  });

  it("returns an unparseable value unchanged", () => {
    expect(addRecurrenceInterval("yesterday", "weekly", 1, NY)).toBe("yesterday");
  });
});

// The acceptance case for a series: a weekly 7:00 PM meeting entered in the
// org zone stays at 7:00 PM across the daylight-saving change for a viewer
// whose browser, or whose server, runs in Tokyo or UTC.
describe.each([
  { tz: "Asia/Tokyo", offsetMinutes: -540 },
  { tz: "UTC", offsetMinutes: 0 },
  { tz: NY, offsetMinutes: 240 },
])("with the process in $tz", ({ tz, offsetMinutes }) => {
  it("expands a weekly series at 7:00 PM in the org zone on either side of the change", () => {
    vi.stubEnv("TZ", tz);
    expect(new Date(2026, 9, 15).getTimezoneOffset()).toBe(offsetMinutes);

    const occurrences = expandOccurrences(series(), NY);
    expect(occurrences.map((o) => o.start_time)).toEqual([
      SEVEN_PM_BEFORE_CHANGE,
      "2026-11-04T00:00:00.000Z",
      "2026-11-11T00:00:00.000Z",
    ]);
    expect(occurrences.map((o) => o.end_time)).toEqual([
      "2026-10-28T00:30:00.000Z",
      "2026-11-04T01:30:00.000Z",
      "2026-11-11T01:30:00.000Z",
    ]);
    for (const o of occurrences) expect(formatEventTime(o.start_time, NY)).toBe("7:00 PM");
  });

  it("lists upcoming occurrences at the org's hour", () => {
    vi.stubEnv("TZ", tz);
    const now = new Date("2026-10-30T12:00:00.000Z");
    const upcoming = expandUpcomingEvents([series()], NY, now);
    expect(upcoming.map((o) => o.start_time)).toEqual([
      "2026-11-04T00:00:00.000Z",
      "2026-11-11T00:00:00.000Z",
    ]);
  });
});

describe("expandOccurrences", () => {
  it("skips an occurrence covered by an exception row", () => {
    const excluded = new Set(["2026-11-03"]);
    expect(expandOccurrences(series(), NY, excluded).map((o) => o.start_time)).toEqual([
      SEVEN_PM_BEFORE_CHANGE,
      "2026-11-11T00:00:00.000Z",
    ]);
  });

  it("stops at the series' until date", () => {
    const untilSeries = series({
      recurrence_end_mode: "until",
      recurrence_count: null,
      recurrence_until: "2026-11-05T00:00:00.000Z",
    });
    expect(expandOccurrences(untilSeries, NY).map((o) => o.start_time)).toEqual([
      SEVEN_PM_BEFORE_CHANGE,
      "2026-11-04T00:00:00.000Z",
    ]);
  });
});

// event_every_date_suite.sql holds event_open_dates() to these same rules.
describe("the dates an answer for every date fills", () => {
  const START = "2026-10-27T14:00:00.000Z";
  const days = (over: Partial<Event>, now = new Date(START)) =>
    expandOccurrences(series({ start_time: START, end_time: null, recurrence_count: null, ...over }), NY, undefined, new Date(now.getTime() + 730 * 86400000), now)
      .filter((o) => Date.parse(o.start_time) >= now.getTime())
      .map((o) => dayKey(o.start_time, NY));

  it("stops after a count, and at an until date with its last instant included", () => {
    expect(days({ recurrence_count: 3 })).toEqual(["2026-10-27", "2026-11-03", "2026-11-10"]);
    const until = { recurrence_frequency: "daily", recurrence_interval: 2, recurrence_end_mode: "until", recurrence_until: "2026-11-02T15:00:00.000Z" } as const;
    expect(days(until)).toEqual(["2026-10-27", "2026-10-29", "2026-10-31", "2026-11-02"]);
  });

  it("goes 500 dates or 2 years ahead of now when it never ends", () => {
    expect(days({ recurrence_frequency: "daily", recurrence_end_mode: "never" })).toHaveLength(500);
    expect(days({ recurrence_frequency: "yearly", recurrence_end_mode: "never" })).toEqual(["2026-10-27", "2027-10-27"]);
    const later = days({ recurrence_frequency: "daily", recurrence_end_mode: "never" }, new Date("2026-12-01T12:00:00Z"));
    expect(later.slice(0, 2)).toEqual(["2026-12-01", "2026-12-02"]);
  });

  it("gives a short month its last day on the 31st", () => {
    const monthly = { start_time: "2026-12-31T15:00:00.000Z", recurrence_frequency: "monthly", recurrence_end_mode: "count", recurrence_count: 4 } as const;
    expect(days(monthly)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("has none once they have all passed", () => {
    expect(days({ recurrence_count: 2 }, new Date("2027-01-01T00:00:00Z"))).toEqual([]);
  });
});

describe("monthly stepping on the 29th to 31st", () => {
  const JAN_31_7PM = "2027-02-01T00:00:00.000Z";

  it("clamps to the last day of a short month instead of overflowing into the next", () => {
    const monthly = series({
      start_time: JAN_31_7PM,
      end_time: null,
      recurrence_frequency: "monthly",
      recurrence_count: 4,
    });
    expect(expandOccurrences(monthly, NY).map((o) => o.start_time)).toEqual([
      JAN_31_7PM,
      "2027-03-01T00:00:00.000Z",
      "2027-03-31T23:00:00.000Z",
      "2027-04-30T23:00:00.000Z",
    ]);
  });
});

describe("weekly stepping across the spring-forward change", () => {
  it("keeps 7:00 PM when clocks go forward on 14 March 2027", () => {
    const weekly = series({ start_time: "2027-03-10T00:00:00.000Z", end_time: null });
    const occurrences = expandOccurrences(weekly, NY);
    expect(occurrences.map((o) => o.start_time)).toEqual([
      "2027-03-10T00:00:00.000Z",
      "2027-03-16T23:00:00.000Z",
      "2027-03-23T23:00:00.000Z",
    ]);
    for (const o of occurrences) expect(formatEventTime(o.start_time, NY)).toBe("7:00 PM");
  });
});

describe("exception rows are matched by calendar day", () => {
  const exception = (occurrenceDate: string): Event =>
    series({
      id: "x",
      series_id: "s",
      series_occurrence_date: occurrenceDate,
      recurrence_frequency: null,
      recurrence_end_mode: null,
      recurrence_count: null,
      start_time: occurrenceDate,
    });
  const starts = (events: Event[], now: Date) =>
    expandUpcomingEvents(events, NY, now, new Date("2027-12-31T00:00:00.000Z"))
      .filter((o) => !o.series_id)
      .map((o) => o.start_time);

  it("suppresses an occurrence whose exception row was stepped in a zone without the change", () => {
    // Stepped by 7 x 24 h across the autumn change, the row sits an hour off
    // the 7:00 PM occurrence on the same New York day.
    const anchor = series({ recurrence_count: 3 });
    const now = new Date("2026-10-01T00:00:00.000Z");
    const rows = [anchor, exception("2026-11-03T23:00:00.000Z")];
    expect(starts(rows, now)).toEqual([SEVEN_PM_BEFORE_CHANGE, "2026-11-11T00:00:00.000Z"]);
  });

  it("suppresses an occurrence whose row was written for the same day in an earlier month step", () => {
    const anchor = series({
      start_time: "2027-02-01T00:00:00.000Z",
      end_time: null,
      recurrence_frequency: "monthly",
      recurrence_count: 3,
    });
    const now = new Date("2027-01-01T00:00:00.000Z");
    // 31 March at 6:00 PM local on the day of the 7:00 PM occurrence.
    const rows = [anchor, exception("2027-03-31T22:00:00.000Z")];
    expect(starts(rows, now)).toEqual(["2027-02-01T00:00:00.000Z", "2027-03-01T00:00:00.000Z"]);
  });

  it("still keeps an occurrence on a different day", () => {
    const anchor = series({ recurrence_count: 3 });
    const now = new Date("2026-10-01T00:00:00.000Z");
    const rows = [anchor, exception("2026-11-05T00:00:00.000Z")];
    expect(starts(rows, now)).toHaveLength(3);
  });

  it("shows a date that stayed on its day beside the date that moved onto it", () => {
    // The row stands under a stand-in day 28 years on; its own start is on the day of a series date.
    const stayed = { ...exception("2054-11-04T00:00:00.000Z"), start_time: "2026-11-03T22:00:00.000Z" };
    const now = new Date("2026-10-01T00:00:00.000Z");
    const upcoming = (row: Event) => expandUpcomingEvents([series({ recurrence_count: 3 }), row], NY, now).map((o) => [o.id, o.start_time]);
    expect(upcoming(stayed)).toEqual([
      ["s", SEVEN_PM_BEFORE_CHANGE],
      ["x", "2026-11-03T22:00:00.000Z"],
      ["s", "2026-11-04T00:00:00.000Z"],
      ["s", "2026-11-11T00:00:00.000Z"],
    ]);
    // Deleted before the event moved: only the date that moved there shows.
    expect(upcoming({ ...stayed, is_cancelled: true }).map(([id]) => id)).toEqual(["s", "s", "s"]);
  });

  it("drops a cancelled date without showing the cancelled row itself", () => {
    const anchor = series({ recurrence_count: 3 });
    const now = new Date("2026-10-01T00:00:00.000Z");
    const cancelled = { ...exception("2026-11-04T00:00:00.000Z"), is_cancelled: true };
    const upcoming = expandUpcomingEvents([anchor, cancelled], NY, now);
    expect(upcoming.map((o) => o.start_time)).toEqual([
      SEVEN_PM_BEFORE_CHANGE,
      "2026-11-11T00:00:00.000Z",
    ]);
    expect(upcoming.some((o) => o.id === "x")).toBe(false);
  });
});

describe("occurrenceEndTime", () => {
  it("keeps the series' duration from the occurrence start", () => {
    expect(occurrenceEndTime(series(), "2026-11-04T00:00:00.000Z")).toBe("2026-11-04T01:30:00.000Z");
  });

  it("is null for a series with no end time", () => {
    expect(occurrenceEndTime(series({ end_time: null }), "2026-11-04T00:00:00.000Z")).toBeNull();
  });
});

describe("countUpcomingOccurrences", () => {
  const now = new Date("2026-10-30T12:00:00.000Z");

  it("counts the dates still to come of a series that ends after a count", () => {
    expect(countUpcomingOccurrences(series(), NY, now)).toBe(2);
    expect(countUpcomingOccurrences(series({ recurrence_count: 1 }), NY, now)).toBe(0);
  });

  it("counts the dates still to come of a series that ends on a date", () => {
    const untilSeries = series({
      recurrence_end_mode: "until",
      recurrence_count: null,
      recurrence_until: "2026-11-20T00:00:00.000Z",
    });
    expect(countUpcomingOccurrences(untilSeries, NY, now)).toBe(3);
  });

  it("counts every remaining date of a long series, past the expansion budget", () => {
    // Daily for three years from 27 October 2026: 1,097 dates, three of them before `now`.
    const daily = series({
      recurrence_frequency: "daily",
      recurrence_end_mode: "until",
      recurrence_count: null,
      recurrence_until: "2029-10-28T12:00:00.000Z",
    });
    expect(countUpcomingOccurrences(daily, NY, now)).toBe(1094);
  });

  it("counts a series that ends thousands of years out without stepping every date", () => {
    // Daily at 7:00 PM New York until noon UTC on 31 December 9999: the last
    // date is 30 December, the first still to come is 30 October 2026.
    const daily = series({
      recurrence_frequency: "daily",
      recurrence_end_mode: "until",
      recurrence_count: null,
      recurrence_until: "9999-12-31T12:00:00.000Z",
    });
    const day = 24 * 60 * 60 * 1000;
    const expected = (Date.UTC(9999, 11, 30) - Date.UTC(2026, 9, 30)) / day + 1;

    const started = performance.now();
    expect(countUpcomingOccurrences(daily, NY, now)).toBe(expected);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it.each([
    ["every other week for a count", { recurrence_interval: 2, recurrence_count: 40 }],
    ["every third day until a date", {
      recurrence_frequency: "daily" as const,
      recurrence_interval: 3,
      recurrence_end_mode: "until" as const,
      recurrence_count: null,
      recurrence_until: "2027-06-01T00:00:00.000Z",
    }],
    ["monthly for a count", { recurrence_frequency: "monthly" as const, recurrence_count: 24 }],
    ["weekly until a date already passed", {
      recurrence_end_mode: "until" as const,
      recurrence_count: null,
      recurrence_until: "2026-10-29T00:00:00.000Z",
    }],
  ])("agrees with the expanded calendar for a series %s", (_label, overrides) => {
    const anchor = series(overrides);
    const farEnd = new Date("2100-01-01T00:00:00.000Z");
    const shown = expandOccurrences(anchor, NY, undefined, farEnd, now).filter(
      (o) => new Date(o.start_time) >= now
    );
    expect(countUpcomingOccurrences(anchor, NY, now)).toBe(shown.length);
  });

  it("is null for a series with no end, a one-off, and an exception row", () => {
    expect(countUpcomingOccurrences(series({ recurrence_end_mode: "never", recurrence_count: null }), NY, now)).toBeNull();
    expect(countUpcomingOccurrences(series({ recurrence_frequency: null }), NY, now)).toBeNull();
    expect(countUpcomingOccurrences(series({ series_id: "other" }), NY, now)).toBeNull();
  });
});


// The reminder job cannot import this module, so it steps dates with its own
// copy of the rules. These fail when the two disagree.
describe("the reminder job's dates agree with the calendar's", () => {
  const ZONES = ["America/Chicago", "America/New_York", "America/Phoenix", "Europe/London", "Australia/Lord_Howe", "Asia/Kolkata", "UTC"];
  const STARTS = [
    "2026-10-27T00:00:00.000Z",
    // Inside the hour US clocks skip in March, and the hour they repeat in November.
    "2026-03-01T08:30:00.000Z",
    "2026-03-08T07:30:00.000Z",
    "2026-10-25T06:30:00.000Z",
    "2026-11-01T06:30:00.000Z",
    "2026-11-01T07:30:00.000Z",
    // The same for Europe.
    "2026-03-29T01:30:00.000Z",
    "2026-10-25T00:30:00.000Z",
    // Month ends, a leap day, and a start with milliseconds.
    "2026-01-31T18:00:00.000Z",
    "2024-02-29T15:00:00.000Z",
    "2026-08-31T23:59:59.123Z",
  ];
  // Daily and weekly steps cross the clock changes the starts sit beside, a
  // year of months crosses both of every zone's, and four years reach the
  // next 29 February.
  const STEPS: [string, number][] = [["daily", 7], ["weekly", 13], ["monthly", 12], ["yearly", 4]];

  it("steps to the same instant and the same day, across clock changes", () => {
    const mismatches: string[] = [];
    for (const zone of ZONES) {
      for (const start of STARTS) {
        for (const [frequency, max] of STEPS) {
          for (let n = 0; n <= max; n++) {
            const calendar = addRecurrenceInterval(start, frequency, n, zone);
            const job = stepOccurrence(start, frequency, n, zone);
            if (calendar !== job || dayKey(calendar, zone) !== localDay(job, zone)) {
              mismatches.push(`${zone} ${start} ${frequency} x${n}: ${calendar} vs ${job}`);
            }
          }
        }
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("finds the same dates in a window, with a date taken out and each way a series ends", () => {
    // Stepping in every zone from every start is the case above; a zone either
    // side of UTC, and starts that run into the window, ended long before it,
    // fall on a 31st with milliseconds, and recur yearly inside the long
    // window, cover how a window is cut.
    const windowZones = ["America/New_York", "Australia/Lord_Howe"];
    const windowStarts = [
      "2026-10-27T00:00:00.000Z",
      "2024-02-29T15:00:00.000Z",
      "2026-08-31T23:59:59.123Z",
      "2026-01-31T18:00:00.000Z",
    ];
    const from = new Date("2026-11-05T15:00:00.000Z");
    const day = 86_400_000;
    const ends: Partial<Event>[] = [
      { recurrence_end_mode: "never" },
      { recurrence_end_mode: "count", recurrence_count: 40 },
      { recurrence_end_mode: "until", recurrence_until: "2026-12-20T00:00:00.000Z" }, // inside the long window, so it cuts that window short
    ];
    const mismatches: string[] = [];
    for (const zone of windowZones) {
      for (const start of windowStarts) {
        for (const [frequency] of STEPS) {
          for (const interval of [1, 2, 3, 12]) {
            for (const end of ends) {
              const anchor = series({
                id: "a",
                start_time: start,
                end_time: null,
                recurrence_frequency: frequency as Event["recurrence_frequency"],
                recurrence_interval: interval,
                recurrence_count: null,
                recurrence_until: null,
                ...end,
              });
              const removed = addRecurrenceInterval(start, frequency, interval * 3, zone);
              const exception = series({ id: "x", series_id: "a", series_occurrence_date: removed, start_time: removed });
              const excluded = buildExceptionMap([exception], zone).get("a");
              // The 1 day, 2 day and 1 week windows of a firing, and a long one.
              for (const [lo, hi] of [[0, 1], [1, 2], [6, 7], [0, 90]]) {
                const after = new Date(from.getTime() + lo * day);
                const upTo = new Date(from.getTime() + hi * day);
                const calendar = expandOccurrences(anchor, zone, excluded, upTo, after)
                  .map((e) => new Date(e.start_time))
                  .filter((d) => d > after && d <= upTo)
                  .map((d) => d.toISOString());
                const job = seriesDatesBetween(anchor, zone, after, upTo, new Set([localDay(removed, zone)]));
                if (JSON.stringify(calendar) !== JSON.stringify(job)) {
                  mismatches.push(`${zone} ${start} ${frequency}/${interval} ${end.recurrence_end_mode} +${lo}..${hi}d`);
                }
              }
            }
          }
        }
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });
});

// event_every_date_suite.sql holds the database's date functions to the same table.
describe("the first dates of each How often at each number, as the database gives them", () => {
  const suite = readFileSync("supabase/tests/event_every_date_suite.sql", "utf8");
  const table = suite.split("-- repeat cases: begin")[1]?.split("-- repeat cases: end")[0] ?? "";
  const cases = [...table.matchAll(/\('([\d-]+) ([\d:]+)', '(\w+)', (\d+), '\{([\d,-]+)\}', '\{([\dTZ:,-]+)\}'\)/g)].map((m) => ({
    first: `${m[1]} ${m[2]}`,
    frequency: m[3] as NonNullable<Event["recurrence_frequency"]>,
    every: Number(m[4]),
    days: m[5].split(","),
    starts: m[6].split(",").map((at) => new Date(at).toISOString()),
  }));
  const name = (c: (typeof cases)[number]) => `${c.first} ${c.frequency} ${c.every}`;

  it("reads every case in the shared table", () => {
    expect(cases).toHaveLength(table.trim().split("\n").length);
    const firsts = [...new Set(cases.map((c) => c.first))];
    expect(firsts).toHaveLength(2);
    for (const first of firsts) {
      for (const frequency of ["daily", "weekly", "monthly", "yearly"]) {
        const numbers = cases.filter((c) => c.first === first && c.frequency === frequency).map((c) => c.every);
        expect(numbers, `${first} ${frequency}`).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      }
    }
    for (const c of cases) expect([c.days.length, c.starts.length], name(c)).toEqual([4, 4]);
  });

  it("gives the web's dates and the reminder job's, each on the table's day", () => {
    const wrong: string[] = [];
    for (const c of cases) {
      const anchor = series({
        start_time: c.starts[0],
        end_time: null,
        recurrence_frequency: c.frequency,
        recurrence_interval: c.every,
        recurrence_end_mode: "count",
        recurrence_count: 4,
      });
      const far = new Date("2100-01-01T00:00:00.000Z");
      const web = expandOccurrences(anchor, NY, undefined, far).map((o) => o.start_time);
      const job = seriesDatesBetween(anchor, NY, new Date(Date.parse(c.starts[0]) - 1), far);
      const same = (found: string[]) => JSON.stringify(found) === JSON.stringify(c.starts);
      const onDays = JSON.stringify(web.map((at) => dayKey(at, NY))) === JSON.stringify(c.days)
        && JSON.stringify(job.map((at) => localDay(at, NY))) === JSON.stringify(c.days);
      if (!same(web) || !same(job) || !onDays) wrong.push(`${name(c)}: web ${web.join(" ")} job ${job.join(" ")}`);
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("gives the reminder job no date between two of them", () => {
    const wrong: string[] = [];
    for (const c of cases) {
      const anchor = series({ start_time: c.starts[0], end_time: null, recurrence_frequency: c.frequency, recurrence_interval: c.every, recurrence_end_mode: "never", recurrence_count: null });
      const between = seriesDatesBetween(anchor, NY, new Date(c.starts[0]), new Date(Date.parse(c.starts[3]) - 1));
      if (JSON.stringify(between) !== JSON.stringify(c.starts.slice(1, 3))) wrong.push(name(c));
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});

describe("an event set to a number above 1", () => {
  const TEN_AM = "2026-10-25T14:00:00.000Z";
  const dates = (over: Partial<Event>) =>
    expandOccurrences(series({ start_time: TEN_AM, end_time: null, ...over }), NY, undefined, new Date("2030-01-01T00:00:00.000Z"));

  it("has a date every other week at every 2 weeks, at the same hour across the clock change", () => {
    const found = dates({ recurrence_interval: 2, recurrence_count: 4 });
    expect(found.map((o) => dayKey(o.start_time, NY))).toEqual(["2026-10-25", "2026-11-08", "2026-11-22", "2026-12-06"]);
    for (const o of found) expect(formatEventTime(o.start_time, NY)).toBe("10:00 AM");
  });

  it("ends 6 weeks after the first date at every 2 weeks, 4 times", () => {
    const found = dates({ recurrence_interval: 2, recurrence_count: 4 });
    expect(found).toHaveLength(4);
    expect(dayKey(found[3].start_time, NY)).toBe("2026-12-06");
    expect(countUpcomingOccurrences(series({ start_time: TEN_AM, recurrence_interval: 2, recurrence_count: 4 }), NY, new Date(TEN_AM))).toBe(4);
  });

  it("has one date in every third month at every 3 months", () => {
    const found = dates({ recurrence_frequency: "monthly", recurrence_interval: 3, recurrence_count: 5 });
    expect(found.map((o) => dayKey(o.start_time, NY).slice(0, 7))).toEqual(["2026-10", "2027-01", "2027-04", "2027-07", "2027-10"]);
  });

  it("keeps a date that starts at the On a date instant as the last, and none after it", () => {
    const until = { recurrence_interval: 2, recurrence_end_mode: "until", recurrence_count: null } as const;
    const onADate = dates({ ...until, recurrence_until: "2026-11-22T15:00:00.000Z" });
    expect(onADate.map((o) => dayKey(o.start_time, NY))).toEqual(["2026-10-25", "2026-11-08", "2026-11-22"]);
    const inASkippedWeek = dates({ ...until, recurrence_until: "2026-11-29T15:00:00.000Z" });
    expect(inASkippedWeek.map((o) => dayKey(o.start_time, NY))).toEqual(["2026-10-25", "2026-11-08", "2026-11-22"]);
  });

  it("lists only its real dates as upcoming, which is what the List and Home read", () => {
    const fortnight = series({ start_time: TEN_AM, end_time: null, recurrence_interval: 2, recurrence_end_mode: "never", recurrence_count: null });
    const upcoming = expandUpcomingEvents([fortnight], NY, new Date("2026-10-26T00:00:00.000Z"), new Date("2026-12-10T00:00:00.000Z"));
    expect(upcoming.map((o) => dayKey(o.start_time, NY))).toEqual(["2026-11-08", "2026-11-22", "2026-12-06"]);
  });

  it("follows a stored number above 12", () => {
    const found = dates({ recurrence_interval: 26, recurrence_count: 3 });
    expect(found.map((o) => dayKey(o.start_time, NY))).toEqual(["2026-10-25", "2027-04-25", "2027-10-24"]);
  });
});
