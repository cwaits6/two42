import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import minimum from "./minimum.json";
import { minimumAppVersions } from "./minimum";

function parts(version: string): number[] {
  return version.split(".").map(Number);
}

function isAbove(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) {
    if (x[i] !== y[i]) return x[i] > y[i];
  }
  return false;
}

describe("minimum.json", () => {
  it("names both platforms and nothing else, each as x.y.z", () => {
    expect(Object.keys(minimum).sort()).toEqual(["android", "ios"]);
    for (const value of Object.values(minimum)) expect(value).toMatch(/^\d+\.\d+\.\d+$/);
  });

  // A minimum above the current app version would show the update screen to
  // everyone, with no newer version in the store to update to.
  it("is never above the app version being released", () => {
    const config = readFileSync("mobile/app.config.ts", "utf8");
    const released = /version: "(\d+\.\d+\.\d+)", \/\/ x-release-please-version/.exec(config)?.[1];
    expect(released).toBeDefined();
    for (const value of Object.values(minimum)) expect(isAbove(value, released!)).toBe(false);
  });
});

describe("minimumAppVersions", () => {
  it("returns the file's values", () => {
    expect(minimumAppVersions()).toEqual({ ios: minimum.ios, android: minimum.android });
  });

  it("reads a raised minimum", () => {
    expect(minimumAppVersions({ ios: "0.41.0", android: "0.40.2" })).toEqual({ ios: "0.41.0", android: "0.40.2" });
  });

  it("treats a missing or malformed value as no minimum", () => {
    expect(minimumAppVersions({ ios: "1.2", android: 3 })).toEqual({ ios: "0.0.0", android: "0.0.0" });
    expect(minimumAppVersions({ ios: "v1.2.3" })).toEqual({ ios: "0.0.0", android: "0.0.0" });
    expect(minimumAppVersions(null)).toEqual({ ios: "0.0.0", android: "0.0.0" });
  });
});
