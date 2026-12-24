import { CANCELLED_EDIT, STARTED_EDIT } from "@/shared/cancelled";

import { ReadError } from "./backend";
import { createSupabaseEventTell } from "./eventTell";
import { ok, recordingClient, refused, respond, SIGN_IN_PAGE, type Answer } from "./testing/recordingClient";
import type { Viewer } from "./types";

jest.mock("expo-crypto", () => ({ randomUUID: () => "r2" }));
jest.mock("@/config", () => ({ webUrl: (path: string) => `https://web.test${path}` }));
const mockLog = jest.fn((..._args: unknown[]) => "ref-1");
jest.mock("@/log", () => ({ logError: (...args: unknown[]) => mockLog(...args) }));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const NOTE = "Park behind the library.";
const question = { action: "change", eventId: "e1", date: "2027-01-10", change: { location: "Library" } } as const;
const tell = { note: NOTE, requestId: "r1" };
const FAILED = "Couldn't save this date. Try again.";

/** The check takes an abort signal, which the shared client's rpc answers don't carry. */
function backendWith(answer: Answer = ok(null), token: string | null = "token") {
  const { client, rpcs } = recordingClient({}, { rpc: { event_tell_check: answer, event_notes: answer }, token });
  const rpc = client.rpc.bind(client) as (name: string, args: unknown) => object;
  Object.assign(client, { rpc: (name: string, args: unknown) => Object.assign(rpc(name, args), { abortSignal: () => rpc(name, args) }) });
  return { tellBackend: createSupabaseEventTell(client), rpcs };
}

beforeEach(() => jest.clearAllMocks());

describe("whether to offer the choice", () => {
  it("is asked of the database with what the action would do", async () => {
    const { tellBackend, rpcs } = backendWith(ok("nobody"));
    expect(await tellBackend.checkTell(viewer, question)).toBe("nobody");
    expect(rpcs[0]).toEqual(["event_tell_check", { _action: "change", _event_id: "e1", _occurrence_date: "2027-01-10", _change: { location: "Library" } }]);
    const whole = backendWith(ok("none"));
    expect(await whole.tellBackend.checkTell(viewer, { action: "delete", eventId: "e1" })).toBe("none");
    expect(whole.rpcs[0]).toEqual(["event_tell_check", { _action: "delete", _event_id: "e1" }]);
  });

  it("is yes when the check fails", async () => {
    expect(await backendWith(refused).tellBackend.checkTell(viewer, question)).toBe("ask");
  });
});

describe("one date saved without telling anyone", () => {
  const saving = (answer: Answer) => {
    const { client, rpcs } = recordingClient({}, { rpc: { event_act: answer } });
    return { rpcs, saved: createSupabaseEventTell(client).saveEventDate(viewer, "s1", "2027-01-10", { title: "Study" }) };
  };

  it("goes to the database by its day, so a second try changes the row the first one made", async () => {
    const { rpcs, saved } = saving(ok([]));
    expect(await saved).toEqual({ ok: true });
    expect(rpcs).toEqual([
      ["event_act", { _action: "change", _event_id: "s1", _occurrence_date: "2027-01-10", _change: { title: "Study" }, _request_id: "r2", _tells: false }],
    ]);
  });

  it("says why it was refused, and the plain line otherwise", async () => {
    expect(await saving({ data: null, error: { code: "EC002" } } as Answer).saved).toEqual({ ok: false, message: CANCELLED_EDIT });
    expect(await saving(refused).saved).toEqual({ ok: false, message: FAILED });
  });
});

describe("an action that tells people", () => {
  it("goes to the web app as the member, and says whether someone was missed", async () => {
    const fetched = respond(200, { ok: true, missed: true });
    expect(await backendWith().tellBackend.actAndTell(viewer, question, tell, FAILED)).toEqual({ ok: true, missed: true });
    const [url, init] = fetched.mock.calls[0];
    expect(url).toBe("https://web.test/api/events/e1/act");
    expect(init).toMatchObject({ method: "POST", headers: { Authorization: "Bearer token" } });
    expect(JSON.parse(init!.body as string)).toEqual({ action: "change", date: "2027-01-10", change: { location: "Library" }, note: NOTE, requestId: "r1" });
  });

  it("says why it was refused, and the plain line otherwise, without logging the note", async () => {
    respond(409, { error: "x", code: "EC003" });
    expect(await backendWith().tellBackend.actAndTell(viewer, question, tell, FAILED)).toEqual({ ok: false, message: STARTED_EDIT });
    for (const [status, body] of [[500, { error: "x" }], [200, SIGN_IN_PAGE]] as const) {
      respond(status, body);
      expect(await backendWith().tellBackend.actAndTell(viewer, question, tell, FAILED)).toEqual({ ok: false, message: FAILED });
    }
    expect(await backendWith(ok(null), null).tellBackend.actAndTell(viewer, question, tell, FAILED)).toEqual({ ok: false, message: FAILED });
    global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
    expect(await backendWith().tellBackend.actAndTell(viewer, question, tell, FAILED)).toEqual({ ok: false, message: FAILED });
    expect(mockLog).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain("library");
  });

  it("waits longer than another write for its answer", async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    global.fetch = jest.fn((_url, init) => {
      signals.push(init.signal);
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    }) as unknown as typeof fetch;
    const acting = backendWith().tellBackend.actAndTell(viewer, question, tell, FAILED);
    await jest.advanceTimersByTimeAsync(40_000);
    expect(signals[0].aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(await acting).toEqual({ ok: false, message: FAILED });
    jest.useRealTimers();
  });
});

describe("the notes on an event's page", () => {
  it("are read for the date shown, or for the whole event too", async () => {
    const { tellBackend, rpcs } = backendWith(ok([{ id: "n1" }]));
    expect(await tellBackend.hostNotes(viewer, { eventId: "e1", date: "2027-01-10" }, true)).toEqual([{ id: "n1" }]);
    expect(rpcs[0]).toEqual(["event_notes", { _event_id: "e1", _occurrence_date: "2027-01-10", _whole: true }]);
  });

  it("throw when they can't be read", async () => {
    await expect(backendWith(refused).tellBackend.hostNotes(viewer, { eventId: "e1", date: "2027-01-10" }, false)).rejects.toBeInstanceOf(ReadError);
  });
});
