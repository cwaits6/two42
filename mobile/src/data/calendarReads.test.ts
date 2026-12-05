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
  return { client: { from: (table: string) => query(table) } as unknown as SupabaseClient, calls };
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
} as Event;

const ok = (data: unknown): Result => ({ data, error: null });
const reply = (user_id: string, status: string) => ({ event_id: "e1", user_id, status, occurrence_date: "2099-02-28" });
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Stone", preferred_name: null, suffix: null, avatar_url: null });

describe("an event's replies", () => {
  it("names the people going and the people who answered Maybe from one profiles read", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event)],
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
    });

    const profiles = calls.filter((call) => call.table === "profiles");
    expect(profiles.filter((call) => call.method === "select")).toEqual([
      { table: "profiles", method: "select", args: ["id, first_name, last_name, preferred_name, suffix, avatar_url"] },
    ]);
    expect(profiles).toContainEqual({ table: "profiles", method: "eq", args: ["org_id", "o1"] });
    // Someone who can't go is never read by name.
    expect(profiles).toContainEqual({ table: "profiles", method: "in", args: ["id", ["u2", "u3", "u1"]] });
  });

  it("reads no names when nobody is coming", async () => {
    const { client, calls } = recordingClient({
      events: [ok(event)],
      groups: [ok({ name: "Tuesday group" })],
      rsvps: [ok([reply("u4", "no")])],
    });
    const detail = await createSupabaseBackend(client).event(viewer, "g1", "e1", null);
    expect(detail?.replies).toEqual({ going: 0, maybe: 0, goingNames: [], maybeNames: [], mine: null });
    expect(calls.some((call) => call.table === "profiles")).toBe(false);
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
