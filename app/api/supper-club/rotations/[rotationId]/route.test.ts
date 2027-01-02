import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { code?: string; message: string } | null };

const GROUP = "11111111-1111-4111-8111-111111111111";
const ROTATION = "22222222-2222-4222-8222-222222222222";
const row = {
  group_id: GROUP,
  title: "Spring",
  people: [
    { profile_id: "ann", notice: "supper" },
    { profile_id: "bob", notice: "waiting" },
  ],
};

let user: { id: string } | null = { id: "leader" };
let org: string | null = "org-a";
let answer: Result;
const rpc = vi.fn<(name: string, args: unknown) => Promise<Result>>(async () => answer);
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc }),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: async () => org }));
const notify = vi.fn();
vi.mock("@/lib/supperClub/notify", () => ({ notifyRotationDeleted: (...args: unknown[]) => notify(...args) }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after }));
const followUp = vi.fn(async () => {});

const { DELETE, maxDuration } = await import("@/app/api/supper-club/rotations/[rotationId]/route");

const remove = (query = "?status=published", rotationId = ROTATION) =>
  DELETE(new Request(`https://two42.example/api/supper-club/rotations/${rotationId}${query}`, { method: "DELETE" }), {
    params: Promise.resolve({ rotationId }),
  });

beforeEach(() => {
  user = { id: "leader" };
  org = "org-a";
  answer = { data: row, error: null };
  rpc.mockClear();
  after.mockReset();
  followUp.mockClear();
  notify.mockReset().mockResolvedValue({ result: { sent: 2, failed: 0 }, followUp });
});

describe("DELETE /api/supper-club/rotations/[rotationId]", () => {
  it("deletes at the stage confirmed, then tells the people the database named", async () => {
    const res = await remove();
    expect(rpc).toHaveBeenCalledWith("supper_rotation_delete", { _rotation_id: ROTATION, _status: "published" });
    expect(notify).toHaveBeenCalledWith("org-a", {
      groupId: GROUP,
      title: "Spring",
      people: [
        { profileId: "ann", notice: "supper" },
        { profileId: "bob", notice: "waiting" },
      ],
    }, expect.anything());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 2, unsent: false });
    expect(followUp).not.toHaveBeenCalled();
    await after.mock.calls[0][0]();
    expect(followUp).toHaveBeenCalledTimes(1);
  });

  it("gives the sends a deadline that leaves time to answer before the route is cut off", async () => {
    const before = Date.now();
    await remove();
    const { answerBy, stopBy } = notify.mock.calls[0][2];
    expect(answerBy - before).toBeGreaterThan(0);
    expect(answerBy - before).toBeLessThan(55_000);
    expect(stopBy).toBeGreaterThan(answerBy);
    expect(stopBy - before).toBeLessThan(maxDuration * 1000);
  });

  it("is a full success when there was nobody to tell", async () => {
    answer = { data: { ...row, people: [] }, error: null };
    notify.mockResolvedValue({ result: { sent: 0, failed: 0 }, followUp });
    expect(await (await remove("?status=ended")).json()).toEqual({ sent: 0, unsent: false });
  });

  it.each([
    ["SC001", 404, "Not found"],
    ["SC003", 409, "The rotation has changed. Refresh and try again."],
    ["40P01", 500, "Something went wrong"],
  ])("tells nobody when the database refuses with %s", async (code, status, error) => {
    answer = { data: null, error: { code, message: "no" } };
    const res = await remove();
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(notify).not.toHaveBeenCalled();
  });

  it("says nobody was told when sending throws or the answer can't be read, since the rotation is gone", async () => {
    notify.mockRejectedValue(new Error("down"));
    const thrown = await remove();
    expect([thrown.status, await thrown.json()]).toEqual([200, { sent: 0, unsent: true }]);

    notify.mockClear();
    answer = { data: { ...row, people: [{ profile_id: "ann", notice: "new_kind" }] }, error: null };
    const unread = await remove();
    expect([unread.status, await unread.json()]).toEqual([200, { sent: 0, unsent: true }]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("deletes nothing for a bad id, an unknown stage or no session", async () => {
    expect((await remove("?status=published", "nope")).status).toBe(404);
    expect((await remove("")).status).toBe(400);
    expect((await remove("?status=paused")).status).toBe(400);
    org = null;
    expect((await remove()).status).toBe(401);
    user = null;
    expect((await remove()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
