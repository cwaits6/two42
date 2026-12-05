import { Contact } from "expo-contacts";
import { Alert } from "react-native";

import type { DirectoryPerson } from "@/data/types";

import { contactFromPerson } from "./contactFromPerson";
import { saveContact } from "./saveContact";

jest.mock("expo-contacts", () => ({
  Contact: { presentCreateForm: jest.fn(async () => true) },
}));
jest.mock("@/log", () => ({ logWarn: jest.fn() }));

const blank = {
  id: "u1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  email: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  bio: "Likes fishing.",
} as DirectoryPerson;

describe("contactFromPerson", () => {
  it("carries only a name for someone who shares nothing else", () => {
    expect(contactFromPerson(blank)).toEqual({ givenName: "Henry", familyName: "Mockingham" });
  });

  it("carries what the directory shows of them, with each phone labelled", () => {
    expect(
      contactFromPerson({
        ...blank,
        preferred_name: "Hank",
        suffix: " Jr. ",
        email: "henry.mockingham@example.test",
        phone_mobile: "+12175550142",
        phone_work: "+12175550199",
        address_line1: "505 Example Drive",
        address_line2: "Apt 2",
        city: "Springfield",
        state: "IL",
        postal_code: "62703",
        birth_month: 4,
        birth_day: 4,
        occupation: "Librarian",
        employer: "Springfield Library",
      }),
    ).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      nickname: "Hank",
      suffix: "Jr.",
      company: "Springfield Library",
      phones: [
        { label: "mobile", number: "+12175550142" },
        { label: "work", number: "+12175550199" },
      ],
      emails: [{ label: "home", address: "henry.mockingham@example.test" }],
      addresses: [{ label: "home", street: "505 Example Drive Apt 2", city: "Springfield", state: "IL", postcode: "62703" }],
      birthday: { month: 4, day: 4 },
    });
  });

  it("keeps a birth year when there is one, and falls back to the occupation", () => {
    expect(contactFromPerson({ ...blank, birth_month: 4, birth_day: 4, birth_year: 1980, occupation: "Librarian" })).toMatchObject({
      birthday: { year: 1980, month: 4, day: 4 },
      company: "Librarian",
    });
  });
});

describe("saveContact", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  beforeEach(() => jest.clearAllMocks());

  it("opens the phone's new-contact form with the person filled in", async () => {
    await saveContact(blank);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith({ givenName: "Henry", familyName: "Mockingham" });
    expect(alert).not.toHaveBeenCalled();
  });

  it("says so when the form can't be opened", async () => {
    jest.mocked(Contact.presentCreateForm).mockRejectedValueOnce(new Error("no"));
    await saveContact(blank);
    expect(alert).toHaveBeenCalledWith("Couldn’t open your contacts", "Try again.");
  });
});
