import { beforeEach, describe, expect, it, vi } from "vitest";

const REPORT = "33333333-3333-4333-8333-333333333333";
let gate: { ok: true; supabase: unknown } | { ok: false; status: 401 | 403 };
let rpcError: { code: string; message: string } | null;
const rpc = vi.fn();

vi.mock("@/lib/members/access", () => ({
  requireOrgAdmin: async () => gate,
}));

const { POST } = await import("@/app/api/admin/reports/[id]/remove/route");

function remove(id: string) {
  return POST(new Request(`http://localhost/api/admin/reports/${id}/remove`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  rpcError = null;
  rpc.mockReset();
  gate = {
    ok: true,
    supabase: {
      rpc: async (...args: unknown[]) => {
        rpc(...args);
        return { error: rpcError };
      },
    },
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/admin/reports/[id]/remove", () => {
  it("removes the message as the church admin", async () => {
    expect((await remove(REPORT)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("report_remove_message", { _report_id: REPORT });
  });

  it.each([401, 403] as const)("passes the gate's %i through and removes nothing", async (status) => {
    gate = { ok: false, status };
    expect((await remove(REPORT)).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a malformed id or a report the caller can't see", async () => {
    expect((await remove("nope")).status).toBe(404);
    rpcError = { code: "MS006", message: "no such report" };
    expect((await remove(REPORT)).status).toBe(404);
  });

  it("answers 404 when the message was deleted with its event", async () => {
    rpcError = { code: "MS006", message: "the message was already deleted" };
    expect((await remove(REPORT)).status).toBe(404);
  });

  it("answers 403 when the database says the caller is not a church admin", async () => {
    rpcError = { code: "MS003", message: "only a church admin can remove a message" };
    expect((await remove(REPORT)).status).toBe(403);
  });

  it("answers 500 when the removal fails otherwise", async () => {
    rpcError = { code: "XX000", message: "boom" };
    expect((await remove(REPORT)).status).toBe(500);
  });
});
