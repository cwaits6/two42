import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: unknown };
type Call = { client: "request" | "service"; table: string; op: "select" | "update"; payload?: unknown; filters: unknown[][] };

const calls: Call[] = [];
const user = { value: { id: "manager" } as { id: string } | null };
const orgId = { value: "org-a" as string | null };
let respond: (call: Call) => Result = () => ({ data: [], error: null });

function client(kind: Call["client"]) {
  return {
    auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
    from(table: string) {
      const call: Call = { client: kind, table, op: "select", filters: [] };
      const builder = {
        select: () => builder,
        update(payload: unknown) {
          call.op = "update";
          call.payload = payload;
          return builder;
        },
        eq: (...args: unknown[]) => (call.filters.push(["eq", ...args]), builder),
        is: (...args: unknown[]) => (call.filters.push(["is", ...args]), builder),
        not: (...args: unknown[]) => (call.filters.push(["not", ...args]), builder),
        or: (...args: unknown[]) => (call.filters.push(["or", ...args]), builder),
        maybeSingle() {
          calls.push(call);
          return Promise.resolve(respond(call));
        },
        then(resolve: (v: Result) => unknown) {
          calls.push(call);
          return Promise.resolve(respond(call)).then(resolve);
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => Promise.resolve(client("request")),
  createServiceClient: () => Promise.resolve(client("service")),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve(orgId.value) }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { POST } = await import("@/app/api/group-invites/[inviteId]/revoke/route");

const INVITE = "11111111-1111-4111-8111-111111111111";
const EARLIER = "2026-01-01T00:00:00.000Z";
const revoke = (inviteId = INVITE) => POST(new Request("https://two42.example"), { params: Promise.resolve({ inviteId }) });

const isRevoke = (c: Call) => c.client === "request" && c.table === "group_invites" && c.op === "update";
const isRead = (c: Call) => c.client === "request" && c.table === "group_invites" && c.op === "select";
const isExpire = (c: Call) => c.client === "service" && c.table === "access_requests" && c.op === "update";

function responds(opts: { revoked?: Result; read?: Result; expire?: Result }) {
  respond = (call) => {
    if (isRevoke(call)) return opts.revoked ?? { data: [{ revoked_at: (call.payload as { revoked_at: string }).revoked_at }], error: null };
    if (isRead(call)) return opts.read ?? { data: null, error: null };
    if (isExpire(call)) return opts.expire ?? { data: null, error: null };
    throw new Error(`unexpected ${call.client} ${call.op} on ${call.table}`);
  };
}

beforeEach(() => {
  calls.length = 0;
  user.value = { id: "manager" };
  orgId.value = "org-a";
  logError.mockReset();
  responds({});
});

describe("POST /api/group-invites/[inviteId]/revoke", () => {
  it("revokes the link on the caller's own client, then expires its unused setup links in the caller's church", async () => {
    const res = await revoke();
    expect(res.status).toBe(200);
    const revoked = calls.find(isRevoke)!;
    const { revoked_at } = revoked.payload as { revoked_at: string };
    expect(await res.json()).toEqual({ revoked_at });
    expect(revoked.filters).toEqual([
      ["eq", "id", INVITE],
      ["eq", "org_id", "org-a"],
      ["is", "revoked_at", null],
    ]);
    const expired = calls.find(isExpire)!;
    expect(expired.payload).toEqual({ token_expires_at: revoked_at });
    expect(expired.filters).toEqual([
      ["eq", "org_id", "org-a"],
      ["eq", "group_invite_id", INVITE],
      ["eq", "status", "approved"],
      ["not", "signup_token", "is", null],
      ["or", `token_expires_at.is.null,token_expires_at.gt.${revoked_at}`],
    ]);
  });

  it("still revokes a link that has no setup links outstanding", async () => {
    responds({ expire: { data: [], error: null } });
    expect((await revoke()).status).toBe(200);
  });

  it("answers a link the caller cannot manage, or in another church, with a 404 and writes nothing with the service key", async () => {
    responds({ revoked: { data: [], error: null }, read: { data: null, error: null } });
    expect((await revoke()).status).toBe(404);
    expect(calls.some(isExpire)).toBe(false);
  });

  it("expires the setup links again for a link already revoked, keeping its revoke time", async () => {
    responds({ revoked: { data: [], error: null }, read: { data: { revoked_at: EARLIER }, error: null } });
    const res = await revoke();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked_at: EARLIER });
    expect(calls.some(isExpire)).toBe(true);
  });

  it("fails, and logs, when the setup links could not be expired", async () => {
    responds({ expire: { data: null, error: { code: "XX000", message: "boom" } } });
    expect((await revoke()).status).toBe(500);
    expect(logError).toHaveBeenCalledWith(
      "Group invite revoke: expiring its setup links failed",
      expect.anything(),
      expect.objectContaining({ route: "/api/group-invites/[inviteId]/revoke" }),
    );
  });

  it("fails without touching setup links when the revoke itself fails", async () => {
    responds({ revoked: { data: null, error: { code: "XX000", message: "boom" } } });
    expect((await revoke()).status).toBe(500);
    expect(calls.some(isExpire)).toBe(false);
  });

  it("refuses someone signed out, or with no church, before any write", async () => {
    user.value = null;
    expect((await revoke()).status).toBe(401);
    user.value = { id: "manager" };
    orgId.value = null;
    expect((await revoke()).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("404s a malformed invite id before any query", async () => {
    expect((await revoke("nope")).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
