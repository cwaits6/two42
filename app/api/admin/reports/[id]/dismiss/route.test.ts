import { beforeEach, describe, expect, it, vi } from "vitest";

const REPORT = "33333333-3333-4333-8333-333333333333";
let gate: { ok: true; supabase: unknown } | { ok: false; status: 401 | 403 };
let rpcError: { code: string; message: string } | null;
const rpc = vi.fn();

vi.mock("@/lib/members/access", () => ({
  requireOrgAdmin: async () => gate,
}));

const { POST } = await import("@/app/api/admin/reports/[id]/dismiss/route");

function dismiss(id: string) {
  return POST(new Request(`http://localhost/api/admin/reports/${id}/dismiss`, { method: "POST" }), {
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

describe("POST /api/admin/reports/[id]/dismiss", () => {
  it("dismisses the report as the church admin", async () => {
    expect((await dismiss(REPORT)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("report_dismiss", { _report_id: REPORT });
  });

  it.each([401, 403] as const)("passes the gate's %i through and dismisses nothing", async (status) => {
    gate = { ok: false, status };
    expect((await dismiss(REPORT)).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a malformed id or a report the caller can't see", async () => {
    expect((await dismiss("nope")).status).toBe(404);
    rpcError = { code: "MS006", message: "no such report" };
    expect((await dismiss(REPORT)).status).toBe(404);
  });

  it("answers 500 when the dismiss fails otherwise", async () => {
    rpcError = { code: "XX000", message: "boom" };
    expect((await dismiss(REPORT)).status).toBe(500);
  });
});
