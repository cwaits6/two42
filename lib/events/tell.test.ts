import { describe, expect, it } from "vitest";
import { needsQuestion, noteTooLong, tellCheck } from "@/lib/events/tell";

const before = { start_time: "2027-01-10T18:00:00+00:00", end_time: null, location: "Hall" };

describe("needsQuestion", () => {
  it.each([
    [{}, false],
    [{ start_time: "2027-01-10T18:00:00.000Z", end_time: null, location: " Hall " }, false],
    [{ start_time: "2027-01-10T19:00:00.000Z" }, true],
    [{ end_time: "2027-01-10T19:00:00.000Z" }, true],
    [{ location: null }, true],
  ])("%j: %s", (after, asks) => expect(needsQuestion(before, after)).toBe(asks));

  it("takes no location and an empty one as the same", () => {
    expect(needsQuestion({ ...before, location: "" }, { location: null })).toBe(false);
  });
});

describe("noteTooLong", () => {
  it("counts characters as the database does, and only while people are told", () => {
    expect(noteTooLong({ isOn: true, note: "🎄".repeat(500) })).toBe(false);
    expect(noteTooLong({ isOn: true, note: `${"a".repeat(500)}  ` })).toBe(false);
    expect(noteTooLong({ isOn: true, note: "a".repeat(501) })).toBe(true);
    expect(noteTooLong({ isOn: false, note: "a".repeat(501) })).toBe(false);
  });
});

it("asks when the check says anything it does not know", () => {
  expect([tellCheck("none"), tellCheck("nobody"), tellCheck("ask"), tellCheck(null)]).toEqual(["none", "nobody", "ask", "ask"]);
});
