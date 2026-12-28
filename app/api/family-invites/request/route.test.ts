// The household invitee's request path: the invite row is the org anchor,
// the pending access_requests row it files carries that org and the invite
// token, and an address already pending or approved in that org is a 409.

import { beforeEach, describe, expect, it, vi } from "vitest";

const createServiceClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => createServiceClient(),
}));

const { POST } = await import("@/app/api/family-invites/request/route");

const TOKEN = "22222222-2222-4222-8222-222222222222";
const INVITE = {
  id: "inv-1",
  org_id: "org-1",
  token: TOKEN,
  invite_email: "Spouse@Example.test",
  accepted_at: null as string | null,
  family_members: { listed_as_adult: false },
};
const ADMIN_INVITED = { ...INVITE, family_members: { listed_as_adult: true } };
const EXPIRED = { status: "approved", signup_token: "t", token_expires_at: "2020-01-01T00:00:00Z" };

function makeClient(opts: {
  invite: typeof INVITE | null;
  existing?: { status: string; signup_token: string | null; token_expires_at: string | null }[];
  insertSpy?: (payload: unknown) => void;
  selectSpy?: (columns: string) => void;
}) {
  return {
    from(table: string) {
      if (table === "family_invites") {
        return {
          select: (columns: string) => {
            opts.selectSpy?.(columns);
            return {
              eq: () => ({
                maybeSingle: async () => ({ data: opts.invite, error: null }),
              }),
            };
          },
        };
      }
      if (table === "access_requests") {
        return {
          select: () => ({
            eq: () => ({
              ilike: () => ({
                in: async () => ({ data: opts.existing ?? [], error: null }),
              }),
            }),
          }),
          insert: async (payload: unknown) => {
            opts.insertSpy?.(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/family-invites/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  createServiceClient.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/family-invites/request", () => {
  it("files a pending request in the invite's org, for the invited address, carrying the token", async () => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE, insertSpy }));

    const res = await post({ token: TOKEN, name: "Sam", message: "  hi  " });

    expect(res.status).toBe(200);
    expect(insertSpy).toHaveBeenCalledWith({
      org_id: "org-1",
      name: "Sam",
      email: "Spouse@Example.test",
      message: "hi",
      invite_token: TOKEN,
      status: "pending",
    });
  });

  it("files a request over an expired approval for an adult a church admin invited", async () => {
    const insertSpy = vi.fn();
    const selectSpy = vi.fn();
    createServiceClient.mockResolvedValue(
      makeClient({
        invite: ADMIN_INVITED,
        existing: [EXPIRED],
        insertSpy,
        selectSpy,
      }),
    );

    expect((await post({ token: TOKEN, name: "Sam" })).status).toBe(200);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ invite_token: TOKEN, status: "pending" }));
    // The route casts this embedded read, so the type check can't see a column missing from it.
    expect(selectSpy).toHaveBeenCalledWith(
      expect.stringContaining("family_members!family_invites_family_member_id_fkey(listed_as_adult)"),
    );
  });

  it("answers 409 over an expired approval for anyone else", async () => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE, existing: [EXPIRED], insertSpy }));

    expect((await post({ token: TOKEN, name: "Sam" })).status).toBe(409);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["pending", { status: "pending", signup_token: null, token_expires_at: null }],
    ["approved with a link that works", { status: "approved", signup_token: "t", token_expires_at: "2999-01-01T00:00:00Z" }],
    ["approved with a link already used", { status: "approved", signup_token: null, token_expires_at: "2020-01-01T00:00:00Z" }],
  ])("answers 409 and files nothing when the address is already %s there", async (_case, row) => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: ADMIN_INVITED, existing: [row], insertSpy }));

    const res = await post({ token: TOKEN, name: "Sam" });

    expect(res.status).toBe(409);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown or already-claimed invite", async () => {
    createServiceClient.mockResolvedValue(makeClient({ invite: null }));
    expect((await post({ token: TOKEN, name: "Sam" })).status).toBe(404);

    createServiceClient.mockResolvedValue(
      makeClient({ invite: { ...INVITE, accepted_at: "2026-10-01T00:00:00Z" } }),
    );
    expect((await post({ token: TOKEN, name: "Sam" })).status).toBe(404);
  });

  it("accepts a name of exactly 120 characters", async () => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE, insertSpy }));
    const name = "n".repeat(120);

    const res = await post({ token: TOKEN, name });

    expect(res.status).toBe(200);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ name }));
  });

  it("answers 400 and files nothing for a name of 121 characters", async () => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE, insertSpy }));

    const res = await post({ token: TOKEN, name: "n".repeat(121) });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/120 characters or fewer/);
    expect(insertSpy).not.toHaveBeenCalled();
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it("measures the trimmed name, so surrounding spaces do not count", async () => {
    const insertSpy = vi.fn();
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE, insertSpy }));

    const res = await post({ token: TOKEN, name: `  ${"n".repeat(120)}  ` });

    expect(res.status).toBe(200);
    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ name: "n".repeat(120) }));
  });

  it("rejects a malformed token or a blank name before touching the database", async () => {
    createServiceClient.mockResolvedValue(makeClient({ invite: INVITE }));

    expect((await post({ token: "nope", name: "Sam" })).status).toBe(400);
    expect((await post({ token: TOKEN, name: "   " })).status).toBe(400);
    expect(createServiceClient).not.toHaveBeenCalled();
  });
});
