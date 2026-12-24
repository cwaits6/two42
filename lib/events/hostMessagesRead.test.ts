import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { code: string } | null };
let answer: Answer;
let calls: [string, unknown][];
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return Object.assign(Promise.resolve(answer), { maybeSingle: async () => answer });
    },
  }),
}));

const { getEventMessages, getMessagePlace } = await import("./hostMessagesRead");

beforeEach(() => {
  answer = { data: [], error: null };
  calls = [];
  logError.mockClear();
});

describe("getEventMessages", () => {
  it("asks for every message only for a host, and for anyone else their own", async () => {
    const args = { _event_id: "e1", _date: "2027-01-10" };
    expect(await getEventMessages("e1", "2027-01-10", true)).toEqual({ view: "sent", rows: [], failed: false });
    expect(await getEventMessages("e1", "2027-01-10", false)).toEqual({ view: "received", rows: [], failed: false });
    expect(calls).toEqual([["event_messages_sent", args], ["event_messages_received", args]]);
  });

  it("tells a failed read from no messages", async () => {
    answer = { data: null, error: { code: "57014" } };
    expect(await getEventMessages("e1", "2027-01-10", false)).toEqual({ view: "received", rows: [], failed: true });
    expect(logError).toHaveBeenCalledOnce();
  });
});

describe("getMessagePlace", () => {
  it("is where the date is now, or that it is gone", async () => {
    answer = { data: { event_id: "s1", occurrence: "2027-01-14T15:00:00+00:00" }, error: null };
    expect(await getMessagePlace("m1")).toEqual({ eventId: "s1", occurrence: "2027-01-14T15:00:00+00:00" });
    answer = { data: { event_id: null, occurrence: null }, error: null };
    expect(await getMessagePlace("m1")).toEqual({ eventId: null, occurrence: null });
  });

  it("is nothing for a message that isn't the viewer's, or on a failed read", async () => {
    answer = { data: null, error: null };
    expect(await getMessagePlace("m1")).toBeNull();
    answer = { data: null, error: { code: "57014" } };
    expect(await getMessagePlace("m1")).toBeNull();
    expect(logError).toHaveBeenCalledOnce();
  });
});
