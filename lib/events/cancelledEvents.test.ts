import { beforeEach, describe, expect, it, vi } from "vitest";

type Read = { data: unknown; error: { code: string } | null };
let result: Read;
/** The API gives at most this many rows of one answer. */
const MAX_ROWS = 1000;
const chain = {
  select: () => chain,
  order: () => chain,
  range: async (from: number, to: number) =>
    Array.isArray(result.data) ? { data: result.data.slice(from, Math.min(to + 1, from + MAX_ROWS)), error: null } : result,
};
const rpc = vi.fn<(...args: unknown[]) => typeof chain>(() => chain);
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
    expect(rpc.mock.calls[0]).toEqual(["cancelled_events", { _group_id: "g1" }]);
    rpc.mockClear();
    result = { data: [], error: null };
    await getCancelledEvents();
    expect(rpc.mock.calls).toEqual([["cancelled_events", {}]]);
  });

  it("reads past the most rows one answer holds", async () => {
    result = { data: Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ event_id: `e${i}` })), error: null };
    expect(await getCancelledEvents()).toHaveLength(MAX_ROWS + 1);
  });

  it("tells a failed read from an empty list", async () => {
    result = { data: null, error: { code: "57014" } };
    expect(await getCancelledEvents()).toBeNull();
    expect(logError).toHaveBeenCalled();
  });
});

describe("getRemovals", () => {
  it("reads past the most rows one answer holds", async () => {
    result = { data: Array.from({ length: MAX_ROWS + 1 }, (_, i) => ({ event_id: `e${i}`, occurrence_date: null })), error: null };
    expect(await getRemovals()).toHaveLength(MAX_ROWS + 1);
  });

  it("reads the person's own, and hides nothing when that fails", async () => {
    result = { data: [{ event_id: "e1", occurrence_date: null }], error: null };
    expect(await getRemovals()).toEqual([{ event_id: "e1", occurrence_date: null }]);
    result = { data: null, error: { code: "57014" } };
    expect(await getRemovals()).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
