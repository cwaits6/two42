import { describe, expect, it } from "vitest";
import {
  TELL_GROUP_LABEL,
  tellGroupHelp,
  tellGroupShown,
  tellGroupStartsOn,
} from "@/lib/events/tellGroup";

describe("tellGroupStartsOn", () => {
  it("starts on for a one-time event, whatever How often last held", () => {
    expect(tellGroupStartsOn({ repeats: false, frequency: null })).toBe(true);
    expect(tellGroupStartsOn({ repeats: false, frequency: "weekly" })).toBe(true);
  });

  it.each([
    ["daily", false],
    ["weekly", false],
    ["monthly", true],
    ["yearly", true],
  ])("starts %s events %s", (frequency, on) => {
    expect(tellGroupStartsOn({ repeats: true, frequency })).toBe(on);
    expect(tellGroupStartsOn({ repeats: true, frequency, interval: 1 })).toBe(on);
  });

  it("counts every 2 weeks, and every 8 days, as less often than weekly", () => {
    expect(tellGroupStartsOn({ repeats: true, frequency: "weekly", interval: 2 })).toBe(true);
    expect(tellGroupStartsOn({ repeats: true, frequency: "daily", interval: 7 })).toBe(false);
    expect(tellGroupStartsOn({ repeats: true, frequency: "daily", interval: 8 })).toBe(true);
  });
});

describe("tellGroupShown", () => {
  it("follows the starting value until the person touches the switch", () => {
    expect(tellGroupShown({ choice: null, startsOn: true, startPassed: false })).toEqual({ on: true, disabled: false });
    expect(tellGroupShown({ choice: null, startsOn: false, startPassed: false })).toEqual({ on: false, disabled: false });
  });

  it("keeps the person's choice whatever the starting value becomes", () => {
    expect(tellGroupShown({ choice: true, startsOn: false, startPassed: false }).on).toBe(true);
    expect(tellGroupShown({ choice: false, startsOn: true, startPassed: false }).on).toBe(false);
  });

  it("is off and can't be used once the start has passed, and comes back when it moves", () => {
    expect(tellGroupShown({ choice: true, startsOn: true, startPassed: true })).toEqual({ on: false, disabled: true });
    expect(tellGroupShown({ choice: true, startsOn: false, startPassed: false })).toEqual({ on: true, disabled: false });
    expect(tellGroupShown({ choice: null, startsOn: true, startPassed: false })).toEqual({ on: true, disabled: false });
  });
});

describe("the copy", () => {
  it("names the switch and says what each state does", () => {
    expect(TELL_GROUP_LABEL).toBe("Tell the group");
    expect(tellGroupHelp({ on: true, disabled: false }, "Young families")).toBe(
      "Members of Young families get one notification or email about this event.",
    );
    expect(tellGroupHelp({ on: false, disabled: false }, "Young families")).toBe("Nobody is told about this event.");
    expect(tellGroupHelp({ on: false, disabled: true }, "Young families")).toBe(
      "This event has already started, so nobody is told.",
    );
  });
});
