import { addressLines, dayHeading, greeting, monthDay, shortDate } from "./format";

const ZONE = "America/New_York";
const NOW = new Date("2026-11-25T15:00:00Z");

describe("format", () => {
  it("greets by the hour", () => {
    expect(greeting(new Date(2026, 0, 1, 8))).toBe("Good morning");
    expect(greeting(new Date(2026, 0, 1, 13))).toBe("Good afternoon");
    expect(greeting(new Date(2026, 0, 1, 19))).toBe("Good evening");
  });

  it("names today and tomorrow in the church's zone", () => {
    expect(dayHeading("2026-11-26T00:30:00Z", ZONE, NOW)).toBe("Today · Wed, Nov 25");
    expect(dayHeading("2026-11-26T15:00:00Z", ZONE, NOW)).toBe("Tomorrow · Thu, Nov 26");
    expect(dayHeading("2026-11-29T15:00:00Z", ZONE, NOW)).toBe("Sun, Nov 29");
  });

  it("adds the year only to another year's date", () => {
    expect(shortDate("2026-11-22T15:00:00Z", ZONE, NOW)).toBe("Nov 22");
    expect(shortDate("2025-11-22T15:00:00Z", ZONE, NOW)).toBe("Nov 22, 2025");
  });

  it("writes a month and day, and nothing for half a date", () => {
    expect(monthDay(3, 14)).toBe("March 14");
    expect(monthDay(3, null)).toBe("");
  });

  it("writes an address on two lines, skipping what is missing", () => {
    expect(
      addressLines({ address_line1: "101 Example Street", city: "Springfield", state: "IL", postal_code: "62701" }),
    ).toBe("101 Example Street\nSpringfield, IL 62701");
    expect(addressLines({ address_line1: null, city: null, state: null, postal_code: null })).toBe("");
  });
});
