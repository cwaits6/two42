import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: { code: string } | null };
let answer: Answer;
let calls: [string, unknown][];
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return answer;
    },
  }),
}));

const { getEventItems } = await import("./itemsRead");

const LIST = {
  can_change: true,
  is_host: false,
  repeats: false,
  members_add_items: false,
  sees_names: true,
  my_household: null,
  items: [],
  signups: [],
};

beforeEach(() => {
  answer = { data: LIST, error: null };
  calls = [];
  logError.mockClear();
});

describe("getEventItems", () => {
  it("asks for the date's list by the keys an answer uses", async () => {
    expect(await getEventItems("s1", "2027-01-10")).toEqual(LIST);
    expect(calls).toEqual([["event_items_list", { _event_id: "s1", _date: "2027-01-10" }]]);
  });

  it("is nothing for someone the list is not shown to", async () => {
    answer = { data: null, error: null };
    expect(await getEventItems("s1", "2027-01-10")).toBeNull();
    expect(logError).not.toHaveBeenCalled();
  });

  it("tells a failed read from an empty list, and logs the event's id alone", async () => {
    answer = { data: null, error: { code: "57014" } };
    expect(await getEventItems("s1", "2027-01-10")).toBe("failed");
    expect(logError).toHaveBeenCalledOnce();
    expect(logError.mock.calls[0][2]).toEqual({ ids: { event: "s1" } });
  });
});
