// The new-person path of a group invite: the route mints the signup token,
// hands it to group_invite_redeem(), mails the link, and
// clears the token on (id, org_id) when the mail never left. Mocks the
// service client, the sender and the branding directly. Each
// request comes from its own address unless a test names one, so the
// route's per-address attempt limit only trips where a test means it to.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { JOIN_TRIES_TEXT } from "@/lib/groups/invites";

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => createServiceClient(),
}));

const sendGroupInviteEmail = vi.fn();
const sendInviteEmail = vi.fn();
vi.mock("@/lib/email/resend", () => ({
  sendGroupInviteEmail: (...args: unknown[]) => sendGroupInviteEmail(...args),
  sendInviteEmail: (...args: unknown[]) => sendInviteEmail(...args),
}));

const resolveEmailBranding = vi.fn();
vi.mock("@/lib/email/identity", () => ({
  resolveEmailBranding: (...args: unknown[]) => resolveEmailBranding(...args),
}));


const { POST } = await import("@/app/api/join/[token]/route");

const TOKEN = "11111111-1111-4111-8111-111111111111";
const ROW = {
  org_id: "org-1",
  group_id: "group-1",
  group_name: "Tuesday Table",
  access_request_id: "req-1",
  outcome: "signup_sent",
};

function makeClient(opts: {
  rpc: { data: unknown; error: { code: string; message: string } | null };
  updateEqSpy?: (col: string, val: unknown) => void;
}) {
  const rpc = vi.fn(async () => opts.rpc);
  return {
    client: {
      rpc,
      from(table: string) {
        if (table !== "access_requests") throw new Error(`unexpected table ${table}`);
        return {
          update: () => ({
            eq(col: string, val: unknown) {
              opts.updateEqSpy?.(col, val);
              return this;
            },
            then: (resolve: (v: unknown) => unknown) =>
              Promise.resolve({ data: null, error: null }).then(resolve),
          }),
        };
      },
    },
    rpc,
  };
}

let nextAddress = 0;

function post(body: unknown, token = TOKEN, address = `10.0.0.${++nextAddress}`) {
  return POST(
    new Request(`http://localhost/api/join/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": address },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token }) },
  );
}

beforeEach(() => {
  createServiceClient.mockReset();
  sendGroupInviteEmail.mockReset().mockResolvedValue(undefined);
  sendInviteEmail.mockReset().mockResolvedValue(undefined);
  resolveEmailBranding.mockReset().mockResolvedValue({
    orgName: "Grace Fellowship",
    fromAddress: "noreply@grace.church",
    baseUrl: "https://grace.church",
    accent: "#B85C38",
    replyTo: null,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/join/[token]", () => {
  it("mails nothing and says the request is pending when the church asks a church admin first", async () => {
    const updateEqSpy = vi.fn();
    const { client } = makeClient({ rpc: { data: [{ ...ROW, outcome: "requested" }], error: null }, updateEqSpy });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: false, pending: true });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    expect(sendInviteEmail).not.toHaveBeenCalled();
    expect(updateEqSpy).not.toHaveBeenCalled();
  });

  it("mails nothing and says the leaders decide when the link asks first", async () => {
    const { client } = makeClient({ rpc: { data: [{ ...ROW, outcome: "awaiting_leader" }], error: null } });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: false, pending: true, awaiting: "leader" });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it.each([undefined, "joined"])("mails nothing when the redeem outcome is %s", async (outcome) => {
    const { client } = makeClient({ rpc: { data: [{ ...ROW, outcome }], error: null } });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(500);
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    expect(sendInviteEmail).not.toHaveBeenCalled();
  });

  it("redeems and mails the minted token", async () => {
    const { client, rpc } = makeClient({ rpc: { data: [ROW], error: null } });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, emailSent: true, groupName: "Tuesday Table" });
    const args = rpc.mock.calls[0] as unknown as [string, Record<string, string>];
    expect(args[0]).toBe("group_invite_redeem");
    expect(args[1]._token).toBe(TOKEN);
    expect(args[1]._signup_token).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveEmailBranding).toHaveBeenCalledWith("org-1");
    expect(sendGroupInviteEmail).toHaveBeenCalledTimes(1);
    const [to, name, groupName, link] = sendGroupInviteEmail.mock.calls[0];
    expect(to).toBe("ada@example.test");
    expect(name).toBe("Ada");
    expect(groupName).toBe("Tuesday Table");
    expect(link).toContain(`/setup-account?token=${args[1]._signup_token}`);
  });

  it("names the group the redeem returns, and none when an earlier approval names none", async () => {
    const { client, rpc } = makeClient({
      rpc: { data: [{ ...ROW, group_id: null, group_name: null }], error: null },
    });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(await res.json()).toEqual({ success: true, emailSent: true, groupName: null });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
    const args = rpc.mock.calls[0] as unknown as [string, Record<string, string>];
    const [to, name, link] = sendInviteEmail.mock.calls[0];
    expect(to).toBe("ada@example.test");
    expect(name).toBe("Ada");
    expect(link).toContain(`/setup-account?token=${args[1]._signup_token}`);
  });

  it("answers a dead link with the one generic 404 and sends nothing", async () => {
    const { client } = makeClient({ rpc: { data: null, error: { code: "GI001", message: "dead" } } });
    createServiceClient.mockResolvedValue(client);

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "This link isn't valid anymore. Ask a leader of the group for a new one.",
    });
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
  });

  it("answers an address that cannot sign up with 409 whichever code the RPC raised", async () => {
    for (const code of ["GI003", "GI004", "GI006"]) {
      const { client } = makeClient({ rpc: { data: null, error: { code, message: code } } });
      createServiceClient.mockResolvedValue(client);
      const res = await post({ name: "Ada", email: "ada@example.test" });
      expect(res.status, code).toBe(409);
    }
    expect(sendGroupInviteEmail).not.toHaveBeenCalled();
  });

  it("rejects a malformed token or body before touching the database", async () => {
    createServiceClient.mockResolvedValue(makeClient({ rpc: { data: [ROW], error: null } }).client);

    expect((await post({ name: "Ada", email: "ada@example.test" }, "not-a-uuid")).status).toBe(404);
    expect((await post({ name: "", email: "ada@example.test" })).status).toBe(400);
    expect((await post({ name: "Ada", email: "not-an-email" })).status).toBe(400);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("clears the token on (id, org_id) and returns 500 when the email fails to send", async () => {
    const updateEqSpy = vi.fn();
    const { client } = makeClient({ rpc: { data: [ROW], error: null }, updateEqSpy });
    createServiceClient.mockResolvedValue(client);
    sendGroupInviteEmail.mockRejectedValue(new Error("Resend rejected the request"));

    const res = await post({ name: "Ada", email: "ada@example.test" });

    expect(res.status).toBe(500);
    expect(updateEqSpy).toHaveBeenCalledWith("id", "req-1");
    expect(updateEqSpy).toHaveBeenCalledWith("org_id", "org-1");
  });

  it("refuses a sixth try on one link from one address within the window", async () => {
    const { client, rpc } = makeClient({ rpc: { data: [ROW], error: null } });
    createServiceClient.mockResolvedValue(client);
    const body = { name: "Ada", email: "ada@example.test" };
    const otherToken = "22222222-2222-4222-8222-222222222222";

    for (let i = 0; i < 5; i++) {
      expect((await post(body, TOKEN, "203.0.113.7")).status).toBe(200);
    }
    const refused = await post(body, TOKEN, "203.0.113.7");

    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      error: JOIN_TRIES_TEXT,
    });
    expect(rpc).toHaveBeenCalledTimes(5);
    expect((await post(body, TOKEN, "203.0.113.8")).status).toBe(200);
    expect((await post(body, otherToken, "203.0.113.7")).status).toBe(200);
  });

  it("counts every letter-case spelling of one link against the same tries", async () => {
    const { client, rpc } = makeClient({ rpc: { data: [ROW], error: null } });
    createServiceClient.mockResolvedValue(client);
    const body = { name: "Ada", email: "ada@example.test" };
    const mixed = "AAAAAAAA-aaaa-4AAA-8aaa-AAAAAAAAAAAA";
    const variants = [mixed, mixed.toLowerCase(), mixed.toUpperCase(), "aaaaaaaa-AAAA-4aaa-8AAA-aaaaaaaaaaaa", "Aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"];

    for (const variant of variants) {
      expect((await post(body, variant, "203.0.113.9")).status).toBe(200);
    }
    const refused = await post(body, "aAaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "203.0.113.9");

    expect(refused.status).toBe(429);
    expect(rpc).toHaveBeenCalledTimes(5);
  });
});
