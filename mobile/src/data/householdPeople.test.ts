import type { OwnProfile } from "./types";
import { householdPeople, phoneOwner } from "./supabaseBackend";

const blank = {
  first_name: null,
  last_name: null,
  preferred_name: null,
  relationship: null,
  phone_mobile: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  graduation_year: null,
  is_class_member: false,
  avatar_url: null,
};

describe("householdPeople", () => {
  it("lists members with accounts first, then listed people without one", () => {
    const people = householdPeople(
      [{ id: "m1", first_name: "Maya", relationship: "primary" }],
      [{ id: "f1", first_name: "Eli", relationship: "child", birth_month: 4, birth_day: 2, claimed_profile_id: null }],
    );
    expect(people).toEqual([
      { ...blank, id: "m1", first_name: "Maya", relationship: "primary", noAccount: false },
      { ...blank, id: "f1", first_name: "Eli", relationship: "child", birth_month: 4, birth_day: 2, noAccount: true },
    ]);
  });

  it("carries each person's stored photo, for the avatar to sign", () => {
    const photo = "https://project.supabase.co/storage/v1/object/public/avatars/o/profiles/m4/avatar.jpg";
    expect(householdPeople([{ id: "m4", avatar_url: photo }], [{ id: "f4" }]).map((p) => p.avatar_url)).toEqual([photo, null]);
  });

  it("carries a gender for a person who has a profile, and none for a listed person", () => {
    const people = householdPeople(
      [{ id: "m5", gender: "male" }, { id: "m6", gender: "female" }, { id: "m7", gender: null }],
      [{ id: "f5", gender: "male" } as { id: string }],
    );
    expect(people.map((p) => [p.id, p.gender])).toEqual([
      ["m5", "male"],
      ["m6", "female"],
      ["m7", undefined],
      ["f5", undefined],
    ]);
  });

  it("drops a listed person who has since made an account, so nobody appears twice", () => {
    const people = householdPeople(
      [{ id: "m2", first_name: "Sam" }],
      [{ id: "f2", first_name: "Sam", claimed_profile_id: "m2" }],
    );
    expect(people.map((p) => [p.id, p.noAccount])).toEqual([["m2", false]]);
  });

  it("fills missing columns with null and reads anything but a list as nobody", () => {
    expect(householdPeople([{ id: "m3" }], null)).toEqual([{ ...blank, id: "m3", noAccount: false }]);
    expect(householdPeople(undefined, "not a list")).toEqual([]);
  });
});

describe("phoneOwner", () => {
  const self = { phone_mobile: "+12175550111" } as OwnProfile;
  const spouse = { id: "s1", first_name: "Olivia", preferred_name: null, phone_mobile: "+12175550112" };

  it("is empty for a shared home phone", () => {
    expect(phoneOwner(null, "me", self, [spouse])).toBeNull();
  });

  it("names the viewer's own mobile", () => {
    expect(phoneOwner("me", "me", self, [spouse])).toEqual({ label: "Your mobile", phone_mobile: "+12175550111" });
  });

  it("names the spouse whose mobile is the household phone", () => {
    expect(phoneOwner("s1", "me", self, [spouse])).toEqual({ label: "Olivia’s mobile", phone_mobile: "+12175550112" });
  });
});
