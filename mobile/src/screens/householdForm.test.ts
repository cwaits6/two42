import type { OwnHousehold, OwnProfile } from "@/data/types";

import {
  householdForm,
  householdUpdate,
  newHouseholdPerson,
  newPersonForm,
  phoneChoices,
  SHARED_PHONE,
} from "./householdForm";

const household: OwnHousehold = {
  id: "f0000000-0000-0000-0000-000000000005",
  family_name: "Mockingham",
  phone_home: "+12175550105",
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  photo_url: null,
  phoneOwner: null,
  people: [],
  canEdit: true,
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
};
const USER = "a0000000-0000-0000-0000-000000000111";

describe("householdUpdate", () => {
  it("writes nothing for an unchanged form", () => {
    expect(householdUpdate(householdForm(household), household, USER)).toEqual({ update: {} });
  });

  it("writes nothing for the stored home phone shown formatted", () => {
    expect(householdUpdate({ ...householdForm(household), phone_home: "(217) 555-0105" }, household, USER)).toEqual({
      update: {},
    });
  });

  it("normalises what changed the way the web household form does", () => {
    expect(
      householdUpdate({ ...householdForm(household), city: "chatham", state: "il", phone_home: "217 555 0199" }, household, USER),
    ).toEqual({ update: { city: "Chatham", state: "IL", phone_home: "+12175550199", phone_profile_id: null } });
  });

  it("leaves a spouse's mobile as the household phone when other details change", () => {
    const linked: OwnHousehold = {
      ...household,
      phone_home: null,
      phoneOwner: { label: "Olivia’s mobile", phone_mobile: "+12175550112" },
      phone_profile_id: "a0000000-0000-0000-0000-000000000112",
    };
    expect(householdUpdate({ ...householdForm(linked), city: "Chatham" }, linked, USER)).toEqual({
      update: { city: "Chatham" },
    });
  });

  it("refuses a bad ZIP code and an empty household name", () => {
    expect(householdUpdate({ ...householdForm(household), postal_code: "627" }, household, USER)).toEqual({
      error: "Enter a 5-digit ZIP code, or ZIP+4.",
    });
    expect(householdUpdate({ ...householdForm(household), family_name: " " }, household, USER)).toEqual({
      error: "Enter a household name.",
    });
  });
});

describe("the household anniversary", () => {
  const married = { ...household, anniversary_month: 6, anniversary_day: 14, anniversary_year: 2005 };

  it("starts from the stored date and writes nothing unchanged", () => {
    expect(householdForm(married)).toMatchObject({ anniversary_month: "6", anniversary_day: "14", anniversary_year: "2005" });
    expect(householdUpdate(householdForm(married), married, USER)).toEqual({ update: {} });
  });

  it("stores the three parts together, the year optional", () => {
    expect(
      householdUpdate({ ...householdForm(household), anniversary_month: "6", anniversary_day: " 14 " }, household, USER),
    ).toEqual({ update: { anniversary_month: 6, anniversary_day: 14, anniversary_year: null } });
    expect(householdUpdate({ ...householdForm(married), anniversary_year: "2006" }, married, USER)).toEqual({
      update: { anniversary_month: 6, anniversary_day: 14, anniversary_year: 2006 },
    });
  });

  it("clears the date when every part is emptied", () => {
    const cleared = { ...householdForm(married), anniversary_month: "", anniversary_day: "", anniversary_year: "" };
    expect(householdUpdate(cleared, married, USER)).toEqual({
      update: { anniversary_month: null, anniversary_day: null, anniversary_year: null },
    });
  });

  it("refuses half a date and a day the month doesn't have", () => {
    expect(householdUpdate({ ...householdForm(household), anniversary_month: "6" }, household, USER)).toEqual({
      error: expect.any(String),
    });
    expect(
      householdUpdate({ ...householdForm(household), anniversary_month: "2", anniversary_day: "31" }, household, USER),
    ).toEqual({ error: expect.any(String) });
  });
});

describe("the household phone choice", () => {
  const me = { id: USER, phone_mobile: "+12175550142" } as OwnProfile;
  const SPOUSE = "a0000000-0000-0000-0000-000000000112";

  it("offers the member's own mobile only when they have one, and another spouse's only once chosen", () => {
    expect(phoneChoices(household, me)).toEqual([
      { value: SHARED_PHONE, label: "Shared home phone" },
      { value: USER, label: "My mobile, (217) 555-0142" },
    ]);
    expect(phoneChoices(household, { ...me, phone_mobile: null }).map((c) => c.value)).toEqual([SHARED_PHONE]);
    const theirs = { ...household, phone_profile_id: SPOUSE, phoneOwner: { label: "Chloe’s mobile", phone_mobile: null } };
    expect(phoneChoices(theirs, me).map((c) => c.label)).toEqual([
      "Shared home phone",
      "My mobile, (217) 555-0142",
      "Chloe’s mobile",
    ]);
  });

  it("makes the member's mobile the household phone", () => {
    expect(householdUpdate({ ...householdForm(household), phone_choice: USER }, household, USER)).toEqual({
      update: { phone_profile_id: USER, phone_home: null },
    });
  });

  it("goes back to a shared home phone with the number typed", () => {
    const mine = { ...household, phone_home: null, phone_profile_id: USER };
    expect(
      householdUpdate({ ...householdForm(mine), phone_choice: SHARED_PHONE, phone_home: "217 555 0199" }, mine, USER),
    ).toEqual({ update: { phone_profile_id: null, phone_home: "+12175550199" } });
  });

  it("sends nothing for another spouse's choice kept as it is", () => {
    const theirs = { ...household, phone_home: null, phone_profile_id: SPOUSE };
    expect(householdUpdate(householdForm(theirs), theirs, USER)).toEqual({ update: {} });
  });
});

describe("newHouseholdPerson", () => {
  const today = new Date(2026, 11, 2);

  it("uses the household's surname unless marked different", () => {
    const form = { ...newPersonForm(household), relationship: "parent" as const, first_name: "ruth" };
    expect(newHouseholdPerson(form, household, today)).toEqual({
      person: {
        first_name: "Ruth",
        last_name: "Mockingham",
        preferred_name: null,
        relationship: "parent",
        birth_month: null,
        birth_day: null,
        birth_year: null,
        graduation_year: null,
        is_class_member: false,
      },
    });
    const different = { ...form, different_last_name: true, last_name: "smith" };
    expect(newHouseholdPerson(different, household, today)).toMatchObject({ person: { last_name: "Smith" } });
  });

  it("keeps a child's grade as a graduation year and never a birth year", () => {
    const form = {
      ...newPersonForm(household),
      first_name: "Ben",
      grade: "3",
      birth_month: "11",
      birth_day: "11",
      birth_year: "2018",
    };
    expect(newHouseholdPerson(form, household, today)).toMatchObject({
      person: { relationship: "child", graduation_year: 2036, birth_month: 11, birth_day: 11, birth_year: null },
    });
    expect(newHouseholdPerson({ ...form, relationship: "other" }, household, today)).toMatchObject({
      person: { graduation_year: null, birth_year: 2018 },
    });
  });

  it("refuses a missing first name and an impossible birthday", () => {
    const form = { ...newPersonForm(household), birth_month: "2", birth_day: "31" };
    expect(newHouseholdPerson(form, household, today)).toEqual({
      errors: { first_name: "Enter a first name.", birth_day: expect.any(String) },
    });
  });
});
