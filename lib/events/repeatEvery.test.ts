import { describe, expect, it } from "vitest";

import { EVERY_ERROR, EVERY_LABEL, EVERY_START, everyNumber, repeatsLine } from "./repeatEvery";

describe("the Every field", () => {
  it("has its label, its error and its starting number", () => {
    expect(EVERY_LABEL).toBe("Every");
    expect(EVERY_ERROR).toBe("Enter a number from 1 to 12.");
    expect(EVERY_START).toBe("1");
  });

  it.each([
    ["1", 1],
    ["2", 2],
    ["12", 12],
    [" 2 ", 2],
    ["02", 2],
  ])("reads %j as %i", (text, value) => {
    expect(everyNumber(text)).toBe(value);
  });

  it.each(["", " ", "0", "13", "1.5", "-1", "2x", "1e1", "100"])("refuses %j", (text) => {
    expect(everyNumber(text)).toBeNull();
  });
});

describe("repeatsLine", () => {
  it.each([
    ["daily", 1, "Repeats daily"],
    ["daily", 3, "Repeats every 3 days"],
    ["weekly", 1, "Repeats weekly"],
    ["weekly", 2, "Repeats every 2 weeks"],
    ["monthly", 1, "Repeats monthly"],
    ["monthly", 3, "Repeats every 3 months"],
    ["yearly", 1, "Repeats yearly"],
    ["yearly", 2, "Repeats every 2 years"],
  ])("says %s at %i as %j", (frequency, interval, line) => {
    expect(repeatsLine(frequency, interval)).toBe(line);
  });

  it("names a stored number above 12", () => {
    expect(repeatsLine("weekly", 26)).toBe("Repeats every 26 weeks");
  });

  it.each([0, -2, null, undefined])("reads a stored %j as 1", (interval) => {
    expect(repeatsLine("weekly", interval)).toBe("Repeats weekly");
  });

  it("has no words for a frequency it doesn't know", () => {
    expect(repeatsLine("hourly", 2)).toBeNull();
  });
});
