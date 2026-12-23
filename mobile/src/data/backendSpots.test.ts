import type { SupabaseClient } from "@supabase/supabase-js";

import { NO_COUNTS } from "@/shared/headCounts";
import { LATE_ANSWER, LATE_COUNTS } from "@/shared/spots";

import { createSupabaseBackend } from "./supabaseBackend";
import { hiddenRpc, HIDDEN_RPC } from "./testing/hiddenPeopleRpc";
import type { Event, Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1"), logWarn: jest.fn(() => "ref-2") }));

type Row = Record<string, unknown>;
type Failure = { code: string; details?: string };

/**
 * A client that answers each table and function with its rows. Events come back with the columns asked for
 * and no others, one by its id, so a setting left out of a read is missing here as it would be in the app.
 */
function clientWith(rows: Record<string, unknown>, failure: Failure | null = null, calls: [string, unknown][] = []) {
  const query = (name: string) => {
    let from = 0;
    let single = false;
    let columns: string[] | null = null;
    let id: unknown;
    const answer = () => {
      if (failure && name.startsWith("rsvp_")) return { data: null, error: failure };
      const held = rows[name];
      if (!Array.isArray(held)) return { data: held ?? (single ? null : []), error: null };
      const found = (held as Row[])
        .filter((row) => name !== "events" || id === undefined || row.id === id)
        .map((row) => (name === "events" && columns ? Object.fromEntries(columns.map((c) => [c, row[c]])) : row));
      return { data: single ? (found[0] ?? null) : from > 0 ? [] : found, error: null };
    };
    const chain: unknown = new Proxy(
      {},
      {
        get: (_, key: string) =>
          key === "then"
            ? (resolve: (value: unknown) => unknown) => resolve(answer())
            : (...args: unknown[]) => {
                if (key === "select" && /^[\w, ]+$/.test(String(args[0]))) columns = String(args[0]).split(", ");
                if (key === "eq" && args[0] === "id") id = args[1];
                if (key === "range") from = args[0] as number;
                if (key === "maybeSingle") single = true;
                return chain;
              },
      },
    );
    return chain;
  };
  return {
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
    from: query,
    rpc: (name: string, args: unknown) => {
      calls.push([name, args]);
      return name === HIDDEN_RPC ? hiddenRpc() : query(name);
    },
  } as unknown as SupabaseClient;
}

const viewer = { userId: "me", orgId: "o1", role: "member", firstName: "Maya", timeZone: "America/New_York" } as Viewer;
const START = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
START.setUTCHours(17, 0, 0, 0);
const START_ISO = START.toISOString();
const DAY = START_ISO.slice(0, 10);
const REPLY_BY = new Date(START.getTime() - 60 * 60 * 1000).toISOString();

const event = {
  id: "e1",
  group_id: "g1",
  title: "Potluck",
  start_time: START_ISO,
  end_time: null,
  is_rsvp_enabled: true,
  show_attendee_list: true,
  ask_head_counts: false,
  recurrence_frequency: null,
  series_id: null,
  series_occurrence_date: null,
  is_cancelled: false,
  created_by: null,
  event_hosts: [],
  spot_limit: 1,
  reply_by: REPLY_BY,
};
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Lopez", preferred_name: null, suffix: null, avatar_url: null, family_id: null });
const going = (user_id: string, waiting_order: number | null) => ({ event_id: "e1", user_id, status: "yes", occurrence_date: DAY, waiting_order, from_series: false });
const position = { event_id: "e1", occurrence_date: DAY, profile_id: "me", first_name: "Maya", position: 1, from_series: false };
const full = {
  events: [event],
  groups: [{ name: "Tuesday group" }],
  rsvps: [going("ada", null), going("me", 1), going("ben", 2)],
  my_household_profile_ids: ["me"],
  event_group_people: [person("ada", "Ada"), person("me", "Maya"), person("ben", "Ben")],
  event_spots: [{ event_id: "e1", occurrence_date: DAY, taken: 1, waiting: 2 }],
  my_waiting_positions: [position],
  can_manage_event: false,
};
const open = async (rows: Record<string, unknown>, id = "e1") => {
  const detail = (await createSupabaseBackend(clientWith(rows)).event(viewer, "g1", id, null))!;
  if (!detail.replies || detail.replies === "unavailable") throw new Error("the replies weren't read");
  return { event: detail.event, replies: detail.replies };
};

describe("an event with a spot limit", () => {
  it("comes with its limit, its reply-by time, its spots and the member's place on the list", async () => {
    const { event: shown, replies } = await open(full);
    expect(shown).toMatchObject({ spot_limit: 1, reply_by: REPLY_BY });
    expect(replies.spots).toEqual({ spots: full.event_spots, positions: [position], hostedIds: [] });
  });

  it("keeps a member who waits, and everyone else who does, out of Going", async () => {
    const { replies } = await open(full);
    expect(replies.waitingIds).toEqual(["me"]);
    expect([replies.going, replies.goingNames.map((p) => p.id)]).toEqual([1, ["ada"]]);
    expect(replies.waiting?.size).toBe(2);
    expect(replies.waiting?.entries.map((e) => [e.number, e.people.map((p) => p.id)])).toEqual([
      [1, ["me"]],
      [2, ["ben"]],
    ]);
  });

  it("gives a member the size of the list and nobody on it while names are kept from the group", async () => {
    const { replies } = await open({
      ...full,
      events: [{ ...event, show_attendee_list: false }],
      rsvps: [going("me", 1)],
      event_reply_counts: [{ going: 1, maybe: 0 }],
    });
    expect(replies.waiting).toEqual({ size: 2, entries: [] });
    expect(replies.waitingIds).toEqual(["me"]);
  });

  it("holds a date edited on its own to its series' settings", async () => {
    const edited = { ...event, id: "x1", series_id: "e1", series_occurrence_date: START_ISO, spot_limit: null, reply_by: null };
    const { event: shown, replies } = await open({ ...full, events: [edited, event] }, "x1");
    expect(shown).toMatchObject({ id: "x1", spot_limit: 1, reply_by: REPLY_BY });
    expect(replies.spots?.spots).toEqual(full.event_spots);
  });
});

describe("a save the spots or the reply-by time refuse", () => {
  const refusals: [Failure, string][] = [
    [{ code: "SP001", details: "1" }, "Only 1 spot is left."],
    [{ code: "SP001", details: "0" }, "No spots are left."],
    [{ code: "RC001" }, LATE_ANSWER],
    [{ code: "RC002" }, LATE_COUNTS],
    [{ code: "57014" }, "Couldn't save your reply. Try again."],
  ];
  it.each(refusals)("says why, on every way to save: %j", async (failure, message) => {
    const backend = createSupabaseBackend(clientWith({}, failure));
    const to = event as unknown as Event;
    const details = { _note: "", _short_answers: [], _people: [], _others_choices: [] };
    expect(await backend.setReply(viewer, to, "yes")).toEqual({ ok: false, message });
    expect(await backend.setHouseholdReply(viewer, to, ["me"], "yes", NO_COUNTS)).toEqual({ ok: false, message });
    expect(await backend.saveAnswer(viewer, to, ["me"], "yes", { counts: NO_COUNTS, details })).toEqual({ ok: false, message });
  });
});

describe("Home", () => {
  it("reads the spots and the member's place for the week's events", async () => {
    const home = await createSupabaseBackend(clientWith(full)).groupHome(viewer, "g1");
    expect(home.events).toMatchObject([{ id: "e1", spot_limit: 1, reply_by: REPLY_BY }]);
    expect(home.spots).toEqual({ spots: full.event_spots, positions: [position], hostedIds: [] });
  });
});

describe("Home with a date moved to this week from far away", () => {
  it("asks for the spots of the day it stood on", async () => {
    const stood = new Date(START.getTime() + 60 * 24 * 60 * 60 * 1000).toISOString();
    const series = { ...event, recurrence_frequency: "monthly", recurrence_interval: 1, recurrence_end_mode: "never" };
    const moved = { ...event, id: "x1", series_id: "e1", series_occurrence_date: stood };
    const calls: [string, unknown][] = [];
    await createSupabaseBackend(clientWith({ ...full, events: [series, moved] }, null, calls)).groupHome(viewer, "g1");
    expect(calls).toContainEqual(["event_spots", expect.objectContaining({ _to: stood.slice(0, 10) })]);
  });
});

describe("a repeating event answered for every date", () => {
  const weekly = { ...event, spot_limit: null, reply_by: null, recurrence_frequency: "weekly", recurrence_interval: 1, recurrence_end_mode: "never" };
  const every = [{ event_id: "e1", profile_id: "me", first_name: "Maya", status: "yes" }];
  const rows = { ...full, events: [weekly], rsvps: [], my_household_every_date: every, event_series_notes: [{ note: "Pie" }] };

  it("comes with it, and shows it on a date with no row of its own", async () => {
    const { replies } = await open(rows);
    expect(replies).toMatchObject({ mine: "yes", fromSeriesIds: ["me"], everyDate: { statuses: { me: "yes" }, details: { note: "Pie" } } });
  });

  it("leaves a date with a spot limit to its own row, which says whether they have a spot", async () => {
    const { replies } = await open({ ...rows, events: [{ ...weekly, spot_limit: 1 }] });
    expect(replies).toMatchObject({ mine: null, fromSeriesIds: [], everyDate: { statuses: { me: "yes" } } });
  });

  it("is read by its series for a date edited on its own, which still doesn't repeat", async () => {
    const edited = { ...event, id: "x1", series_id: "e1", series_occurrence_date: START_ISO };
    const { event: shown, replies } = await open({ ...rows, events: [edited, weekly] }, "x1");
    expect(shown.recurrence_frequency).toBeNull();
    expect(replies.everyDate?.statuses).toEqual({ me: "yes" });
  });

  it("is left out on a date that asks for RSVPs while its series doesn't", async () => {
    const edited = { ...event, id: "x1", series_id: "e1", series_occurrence_date: START_ISO };
    const { event: shown, replies } = await open({ ...rows, events: [edited, { ...weekly, is_rsvp_enabled: false }] }, "x1");
    expect(shown.is_rsvp_enabled).toBe(true);
    expect(replies.everyDate).toBeUndefined();
  });

  it("asks nothing for an event with one date", async () => {
    expect((await open({ ...rows, events: [event] })).replies.everyDate).toBeUndefined();
  });
});
