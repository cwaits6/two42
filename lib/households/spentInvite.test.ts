import { describe, expect, it } from "vitest";
import { isSpentInvite, type SetupRequest } from "./spentInvite";

const NOW = new Date("2026-12-27T12:00:00Z");
const request = (over: Partial<SetupRequest> = {}): SetupRequest => ({
  status: "approved",
  signup_token: "tok",
  token_expires_at: "2026-12-26T12:00:00Z",
  ...over,
});

describe("isSpentInvite", () => {
  it("is an invite whose only setup link ran out unused", () => {
    expect(isSpentInvite([request()], NOW)).toBe(true);
    expect(isSpentInvite([request(), request({ status: "denied" })], NOW)).toBe(true);
  });

  it.each([
    ["nobody has asked for access", []],
    ["the setup link still works", [request({ token_expires_at: "2026-12-28T12:00:00Z" })]],
    ["the setup link has no end", [request({ token_expires_at: null })]],
    ["the setup link was used", [request({ signup_token: null })]],
    ["a request waits for a church admin", [request(), request({ status: "pending", signup_token: null })]],
    ["the only request was declined", [request({ status: "denied" })]],
  ])("isn't one where %s", (_case, requests) => {
    expect(isSpentInvite(requests, NOW)).toBe(false);
  });
});
