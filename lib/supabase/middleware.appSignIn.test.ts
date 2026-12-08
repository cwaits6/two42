import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AuthSessionMissingError } from "@supabase/supabase-js";

const getClaims = vi.fn();
const getUser = vi.fn();
const single = vi.fn(async () => ({ data: { role: "member", org_id: "o", setup_completed: true }, error: null }));
const chain = { select: () => chain, eq: () => chain, single };

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims, getUser }, from: () => chain, rpc: vi.fn() }),
}));

const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: (...args: unknown[]) => logWarn(...args) }));

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://two42.io";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
});

import { updateSession } from "@/lib/supabase/middleware";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const AUTH = "sb-127-auth-token";

function request(path: string, cookies: Record<string, string>) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new NextRequest(`https://two42.io${path}`, { headers: { host: "two42.io", cookie } });
}

const signedIn = { [AUTH]: "session", [`${AUTH}.0`]: "chunk" };
const fromApp = { ...signedIn, "__Host-two42-app-signin": MEMBER };

beforeEach(() => {
  getClaims.mockReset().mockResolvedValue({ data: { claims: { sub: MEMBER } } });
  getUser.mockReset().mockResolvedValue({ data: { user: { id: MEMBER } }, error: null });
  logWarn.mockReset();
});

describe("a browser the phone app signed in", () => {
  it("opens pages while the session is live", async () => {
    const res = await updateSession(request("/dashboard", fromApp));
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(res.headers.get("location")).toBeNull();
  });

  it("is signed out once the app signs out, which revokes the session", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const res = await updateSession(request("/g/abc/settings", fromApp));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
    for (const name of [AUTH, `${AUTH}.0`]) {
      expect(res.cookies.get(name)).toMatchObject({ value: "", maxAge: 0 });
    }
    expect(res.cookies.get("__Host-two42-app-signin")).toBeUndefined();
  });

  it("does not pass a revoked session on to the route", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const res = await updateSession(request("/api/directory/live", fromApp));
    const forwarded = res.headers.get("x-middleware-request-cookie");
    expect(forwarded).not.toContain(AUTH);
    expect(forwarded).toContain("__Host-two42-app-signin");
  });

  it.each([401, 403])("is signed out when the Auth server answers %i", async (status) => {
    getUser.mockResolvedValue({ data: { user: null }, error: { status } });
    const res = await updateSession(request("/dashboard", fromApp));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it.each([500, 429])("keeps the session when the Auth server answers %i", async (status) => {
    getUser.mockResolvedValue({ data: { user: null }, error: { status } });
    const res = await updateSession(request("/dashboard", fromApp));
    expect(res.headers.get("location")).toBeNull();
    expect(logWarn).toHaveBeenCalledTimes(1);
  });
});

describe("any other browser", () => {
  it("is checked locally only", async () => {
    await updateSession(request("/dashboard", signedIn));
    expect(getUser).not.toHaveBeenCalled();
  });
});

describe("the sign-in page's app hand-off", () => {
  it("reaches a browser already signed in, which the code may switch to the member", async () => {
    const res = await updateSession(request("/login?from=app", signedIn));
    expect(res.headers.get("location")).toBeNull();
  });

  it("leaves the plain sign-in page sending a signed-in browser Home", async () => {
    const res = await updateSession(request("/login", signedIn));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/dashboard");
  });
});
