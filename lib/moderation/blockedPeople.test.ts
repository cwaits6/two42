import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { listBlockedPeople, readBlockedIds } from "./blockedPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

const ORG = "11111111-1111-4111-8111-111111111111";

// Serves `result.data` a window at a time, as PostgREST does under its row cap.
function client(result: { data: unknown[] | null; error: unknown }, calls: unknown[][]) {
  let window: [number, number] = [0, 0];
  const page = () => ({ data: result.data?.slice(window[0], window[1] + 1) ?? null, error: result.error });
  const chain = {
    select: (...args: unknown[]) => (calls.push(["select", ...args]), chain),
    eq: (...args: unknown[]) => (calls.push(["eq", ...args]), chain),
    order: (...args: unknown[]) => (calls.push(["order", ...args]), chain),
    range: (from: number, to: number) => ((window = [from, to]), calls.push(["range", from, to]), chain),
    returns: () => Promise.resolve(page()),
    then: (resolve: (v: unknown) => void) => resolve(page()),
  };
  return { from: (table: string) => (calls.push(["from", table]), chain) } as unknown as SupabaseClient<Database>;
}

describe("readBlockedIds", () => {
  it("reads the viewer's own blocks in their church", async () => {
    const calls: unknown[][] = [];
    const read = await readBlockedIds(client({ data: [{ blocked_id: "p2" }], error: null }, calls), ORG, "me");
    expect([...read.data!]).toEqual(["p2"]);
    expect(calls).toContainEqual(["from", "blocked_people"]);
    expect(calls).toContainEqual(["eq", "org_id", ORG]);
    expect(calls).toContainEqual(["eq", "blocker_id", "me"]);
  });

  it("reads every page past the row cap, in a stable order", async () => {
    const calls: unknown[][] = [];
    const rows = Array.from({ length: 1001 }, (_, i) => ({ blocked_id: `p${i}` }));
    const read = await readBlockedIds(client({ data: rows, error: null }, calls), ORG, "me");
    expect(read.data!.size).toBe(1001);
    expect(calls).toContainEqual(["order", "blocked_id"]);
  });

  it("passes a failed read on", async () => {
    const read = await readBlockedIds(client({ data: null, error: { message: "boom" } }, []), ORG, "me");
    expect(read).toEqual({ data: null, error: { message: "boom" } });
  });
});

describe("listBlockedPeople", () => {
  it("names each blocked person, hidden or not, without reading an address", async () => {
    const calls: unknown[][] = [];
    const person = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };
    const people = await listBlockedPeople(
      client({ data: [{ blocked_id: "p2", person }, { blocked_id: "p3", person: null }, { blocked_id: "p4", person: null }], error: null }, calls),
      ORG,
      "me",
      [hiddenPerson("p4")],
    );
    expect(people).toEqual([
      { id: "p2", person },
      { id: "p3", person: null },
      { id: "p4", person: expect.objectContaining({ first_name: "Hana", last_name: "Hidden" }) },
    ]);
    expect(calls).toContainEqual(["eq", "org_id", ORG]);
    expect(String(calls.find((c) => c[0] === "select")?.[1])).not.toContain("email");
  });

  it("lists every blocked person past the row cap, newest first", async () => {
    const calls: unknown[][] = [];
    const rows = Array.from({ length: 1001 }, (_, i) => ({ blocked_id: `p${i}`, person: null }));
    expect(await listBlockedPeople(client({ data: rows, error: null }, calls), ORG, "me", [])).toHaveLength(1001);
    expect(calls).toContainEqual(["order", "created_at", { ascending: false }]);
    expect(calls).toContainEqual(["order", "blocked_id"]);
  });

  it("returns null when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await listBlockedPeople(client({ data: null, error: { message: "boom" } }, []), ORG, "me", [])).toBeNull();
    expect(await listBlockedPeople(client({ data: [], error: null }, []), ORG, "me", null)).toBeNull();
  });
});
