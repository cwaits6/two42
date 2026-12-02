import { DateTime } from "luxon";

import type { Event } from "@/data/types";

import { datesByDay, dayLabel, monthPeriod, step, weekPeriod, weekTitle, weekdayName } from "./grid";

const ZONE = "America/New_York";
const at = (iso: string) => DateTime.fromISO(iso, { zone: ZONE });
const keys = (days: DateTime[]) => days.map((d) => d.toISODate());
const today = at("2026-11-25");

describe("monthPeriod", () => {
  it("runs from the Sunday before the 1st to the Saturday after the last day", () => {
    const october = monthPeriod(at("2026-10-14"), today);
    expect(october.days).toHaveLength(35);
    expect(keys(october.days)[0]).toBe("2026-09-27");
    expect(keys(october.days).at(-1)).toBe("2026-10-31");
    expect(october.title).toBe("October 2026");
  });

  it("covers six weeks when the month needs them", () => {
    const august = monthPeriod(at("2026-08-01"), today);
    expect(august.days).toHaveLength(42);
    expect(keys(august.days)[0]).toBe("2026-07-26");
  });

  it("reads from the first day's midnight to the midnight after the last, in the church's zone", () => {
    const november = monthPeriod(at("2026-11-02"), today);
    expect(november.from.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(november.to.toISOString()).toBe("2026-12-06T05:00:00.000Z");
  });

  it("opens on today in this month, else on the 1st", () => {
    expect(monthPeriod(today, today).key).toBe("2026-11-25");
    expect(monthPeriod(at("2026-12-09"), today).key).toBe("2026-12-01");
  });
});

describe("weekPeriod", () => {
  it("is the Sunday-to-Saturday week, titled as the web titles it", () => {
    const week = weekPeriod(at("2026-10-01"), today);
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

  it("opens on today in this week", () => {
    expect(weekPeriod(today, today).key).toBe("2026-11-25");
  });
});

describe("weekTitle", () => {
  it("names the month once inside a month and the year on both sides of a year end", () => {
    expect(weekTitle(weekPeriod(at("2026-11-25"), today).days)).toBe("Nov 22 – 28, 2026");
    expect(weekTitle(weekPeriod(at("2026-12-31"), today).days)).toBe("Dec 27, 2026 – Jan 2, 2027");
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
  it("buckets by the day in the church's zone, not in UTC", () => {
    const late = { id: "e1", start_time: "2026-11-26T02:00:00Z" } as Event;
    expect([...datesByDay([late], ZONE).keys()]).toEqual(["2026-11-25"]);
  });
});
