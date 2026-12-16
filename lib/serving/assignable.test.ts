import { describe, expect, it } from "vitest";
import { matchingName, samePeople, toAssignable } from "./assignable";

const HENRY = { id: "henry", first_name: "Henry", last_name: "Mockingham", preferred_name: "Hank", has_login: true };
const CHLOE = { id: "chloe", first_name: "Chloe", last_name: "Mockingham", preferred_name: null };
const NORA = { id: "nora", first_name: "Nora", last_name: "Nolan", preferred_name: null, has_login: false };

describe("toAssignable", () => {
  it("carries the name, the first name and whether the person can sign in", () => {
    expect(toAssignable(NORA)).toEqual({
      id: "nora",
      name: "Nora Nolan",
      hasLogin: false,
      firstName: "Nora",
      nameKeys: ["nora nolan"],
      spouse: undefined,
    });
  });

  it("names the spouse and the couple, the person first", () => {
    expect(toAssignable(CHLOE, HENRY).spouse).toEqual({
      id: "henry",
      firstName: "Hank",
      coupleName: "Chloe & Hank Mockingham",
    });
  });
});

describe("matchingName", () => {
  const people = [toAssignable(HENRY), toAssignable(CHLOE), toAssignable(NORA)];

  it("finds a person by first or preferred name with the last name, in any case", () => {
    expect(matchingName(people, "henry", "MOCKINGHAM").map((p) => p.id)).toEqual(["henry"]);
    expect(matchingName(people, " Hank ", " Mockingham").map((p) => p.id)).toEqual(["henry"]);
  });

  it("finds nobody for part of a name, or another last name", () => {
    expect(matchingName(people, "Henry", "")).toEqual([]);
    expect(matchingName(people, "", "Mockingham")).toEqual([]);
    expect(matchingName(people, "Hen", "Mockingham")).toEqual([]);
    expect(matchingName(people, "Henry", "Nolan")).toEqual([]);
  });
});

describe("samePeople", () => {
  it("ignores order and nothing else", () => {
    expect(samePeople(["a", "b"], ["b", "a"])).toBe(true);
    expect(samePeople(["a"], ["a", "b"])).toBe(false);
    expect(samePeople(["a", "b"], ["a", "c"])).toBe(false);
    expect(samePeople([], [])).toBe(true);
  });
});
