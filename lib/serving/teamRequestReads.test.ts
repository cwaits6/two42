import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { code: string; message: string } | null };
const FAILED: Result = { data: null, error: { code: "57014", message: "timeout" } };

let waiting: Result;
let teams: Result;
const rpc = vi.fn((fn: string, args: unknown) => {
  void fn;
  void args;
  const chain = {
    order: () => chain,
    range: async (from: number, to: number) =>
      waiting.error ? waiting : { data: (waiting.data as unknown[]).slice(from, to + 1), error: null },
  };
  return chain;
});
const reads: unknown[][] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc,
    from: (table: string) => {
      const calls: unknown[] = [table];
      reads.push(calls);
      const chain = {
        select: (columns: string) => (calls.push(["select", columns]), chain),
        eq: (column: string, value: unknown) => (calls.push(["eq", column, value]), chain),
        in: (column: string, values: unknown) => (calls.push(["in", column, values]), chain),
        order: async (column: string) => (calls.push(["order", column]), teams),
      };
      return chain;
    },
  }),
}));
const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { getWaitingTeamRequests } = await import("./teamRequestReads");

beforeEach(() => {
  rpc.mockClear();
  logError.mockClear();
  reads.length = 0;
  waiting = { data: [{ team_id: "t2" }, { team_id: "t1" }, { team_id: "t2" }], error: null };
  teams = { data: [{ id: "t1", name: "Greeters" }, { id: "t2", name: "Ushers" }], error: null };
});

describe("getWaitingTeamRequests", () => {
  it("counts the requests that wait on each team, in the teams' own order", async () => {
    expect(await getWaitingTeamRequests("g1")).toEqual([
      { team_id: "t1", name: "Greeters", count: 1 },
      { team_id: "t2", name: "Ushers", count: 2 },
    ]);
    expect(rpc).toHaveBeenCalledWith("team_join_requests_waiting", { _group_id: "g1" });
    expect(reads).toEqual([
      ["teams", ["select", "id, name"], ["eq", "group_id", "g1"], ["in", "id", ["t2", "t1"]], ["order", "display_order"]],
    ]);
  });

  it("gives none, and reads no team, when nothing waits", async () => {
    waiting = { data: [], error: null };
    expect(await getWaitingTeamRequests("g1")).toEqual([]);
    expect(reads).toEqual([]);
  });

  it("gives null when the requests can't be read", async () => {
    waiting = FAILED;
    expect(await getWaitingTeamRequests("g1")).toBeNull();
    expect(reads).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("gives null when the teams can't be read", async () => {
    teams = FAILED;
    expect(await getWaitingTeamRequests("g1")).toBeNull();
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
