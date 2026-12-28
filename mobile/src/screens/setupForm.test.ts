import type { OwnProfile } from "@/data/types";

import {
  aboutYouErrors,
  contactErrors,
  householdErrors,
  newHouseholdName,
  pendingPerson,
  personErrors,
  setupFields,
  setupSave,
  setupSurname,
  type PendingPerson,
  type SetupFields,
} from "./setupForm";

const profile = {
  id: "u1",
  first_name: "ada",
  last_name: "lovelace",
  preferred_name: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  family_id: null,
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  gender: null,
  avatar_url: null,
} as OwnProfile;

const fields: SetupFields = setupFields(profile);
const OWN = { id: "h1", joined: false, relationship: null };
const noDate = { month: "", day: "", year: "" };
const person = { first_name: "Lily", last_name: "", birth_month: "", birth_day: "", birth_year: "" };

describe("aboutYouErrors", () => {
  it("lets setup continue without a birthday", () => {
    expect(aboutYouErrors(fields)).toEqual({});
  });

  it("asks for each missing name, then a half-filled birthday, in field order", () => {
    expect(Object.keys(aboutYouErrors({ ...fields, first_name: " ", last_name: "", birth_month: "3" }))).toEqual([
      "first_name",
      "last_name",
      "birth_day",
    ]);
  });

  it("refuses a name over 100 characters, the optional preferred name included", () => {
    const long = "a".repeat(101);
    expect(aboutYouErrors({ ...fields, last_name: long, preferred_name: long })).toEqual({
      last_name: "Use 100 characters or fewer.",
      preferred_name: "Use 100 characters or fewer.",
    });
  });
});

describe("contactErrors", () => {
  it("lets setup continue with no phone number", () => {
    expect(contactErrors(fields)).toEqual({});
  });

  it("marks a phone number that isn't one", () => {
    expect(contactErrors({ ...fields, phone_work: "12" })).toEqual({ phone_work: "Enter a valid phone number." });
  });
});

describe("householdErrors", () => {
  it("asks for a household until one is chosen", () => {
    expect(householdErrors(false)).toEqual({ household: "Find your household, or add a new one." });
    expect(householdErrors(true)).toEqual({});
    expect(householdErrors(true, undefined, null)).toEqual({ relationship: "Choose your relationship." });
    expect(householdErrors(true, undefined, "child")).toEqual({});
  });

  it("checks the anniversary only while a spouse is being added", () => {
    expect(householdErrors(true, { month: "10", day: "", year: "" })).toEqual({
      anniversary_day: "Enter the day of the anniversary.",
    });
    expect(householdErrors(true, { month: "10", day: "3", year: "" })).toEqual({});
    expect(householdErrors(true)).toEqual({});
  });
});

describe("personErrors", () => {
  it("needs only a first name", () => {
    expect(personErrors(person)).toEqual({});
  });

  it("refuses an added person's name over 100 characters on its field", () => {
    const long = "a".repeat(101);
    expect(personErrors({ ...person, first_name: long, last_name: long })).toEqual({
      first_name: "Use 100 characters or fewer.",
      last_name: "Use 100 characters or fewer.",
    });
  });

  it("marks the add form's own fields", () => {
    expect(personErrors({ ...person, first_name: "", birth_month: "2", birth_day: "31" })).toEqual({
      first_name: "Enter a first name.",
      birth_day: "Enter a day from 1 to 29.",
    });
  });
});

describe("pendingPerson", () => {
  it("title-cases the names and never keeps a child's birth year", () => {
    const draft = { first_name: "lily", last_name: "o'brien", birth_month: " 7 ", birth_day: "19", birth_year: "2015" };
    expect(pendingPerson(draft, "child", "k1")).toEqual({
      key: "k1",
      relationship: "child",
      first_name: "Lily",
      last_name: "O'Brien",
      birth_month: "7",
      birth_day: "19",
      birth_year: "",
    });
    expect(pendingPerson(draft, "parent", "k2").birth_year).toBe("2015");
  });
});

describe("household names", () => {
  it("names a new household for the last name as it is saved, the form the search matches", () => {
    expect(setupSurname(" sampleton ")).toBe("Sampleton");
    expect(newHouseholdName(setupSurname("sampleton"))).toBe("Sampleton Family");
  });
});

describe("setupSave", () => {
  const typed: SetupFields = {
    ...fields,
    first_name: " ada ",
    last_name: "lovelace",
    preferred_name: "addie",
    birth_month: "12",
    birth_day: "10",
    birth_year: "",
    gender: "female",
    phone_mobile: "(217) 555-0142",
    hide_email: true,
    occupation: " Mathematician ",
    employer: "  ",
  };
  const spouse: PendingPerson = { ...person, key: "k1", first_name: "William", relationship: "spouse" };
  const child: PendingPerson = { ...person, key: "k2", birth_month: "7", birth_day: "19", relationship: "child" };

  it("stores the columns the web wizard stores, normalised the same way", () => {
    expect(setupSave(typed, profile, {}, OWN, [], new Set(), noDate)).toEqual({
      profile: {
        first_name: "Ada",
        last_name: "Lovelace",
        preferred_name: "Addie",
        birth_month: 12,
        birth_day: 10,
        birth_year: null,
        phone_mobile: "+12175550142",
        phone_home: null,
        phone_work: null,
        hide_email: true,
        gender: "female",
        family_id: "h1",
        occupation: "Mathematician",
        employer: null,
      },
      removesBirthday: false,
      anniversary: null,
      people: [],
    });
  });

  it("sends the relationship only for a household joined here", () => {
    const joined = { id: "h1", joined: true, relationship: "child" as const };
    expect(setupSave(typed, profile, {}, joined, [], new Set(), noDate).profile).toMatchObject({ family_id: "h1", relationship: "child" });
    expect(setupSave(typed, profile, {}, OWN, [], new Set(), noDate).profile).not.toHaveProperty("relationship");
  });

  it("leaves out a name and gender the church's records lock", () => {
    const saved = setupSave(typed, profile, { name: true, gender: true }, OWN, [], new Set(), noDate).profile;
    expect(saved).not.toHaveProperty("first_name");
    expect(saved).not.toHaveProperty("last_name");
    expect(saved).not.toHaveProperty("gender");
    expect(saved.preferred_name).toBe("Addie");
  });

  it("flags a removed birthday only when the profile had one", () => {
    const cleared = { ...typed, birth_month: "", birth_day: "" };
    expect(setupSave(cleared, { birth_month: 3 }, {}, OWN, [], new Set(), noDate).removesBirthday).toBe(true);
    expect(setupSave(cleared, { birth_month: null }, {}, OWN, [], new Set(), noDate).removesBirthday).toBe(false);
    expect(setupSave(typed, { birth_month: 3 }, {}, OWN, [], new Set(), noDate).removesBirthday).toBe(false);
  });

  it("stores the listed people, and the anniversary only with a spouse and a month", () => {
    const anniversary = { month: "6", day: "12", year: "" };
    const saved = setupSave(typed, profile, {}, OWN, [spouse, child], new Set(), anniversary);
    expect(saved.anniversary).toEqual({ anniversary_month: 6, anniversary_day: 12, anniversary_year: null });
    expect(saved.people).toEqual([
      { key: "k1", first_name: "William", last_name: null, birth_month: null, birth_day: null, birth_year: null, relationship: "spouse" },
      { key: "k2", first_name: "Lily", last_name: null, birth_month: 7, birth_day: 19, birth_year: null, relationship: "child" },
    ]);
    expect(setupSave(typed, profile, {}, OWN, [child], new Set(), anniversary).anniversary).toBeNull();
    expect(setupSave(typed, profile, {}, OWN, [spouse], new Set(), noDate).anniversary).toBeNull();
  });

  it("leaves out the people an earlier attempt stored, and still stores the anniversary", () => {
    const saved = setupSave(typed, profile, {}, OWN, [spouse, child], new Set(["k1"]), { month: "6", day: "12", year: "" });
    expect(saved.people.map((listed) => listed.first_name)).toEqual(["Lily"]);
    expect(saved.anniversary).not.toBeNull();
  });
});
