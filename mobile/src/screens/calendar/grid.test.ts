import { DateTime } from "luxon";

import type { Event } from "@/data/types";

import { weekTitle } from "@/shared/weekGrid";

import { datesByDay, dayLabel, monthPeriod, spanLabel, step, weekPeriod, weekdayName } from "./grid";

const ZONE = "America/New_York";
const at = (iso: string) => DateTime.fromISO(iso, { zone: ZONE });
const keys = (days: DateTime[]) => days.map((d) => d.toISODate());
const today = at("2026-11-25");
const SUNDAY = 0;
const MONDAY = 1;

describe("monthPeriod", () => {
  it("runs from the Sunday before the 1st to the Saturday after the last day where weeks start on Sunday", () => {
    const october = monthPeriod(at("2026-10-14"), today, SUNDAY);
    expect(october.days).toHaveLength(35);
    expect(keys(october.days)[0]).toBe("2026-09-27");
    expect(keys(october.days).at(-1)).toBe("2026-10-31");
    expect(october.title).toBe("October 2026");
  });

  it("covers six weeks when the month needs them", () => {
    const august = monthPeriod(at("2026-08-01"), today, SUNDAY);
    expect(august.days).toHaveLength(42);
    expect(keys(august.days)[0]).toBe("2026-07-26");
  });

  it("runs from the Monday before the 1st to the Sunday after the last day where weeks start on Monday", () => {
    const october = monthPeriod(at("2026-10-14"), today, MONDAY);
    expect(october.days).toHaveLength(35);
    expect(keys(october.days)[0]).toBe("2026-09-28");
    expect(keys(october.days).at(-1)).toBe("2026-11-01");
    expect(october.days.map((day) => day.weekday).slice(0, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(october.title).toBe("October 2026");
    expect(october.key).toBe("2026-10-01");
  });

  it("starts a month whose 1st is the week's first day on the 1st", () => {
    expect(keys(monthPeriod(at("2026-06-15"), today, MONDAY).days)[0]).toBe("2026-06-01");
    expect(keys(monthPeriod(at("2026-11-15"), today, SUNDAY).days)[0]).toBe("2026-11-01");
  });

  it("reads from the first day's midnight to the midnight after the last, in the church's zone", () => {
    const november = monthPeriod(at("2026-11-02"), today, SUNDAY);
    expect(november.from.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(november.to.toISOString()).toBe("2026-12-06T05:00:00.000Z");
  });

  it("opens on today in this month, else on the 1st", () => {
    expect(monthPeriod(today, today, SUNDAY).key).toBe("2026-11-25");
    expect(monthPeriod(at("2026-12-09"), today, SUNDAY).key).toBe("2026-12-01");
  });
});

describe("weekPeriod", () => {
  it("is the Sunday-to-Saturday week, titled as the web titles it", () => {
    const week = weekPeriod(at("2026-10-01"), today, SUNDAY);
    expect(keys(week.days)).toEqual([
      "2026-09-27",
      "2026-09-28",
      "2026-09-29",
      "2026-09-30",
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
    ]);
    expect(week.title).toBe("Sep 27 – Oct 3, 2026");
    expect(week.key).toBe("2026-09-27");
  });

  it("is the Monday-to-Sunday week where weeks start on Monday", () => {
    const week = weekPeriod(at("2026-10-01"), today, MONDAY);
    expect(keys(week.days)[0]).toBe("2026-09-28");
    expect(keys(week.days).at(-1)).toBe("2026-10-04");
    expect(week.title).toBe("Sep 28 – Oct 4, 2026");
    expect(week.from.toISOString()).toBe("2026-09-28T04:00:00.000Z");
    expect(week.to.toISOString()).toBe("2026-10-05T04:00:00.000Z");
  });

  it("keeps a Sunday in the week that ends on it where weeks start on Monday", () => {
    expect(keys(weekPeriod(at("2026-10-04"), today, MONDAY).days)[0]).toBe("2026-09-28");
  });

  it("opens on today in this week", () => {
    expect(weekPeriod(today, today, SUNDAY).key).toBe("2026-11-25");
  });
});

describe("weekTitle", () => {
  it("names the month once inside a month and the year on both sides of a year end", () => {
    expect(weekTitle(weekPeriod(at("2026-11-25"), today, SUNDAY).days)).toBe("Nov 22 – 28, 2026");
    expect(weekTitle(weekPeriod(at("2026-12-31"), today, SUNDAY).days)).toBe("Dec 27, 2026 – Jan 2, 2027");
  });
});

describe("step", () => {
  it("moves by whole months from the 1st, and by weeks", () => {
    expect(step(at("2026-01-31"), "month", 1).toISODate()).toBe("2026-02-01");
    expect(step(at("2026-11-25"), "week", -1).toISODate()).toBe("2026-11-18");
  });
});

describe("day labels", () => {
  it("says the date, today, and how many events", () => {
    expect(dayLabel(today, 2, today)).toBe("Today, Wednesday, November 25, 2 events");
    expect(dayLabel(at("2026-11-26"), 0, today)).toBe("Thursday, November 26, no events");
    expect(dayLabel(at("2026-11-26"), 1, today)).toBe("Thursday, November 26, 1 event");
  });

  it("shortens the weekday to a letter where a column is narrow", () => {
    expect(weekdayName(today, false)).toBe("Wed");
    expect(weekdayName(today, true)).toBe("W");
  });
});

describe("datesByDay", () => {
  const week = weekPeriod(today, today, SUNDAY).days;
  const event = (id: string, start: string, end: string | null) =>
    ({ id, start_time: at(start).toUTC().toISO()!, end_time: end ? at(end).toUTC().toISO()! : null }) as Event;
  const daysOf = (e: Event, days = week) => [...datesByDay([e], ZONE, days)].map(([key]) => key);

  it("buckets by the day in the church's zone, not in UTC", () => {
    const late = { id: "e1", start_time: "2026-11-26T02:00:00Z", end_time: null } as Event;
    expect(daysOf(late)).toEqual(["2026-11-25"]);
  });

  it("puts an event that runs over several days under each day it covers", () => {
    const retreat = event("retreat", "2026-11-27T19:00", "2026-11-29T12:00");
    expect(daysOf(retreat, monthPeriod(today, today, SUNDAY).days)).toEqual(["2026-11-27", "2026-11-28", "2026-11-29"]);
  });

  it("shows only the days in the period of an event that began before it or ends after it", () => {
    expect(daysOf(event("before", "2026-11-20T19:00", "2026-11-23T12:00"))).toEqual(["2026-11-22", "2026-11-23"]);
    expect(daysOf(event("after", "2026-11-27T19:00", "2026-11-30T12:00"))).toEqual(["2026-11-27", "2026-11-28"]);
  });

  it("does not carry an event that ends at midnight into the next day", () => {
    expect(daysOf(event("dinner", "2026-11-24T19:00", "2026-11-25T00:00"))).toEqual(["2026-11-24"]);
  });

  it("keeps an event with no end, or an end before its start, on its start day", () => {
    expect(daysOf(event("open", "2026-11-24T19:00", null))).toEqual(["2026-11-24"]);
    expect(daysOf(event("backwards", "2026-11-24T19:00", "2026-11-23T19:00"))).toEqual(["2026-11-24"]);
  });

  it("covers both days across the hour daylight saving ends", () => {
    const days = weekPeriod(at("2026-11-01"), today, SUNDAY).days;
    expect(daysOf(event("overnight", "2026-10-31T22:00", "2026-11-01T01:30"), monthPeriod(at("2026-11-01"), today, SUNDAY).days)).toEqual([
      "2026-11-01",
    ]);
    expect(daysOf(event("sunday", "2026-11-01T23:00", "2026-11-02T08:00"), days)).toEqual(["2026-11-01", "2026-11-02"]);
  });

  it("lists a day's events in the order they were given", () => {
    const first = event("first", "2026-11-23T09:00", "2026-11-25T09:00");
    const second = event("second", "2026-11-24T08:00", null);
    expect(datesByDay([first, second], ZONE, week).get("2026-11-24")?.map((e) => e.id)).toEqual(["first", "second"]);
  });
});

describe("spanLabel", () => {
  const event = (start: string, end: string | null) =>
    ({ start_time: at(start).toUTC().toISO()!, end_time: end ? at(end).toUTC().toISO()! : null }) as Event;
  // Some runtimes put a narrow no-break space before AM and PM.
  const plain = (label: string | null) => label?.replace(/\u202f/g, " ") ?? null;

  it("gives the day and time it begins and ends for an event that runs past its start day", () => {
    expect(plain(spanLabel(event("2026-11-27T19:00", "2026-11-29T12:00"), ZONE))).toBe("Fri 7:00 PM – Sun 12:00 PM");
  });

  it("is null for an event inside one day, one ending at midnight, and one with no end", () => {
    expect(spanLabel(event("2026-11-27T19:00", "2026-11-27T21:00"), ZONE)).toBeNull();
    expect(spanLabel(event("2026-11-27T19:00", "2026-11-28T00:00"), ZONE)).toBeNull();
    expect(spanLabel(event("2026-11-27T19:00", null), ZONE)).toBeNull();
  });
});
