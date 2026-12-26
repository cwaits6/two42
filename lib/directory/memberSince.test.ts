import { describe, expect, it } from "vitest";
import {
  DATE_IN_FUTURE,
  DAY_NOT_IN_MONTH,
  FILLED_IN,
  formatMonthYear,
  memberDatesByPerson,
  memberSinceErrors,
  memberSinceParts,
  memberSinceRefusal,
  memberSinceStatus,
  memberSinceValue,
  MONTH_YEAR_NEEDED,
  ownHelp,
  leaderHelp,
  sameMemberSince,
  type MemberDates,
} from "./memberSince";

const TODAY = "2026-12-25";
const parts = (month: string, day: string, year: string) => ({ month, day, year });

describe("memberSinceErrors", () => {
  it("accepts no date at all", () => {
    expect(memberSinceErrors(parts("", "", ""), TODAY)).toEqual({});
  });

  it("accepts a month and a year, with or without a day", () => {
    expect(memberSinceErrors(parts("9", "", "2015"), TODAY)).toEqual({});
    expect(memberSinceErrors(parts("9", "30", "2015"), TODAY)).toEqual({});
  });

  it("asks for the month and the year when either is missing, on the missing one", () => {
    expect(memberSinceErrors(parts("", "", "2015"), TODAY)).toEqual({ month: MONTH_YEAR_NEEDED });
    expect(memberSinceErrors(parts("9", "", ""), TODAY)).toEqual({ year: MONTH_YEAR_NEEDED });
    expect(memberSinceErrors(parts("", "4", ""), TODAY)).toEqual({ month: MONTH_YEAR_NEEDED });
  });

  it("treats a year that is not a year from 1900 on as missing", () => {
    expect(memberSinceErrors(parts("9", "", "15"), TODAY)).toEqual({ year: MONTH_YEAR_NEEDED });
    expect(memberSinceErrors(parts("9", "", "20x5"), TODAY)).toEqual({ year: MONTH_YEAR_NEEDED });
    expect(memberSinceErrors(parts("9", "", "1899"), TODAY)).toEqual({ year: MONTH_YEAR_NEEDED });
  });

  it("refuses a day that is not in the month", () => {
    expect(memberSinceErrors(parts("9", "31", "2015"), TODAY)).toEqual({ day: DAY_NOT_IN_MONTH });
    expect(memberSinceErrors(parts("9", "0", "2015"), TODAY)).toEqual({ day: DAY_NOT_IN_MONTH });
    expect(memberSinceErrors(parts("9", "1.5", "2015"), TODAY)).toEqual({ day: DAY_NOT_IN_MONTH });
  });

  it("knows a leap day from a year without one", () => {
    expect(memberSinceErrors(parts("2", "29", "2024"), TODAY)).toEqual({});
    expect(memberSinceErrors(parts("2", "29", "2023"), TODAY)).toEqual({ day: DAY_NOT_IN_MONTH });
  });

  it("refuses a date after the church's today, on the part that is ahead", () => {
    expect(memberSinceErrors(parts("1", "", "2027"), TODAY)).toEqual({ year: DATE_IN_FUTURE });
    expect(memberSinceErrors(parts("12", "", "2026"), "2026-11-30")).toEqual({ month: DATE_IN_FUTURE });
    expect(memberSinceErrors(parts("12", "26", "2026"), TODAY)).toEqual({ day: DATE_IN_FUTURE });
  });

  it("accepts today, and this month without a day", () => {
    expect(memberSinceErrors(parts("12", "25", "2026"), TODAY)).toEqual({});
    expect(memberSinceErrors(parts("12", "", "2026"), "2026-12-01")).toEqual({});
  });

  it("goes by the church's day at a month's edge, not the one after it", () => {
    expect(memberSinceErrors(parts("1", "1", "2027"), "2026-12-31")).toEqual({ year: DATE_IN_FUTURE });
    expect(memberSinceErrors(parts("1", "1", "2027"), "2027-01-01")).toEqual({});
  });
});

describe("memberSinceValue and memberSinceParts", () => {
  it("turns what was typed into the date to save", () => {
    expect(memberSinceValue(parts("9", "", "2015"))).toEqual({ year: 2015, month: 9, day: null });
    expect(memberSinceValue(parts("9", " 4 ", "2015"))).toEqual({ year: 2015, month: 9, day: 4 });
    expect(memberSinceValue(parts("", "", ""))).toBeNull();
  });

  it("fills the inputs from a saved date", () => {
    expect(memberSinceParts({ year: 2015, month: 9, day: null })).toEqual(parts("9", "", "2015"));
    expect(memberSinceParts({ year: 2015, month: 9, day: 4 })).toEqual(parts("9", "4", "2015"));
    expect(memberSinceParts(null)).toEqual(parts("", "", ""));
  });

  it("compares two dates, a missing one included", () => {
    expect(sameMemberSince(null, null)).toBe(true);
    expect(sameMemberSince(null, { year: 2015, month: 9, day: null })).toBe(false);
    expect(sameMemberSince({ year: 2015, month: 9, day: 4 }, { year: 2015, month: 9, day: 4 })).toBe(true);
    expect(sameMemberSince({ year: 2015, month: 9, day: 4 }, { year: 2015, month: 9, day: null })).toBe(false);
  });
});

describe("the words", () => {
  it("shows a month and a year", () => {
    expect(formatMonthYear(2015, 9)).toBe("Sep 2015");
    expect(formatMonthYear(2026, 10)).toBe("Oct 2026");
  });

  it("names the group in each help text", () => {
    expect(ownHelp("Group B")).toBe(
      "When you started coming to Group B, even if that was before two42. Everyone in the group can see it. Choose No date to hide it.",
    );
    expect(leaderHelp("Group B")).toBe("When they started coming to Group B, even if that was before two42.");
  });

  it("maps each refusal of the database to the same message", () => {
    expect(memberSinceRefusal("MS002")).toEqual({ month: MONTH_YEAR_NEEDED });
    expect(memberSinceRefusal("MS003")).toEqual({ day: DAY_NOT_IN_MONTH });
    expect(memberSinceRefusal("MS004")).toEqual({ year: DATE_IN_FUTURE });
    expect(memberSinceRefusal("42501")).toBeNull();
    expect(memberSinceRefusal(undefined)).toBeNull();
  });
});

describe("memberDatesByPerson", () => {
  it("reads a member's row, which carries the date alone", () => {
    const row = { profile_id: "a", since_year: 2015, since_month: 9, since_day: 4, since_origin: null, changed_by: null, joined_year: null, joined_month: null };
    expect(memberDatesByPerson([row])).toEqual({
      a: { since: { year: 2015, month: 9, day: 4 }, origin: null, changedBy: null, joined: null },
    });
  });

  it("reads a leader's row, with a cleared date as no date", () => {
    const row = { profile_id: "a", since_year: null, since_month: null, since_day: null, since_origin: "cleared", changed_by: "b", joined_year: 2026, joined_month: 10 };
    expect(memberDatesByPerson([row])).toEqual({
      a: { since: null, origin: "cleared", changedBy: "b", joined: { year: 2026, month: 10 } },
    });
  });
});

describe("memberSinceStatus", () => {
  const names: Record<string, string> = { lead: "Zoe Sampleton" };
  const nameOf = (id: string) => names[id] ?? null;
  const dates = (overrides: Partial<MemberDates>): MemberDates => ({
    since: { year: 2015, month: 9, day: null },
    origin: "set",
    changedBy: "lead",
    joined: null,
    ...overrides,
  });

  it("names who set the date", () => {
    expect(memberSinceStatus(dates({}), nameOf)).toBe("Set by Zoe Sampleton");
  });

  it("names who cleared it", () => {
    expect(memberSinceStatus(dates({ since: null, origin: "cleared" }), nameOf)).toBe("Cleared by Zoe Sampleton");
  });

  it("says when two42 filled it in", () => {
    expect(memberSinceStatus(dates({ origin: "filled", changedBy: null }), nameOf)).toBe(FILLED_IN);
  });

  it("has no line when nobody ever set or cleared a date", () => {
    expect(memberSinceStatus(undefined, nameOf)).toBeNull();
    expect(memberSinceStatus(dates({ since: null, origin: null, changedBy: null }), nameOf)).toBeNull();
  });

  it("names nobody when that account is gone or the leader cannot see the person's name", () => {
    expect(memberSinceStatus(dates({ changedBy: null }), nameOf)).toBeNull();
    expect(memberSinceStatus(dates({ changedBy: "stranger" }), nameOf)).toBeNull();
    expect(memberSinceStatus(dates({ since: null, origin: "cleared", changedBy: "stranger" }), nameOf)).toBeNull();
  });
});
