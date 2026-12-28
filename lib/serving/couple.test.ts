import { describe, expect, it } from "vitest";
import { isCoupleMember, spousesOnTeam } from "./couple";

const p = (id: string, family_id: string | null, relationship: string | null) => ({ id, family_id, relationship });

describe("isCoupleMember", () => {
  it("is the primary or spouse of a household, and nobody else", () => {
    expect(isCoupleMember(p("a", "f1", "primary"))).toBe(true);
    expect(isCoupleMember(p("a", "f1", "spouse"))).toBe(true);
    expect(isCoupleMember(p("a", "f1", "child"))).toBe(false);
    expect(isCoupleMember(p("a", null, "primary"))).toBe(false);
    expect(isCoupleMember(p("a", "f1", null))).toBe(false);
  });
});

describe("spousesOnTeam", () => {
  it("pairs the primary and spouse of one household, both ways", () => {
    const spouses = spousesOnTeam([p("henry", "f1", "primary"), p("chloe", "f1", "spouse"), p("nora", "f2", "primary")]);
    expect([...spouses]).toEqual([
      ["henry", "chloe"],
      ["chloe", "henry"],
    ]);
  });

  it("pairs nobody with a child, someone in another household, or someone with no household", () => {
    const spouses = spousesOnTeam([
      p("henry", "f1", "primary"),
      p("kid", "f1", "child"),
      p("leo", "f2", "spouse"),
      p("zoe", null, "primary"),
    ]);
    expect(spouses.size).toBe(0);
  });

  it("pairs the couple beside a grown child, once the child is stored as Child", () => {
    const household = (kid: string) => [p("henry", "f1", "primary"), p("chloe", "f1", "spouse"), p("kid", "f1", kid)];
    expect(spousesOnTeam(household("primary")).size).toBe(0);
    expect([...spousesOnTeam(household("child"))]).toEqual([
      ["henry", "chloe"],
      ["chloe", "henry"],
    ]);
  });

  it("names no pair in a household with more than two of them on the team", () => {
    expect(spousesOnTeam([p("a", "f1", "primary"), p("b", "f1", "spouse"), p("c", "f1", "spouse")]).size).toBe(0);
  });
});
