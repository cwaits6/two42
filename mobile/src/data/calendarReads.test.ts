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
      going: 1,
      maybe: 2,
      goingNames: [person("u2", "Ada")],
      maybeNames: [person("u3", "Cy"), person("u1", "Maya")],
      namesHidden: false,
      host: null,
      mine: "maybe",
      household: [],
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
