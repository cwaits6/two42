import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";
import { EMPTY_FILTER, type RosterIndex } from "@/shared/rosterFilter";

import {
  genderOptions,
  householdsEmptyMessage,
  householdsList,
  membersEmptyMessage,
  membersList,
  rosterKnows,
} from "./directoryList";

const person = (id: string, first: string, last: string, gender: "male" | "female" | null, preferred: string | null = null) =>
  ({ id, first_name: first, last_name: last, preferred_name: preferred, gender }) as DirectoryPerson;

const people = [
  person("henry", "Henry", "Mockingham", "male", "Hank"),
  person("olivia", "Olivia", "Mockingham", "female"),
  person("sam", "Sam", "Rivers", null),
  person("ana", "Ana", "Alvarez", "female"),
];
const index: RosterIndex = {
  teamsByProfile: new Map([
    ["henry", new Set(["serving"])],
    ["ana", new Set(["serving", "hospitality"])],
  ]),
  labelsByProfile: new Map([["ana", new Set(["greeter"])]]),
};
const base = { people, query: "", scopedGroupId: "g1", filter: EMPTY_FILTER, index, gender: "all" as const };
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

describe("membersList", () => {
  it("lists everyone by last name, then the name they go by", () => {
    const { list, counts, filtering } = membersList(base);
    expect(ids(list)).toEqual(["ana", "henry", "olivia", "sam"]);
    expect(counts).toEqual({ all: 4, male: 1, female: 2 });
    expect(filtering).toBe(false);
  });

  it("searches first, last and preferred names, whatever the case", () => {
    expect(ids(membersList({ ...base, query: " MOCK " }).list)).toEqual(["henry", "olivia"]);
    expect(ids(membersList({ ...base, query: "hank" }).list)).toEqual(["henry"]);
    expect(membersList({ ...base, query: "zz" }).list).toEqual([]);
  });

  it("finds a hidden person by name, and not under Male or Female", () => {
    const withHidden = { ...base, people: [...people, { ...person("ruth", "Ruth", "Fixtureton", null), hidden: true as const }] };
    expect(ids(membersList(withHidden).list)).toEqual(["ana", "ruth", "henry", "olivia", "sam"]);
    expect(ids(membersList({ ...withHidden, query: "ruth fix" }).list)).toEqual(["ruth"]);
    for (const gender of ["male", "female"] as const) expect(ids(membersList({ ...withHidden, gender }).list)).not.toContain("ruth");
  });

  it("finds a person by the name the list shows", () => {
    expect(ids(membersList({ ...base, query: "Hank Mockingham" }).list)).toEqual(["henry"]);
    expect(ids(membersList({ ...base, query: "henry mockingham" }).list)).toEqual(["henry"]);
  });

  it("keeps only people on every chosen team and label, and counts genders from them", () => {
    const serving = membersList({ ...base, filter: { teamIds: new Set(["serving"]), labelIds: new Set() } });
    expect(ids(serving.list)).toEqual(["ana", "henry"]);
    expect(serving.counts).toEqual({ all: 2, male: 1, female: 1 });
    expect(serving.filtering).toBe(true);
    const both = membersList({ ...base, filter: { teamIds: new Set(["serving"]), labelIds: new Set(["greeter"]) } });
    expect(ids(both.list)).toEqual(["ana"]);
  });

  it("applies the gender choice last, leaving the counts as they were", () => {
    const { list, counts, filtering } = membersList({ ...base, gender: "female" });
    expect(ids(list)).toEqual(["ana", "olivia"]);
    expect(counts.all).toBe(4);
    expect(filtering).toBe(true);
  });

  it("ignores teams and labels for a scope that joins several groups", () => {
    const { list, filtering } = membersList({
      ...base,
      scopedGroupId: null,
      filter: { teamIds: new Set(["serving"]), labelIds: new Set() },
    });
    expect(list).toHaveLength(4);
    expect(filtering).toBe(false);
  });
});

describe("householdsList", () => {
  const household = (id: string, name: string, members: string[], listed: { first: string; claimed?: string }[] = []) =>
    ({
      id,
      family_name: name,
      members: members.map((first_name) => ({ id: first_name, first_name, last_name: name, preferred_name: null })),
      family_members_list: listed.map((p) => ({
        id: p.first,
        first_name: p.first,
        last_name: name,
        preferred_name: null,
        claimed_profile_id: p.claimed ?? null,
      })),
    }) as unknown as DirectoryHouseholdFull;
  const households = [
    household("r", "Rivers", ["Sam"]),
    household("m", "Mockingham", ["Henry"], [{ first: "Ben" }, { first: "Hidden", claimed: "someone not listed" }]),
  ];

  it("lists households by name", () => {
    expect(ids(householdsList(households, ""))).toEqual(["m", "r"]);
  });

  it("finds a household by its name or by someone in it", () => {
    expect(ids(householdsList(households, "river"))).toEqual(["r"]);
    expect(ids(householdsList(households, "ben"))).toEqual(["m"]);
  });

  it("finds a household by the name the list shows for someone in it", () => {
    const hanks = household("m", "Mockingham", ["Henry"]);
    hanks.members[0].preferred_name = "Hank";
    expect(ids(householdsList([households[0], hanks], "hank mockingham"))).toEqual(["m"]);
  });

  it("never finds a household by someone the member can't see", () => {
    expect(householdsList(households, "hidden")).toEqual([]);
  });
});

describe("the empty messages", () => {
  it("match the web's, most specific first", () => {
    expect(membersEmptyMessage({ inAGroup: false, filtering: true, query: "a" })).toBe("You are not in a group yet.");
    expect(membersEmptyMessage({ inAGroup: true, filtering: true, query: "a" })).toBe("No one matches these filters.");
    expect(membersEmptyMessage({ inAGroup: true, filtering: false, query: "a" })).toBe("No members match your search.");
    expect(membersEmptyMessage({ inAGroup: true, filtering: false, query: " " })).toBe("No members to show.");
    expect(householdsEmptyMessage({ inAGroup: false, query: "a" })).toBe("You are not in a group yet.");
    expect(householdsEmptyMessage({ inAGroup: true, query: "a" })).toBe("No households match your search.");
    expect(householdsEmptyMessage({ inAGroup: true, query: "" })).toBe("No households to show.");
  });

  it("labels the gender choice with its counts", () => {
    expect(genderOptions({ all: 4, male: 1, female: 2 }).map((o) => o.label)).toEqual(["All (4)", "Male (1)", "Female (2)"]);
  });
});

describe("rosterKnows", () => {
  const roster = { teams: [{ id: "t1", name: "Serving", color: null, icon: null }], labels: [{ id: "l1", name: "Greeter", color: null }] };

  it("knows a filter of the teams and labels it read", () => {
    expect(rosterKnows(roster, { teamIds: new Set(["t1"]), labelIds: new Set(["l1"]) })).toBe(true);
    expect(rosterKnows(roster, EMPTY_FILTER)).toBe(true);
  });

  it("doesn't know a team or label added since it was read", () => {
    expect(rosterKnows(roster, { teamIds: new Set(["t2"]), labelIds: new Set() })).toBe(false);
    expect(rosterKnows(roster, { teamIds: new Set(), labelIds: new Set(["l2"]) })).toBe(false);
  });
});
