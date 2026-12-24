import { beforeEach, describe, expect, it, vi } from "vitest";

type Read = { data: unknown; error: { code: string } | null };
let result: Read;
const rpc = vi.fn<(...args: unknown[]) => Promise<Read>>(async () => result);
const chain = { select: () => chain, order: () => chain, range: async (from: number) => (from > 0 && result.data ? { data: [], error: null } : result) };
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from: () => chain }) }));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { getCancelledEvents, getRemovals } = await import("@/lib/events/cancelledEvents");

beforeEach(() => {
  rpc.mockClear();
  logError.mockClear();
});

describe("getCancelledEvents", () => {
  it("asks for one group, or for all of the person's", async () => {
    result = { data: [{ event_id: "e1" }], error: null };
    expect(await getCancelledEvents("g1")).toEqual([{ event_id: "e1" }]);
    await getCancelledEvents();
    expect(rpc.mock.calls).toEqual([["cancelled_events", { _group_id: "g1" }], ["cancelled_events", {}]]);
  });

  it("tells a failed read from an empty list", async () => {
    result = { data: null, error: { code: "57014" } };
    expect(await getCancelledEvents()).toBeNull();
    expect(logError).toHaveBeenCalled();
  });
});

describe("getRemovals", () => {
  it("reads the person's own, and hides nothing when that fails", async () => {
    result = { data: [{ event_id: "e1", occurrence_date: null }], error: null };
    expect(await getRemovals()).toEqual([{ event_id: "e1", occurrence_date: null }]);
    result = { data: null, error: { code: "57014" } };
    expect(await getRemovals()).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
