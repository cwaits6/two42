import { describe, expect, it } from "vitest";
import { fillPeople, fillPerson, fillProfiles, hiddenById, hiddenDirectoryRow, inGroup } from "./hiddenPeople";
import { hiddenPerson } from "./testPeople";

const hana = hiddenPerson("h1", { avatar_url: "a.jpg", group_ids: ["g1", "g2"] });
const byId = hiddenById([hana]);
type Named = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null };
const ann: Named = { id: "p1", first_name: "Ann", last_name: "Able", preferred_name: null };

describe("filling in hidden people", () => {
  it("names a person who read as nothing, and nobody it was not given", () => {
    expect(fillPerson<Named>(null, "h1", byId)).toMatchObject({ first_name: "Hana", last_name: "Hidden" });
    expect(fillPerson<Named>(null, "gone", byId)).toBeNull();
    expect(fillPerson<Named>(null, null, byId)).toBeNull();
  });

  it("keeps the row of someone the viewer can read", () => {
    const readable = { ...ann, id: "h1" };
    expect(fillPerson(readable, "h1", byId)).toBe(readable);
    expect(fillProfiles([{ profile_id: "h1", profiles: readable }], byId)[0].profiles).toBe(readable);
  });

  it("adds only the hidden people asked for, once each", () => {
    const other = hiddenPerson("h2");
    const people = fillPeople([ann], ["p1", "h1", "h1"], hiddenById([hana, other]));
    expect(people.map((p) => p.id)).toEqual(["p1", "h1"]);
  });

  it("tells who is in a group from who shares only another one", () => {
    expect(inGroup([hana, hiddenPerson("h2", { group_ids: ["g2"] })], "g1").map((p) => p.id)).toEqual(["h1"]);
  });

  it("makes a directory row with a name and a photo and nothing else", () => {
    const { id, first_name, last_name, avatar_url, hidden, has_login, role, relationship, groups, created_at, ...rest } =
      hiddenDirectoryRow(hana);
    expect({ id, first_name, last_name, avatar_url, hidden, has_login }).toEqual({
      id: "h1",
      first_name: "Hana",
      last_name: "Hidden",
      avatar_url: "a.jpg",
      hidden: true,
      has_login: true,
    });
    expect({ role, relationship, groups, created_at }).toEqual({ role: "member", relationship: "primary", groups: [], created_at: "" });
    expect(Object.values(rest).every((value) => value === null)).toBe(true);
  });
});
