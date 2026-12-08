import { describe, expect, it } from "vitest";
import {
  CODE_TTL_MS,
  DEFAULT_APP_PATH,
  codeKey,
  loginPath,
  openCode,
  safeAppPath,
  sealCode,
  type AppSignInClaims,
} from "@/lib/auth/appSignIn";

const KEY = codeKey("sb_secret_test");
const NOW = 1_800_000_000_000;
const CLAIMS: AppSignInClaims = {
  sub: "11111111-1111-4111-8111-111111111111",
  email: "member@example.test",
  tokenHash: "hashed-one-time-token",
  next: "/g/abc/settings",
  iat: NOW,
};

describe("app sign-in codes", () => {
  it("opens a code this server sealed, with its claims", () => {
    expect(openCode(sealCode(CLAIMS, KEY), KEY, NOW + 1_000)).toEqual(CLAIMS);
  });

  it("keeps the one-time token out of the code's text", () => {
    const code = sealCode(CLAIMS, KEY);
    expect(code).not.toContain(CLAIMS.tokenHash);
    expect(Buffer.from(code, "base64url").toString("latin1")).not.toContain(CLAIMS.tokenHash);
  });

  it("works for under a minute", () => {
    const code = sealCode(CLAIMS, KEY);
    expect(openCode(code, KEY, NOW + CODE_TTL_MS - 1)).not.toBeNull();
    expect(openCode(code, KEY, NOW + CODE_TTL_MS)).toBeNull();
    expect(CODE_TTL_MS).toBeLessThanOrEqual(60_000);
  });

  it("refuses a code dated ahead of the clock", () => {
    expect(openCode(sealCode(CLAIMS, KEY), KEY, NOW - 60_000)).toBeNull();
  });

  it("refuses a code sealed with another key", () => {
    expect(openCode(sealCode(CLAIMS, codeKey("other")), KEY, NOW)).toBeNull();
  });

  it("refuses a changed code", () => {
    const raw = Buffer.from(sealCode(CLAIMS, KEY), "base64url");
    raw[raw.length - 20] ^= 1;
    expect(openCode(raw.toString("base64url"), KEY, NOW)).toBeNull();
  });

  it.each([undefined, null, 42, "", "not a code!", "abc", "A".repeat(4000)])("refuses %s", (code) => {
    expect(openCode(code, KEY, NOW)).toBeNull();
  });

  it("checks the path again when opening", () => {
    const code = sealCode({ ...CLAIMS, next: "//evil.example" }, KEY);
    expect(openCode(code, KEY, NOW)?.next).toBe(DEFAULT_APP_PATH);
  });
});

describe("safeAppPath", () => {
  it.each([
    ["/admin", "/admin"],
    ["/g/abc/settings?tab=1#top", "/g/abc/settings?tab=1#top"],
    ["/privacy", "/privacy"],
    // Encoded slashes stay a path on this host.
    ["/%2F%2Fevil.example", "/%2F%2Fevil.example"],
  ])("keeps %s", (raw, expected) => {
    expect(safeAppPath(raw)).toBe(expected);
  });

  it.each([
    "https://evil.example/",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "\t//evil.example",
    "/\t/evil.example",
    "evil.example",
    "",
    null,
    123,
    "/login",
    "/login?from=app#abc",
  ])("refuses %s", (raw) => {
    expect(safeAppPath(raw)).toBe(DEFAULT_APP_PATH);
  });
});

describe("loginPath", () => {
  it("returns to the page after signing in", () => {
    expect(loginPath("/g/abc/settings?x=1")).toBe("/login?redirect=%2Fg%2Fabc%2Fsettings%3Fx%3D1");
  });

  it("is the plain sign-in page without one", () => {
    expect(loginPath(null)).toBe("/login");
    expect(loginPath(DEFAULT_APP_PATH)).toBe("/login");
  });
});
