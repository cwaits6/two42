// POST /api/family-invites/preview: the household join page's lookup for the
// phone app. The lookup is the page's own; these pin each caller's answer.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HOUSEHOLD_INVITE_INVALID_TEXT } from "@/lib/groups/invites";

const loadHouseholdInvite = vi.fn();
vi.mock("@/lib/households/inviteLookup", () => ({
  loadHouseholdInvite: (...args: unknown[]) => loadHouseholdInvite(...args),
}));

const getOptionalUser = vi.fn();
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: () => getOptionalUser() }));

let profile: { data: unknown; error: unknown } = { data: null, error: null };
const selected: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from() {
      const chain: Record<string, unknown> = {};
      chain.select = (columns: string) => (selected.push(columns), chain);
      chain.eq = () => chain;
      chain.maybeSingle = async () => profile;
      return chain;
    },
  }),
}));

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...a: unknown[]) => logError(...a), logWarn: vi.fn() }));

const { POST } = await import("./route");

const TOKEN = "22222222-2222-4222-8222-222222222222";
const LIVE = {
  kind: "live",
  live: {
    invite: { org_id: "org-1", family_id: "fam-1", invite_email: "sam@example.test", accepted_at: null },
    member: { first_name: "Sam", last_name: "Rivera", family_id: "fam-1", claimed_profile_id: null },
    familyName: "Rivera",
    memberName: "Sam Rivera",
  },
};
let address = 0;
const post = (body: unknown, from = `10.1.0.${++address}`) =>
  POST(
    new Request("http://localhost/api/family-invites/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": from },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  loadHouseholdInvite.mockReset();
  getOptionalUser.mockReset();
  logError.mockReset();
  profile = { data: null, error: null };
  selected.length = 0;
});

describe("POST /api/family-invites/preview", () => {
  it("answers the invalid message without a token", async () => {
    const response = await post({});
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: HOUSEHOLD_INVITE_INVALID_TEXT });
    expect(loadHouseholdInvite).not.toHaveBeenCalled();
  });

  it("answers the invalid message for a token that isn't a uuid, past the try limit", async () => {
    for (let i = 0; i < 50; i++) {
      const response = await post({ token: "not-a-uuid" }, "10.9.9.9");
      expect(response.status).toBe(404);
    }
    expect(loadHouseholdInvite).not.toHaveBeenCalled();
  });

  it("answers the invalid message for a dead link", async () => {
    loadHouseholdInvite.mockResolvedValue({ kind: "invalid" });
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: HOUSEHOLD_INVITE_INVALID_TEXT });
  });

  it("answers the page's failure when the lookup fails", async () => {
    loadHouseholdInvite.mockResolvedValue({ kind: "error", error: { code: "500" } });
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Couldn't load this invite." });
  });

  it("shows a signed-out caller who they were invited as and the address the request uses", async () => {
    loadHouseholdInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue(null);
    expect(await (await post({ token: TOKEN })).json()).toEqual({
      memberName: "Sam Rivera",
      familyName: "Rivera",
      inviteEmail: "sam@example.test",
      viewer: "signed_out",
    });
    expect(loadHouseholdInvite).toHaveBeenCalledWith(TOKEN);
  });

  it.each([
    ["the invited address with no household", "sam@example.test", { org_id: "org-1", role: "member", family_id: null }, "can_join"],
    ["the invited address in another household", "sam@example.test", { org_id: "org-1", role: "member", family_id: "fam-2" }, "other_household"],
    ["another address", "someone@example.test", { org_id: "org-1", role: "member", family_id: null }, "different_account"],
  ])("tells %s which step they see, and never the invited address", async (_who, email, row, viewer) => {
    loadHouseholdInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue({ id: "user-1", email });
    profile = { data: row, error: null };
    const body = await (await post({ token: TOKEN })).json();
    expect(body).toEqual({ memberName: "Sam Rivera", familyName: "Rivera", viewer });
    expect(selected).toEqual(["org_id, role, family_id"]);
  });

  it("answers the invalid message to a caller in another church", async () => {
    loadHouseholdInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue({ id: "user-1", email: "sam@example.test" });
    profile = { data: { org_id: "org-2", role: "member", family_id: null }, error: null };
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(404);
  });

  it("fails without a step when the caller's profile can't be read, and logs no token", async () => {
    loadHouseholdInvite.mockResolvedValue(LIVE);
    getOptionalUser.mockResolvedValue({ id: "user-1", email: "sam@example.test" });
    profile = { data: null, error: { code: "500" } };
    const response = await post({ token: TOKEN });
    expect(response.status).toBe(500);
    expect(JSON.stringify(logError.mock.calls)).not.toContain(TOKEN);
  });
});
