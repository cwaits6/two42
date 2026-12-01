import { householdPeople } from "./supabaseBackend";

const blank = {
  first_name: null,
  last_name: null,
  preferred_name: null,
  relationship: null,
  phone_mobile: null,
  birth_month: null,
  birth_day: null,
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
