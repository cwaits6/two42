import type { HouseholdPersonRow } from "@/data/householdMembers";

import { becomesChild, editedHouseholdPerson, editPersonForm, relabelToChildLoss } from "./householdPersonForm";

const household = { family_name: "Mockingham" };
const today = new Date(2026, 11, 2);
const ben: HouseholdPersonRow = {
  id: "p1",
  first_name: "Ben",
  last_name: "Mockingham",
  preferred_name: null,
  relationship: "child",
  birth_month: 11,
  birth_day: 11,
  birth_year: null,
  graduation_year: 2036,
  is_class_member: true,
  claimed_profile_id: null,
  listed_as_adult: false,
  avatar_url: null,
};
const ruth: HouseholdPersonRow = { ...ben, id: "p2", first_name: "Ruth", last_name: "Smith", relationship: "parent", birth_year: 1950, graduation_year: null };

describe("editPersonForm", () => {
  it("starts from what is stored, the grade worked out on the church's date", () => {
    expect(editPersonForm(ben, household, today)).toEqual({
      first_name: "Ben",
      different_last_name: false,
      last_name: "Mockingham",
      preferred_name: "",
      relationship: "child",
      grade: "3",
      birth_month: "11",
      birth_day: "11",
      birth_year: "",
      is_class_member: true,
    });
  });

  it("marks a last name that isn't the household's as different", () => {
    expect(editPersonForm(ruth, household, today)).toMatchObject({ different_last_name: true, last_name: "Smith", birth_year: "1950" });
  });
});

describe("editedHouseholdPerson", () => {
  it("keeps the stored graduation year when the grade wasn't touched, even one past 12th grade", () => {
    const graduated = { ...ben, graduation_year: 2020 };
    const form = { ...editPersonForm(graduated, household, today), first_name: "Benjamin" };
    expect(form.grade).toBe("none");
    expect(editedHouseholdPerson(form, graduated, household, today)).toMatchObject({
      person: { first_name: "Benjamin", graduation_year: 2020 },
    });
  });

  it("stores a changed grade as the graduation year it implies, and none for No grade", () => {
    const form = editPersonForm(ben, household, today);
    expect(editedHouseholdPerson({ ...form, grade: "4" }, ben, household, today)).toMatchObject({ person: { graduation_year: 2035 } });
    expect(editedHouseholdPerson({ ...form, grade: "none" }, ben, household, today)).toMatchObject({ person: { graduation_year: null } });
  });

  it("drops the graduation year of someone who is no longer a child", () => {
    const form = { ...editPersonForm(ben, household, today), relationship: "other" as const };
    expect(editedHouseholdPerson(form, ben, household, today)).toMatchObject({ person: { relationship: "other", graduation_year: null } });
  });

  it("never keeps a child's birth year, and refuses a missing first name", () => {
    const form = { ...editPersonForm(ruth, household, today), relationship: "child" as const };
    expect(editedHouseholdPerson(form, ruth, household, today)).toMatchObject({ person: { birth_year: null, last_name: "Smith" } });
    expect(editedHouseholdPerson({ ...form, first_name: " " }, ruth, household, today)).toEqual({
      errors: { first_name: "Enter a first name." },
    });
  });
});

describe("an adult a church admin invited, listed as Child", () => {
  const invited: HouseholdPersonRow = { ...ruth, relationship: "other", listed_as_adult: true };

  it("keeps the birth year and has no grade", () => {
    const form = { ...editPersonForm(invited, household, today), relationship: "child" as const, grade: "5" };
    expect(editedHouseholdPerson(form, invited, household, today)).toMatchObject({
      person: { relationship: "child", birth_year: 1950, graduation_year: null },
    });
  });

  it("never becomes a child without an account, so nothing is asked", () => {
    expect(becomesChild(invited, "child")).toBe(false);
  });
});

describe("changing someone to Child", () => {
  it("is a change only for someone without an account who was not a child", () => {
    expect(becomesChild(ruth, "child")).toBe(true);
    expect(becomesChild(ben, "child")).toBe(false);
    expect(becomesChild(ruth, "sibling")).toBe(false);
    expect(becomesChild({ ...ruth, claimed_profile_id: "u9" }, "child")).toBe(false);
  });

  it("says what the save deletes, each case in the web's words", () => {
    expect(relabelToChildLoss(ruth, false, "Ruth")).toBe("Saving deletes Ruth's birth year. This can't be undone.");
    expect(relabelToChildLoss({ birth_year: null }, true, "Ruth")).toBe(
      "Saving deletes Ruth's open invite. The invite link stops working. This can't be undone.",
    );
    expect(relabelToChildLoss(ruth, true, "Ruth")).toBe(
      "Saving deletes Ruth's birth year and open invite. The invite link stops working. This can't be undone.",
    );
    expect(relabelToChildLoss({ birth_year: null }, false, "Ruth")).toBeNull();
  });
});
