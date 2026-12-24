import { CANCELLED_EDIT, STARTED_EDIT } from "@/shared/cancelled";

import { ReadError } from "./backend";
import { cancelledSaveLine, createSupabaseCancelledEvents, readRemovals } from "./cancelledEvents";
import { createSupabaseEventWrites } from "./eventWrites";
import { memberHeaders } from "./memberHeaders";
import { ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1"), logWarn: jest.fn(() => "ref-2") }));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const code = (value: string) => ({ data: null, error: { code: value } });
const later = "2099-03-05T00:00:00Z";
const marks = { start_time: later, recurrence_frequency: null, date_cancelled_at: null, event_cancelled_at: null };

describe("a cancel, a restore and a removal", () => {
  it("names the event's own row, and the day only when one date is meant", async () => {
    const { client, rpcs } = recordingClient({}, { rpc: { event_cancel: ok(null), event_restore: ok(null), event_remove_from_calendar: ok(null) } });
    const { changeCancelled } = createSupabaseCancelledEvents(client);
    const of = { eventId: "s1", date: "2026-11-08" };
    expect(await changeCancelled(viewer, "cancel", { ...of, target: "date" })).toEqual({ ok: true });
    expect(await changeCancelled(viewer, "restore", { ...of, target: "series" })).toEqual({ ok: true });
    expect(await changeCancelled(viewer, "remove", { ...of, target: "event" })).toEqual({ ok: true });
    expect(rpcs).toEqual([
      ["event_cancel", { _event_id: "s1", _occurrence_date: "2026-11-08" }],
      ["event_restore", { _event_id: "s1" }],
      ["event_remove_from_calendar", { _event_id: "s1" }],
    ]);
  });

  it("says why when it is refused", async () => {
    const { client } = recordingClient({}, { rpc: { event_cancel: code("EC003"), event_restore: code("42501") } });
    const { changeCancelled } = createSupabaseCancelledEvents(client);
    const of = { eventId: "s1", date: "2026-11-08", target: "date" } as const;
    expect(await changeCancelled(viewer, "cancel", of)).toEqual({ ok: false, message: STARTED_EDIT });
    expect(await changeCancelled(viewer, "restore", of)).toEqual({ ok: false, message: "Couldn't restore the date. Try again." });
  });
});

describe("what can be restored", () => {
  it("is asked for one group, or for all of the member's", async () => {
    const { client, rpcs } = recordingClient({}, { rpc: { cancelled_events: ok([]) } });
    const { cancelledEvents } = createSupabaseCancelledEvents(client);
    await cancelledEvents(viewer, "g1");
    await cancelledEvents(viewer, null);
    expect(rpcs).toEqual([
      ["cancelled_events", { _group_id: "g1" }],
      ["cancelled_events", {}],
    ]);
  });

  it("is read past the most rows one answer holds", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({ event_id: `e${i}` }));
    const { client } = recordingClient({}, { rpc: { cancelled_events: ok(rows) } });
    expect(await createSupabaseCancelledEvents(client).cancelledEvents(viewer, null)).toHaveLength(1001);
  });

  it("tells a failed read from an empty list", async () => {
    const { client } = recordingClient({}, { rpc: { cancelled_events: code("500") } });
    await expect(createSupabaseCancelledEvents(client).cancelledEvents(viewer, null)).rejects.toBeInstanceOf(ReadError);
  });
});

describe("what the member removed", () => {
  it("is read for them alone, and hides nothing when the read fails", async () => {
    const row = { event_id: "s1", occurrence_date: null };
    const { client, queries } = recordingClient({ event_removals: [ok([row]), refused] });
    expect(await readRemovals(client, viewer)).toEqual([row]);
    expect(queries.event_removals[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "profile_id", "u1"]]));
    expect(await readRemovals(client, viewer)).toEqual([]);
  });
});

it("what the member removed is read past the most rows one answer holds", async () => {
  const rows = (length: number) => ok(Array.from({ length }, (_, i) => ({ event_id: `e${i}`, occurrence_date: null })));
  const { client, queries } = recordingClient({ event_removals: [rows(500), rows(500), rows(1)] });
  expect(await readRemovals(client, viewer)).toHaveLength(1001);
  expect(queries.event_removals.map((calls) => calls.at(-1))).toEqual([["range", 0, 499], ["range", 500, 999], ["range", 1000, 1499]]);
});

describe("a save of a cancelled event", () => {
  const save = (events: Parameters<typeof recordingClient>[0]["events"]) =>
    createSupabaseEventWrites(recordingClient({ events }).client).saveEvent(viewer, "g1", "e1", { title: "New" });

  it("says to restore it first when the database refuses", async () => {
    expect(await save(code("EC002"))).toEqual({ ok: false, message: CANCELLED_EDIT });
  });

  it("says the same to a co-host, whose save matches no row", async () => {
    expect(await save([ok([]), ok({ ...marks, event_cancelled_at: "2026-11-01T00:00:00Z" })])).toEqual({ ok: false, message: CANCELLED_EDIT });
    expect(await save([ok([]), ok(marks)])).toEqual({ ok: false, message: "Couldn't save the event. Try again." });
  });

  it("says it has started once it can't be restored", async () => {
    const { client } = recordingClient({ events: ok({ ...marks, start_time: "2020-01-01T00:00:00Z", date_cancelled_at: "2019-12-01T00:00:00Z" }) });
    expect(await cancelledSaveLine(client, viewer, "g1", "e1")).toBe(STARTED_EDIT);
  });
});

describe("whether Edit event may open", () => {
  const check = (events: Parameters<typeof recordingClient>[0]["events"], occurrence: string | null = null) =>
    createSupabaseCancelledEvents(recordingClient({ events }).client).editIsCancelled(viewer, "g1", "s1", occurrence);
  const weekly = { ...marks, recurrence_frequency: "weekly" };
  const dates = ok([{ start_time: "2026-11-09T00:00:00Z", series_occurrence_date: "2026-11-08T14:30:00Z" }]);

  it("is refused for an event cancelled whole, and for the date asked for", async () => {
    expect(await check(ok({ ...weekly, event_cancelled_at: "2026-11-01T00:00:00Z" }))).toBe(true);
    expect(await check([ok(weekly), dates], "2026-11-08T14:30:00Z")).toBe(true);
  });

  it("is allowed for another date, for every date, and for an event that is on", async () => {
    expect(await check([ok(weekly), dates], "2026-11-15T14:30:00Z")).toBe(false);
    expect(await check([ok(weekly), dates])).toBe(false);
    expect(await check(ok(marks))).toBe(false);
  });
});

it("a call to the web app's API says this version reads cancelled events", () => {
  expect(memberHeaders("tok")).toEqual({ Authorization: "Bearer tok", "x-two42-cancelled-events": "1" });
});
