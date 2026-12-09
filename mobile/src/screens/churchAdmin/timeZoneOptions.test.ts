import { DateTime } from "luxon";

import { timeZoneLabel } from "@/shared/timeZones";

import { IANA_TIME_ZONES } from "./timeZoneList";
import { filterTimeZones, timeZoneOptions } from "./timeZoneOptions";

const now = DateTime.fromISO("2026-07-01T12:00:00Z");

describe("time zone options", () => {
  it("lists the US zones first in the web's order and words, then the rest", () => {
    const options = timeZoneOptions("America/Chicago", now);
    expect(options.slice(0, 7).map((o) => o.label)).toEqual([
      "Eastern Time (New York)",
      "Central Time (Chicago)",
      "Mountain Time (Denver)",
      "Arizona Time (Phoenix)",
      "Pacific Time (Los Angeles)",
      "Alaska Time (Anchorage)",
      "Hawaii Time (Honolulu)",
    ]);
    expect(options.find((o) => o.value === "Europe/London")?.label).toBe("London, Europe (UTC+01:00)");
    expect(options.filter((o) => o.value === "America/Chicago")).toHaveLength(1);
  });

  it("keeps a church's zone listed when the list lacks it", () => {
    expect(timeZoneOptions("Mars/Olympus", now)[0]).toEqual({ value: "Mars/Olympus", label: "Mars/Olympus" });
  });

  it("falls back to the written list where Intl can't list zones", () => {
    const intl = Intl as { supportedValuesOf?: unknown };
    const real = intl.supportedValuesOf;
    intl.supportedValuesOf = undefined;
    try {
      const values = timeZoneOptions("America/Chicago", now).map((o) => o.value);
      expect(values).toContain("Europe/London");
      expect(values).toContain("UTC");
      expect(values.length).toBe(new Set([...values, ...IANA_TIME_ZONES]).size);
    } finally {
      intl.supportedValuesOf = real;
    }
  });

  it("holds only zones this runtime can show", () => {
    for (const zone of IANA_TIME_ZONES) expect(timeZoneLabel(zone, now)).not.toBe("");
  });

  it("finds a zone by any word of its label or id", () => {
    const options = timeZoneOptions("America/Chicago", now);
    expect(filterTimeZones(options, "london").map((o) => o.value)).toEqual(["Europe/London"]);
    expect(filterTimeZones(options, "central chicago").map((o) => o.value)).toEqual(["America/Chicago"]);
    expect(filterTimeZones(options, "America/New_York").map((o) => o.value)).toEqual(["America/New_York"]);
    expect(filterTimeZones(options, "new york").map((o) => o.value)).toEqual(["America/New_York"]);
    expect(filterTimeZones(options, "  ")).toHaveLength(options.length);
  });
});
