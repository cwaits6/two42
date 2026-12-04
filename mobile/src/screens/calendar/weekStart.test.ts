import { deviceWeekStart, firstDayOfWeek } from "./weekStart";

describe("firstDayOfWeek", () => {
  it("reads the device calendar's first weekday, where 1 is Sunday", () => {
    expect(firstDayOfWeek(1, "en-US")).toBe(0);
    expect(firstDayOfWeek(2, "en-US")).toBe(1);
    expect(firstDayOfWeek(7, "en-US")).toBe(6);
  });

  it("falls back to the language's usual first day when the device gives none", () => {
    expect(firstDayOfWeek(null, "en-US")).toBe(0);
    expect(firstDayOfWeek(undefined, undefined)).toBe(0);
    expect(firstDayOfWeek(0, "en-US")).toBe(0);
    expect(firstDayOfWeek(8, "en-US")).toBe(0);
  });
});

describe("deviceWeekStart", () => {
  it("uses the phone's first calendar", () => {
    const device = { calendars: () => [{ firstWeekday: 2 }], locales: () => [{ languageTag: "en-GB" }] };
    expect(deviceWeekStart(device)).toBe(1);
  });

  it("starts on Sunday when the device can't be asked", () => {
    const device = {
      calendars: () => {
        throw new Error("no native module");
      },
      locales: () => [],
    };
    expect(deviceWeekStart(device)).toBe(0);
  });
});
