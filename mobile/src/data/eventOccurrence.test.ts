import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseBackend } from "./supabaseBackend";
import { HIDDEN_RPC, hiddenRpc } from "./testing/hiddenPeopleRpc";
import type { Event, Viewer } from "./types";

type Result = { data: unknown; error: unknown };

/**
 * A client whose `events` reads resolve to `single` when the query ends in
 * maybeSingle() and to `list` otherwise; every other table resolves to `other`.
 */
function stubClient(single: Event, list: Event[], other: Result): SupabaseClient {
  const query = (result: () => Result): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === "then") return (resolve: (r: Result) => void) => resolve(result());
          if (key === "maybeSingle") return () => query(() => ({ data: single, error: null }));
          return () => query(result);
        },
      },
    );
  return {
    from: (table: string) =>
      query(() => (table === "events" ? { data: list, error: null } : table === "event_removals" ? { data: [], error: null } : other)),
    rpc: (name: string) => (name === HIDDEN_RPC ? hiddenRpc() : Promise.resolve({ data: false, error: null })),
  } as unknown as SupabaseClient;
}

const viewer: Viewer = {
  userId: "u1",
  orgId: "o1",
  role: "member",
  setupCompleted: true,
  firstName: "Maya",
  preferredName: null,
  lastName: null,
  suffix: null,
  timeZone: "UTC",
  churchName: null,
};

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
// With no date asked for, repeat dates are worked out only a couple of years ahead, so the series starts next week.
const first = new Date(Math.ceil(Date.now() / WEEK) * WEEK + WEEK);
const week = (n: number) => new Date(first.getTime() + n * WEEK).toISOString();

const series = {
  id: "s1",
  group_id: "g1",
  title: "Weekly study",
  start_time: week(0),
  end_time: week(0),
  is_rsvp_enabled: false,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
  recurrence_count: null,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  is_cancelled: false,
  created_by: null,
  event_hosts: [],
} as unknown as Event;

const cancelledSecondWeek = {
  ...series,
  id: "c1",
  recurrence_frequency: null,
  series_id: "s1",
  series_occurrence_date: week(1),
  start_time: week(1),
  is_cancelled: true,
} as Event;

describe("opening one date of a repeating event", () => {
  const backend = () =>
    createSupabaseBackend(stubClient(series, [cancelledSecondWeek], { data: { name: "Tuesday group" }, error: null }));

  it("shows the date asked for", async () => {
    const detail = await backend().event(viewer, "g1", "s1", week(2));
    expect(Date.parse(detail!.event.start_time)).toBe(Date.parse(week(2)));
  });

  it("shows nothing for a cancelled date rather than another date", async () => {
    expect(await backend().event(viewer, "g1", "s1", week(1))).toBeNull();
  });

  it("shows the next date when none is asked for", async () => {
    const detail = await backend().event(viewer, "g1", "s1", null);
    expect(Date.parse(detail!.event.start_time)).toBe(Date.parse(week(0)));
  });
});

describe("opening a repeating event with no date left to show", () => {
  const once = { ...series, recurrence_end_mode: "count", recurrence_count: 1 } as Event;
  const firstDate = { ...cancelledSecondWeek, series_occurrence_date: week(0), start_time: week(0) } as Event;
  const open = (rows: Event[]) =>
    createSupabaseBackend(stubClient(once, rows, { data: { name: "Tuesday group" }, error: null })).event(viewer, "g1", "s1", null);

  it("shows its first date, and says when that one was deleted", async () => {
    const detail = await open([firstDate]);
    expect(detail).toMatchObject({ event: { id: "s1", start_time: week(0) }, isDateGone: true });
    expect((await open([]))!.isDateGone).toBeUndefined();
    expect((await open([{ ...firstDate, date_cancelled_at: week(-1), cancel_placeholder: true }]))!.isDateGone).toBeUndefined();
    expect((await open([firstDate, { ...firstDate, id: "x1", is_cancelled: false }]))!.isDateGone).toBeUndefined();
  });
});

describe("opening a past date of a long-running repeating event", () => {
  const started = { ...series, id: "s2", start_time: week(-60), end_time: week(-60) } as Event;

  it("shows the date asked for, as the month and week views offer it", async () => {
    const backend = createSupabaseBackend(stubClient(started, [], { data: { name: "Tuesday group" }, error: null }));
    const detail = await backend.event(viewer, "g1", "s2", week(-4));
    expect(Date.parse(detail!.event.start_time)).toBe(Date.parse(week(-4)));
  });
});

describe("opening a repeating event's date years ahead", () => {
  const ahead = (asked: string, from: Event) =>
    createSupabaseBackend(stubClient(from, [], { data: { name: "Tuesday group" }, error: null })).event(
      viewer,
      "g1",
      from.id,
      asked,
    );

  it("shows a weekly date three years ahead, as the month and week views offer it", async () => {
    const detail = await ahead(week(156), series);
    expect(Date.parse(detail!.event.start_time)).toBe(Date.parse(week(156)));
  });

  it("shows a daily date 600 days ahead", async () => {
    const daily = { ...series, id: "s3", recurrence_frequency: "daily" } as Event;
    const asked = new Date(first.getTime() + 600 * DAY).toISOString();
    const detail = await ahead(asked, daily);
    expect(Date.parse(detail!.event.start_time)).toBe(Date.parse(asked));
  });
});
