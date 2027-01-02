import { readListSpots, readSpots, type ListSpots } from "./eventSpots";
import { dropped, ok, refused, type Answer, type Call } from "./testing/recordingClient";
import type { Event, Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1") }));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const REPLY_BY = "2031-10-31T12:00:00Z";
const TAKEN = { event_id: "a", occurrence_date: "2031-11-02", taken: 1, waiting: 0 };

const event = (id: string, over: Partial<Event> = {}) =>
  ({ id, start_time: "2031-11-02T15:00:00Z", series_id: null, series_occurrence_date: null, is_rsvp_enabled: true, spot_limit: null, reply_by: null, ...over }) as Event;

/** A client whose functions are read a page at a time, as a list's are. */
function pagedClient(rpc: Record<string, Answer>, series: Answer = ok([])) {
  const rpcs: Call[] = [];
  const tables: Call[] = [];
  const chainOf = (answer: Answer, calls: Call[]) => {
    let from = 0;
    const chain: unknown = new Proxy({}, {
      get: (_, key: string) =>
        key === "then"
          ? (resolve: (value: unknown) => unknown) => resolve(from > 0 ? ok([]) : answer)
          : (...args: unknown[]) => {
              if (key === "range") from = args[0] as number;
              calls.push([key, ...args]);
              return chain;
            },
    });
    return chain;
  };
  const client = {
    rpc: (fn: string, args: unknown) => (rpcs.push([fn, args]), chainOf(rpc[fn], [])),
    from: (table: string) => (tables.push(["from", table]), chainOf(series, tables)),
  };
  return { client: client as unknown as Parameters<typeof readSpots>[0], rpcs, tables };
}
const answers = { event_spots: ok([TAKEN]), my_waiting_positions: ok([]), can_manage_event: ok(true) };
const days = { from: "2031-11-01", to: "2031-11-30" };

describe("the spots of the dates on a screen", () => {
  it("asks nothing for events with no limit and no reply-by date", async () => {
    const { client, rpcs } = pagedClient(answers);
    expect(await readSpots(client, [event("a")], "/r", days)).toEqual({ spots: [], positions: [], hostedIds: [] });
    expect(rpcs).toEqual([]);
  });

  it("reads the events with a limit, and checks who hosts the ones with a reply-by date", async () => {
    const { client, rpcs } = pagedClient(answers);
    expect(await readSpots(client, [event("a", { spot_limit: 3 }), event("b", { reply_by: REPLY_BY })], "/r", days)).toEqual({
      spots: [TAKEN],
      positions: [],
      hostedIds: ["b"],
    });
    expect(rpcs).toContainEqual(["event_spots", { _event_ids: ["a"], _from: "2031-11-01", _to: "2031-11-30" }]);
    expect(rpcs).toContainEqual(["my_waiting_positions", { _event_ids: ["a"] }]);
    expect(rpcs).toContainEqual(["can_manage_event", { _event_id: "b" }]);
  });

  it("asks no host check when the caller knows", async () => {
    const { client, rpcs } = pagedClient(answers);
    const closed = [event("b", { reply_by: REPLY_BY })];
    expect((await readSpots(client, closed, "/r", { ...days, isHost: true })).hostedIds).toEqual(["b"]);
    expect((await readSpots(client, closed, "/r", { ...days, isHost: false })).hostedIds).toEqual([]);
    expect(rpcs).toEqual([]);
  });

  it("treats a failed host check as a member, and spots it couldn't read as unknown", async () => {
    const { client } = pagedClient({ event_spots: refused, my_waiting_positions: refused, can_manage_event: refused });
    expect(await readSpots(client, [event("a", { spot_limit: 3, reply_by: REPLY_BY })], "/r", days)).toEqual({
      spots: null,
      positions: [],
      hostedIds: [],
    });
  });

  it("names each part a dropped connection left out", async () => {
    const { client } = pagedClient({ event_spots: dropped, my_waiting_positions: dropped, can_manage_event: dropped });
    expect(await readSpots(client, [event("a", { spot_limit: 3, reply_by: REPLY_BY })], "/r", days)).toMatchObject({
      unreadParts: ["spots", "positions", "hostedIds"],
    });
  });
});

describe("the List's spots", () => {
  const edited = event("x", { series_id: "a", series_occurrence_date: "2031-11-09T15:00:00Z", start_time: "2031-11-10T15:00:00Z" });
  const settings = (read: ListSpots) => read.settings;

  it("gives a date edited on its own its series' settings, looked up in the member's church", async () => {
    const { client, rpcs, tables } = pagedClient(answers, ok([event("a", { spot_limit: 3 })]));
    expect(settings(await readListSpots(client, viewer, [edited]))).toEqual({ a: { spot_limit: 3, reply_by: null } });
    expect(tables).toEqual([
      ["from", "events"],
      ["select", "id, is_rsvp_enabled, spot_limit, reply_by"],
      ["eq", "org_id", "o1"],
      ["in", "id", ["a"]],
    ]);
    expect(rpcs[0]).toEqual(["event_spots", { _event_ids: ["a"], _from: "2031-11-09", _to: "2031-11-09" }]);
  });

  it("looks no series up when the list holds it, and asks nothing when no date takes replies", async () => {
    const held = pagedClient(answers);
    await readListSpots(held.client, viewer, [event("a", { spot_limit: 3 }), edited]);
    expect(held.tables).toEqual([]);
    const none = pagedClient(answers);
    expect(await readListSpots(none.client, viewer, [event("a", { is_rsvp_enabled: false, spot_limit: 3 })])).toEqual({
      settings: {},
      read: { spots: [], positions: [], hostedIds: [] },
    });
    expect(none.rpcs).toEqual([]);
  });

  it("shows no spots on an edited date whose series couldn't be read", async () => {
    const { client, rpcs } = pagedClient(answers, refused);
    expect(settings(await readListSpots(client, viewer, [edited]))).toEqual({});
    expect(rpcs).toEqual([]);
    expect(await readListSpots(pagedClient(answers, dropped).client, viewer, [edited])).toMatchObject({ unreadParts: ["settings", "read"] });
  });
});
