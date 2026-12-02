import { describe, expect, it } from "vitest";
import {
  compareVersions,
  latestRelease,
  newerRelease,
  parseRelease,
} from "./rock-release-watch.mjs";

// Shapes taken from the SparkDevNetwork/Rock tag list, in its non-version order.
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
