import { describe, expect, it } from "vitest";
import {
  compareVersions,
  generalReleases,
  latestRelease,
  newerRelease,
  parseRelease,
} from "./rock-release-watch.mjs";

// Entries as Rock's release list returns them, cut to the fields read. Rock 16
// and earlier are numbered 1.N there.
const entry = (SemanticVersion, RequiresEarlyAccess, more = {}) => ({
  SemanticVersion,
  Version: `v${SemanticVersion}`,
  ReleaseDate: "2026-11-30T00:00:00",
  RequiresEarlyAccess,
  RequiresVersion: "17.6.0",
  IsProduction: true,
  IsBeta: false,
  IsAlpha: false,
  IsTest: false,
  ...more,
});
const RELEASES = [
  entry("1.16.13", false),
  entry("18.4.0", false),
  entry("19.9.0", true),
  entry("18.9.0", false),
  entry("19.1.0", true),
  entry("18.8.0", false),
];

// Version names in no order, some of them not releases.
const TAGS = [
  "rr-v1.0",
  "19.3.4",
  "21.0.2-pre",
  "19.10.0",
  "20.0.12-alpha",
  "20.0.12.1-ns",
  "19.9.0",
  "rm-1.2.1.0",
  "1.17.0.33",
  "release-0.0",
  "19.0.0-beta2",
];

describe("parseRelease", () => {
  it("parses plain numeric versions of any length", () => {
    expect(parseRelease("19.3.4")).toEqual([19, 3, 4]);
    expect(parseRelease("1.17.0.33")).toEqual([1, 17, 0, 33]);
    expect(parseRelease(" 19.3.4\n")).toEqual([19, 3, 4]);
  });

  it("rejects pre-releases and tags that are not versions", () => {
    for (const tag of ["20.0.12-alpha", "20.0.12.1-ns", "21.0.2-pre", "19.0.0-beta2", "1.0.13a", "rr-v1.0", "rm-1.2.1.0", "release-0.0", "19", ""]) {
      expect(parseRelease(tag)).toBeNull();
    }
  });
});

describe("compareVersions", () => {
  it("compares numerically, not as text", () => {
    expect(compareVersions([19, 10, 0], [19, 9, 0])).toBe(1);
    expect(compareVersions([1, 17, 0, 33], [19, 3, 4])).toBe(-1);
  });

  it("treats missing parts as zero", () => {
    expect(compareVersions([19, 3], [19, 3, 0])).toBe(0);
    expect(compareVersions([19, 3, 0, 1], [19, 3])).toBe(1);
  });
});

describe("latestRelease", () => {
  it("picks the newest release and skips pre-releases", () => {
    expect(latestRelease(TAGS)).toBe("19.10.0");
  });

  it("returns null when no tag is a release", () => {
    expect(latestRelease(["20.0.12-alpha", "rr-v1.0"])).toBeNull();
  });
});

describe("newerRelease", () => {
  it("returns the newer release when the pin is behind", () => {
    expect(newerRelease("19.3.4", TAGS)).toBe("19.10.0");
  });

  it("returns null when the pin is the latest release", () => {
    expect(newerRelease("19.10.0\n", TAGS)).toBeNull();
  });

  it("ignores a newer pre-release", () => {
    expect(newerRelease("19.10.0", ["19.10.0", "19.11.0-beta"])).toBeNull();
  });

  it("refuses a pin that is not a release version", () => {
    expect(() => newerRelease("19.3.4-beta", TAGS)).toThrow();
  });

  it("refuses a tag list with no release", () => {
    expect(() => newerRelease("19.3.4", ["rr-v1.0"])).toThrow();
  });
});

describe("generalReleases", () => {
  it("keeps the releases every church can install and skips Early Access", () => {
    expect(generalReleases(RELEASES)).toEqual(["1.16.13", "18.4.0", "18.9.0", "18.8.0"]);
  });

  it("does not count an entry that doesn't say whether it needs Early Access", () => {
    const unmarked = entry("20.1.0", false);
    delete unmarked.RequiresEarlyAccess;
    expect(generalReleases([unmarked, entry("20.2.0", null), entry("20.3.0", "false")])).toEqual([]);
  });

  it("skips entries that are not production releases or carry no version", () => {
    expect(generalReleases([entry("20.1.0", false, { IsProduction: false }), entry("", false), entry("20.1.0-beta", false), null])).toEqual([]);
  });

  it("refuses a reply that is not a list", () => {
    expect(() => generalReleases({ Message: "No HTTP resource was found" })).toThrow();
  });
});

describe("newerRelease over Rock's release list", () => {
  it("names the newest general release, not a newer Early Access one", () => {
    expect(newerRelease("18.4.1", generalReleases(RELEASES))).toBe("18.9.0");
  });

  it("returns null on the newest general release while only Early Access is newer", () => {
    expect(newerRelease("18.9.0", generalReleases(RELEASES))).toBeNull();
  });

  it("does not take the list's 18.4.0 as newer than an installed 18.4.1", () => {
    expect(newerRelease("18.4.1", generalReleases([entry("18.4.0", false), entry("19.9.0", true)]))).toBeNull();
  });

  it("refuses a list with no general release", () => {
    expect(() => newerRelease("18.4.1", generalReleases([]))).toThrow();
    expect(() => newerRelease("18.4.1", generalReleases([entry("19.9.0", true)]))).toThrow();
  });
});
