import type { SupabaseClient } from "@supabase/supabase-js";

import { NO_COUNTS } from "@/shared/headCounts";

import { ReadError } from "./backend";
import { readEveryDate, readEveryDateSaved, saveEveryDate } from "./everyDate";
import type { Event, Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1") }));

type Rows = Record<string, unknown[] | "fails">;
/** Answers each table and function with its rows, and keeps every call. */
function clientWith(rows: Rows, failure: { code: string } = { code: "57014" }) {
  const calls: unknown[][] = [];
  const query = (name: string, args?: unknown) => {
    calls.push([name, ...(args ? [args] : [])]);
    let from = 0;
    const chain: unknown = new Proxy(
      {},
      {
        get: (_, key: string) =>
          key === "then"
            ? (resolve: (value: unknown) => unknown) =>
                resolve(rows[name] === "fails" ? { data: null, error: failure } : { data: from > 0 ? [] : (rows[name] ?? []), error: null })
            : (...given: unknown[]) => {
                if (key === "range") from = given[0] as number;
                calls.push([name, key, ...given]);
                return chain;
              },
      },
    );
    return chain;
  };
  return { client: { from: query, rpc: query } as unknown as SupabaseClient, calls };
}

const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const asksNothing = { ask_head_counts: false, allow_others: false, others_limit: 3, ask_childcare: false, ask_food_needs: false };
const event = (id: string, more: Partial<Event> = {}) =>
  ({ id, is_rsvp_enabled: true, series_id: null, recurrence_frequency: "weekly", ...asksNothing, ...more }) as Event;
const chloe = { event_id: "s1", profile_id: "chloe", first_name: "Chloe", status: "yes" };

describe("the answers for every date List shows", () => {
  it("are read for the repeating events, a moved date by its series, with the ones that ask for anything", async () => {
    const { client, calls } = clientWith({
      events: [event("s2", { ask_head_counts: true, allow_others: true })],
      my_household_every_date: [chloe],
      event_questions: [{ id: "q", event_id: "s3" }],
    });
    const dates = [
      event("s1"),
      event("moved", { series_id: "s2", recurrence_frequency: null }),
      event("s3"),
      event("once", { recurrence_frequency: null }),
      event("quiet", { is_rsvp_enabled: false }),
    ];
    expect(await readEveryDate(client, viewer, dates)).toEqual({
      answers: [chloe],
      repeatingIds: ["s1", "s3", "s2"],
      askingIds: ["s3", "s2"],
    });
    expect(calls).toContainEqual(["my_household_every_date", { _event_ids: ["s1", "s3", "s2"] }]);
    expect(calls).toContainEqual(["events", "eq", "org_id", "o1"]);
  });

  it("ask nothing of the database without a repeating event", async () => {
    const { client, calls } = clientWith({});
    expect(await readEveryDate(client, viewer, [event("once", { recurrence_frequency: null })])).toMatchObject({ repeatingIds: [] });
    expect(calls).toEqual([]);
  });

  it("never fail the list, and count questions that couldn't be read as asked", async () => {
    const { client } = clientWith({ my_household_every_date: "fails", event_questions: "fails" });
    expect(await readEveryDate(client, viewer, [event("s1")])).toEqual({
      answers: null,
      repeatingIds: ["s1"],
      askingIds: ["s1"],
      unreadParts: ["askingIds"],
    });
  });
});

describe("what the household saved for every date of one event", () => {
  it("is read by the series, and only the member's own words", async () => {
    const { client, calls } = clientWith({
      my_household_every_date: [chloe],
      event_series_notes: [{ note: "Pie" }],
      event_series_food_needs: [{ food_needs: null }],
      event_series_counts: [{ family_id: "f1", profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 0 }],
      event_series_others_choices: [{ choice_id: "chi", people: 1 }],
    });
    const saved = await readEveryDateSaved(client, viewer, event("moved", { series_id: "s1", ask_food_needs: true }));
    expect(saved).toMatchObject({
      statuses: { chloe: "yes" },
      counts: [{ family_id: "f1", others_adults: 1 }],
      details: { note: "Pie", foodNeeds: "", others: { chi: 1 } },
      prefill: null,
    });
    for (const table of ["event_series_notes", "event_series_short_answers", "event_series_food_needs", "event_series_choice_answers"]) {
      expect(calls).toContainEqual([table, "eq", "event_id", "s1"]);
      expect(calls).toContainEqual([table, "eq", "profile_id", "me"]);
    }
  });

  it("throws when part of it couldn't be read", async () => {
    const { client } = clientWith({ event_series_counts: "fails" });
    await expect(readEveryDateSaved(client, viewer, event("s1"))).rejects.toThrow(ReadError);
  });
});

describe("saving an answer for every date", () => {
  const details = { _note: "Late", _short_answers: [], _people: [] };
  const refused = [{ occurrence_date: "2099-03-04", starts_at: "2099-03-05T00:00:00Z", spots_left: 1 }];

  it("sends the form for the series, and returns the dates that kept their counts", async () => {
    const { client, calls } = clientWith({ rsvp_set_every_date: refused });
    const date = event("moved", { series_id: "s1", ask_head_counts: true, allow_others: true });
    const form = { counts: { ...NO_COUNTS, others_adults: 2 }, details };
    expect(await saveEveryDate(client, date, ["me", "chloe"], "yes", form)).toEqual({ ok: true, refused });
    expect(calls[0][1]).toMatchObject({
      _event_id: "s1",
      _profile_ids: ["me", "chloe"],
      _status: "yes",
      _saves_words: true,
      _others_adults: 2,
      _note: "Late",
    });
  });

  it("sends no words with one tap, and no answer to clear", async () => {
    const { client, calls } = clientWith({});
    await saveEveryDate(client, event("s1"), ["me"], "no");
    await saveEveryDate(client, event("s1"), ["me"], null);
    expect(calls).toEqual([
      ["rsvp_set_every_date", { _event_id: "s1", _profile_ids: ["me"], _status: "no" }],
      ["rsvp_set_every_date", { _event_id: "s1", _profile_ids: ["me"] }],
    ]);
  });

  it("says why the form was refused, and otherwise only that it wasn't saved", async () => {
    const failing = (code: string) => clientWith({ rsvp_set_every_date: "fails" }, { code }).client;
    const form = { counts: NO_COUNTS, details };
    expect(await saveEveryDate(failing("HC002"), event("s1"), ["me"], "yes", form)).toEqual({
      ok: false,
      message: "Enter no more kids than are coming.",
    });
    expect(await saveEveryDate(failing("57014"), event("s1"), ["me"], "yes")).toEqual({
      ok: false,
      message: "Couldn't save your reply. Try again.",
    });
  });
});
