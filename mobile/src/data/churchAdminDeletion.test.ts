import type { SupabaseClient } from "@supabase/supabase-js";

import { deleteMember, memberDeletionReview } from "./churchAdminDeletion";

jest.mock("@/config", () => ({ webUrl: (p: string) => `https://two42.io${p}` }));

const client = {
  auth: { getSession: async () => ({ data: { session: { access_token: "t" } }, error: null }) },
} as unknown as SupabaseClient;

function respond(status: number, body: unknown, contentType = "application/json") {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => new Response(text, { status, headers: { "Content-Type": contentType } }));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

function unreachable() {
  const fetchMock = jest.fn(async (): Promise<Response> => {
    throw new TypeError("Network request failed");
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const summary = {
  name: "Ann Lee",
  lastChurchAdmin: false,
  platformOperator: false,
  groupContent: { kind: "counts", fundsPassedOn: 0, fundsNeedingRecipient: 1, groupsLosingLeader: 2 },
  household: { name: "Lee", shared: false, entries: ["Kid Lee"] },
};

describe("memberDeletionReview", () => {
  it("reads the summary from the web route and words it for a church admin", async () => {
    const fetchMock = respond(200, summary);
    const review = await memberDeletionReview(client, "p1");
    expect(fetchMock.mock.calls[0][0]).toBe("https://two42.io/api/admin/members/p1");
    expect(review.kind).toBe("review");
    if (review.kind !== "review") return;
    expect(review.copy.title).toBe("Delete Ann Lee's account?");
    expect(review.copy.goes).toContain("The Lee household, and the people listed in it: Kid Lee");
    expect(review.copy.stays).toContain("2 groups with no leader until a church admin adds one");
  });

  it("refuses the last church admin and a platform operator with the web's reasons", async () => {
    respond(200, { ...summary, lastChurchAdmin: true });
    expect(await memberDeletionReview(client, "p1")).toEqual({
      kind: "refused",
      message: "A church needs at least one church admin, so add another before deleting this account.",
    });
    respond(200, { ...summary, platformOperator: true });
    expect((await memberDeletionReview(client, "p1")).kind).toBe("refused");
  });

  it("says an account already gone is gone, and anything else is a failure", async () => {
    respond(404, { error: "Not found" });
    expect(await memberDeletionReview(client, "p1")).toEqual({ kind: "gone", message: "That account is already deleted." });
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    expect((await memberDeletionReview(client, "p1")).kind).toBe("failed");
    respond(200, { name: "Ann Lee" });
    expect((await memberDeletionReview(client, "p1")).kind).toBe("failed");
    unreachable();
    expect((await memberDeletionReview(client, "p1")).kind).toBe("failed");
  });
});

describe("deleteMember", () => {
  it("sends one DELETE and is deleted only on the route's own answer", async () => {
    const fetchMock = respond(200, { ok: true, photosNotRemoved: 0 });
    expect(await deleteMember(client, "p1")).toEqual({ kind: "deleted", notice: null });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("reports photos left behind instead of a clean delete", async () => {
    respond(200, { ok: true, photosNotRemoved: 2 });
    expect(await deleteMember(client, "p1")).toEqual({
      kind: "deleted",
      notice: "The account is deleted, but 2 photos are still stored and need removing by hand.",
    });
  });

  it("never reads a refusal, a server error, a sign-in page or no answer as a delete", async () => {
    respond(409, { error: "last_church_admin" });
    expect(await deleteMember(client, "p1")).toEqual({
      kind: "failed",
      message: "A church needs at least one church admin, so add another before deleting this account.",
    });
    respond(500, { error: "Failed to delete" });
    expect((await deleteMember(client, "p1")).kind).toBe("failed");
    respond(403, { error: "own_account" });
    expect((await deleteMember(client, "p1")).kind).toBe("failed");
    respond(200, "<!doctype html><title>Sign in</title>", "text/html");
    expect((await deleteMember(client, "p1")).kind).toBe("failed");
    const fetchMock = unreachable();
    expect((await deleteMember(client, "p1")).kind).toBe("failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says an account someone else deleted first is already gone", async () => {
    respond(404, { error: "Not found" });
    expect(await deleteMember(client, "p1")).toEqual({ kind: "gone", message: "That account is already deleted." });
  });
});
