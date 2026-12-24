import { ReadError } from "./backend";
import { createSupabaseHostMessages } from "./hostMessages";
import { ok, recordingClient, refused, respond, SIGN_IN_PAGE } from "./testing/recordingClient";

const MESSAGE = { date: "2026-11-15", choice: "no_reply" as const, message: "Bring a chair", requestId: "r1" };
const withRpc = (rpc: Parameters<typeof recordingClient>[1] & object) => {
  const { client, rpcs } = recordingClient({}, rpc);
  return { messages: createSupabaseHostMessages(client), rpcs };
};

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("sending", () => {
  it("goes through the web app as the member, and gives back its numbers", async () => {
    const fetchMock = respond(200, { sent: 9, waiting: 1, missed: 2 });
    const { messages } = withRpc({});
    expect(await messages.sendHostMessage("e1", MESSAGE)).toEqual({ status: "sent", result: { sent: 9, waiting: 1, missed: 2 } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/events\/e1\/messages$/);
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    expect(JSON.parse(init?.body as string)).toEqual(MESSAGE);
  });

  it("says when nobody is left to send to", async () => {
    respond(200, { nobody: true, unreachable: 2 });
    expect(await withRpc({}).messages.sendHostMessage("e1", MESSAGE)).toEqual({ status: "nobody", count: { people: 0, unreachable: 2 } });
  });

  it.each([
    ["a refusal", 403, { error: "Forbidden" }],
    ["the sign-in page", 200, SIGN_IN_PAGE],
  ])("fails on %s", async (_what, status, body) => {
    respond(status, body);
    expect(await withRpc({}).messages.sendHostMessage("e1", MESSAGE)).toEqual({ status: "failed" });
  });

  it("waits for a long send, and fails when no answer comes", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    ) as unknown as typeof fetch;
    let outcome: unknown = null;
    const sending = withRpc({}).messages.sendHostMessage("e1", MESSAGE).then((result) => (outcome = result));
    await jest.advanceTimersByTimeAsync(60_000);
    expect(outcome).toBeNull();
    await jest.advanceTimersByTimeAsync(15_000);
    await sending;
    expect(outcome).toEqual({ status: "failed" });
    jest.useRealTimers();
  });
});

describe("reading", () => {
  it("counts a choice, and throws when it couldn't", async () => {
    const { messages, rpcs } = withRpc({ rpc: { event_message_count: ok([{ people: 8, unreachable: 1 }]) } });
    expect(await messages.hostMessageCount("e1", "2026-11-15", "going")).toEqual({ people: 8, unreachable: 1 });
    expect(rpcs).toEqual([["event_message_count", { _event_id: "e1", _date: "2026-11-15", _choice: "going" }]]);
    await expect(withRpc({ rpc: { event_message_count: refused } }).messages.hostMessageCount("e1", "d", "going")).rejects.toBeInstanceOf(ReadError);
    await expect(withRpc({ rpc: { event_message_count: ok([]) } }).messages.hostMessageCount("e1", "d", "going")).rejects.toBeInstanceOf(ReadError);
  });

  it("asks for every message only for a host", async () => {
    const { messages, rpcs } = withRpc({ rpc: { event_messages_sent: ok([{ id: "m1" }]) } });
    expect(await messages.eventMessages("e1", "d", true)).toEqual({ view: "sent", rows: [{ id: "m1" }] });
    expect(await messages.eventMessages("e1", "d", false)).toEqual({ view: "received", rows: [] });
    expect(rpcs.map(([name]) => name)).toEqual(["event_messages_sent", "event_messages_received"]);
  });

  it("finds a message's date, its absence, and that it is gone", async () => {
    const place = (rows: unknown) => withRpc({ rpc: { event_message_place: ok(rows) } }).messages.hostMessagePlace("m1");
    expect(await place([{ event_id: "s1", occurrence: "2026-11-15T15:00:00Z" }])).toEqual({ eventId: "s1", occurrence: "2026-11-15T15:00:00Z" });
    expect(await place([{ event_id: null, occurrence: null }])).toEqual({ eventId: null, occurrence: null });
    expect(await place([])).toBeNull();
  });

  it("reads the member's own address, none as null", async () => {
    expect(await withRpc({ rpc: { get_own_email: ok("zoe@example.test") } }).messages.ownAddress()).toBe("zoe@example.test");
    expect(await withRpc({ rpc: { get_own_email: ok(" ") } }).messages.ownAddress()).toBeNull();
  });
});
