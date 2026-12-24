import { afterEach, describe, expect, it, vi } from "vitest";
import { actAndTell, checkTell, saveDateOnly } from "@/lib/events/tellActions";

vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
afterEach(() => vi.unstubAllGlobals());

type Client = Parameters<typeof checkTell>[0];
const client = (answer: object) => {
  const rpc = vi.fn(() => ({ abortSignal: async () => answer }));
  return { rpc, supabase: { rpc } as unknown as Client };
};

describe("checkTell", () => {
  it("asks about just what the action is of", async () => {
    const { rpc, supabase } = client({ data: "nobody", error: null });
    expect(await checkTell(supabase, { action: "cancel", eventId: "e1", date: null })).toBe("nobody");
    expect(rpc).toHaveBeenCalledWith("event_tell_check", { _action: "cancel", _event_id: "e1" });
  });
  it("offers the choice when the check fails", async () => {
    expect(await checkTell(client({ data: null, error: { code: "57014" } }).supabase, { action: "delete", eventId: "e1" })).toBe("ask");
  });
});

describe("saveDateOnly", () => {
  it("saves the date by its day and tells nobody", async () => {
    const rpc = vi.fn(async () => ({ error: null as { code: string } | null }));
    const save = () => saveDateOnly({ rpc } as unknown as Client, "s1", "2027-01-10", { title: "Study" });
    expect(await save()).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("event_act", {
      _action: "change", _event_id: "s1", _occurrence_date: "2027-01-10", _change: { title: "Study" }, _request_id: expect.any(String), _tells: false,
    });
    rpc.mockResolvedValue({ error: { code: "EC002" } });
    expect(await save()).toEqual({ ok: false, code: "EC002" });
  });
});

describe("actAndTell", () => {
  const answer = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
  const act = () => actAndTell({ action: "delete", eventId: "e1", date: "2027-01-10" }, { note: null, requestId: "r1" });

  it("says whether someone was missed", async () => {
    answer(200, { ok: true, missed: true });
    expect(await act()).toEqual({ ok: true, missed: true });
    expect(fetch).toHaveBeenCalledWith("/api/events/e1/act", expect.objectContaining({ method: "POST" }));
  });
  it("hands on why it was refused, and takes no answer as not done", async () => {
    answer(409, { error: "no", code: "EC003" });
    expect(await act()).toEqual({ ok: false, code: "EC003" });
    answer(502, "<html>");
    expect(await act()).toEqual({ ok: false, code: undefined });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await act()).toEqual({ ok: false });
  });
});
