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
  const setUp = () => setUpInvitedMember(service as unknown as Service, INVITE, "a long password", false);

  it("gives the member's own auth user the sign-in, then finishes the invite, and creates nobody", async () => {
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(updateUserById).toHaveBeenCalledWith("nora", {
      email: "Nora@example.test",
      password: "a long password",
      email_confirm: true,
      ban_duration: "none",
    });
    expect(rpc).toHaveBeenCalledWith("member_account_invite_complete", { _request_id: "req-1", _org_id: "org-a" });
    expect(updateUserById.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect(createUser).not.toHaveBeenCalled();
  });

  it("answers account-exists when the address was taken since the invite, and finishes nothing", async () => {
    updateUserById.mockResolvedValue({ data: null, error: { code: "email_exists" } });
    const res = await setUp();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: "account_exists" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers beside the password field for a weak password", async () => {
    updateUserById.mockResolvedValue({ data: null, error: { code: "weak_password" } });
    const res = await setUp();
    expect(res.status).toBe(400);
    expect((await res.json()).field).toBe("password");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("takes the sign-in back when the invite cannot be finished", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "MC001" } });
    const res = await setUp();
    expect(res.status).toBe(500);
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "876000h" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("keeps the sign-in when the completion committed but its answer was lost", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" } });
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("takes the sign-in back when the completion fails twice and the member is still without one", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    expect((await setUp()).status).toBe(500);
    expect(rpc).toHaveBeenCalledTimes(2);
    // Read once before the sign-in is taken back and once after.
    expect(filters).toEqual([
      ["profiles", "id", "nora"],
      ["profiles", "org_id", "org-a"],
      ["profiles", "id", "nora"],
      ["profiles", "org_id", "org-a"],
    ]);
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "876000h" });
  });

  it("gives the sign-in back when another request finished the setup while it was being taken back", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    updateUserById.mockImplementation((_id: string, attrs: { ban_duration?: string }) => {
      if (attrs.ban_duration === "876000h") memberRow = { data: { has_login: true }, error: null };
      return Promise.resolve({ data: {}, error: null });
    });
    expect((await setUp()).status).toBe(500);
    expect(updateUserById).toHaveBeenCalledTimes(3);
    expect(updateUserById).toHaveBeenLastCalledWith("nora", { ban_duration: "none" });
  });

  it("keeps the sign-in when both answers were lost but the member is an account", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    memberRow = { data: { has_login: true }, error: null };
    const res = await setUp();
    expect(await res.json()).toEqual({ redirect: `/g/${GROUP}/dashboard` });
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("leaves the sign-in alone when nothing can say whether the setup finished", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "fetch failed" } });
    memberRow = { data: null, error: { message: "fetch failed" } };
    expect((await setUp()).status).toBe(500);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });
});
