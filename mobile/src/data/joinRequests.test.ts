import type { SupabaseClient } from "@supabase/supabase-js";

import { waitingJoinRequests } from "./joinRequests";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1" } as Viewer;

function stubClient(result: { count: number | null; error: unknown }) {
  const calls: unknown[][] = [];
  const query: Record<string, unknown> = {
    select: (...args: unknown[]) => (calls.push(["select", ...args]), query),
    eq: (...args: unknown[]) => (calls.push(["eq", ...args]), query),
    then: (resolve: (r: typeof result) => void) => resolve(result),
  };
  const client = { from: (table: string) => (calls.push(["from", table]), query) } as unknown as SupabaseClient;
  return { client, calls };
}

describe("waitingJoinRequests", () => {
  it("counts the group's pending requests in the member's church without reading rows", async () => {
    const { client, calls } = stubClient({ count: 2, error: null });
    expect(await waitingJoinRequests(client, viewer, "g1")).toBe(2);
    expect(calls).toEqual([
      ["from", "group_join_requests"],
      ["select", "id", { count: "exact", head: true }],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["eq", "status", "pending"],
    ]);
  });

  it("is zero when nothing is waiting", async () => {
    expect(await waitingJoinRequests(stubClient({ count: 0, error: null }).client, viewer, "g1")).toBe(0);
  });

  it("is null when the count fails", async () => {
    expect(await waitingJoinRequests(stubClient({ count: null, error: { message: "boom" } }).client, viewer, "g1")).toBeNull();
  });

  it("is null when no count comes back", async () => {
    expect(await waitingJoinRequests(stubClient({ count: null, error: null }).client, viewer, "g1")).toBeNull();
  });
});
