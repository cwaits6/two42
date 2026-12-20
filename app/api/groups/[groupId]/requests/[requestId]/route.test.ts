import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };

const GROUP = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const user = { value: { id: "leader" } as { id: string } | null };
const orgId = { value: "org-a" as string | null };
let rpcResult: Result = { data: null, error: null };
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const serviceUpdates: { payload: unknown; filters: unknown[][] }[] = [];
let storeRows: unknown[] = [{ id: REQUEST }];
let undoRows: unknown[] = [{ id: REQUEST }];

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ name, args });
    return Promise.resolve(rpcResult);
  },
};
const serviceClient = {
  from: () => ({
    update(payload: unknown) {
      const call = { payload, filters: [] as unknown[][] };
      serviceUpdates.push(call);
      const builder = {
        eq: (...args: unknown[]) => (call.filters.push(args), builder),
        is: (...args: unknown[]) => (call.filters.push(["is", ...args]), builder),
        or: (...args: unknown[]) => (call.filters.push(["or", ...args]), builder),
        select: () => builder,
        then: (resolve: (v: Result) => unknown) =>
          Promise.resolve({ data: serviceUpdates.length === 1 ? storeRows : undoRows, error: null }).then(resolve),
      };
      return builder;
    },
  }),
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve(requestClient),
  createServiceClient: () => Promise.resolve(serviceClient),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve(orgId.value) }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...a: unknown[]) => logError(...a), logWarn: vi.fn() }));
const sendSetupLinkEmail = vi.fn();
vi.mock("@/lib/email/setupLink", () => ({ sendSetupLinkEmail: (...a: unknown[]) => sendSetupLinkEmail(...a) }));
const sendGroupRequestApprovedEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({
  sendGroupRequestApprovedEmail: (...a: unknown[]) => sendGroupRequestApprovedEmail(...a),
}));
vi.mock("@/lib/email/identity", () => ({ resolveEmailBranding: async () => ({ orgName: "Grace" }) }));

const { POST } = await import("./route");

function post(body: unknown, groupId = GROUP, requestId = REQUEST) {
  return POST(
    new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ groupId, requestId }) },
  );
}

function reviewed(outcome: string, overrides: Record<string, unknown> = {}): Result {
  return {
    data: [
      {
        org_id: "org-a",
        group_id: GROUP,
        group_name: "Tuesday Class",
        name: "Ana Ruiz",
        email: "ana@example.test",
        outcome,
        ...overrides,
      },
    ],
    error: null,
  };
}

beforeEach(() => {
  user.value = { id: "leader" };
  orgId.value = "org-a";
  rpcResult = { data: null, error: null };
  rpcCalls.length = 0;
  serviceUpdates.length = 0;
  storeRows = [{ id: REQUEST }];
  undoRows = [{ id: REQUEST }];
  logError.mockReset();
  sendSetupLinkEmail.mockReset();
  sendGroupRequestApprovedEmail.mockReset();
});

describe("POST /api/groups/[groupId]/requests/[requestId]", () => {
  it("refuses a signed-out caller and a body without a decision", async () => {
    expect((await post({ approve: "yes" })).status).toBe(400);
    user.value = null;
    expect((await post({ approve: true })).status).toBe(401);
    expect(rpcCalls).toEqual([]);
  });

  it("stores and emails the setup link it minted when the approval lets them in", async () => {
    rpcResult = reviewed("signup_sent");
    const res = await post({ approve: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ outcome: "signup_sent" });
    expect(rpcCalls[0].name).toBe("review_group_access_request");
    expect(rpcCalls[0].args).toEqual({ _group_id: GROUP, _request_id: REQUEST, _approve: true });
    expect(serviceUpdates).toHaveLength(1);
    const token = (serviceUpdates[0].payload as { signup_token: string }).signup_token;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(serviceUpdates[0].filters).toEqual([
      ["id", REQUEST],
      ["org_id", "org-a"],
      ["status", "approved"],
      ["reviewed_by", "leader"],
      ["is", "signup_token", null],
    ]);
    expect(sendSetupLinkEmail).toHaveBeenCalledWith({
      orgId: "org-a",
      email: "ana@example.test",
      name: "Ana Ruiz",
      groupName: "Tuesday Class",
      signupToken: token,
    });
  });

  it("puts the request back to waiting, mailing nothing, when the token is not stored", async () => {
    rpcResult = reviewed("signup_sent");
    storeRows = [];
    expect((await post({ approve: true })).status).toBe(500);
    expect(sendSetupLinkEmail).not.toHaveBeenCalled();
    expect(serviceUpdates).toHaveLength(2);
    const token = (serviceUpdates[0].payload as { signup_token: string }).signup_token;
    expect(serviceUpdates[1].payload).toMatchObject({ status: "awaiting_leader", signup_token: null });
    // The store's error may hide a write that committed, so the undo matches
    // the minted token as well as no token.
    expect(serviceUpdates[1].filters).toEqual([
      ["id", REQUEST],
      ["org_id", "org-a"],
      ["status", "approved"],
      ["or", `signup_token.is.null,signup_token.eq.${token}`],
    ]);
  });

  it("puts the request back to waiting when the email never leaves", async () => {
    rpcResult = reviewed("signup_sent");
    sendSetupLinkEmail.mockRejectedValueOnce(new Error("down"));
    const res = await post({ approve: true });
    expect(res.status).toBe(500);
    expect(serviceUpdates).toHaveLength(2);
    const token = (serviceUpdates[0].payload as { signup_token: string }).signup_token;
    expect(serviceUpdates[1].payload).toMatchObject({ status: "awaiting_leader", signup_token: null });
    expect(serviceUpdates[1].filters).toEqual([
      ["id", REQUEST],
      ["org_id", "org-a"],
      ["status", "approved"],
      ["signup_token", token],
    ]);
  });

  it("says so when the undo changed no row", async () => {
    rpcResult = reviewed("signup_sent");
    sendSetupLinkEmail.mockRejectedValueOnce(new Error("down"));
    undoRows = [];
    expect((await post({ approve: true })).status).toBe(500);
    expect(logError.mock.calls.map((call) => call[0])).toContain(
      "Group access request review: setup email never sent AND the approval could not be undone; access_requests row is approved without a delivered token",
    );
  });

  it("sends nothing on a decline", async () => {
    rpcResult = reviewed("declined");
    const res = await post({ approve: false });
    expect(await res.json()).toEqual({ outcome: "declined" });
    expect(sendSetupLinkEmail).not.toHaveBeenCalled();
    expect(sendGroupRequestApprovedEmail).not.toHaveBeenCalled();
  });

  it("tells the person the church confirms next, with no setup link, under ask_admin", async () => {
    rpcResult = reviewed("church_admin");
    const res = await post({ approve: true });
    expect(await res.json()).toEqual({ outcome: "church_admin" });
    expect(sendSetupLinkEmail).not.toHaveBeenCalled();
    expect(sendGroupRequestApprovedEmail).toHaveBeenCalledWith(
      "ana@example.test",
      "Ana Ruiz",
      "Tuesday Class",
      { orgName: "Grace" },
    );
  });

  it("answers 404 when the request is gone or not the caller's to decide", async () => {
    rpcResult = { data: null, error: { code: "GJ004", message: "no" } };
    expect((await post({ approve: true })).status).toBe(404);
  });

  it("accepts a group id written in uppercase", async () => {
    rpcResult = reviewed("declined");
    const res = await post({ approve: false }, GROUP.toUpperCase());
    expect(res.status).toBe(200);
    expect(rpcCalls[0].args).toEqual({ _group_id: GROUP, _request_id: REQUEST, _approve: false });
  });

  it("mails nothing for a row of another group than the page's", async () => {
    rpcResult = reviewed("signup_sent", { group_id: "33333333-3333-4333-8333-333333333333" });
    expect((await post({ approve: true })).status).toBe(500);
    expect(sendSetupLinkEmail).not.toHaveBeenCalled();
  });
});
