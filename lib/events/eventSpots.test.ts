import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { code: string } | null };
let results: Record<string, Result>;
let calls: { fn: string; args: unknown }[];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: (fn: string, args: unknown) => {
      calls.push({ fn, args });
      const chain = {
        order: () => chain,
        range: async (from: number) => (from > 0 && !results[fn].error ? { data: [], error: null } : results[fn]),
        then: (resolve: (r: Result) => unknown) => resolve(results[fn]),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
const { getSpotsRead } = await import("./eventSpots");

const NOW = new Date("2031-11-01T12:00:00Z");
const event = (id: string, over: object = {}) => ({
  id,
  series_id: null,
  is_rsvp_enabled: true,
  spot_limit: null,
  reply_by: null,
  ...over,
});
const CLOSED = { reply_by: "2031-10-31T12:00:00Z" };
const read = (events: ReturnType<typeof event>[], isHost: () => boolean | null = () => null) =>
  getSpotsRead(events, { from: "2031-11-01", to: "2031-11-30", now: NOW, isHost });
const FAILED: Result = { data: null, error: { code: "57014" } };
const fns = () => [...new Set(calls.map((c) => c.fn))];

beforeEach(() => {
  calls = [];
  results = {
    event_spots: { data: [{ event_id: "a", occurrence_date: "2031-11-02", taken: 1, waiting: 0 }], error: null },
    my_waiting_positions: { data: [], error: null },
    can_manage_event: { data: true, error: null },
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getSpotsRead", () => {
  it("asks for the day a date moved into its range stood on too", async () => {
    const moved = { ...event("x"), series_id: "a", start_time: "2031-11-05T23:00:00Z", series_occurrence_date: "2032-01-20T23:00:00Z" };
    await getSpotsRead([event("a", { spot_limit: 10 }), moved] as never, { from: "2031-11-01", to: "2031-11-30", now: NOW, isHost: () => null });
    expect(calls[0]).toEqual({ fn: "event_spots", args: { _event_ids: ["a"], _from: "2031-11-01", _to: "2032-01-20" } });
  });

  it("asks nothing for events with no limit and open replies", async () => {
    expect(await read([event("a"), event("b", { reply_by: "2031-11-05T12:00:00Z" })])).toEqual({ spots: [], positions: [], hostedIds: [] });
    expect(calls).toEqual([]);
  });

  it("reads the events with a limit, never a date edited on its own", async () => {
    const got = await read([event("a", { spot_limit: 3 }), event("b"), event("edited", { series_id: "a", spot_limit: 3 })]);
    expect(got.spots).toHaveLength(1);
    expect(calls.find((c) => c.fn === "event_spots")?.args).toEqual({ _event_ids: ["a"], _from: "2031-11-01", _to: "2031-11-30" });
    expect(calls.find((c) => c.fn === "my_waiting_positions")?.args).toEqual({ _event_ids: ["a"] });
  });

  it("checks who hosts an event only once its replies are closed and the caller doesn't know", async () => {
    expect((await read([event("a", CLOSED)])).hostedIds).toEqual(["a"]);
    expect(fns()).toEqual(["can_manage_event"]);
    calls = [];
    expect((await read([event("a", CLOSED)], () => true)).hostedIds).toEqual(["a"]);
    expect((await read([event("a", CLOSED)], () => false)).hostedIds).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("treats a failed host check as a member, and spots it couldn't read as unknown", async () => {
    results = { event_spots: FAILED, my_waiting_positions: FAILED, can_manage_event: FAILED };
    expect(await read([event("a", { ...CLOSED, spot_limit: 3 })])).toEqual({ spots: null, positions: [], hostedIds: [] });
  });
});
