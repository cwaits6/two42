import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "member@example.test" };

const verifiedBearerUser = vi.fn();
const generateLink = vi.fn();
const logError = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  verifiedBearerUser: (headers: Headers) => verifiedBearerUser(headers),
  createServiceClient: async () => ({ auth: { admin: { generateLink } } }),
}));
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { POST } = await import("./route");
const { codeKey, openCode } = await import("@/lib/auth/appSignIn");

function post(body: unknown, headers: Record<string, string> = { authorization: "Bearer app.token" }) {
  return POST(
    new Request("https://two42.io/api/auth/app-sign-in", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
  verifiedBearerUser.mockReset().mockResolvedValue({ token: "app.token", user: USER });
  generateLink.mockReset().mockResolvedValue({
    data: { user: { id: USER.id }, properties: { hashed_token: "one-time-hash" } },
    error: null,
  });
  logError.mockReset();
});

describe("POST /api/auth/app-sign-in", () => {
  it("makes a code for the bearer's own account and the page asked for", async () => {
    const res = await post({ path: "/g/abc/settings" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: USER.email });
    const { code } = (await res.json()) as { code: string };
    expect(openCode(code, codeKey("sb_secret_test"), Date.now())).toMatchObject({
      sub: USER.id,
      email: USER.email,
      tokenHash: "one-time-hash",
      next: "/g/abc/settings",
    });
  });

  it("answers the Supabase token only inside the sealed code", async () => {
    const text = await (await post({ path: "/admin" })).text();
    expect(text).not.toContain("one-time-hash");
  });

  it("opens the dashboard for a path on another host", async () => {
    const { code } = (await (await post({ path: "//evil.example/x" })).json()) as { code: string };
    expect(openCode(code, codeKey("sb_secret_test"), Date.now())?.next).toBe("/dashboard");
  });

  it("refuses a request without a verified bearer token, cookies or not", async () => {
    verifiedBearerUser.mockResolvedValue(null);
    const res = await post({ path: "/admin" }, { cookie: "sb-127-auth-token=session" });
    expect(res.status).toBe(401);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("is unavailable where the service key is not set", async () => {
    delete process.env.SUPABASE_SECRET_KEY;
    expect((await post({ path: "/admin" })).status).toBe(503);
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("refuses a token Supabase made for another account", async () => {
    generateLink.mockResolvedValue({
      data: { user: { id: "22222222-2222-4222-8222-222222222222" }, properties: { hashed_token: "h" } },
      error: null,
    });
    expect((await post({ path: "/admin" })).status).toBe(500);
  });

  it("logs a failure without the token or the address", async () => {
    generateLink.mockResolvedValue({ data: { user: null, properties: null }, error: { status: 500, code: "unexpected_failure" } });
    expect((await post({ path: "/admin" })).status).toBe(500);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(USER.email);
    expect(JSON.stringify(logError.mock.calls)).not.toContain("app.token");
  });
});
