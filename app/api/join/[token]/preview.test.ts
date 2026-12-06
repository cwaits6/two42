// GET /api/join/[token]: the join page's lookup for the phone app. The
// lookup itself is the join page's; these pin what each caller is answered.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INVITE_INVALID_TEXT, JOIN_TRIES_TEXT } from "@/lib/groups/invites";

const loadGroupInvite = vi.fn();
vi.mock("@/lib/groups/inviteLookup", async (original) => ({
  ...(await original<typeof import("@/lib/groups/inviteLookup")>()),
  loadGroupInvite: (...args: unknown[]) => loadGroupInvite(...args),
}));

const getOptionalUser = vi.fn();
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: () => getOptionalUser() }));

let rows: Record<string, { data: unknown; error: unknown }> = {};
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => {
    throw new Error("the preview reads no token table itself");
  },
  createClient: async () => ({
    from(table: string) {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) chain[m] = () => chain;
      chain.maybeSingle = async () => rows[table];
      return chain;
    },
  }),
}));

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...a: unknown[]) => logError(...a), logWarn: vi.fn() }));

const { GET } = await import("@/app/api/join/[token]/route");

const TOKEN = "11111111-1111-4111-8111-111111111111";
const LIVE = {
  kind: "live",
  invite: { id: "inv", orgId: "org-1", groupId: "group-1", groupName: "Tuesday Table", orgName: "Grace Fellowship" },
};
let address = 0;
const get = (token = TOKEN, from = `10.0.0.${++address}`) =>
  GET(new Request(`http://localhost/api/join/${token}`, { headers: { "x-forwarded-for": from } }), {
    params: Promise.resolve({ token }),
  });

beforeEach(() => {
  loadGroupInvite.mockReset();
  getOptionalUser.mockReset();
  logError.mockReset();
  rows = {};
});

describe("GET /api/join/[token]", () => {
  it("answers the invalid message for a token that is not a uuid, without a lookup", async () => {
    const response = await get("not-a-token");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: INVITE_INVALID_TEXT });
    expect(loadGroupInvite).not.toHaveBeenCalled();
  });

  it("answers the invalid message for a dead link", async () => {
    loadGroupInvite.mockResolvedValue({ kind: "invalid" });
    const response = await get();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: INVITE_INVALID_TEXT });
  });

  it("answers the join page's failure when the lookup fails", async () => {
    loadGroupInvite.mockResolvedValue({ kind: "error", error: { code: "500" }, step: "group_invites" });
    const response = await get();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Couldn't load this invite." });
  });

  it("names the group and church to a signed-out caller", async () => {
    loadGroupInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue(null);
    const response = await get();
    expect(await response.json()).toEqual({
      groupId: "group-1",
      groupName: "Tuesday Table",
      orgName: "Grace Fellowship",
      viewer: "signed_out",
    });
    expect(loadGroupInvite).toHaveBeenCalledWith(TOKEN);
  });

  it.each([
    ["a member of the church not in the group", { org_id: "org-1", role: "member" }, null, "can_join"],
    ["a member already in the group", { org_id: "org-1", role: "member" }, { id: "gm" }, "member"],
    ["an account in another church", { org_id: "org-2", role: "member" }, null, "different_account"],
    ["an account waiting for approval", { org_id: "org-1", role: "pending" }, null, "different_account"],
  ])("tells %s which step they see", async (_who, profile, membership, viewer) => {
    loadGroupInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue({ id: "user-1" });
    rows = { profiles: { data: profile, error: null }, group_members: { data: membership, error: null } };
    const body = await (await get()).json();
    expect(body.viewer).toBe(viewer);
  });

  it("fails without a step when the caller's own rows can't be read", async () => {
    loadGroupInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue({ id: "user-1" });
    rows = { profiles: { data: null, error: { code: "500" } }, group_members: { data: null, error: null } };
    const response = await get();
    expect(response.status).toBe(500);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(TOKEN);
  });

  it("limits previews from one address", async () => {
    loadGroupInvite.mockResolvedValue({ kind: "invalid" });
    let last: Response | undefined;
    for (let i = 0; i < 21; i++) last = await get(TOKEN, "10.9.9.9");
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({ error: JOIN_TRIES_TEXT });
  });
});
