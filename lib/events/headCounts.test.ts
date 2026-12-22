import { describe, expect, it } from "vitest";
import {
  asksWithGoing,
  childcareTotalLine,
  countArgs,
  countErrors,
  countRefusal,
  countsFor,
  countsLines,
  goingOnceSaved,
  householdEntries,
  includesOthersLine,
  settledCounts,
  shownCounts,
  type AnswerCounts,
  type CountsRow,
  type HeadCountSettings,
} from "./headCounts";

const ASKS: HeadCountSettings = { ask_head_counts: true, allow_others: true, others_limit: 2, ask_childcare: true };
const counts = (others_adults: number, others_kids: number, childcare_kids: number): AnswerCounts => ({
  others_adults,
  others_kids,
  childcare_kids,
});

describe("asksWithGoing", () => {
  it("is true for others or childcare, and false for head counts alone", () => {
    expect(asksWithGoing({ ...ASKS, ask_childcare: false })).toBe(true);
    expect(asksWithGoing({ ...ASKS, allow_others: false })).toBe(true);
    expect(asksWithGoing({ ...ASKS, allow_others: false, ask_childcare: false })).toBe(false);
  });

  it("is false when head counts are off, whatever is stored under them", () => {
    expect(asksWithGoing({ ...ASKS, ask_head_counts: false })).toBe(false);
  });
});

describe("the count lines", () => {
  it("use the singular for one", () => {
    expect(countsLines(counts(1, 1, 1))).toEqual(["Others coming: 1 adult, 1 kid", "Childcare: 1 kid"]);
    expect(includesOthersLine(1)).toBe("Includes 1 other coming");
    expect(includesOthersLine(3)).toBe("Includes 3 others coming");
    expect(childcareTotalLine(1)).toBe("1 kid needs childcare");
    expect(childcareTotalLine(4)).toBe("4 kids need childcare");
  });

  it("leave out what is none", () => {
    expect(countsLines(counts(1, 0, 0))).toEqual(["Others coming: 1 adult"]);
    expect(countsLines(counts(0, 2, 0))).toEqual(["Others coming: 2 kids"]);
    expect(countsLines(counts(0, 0, 2))).toEqual(["Childcare: 2 kids"]);
    expect(countsLines(counts(0, 0, 0))).toEqual([]);
  });
});

describe("countErrors", () => {
  it("stops more others than the limit, adults and kids together", () => {
    expect(countErrors(counts(1, 1, 0), counts(0, 0, 0), ASKS, 0)).toEqual({});
    expect(countErrors(counts(2, 1, 0), counts(0, 0, 0), ASKS, 0)).toEqual({ others: "You can bring up to 2 others." });
    expect(countErrors(counts(2, 0, 0), counts(0, 0, 0), { ...ASKS, others_limit: 1 }, 0)).toEqual({
      others: "You can bring up to 1 other.",
    });
  });

  it("lets a number saved above a limit lowered since stay or go down", () => {
    expect(countErrors(counts(3, 1, 0), counts(3, 1, 0), ASKS, 0)).toEqual({});
    expect(countErrors(counts(2, 1, 0), counts(3, 1, 0), ASKS, 0)).toEqual({});
    expect(countErrors(counts(4, 1, 0), counts(3, 1, 0), ASKS, 0)).toHaveProperty("others");
  });

  it("stops childcare for more kids than are coming, others included", () => {
    expect(countErrors(counts(0, 0, 2), counts(0, 0, 0), ASKS, 1)).toEqual({ childcare: "Enter no more kids than are coming." });
    expect(countErrors(counts(0, 1, 2), counts(0, 0, 0), ASKS, 1)).toEqual({});
  });

  it("checks nothing the event does not ask for", () => {
    const off = { ...ASKS, allow_others: false, ask_childcare: false };
    expect(countErrors(counts(5, 0, 9), counts(0, 0, 0), off, 0)).toEqual({});
  });
});

describe("what is shown and saved", () => {
  it("hides what a setting turned off, and caps childcare at the kids still counted", () => {
    expect(shownCounts(counts(1, 1, 2), { ...ASKS, allow_others: false }, 1)).toEqual(counts(0, 0, 1));
    expect(shownCounts(counts(1, 1, 2), { ...ASKS, ask_childcare: false }, 1)).toEqual(counts(1, 1, 0));
  });

  it("sends only what the event asks for", () => {
    expect(countArgs(counts(1, 0, 2), ASKS)).toEqual({ _others_adults: 1, _others_kids: 0, _childcare_kids: 2 });
    expect(countArgs(counts(1, 0, 2), { ...ASKS, allow_others: false })).toEqual({ _childcare_kids: 2 });
  });

  it("drops with the household's answers as the database does", () => {
    expect(settledCounts(counts(1, 0, 2), 2, 1)).toEqual(counts(1, 0, 1));
    expect(settledCounts(counts(1, 0, 2), 0, 0)).toEqual(counts(0, 0, 0));
  });

  it("counts who is going once an answer is saved for the people chosen", () => {
    const statuses = { henry: "yes", chloe: null, kit: "yes", kim: "no" };
    expect(goingOnceSaved(statuses, ["kit", "kim"])).toEqual({ going: 2, kids: 1 });
    expect(goingOnceSaved(statuses, ["kit", "kim"], ["chloe", "kim"], "yes")).toEqual({ going: 4, kids: 2 });
    expect(goingOnceSaved(statuses, ["kit", "kim"], ["kit"], "no")).toEqual({ going: 1, kids: 0 });
  });

  it("names the two refusals and no other failure", () => {
    expect(countRefusal("HC001", ASKS)).toBe("You can bring up to 2 others.");
    expect(countRefusal("HC002", ASKS)).toBe("Enter no more kids than are coming.");
    expect(countRefusal("42501", ASKS)).toBeNull();
    expect(countRefusal(undefined, ASKS)).toBeNull();
  });
});

describe("householdEntries", () => {
  const home: CountsRow = { family_id: "f1", profile_id: null, ...counts(1, 0, 1) };
  const own: CountsRow = { family_id: null, profile_id: "sol", ...counts(0, 1, 0) };

  it("puts a household's people together with its set, and gives a person with none their own", () => {
    const going = [
      { id: "henry", family_id: "f1" },
      { id: "sol", family_id: null },
      { id: "chloe", family_id: "f1" },
      { id: "sid", family_id: null },
    ];
    expect(householdEntries(going, [own, home])).toEqual([
      { key: "f1", people: [going[0], going[2]], counts: home },
      { key: "sol", people: [going[1]], counts: own },
      { key: "sid", people: [going[3]], counts: null },
    ]);
  });

  it("finds a member's own set by household, or by person when they have none", () => {
    expect(countsFor([own, home], "henry", "f1")).toBe(home);
    expect(countsFor([own, home], "sol", null)).toBe(own);
    expect(countsFor([home], "sid", null)).toBeNull();
  });
});
