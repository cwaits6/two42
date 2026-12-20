import { beforeEach, describe, expect, it, vi } from "vitest";

const REPORT = "33333333-3333-4333-8333-333333333333";
const ORG = "44444444-4444-4444-8444-444444444444";
let gate: { ok: true; supabase: unknown } | { ok: false; status: 401 | 403 };
let orgId: string | null;
let rpcResult: { data: unknown; error: { code: string; message: string } | null };
const rpc = vi.fn();
const removeAvatarObjects = vi.fn(async () => [] as string[]);

vi.mock("@/lib/members/access", () => ({ requireOrgAdmin: async () => gate }));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: async () => orgId }));
vi.mock("@/lib/storage/delete", () => ({
  removeAvatarObjects: (...args: unknown[]) => removeAvatarObjects(...(args as [])),
}));

const { POST: dismissPost } = await import("@/app/api/admin/reports/content/[id]/dismiss/route");
const { POST: deletePost } = await import("@/app/api/admin/reports/content/[id]/delete/route");

const call = (post: typeof dismissPost, id: string) =>
  post(new Request(`http://localhost/api/admin/reports/content/${id}`, { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  orgId = ORG;
  rpcResult = { data: null, error: null };
  rpc.mockReset();
  removeAvatarObjects.mockClear();
  gate = {
    ok: true,
    supabase: {
      rpc: async (...args: unknown[]) => {
        rpc(...args);
        return rpcResult;
      },
    },
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe.each([
  ["dismiss", dismissPost, "content_report_dismiss"],
  ["delete", deletePost, "content_report_delete"],
] as const)("POST /api/admin/reports/content/[id]/%s", (_name, post, fn) => {
  it("calls the function as the church admin", async () => {
    expect((await call(post, REPORT)).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(fn, { _report_id: REPORT });
  });

  it.each([401, 403] as const)("passes the gate's %i through and changes nothing", async (status) => {
    gate = { ok: false, status };
    expect((await call(post, REPORT)).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers 404 for a malformed id or a report that is gone, closed or in another church", async () => {
    expect((await call(post, "nope")).status).toBe(404);
    rpcResult = { data: null, error: { code: "CR006", message: "no such report" } };
    expect((await call(post, REPORT)).status).toBe(404);
  });

  it("answers 403 when the database says the caller is not a church admin", async () => {
    rpcResult = { data: null, error: { code: "CR003", message: "no" } };
    expect((await call(post, REPORT)).status).toBe(403);
  });

  it("answers 500 when it fails otherwise", async () => {
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect((await call(post, REPORT)).status).toBe(500);
  });
});

describe("POST /api/admin/reports/content/[id]/delete", () => {
  const PHOTO = `${ORG}/profiles/55555555-5555-4555-8555-555555555555/avatar.jpg`;

  it("says whether the post was still there", async () => {
    rpcResult = { data: { deleted: false, photo_url: null }, error: null };
    const response = await call(deletePost, REPORT);
    expect(await response.json()).toEqual({ ok: true, deleted: false });
    expect(removeAvatarObjects).not.toHaveBeenCalled();
  });

  it("removes a deleted profile photo's file, in the caller's church", async () => {
    rpcResult = {
      data: { deleted: true, photo_url: `http://127.0.0.1:54321/storage/v1/object/public/avatars/${PHOTO}` },
      error: null,
    };
    const response = await call(deletePost, REPORT);
    expect(await response.json()).toEqual({ ok: true, deleted: true });
    expect(removeAvatarObjects).toHaveBeenCalledWith(ORG, [PHOTO]);
  });

  it("never removes a file outside the church's profile photos", async () => {
    for (const path of [`${ORG}/families/f1/avatar.jpg`, "legacy-id/avatar.jpg", `other-org/profiles/p1/avatar.jpg`]) {
      rpcResult = { data: { deleted: true, photo_url: `http://127.0.0.1:54321/storage/v1/object/public/avatars/${path}` }, error: null };
      expect(await (await call(deletePost, REPORT)).json()).toEqual({ ok: true, deleted: true });
    }
    expect(removeAvatarObjects).not.toHaveBeenCalled();
  });

  it("deletes nothing when the caller's church can't be resolved", async () => {
    orgId = null;
    expect((await call(deletePost, REPORT)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
