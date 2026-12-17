import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const logError = vi.fn();
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logError(...args) }));

const { attendeeIdsFrom, isCoupleOnTeam, newlyAssigned } = await import("./assign");

describe("attendeeIdsFrom", () => {
  it("takes one person or two different people", () => {
    expect(attendeeIdsFrom({ profileIds: ["a"] })).toEqual(["a"]);
    expect(attendeeIdsFrom({ profileIds: ["a", "b"] })).toEqual(["a", "b"]);
  });

  it("still takes the single profileId", () => {
    expect(attendeeIdsFrom({ profileId: "a" })).toEqual(["a"]);
  });

  it.each([
    ["no body", null],
    ["neither field", {}],
    ["an empty list", { profileIds: [] }],
    ["three people", { profileIds: ["a", "b", "c"] }],
    ["the same person twice", { profileIds: ["a", "a"] }],
    ["an empty id", { profileIds: ["a", ""] }],
    ["an id that is not text", { profileIds: ["a", 7] }],
    ["a list that is not one", { profileIds: "a" }],
    ["a profileId that is not text", { profileId: 7 }],
    ["an empty profileId", { profileId: "" }],
  ])("refuses %s", (_, body) => {
    expect(attendeeIdsFrom(body as never)).toBeNull();
  });
});

type Call = [method: string, ...args: unknown[]];

function roster(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  for (const method of ["select", "eq", "in"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  const client = {
    from: (table: string) => {
      calls.push(["from", table]);
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

const row = (id: string, family_id: string | null, relationship: string | null) => ({
  profile_id: id,
  profiles: { id, family_id, relationship },
});
const ASK = { orgId: "org-1", teamId: "team-1", ids: ["henry", "chloe"] };

describe("isCoupleOnTeam", () => {
  beforeEach(() => logError.mockReset());

  it("is true for the primary and spouse of one household, both on the team", async () => {
    const { client, calls } = roster({
      data: [row("henry", "f1", "primary"), row("chloe", "f1", "spouse")],
      error: null,
    });
    expect(await isCoupleOnTeam(client, ASK)).toBe(true);
    expect(calls).toContainEqual(["from", "team_members"]);
    expect(calls).toContainEqual(["eq", "team_id", "team-1"]);
    expect(calls).toContainEqual(["eq", "org_id", "org-1"]);
    expect(calls).toContainEqual(["in", "profile_id", ["henry", "chloe"]]);
  });

  it.each([
    ["two people of different households", [row("henry", "f1", "primary"), row("chloe", "f2", "spouse")]],
    ["a parent and child", [row("henry", "f1", "primary"), row("chloe", "f1", "child")]],
    ["two people with no household", [row("henry", null, "primary"), row("chloe", null, "spouse")]],
    ["one of them off the team", [row("henry", "f1", "primary")]],
    ["neither on the team", []],
  ])("is false for %s", async (_, data) => {
    expect(await isCoupleOnTeam(roster({ data, error: null }).client, ASK)).toBe(false);
    expect(logError).not.toHaveBeenCalled();
  });

  it("is neither yes nor no when the roster could not be read", async () => {
    expect(await isCoupleOnTeam(roster({ data: null, error: { code: "XX000" } }).client, ASK)).toBeNull();
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

describe("newlyAssigned", () => {
  it("is everyone put on an open date", () => {
    expect(newlyAssigned(["henry", "chloe"], [], "leo")).toEqual(["henry", "chloe"]);
  });

  it("leaves out the person who made the change", () => {
    expect(newlyAssigned(["leo", "chloe"], [], "leo")).toEqual(["chloe"]);
    expect(newlyAssigned(["leo"], [], "leo")).toEqual([]);
  });

  it("leaves out anyone already on the date", () => {
    expect(newlyAssigned(["henry", "chloe"], ["henry"], "leo")).toEqual(["chloe"]);
    expect(newlyAssigned(["henry"], ["henry", "chloe"], "leo")).toEqual([]);
  });

  it("tells everyone requested when the date changed after it was read", () => {
    expect(newlyAssigned(["henry"], ["henry"], "leo", 1)).toEqual(["henry"]);
    expect(newlyAssigned(["henry", "chloe"], ["henry"], "leo", 2)).toEqual(["henry", "chloe"]);
    expect(newlyAssigned(["leo", "chloe"], ["leo", "chloe"], "leo", 1)).toEqual(["chloe"]);
  });

  it("keeps to the newcomers when the count agrees", () => {
    expect(newlyAssigned(["henry", "chloe"], ["henry"], "leo", 1)).toEqual(["chloe"]);
  });
});
