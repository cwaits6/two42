import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { code?: string; message: string } | null };

// Each read of the date's suppers takes the next result: before the move, then after it.
const reads: Result[] = [];
let update: Result = { data: [{ id: "date" }], error: null };
vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({
      auth: { getUser: () => Promise.resolve({ data: { user: { id: "leader" } } }) },
      from: (table: string) =>
        table === "suppers"
          ? { select: () => ({ eq: () => Promise.resolve(reads.shift()) }) }
          : { update: () => ({ eq: () => ({ select: () => Promise.resolve(update) }) }) },
    }),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve("org-a") }));
const notifySuppersMoved = vi.fn();
vi.mock("@/lib/supperClub/notify", () => ({
  notifySuppersMoved: (...args: unknown[]) => notifySuppersMoved(...args),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
const runAfter = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: runAfter }));
/** What notify answers: how the send went, and the work the route runs once it has answered. */
const followUp = vi.fn(async () => {});
const notified = (result: { sent: number; failed: number; queued?: number }) => ({ result, followUp });

const { POST } = await import("@/app/api/supper-club/rotation-dates/[dateId]/move/route");

const DATE = "22222222-2222-4222-8222-222222222222";
const NEW_TIME = "2031-02-08T18:00:00.000Z";
const move = () =>
  POST(new Request("https://two42.example", { method: "POST", body: JSON.stringify({ startsAt: NEW_TIME }) }), {
    params: Promise.resolve({ dateId: DATE }),
  });

const before = [
  { id: "moves", starts_at: "2031-02-01T18:00:00+00:00" },
  { id: "host-moved", starts_at: "2031-02-02T18:00:00+00:00" },
];
const after = [
  { id: "moves", starts_at: "2031-02-08T18:00:00+00:00" },
  { id: "host-moved", starts_at: "2031-02-02T18:00:00+00:00" },
];

describe("POST /api/supper-club/rotation-dates/[dateId]/move", () => {
  beforeEach(() => {
    reads.length = 0;
    update = { data: [{ id: DATE }], error: null };
    notifySuppersMoved.mockReset();
    runAfter.mockReset();
    followUp.mockClear();
  });

  it("tells only the tables whose supper moved with the date, and says everyone heard", async () => {
    reads.push({ data: before, error: null }, { data: after, error: null });
    notifySuppersMoved.mockResolvedValue(notified({ sent: 2, failed: 0 }));
    const res = await move();
    expect(notifySuppersMoved).toHaveBeenCalledWith(
      "org-a",
      [{ supperId: "moves", oldStartsAt: "2031-02-01T18:00:00+00:00" }],
      "leader",
    );
    expect(await res.json()).toEqual({ sent: 2, unsent: false });
  });

  it("reads the pushes' receipts once it has answered", async () => {
    reads.push({ data: before, error: null }, { data: after, error: null });
    notifySuppersMoved.mockResolvedValue(notified({ sent: 2, failed: 0 }));
    await move();
    expect(followUp).not.toHaveBeenCalled();
    expect(runAfter).toHaveBeenCalledTimes(1);
    await runAfter.mock.calls[0][0]();
    expect(followUp).toHaveBeenCalledTimes(1);
  });

  it("says the table wasn't told when the moved suppers can't be read back", async () => {
    reads.push({ data: before, error: null }, { data: null, error: { message: "down" } });
    const res = await move();
    expect(res.status).toBe(200);
    expect(notifySuppersMoved).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ sent: 0, unsent: true });
  });

  it("says the date stays when one of its suppers has happened, and tells nobody", async () => {
    reads.push({ data: before, error: null });
    update = { data: null, error: { code: "SC005", message: "keeps its date" } };
    const res = await move();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "A date whose suppers have happened stays." });
    expect(notifySuppersMoved).not.toHaveBeenCalled();
  });

  it("says the table wasn't told when sending fails", async () => {
    reads.push({ data: before, error: null }, { data: after, error: null });
    notifySuppersMoved.mockRejectedValue(new Error("down"));
    const res = await move();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, unsent: true });
  });
});
