import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return { siteConfig: { ...actual.siteConfig, url: "https://two42.io" } };
});
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { servingUnsubscribe, verifyUnsubscribeToken } = await import("@/lib/serving/unsubscribe");
const { createServingToken, verifyServingToken } = await import("@/lib/serving/links");
const { createUnsubscribeToken, UNSUBSCRIBE_TTL_DAYS } = await import(
  "@/supabase/functions/_shared/serving-unsubscribe"
);

const SECRET = "test-secret";
const NOW = new Date("2026-12-10T12:00:00Z");
const nowSeconds = Math.floor(NOW.getTime() / 1000);
const WHO = { profileId: "profile-1", orgId: "org-1" };

function signed(payload: unknown, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", secret).update(body).digest("base64url")}`;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("SERVING_LINK_SECRET", SECRET);
  logError.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("verifyUnsubscribeToken", () => {
  it("reads the person and the org from a token the shared module minted", async () => {
    const token = await createUnsubscribeToken(WHO, SECRET, nowSeconds + 60);
    expect(verifyUnsubscribeToken(token)).toEqual({
      v: 1,
      a: "unsub",
      p: "profile-1",
      o: "org-1",
      exp: nowSeconds + 60,
    });
  });

  it("refuses a token whose signature was changed", async () => {
    const token = await createUnsubscribeToken(WHO, SECRET, nowSeconds + 60);
    const last = token.at(-1) === "A" ? "B" : "A";
    expect(verifyUnsubscribeToken(token.slice(0, -1) + last)).toBeNull();
  });

  it.each([
    ["another person", { p: "profile-2" }],
    ["another org", { o: "org-2" }],
    ["a later expiry", { exp: nowSeconds + 999_999 }],
  ])("refuses a payload rewritten to name %s under the old signature", async (_what, change) => {
    const token = await createUnsubscribeToken(WHO, SECRET, nowSeconds + 60);
    const [body, signature] = token.split(".");
    const payload = { ...JSON.parse(Buffer.from(body, "base64url").toString("utf8")), ...change };
    const forged = `${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${signature}`;
    expect(verifyUnsubscribeToken(forged)).toBeNull();
  });

  it("refuses a token signed with another secret", async () => {
    expect(verifyUnsubscribeToken(await createUnsubscribeToken(WHO, "other-secret", nowSeconds + 60))).toBeNull();
  });

  it("refuses an expired token", async () => {
    expect(verifyUnsubscribeToken(await createUnsubscribeToken(WHO, SECRET, nowSeconds - 1))).toBeNull();
  });

  it.each([
    ["a sign-up link's payload", { v: 1, a: "signup", g: "team-1", d: "2026-12-13", p: "profile-1", exp: nowSeconds + 60 }],
    ["another version", { v: 2, a: "unsub", p: "profile-1", o: "org-1", exp: nowSeconds + 60 }],
    ["no person", { v: 1, a: "unsub", o: "org-1", exp: nowSeconds + 60 }],
    ["no org", { v: 1, a: "unsub", p: "profile-1", exp: nowSeconds + 60 }],
    ["a person that is not text", { v: 1, a: "unsub", p: ["profile-1"], o: "org-1", exp: nowSeconds + 60 }],
    ["no expiry", { v: 1, a: "unsub", p: "profile-1", o: "org-1" }],
    ["nothing", null],
  ])("refuses a correctly signed token with %s", (_what, payload) => {
    expect(verifyUnsubscribeToken(signed(payload))).toBeNull();
  });

  it.each(["", "garbage", ".", "abc.", ".abc", "not-base64.not-a-signature"])("refuses %j", (token) => {
    expect(verifyUnsubscribeToken(token)).toBeNull();
  });

  it("refuses every token when the secret is not set, without throwing", async () => {
    const token = await createUnsubscribeToken(WHO, SECRET, nowSeconds + 60);
    vi.stubEnv("SERVING_LINK_SECRET", "");
    expect(verifyUnsubscribeToken(token)).toBeNull();
  });

  it("refuses a real sign-up or cancel token", () => {
    for (const a of ["signup", "cancel"] as const) {
      expect(verifyUnsubscribeToken(createServingToken({ a, g: "team-1", d: "2026-12-13", p: "profile-1" }))).toBeNull();
    }
  });
});

describe("verifyServingToken", () => {
  it("refuses an unsubscribe token, so it can never sign anyone up or cancel a date", async () => {
    expect(verifyServingToken(await createUnsubscribeToken(WHO, SECRET, nowSeconds + 60))).toBeNull();
  });
});

describe("servingUnsubscribe", () => {
  it("gives a member without an account the page link and both one-click headers on the canonical host", async () => {
    const result = await servingUnsubscribe({ id: "profile-1", has_login: false }, "org-1");
    const token = new URL(result!.url).searchParams.get("token")!;

    expect(result!.url).toBe(`https://two42.io/serving/go?token=${token}`);
    expect(result!.headers).toEqual({
      "List-Unsubscribe": `<https://two42.io/api/serving/unsubscribe?token=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(verifyUnsubscribeToken(token)).toEqual({
      v: 1,
      a: "unsub",
      p: "profile-1",
      o: "org-1",
      exp: nowSeconds + UNSUBSCRIBE_TTL_DAYS * 86400,
    });
  });

  it.each([
    ["has an account", true],
    ["could not be read", null],
    ["was read without the column", undefined],
  ])("gives nothing to someone who %s", async (_why, has_login) => {
    expect(await servingUnsubscribe({ id: "profile-1", has_login }, "org-1")).toBeNull();
  });

  it("gives nothing when the secret is not set", async () => {
    vi.stubEnv("SERVING_LINK_SECRET", "");
    expect(await servingUnsubscribe({ id: "profile-1", has_login: false }, "org-1")).toBeNull();
  });
});
