import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { listBlockedPeople, readBlockedIds } from "./blockedPeople";

const ORG = "11111111-1111-4111-8111-111111111111";

function client(result: { data: unknown; error: unknown }, calls: unknown[][]) {
  const chain = {
    select: (...args: unknown[]) => (calls.push(["select", ...args]), chain),
    eq: (...args: unknown[]) => (calls.push(["eq", ...args]), chain),
    order: () => chain,
    returns: () => Promise.resolve(result),
    then: (resolve: (v: unknown) => void) => resolve(result),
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

  it("passes a failed read on", async () => {
    const read = await readBlockedIds(client({ data: null, error: { message: "boom" } }, []), ORG, "me");
    expect(read).toEqual({ data: null, error: { message: "boom" } });
  });
});

describe("listBlockedPeople", () => {
  it("names each blocked person without reading an address", async () => {
    const calls: unknown[][] = [];
    const person = { first_name: "Ana", last_name: "Okafor", preferred_name: null, suffix: null };
    const people = await listBlockedPeople(
      client({ data: [{ blocked_id: "p2", person }, { blocked_id: "p3", person: null }], error: null }, calls),
      ORG,
      "me",
    );
    expect(people).toEqual([
      { id: "p2", person },
      { id: "p3", person: null },
    ]);
    expect(calls).toContainEqual(["eq", "org_id", ORG]);
    expect(String(calls.find((c) => c[0] === "select")?.[1])).not.toContain("email");
  });

  it("returns null when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await listBlockedPeople(client({ data: null, error: { message: "boom" } }, []), ORG, "me")).toBeNull();
  });
});
