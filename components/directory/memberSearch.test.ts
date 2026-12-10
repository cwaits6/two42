import { describe, expect, it } from "vitest";
import { matchesQuery, sortKey } from "./memberSearch";

const bob = { first_name: "Robert", last_name: "Smith", preferred_name: "Bob" };

describe("matchesQuery", () => {
  it("finds a person by the name the directory shows", () => {
    expect(matchesQuery(bob, "bob smith")).toBe(true);
    expect(matchesQuery({ ...bob, suffix: "Jr." }, "bob smith jr")).toBe(true);
  });

  it("still finds a person by their first, last and preferred names", () => {
    for (const q of ["robert smith", "robert", "smith", "bob", "smith bob"]) expect(matchesQuery(bob, q)).toBe(true);
    expect(matchesQuery(bob, "zz")).toBe(false);
  });

  it("finds a person with no preferred name by first and last name", () => {
    const ana = { first_name: "Ana", last_name: "Alvarez", preferred_name: null };
    expect(matchesQuery(ana, "ana alvarez")).toBe(true);
    expect(matchesQuery(ana, "bob")).toBe(false);
  });

  it("never finds a person with no name by the words shown in its place", () => {
    expect(matchesQuery({ first_name: null, last_name: null, preferred_name: null }, "unnamed")).toBe(false);
  });
});

describe("sortKey", () => {
  it("orders by last name, then the name the person goes by", () => {
    expect(sortKey(bob)).toBe("smith bob");
    expect(sortKey({ first_name: "Ana", last_name: null })).toBe("ana");
  });
});
