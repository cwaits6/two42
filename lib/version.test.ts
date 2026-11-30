import { describe, expect, it } from "vitest";
import { formatVersion } from "./version";

const sha = "abc1234def5678abc1234def5678abc1234def56";

describe("formatVersion", () => {
  it("shows the release on a production build", () => {
    expect(formatVersion({ version: "0.34.0", channel: "production", commit: sha })).toBe("v0.34.0");
  });

  it("adds the short commit on a staging build", () => {
    expect(formatVersion({ version: "0.34.0", channel: "staging", commit: sha })).toBe("v0.34.0+abc1234");
  });

  it("shows the release alone on a staging build with no commit", () => {
    expect(formatVersion({ version: "0.34.0", channel: "staging" })).toBe("v0.34.0");
  });

  it("shows dev when no deploy workflow set a channel", () => {
    expect(formatVersion({ version: "0.34.0" })).toBe("dev");
    expect(formatVersion({ version: "0.34.0", channel: "preview", commit: sha })).toBe("dev");
  });
});
