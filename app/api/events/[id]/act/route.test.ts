import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const h = vi.hoisted(() => ({
  user: { id: "me" } as { id: string } | null,
  org: { data: "org" as string | null, error: null as unknown },
  act: { data: [{ notice_id: "n1", is_new: true, asks: "ask" }] as unknown, error: null as { code?: string } | null },
  results: [] as { is_sent: boolean; missed: boolean }[],
  rpc: vi.fn(),
  send: vi.fn(),
  after: vi.fn(),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: h.after }));
vi.mock("@/lib/events/sendNotice", () => ({ sendNotice: h.send }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: h.user } }) }, rpc: h.rpc }),
  createServiceClient: async () => "service",
}));

const EVENT = "00000000-0000-4000-8000-000000000001";
const REQUEST = "00000000-0000-4000-8000-000000000002";
const post = (body: unknown, id = EVENT) =>
  POST(new Request("https://x.test", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const change = { action: "change", change: { location: "Park" }, note: " Bring a coat ", requestId: REQUEST };
const acted = () => h.rpc.mock.calls.filter(([fn]) => fn === "event_act");

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: "me" };
  h.org = { data: "org", error: null };
  h.act = { data: [{ notice_id: "n1", is_new: true, asks: "ask" }], error: null };
  h.results = [];
  h.rpc.mockImplementation(async (fn: string) =>
    fn === "app_request_org_id" ? h.org : fn === "event_act" ? h.act : { data: [h.results.length > 1 ? h.results.shift() : h.results[0]].filter(Boolean), error: null });
  h.send.mockResolvedValue({ missed: false, followUp: vi.fn() });
});

describe("POST /api/events/[id]/act", () => {
  it("does the action as the signed-in host, sends, and answers without a name, a number or a reason", async () => {
    h.send.mockResolvedValue({ missed: true, followUp: vi.fn() });
    const response = await post(change);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, missed: true });
    expect(acted()[0][1]).toEqual({ _action: "change", _event_id: EVENT, _change: { location: "Park" }, _note: "Bring a coat", _request_id: REQUEST });
    expect(h.send).toHaveBeenCalledWith("service", { orgId: "org", noticeId: "n1", eventId: EVENT }, expect.anything());
    expect(h.after).toHaveBeenCalledTimes(1);
  });

  it("follows up after it answers, for the phones that refuse the push late", async () => {
    for (const followUp of [vi.fn(), vi.fn().mockRejectedValue(new Error("no"))]) {
      h.after.mockClear();
      h.send.mockResolvedValue({ missed: false, followUp });
      expect((await post(change)).status).toBe(200);
      expect(followUp).not.toHaveBeenCalled();
      await expect(h.after.mock.calls[0][0]()).resolves.toBeUndefined();
      expect(followUp).toHaveBeenCalledTimes(1);
    }
  });

  it("names one date by its day", async () => {
    await post({ action: "cancel", date: "2027-01-10", requestId: REQUEST });
    expect(acted()[0][1]).toEqual({ _action: "cancel", _event_id: EVENT, _occurrence_date: "2027-01-10", _request_id: REQUEST });
  });

  it("refuses someone who isn't signed in, and a request it can't read, before it saves", async () => {
    h.user = null;
    expect((await post(change)).status).toBe(401);
    h.user = { id: "me" };
    for (const body of [null, [], { ...change, action: "add" }, { ...change, date: "tomorrow" }, { ...change, date: "2027-02-30" }, { ...change, change: null }, { ...change, action: "cancel" },
      { ...change, note: 5 }, { ...change, note: "n".repeat(501) }, { ...change, requestId: "x" }, { ...change, requestId: undefined }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post(change, "nope")).status).toBe(400);
    h.org = { data: null, error: null };
    expect((await post(change)).status).toBe(500);
    expect(acted()).toHaveLength(0);
  });

  it.each([["42501", 403], ["22023", 400], ["EC002", 409], ["EC003", 409], ["SP001", 409], ["23514", 500]])("sends nothing when the save is refused with %s", async (code, status) => {
    h.act = { data: null, error: { code } };
    const response = await post(change);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
    expect(h.send).not.toHaveBeenCalled();
  });

  it("sends nothing when there turned out to be nobody to tell", async () => {
    h.act = { data: [{ notice_id: "n1", is_new: true, asks: "nobody" }], error: null };
    expect(await (await post(change)).json()).toEqual({ ok: true, missed: false });
    expect(h.send).not.toHaveBeenCalled();
  });

  it("answers a repeat with what the first one came to, and sends nothing", async () => {
    vi.useFakeTimers();
    h.act = { data: [{ notice_id: "n1", is_new: false, asks: null }], error: null };
    h.results = [{ is_sent: false, missed: false }, { is_sent: true, missed: true }];
    const answer = post(change);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await (await answer).json()).toEqual({ ok: true, missed: true });
    h.results = [{ is_sent: false, missed: false }];
    const cutOff = post(change);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await (await cutOff).json()).toEqual({ ok: true, missed: true });
    vi.useRealTimers();
    expect(h.send).not.toHaveBeenCalled();
  });

  it("keeps the save when the send breaks", async () => {
    h.send.mockRejectedValue(new Error("no"));
    expect(await (await post(change)).json()).toEqual({ ok: true, missed: true });
  });
});
