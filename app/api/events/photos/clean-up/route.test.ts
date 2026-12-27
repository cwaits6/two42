import { beforeEach, describe, expect, it, vi } from "vitest";

let user: { id: string } | null;
let org: { data: string | null; error: { code: string } | null };
const removePendingEventPhotos = vi.hoisted(() => vi.fn(async () => [] as string[]));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => user }));
vi.mock("@/lib/storage/delete", () => ({ removePendingEventPhotos }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: async () => org }) }));
vi.spyOn(console, "log").mockImplementation(() => {});

const { POST } = await import("./route");

beforeEach(() => {
  removePendingEventPhotos.mockClear();
  user = { id: "u1" };
  org = { data: "o1", error: null };
});

describe("POST /api/events/photos/clean-up", () => {
  it("removes what the member's own church has waiting", async () => {
    expect((await POST()).status).toBe(200);
    expect(removePendingEventPhotos).toHaveBeenCalledExactlyOnceWith("o1");
  });

  it("refuses someone signed out", async () => {
    user = null;
    expect((await POST()).status).toBe(401);
    expect(removePendingEventPhotos).not.toHaveBeenCalled();
  });

  it.each([
    ["the church can't be read", { data: null, error: { code: "57014" } }],
    ["there is no church", { data: null, error: null }],
  ])("removes nothing when %s", async (_name, result) => {
    org = result;
    expect((await POST()).status).toBe(503);
    expect(removePendingEventPhotos).not.toHaveBeenCalled();
  });
});
