import type { OwnHousehold } from "@/data/types";

import { householdForm, householdUpdate } from "./householdForm";

const household: OwnHousehold = {
  id: "f0000000-0000-0000-0000-000000000005",
  family_name: "Mockingham",
  phone_home: "+12175550105",
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  phoneOwner: null,
  people: [],
  canEdit: true,
};
const USER = "a0000000-0000-0000-0000-000000000111";

describe("householdUpdate", () => {
  it("writes nothing for an unchanged form", () => {
    expect(householdUpdate(householdForm(household), household, USER)).toEqual({ update: {} });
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
