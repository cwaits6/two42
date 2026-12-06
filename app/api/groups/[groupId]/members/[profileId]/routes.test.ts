import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };

const GROUP = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";

const user = { value: { id: "leader" } as { id: string } | null };
const orgId = { value: "org-a" as string | null };
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const rpcResults: Record<string, Result> = {};
const serviceFilters: unknown[][] = [];
const serviceRpcCalls: { name: string; args: Record<string, unknown> }[] = [];
let armResult: Result = { data: null, error: null };
let accountRow: Result = { data: { email: "pat@example.test" }, error: null };

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcResults[name] ?? { data: null, error: null });
  },
};
const serviceClient = {
  rpc(name: string, args: Record<string, unknown>) {
    serviceRpcCalls.push({ name, args });
    return Promise.resolve(armResult);
  },
  from(table: string) {
    const builder = {
      select: (columns: string) => (serviceFilters.push(["select", table, columns]), builder),
      eq: (...args: unknown[]) => (serviceFilters.push(["eq", ...args]), builder),
      maybeSingle: () => Promise.resolve(accountRow),
    };
    return builder;
  },
};
const createServiceClient = vi.fn(() => Promise.resolve(serviceClient));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve(requestClient),
  createServiceClient: () => createServiceClient(),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve(orgId.value) }));
vi.mock("@/lib/config", () => ({ siteConfig: { url: "https://two42.example" } }));
const reserveEmailQuota = vi.fn();
vi.mock("@/lib/email/quota", () => ({ reserveEmailQuota: (...a: unknown[]) => reserveEmailQuota(...a) }));
vi.mock("@/lib/email/identity", () => ({ resolveEmailBranding: () => Promise.resolve({ orgName: "Church" }) }));
const sendGroupInviteEmail = vi.fn();
const sendMemberLinkConfirmEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({
  sendGroupInviteEmail: (...a: unknown[]) => sendGroupInviteEmail(...a),
  sendMemberLinkConfirmEmail: (...a: unknown[]) => sendMemberLinkConfirmEmail(...a),
}));
const logError = vi.fn();
const logWarn = vi.fn();
vi.mock("@/lib/log", () => ({
  logError: (...args: unknown[]) => logError(...args),
  logWarn: (...args: unknown[]) => logWarn(...args),
}));

const invite = await import("@/app/api/groups/[groupId]/members/[profileId]/invite/route");
const link = await import("@/app/api/groups/[groupId]/members/[profileId]/link/route");
const { hashToken } = await import("@/lib/members/accountRequests");

const post = (route: typeof invite | typeof link, body: unknown, groupId = GROUP, profileId = MEMBER) =>
  route.POST(new Request("https://two42.example", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ groupId, profileId }),
  });

const INVITED = {
  data: [
    { request_id: "req-1", request_org_id: "org-a", group_name: "Tuesday Table", first_name: "Nora", fresh: true },
  ],
  error: null,
};
const LINKED = {
  data: [
    {
      request_id: "req-2",
      request_org_id: "org-a",
      group_name: "Tuesday Table",
      member_name: "Nora Nolan",
      requester_name: "Lena Lead",
    },
  ],
  error: null,
};
const refusal = (code: string): Result => ({ data: null, error: { code } });
const called = (name: string) => rpcCalls.filter((c) => c.name === name);
/** Everything the log helpers were handed, as one string to search for a leaked value. */
const logged = () => JSON.stringify([...logError.mock.calls, ...logWarn.mock.calls]);

beforeEach(() => {
  rpcCalls.length = 0;
  serviceFilters.length = 0;
  serviceRpcCalls.length = 0;
  armResult = { data: null, error: null };
  for (const key of Object.keys(rpcResults)) delete rpcResults[key];
  rpcResults.member_without_account_invite = INVITED;
  rpcResults.member_without_account_link_request = LINKED;
  user.value = { id: "leader" };
  orgId.value = "org-a";
  accountRow = { data: { email: "pat@example.test" }, error: null };
  createServiceClient.mockClear();
  reserveEmailQuota.mockReset().mockResolvedValue(true);
  sendGroupInviteEmail.mockReset().mockResolvedValue(undefined);
  sendMemberLinkConfirmEmail.mockReset().mockResolvedValue(undefined);
  logError.mockReset();
  logWarn.mockReset();
});

describe("POST /api/groups/[groupId]/members/[profileId]/invite", () => {
  it("refuses a request with no session before anything is written", async () => {
    user.value = null;
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(401);
    expect(rpcCalls).toEqual([]);
  });

  it("answers 400 beside the email field for a missing or malformed address", async () => {
    for (const body of [{}, { email: " " }, { email: "not-an-address" }]) {
      const res = await post(invite, body);
      expect(res.status).toBe(400);
      expect((await res.json()).field).toBe("email");
    }
    expect(rpcCalls).toEqual([]);
  });

  it("mails the setup link, then stores its hash on the service client under the caller's org", async () => {
    const res = await post(invite, { email: " nora@example.test " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });

    const [call] = called("member_without_account_invite");
    // The caller's own session is given nothing of the token.
    expect(call.args).toEqual({ _group_id: GROUP, _profile_id: MEMBER, _email: "nora@example.test" });
    const [to, name, groupName, setupLink] = sendGroupInviteEmail.mock.calls[0] as string[];
    expect([to, name, groupName]).toEqual(["nora@example.test", "Nora", "Tuesday Table"]);
    const token = new URL(setupLink).searchParams.get("token") ?? "";
    expect(setupLink.startsWith("https://two42.example/setup-account?token=")).toBe(true);
    expect(token).toHaveLength(64);
    expect(serviceRpcCalls).toEqual([
      {
        name: "member_account_invite_arm",
        args: { _request_id: "req-1", _org_id: "org-a", _token_hash: hashToken(token) },
      },
    ]);
    expect(reserveEmailQuota).toHaveBeenCalledWith("org-a", 1);
    expect(called("member_account_request_withdraw")).toEqual([]);
  });

  it.each([
    ["MA001", 403, undefined],
    ["MA002", 404, undefined],
    ["MA003", 409, "That email already has a two42 account. Use Link to account instead."],
    ["MA004", 400, "Enter a valid email address."],
    ["MA005", 409, "A church admin declined that email. Ask a church admin about it."],
    ["MA006", 409, "Someone in this church already uses that email, or has an invite waiting at it."],
    ["MA008", 409, "We can't invite that email address. Ask them for another one."],
  ])("maps %s to %i and sends nothing", async (code, status, message) => {
    rpcResults.member_without_account_invite = refusal(code);
    const res = await post(invite, { email: "nora@example.test" });
    expect(res.status).toBe(status);
    const body = await res.json();
    if (message) expect(body).toEqual({ field: "email", error: message });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    expect(reserveEmailQuota).not.toHaveBeenCalled();
    expect(serviceRpcCalls).toEqual([]);
  });

  it("tells the leader to wait while the member is setting up their account, and sends nothing", async () => {
    rpcResults.member_without_account_invite = refusal("MA007");
    const res = await post(invite, { email: "nora@example.test" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "They're setting up their account right now. Try again in a few minutes.",
    });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
  });

  it("stops when the request row names another org", async () => {
    rpcResults.member_without_account_invite = {
      data: [{ ...INVITED.data[0], request_org_id: "org-b" }],
      error: null,
    };
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(500);
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
  });

  it("withdraws the request when the daily email limit is used up", async () => {
    reserveEmailQuota.mockResolvedValue(false);
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(429);
    expect(called("member_account_request_withdraw")[0].args).toEqual({ _request_id: "req-1" });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    expect(serviceRpcCalls).toEqual([]);
  });

  it("leaves a link sent earlier in place when a resend is refused or fails", async () => {
    rpcResults.member_without_account_invite = { data: [{ ...INVITED.data[0], fresh: false }], error: null };
    reserveEmailQuota.mockResolvedValue(false);
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(429);
    reserveEmailQuota.mockResolvedValue(true);
    sendGroupInviteEmail.mockRejectedValue(new Error("smtp"));
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(500);
    expect(called("member_account_request_withdraw")).toEqual([]);
    expect(serviceRpcCalls).toEqual([]);
  });

  it("answers 500 and withdraws a new request when the link's hash cannot be stored", async () => {
    armResult = { data: null, error: { code: "MC002" } };
    const res = await post(invite, { email: "nora@example.test" });
    expect(res.status).toBe(500);
    expect((await res.json()).sent).toBeUndefined();
    expect(called("member_account_request_withdraw")).toHaveLength(1);
  });

  it("withdraws the request when the email fails, and logs neither the token nor the address", async () => {
    sendGroupInviteEmail.mockRejectedValue(new Error("smtp"));
    expect((await post(invite, { email: "nora@example.test" })).status).toBe(500);
    expect(called("member_account_request_withdraw")).toHaveLength(1);
    const token = new URL(String(sendGroupInviteEmail.mock.calls[0][3])).searchParams.get("token") ?? "";
    expect(token).toHaveLength(64);
    expect(serviceRpcCalls).toEqual([]);
    expect(logged()).not.toContain(token);
    expect(logged()).not.toContain(hashToken(token));
    expect(logged()).not.toContain("nora@example.test");
  });
});

describe("POST /api/groups/[groupId]/members/[profileId]/link", () => {
  it("refuses a request with no session", async () => {
    user.value = null;
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(401);
    expect(rpcCalls).toEqual([]);
  });

  it("answers 400 without an account id", async () => {
    expect((await post(link, { accountId: "pat" })).status).toBe(400);
    expect(rpcCalls).toEqual([]);
  });

  it.each([
    ["ML002", 403],
    ["ML003", 404],
    ["ML004", 400],
  ])("maps %s to %i before any service read or email", async (code, status) => {
    rpcResults.member_without_account_link_request = refusal(code);
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(status);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(sendMemberLinkConfirmEmail).not.toHaveBeenCalled();
  });

  it("reads the account's address in the caller's org and mails the account holder the link", async () => {
    const res = await post(link, { accountId: ACCOUNT });
    expect(res.status).toBe(200);
    expect(serviceFilters).toEqual([
      ["select", "profiles", "email"],
      ["eq", "id", ACCOUNT],
      ["eq", "org_id", "org-a"],
    ]);
    const [to, request] = sendMemberLinkConfirmEmail.mock.calls[0] as [string, Record<string, string>];
    expect(to).toBe("pat@example.test");
    expect(request).toMatchObject({ requesterName: "Lena Lead", memberName: "Nora Nolan", groupName: "Tuesday Table" });
    const token = request.confirmLink.replace("https://two42.example/link-account/", "");
    expect(hashToken(token)).toBe(called("member_without_account_link_request")[0].args._token_hash);
  });

  it("makes the request answerable only once the email has left", async () => {
    let armedBeforeSend = true;
    sendMemberLinkConfirmEmail.mockImplementation(async () => {
      armedBeforeSend = called("member_account_link_arm").length > 0;
    });
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(200);
    expect(armedBeforeSend).toBe(false);
    expect(called("member_account_link_arm")).toEqual([
      { name: "member_account_link_arm", args: { _request_id: "req-2" } },
    ]);
    expect(called("member_account_request_withdraw")).toEqual([]);
  });

  it("withdraws the unanswerable request when it cannot be made answerable", async () => {
    rpcResults.member_account_link_arm = refusal("ML006");
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(500);
    expect(called("member_account_request_withdraw")[0].args).toEqual({ _request_id: "req-2" });
  });

  it("withdraws the request when the account has no address to mail", async () => {
    accountRow = { data: null, error: null };
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(500);
    expect(called("member_account_request_withdraw")[0].args).toEqual({ _request_id: "req-2" });
    expect(sendMemberLinkConfirmEmail).not.toHaveBeenCalled();
  });

  it("withdraws the request when the email fails, and logs neither the token nor the address", async () => {
    sendMemberLinkConfirmEmail.mockRejectedValue(new Error("smtp"));
    expect((await post(link, { accountId: ACCOUNT })).status).toBe(500);
    expect(called("member_account_request_withdraw")).toHaveLength(1);
    // Never armed, so the link delivered earlier is still the one that works.
    expect(called("member_account_link_arm")).toEqual([]);
    const request = sendMemberLinkConfirmEmail.mock.calls[0][1] as { confirmLink: string };
    const token = request.confirmLink.replace("https://two42.example/link-account/", "");
    expect(logged()).not.toContain(token);
    expect(logged()).not.toContain("pat@example.test");
  });
});
