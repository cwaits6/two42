import { celebrationSections, isThisWeek } from "./celebrations";
import { calendarDate, daysUntilNextOccurrence, formatDaysUntil, formatOccurrence } from "./directoryDates";

const NOV_3 = calendarDate("2026-11-03");
const NOV_29 = calendarDate("2026-11-29");

function dated(month: number, day: number) {
  return { name: `${month}/${day}`, month, day };
}

function labels(sections: { label: string; entries: { name: string }[] }[]) {
  return sections.map((s) => [s.label, s.entries.map((e) => e.name)]);
}

describe("isThisWeek", () => {
  it("is today and the next 6 days", () => {
    expect(isThisWeek(11, 3, NOV_3)).toBe(true);
    expect(isThisWeek(11, 9, NOV_3)).toBe(true);
    expect(isThisWeek(11, 10, NOV_3)).toBe(false);
  });

  it("does not count a date that passed this month", () => {
    expect(isThisWeek(11, 1, NOV_3)).toBe(false);
  });

  it("crosses the end of the year", () => {
    expect(isThisWeek(1, 2, calendarDate("2026-12-29"))).toBe(true);
  });
});

describe("formatOccurrence", () => {
  it("keeps this year's weekday for a date earlier this month", () => {
    expect(formatOccurrence(11, 1, NOV_3)).toBe("Sunday, November 1");
    expect(formatOccurrence(11, 5, NOV_3)).toBe("Thursday, November 5");
  });

  it("shows the next occurrence for any other month", () => {
    expect(formatOccurrence(2, 27, NOV_3)).toBe("Saturday, February 27");
  });

  it("leaves the count on the next occurrence, so a passed date is never soon", () => {
    expect(daysUntilNextOccurrence(11, 1, NOV_3)).toBe(363);
  });

  it("counts across the new year", () => {
    expect(daysUntilNextOccurrence(1, 2, calendarDate("2026-12-29"))).toBe(4);
    expect(formatDaysUntil(0)).toBe("Today");
    expect(formatDaysUntil(1)).toBe("Tomorrow");
    expect(formatDaysUntil(4)).toBe("In 4 days");
  });
});

describe("celebrationSections", () => {
  const entries = [dated(11, 28), dated(11, 9), dated(11, 10), dated(11, 1), dated(2, 27), dated(11, 3)];

  it("lists this week in date order under one heading", () => {
    expect(labels(celebrationSections(entries, "week", NOV_3))).toEqual([["This week", ["11/3", "11/9"]]]);
  });

  it("orders this week by date across the new year", () => {
    const today = calendarDate("2026-12-29");
    expect(labels(celebrationSections([dated(1, 2), dated(12, 31)], "week", today))).toEqual([
      ["This week", ["12/31", "1/2"]],
    ]);
  });

  it("groups this month under three headings", () => {
    expect(labels(celebrationSections(entries, "month", NOV_3))).toEqual([
      ["This week", ["11/3", "11/9"]],
      ["Later this month", ["11/10", "11/28"]],
      ["Earlier this month", ["11/1"]],
    ]);
  });

  it("leaves out a heading with no dates", () => {
    expect(labels(celebrationSections([dated(11, 1)], "month", NOV_3))).toEqual([["Earlier this month", ["11/1"]]]);
  });

  it("puts a date in the next month in this week but not this month", () => {
    const entry = [dated(12, 1)];
    expect(labels(celebrationSections(entry, "week", NOV_29))).toEqual([["This week", ["12/1"]]]);
    expect(celebrationSections(entry, "month", NOV_29)).toEqual([]);
  });

  it("shows nothing rather than an empty heading", () => {
    expect(celebrationSections([], "week", NOV_3)).toEqual([]);
    expect(celebrationSections([dated(2, 27)], "month", NOV_3)).toEqual([]);
  });

  it("lists every date by month for all, starting at the current month and wrapping the year", () => {
    expect(labels(celebrationSections([...entries, dated(1, 8), dated(10, 31)], "all", NOV_3))).toEqual([
      ["November — this month", ["11/1", "11/3", "11/9", "11/10", "11/28"]],
      ["January", ["1/8"]],
      ["February", ["2/27"]],
      ["October", ["10/31"]],
    ]);
  });

  it("files February 29 by the date a row shows in a year without one", () => {
    const leapling = [dated(2, 29)];
    const march = calendarDate("2027-03-03");
    expect(labels(celebrationSections(leapling, "month", march))).toEqual([["Earlier this month", ["2/29"]]]);
    expect(formatOccurrence(2, 29, march)).toBe("Monday, March 1");
  });

  it("keeps February 29 under February in a leap year", () => {
    const leapYear = calendarDate("2028-02-25");
    expect(labels(celebrationSections([dated(2, 29)], "week", leapYear))).toEqual([["This week", ["2/29"]]]);
    expect(formatOccurrence(2, 29, leapYear)).toBe("Tuesday, February 29");
  });
});
