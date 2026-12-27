import type { SupabaseClient } from "@supabase/supabase-js";

import { NO_SPOTS_READ } from "@/shared/spots";

import { createSupabaseBackend } from "./supabaseBackend";
import type { Event, Viewer } from "./types";

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

/** A client that records every call on a table's query and resolves each query to that table's next result. */
function recordingClient(results: Record<string, Result[]>) {
  const calls: Call[] = [];
  const query = (table: string): unknown =>
    new Proxy(
      {},
      {
        get: (_, key) => {
          if (key === "then") {
            const result = results[table]?.shift() ?? { data: [], error: null };
            return (resolve: (r: Result) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            calls.push({ table, method: String(key), args });
            return query(table);
          };
        },
      },
    );
  // A function's answer is queued under its name, like a table's.
  const rpc = (fn: string, args: unknown) => {
    calls.push({ table: fn, method: "rpc", args: [args] });
    return query(fn);
  };
  return { client: { from: (table: string) => query(table), rpc } as unknown as SupabaseClient, calls };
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
  timeZone: "America/Chicago",
  churchName: null,
};

const event = {
  id: "e1",
  group_id: "g1",
  title: "Supper and study",
  start_time: "2099-03-01T00:00:00Z",
  end_time: "2099-03-01T02:00:00Z",
  is_rsvp_enabled: true,
  show_attendee_list: true,
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  created_by: null,
  event_hosts: [],
} as unknown as Event;

const ok = (data: unknown): Result => ({ data, error: null });
const reply = (user_id: string, status: string) => ({ event_id: "e1", user_id, status, occurrence_date: "2099-02-28" });
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Stone", preferred_name: null, suffix: null, avatar_url: null, family_id: null });

/** The columns each read of the events table asked for, in the order they ran. */
const eventColumns = (calls: Call[]) =>
  calls.filter((call) => call.table === "events" && call.method === "select").map((call) => String(call.args[0]).split(/,\s*/));

describe("an event's replies", () => {
  const read = async (results: Record<string, Result[]>, shown: Event = event) => {
    const { client, calls } = recordingClient({ events: [ok(shown), ok(shown)], groups: [ok({ name: "Tuesday group" })], ...results });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", shown.id, null);
    return { replies: detail!.replies, calls };
  };
  const answers = [reply("u2", "yes"), reply("u3", "maybe"), reply("u4", "no"), reply("u1", "maybe")];
  const group = [person("u1", "Maya"), person("u2", "Ada"), person("u3", "Cy"), person("u4", "Bo"), person("u5", "Di")];
  const asHost = () => ({ can_manage_event: [ok(true)], can_delete_event: [ok(false)] });

  it("names the people going and the people who answered Maybe from the event's group, and tells a member no more", async () => {
    const { replies, calls } = await read({ rsvps: [ok(answers)], event_group_people: [ok(group)] });
    expect(replies).toEqual({
      fromSeriesIds: [],
      going: 1,
      maybe: 2,
      goingNames: [person("u2", "Ada")],
      maybeNames: [person("u3", "Cy"), person("u1", "Maya")],
      namesHidden: false,
      host: null,
      mine: "maybe",
      household: [],
      details: expect.objectContaining({ host: null, prefill: null }),
      spots: NO_SPOTS_READ,
      waitingIds: [],
      waiting: { size: 0, entries: [] },
    });
    expect(eventColumns(calls)[0]).toContain("show_attendee_list");
    expect(calls).toContainEqual({ table: "event_group_people", method: "rpc", args: [{ _event_id: "e1" }] });
    expect(calls.some((call) => call.table === "event_reply_counts" || call.table === "profiles")).toBe(false);
  });

  it("gives a host everyone, by their answer or with none", async () => {
    const { replies } = await read({ ...asHost(), rsvps: [ok(answers)], event_group_people: [ok(group)] }, { ...event, show_attendee_list: false });
    expect(replies).toMatchObject({
      going: 1,
      maybe: 2,
      namesHidden: false,
      host: { no: 1, noReply: 1, noNames: [person("u4", "Bo")], noReplyNames: [person("u5", "Di")] },
    });
  });

  it("counts an answer whose name can't be read, and lists no row for it", async () => {
    const { replies, calls } = await read({
      ...asHost(),
      rsvps: [ok([reply("u2", "yes"), reply("left", "yes"), reply("gone", "yes")])],
      event_group_people: [ok([person("u2", "Ada")])],
      profiles: [ok([{ ...person("left", "Flo"), family_id: "f1", is_unlisted: true }])],
    });
    // A hidden person's household is dropped even for a viewer who can read it.
    expect(replies).toMatchObject({ going: 3, goingNames: [person("u2", "Ada"), person("left", "Flo")], host: { noReply: 0 } });
    expect(calls).toContainEqual({ table: "profiles", method: "in", args: ["id", ["left", "gone"]] });
  });

  it("reads only the counts for a member the event keeps the names from, beside their household's answers", async () => {
    const { replies, calls } = await read(
      {
        rsvps: [ok([reply("u3", "yes")])],
        my_household_profile_ids: [ok(["u1", "u3"])],
        event_group_people: [ok(group)],
        event_reply_counts: [ok({ going: 4, maybe: 2 })],
      },
      { ...event, show_attendee_list: false },
    );
    expect(replies).toMatchObject({ going: 4, maybe: 2, goingNames: [], maybeNames: [], namesHidden: true, host: null, mine: null });
    expect(replies).toMatchObject({ household: [{ id: "u1", status: null }, { id: "u3", first_name: "Cy", status: "yes" }] });
    expect(calls).toContainEqual({ table: "event_reply_counts", method: "rpc", args: [{ _event_id: "e1", _date: "2099-02-28" }] });
  });

  it("shows a date edited on its own with its series' cover photo", async () => {
    const cover = { cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An invitation" };
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: "2099-03-08T00:00:00Z" } as Event;
    const { client, calls } = recordingClient({
      events: [ok(moved), ok({ ...event, ...cover }), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      event_reply_counts: [ok({ going: 1, maybe: 0 })],
    });
    expect((await createSupabaseBackend(client).event(viewer, "g1", "x1", null))?.event).toMatchObject(cover);
    expect(eventColumns(calls)[0]).toEqual(expect.arrayContaining(Object.keys(cover)));
  });

  it("takes the setting of a date edited on its own from its series", async () => {
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: "2099-03-08T00:00:00Z" } as Event;
    const { client, calls } = recordingClient({
      events: [ok(moved), ok({ show_attendee_list: false }), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      event_reply_counts: [ok({ going: 1, maybe: 0 })],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "x1", null);
    expect(eventColumns(calls)[1]).toContain("show_attendee_list");
    expect(detail?.event.show_attendee_list).toBe(false);
    expect(detail?.replies).toMatchObject({ going: 1, namesHidden: true });
    expect(calls).toContainEqual({ table: "event_reply_counts", method: "rpc", args: [{ _event_id: "e1", _date: "2099-03-07" }] });
  });

  it("lists who the member can answer for with each one's answer, Can't go included, from the same reads", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      rsvps: [ok([reply("u2", "yes"), reply("u3", "no")])],
      my_household_profile_ids: [ok(["u1", "u3"])],
      event_group_people: [ok([person("u1", "Maya"), person("u2", "Ada"), person("u3", "Cy")])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({
      going: 1,
      goingNames: [person("u2", "Ada")],
      household: [
        { ...person("u1", "Maya"), status: null },
        { ...person("u3", "Cy"), status: "no" },
      ],
    });
    expect(calls).toContainEqual({ table: "my_household_profile_ids", method: "rpc", args: [{ _group_id: "g1" }] });
  });

  it("are unavailable when the household can't be read, not a household of one", async () => {
    const { client } = recordingClient({
      events: [ok(event), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      my_household_profile_ids: [{ data: null, error: { message: "boom" } }],
    });
    expect((await createSupabaseBackend(client).event(viewer, "g1", "e1", null))?.replies).toBe("unavailable");
  });

  it("ask for no household once the event has ended", async () => {
    const { client, calls } = recordingClient({
      events: [ok({ ...event, start_time: "2020-03-01T00:00:00Z", end_time: "2020-03-01T02:00:00Z" }), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
    });
    expect((await createSupabaseBackend(client).event(viewer, "g1", "e1", null))?.replies).toMatchObject({ household: [] });
    expect(calls.some((call) => call.table === "my_household_profile_ids")).toBe(false);
  });
});

describe("an event that asks for head counts", () => {
  const asking = { ...event, ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true } as Event;
  const totals = { adults: 3, kids: 1, others: 2, childcare_kids: null };
  const set = (family_id: string | null, profile_id: string | null) => ({ family_id, profile_id, others_adults: 1, others_kids: 1, childcare_kids: 1 });
  const reads = () => ({
    events: [ok(asking), ok(asking)],
    groups: [ok({ name: "Tuesday group" })],
    rsvps: [ok([reply("u1", "yes")])],
    my_household_profile_ids: [ok(["u1"])],
    event_head_count_totals: [ok([totals])],
    event_answer_counts: [ok([set("f2", null), set("f1", null)])],
    // A hidden member: the group's names leave out their household, and their own profile has it.
    event_group_people: [ok([person("u1", "Maya")])],
    profiles: [ok([{ id: "u1", family_id: "f1", relationship: "primary" }])],
  });

  it("reads the date's totals and picks out the household's own set, a hidden member's included", async () => {
    const { client, calls } = recordingClient(reads());
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({ headCounts: { totals, own: set("f1", null), sets: [] }, household: [{ id: "u1", family_id: null, relationship: "primary" }] });
    expect(calls.some((call) => call.table === "event_attendee_counts")).toBe(false);
    expect(calls).toContainEqual({ table: "event_head_count_totals", method: "rpc", args: [{ _event_id: "e1", _occurrence_date: "2099-02-28" }] });
    for (const [column, value] of [["org_id", "o1"], ["event_id", "e1"], ["occurrence_date", "2099-02-28"]]) {
      expect(calls).toContainEqual({ table: "event_answer_counts", method: "eq", args: [column, value] });
    }
  });

  it("gives a host each household's set as the database hands it over", async () => {
    const { client, calls } = recordingClient({
      ...reads(),
      can_manage_event: [ok(true)],
      can_delete_event: [ok(false)],
      event_attendee_counts: [ok([set("f2", null), set(null, "u1")])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({ headCounts: { own: set("f1", null), sets: [set("f2", null), set(null, "u1")] } });
    expect(calls).toContainEqual({ table: "event_attendee_counts", method: "rpc", args: [{ _event_id: "e1", _occurrence_date: "2099-02-28" }] });
  });

  it("picks out the household's set on a closed date for a viewer no reply names", async () => {
    const past = { ...asking, start_time: "2020-02-28T18:00:00Z", end_time: "2020-02-28T19:00:00Z" } as Event;
    const { client, calls } = recordingClient({ ...reads(), events: [ok(past), ok(past)], rsvps: [ok([])] });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({ household: [], headCounts: { own: set("f1", null) } });
    expect(calls).toContainEqual({ table: "profiles", method: "in", args: ["id", ["u1"]] });
  });

  it.each(["event_head_count_totals", "event_answer_counts", "event_attendee_counts", "profiles"])("is unavailable when %s can't be read", async (failed) => {
    const { client } = recordingClient({ ...reads(), can_manage_event: [ok(true)], can_delete_event: [ok(false)], [failed]: [{ data: null, error: { message: "boom" } }] });
    expect((await createSupabaseBackend(client).event(viewer, "g1", "e1", null))?.replies).toBe("unavailable");
  });

  it("asks a moved date for what its series asks, and reads the series day's counts, a host's included", async () => {
    const moved = { ...event, id: "e4", series_id: "s1", series_occurrence_date: "2099-02-22T00:00:00Z", ask_head_counts: false };
    const { ask_head_counts, allow_others, others_limit, ask_childcare } = asking;
    const { client, calls } = recordingClient({
      ...reads(),
      events: [ok(moved), ok({ ask_head_counts, allow_others, others_limit, ask_childcare }), ok(event)],
      can_manage_event: [ok(true)],
      can_delete_event: [ok(false)],
      event_attendee_counts: [ok([set("f2", null)])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e4", null);
    expect(detail?.event).toMatchObject({ id: "e4", ask_head_counts: true, others_limit: 3 });
    expect(detail?.replies).toMatchObject({ headCounts: { sets: [set("f2", null)] } });
    for (const table of ["event_head_count_totals", "event_attendee_counts"]) {
      expect(calls).toContainEqual({ table, method: "rpc", args: [{ _event_id: "s1", _occurrence_date: "2099-02-21" }] });
    }
  });

  it("sends only the counts the event asks for, and names a count the database refused", async () => {
    const counts = { others_adults: 2, others_kids: 1, childcare_kids: 1 };
    const { client, calls } = recordingClient({
      rsvp_set_for: [ok(null), ok(null), { data: null, error: { code: "HC001" } }, { data: null, error: { code: "HC002" } }],
    });
    const backend = createSupabaseBackend(client);
    const save = (row: Event) => backend.setHouseholdReply(viewer, row, ["u1"], "yes", counts);
    await save(asking);
    await save({ ...asking, ask_childcare: false });
    const sent = calls.filter((call) => call.method === "rpc").map((call) => call.args[0]);
    const date = { _event_id: "e1", _occurrence_date: "2099-02-28", _profile_ids: ["u1"], _status: "yes" };
    expect(sent).toEqual([
      { ...date, _others_adults: 2, _others_kids: 1, _childcare_kids: 1 },
      { ...date, _others_adults: 2, _others_kids: 1 },
    ]);
    expect(await save(asking)).toEqual({ ok: false, message: "You can bring up to 3 others." });
    expect(await save(asking)).toEqual({ ok: false, message: "Enter no more kids than are coming." });
  });
});

describe("answering for the household", () => {
  it("saves one answer for the people named, on the date shown, and clears it with no status", async () => {
    const { client, calls } = recordingClient({});
    const backend = createSupabaseBackend(client);
    expect(await backend.setHouseholdReply(viewer, event, ["u1", "u3"], "yes")).toEqual({ ok: true });
    await backend.setHouseholdReply(viewer, event, ["u3"], null);
    expect(calls.filter((call) => call.method === "rpc")).toEqual([
      {
        table: "rsvp_set_for",
        method: "rpc",
        args: [{ _event_id: "e1", _occurrence_date: "2099-02-28", _profile_ids: ["u1", "u3"], _status: "yes" }],
      },
      { table: "rsvp_set_for", method: "rpc", args: [{ _event_id: "e1", _occurrence_date: "2099-02-28", _profile_ids: ["u3"] }] },
    ]);
  });

  it("says a refused save wasn't saved", async () => {
    const { client } = recordingClient({ rsvp_set_for: [{ data: null, error: { code: "42501", message: "refused" } }] });
    expect(await createSupabaseBackend(client).setHouseholdReply(viewer, event, ["u9"], "yes")).toEqual({
      ok: false,
      message: "Couldn't save your reply. Try again.",
    });
  });
});

describe("an event opened without a date", () => {
  it("skips a date moved into the past", async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
    const weekly = { ...event, start_time: at(1), end_time: null, recurrence_frequency: "weekly", recurrence_interval: 1 } as Event;
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: weekly.start_time, start_time: at(-1), end_time: null } as Event;
    const { client } = recordingClient({ events: [ok(weekly), ok([moved]), ok(weekly)] });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.event.id).toBe("e1");
    expect(Date.parse(detail!.event.start_time)).toBeGreaterThan(Date.now() + 6 * 86_400_000);
  });
});

describe("the events coming up", () => {
  it("leaves out the day a date stood on once it moved more than a year ahead", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
    const weekly = { ...event, start_time: at(-10), end_time: null, recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "never" } as Event;
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: at(4), start_time: at(500), end_time: null } as Event;
    const { client, calls } = recordingClient({ events: [ok([]), ok([weekly, moved])] });
    const listed = await createSupabaseBackend(client).upcomingEvents(viewer, "g1");
    const days = listed.map((e) => Math.round((Date.parse(e.start_time) - Date.now()) / DAY));
    expect(days).not.toContain(4);
    expect(days).toContain(11);
    const [outside, which] = calls.filter((call) => call.method === "or").map((call) => String(call.args[0]));
    expect(outside).toMatch(/^start_time\.lt\.[^,]+,start_time\.gt\.[^,]+$/);
    expect(which).toContain("series_occurrence_date.gte.");
  });

  it("give a date saved on its own its event's cover photo, whether that event is listed or read apart", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
    const cover = { cover_photo_url: "u", cover_photo_shape: "card", cover_photo_description: "An invitation" };
    const none = { cover_photo_url: null, cover_photo_shape: null, cover_photo_description: null };
    const root = { ...event, ...cover, start_time: at(1), end_time: null } as Event;
    const moved = { ...event, ...none, id: "x1", series_id: "e1", series_occurrence_date: at(4), start_time: at(5), end_time: null } as Event;
    const listed = async (...events: Result[]) => createSupabaseBackend(recordingClient({ events }).client).upcomingEvents(viewer, "g1");

    const together = await listed(ok([root, moved]), ok([]));
    expect(together.map((e) => e.id)).toEqual(["e1", "x1"]);
    expect(together[1]).toMatchObject(cover);
    const apart = await listed(ok([moved]), ok([]), ok([{ id: "e1", ...cover }]));
    expect(apart.map((e) => e.id)).toEqual(["x1"]);
    expect(apart[0]).toMatchObject(cover);
  });
});

/** A row read without these passes for an event that is on, and no type says so. */
const CANCEL_MARKS = ["date_cancelled_at", "cancel_placeholder", "cancel_hidden", "event_cancelled_at", "event_cancel_shown_until"];

describe("the marks of a cancelled event", () => {
  const cancelled = { ...event, is_cancelled: true, date_cancelled_at: "2026-01-01T00:00:00Z", cancel_placeholder: true, series_id: "s1" } as Event;
  const weekly = { ...event, recurrence_frequency: "weekly", recurrence_interval: 1 } as Event;
  const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: event.start_time } as Event;

  it.each([
    ["List, and the series its cancelled dates need", 3, { events: [ok([cancelled]), ok([]), ok([])] }, (b: ReturnType<typeof createSupabaseBackend>) => b.upcomingEvents(viewer, "g1")],
    ["Home", 3, { events: [ok([cancelled]), ok([]), ok([])] }, (b: ReturnType<typeof createSupabaseBackend>) => b.homeDates(viewer, "g1")],
    // The date, its series and the series' edited dates come before what the page reads of its hosts.
    ["an event's page", 3, { events: [ok(moved), ok(weekly), ok([moved]), ok(event)] }, (b: ReturnType<typeof createSupabaseBackend>) => b.event(viewer, "g1", "x1", null)],
  ])("are in every read for %s", async (_, reads, results, run) => {
    const { client, calls } = recordingClient(results);
    await run(createSupabaseBackend(client));
    const read = eventColumns(calls).slice(0, reads);
    expect(read).toHaveLength(reads);
    for (const columns of read) expect(columns).toEqual(expect.arrayContaining(CANCEL_MARKS));
  });
});

describe("whether a cancelled event still has a date to come", () => {
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const cancelled = { ...event, end_time: null, event_cancelled_at: at(-30), event_cancel_shown_until: null };
  const comes = async (row: object, ...more: Result[]) => {
    const { client } = recordingClient({ events: [ok(row), ...more, ok(event)] });
    return (await createSupabaseBackend(client).event(viewer, "g1", "e1", null))?.hasDateToCome;
  };

  it("is so until an event with one date starts", async () => {
    expect(await comes({ ...cancelled, start_time: at(1) })).toBe(true);
    expect(await comes({ ...cancelled, start_time: at(-0.01) })).toBe(false);
  });

  it("is so until the last date of a repeating event starts, one moved later included", async () => {
    const weekly = { ...cancelled, start_time: at(-20), recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "count", recurrence_count: 3 };
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: at(-6), start_time: at(2), end_time: null };
    expect(await comes({ ...weekly, recurrence_count: 4 }, ok([]))).toBe(true);
    expect(await comes(weekly, ok([]))).toBe(false);
    expect(await comes(weekly, ok([moved]))).toBe(true);
  });
});

describe("the member's own replies", () => {
  it("are read as the member, in their church, a page at a time until one comes back short", async () => {
    const full = Array.from({ length: 500 }, (_, i) => reply("u1", i % 2 ? "yes" : "no"));
    const { client, calls } = recordingClient({ rsvps: [ok(full), ok([reply("u1", "maybe")])] });
    const rows = await createSupabaseBackend(client).ownReplies(viewer);
    expect(rows).toHaveLength(501);
    expect(calls.filter((call) => call.method === "select").map((call) => call.args[0])).toEqual([
      "event_id, user_id, status, occurrence_date, waiting_order, from_series",
      "event_id, user_id, status, occurrence_date, waiting_order, from_series",
    ]);
    expect(calls).toContainEqual({ table: "rsvps", method: "eq", args: ["org_id", "o1"] });
    expect(calls).toContainEqual({ table: "rsvps", method: "eq", args: ["user_id", "u1"] });
    expect(calls.filter((call) => call.method === "range").map((call) => call.args)).toEqual([
      [0, 499],
      [500, 999],
    ]);
  });

  it("fail the read rather than pass for no replies", async () => {
    const { client } = recordingClient({ rsvps: [{ data: null, error: { message: "boom" } }] });
    await expect(createSupabaseBackend(client).ownReplies(viewer)).rejects.toThrow("read failed");
  });
});
