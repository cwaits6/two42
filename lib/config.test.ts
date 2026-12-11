import { describe, expect, it } from "vitest";
import { DEFAULT_SUPPORT_EMAIL, supportEmail } from "@/lib/config";

describe("supportEmail", () => {
  it("defaults when unset or blank", () => {
    expect(DEFAULT_SUPPORT_EMAIL).toBe("hello@two42.io");
    expect(supportEmail({})).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(supportEmail({ SUPPORT_EMAIL: "   " })).toBe(DEFAULT_SUPPORT_EMAIL);
  });

  it("uses a plain address, trimmed", () => {
    expect(supportEmail({ SUPPORT_EMAIL: "help@example.org" })).toBe("help@example.org");
    expect(supportEmail({ SUPPORT_EMAIL: " office+two42@grace-church.example.org\n" })).toBe(
      "office+two42@grace-church.example.org"
    );
  });

  it("falls back to the default for anything but a plain address", () => {
    for (const bad of [
      "Help <help@example.org>",
      "help@example.org?subject=Hi",
      "help@example.org&cc=other@example.org",
      "help@example.org,other@example.org",
      "help@example.org\nBcc: other@example.org",
      "help @example.org",
      "help%40example.org",
      "help@localhost",
      "mailto:help@example.org",
      "help",
      `${"a".repeat(250)}@example.org`,
    ]) {
      expect(supportEmail({ SUPPORT_EMAIL: bad }), bad).toBe(DEFAULT_SUPPORT_EMAIL);
    }
  });
});
