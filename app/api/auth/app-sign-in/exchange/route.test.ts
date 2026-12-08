import { beforeEach, describe, expect, it, vi } from "vitest";

type Cookie = { name: string; value: string };

const MEMBER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CONSENT = "__Host-two42-app-signin";
const AUTH = "sb-127-auth-token";

let jar: Map<string, Cookie & { options?: Record<string, unknown> }>;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...jar.values()].map(({ name, value }) => ({ name, value })),
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options?: Record<string, unknown>) => jar.set(name, { name, value, options }),
  }),
}));

const getUser = vi.fn();
const verifyOtp = vi.fn();
const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser, verifyOtp, signOut } }),
}));

const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({ logWarn: (...args: unknown[]) => logWarn(...args) }));

const { POST } = await import("./route");
const { codeKey, sealCode, CODE_TTL_MS } = await import("@/lib/auth/appSignIn");

const KEY = "sb_secret_test";

function code(overrides: { sub?: string; iat?: number; next?: string } = {}) {
  return sealCode(
    {
      sub: overrides.sub ?? MEMBER,
      email: "member@example.test",
      tokenHash: "one-time-hash",
      next: overrides.next ?? "/g/abc/settings",
      iat: overrides.iat ?? Date.now(),
    },
    codeKey(KEY)
  );
}

function post(body: unknown, headers: Record<string, string> = { origin: "https://two42.io" }) {
  return POST(
    new Request("https://two42.io/api/auth/app-sign-in/exchange", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
}

const signedInAs = (id: string) => verifyOtp.mockResolvedValue({ data: { user: { id } }, error: null });

beforeEach(() => {
  process.env.SUPABASE_SECRET_KEY = KEY;
  jar = new Map();
  getUser.mockReset().mockResolvedValue({ data: { user: null }, error: null });
  verifyOtp.mockReset();
  signedInAs(MEMBER);
  signOut.mockClear();
  logWarn.mockReset();
});

const LOGIN = { error: "This link has expired. Sign in to continue.", login: "/login" };

describe("POST /api/auth/app-sign-in/exchange", () => {
  it("asks before signing a browser in as someone for the first time", async () => {
    const res = await post({ code: code() });
    expect(await res.json()).toEqual({ confirm: { email: "member@example.test" } });
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(jar.has(CONSENT)).toBe(false);
  });

  it("signs in once confirmed, opens the page and remembers the member", async () => {
    const res = await post({ code: code(), confirm: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ next: "/g/abc/settings" });
    expect(verifyOtp).toHaveBeenCalledWith({ type: "magiclink", token_hash: "one-time-hash" });
    expect(jar.get(CONSENT)).toMatchObject({ value: MEMBER, options: { httpOnly: true, secure: true, sameSite: "lax" } });
  });

  it("signs in without asking once the member has said yes in this browser", async () => {
    jar.set(CONSENT, { name: CONSENT, value: MEMBER });
    expect(await (await post({ code: code() })).json()).toEqual({ next: "/g/abc/settings" });
    expect(verifyOtp).toHaveBeenCalledTimes(1);
  });

  it("still asks for a code made by someone else", async () => {
    jar.set(CONSENT, { name: CONSENT, value: OTHER });
    expect(await (await post({ code: code() })).json()).toEqual({ confirm: { email: "member@example.test" } });
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("still asks when the browser is signed in as someone else", async () => {
    jar.set(AUTH, { name: AUTH, value: "session" });
    getUser.mockResolvedValue({ data: { user: { id: OTHER } }, error: null });
    expect(await (await post({ code: code() })).json()).toEqual({ confirm: { email: "member@example.test" } });
  });

  it("opens the page without spending the code when the browser is already the member", async () => {
    jar.set(AUTH, { name: AUTH, value: "session" });
    getUser.mockResolvedValue({ data: { user: { id: MEMBER } }, error: null });
    expect(await (await post({ code: code() })).json()).toEqual({ next: "/g/abc/settings" });
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(jar.get(CONSENT)?.value).toBe(MEMBER);
  });

  it("sends a spent code to the sign-in page for that page", async () => {
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { status: 403, code: "otp_expired" } });
    const res = await post({ code: code(), confirm: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ...LOGIN, login: "/login?redirect=%2Fg%2Fabc%2Fsettings" });
    expect(jar.has(CONSENT)).toBe(false);
  });

  it("sends a code a minute old to the sign-in page", async () => {
    const res = await post({ code: code({ iat: Date.now() - CODE_TTL_MS }), confirm: true });
    expect(await res.json()).toEqual(LOGIN);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  const tampered = () => {
    const raw = Buffer.from(code(), "base64url");
    raw[raw.length - 1] ^= 1;
    return raw.toString("base64url");
  };

  it.each([undefined, "", "garbage", tampered()])("sends a bad code %# to the sign-in page", async (bad) => {
    expect(await (await post({ code: bad, confirm: true })).json()).toEqual(LOGIN);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("signs back out when Supabase signed in another account", async () => {
    signedInAs(OTHER);
    const res = await post({ code: code(), confirm: true });
    expect(res.status).toBe(400);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(jar.has(CONSENT)).toBe(false);
  });

  it.each<Record<string, string>>([
    { origin: "https://evil.example" },
    {},
    { origin: "https://two42.io", "sec-fetch-site": "cross-site" },
    { origin: "https://two42.io", "sec-fetch-site": "same-site" },
  ])("refuses a request another page sent: %o", async (headers) => {
    expect(await (await post({ code: code(), confirm: true }, headers)).json()).toEqual(LOGIN);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("never logs the code or the address", async () => {
    verifyOtp.mockResolvedValue({ data: { user: null }, error: { status: 403, code: "otp_expired" } });
    const sent = code();
    await post({ code: sent, confirm: true });
    const logged = JSON.stringify(logWarn.mock.calls);
    expect(logged).not.toContain(sent);
    expect(logged).not.toContain("one-time-hash");
    expect(logged).not.toContain("member@example.test");
  });
});
