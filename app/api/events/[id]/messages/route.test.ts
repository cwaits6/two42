import { beforeEach, describe, expect, it, vi } from "vitest";

const EVENT = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const GOOD = { date: "2027-01-10", choice: "no_reply", message: " Bring a chair.\r\nThanks ", requestId: REQUEST };
const ROW = {
  message_id: "m1",
  org_id: "o1",
  is_new: true,
  people: 3,
  unreachable: 1,
  group_id: "g1",
  open_event_id: "e1",
  occurrence: "2027-01-10T15:00:00+00:00",
  title: "Potluck",
  starts_at: "2027-01-10T15:00:00+00:00",
  ends_at: "2027-01-10T17:00:00+00:00",
  reply_to: " leah@hillside.church ",
  first_name: "Leah",
  last_name: "Park",
  preferred_name: null,
  suffix: null,
};
const COUNTS = { sent: 3, waiting: 0, missed: 0 };

let user: { id: string } | null;
let started: { data: unknown; error: { code: string; message?: string } | null };
const rpc = vi.fn();
const sendHostMessage = vi.fn();
const hostMessageResult = vi.fn();
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/events/sendMessage", () => ({ sendHostMessage, hostMessageResult }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, rpc }),
}));

const { POST } = await import("./route");

async function post(body: unknown, id = EVENT) {
  const response = await POST(
    new Request("http://localhost/x", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

beforeEach(() => {
  user = { id: "u1" };
  started = { data: [ROW], error: null };
  rpc.mockReset().mockImplementation(async () => started);
  sendHostMessage.mockReset().mockResolvedValue(COUNTS);
  hostMessageResult.mockReset().mockResolvedValue(COUNTS);
  logError.mockClear();
});

describe("POST /api/events/[id]/messages", () => {
  it("sends the message once, and answers only numbers", async () => {
    expect(await post(GOOD)).toEqual({ status: 200, body: COUNTS });
    expect(rpc).toHaveBeenCalledWith("event_message_start", {
      _event_id: EVENT,
      _date: "2027-01-10",
      _choice: "no_reply",
      _body: "Bring a chair.\nThanks",
      _request_id: REQUEST,
    });
    expect(sendHostMessage).toHaveBeenCalledOnce();
    expect(sendHostMessage.mock.calls[0][0]).toMatchObject({
      orgId: "o1",
      messageId: "m1",
      occurrence: "2027-01-10T15:00:00.000Z",
      replyTo: "leah@hillside.church",
      host: "Leah Park",
      message: "Bring a chair.\nThanks",
    });
  });

  it("answers the first send's numbers to a repeat, and sends nothing", async () => {
    started = { data: [{ ...ROW, is_new: false }], error: null };
    expect(await post(GOOD)).toEqual({ status: 200, body: COUNTS });
    expect(sendHostMessage).not.toHaveBeenCalled();
    expect(hostMessageResult).toHaveBeenCalledWith("o1", "m1", expect.anything());
  });

  it("says when nobody is left to send to", async () => {
    started = { data: [{ ...ROW, message_id: null, unreachable: 2 }], error: null };
    expect(await post(GOOD)).toEqual({ status: 200, body: { nobody: true, unreachable: 2 } });
    expect(sendHostMessage).not.toHaveBeenCalled();
  });

  it("refuses anyone signed out", async () => {
    user = null;
    expect((await post(GOOD)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["no body", "nope"],
    ["null", null],
    ["a bad date", { ...GOOD, date: "Jan 10" }],
    ["an unknown choice", { ...GOOD, choice: "waiting" }],
    ["an empty message", { ...GOOD, message: " \n " }],
    ["a message that is too long", { ...GOOD, message: "x".repeat(1001) }],
    ["no request id", { ...GOOD, requestId: undefined }],
  ])("refuses %s", async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses an event id that is not one", async () => {
    expect((await post(GOOD, "abc")).status).toBe(400);
  });

  it.each([
    ["42501", 403],
    ["22023", 400],
    ["57014", 500],
  ])("answers a %s refusal with %i", async (code, status) => {
    started = { data: null, error: { code } };
    expect((await post(GOOD)).status).toBe(status);
    expect(sendHostMessage).not.toHaveBeenCalled();
  });

  it("fails when the send reached no one, or broke", async () => {
    sendHostMessage.mockResolvedValue(null);
    expect((await post(GOOD)).status).toBe(502);
    sendHostMessage.mockRejectedValue(new Error("down"));
    expect((await post(GOOD)).status).toBe(502);
    expect(JSON.stringify(logError.mock.calls.map((c) => [c[0], c[2]]))).not.toMatch(/Leah|chair|hillside/);
  });
});
