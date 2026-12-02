import type { OwnProfile } from "@/data/types";

import { profileForm, profileUpdate } from "./profileForm";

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
};

describe("profileUpdate", () => {
  it("writes nothing for an unchanged form", () => {
    expect(profileUpdate(profileForm(profile), profile)).toEqual({ update: {} });
  });

  it("writes only the columns that changed", () => {
    expect(profileUpdate({ ...profileForm(profile), employer: "Springfield Library", hide_email: true }, profile)).toEqual({
      update: { employer: "Springfield Library", hide_email: true },
    });
  });

  it("leaves untouched fields as the records sync stored them", () => {
    const synced: OwnProfile = { ...profile, last_name: "mockingham", phone_home: "217-555-0105", occupation: "" };
    expect(profileUpdate({ ...profileForm(synced), employer: "Springfield Library" }, synced)).toEqual({
      update: { employer: "Springfield Library" },
    });
  });

  it("title-cases names and stores phones the way the web does", () => {
    const result = profileUpdate({
      ...profileForm(profile),
      first_name: "  henry ",
      preferred_name: "hank",
      phone_home: "(217) 555-0105",
      occupation: "  Teacher   at   school ",
    }, profile);
    expect(result).toEqual({
      update: { preferred_name: "Hank", phone_home: "+12175550105", occupation: "Teacher at school" },
    });
  });

  it("refuses an empty first name, a bad phone and an impossible birthday", () => {
    const result = profileUpdate({
      ...profileForm(profile),
      first_name: " ",
      phone_work: "12",
      birth_month: "2",
      birth_day: "31",
    }, profile);
    expect(result).toEqual({
      errors: expect.objectContaining({
        first_name: "Enter a first name.",
        phone_work: "Enter a valid phone number.",
        birth_day: expect.any(String),
      }),
    });
  });
});
