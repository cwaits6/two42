import { describe, expect, it } from "vitest";
import { attendeeLists, countLine, householdEntries, type AttendeePerson } from "./attendees";

const person = (id: string, last_name: string, family_id: string | null = null): AttendeePerson => ({
  id,
  first_name: id,
  last_name,
  avatar_url: null,
  family_id,
});
const replies = (held: Record<string, string>) =>
  new Map(Object.entries(held).map(([id, status]) => [id, { status }]));
const ids = (people: { id: string }[]) => people.map((p) => p.id);

describe("attendeeLists", () => {
  const members = [person("zed", "Young"), person("ann", "Baker"), person("bo", "Adams"), person("cy", "Cole")];

  it("puts everyone under their answer, by last name, and the rest of the group under No reply yet", () => {
    const lists = attendeeLists(replies({ zed: "yes", ann: "yes", bo: "no" }), members);
    expect(ids(lists.going.people)).toEqual(["ann", "zed"]);
    expect(ids(lists.no.people)).toEqual(["bo"]);
    expect(ids(lists.noReply.people)).toEqual(["cy"]);
    expect([lists.going.count, lists.maybe.count, lists.no.count, lists.noReply.count]).toEqual([2, 0, 1, 1]);
  });

  it("counts an answer with no readable name and gives it no row", () => {
    const lists = attendeeLists(replies({ ann: "yes", gone: "yes", other: "maybe" }), members);
    expect(lists.going.count).toBe(2);
    expect(ids(lists.going.people)).toEqual(["ann"]);
    expect(lists.maybe).toEqual({ count: 1, people: [] });
  });

  it("names someone who left when they can still be read, and never under No reply yet", () => {
    const lists = attendeeLists(replies({ gone: "yes" }), members, [person("gone", "Dale"), person("quiet", "East"), members[1]]);
    expect(ids(lists.going.people)).toEqual(["gone"]);
    expect(ids(lists.noReply.people)).toEqual(["bo", "ann", "cy", "zed"]);
    expect(lists.noReply.count).toBe(4);
  });
});

describe("countLine", () => {
  it("leaves out each part that is none", () => {
    expect(countLine({ going: 3, maybe: 2, no: 1, noReply: 8 })).toBe("3 going · 2 maybe · 1 can't go · 8 no reply yet");
    expect(countLine({ going: 0, maybe: 2 })).toBe("2 maybe");
    expect(countLine({ going: 0, maybe: 0, noReply: 4 })).toBe("4 no reply yet");
    expect(countLine({ going: 0, maybe: 0 })).toBe("");
  });
});

describe("householdEntries", () => {
  it("keeps a household together where its first person comes, and anyone with none alone", () => {
    const people = [person("a", "Adams"), person("b", "Baker", "f1"), person("c", "Cole"), person("d", "Dale", "f1")];
    expect(householdEntries(people).map((entry) => ids(entry.people))).toEqual([["a"], ["b", "d"], ["c"]]);
  });
});
