import { beforeEach, describe, expect, it, vi } from "vitest";

import { getEveryDateRead, NO_EVERY_DATE_READ } from "@/lib/events/everyDateReads";

type Result = { data: unknown[] | null; error: { code: string } | null };
const FAILED: Result = { data: null, error: { code: "57014" } };

let answers: Result;
let questions: Result;
let calls: unknown[][];

function query(result: () => Result, ...call: unknown[]) {
  calls.push(call);
  const chain = {
    select: () => chain,
    in: () => chain,
    order: () => chain,
    range: (from: number) => Promise.resolve(from > 0 && result().data ? { data: [], error: null } : result()),
  };
  return chain;
}

vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => query(() => questions, table),
    rpc: (fn: string, args: unknown) => query(() => answers, fn, args),
  }),
}));

type Row = Parameters<typeof getEveryDateRead>[0][number];
const weekly = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  series_id: null,
  group_id: "g1",
  recurrence_frequency: "weekly",
  event_cancelled_at: null,
  is_rsvp_enabled: true,
  ask_head_counts: false,
  allow_others: false,
  others_limit: 3,
  ask_childcare: false,
  ask_food_needs: false,
  ...over,
});
const chloe = { event_id: "s1", profile_id: "chloe", first_name: "Chloe", status: "yes" };
const asking = async (...events: Row[]) => (await getEveryDateRead(events)).askingIds;

beforeEach(() => {
  answers = { data: [chloe], error: null };
  questions = { data: [], error: null };
  calls = [];
});

describe("getEveryDateRead", () => {
  it("asks nothing for an event cancelled whole", async () => {
    expect(await getEveryDateRead([weekly("s1", { event_cancelled_at: "2026-11-01T12:00:00Z" })])).toEqual(NO_EVERY_DATE_READ);
  });

  it("reads the household's answers for the repeating events that ask for RSVPs, and no others", async () => {
    const read = await getEveryDateRead([
      weekly("s1"),
      weekly("moved", { series_id: "s1", recurrence_frequency: null }),
      weekly("once", { recurrence_frequency: null }),
      weekly("quiet", { is_rsvp_enabled: false }),
    ]);
    expect(read).toEqual({ answers: [chloe], askingIds: [] });
    expect(calls).toContainEqual(["my_household_every_date", { _event_ids: ["s1"] }]);
  });

  it("asks nothing of the database without one", async () => {
    expect(await getEveryDateRead([weekly("once", { recurrence_frequency: null })])).toEqual(NO_EVERY_DATE_READ);
    expect(calls).toEqual([]);
  });

  it("names an event with a question, optional or not", async () => {
    questions = { data: [{ id: "q1", event_id: "s2" }], error: null };
    expect(await asking(weekly("s1"), weekly("s2"))).toEqual(["s2"]);
  });

  it.each<[string, Partial<Row>]>([
    ["food needs", { ask_food_needs: true }],
    ["others coming", { ask_head_counts: true, allow_others: true }],
    ["childcare", { ask_head_counts: true, ask_childcare: true }],
  ])("names an event that asks for %s", async (_what, over) => {
    expect(await asking(weekly("s1", over))).toEqual(["s1"]);
  });

  it("leaves out head counts alone, which ask the member nothing", async () => {
    expect(await asking(weekly("s1", { ask_head_counts: true }))).toEqual([]);
  });

  it("counts questions that couldn't be read as asked", async () => {
    questions = FAILED;
    expect(await asking(weekly("s1"))).toEqual(["s1"]);
  });

  it("says when the answers couldn't be read", async () => {
    answers = FAILED;
    expect((await getEveryDateRead([weekly("s1")])).answers).toBeNull();
  });
});
