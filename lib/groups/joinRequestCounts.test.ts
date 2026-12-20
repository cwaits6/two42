import { afterEach, describe, expect, it, vi } from "vitest";
import { loggedLines } from "@/lib/log/testing";

const reads = vi.hoisted(() => ({
  clients: 0,
  counts: {} as Record<string, number>,
  newPeople: {} as Record<string, number>,
  failing: null as string | null,
  failingNewPeople: null as string | null,
  queries: [] as { table: string; filters: [string, unknown][] }[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    reads.clients += 1;
    return {
      rpc: async (fn: string, args: { _group_id: string }) => {
        reads.queries.push({ table: fn, filters: [["_group_id", args._group_id]] });
        if (args._group_id === reads.failingNewPeople) return { data: null, error: { message: "refused" } };
        return { data: Array.from({ length: reads.newPeople[args._group_id] ?? 0 }, (_, i) => ({ id: `n${i}` })), error: null };
      },
      from: (table: string) => ({
        select: () => {
          const query = { table, filters: [] as [string, unknown][] };
          reads.queries.push(query);
          const chain = {
            eq: (column: string, value: unknown) => {
              query.filters.push([column, value]);
              return chain;
            },
            then: (resolve: (r: unknown) => void) => {
              const group = query.filters.find(([c]) => c === "group_id")?.[1] as string;
              resolve(
                group === reads.failing
                  ? { count: null, error: null, status: 404 }
                  : { count: reads.counts[group] ?? 0, error: null, status: 200 },
              );
            },
          };
          return chain;
        },
      }),
    };
  },
}));

const { getGroupWaitingRequestCounts } = await import("./joinRequestCounts");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  reads.clients = 0;
  reads.counts = {};
  reads.newPeople = {};
  reads.failing = null;
  reads.failingNewPeople = null;
  reads.queries = [];
  vi.restoreAllMocks();
});

describe("getGroupWaitingRequestCounts", () => {
  it("makes no read for no groups", async () => {
    expect(await getGroupWaitingRequestCounts([])).toEqual({});
    expect(reads.clients).toBe(0);
  });

  it("counts each group's pending requests by its own id", async () => {
    reads.counts = { [A]: 2, [B]: 0 };
    expect(await getGroupWaitingRequestCounts([A, B])).toEqual({ [A]: 2, [B]: 0 });
    expect(reads.queries).toEqual([
      { table: "group_join_requests", filters: [["group_id", A], ["status", "pending"]] },
      { table: "pending_group_access_requests", filters: [["_group_id", A]] },
      { table: "group_join_requests", filters: [["group_id", B], ["status", "pending"]] },
      { table: "pending_group_access_requests", filters: [["_group_id", B]] },
    ]);
  });

  it("adds the people new to two42 waiting on an invite link", async () => {
    reads.counts = { [A]: 1 };
    reads.newPeople = { [A]: 2, [B]: 1 };
    expect(await getGroupWaitingRequestCounts([A, B])).toEqual({ [A]: 3, [B]: 1 });
  });

  it("leaves out a group whose new-people read failed", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    reads.counts = { [A]: 1, [B]: 1 };
    reads.failingNewPeople = B;
    expect(await getGroupWaitingRequestCounts([A, B])).toEqual({ [A]: 1 });
    expect(loggedLines(log).map((line) => line.ids?.group)).toEqual([B]);
  });

  it("leaves out a group whose count failed and keeps the others", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    reads.counts = { [A]: 3 };
    reads.failing = B;
    expect(await getGroupWaitingRequestCounts([A, B])).toEqual({ [A]: 3 });
    expect(loggedLines(log).map((line) => [line.what, line.ids?.group])).toEqual([["Failed to count a group's join requests", B]]);
  });
});
