import { describe, expect, it } from "vitest";
import { testFlightLink } from "./testFlight";

describe("testFlightLink", () => {
  it("has no link when the invitation isn't set", () => {
    expect(testFlightLink(undefined)).toBeNull();
    expect(testFlightLink("  ")).toBeNull();
  });

  it("keeps a join address on testflight.apple.com, without a query", () => {
    expect(testFlightLink(" https://testflight.apple.com/join/AbC123?x=1#y ")).toBe(
      "https://testflight.apple.com/join/AbC123",
    );
  });

  it.each([
    "http://testflight.apple.com/join/AbC123",
    "https://testflight.apple.com/",
    "https://testflight.apple.com/join/",
    "https://testflight.apple.com:8443/join/AbC123",
    "https://testflight.apple.com.example.test/join/AbC123",
    "https://example.test/join/AbC123",
    "javascript:alert(1)",
    "not a link",
  ])("drops %s", (value) => {
    expect(testFlightLink(value)).toBeNull();
  });
});
