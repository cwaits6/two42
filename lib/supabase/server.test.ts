import { beforeEach, describe, expect, it, vi } from "vitest";

type Cookie = { name: string; value: string };
type ClientConfig = { global?: { headers?: Record<string, string> } };
type GetUserResult = { data: { user: { id: string; email?: string } | null }; error: unknown };

let requestCookies: Cookie[] = [];
let requestHeaders: Record<string, string> = {};

vi.mock("next/headers", () => ({
  headers: () => ({ get: (name: string) => requestHeaders[name.toLowerCase()] ?? null }),
  cookies: () => ({
    getAll: () => requestCookies,
    get: () => undefined,
    set: () => undefined,
  }),
}));

const getUser = vi.fn<(jwt?: string) => Promise<GetUserResult>>();
const getClaims = vi.fn(async () => ({ data: { claims: { sub: "cookie-user", email: "c@example.com" } } }));
// A client built with a forwarded bearer header sends it on a bare getUser().
const createServerClient = vi.fn<(url: string, key: string, config: ClientConfig) => unknown>(
  (_url, _key, config) => ({
    auth: {
      getUser: (jwt?: string) =>
        getUser(jwt ?? config.global?.headers?.Authorization?.replace(/^Bearer /, "")),
      getClaims,
    },
  })
);

const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({ logWarn: (...args: unknown[]) => logWarn(...args) }));

vi.mock("@supabase/ssr", () => ({
  // Deferred call (not a direct reference) so the hoisted factory never
  // touches the const above before it initializes — mirrors
  // lib/supabase/middleware.test.ts's mock shape.
  createServerClient: (url: string, key: string, config: ClientConfig) =>
    createServerClient(url, key, config),
}));

// vi.mock is hoisted, so these imports see the mocks above.
const { createClient, verifiedBearerUser } = await import("@/lib/supabase/server");
const { getOptionalUser } = await import("@/lib/supabase/current-user");

const AUTH_COOKIE = { name: "sb-127-auth-token", value: "base64-session" };
const GOOD = "good.access.token";
const BAD = "expired.access.token";

/** The config of the client createClient() handed back: its last construction. */
function requestClientConfig(): ClientConfig {
  const calls = createServerClient.mock.calls;
  return calls[calls.length - 1][2];
}

beforeEach(() => {
  requestCookies = [];
  requestHeaders = {};
  createServerClient.mockClear();
  getUser.mockReset();
  logWarn.mockReset();
  getUser.mockImplementation(async (jwt?: string) => {
    if (jwt === GOOD) return { data: { user: { id: "bearer-user", email: "b@example.com" } }, error: null };
    if (jwt === undefined) return { data: { user: null }, error: Object.assign(new Error("session missing"), { status: 400 }) };
    return { data: { user: null }, error: Object.assign(new Error("invalid JWT"), { status: 403 }) };
  });
});

describe("createClient — org resolution", () => {
  it("sends no x-two42-org header and ignores one on the request", async () => {
    requestHeaders = { "x-two42-org": "grace" };
    await createClient();
    expect(requestClientConfig().global?.headers?.["x-two42-org"]).toBeUndefined();
  });
});

describe("createClient — cancelled events", () => {
  it("asks for them on the web's own requests", async () => {
    requestCookies = [AUTH_COOKIE];
    await createClient();
    expect(requestClientConfig().global?.headers?.["x-two42-cancelled-events"]).toBe("1");
  });

  it("asks for them for a phone only when the phone does", async () => {
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    await createClient();
    expect(requestClientConfig().global?.headers?.["x-two42-cancelled-events"]).toBeUndefined();

    requestHeaders = { authorization: `Bearer ${GOOD}`, "x-two42-cancelled-events": "1" };
    await createClient();
    expect(requestClientConfig().global?.headers?.["x-two42-cancelled-events"]).toBe("1");
  });
});

describe("createClient — who the request is", () => {
  it("uses the auth cookies alone when there is no bearer token", async () => {
    requestCookies = [AUTH_COOKIE];
    await createClient();
    expect(getUser).not.toHaveBeenCalled();
    expect(requestClientConfig().global?.headers?.Authorization).toBeUndefined();
  });

  it("forwards a bearer token the Auth server accepts on a request with no auth cookies", async () => {
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    await createClient();
    expect(getUser).toHaveBeenCalledWith(GOOD);
    expect(requestClientConfig().global?.headers?.Authorization).toBe(`Bearer ${GOOD}`);
  });

  it("forwards a bearer token when the only auth cookie is a sign-in code verifier", async () => {
    requestCookies = [{ name: "sb-127-auth-token-code-verifier", value: "verifier" }];
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    await createClient();
    expect(requestClientConfig().global?.headers?.Authorization).toBe(`Bearer ${GOOD}`);
  });

  it("treats a chunked session cookie as an auth cookie", async () => {
    requestCookies = [{ name: "sb-127-auth-token.0", value: "base64-session" }];
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    await createClient();
    expect(getUser).not.toHaveBeenCalled();
  });

  it("lets the cookies win when a request carries both", async () => {
    requestCookies = [AUTH_COOKIE];
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    await createClient();
    expect(getUser).not.toHaveBeenCalled();
    expect(requestClientConfig().global?.headers?.Authorization).toBeUndefined();
  });

  it("treats a bad or expired bearer token as anonymous", async () => {
    requestHeaders = { authorization: `Bearer ${BAD}` };
    await createClient();
    expect(getUser).toHaveBeenCalledWith(BAD);
    expect(requestClientConfig().global?.headers?.Authorization).toBeUndefined();
    expect(logWarn).not.toHaveBeenCalled();
  });

  it.each([
    ["answered with a server error", 502],
    ["could not be reached", 0],
  ])("treats a token the Auth server %s for as anonymous, and logs it", async (_case, status) => {
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    getUser.mockResolvedValueOnce({ data: { user: null }, error: Object.assign(new Error("upstream"), { status }) });
    await createClient();
    expect(requestClientConfig().global?.headers?.Authorization).toBeUndefined();
    expect(logWarn).toHaveBeenCalledWith("bearer token check failed", expect.any(Error));
  });

  it("ignores an Authorization header that is not a bearer token", async () => {
    requestHeaders = { authorization: `Basic ${GOOD}` };
    await createClient();
    expect(getUser).not.toHaveBeenCalled();
    expect(requestClientConfig().global?.headers?.Authorization).toBeUndefined();
  });
});

describe("getOptionalUser", () => {
  it("reads the cookie session's claims", async () => {
    requestCookies = [AUTH_COOKIE];
    expect(await getOptionalUser()).toEqual({ id: "cookie-user", email: "c@example.com" });
  });

  it("returns the bearer token's user", async () => {
    requestHeaders = { authorization: `Bearer ${GOOD}` };
    expect(await getOptionalUser()).toEqual({ id: "bearer-user", email: "b@example.com" });
  });

  it("returns no one for a bad bearer token, so a route answers 401", async () => {
    requestHeaders = { authorization: `Bearer ${BAD}` };
    expect(await getOptionalUser()).toBeNull();
  });

  it("makes no auth call for an anonymous request", async () => {
    expect(await getOptionalUser()).toBeNull();
    expect(createServerClient).not.toHaveBeenCalled();
  });
});

describe("verifiedBearerUser", () => {
  const withAuth = (value: string) => ({ get: (name: string) => (name === "authorization" ? value : null) });

  it("answers the user the Auth server accepts the token for", async () => {
    expect(await verifiedBearerUser(withAuth(`Bearer ${GOOD}`))).toEqual({
      token: GOOD,
      user: { id: "bearer-user", email: "b@example.com" },
    });
  });

  it("answers null for a refused token or none", async () => {
    expect(await verifiedBearerUser(withAuth(`Bearer ${BAD}`))).toBeNull();
    expect(await verifiedBearerUser(withAuth(""))).toBeNull();
    expect(logWarn).not.toHaveBeenCalled();
  });
});
