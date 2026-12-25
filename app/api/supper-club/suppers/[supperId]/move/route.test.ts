import { beforeEach, describe, expect, it, vi } from "vitest";

const updates = vi.hoisted(() => [] as Record<string, unknown>[]);
const refusal = vi.hoisted(() => ({ code: "" as string, message: "refused" }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: () =>
    Promise.resolve({
      auth: { getUser: () => Promise.resolve({ data: { user: { id: "host" } } }) },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: { id: SUPPER, starts_at: "2031-02-01T18:00:00+00:00" }, error: null }),
          }),
        }),
        update: (values: Record<string, unknown>) => {
          updates.push(values);
          return {
            eq: () => ({
              select: () => Promise.resolve(refusal.code ? { data: null, error: refusal } : { data: [{ id: SUPPER }], error: null }),
            }),
          };
        },
      }),
    }),
}));
vi.mock("@/lib/org", () => ({ resolveRequestOrgId: () => Promise.resolve("org-a") }));
const notifySuppersMoved = vi.fn();
vi.mock("@/lib/supperClub/notify", () => ({
  notifySuppersMoved: (...args: unknown[]) => notifySuppersMoved(...args),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after }));
/** What notify answers: how the send went, and the work the route runs once it has answered. */
const followUp = vi.fn(async () => {});
const notified = (result: { sent: number; failed: number; queued?: number }) => ({ result, followUp });

const { POST } = await import("@/app/api/supper-club/suppers/[supperId]/move/route");

const SUPPER = "33333333-3333-4333-8333-333333333333";
const move = (startsAt = "2031-02-08T18:00:00.000Z") =>
  POST(
    new Request("https://two42.example", { method: "POST", body: JSON.stringify({ startsAt }) }),
    { params: Promise.resolve({ supperId: SUPPER }) },
  );

describe("POST /api/supper-club/suppers/[supperId]/move", () => {
  beforeEach(() => {
    notifySuppersMoved.mockReset();
    after.mockReset();
    followUp.mockClear();
    updates.length = 0;
    refusal.code = "";
  });

  it("asks the host again: a moved supper clears that they can't host", async () => {
    notifySuppersMoved.mockResolvedValue(notified({ sent: 0, failed: 0 }));
    await move();
    expect(updates).toEqual([{ starts_at: "2031-02-08T18:00:00.000Z", host_unavailable: false }]);
  });

  it("tells nobody when the rotation has ended", async () => {
    refusal.code = "SC003";
    const res = await move();
    expect(res.status).toBe(409);
    expect(notifySuppersMoved).not.toHaveBeenCalled();
  });

  it("says a supper that has happened can't be moved, and tells nobody", async () => {
    refusal.code = "SC005";
    const res = await move();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "This supper has already happened, so it can't be moved." });
    expect(notifySuppersMoved).not.toHaveBeenCalled();
  });

  it("asks for a date within the rotation when the new one is outside it or has passed", async () => {
    refusal.code = "SC004";
    const res = await move();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Choose a date and time within the rotation that hasn't passed." });
    expect(notifySuppersMoved).not.toHaveBeenCalled();
  });

  it("tells the table about the supper it moved, and says everyone heard", async () => {
    notifySuppersMoved.mockResolvedValue(notified({ sent: 3, failed: 0 }));
    const res = await move();
    expect(notifySuppersMoved).toHaveBeenCalledWith(
      "org-a",
      [{ supperId: SUPPER, oldStartsAt: "2031-02-01T18:00:00+00:00" }],
      "host",
    );
    expect(await res.json()).toEqual({ sent: 3, unsent: false });
  });

  it("reads the pushes' receipts once it has answered", async () => {
    notifySuppersMoved.mockResolvedValue(notified({ sent: 3, failed: 0 }));
    await move();
    expect(followUp).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0]();
    expect(followUp).toHaveBeenCalledTimes(1);
  });

  it("says the table wasn't told when sending fails", async () => {
    notifySuppersMoved.mockRejectedValue(new Error("down"));
    const res = await move();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, unsent: true });
  });

  it("says some people weren't told when one failed", async () => {
    notifySuppersMoved.mockResolvedValue(notified({ sent: 2, failed: 1 }));
    expect(await (await move()).json()).toEqual({ sent: 2, unsent: true });
  });

  it("writes nothing and tells nobody when the start is unchanged", async () => {
    const res = await move("2031-02-01T18:00:00.000Z");
    expect(updates).toEqual([]);
    expect(notifySuppersMoved).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ sent: 0, unsent: false, unchanged: true });
  });
});
