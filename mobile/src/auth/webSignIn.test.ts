import type { SupabaseClient } from "@supabase/supabase-js";

import { webUrl } from "@/config";
import { logWarn } from "@/log";

import { createDemoWebSignIn, requestWebSignIn } from "./webSignIn";

jest.mock("@/log", () => ({ logWarn: jest.fn(), logError: jest.fn() }));

const CODE = "c2VhbGVkLWNvZGU_with-url-safe_chars";

const MEMBER = "member-1";
const session = (access: string | null, user = MEMBER) => ({
  data: { session: access ? { access_token: access, user: { id: user } } : null },
  error: null,
});
const client = (access: string | null = "app-access") =>
  ({ auth: { getSession: async () => session(access) } }) as unknown as SupabaseClient;

let fetchMock: jest.Mock;
function respond(status: number, body: string) {
  fetchMock = jest.fn(async () => new Response(body, { status, headers: { "Content-Type": "application/json" } }));
  global.fetch = fetchMock;
}

beforeEach(() => jest.mocked(logWarn).mockClear());

describe("requestWebSignIn", () => {
  it("asks for a code with the member's access token and the page, and opens the sign-in page with it", async () => {
    respond(200, JSON.stringify({ code: CODE }));
    expect(await requestWebSignIn(client(), "/g/abc/settings")).toBe(webUrl(`/login?from=app#${CODE}`));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(webUrl("/api/auth/app-sign-in"));
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer app-access");
    expect(JSON.parse(init.body)).toEqual({ path: "/g/abc/settings" });
  });

  it("asks nothing when signed out", async () => {
    respond(200, JSON.stringify({ code: CODE }));
    expect(await requestWebSignIn(client(null), "/admin")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["signed out", session(null)],
    ["signed in as someone else", session("other-access", "member-2")],
  ])("opens the page plainly when the phone %s while the code was on its way", async (_, after) => {
    respond(200, JSON.stringify({ code: CODE }));
    const getSession = jest.fn().mockResolvedValueOnce(session("app-access")).mockResolvedValueOnce(after);
    const switching = { auth: { getSession } } as unknown as SupabaseClient;
    expect(await requestWebSignIn(switching, "/admin")).toBeNull();
  });

  it.each([
    [401, JSON.stringify({ error: "Unauthorized" })],
    [503, JSON.stringify({ error: "Unavailable" })],
    [200, "<html>Sign in</html>"],
    [200, JSON.stringify({ code: "has spaces/and#marks" })],
  ])("opens the page plainly when the answer is %i %s", async (status, body) => {
    respond(status, body);
    expect(await requestWebSignIn(client(), "/admin")).toBeNull();
    expect(logWarn).toHaveBeenCalledWith("Web sign-in request refused", { status }, { route: "/api/auth/app-sign-in" });
  });

  it("opens the page plainly when the web app can't be reached", async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError("Network request failed");
    });
    expect(await requestWebSignIn(client(), "/admin")).toBeNull();
  });

  it("never logs the code or the token", async () => {
    respond(500, JSON.stringify({ code: CODE }));
    await requestWebSignIn(client(), "/admin");
    const logged = JSON.stringify(jest.mocked(logWarn).mock.calls);
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain("app-access");
  });
});

describe("the demo", () => {
  it("opens pages as they are", async () => {
    expect(await createDemoWebSignIn().webSignInUrl("/admin")).toBeNull();
  });
});
