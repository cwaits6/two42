import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };

const filters: unknown[][] = [];
let requestRow: Result;
let memberRow: Result;
const updateUserById = vi.fn();
const rpc = vi.fn();
const createUser = vi.fn();

const service = {
  auth: { admin: { updateUserById, createUser } },
  rpc: (...args: unknown[]) => rpc(...args),
  from(table: string) {
    const builder = {
      select: () => builder,
      eq: (...args: unknown[]) => (filters.push([table, ...args]), builder),
      maybeSingle: () => Promise.resolve(table === "member_account_requests" ? requestRow : memberRow),
    };
    return builder;
  },
};

vi.mock("@/lib/integrations/records/enabled", () => ({ recordsIntegrationEnabled: () => false }));
vi.mock("@/lib/integrations/records/intake", () => ({ recordConsent: vi.fn() }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { findMemberInvite, setUpInvitedMember } = await import("./member-invite");
const { hashToken, mintToken } = await import("@/lib/members/accountRequests");

type Service = Parameters<typeof findMemberInvite>[0];
const find = (token: string, now?: Date) => findMemberInvite(service as unknown as Service, token, now);

const GROUP = "11111111-1111-4111-8111-111111111111";
const ROW = {
  id: "req-1",
  org_id: "org-a",
  member_id: "nora",
  group_id: GROUP,
  email: "Nora@example.test",
  expires_at: "2030-01-10T00:00:00Z",
  used_at: null as string | null,
};
const MEMBER = { first_name: "Nora", last_name: "Nolan", preferred_name: null, email: "nora@example.test", has_login: false };
const NOW = new Date("2030-01-01T00:00:00Z");
const INVITE = { id: "req-1", orgId: "org-a", memberId: "nora", groupId: GROUP, email: "Nora@example.test", name: "Nora Nolan" };

beforeEach(() => {
  filters.length = 0;
  requestRow = { data: ROW, error: null };
  memberRow = { data: MEMBER, error: null };
  updateUserById.mockReset().mockResolvedValue({ data: {}, error: null });
  rpc.mockReset().mockResolvedValue({ data: null, error: null });
  createUser.mockReset();
  logError.mockReset();
});

describe("findMemberInvite", () => {
  it("looks nothing up for a token of another shape", async () => {
    expect(await find("4f6c1d2e-aaaa-4bbb-8ccc-000000000000")).toEqual({ state: "none" });
    expect(filters).toEqual([]);
  });

  it("finds the request by the token's hash and reads the member in the request's org", async () => {
    const token = mintToken();
    expect(await find(token, NOW)).toEqual({ state: "live", invite: INVITE });
    expect(filters).toEqual([
      ["member_account_requests", "token_hash", hashToken(token)],
      ["member_account_requests", "kind", "invite"],
      ["profiles", "id", "nora"],
      ["profiles", "org_id", "org-a"],
    ]);
  });

  it("answers none when no request has that hash", async () => {
    requestRow = { data: null, error: null };
    expect(await find(mintToken(), NOW)).toEqual({ state: "none" });
  });

  it("answers used for a request already set up", async () => {
    requestRow = { data: { ...ROW, used_at: "2030-01-01T00:00:00Z" }, error: null };
    expect(await find(mintToken(), NOW)).toEqual({ state: "used" });
  });

  it("answers expired past the expiry", async () => {
    expect(await find(mintToken(), new Date("2030-01-10T00:00:00Z"))).toEqual({ state: "expired" });
  });

  it.each([
    ["the member is gone", null],
    ["the member's address was changed after the invite", { ...MEMBER, email: "other@example.test" }],
    ["the member's address was cleared", { ...MEMBER, email: null }],
    ["the member already has a sign-in", { ...MEMBER, has_login: true }],
  ])("answers expired when %s", async (_label, member) => {
    memberRow = { data: member, error: null };
    expect(await find(mintToken(), NOW)).toEqual({ state: "expired" });
  });

  it("fails closed on a lookup error, without logging the token", async () => {
    requestRow = { data: null, error: { code: "XX000" } };
    const token = mintToken();
    expect(await find(token, NOW)).toEqual({ state: "error" });
    expect(JSON.stringify(logError.mock.calls)).not.toContain(token);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(hashToken(token));
  });
});

describe("setUpInvitedMember", () => {
  const TOKEN = "a".repeat(64);
  const setUp = () => setUpInvitedMember(service as unknown as Service, INVITE, TOKEN, "a long password", false);
  const CLAIM = { data: [{ claim: "claim-1", invite_email: "Nora@example.test", invite_group_id: GROUP }], error: null };
  type Answer = { data?: unknown; error?: unknown };
  // The answer each database function gives, by name; a list is used up in order.
  let answers: Record<string, Answer | Answer[]>;
  const calls = () => rpc.mock.calls.map(([name]) => name);

  beforeEach(() => {
    answers = { member_account_invite_claim: CLAIM, member_account_invite_fence: { data: "fence-1" } };
    rpc.mockImplementation((name: string) => {
      const answer = answers[name];
      const next = Array.isArray(answer) ? (answer.length > 1 ? answer.shift() : answer[0]) : answer;
      return Promise.resolve({ data: next?.data ?? null, error: next?.error ?? null });
    });
  });

  it("sends the person to the group the invite names when it is held, not the one read before", async () => {
    answers.member_account_invite_claim = {
      data: [{ claim: "claim-1", invite_email: "Nora@example.test", invite_group_id: "group-resent" }],
    };
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: "/g/group-resent/dashboard" });
  });

  it("holds the invite under the token's hash, gives the member's own auth user the sign-in, then finishes under that hold", async () => {
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(rpc).toHaveBeenNthCalledWith(1, "member_account_invite_claim", {
      _request_id: "req-1",
      _org_id: "org-a",
      _token_hash: hashToken(TOKEN),
    });
    expect(updateUserById).toHaveBeenCalledWith("nora", {
      email: "Nora@example.test",
      password: "a long password",
      email_confirm: true,
      ban_duration: "none",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "member_account_invite_complete", {
      _request_id: "req-1",
      _org_id: "org-a",
      _claim: "claim-1",
    });
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(updateUserById.mock.invocationCallOrder[0]);
    expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[1]);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("writes the address the hold returned to the sign-in", async () => {
    answers.member_account_invite_claim = {
      data: [{ claim: "claim-1", invite_email: "held@example.test", invite_group_id: GROUP }],
    };
    await setUp();
    expect(updateUserById.mock.calls[0][1]).toMatchObject({ email: "held@example.test" });
  });

  it.each([
    ["the invite was replaced, changed or expired", "MC001", 410],
    ["another setup holds the invite", "MC003", 429],
    ["the invite is used", "MC004", 409],
    ["the hold failed", "XX000", 500],
  ])("changes no sign-in when %s", async (_label, code, status) => {
    answers.member_account_invite_claim = { error: { code } };
    expect((await setUp()).status).toBe(status);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(calls()).toEqual(["member_account_invite_claim"]);
  });

  it("answers account-exists when the address was taken since the invite, and lets the hold go", async () => {
    updateUserById.mockResolvedValue({ data: null, error: { code: "email_exists" } });
    const res = await setUp();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: "account_exists" });
    expect(calls()).toEqual(["member_account_invite_claim", "member_account_invite_release"]);
  });

  it("answers beside the password field for a weak password, and lets the hold go", async () => {
    updateUserById.mockResolvedValue({ data: null, error: { code: "weak_password" } });
    const res = await setUp();
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe("password");
    expect(calls()).toEqual(["member_account_invite_claim", "member_account_invite_release"]);
  });

  it("fences the hold, then takes the sign-in back and lets the hold go, when the invite cannot be finished", async () => {
    answers.member_account_invite_complete = { error: { code: "MC001" } };
    const res = await setUp();
    expect(res.status).toBe(500);
    expect(calls()).toEqual([
      "member_account_invite_claim",
      "member_account_invite_complete",
      "member_account_invite_fence",
      "member_account_invite_release",
    ]);
    expect(rpc).toHaveBeenNthCalledWith(3, "member_account_invite_fence", {
      _request_id: "req-1",
      _org_id: "org-a",
      _claim: "claim-1",
    });
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "876000h" });
    // The ban lands while the fence still keeps every completion out.
    expect(updateUserById.mock.invocationCallOrder[1]).toBeLessThan(rpc.mock.invocationCallOrder[3]);
    expect(rpc).toHaveBeenLastCalledWith("member_account_invite_release", {
      _request_id: "req-1",
      _org_id: "org-a",
      _claim: "fence-1",
    });
  });

  it("keeps the sign-in when the completion committed but its answer was lost", async () => {
    answers.member_account_invite_complete = [{ error: { message: "fetch failed" } }, {}];
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(calls()).toEqual([
      "member_account_invite_claim",
      "member_account_invite_complete",
      "member_account_invite_complete",
    ]);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("keeps the sign-in when both answers were lost but the fence says the setup finished", async () => {
    answers.member_account_invite_complete = { error: { message: "fetch failed" } };
    answers.member_account_invite_fence = { data: null };
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("takes the sign-in back when the completion fails twice and the fence says it did not finish", async () => {
    answers.member_account_invite_complete = { error: { message: "fetch failed" } };
    expect((await setUp()).status).toBe(500);
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "876000h" });
  });

  it("bans nothing when the fence gives no answer, so a finished setup is never banned", async () => {
    answers.member_account_invite_complete = { error: { message: "fetch failed" } };
    answers.member_account_invite_fence = { error: { message: "fetch failed" } };
    expect((await setUp()).status).toBe(500);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("bans nothing when another setup holds the invite by the time this one fails", async () => {
    answers.member_account_invite_complete = { error: { code: "MC001" } };
    answers.member_account_invite_fence = { error: { code: "MC001" } };
    expect((await setUp()).status).toBe(500);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("fences and takes the sign-in back when the Auth write fails without a refusal", async () => {
    updateUserById.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } });
    expect((await setUp()).status).toBe(500);
    expect(calls()).toEqual(["member_account_invite_claim", "member_account_invite_fence", "member_account_invite_release"]);
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "876000h" });
  });

  it("never logs the token or its hash", async () => {
    answers.member_account_invite_complete = { error: { code: "MC001" } };
    await setUp();
    expect(JSON.stringify(logError.mock.calls)).not.toContain(TOKEN);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(hashToken(TOKEN));
  });
});
