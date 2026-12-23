import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };

const user = { value: { id: "pat" } as { id: string } | null };
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const rpcResults: Record<string, Result> = {};
const GROUP = "11111111-1111-4111-8111-111111111111";

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcResults[name] ?? { data: null, error: null });
  },
};
const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve(requestClient),
  createServiceClient: () => createServiceClient(),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve("org-a") }));
const removeAvatarObjects = vi.fn();
vi.mock("@/lib/storage/delete", () => ({ removeAvatarObjects: (...a: unknown[]) => removeAvatarObjects(...a) }));
const logError = vi.fn();
const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({
  logError: (...args: unknown[]) => logError(...args),
  logWarn: (...args: unknown[]) => logWarn(...args),
}));

const { POST } = await import("@/app/api/account/link-member/route");
const { hashToken, mintToken } = await import("@/lib/members/accountRequests");
const { LINK_ATTEMPTS } = await import("@/lib/members/linkAccount");

let address = 0;
/** Each test posts from its own network address unless it names one, so the limiter starts empty. */
const answer = (body: unknown, from = `10.0.0.${++address}`) =>
  POST(
    new Request("https://two42.example", {
      method: "POST",
      headers: { "x-forwarded-for": from },
      body: JSON.stringify(body),
    }),
  );
const logged = () => JSON.stringify([...logError.mock.calls, ...logWarn.mock.calls]);

beforeEach(() => {
  rpcCalls.length = 0;
  for (const key of Object.keys(rpcResults)) delete rpcResults[key];
  rpcResults.member_without_account_link_confirm = {
    data: [{ request_group_id: GROUP, photo_keys: [] }],
    error: null,
  };
  user.value = { id: "pat" };
  removeAvatarObjects.mockReset().mockResolvedValue([]);
  logError.mockReset();
  logWarn.mockReset();
});

describe("POST /api/account/link-member", () => {
  it.each([
    [{ token: "short", action: "confirm" }],
    [{ token: mintToken().toUpperCase(), action: "confirm" }],
    [{ token: mintToken(), action: "take" }],
    [null],
  ])("answers 404 for %j without a lookup", async (body) => {
    expect((await answer(body)).status).toBe(404);
    expect(rpcCalls).toEqual([]);
  });

  it("refuses a request with no session", async () => {
    user.value = null;
    expect((await answer({ token: mintToken(), action: "confirm" })).status).toBe(401);
    expect(rpcCalls).toEqual([]);
  });

  it("confirms on the caller's own client with the token's hash, and sends them to the group", async () => {
    const token = mintToken();
    const res = await answer({ token, action: "confirm" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(rpcCalls).toEqual([
      { name: "member_without_account_link_confirm", args: { _token_hash: hashToken(token) } },
    ]);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(removeAvatarObjects).not.toHaveBeenCalled();
  });

  it("sends back the household the page named, and drops anything that isn't an id", async () => {
    const token = mintToken();
    const householdId = "33333333-3333-4333-8333-333333333333";
    await answer({ token, action: "confirm", householdId });
    await answer({ token, action: "confirm", householdId: "the Okafors" });
    await answer({ token, action: "confirm", householdId: null });
    expect(rpcCalls.map((c) => c.args)).toEqual([
      { _token_hash: hashToken(token), _household_id: householdId },
      { _token_hash: hashToken(token) },
      { _token_hash: hashToken(token) },
    ]);
  });

  it("removes the member's photo under the caller's org after confirming", async () => {
    rpcResults.member_without_account_link_confirm = {
      data: [{ request_group_id: GROUP, photo_keys: ["org-a/profiles/nora/a.jpg"] }],
      error: null,
    };
    expect((await answer({ token: mintToken(), action: "confirm" })).status).toBe(200);
    expect(removeAvatarObjects).toHaveBeenCalledWith("org-a", ["org-a/profiles/nora/a.jpg"]);
  });

  it("declines without moving anything", async () => {
    const token = mintToken();
    const res = await answer({ token, action: "decline" });
    expect(await res.json()).toEqual({ declined: true });
    expect(rpcCalls).toEqual([
      { name: "member_without_account_link_decline", args: { _token_hash: hashToken(token) } },
    ]);
  });

  it.each(["confirm", "decline"])("gives the one dead-link answer when the database refuses a %s", async (action) => {
    rpcResults[`member_without_account_link_${action}`] = { data: null, error: { code: "ML001" } };
    const res = await answer({ token: mintToken(), action });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "This link isn't valid anymore." });
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs a failure without the token or its hash", async () => {
    rpcResults.member_without_account_link_confirm = { data: null, error: { code: "XX000" } };
    const token = mintToken();
    expect((await answer({ token, action: "confirm" })).status).toBe(500);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain(token);
    expect(logged()).not.toContain(hashToken(token));
  });

  it("answers 429 once one address has tried one link too often, before the session or the database", async () => {
    const token = mintToken();
    const body = { token, action: "confirm" };
    for (let i = 0; i < LINK_ATTEMPTS; i++) await answer(body, "192.0.2.7");
    rpcCalls.length = 0;

    const res = await answer(body, "192.0.2.7");
    expect(res.status).toBe(429);
    expect(rpcCalls).toEqual([]);
    expect(logged()).not.toContain(token);
    expect(logged()).not.toContain("192.0.2.7");

    expect((await answer(body, "192.0.2.8")).status).toBe(200);
  });
});
