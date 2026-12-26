import type { OwnProfile } from "@/data/types";

import { memberSinceChanges, memberSinceDraft, profileForm, profileLocks, profileUpdate, withoutErrorsFor } from "./profileForm";

const profile: OwnProfile = {
  id: "a0000000-0000-0000-0000-000000000111",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  phone_mobile: "+12175550142",
  phone_home: null,
  phone_work: null,
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  birth_month: 4,
  birth_day: 4,
  birth_year: null,
  occupation: null,
  employer: null,
  family_id: "f0000000-0000-0000-0000-000000000005",
  relationship: "primary",
  hide_email: false,
  is_unlisted: false,
  title: null,
  suffix: null,
  gender: "male",
  avatar_url: null,
  phonetic_first_name: null,
  phonetic_last_name: null,
  work_email: null,
  website_url: null,
  website_kind: null,
  social_profiles: null,
};
// The household's address, which the member above keeps a copy of as their own.
const household = { address_line1: "505 Example Drive", city: "Springfield" };
const OPEN = profileLocks(null);

describe("profileUpdate", () => {
  it("writes nothing for an unchanged form", () => {
    expect(profileUpdate(profileForm(profile, household), profile, household, OPEN)).toEqual({ update: {} });
  });

  it("writes only the columns that changed", () => {
    expect(profileUpdate({ ...profileForm(profile, household), employer: "Springfield Library", hide_email: true }, profile, household, OPEN)).toEqual({
      update: { employer: "Springfield Library", hide_email: true },
    });
  });

  it("leaves untouched fields as the records sync stored them", () => {
    const synced: OwnProfile = { ...profile, last_name: "mockingham", phone_home: "217-555-0105", occupation: "" };
    expect(profileUpdate({ ...profileForm(synced, household), employer: "Springfield Library" }, synced, household, OPEN)).toEqual({
      update: { employer: "Springfield Library" },
    });
  });

  it("title-cases names and stores phones the way the web does", () => {
    const result = profileUpdate({
      ...profileForm(profile, household),
      first_name: "  henry ",
      preferred_name: "hank",
      phone_home: "(217) 555-0105",
      occupation: "  Teacher   at   school ",
    }, profile, household, OPEN);
    expect(result).toEqual({
      update: { preferred_name: "Hank", phone_home: "+12175550105", occupation: "Teacher at school" },
    });
  });

  it("refuses an empty first name, a bad phone and an impossible birthday", () => {
    const result = profileUpdate({
      ...profileForm(profile, household),
      first_name: " ",
      phone_work: "12",
      birth_month: "2",
      birth_day: "31",
    }, profile, household, OPEN);
    expect(result).toEqual({
      errors: expect.objectContaining({
        first_name: "Enter a first name.",
        phone_work: "Enter a valid phone number.",
        birth_day: expect.any(String),
      }),
    });
  });

  it("refuses a title longer than the web allows, with its message", () => {
    const result = profileUpdate({ ...profileForm(profile, household), title: "x".repeat(41) }, profile, household, OPEN);
    expect(result).toEqual({ errors: { title: expect.stringMatching(/^Use \d+ characters or fewer\.$/) } });
  });

  it("saves a title and suffix as typed, trimmed, and clears a gender pressed again", () => {
    const result = profileUpdate(
      { ...profileForm(profile, household), title: " MD ", suffix: "III", gender: null },
      profile,
      household,
      OPEN,
    );
    expect(result).toEqual({ update: { title: "MD", suffix: "III", gender: null } });
  });

  it("clears the member's own address when it is no longer marked different", () => {
    const result = profileUpdate({ ...profileForm(profile, household), different_address: false }, profile, household, OPEN);
    expect(result).toEqual({
      update: { address_line1: null, city: null, state: null, postal_code: null },
    });
  });

  it("clears a stored state or ZIP that isn't valid when the own address is turned off", () => {
    const stale: OwnProfile = { ...profile, address_line1: null, city: null, state: "Illinoisx", postal_code: "626" };
    const form = { ...profileForm(stale, household), different_address: false };
    expect(profileUpdate(form, stale, household, OPEN)).toEqual({ update: { state: null, postal_code: null } });
  });

  it("starts unmarked for a member who uses the household's address", () => {
    const shared: OwnProfile = { ...profile, address_line1: null, city: null, state: null, postal_code: null };
    expect(profileForm(shared, household).different_address).toBe(false);
    expect(profileForm(shared, null).different_address).toBe(true);
  });

  it("starts marked for a member whose own address is only a state or ZIP", () => {
    const shared: OwnProfile = { ...profile, address_line1: null, city: null, state: null, postal_code: null };
    expect(profileForm({ ...shared, postal_code: "62629" }, household).different_address).toBe(true);
    expect(profileForm({ ...shared, state: "IL" }, household).different_address).toBe(true);
  });

  it("normalises a different address and refuses a bad state or ZIP", () => {
    const shared: OwnProfile = { ...profile, address_line1: null, city: null, state: null, postal_code: null };
    const form = { ...profileForm(shared, household), different_address: true, address_line1: "12 elm st", city: "chatham" };
    expect(profileUpdate({ ...form, state: "il", postal_code: "62629" }, shared, household, OPEN)).toEqual({
      update: { address_line1: "12 Elm St", city: "Chatham", state: "IL", postal_code: "62629" },
    });
    expect(profileUpdate({ ...form, state: "Illinoisx", postal_code: "626" }, shared, household, OPEN)).toEqual({
      errors: { state: "Enter a 2-letter state, like TX.", postal_code: "Enter a 5-digit ZIP code, or ZIP+4." },
    });
  });

  it("never checks or sends a detail the church's records lock", () => {
    const records = {
      settings: { name: "locked", title: "locked", gender: "locked", suffix: "member" },
      values: {
        name: { state: "records", churchValue: { first_name: "Henry", last_name: "Mockingham" } },
        title: { state: "records", churchValue: { title: "Dr." } },
        gender: { state: "changed", churchValue: { gender: "male" } },
        suffix: { state: "records", churchValue: { suffix: null } },
      },
      noticeDue: false,
    } as const;
    const locks = profileLocks(records);
    expect(locks).toEqual({ name: true, title: true, suffix: false, gender: true });
    const result = profileUpdate(
      { ...profileForm(profile, household), first_name: " ", title: "x".repeat(41), gender: null, suffix: "Jr." },
      profile,
      household,
      locks,
    );
    expect(result).toEqual({ update: { suffix: "Jr." } });
  });

  it("locks nothing without a church value behind the setting", () => {
    expect(profileLocks({ settings: { name: "locked" }, values: {}, noticeDue: false })).toEqual(OPEN);
  });
});

describe("withoutErrorsFor", () => {
  it("drops the restored detail's errors and keeps the rest", () => {
    const errors = { first_name: "Enter a first name.", birth_day: "Enter a day.", phone_mobile: "Enter a valid phone number." };
    expect(withoutErrorsFor(errors, ["birth_month", "birth_day", "birth_year"])).toEqual({
      first_name: "Enter a first name.",
      phone_mobile: "Enter a valid phone number.",
    });
  });
});

describe("the member's own Member since", () => {
  const groups = [
    { groupId: "g1", name: "Group A" },
    { groupId: "g2", name: "Group B" },
  ];
  const saved = { g1: { year: 2015, month: 9, day: null }, g2: null };
  const today = "2026-12-25";
  const draft = () => memberSinceDraft({ groups, saved, today });

  it("starts each group from its saved date, blank where there is none", () => {
    expect(draft()).toEqual({ g1: { month: "9", day: "", year: "2015" }, g2: { month: "", day: "", year: "" } });
  });

  it("changes nothing when nothing was edited", () => {
    expect(memberSinceChanges(groups, draft(), saved, today)).toEqual({ changes: [] });
  });

  it("sends only the groups whose date differs: one cleared, one set with a day", () => {
    const edited = { g1: { month: "", day: "", year: "" }, g2: { month: "2", day: "29", year: "2024" } };
    expect(memberSinceChanges(groups, edited, saved, today)).toEqual({
      changes: [
        { groupId: "g1", date: null },
        { groupId: "g2", date: { year: 2024, month: 2, day: 29 } },
      ],
    });
  });

  it("holds back every change while one group's date is wrong", () => {
    const edited = { g1: { month: "", day: "", year: "" }, g2: { month: "1", day: "", year: "2027" } };
    expect(memberSinceChanges(groups, edited, saved, today)).toEqual({
      errors: { g2: { year: "Enter a date that isn't in the future." } },
    });
    expect(memberSinceChanges(groups, { ...edited, g2: { month: "", day: "3", year: "" } }, saved, today)).toEqual({
      errors: { g2: { month: "Choose a month and enter a year." } },
    });
    expect(memberSinceChanges(groups, { ...edited, g2: { month: "2", day: "30", year: "2024" } }, saved, today)).toEqual({
      errors: { g2: { day: "Enter a day that is in that month." } },
    });
  });
});
