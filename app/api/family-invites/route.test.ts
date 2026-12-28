// A child without an account can't be invited. The database refuses the insert,
// which this route answers as a 403 with no email sent.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn();
const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}));
const sendFamilyInviteEmail = vi.fn(async () => undefined);
vi.mock("@/lib/email/resend", () => ({
  sendFamilyInviteEmail: (...args: unknown[]) => (sendFamilyInviteEmail as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("@/lib/email/identity", () => ({
  resolveEmailBranding: async () => ({}),
}));

const { POST } = await import("@/app/api/family-invites/route");
const { CHILD_INVITE_REFUSED } = await import("@/lib/household");

function makeClient(opts: {
  member: { claimed_profile_id: string | null; listed_as_adult?: boolean } | null;
  insertError?: { code: string } | null;
  openInvites?: { token: string }[];
  openError?: { code: string } | null;
}) {
  const insert = vi.fn(() => ({
    select: () => ({
      single: async () =>
        opts.insertError
          ? { data: null, error: opts.insertError }
          : { data: { token: "tok", org_id: "org-1" }, error: null },
    }),
  }));
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from(table: string) {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { role: "member", family_id: "f1", first_name: "Henry", last_name: "M", preferred_name: null },
              }),
            }),
          }),
        };
      }
      if (table === "family_members") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: opts.member && { id: "m1", org_id: "org-1", family_id: "f1", first_name: "Jack", last_name: "M", ...opts.member },
                error: opts.member ? null : { code: "PGRST116" },
              }),
            }),
          }),
        };
      }
      if (table === "family_invites") {
        return {
          select: () => ({
            eq: () => ({
              is: async () =>
                opts.openError ? { data: null, error: opts.openError } : { data: opts.openInvites ?? [], error: null },
            }),
          }),
          insert,
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return { client, insert };
}

function post(inviteEmail = "kid@example.test") {
  return POST(
    new Request("http://localhost/api/family-invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ family_member_id: "m1", invite_email: inviteEmail }),
    }),
  );
}

describe("POST /api/family-invites", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("refuses a child without an account when the database raises it on the insert", async () => {
    const { client } = makeClient({
      member: { claimed_profile_id: null },
      insertError: { code: "HP002" },
    });
    createClient.mockResolvedValue(client);

    const res = await post();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: CHILD_INVITE_REFUSED });
    expect(sendFamilyInviteEmail).not.toHaveBeenCalled();
  });

  it("still fails other insert errors as a server error", async () => {
    const { client } = makeClient({
      member: { claimed_profile_id: null },
      insertError: { code: "23505" },
    });
    createClient.mockResolvedValue(client);

    expect((await post()).status).toBe(500);
  });

  it("invites an adult household member", async () => {
    const { client, insert } = makeClient({ member: { claimed_profile_id: null } });
    createClient.mockResolvedValue(client);

    const res = await post();

    expect(res.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(sendFamilyInviteEmail).toHaveBeenCalledTimes(1);
  });

  it("saves and mails the address trimmed and lowercased", async () => {
    const { client, insert } = makeClient({ member: { claimed_profile_id: null } });
    createClient.mockResolvedValue(client);

    expect((await post(" Kid@Example.COM ")).status).toBe(200);
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ invite_email: "kid@example.com" }),
    );
    expect(sendFamilyInviteEmail).toHaveBeenCalledWith(
      "kid@example.com",
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  describe("while an earlier invite is open", () => {
    const request = (over: object = {}) => ({
      invite_token: "old",
      status: "approved",
      signup_token: "setup",
      token_expires_at: "2020-01-01T00:00:00Z",
      ...over,
    });
    const serviceWith = (requests: object[], error: object | null = null) => {
      const eq = vi.fn(() => ({ in: async () => ({ data: error ? null : requests, error }) }));
      createServiceClient.mockResolvedValue({ from: () => ({ select: () => ({ eq }) }) });
      return eq;
    };
    const setUp = (openInvites = [{ token: "old" }], listed_as_adult = true) => {
      const { client, insert } = makeClient({ member: { claimed_profile_id: null, listed_as_adult }, openInvites });
      createClient.mockResolvedValue(client);
      return insert;
    };

    it("invites an adult a church admin invited again once the setup link has expired", async () => {
      const insert = setUp();
      const eq = serviceWith([request()]);
      expect((await post()).status).toBe(200);
      expect(insert).toHaveBeenCalledTimes(1);
      expect(eq).toHaveBeenCalledWith("org_id", "org-1");
    });

    it("answers 409 for anyone else, expired setup link or not", async () => {
      const insert = setUp([{ token: "old" }], false);
      serviceWith([request()]);
      expect((await post()).status).toBe(409);
      expect(insert).not.toHaveBeenCalled();
      expect(sendFamilyInviteEmail).not.toHaveBeenCalled();
    });

    it.each([
      ["nobody has asked for access", []],
      ["the setup link still works", [request({ token_expires_at: "2999-01-01T00:00:00Z" })]],
      ["a request waits for a church admin", [request({ status: "pending", signup_token: null })]],
    ])("answers 409 when %s", async (_case, requests) => {
      const insert = setUp();
      serviceWith(requests);
      expect((await post()).status).toBe(409);
      expect(insert).not.toHaveBeenCalled();
    });

    it("answers 409 when a newer invite is still good", async () => {
      const insert = setUp([{ token: "old" }, { token: "new" }]);
      serviceWith([request()]);
      expect((await post()).status).toBe(409);
      expect(insert).not.toHaveBeenCalled();
    });

    it("sends nothing when either read fails", async () => {
      const insert = setUp();
      serviceWith([], { code: "08006" });
      expect((await post()).status).toBe(500);
      const failed = makeClient({ member: { claimed_profile_id: null }, openError: { code: "08006" } });
      createClient.mockResolvedValue(failed.client);
      expect((await post()).status).toBe(500);
      expect(insert).not.toHaveBeenCalled();
      expect(failed.insert).not.toHaveBeenCalled();
    });
  });

  it("answers 404 for someone in another household, whose row RLS hides", async () => {
    const { client, insert } = makeClient({ member: null });
    createClient.mockResolvedValue(client);

    expect((await post()).status).toBe(404);
    expect(insert).not.toHaveBeenCalled();
    expect(sendFamilyInviteEmail).not.toHaveBeenCalled();
  });

  it("answers 409 for someone who already has an account", async () => {
    const { client, insert } = makeClient({ member: { claimed_profile_id: "p1" } });
    createClient.mockResolvedValue(client);

    expect((await post()).status).toBe(409);
    expect(insert).not.toHaveBeenCalled();
  });
});
