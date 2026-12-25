import { describe, expect, it } from "vitest";
import { compareVersions, newestStable, parseVersion, satisfies, satisfiesCargo } from "./versions.mjs";

describe("versions", () => {
  it("reads stable versions only", () => {
    expect(parseVersion("10.17.0")).toEqual([10, 17, 0]);
    expect(parseVersion("27")).toEqual([27, 0, 0]);
    expect(parseVersion("7.1.0-beta")).toBeNull();
    expect(parseVersion("0.31.0+sqlite")).toBeNull();
    expect(parseVersion("latest")).toBeNull();
  });

  it("compares by number, not by text", () => {
    expect(compareVersions("0.303.0", "0.99.0")).toBe(1);
    expect(compareVersions("1.9.0", "1.10.0")).toBe(-1);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
    expect(() => compareVersions("2.0.0-rc.1", "2.0.0")).toThrow(/not a stable version/);
  });

  it("picks the newest stable version and skips prereleases", () => {
    expect(newestStable(["9.39.5", "10.17.0", "10.0.0-rc.2", "11.0.0-alpha.1"])).toBe("10.17.0");
    expect(newestStable(["1.0.0-rc.1"])).toBeNull();
  });

  it.each([
    ["9.7.0", "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7", true],
    ["9.6.0", "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7", false],
    ["10.17.0", "^3 || ^4 || ^5 || ^6 || ^7 || ^8 || ^9.7", false],
    ["10.17.0", "^8.57.0 || ^9.0.0 || ^10.0.0", true],
    ["6.0.3", ">=4.8.4 <6.1.0", true],
    ["7.1.2", ">=4.8.4 <6.1.0", false],
    ["7.1.2", ">= 4.8.4 < 8.0.0", true],
    ["11.21.3", "<12.0.0", true],
    ["12.0.0", "<12.0.0", false],
    ["26.4.1", "26.x", true],
    ["27.0.0", "26.x", false],
    ["1.9.3", "~1.9.0", true],
    ["1.10.0", "~1.9.0", false],
    ["0.2.9", "^0.2.3", true],
    ["0.3.0", "^0.2.3", false],
    ["0.0.4", "^0.0.3", false],
    ["0.9.0", "^0", true],
    ["2.0.0", "1.2.3", false],
    ["1.2.3", "=1.2.3", true],
    ["3.0.0", "<=2", false],
    ["2.9.9", "<=2", true],
    ["3.0.0", ">2", true],
    ["2.5.0", ">2", false],
    ["5.0.0", "*", true],
  ])("%s in npm range %s: %s", (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected);
  });

  it.each([
    ["0.41.1", "^0.41", true],
    ["0.42.0", "^0.41", false],
    ["0.37.0", "0.37", true],
    ["0.38.0", "0.37", false],
    ["0.37.0", "<0.38.0", true],
    ["1.4.0", ">=1.2, <1.5", true],
    ["1.5.0", ">=1.2, <1.5", false],
    ["1.9.0", "1.*", true],
    ["0.37.2", "=0.37.0", false],
  ])("%s meets Cargo requirement %s: %s", (version, requirement, expected) => {
    expect(satisfiesCargo(version, requirement)).toBe(expected);
  });

  it("throws on a range form it does not know, so a watcher cannot guess", () => {
    expect(() => satisfies("1.0.0", "1.0.0 - 2.0.0")).toThrow(/not a known form/);
    expect(() => satisfies("1.0.0", ">=1.0.0-rc.1")).toThrow(/not a known form/);
    expect(() => satisfies("1.0.0", "workspace:*")).toThrow(/not a known form/);
    expect(() => satisfiesCargo("1.0.0", ">=1.0, ")).toThrow(/Cannot read/);
  });
});
