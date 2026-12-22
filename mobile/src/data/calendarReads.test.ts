import type { SupabaseClient } from "@supabase/supabase-js";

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
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  created_by: null,
  event_hosts: [],
} as unknown as Event;

const ok = (data: unknown): Result => ({ data, error: null });
const reply = (user_id: string, status: string) => ({ event_id: "e1", user_id, status, occurrence_date: "2099-02-28" });
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Stone", preferred_name: null, suffix: null, avatar_url: null });

describe("an event's replies", () => {
  it("names the people going and the people who answered Maybe from one profiles read", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      rsvps: [ok([reply("u2", "yes"), reply("u3", "maybe"), reply("u4", "no"), reply("u1", "maybe")])],
      profiles: [ok([person("u3", "Cy"), person("u2", "Ada"), person("u1", "Maya")])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toEqual({
      going: 1,
      maybe: 2,
      goingNames: [person("u2", "Ada")],
      maybeNames: [person("u3", "Cy"), person("u1", "Maya")],
      mine: "maybe",
      household: [],
    });

    const profiles = calls.filter((call) => call.table === "profiles");
    expect(profiles.filter((call) => call.method === "select")).toEqual([
      { table: "profiles", method: "select", args: ["id, first_name, last_name, preferred_name, suffix, avatar_url, family_id, relationship"] },
    ]);
    expect(profiles).toContainEqual({ table: "profiles", method: "eq", args: ["org_id", "o1"] });
    // Someone who can't go is never read by name.
    expect(profiles).toContainEqual({ table: "profiles", method: "in", args: ["id", ["u2", "u3", "u1"]] });
  });

  it("reads no names when nobody is coming", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      rsvps: [ok([reply("u4", "no")])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toEqual({ going: 0, maybe: 0, goingNames: [], maybeNames: [], mine: null, household: [] });
    expect(calls.some((call) => call.table === "profiles")).toBe(false);
  });

  it("lists who the member can answer for with each one's answer, Can't go included, from the same reads", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event), ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      rsvps: [ok([reply("u2", "yes"), reply("u3", "no")])],
      my_household_profile_ids: [ok(["u1", "u3"])],
      profiles: [ok([person("u1", "Maya"), person("u2", "Ada"), person("u3", "Cy")])],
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
    expect(calls).toContainEqual({ table: "profiles", method: "in", args: ["id", ["u2", "u1", "u3"]] });
    expect(calls.filter((call) => call.table === "rsvps" && call.method === "select")).toHaveLength(1);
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
    profiles: [ok([{ ...person("u1", "Maya"), family_id: "f1", relationship: "primary" }])],
  });

  it("reads the date's totals and sets, and picks out the household's own", async () => {
    const { client, calls } = recordingClient(reads());
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({ headCounts: { totals, own: set("f1", null), sets: [set("f2", null), set("f1", null)] } });
    expect(calls).toContainEqual({ table: "event_head_count_totals", method: "rpc", args: [{ _event_id: "e1", _occurrence_date: "2099-02-28" }] });
    for (const [column, value] of [["org_id", "o1"], ["event_id", "e1"], ["occurrence_date", "2099-02-28"]]) {
      expect(calls).toContainEqual({ table: "event_answer_counts", method: "eq", args: [column, value] });
    }
  });

  it("picks out the household's set on a closed date for a viewer no reply names", async () => {
    const past = { ...asking, start_time: "2020-02-28T18:00:00Z", end_time: "2020-02-28T19:00:00Z" } as Event;
    const { client, calls } = recordingClient({ ...reads(), events: [ok(past), ok(past)], rsvps: [ok([])] });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toMatchObject({ household: [], headCounts: { own: set("f1", null) } });
    expect(calls).toContainEqual({ table: "profiles", method: "in", args: ["id", ["u1"]] });
  });

  it.each(["event_head_count_totals", "event_answer_counts"])("is unavailable when %s can't be read", async (failed) => {
    const { client } = recordingClient({ ...reads(), [failed]: [{ data: null, error: { message: "boom" } }] });
    expect((await createSupabaseBackend(client).event(viewer, "g1", "e1", null))?.replies).toBe("unavailable");
  });

  it("asks a moved date for what its series asks, and reads the series day's counts", async () => {
    const moved = { ...event, id: "e4", series_id: "s1", series_occurrence_date: "2099-02-22T00:00:00Z", ask_head_counts: false };
    const { ask_head_counts, allow_others, others_limit, ask_childcare } = asking;
    const { client, calls } = recordingClient({ ...reads(), events: [ok(moved), ok({ ask_head_counts, allow_others, others_limit, ask_childcare }), ok(event)] });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e4", null);
    expect(detail?.event).toMatchObject({ id: "e4", ask_head_counts: true, others_limit: 3 });
    expect(calls).toContainEqual({ table: "event_head_count_totals", method: "rpc", args: [{ _event_id: "s1", _occurrence_date: "2099-02-21" }] });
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

describe("the member's own replies", () => {
  it("are read as the member, in their church, a page at a time until one comes back short", async () => {
    const full = Array.from({ length: 500 }, (_, i) => reply("u1", i % 2 ? "yes" : "no"));
    const { client, calls } = recordingClient({ rsvps: [ok(full), ok([reply("u1", "maybe")])] });
    const rows = await createSupabaseBackend(client).ownReplies(viewer);
    expect(rows).toHaveLength(501);
    expect(calls.filter((call) => call.method === "select").map((call) => call.args[0])).toEqual([
      "event_id, user_id, status, occurrence_date",
      "event_id, user_id, status, occurrence_date",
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
