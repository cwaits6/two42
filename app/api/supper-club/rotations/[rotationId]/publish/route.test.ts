import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({
      auth: { getUser: () => Promise.resolve({ data: { user: { id: "leader" } } }) },
      rpc: (fn: string, args: unknown) => rpc(fn, args),
    }),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve("org-a") }));
const notifyTablesPublished = vi.fn();
vi.mock("@/lib/supperClub/notify", () => ({
  notifyTablesPublished: (...args: unknown[]) => notifyTablesPublished(...args),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after }));
/** What notify answers: how the send went, and the work the route runs once it has answered. */
const followUp = vi.fn(async () => {});
const notified = (result: { sent: number; failed: number; queued?: number }) => ({ result, followUp });

const { POST } = await import("@/app/api/supper-club/rotations/[rotationId]/publish/route");

const ROTATION = "11111111-1111-4111-8111-111111111111";
const publish = (rotationId = ROTATION, body?: unknown) =>
  POST(
    new Request("https://two42.example", body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ rotationId }) }
  );
const DRAFT = { version: 1, seed: 3, tables: [] };

describe("POST /api/supper-club/rotations/[rotationId]/publish", () => {
  beforeEach(() => {
    rpc.mockReset();
    notifyTablesPublished.mockReset();
    after.mockReset();
    followUp.mockClear();
  });

  it("answers someone who does not lead the group with a 404 and tells nobody", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "SC001", message: "no rotation" } });
    const res = await publish();
    expect(res.status).toBe(404);
    expect(notifyTablesPublished).not.toHaveBeenCalled();
  });

  it("refuses a draft the database finds wrong", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "SC002", message: "bad draft" } });
    expect((await publish()).status).toBe(400);
  });

  it("tells nobody when the rotation has ended", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "SC003", message: "not ready" } });
    expect((await publish()).status).toBe(409);
    expect(notifyTablesPublished).not.toHaveBeenCalled();
  });

  it("tells the people whose tables changed, in the caller's church, and reports those kept for the reset", async () => {
    rpc.mockResolvedValue({ data: [{ profile_id: "a" }, { profile_id: "b" }], error: null });
    notifyTablesPublished.mockResolvedValue(notified({ sent: 1, failed: 0, queued: 1 }));
    const res = await publish();
    expect(rpc).toHaveBeenCalledWith("supper_tables_publish", { _rotation_id: ROTATION });
    expect(notifyTablesPublished).toHaveBeenCalledWith("org-a", ROTATION, ["a", "b"]);
    expect(await res.json()).toEqual({ changed: 2, sent: 1, queued: 1, unsent: false });
  });

  it("reads the pushes' receipts once it has answered", async () => {
    rpc.mockResolvedValue({ data: [{ profile_id: "a" }], error: null });
    notifyTablesPublished.mockResolvedValue(notified({ sent: 1, failed: 0 }));
    await publish();
    expect(followUp).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0]();
    expect(followUp).toHaveBeenCalledTimes(1);
  });

  it("still answers that the tables are published when nobody could be told, and says they were not", async () => {
    rpc.mockResolvedValue({ data: [{ profile_id: "a" }], error: null });
    notifyTablesPublished.mockRejectedValue(new Error("down"));
    const res = await publish();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changed: 1, sent: 0, unsent: true });
  });

  it("names the confirmed draft to the database when the body carries one", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    notifyTablesPublished.mockResolvedValue(notified({ sent: 0, failed: 0, queued: 0 }));
    expect((await publish(ROTATION, { draft: DRAFT })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("supper_tables_publish", { _rotation_id: ROTATION, _draft: DRAFT });
  });

  it("publishes nothing and tells nobody when the tables changed after they were confirmed", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "SC006", message: "changed" } });
    const res = await publish(ROTATION, { draft: DRAFT });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "The tables changed since you confirmed them. Check them and publish again.",
      tablesChanged: true,
    });
    expect(notifyTablesPublished).not.toHaveBeenCalled();
  });

  it("refuses a confirmed draft that is not an object before any query", async () => {
    for (const draft of [null, "tables", [DRAFT]]) {
      expect((await publish(ROTATION, { draft })).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a body that names no draft rather than publishing the tables unconfirmed", async () => {
    for (const body of [{}, null, [], { drfat: DRAFT }]) {
      expect((await publish(ROTATION, body)).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a body that is not JSON rather than publishing the tables unconfirmed", async () => {
    const res = await POST(new Request("https://two42.example", { method: "POST", body: '{"draft":{"tab' }), {
      params: Promise.resolve({ rotationId: ROTATION }),
    });
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("publishes the saved draft unchecked when the request has no body", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    notifyTablesPublished.mockResolvedValue(notified({ sent: 0, failed: 0, queued: 0 }));
    expect((await publish()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("supper_tables_publish", { _rotation_id: ROTATION });
  });

  it("404s a malformed rotation id before any query", async () => {
    expect((await publish("nope")).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });
});
