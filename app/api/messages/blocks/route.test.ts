import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "aaaaaaaa-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
let user: { id: string } | null;
let orgId: string | null;
let insertError: { code: string; message: string } | null;
let deleteError: { message: string } | null;
let listRead: { data: { blocked_id: string; created_at: string }[] | null; error: { message: string } | null };
const inserted: unknown[] = [];
const filters: [string, unknown][] = [];
let deleted = false;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    rpc: async () => ({ data: orgId, error: null }),
    from: (table: string) => {
      expect(table).toBe("blocked_people");
      const chain = {
        select: () => chain,
        delete: () => {
          deleted = true;
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        order: async () => listRead,
        insert: async (row: unknown) => {
          inserted.push(row);
          return { error: insertError };
        },
        then: (resolve: (v: unknown) => void) => resolve({ error: deleteError }),
      };
      return chain;
    },
  }),
}));

const { GET, POST } = await import("@/app/api/messages/blocks/route");
const { DELETE } = await import("@/app/api/messages/blocks/[profileId]/route");

function block(body: unknown) {
  return POST(
    new Request("http://localhost/api/messages/blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function unblock(profileId: string) {
  return DELETE(new Request(`http://localhost/api/messages/blocks/${profileId}`, { method: "DELETE" }), {
    params: Promise.resolve({ profileId }),
  });
}

beforeEach(() => {
  user = { id: ME };
  orgId = "org-1";
  insertError = null;
  deleteError = null;
  listRead = { data: [{ blocked_id: THEM, created_at: "2026-12-17T12:00:00Z" }], error: null };
  inserted.length = 0;
  filters.length = 0;
  deleted = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/messages/blocks", () => {
  it("refuses a caller who isn't signed in", async () => {
    user = null;
    expect((await block({ profileId: THEM })).status).toBe(401);
    expect(inserted).toEqual([]);
  });

  it("blocks a person as the caller, leaving the org to its default", async () => {
    expect((await block({ profileId: THEM })).status).toBe(200);
    expect(inserted).toEqual([{ blocker_id: ME, blocked_id: THEM }]);
  });

  it("refuses blocking yourself or a malformed id", async () => {
    expect((await block({ profileId: ME })).status).toBe(400);
    expect((await block({ profileId: ME.toUpperCase() })).status).toBe(400);
    expect((await block({ profileId: "nope" })).status).toBe(400);
    expect(inserted).toEqual([]);
  });

  it("treats blocking someone already blocked as done", async () => {
    insertError = { code: "23505", message: "duplicate" };
    expect((await block({ profileId: THEM })).status).toBe(200);
  });

  it("answers 404 for a person who isn't in the caller's church", async () => {
    insertError = { code: "23503", message: "fk" };
    expect((await block({ profileId: THEM })).status).toBe(404);
  });

  it("answers 500 when the write fails otherwise", async () => {
    insertError = { code: "XX000", message: "boom" };
    expect((await block({ profileId: THEM })).status).toBe(500);
  });
});

describe("GET /api/messages/blocks", () => {
  it("lists the caller's own blocks in their org", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ blocked: [{ profileId: THEM, blockedAt: "2026-12-17T12:00:00Z" }] });
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["blocker_id", ME],
    ]);
  });

  it("fails closed when no org resolves", async () => {
    orgId = null;
    expect((await GET()).status).toBe(401);
  });

  it("answers 500 when the read fails", async () => {
    listRead = { data: null, error: { message: "boom" } };
    expect((await GET()).status).toBe(500);
  });
});

describe("DELETE /api/messages/blocks/[profileId]", () => {
  it("removes only the caller's own block in their org", async () => {
    expect((await unblock(THEM)).status).toBe(200);
    expect(deleted).toBe(true);
    expect(filters).toEqual([
      ["org_id", "org-1"],
      ["blocker_id", ME],
      ["blocked_id", THEM],
    ]);
  });

  it("refuses a malformed id and a caller who isn't signed in", async () => {
    expect((await unblock("nope")).status).toBe(400);
    user = null;
    expect((await unblock(THEM)).status).toBe(401);
    expect(deleted).toBe(false);
  });

  it("fails closed when no org resolves", async () => {
    orgId = null;
    expect((await unblock(THEM)).status).toBe(401);
    expect(deleted).toBe(false);
  });

  it("answers 500 when the delete fails", async () => {
    deleteError = { message: "boom" };
    expect((await unblock(THEM)).status).toBe(500);
  });
});
