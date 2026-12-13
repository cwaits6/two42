import { Contact } from "expo-contacts";
import { File } from "expo-file-system";
import { Alert } from "react-native";

import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";

import { contactFromPerson } from "./contactFromPerson";
import { saveContact } from "./saveContact";

jest.mock("expo-contacts", () => ({
  Contact: { presentCreateForm: jest.fn(async () => true) },
}));
jest.mock("@/log", () => ({ logWarn: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ photoLinks: { request: jest.fn(async () => "https://x.test/signed.jpg") } }));
const folders: { exists: boolean; create: jest.Mock; delete: jest.Mock }[] = [];
jest.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: jest.fn().mockImplementation(() => {
    const folder: { exists: boolean; create: jest.Mock; delete: jest.Mock } = { exists: false, create: jest.fn(), delete: jest.fn() };
    folder.create.mockImplementation(() => (folder.exists = true));
    folder.delete.mockImplementation(() => (folder.exists = false));
    folders.push(folder);
    return folder;
  }),
  File: Object.assign(jest.fn(), { downloadFileAsync: jest.fn(async () => ({ uri: "file:///cache/photo.jpg" })) }),
}));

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
  avatar_url: null,
  relationship: "primary",
  bio: "Likes fishing.",
} as DirectoryPerson;

const household = {
  id: "f1",
  family_name: "Mockingham",
  phone_home: "+12175550100",
  phone_profile_id: "u2",
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  photo_url: null,
  anniversary_month: 6,
  anniversary_day: 10,
  anniversary_year: null,
  people: [],
  members: [
    { id: "u1", first_name: "Henry", preferred_name: null, relationship: "primary" },
    { id: "u2", first_name: "Ruth", preferred_name: null, relationship: "spouse" },
  ],
  family_members_list: [],
} as unknown as DirectoryHouseholdFull;

describe("contactFromPerson", () => {
  it("carries only a name for someone who shares nothing else", () => {
    expect(contactFromPerson(blank, null, "ios")).toEqual({ givenName: "Henry", familyName: "Mockingham" });
  });

  const full = {
    ...blank,
    preferred_name: "Hank",
    suffix: " Jr. ",
    email: "henry.mockingham@example.test",
    phone_mobile: "+12175550142",
    phone_work: "+12175550199",
    address_line1: "12 Elm St",
    address_line2: "Apt 2",
    city: "Springfield",
    state: "IL",
    postal_code: "62704",
    birth_month: 4,
    birth_day: 4,
    birth_year: 1980,
    occupation: "Librarian",
    employer: "Springfield Library",
  };

  it("carries every detail the entry shows, with the photo", () => {
    expect(contactFromPerson(full, null, "ios", "file:///photo.jpg")).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      nickname: "Hank",
      suffix: "Jr.",
      company: "Springfield Library",
      jobTitle: "Librarian",
      image: "file:///photo.jpg",
      phones: [
        { label: "mobile", number: "+12175550142" },
        { label: "work", number: "+12175550199" },
      ],
      emails: [{ label: "home", address: "henry.mockingham@example.test" }],
      addresses: [{ label: "home", street: "12 Elm St\nApt 2", city: "Springfield", state: "IL", postcode: "62704" }],
      birthday: { year: 1980, month: 4, day: 4 },
    });
  });

  it("gives Android the birthday as a date, the nickname as an extra name, and the bio", () => {
    expect(contactFromPerson({ ...full, birth_year: null }, null, "android")).toMatchObject({
      extraNames: [{ label: "nickname", name: "Hank" }],
      dates: [{ label: "birthday", date: { month: 4, day: 4 } }],
      note: "Likes fishing.",
    });
    const android = contactFromPerson(full, null, "android");
    expect(android).not.toHaveProperty("birthday");
    expect(android).not.toHaveProperty("nickname");
  });

  it("uses the household's phone, address and anniversary where the entry does", () => {
    expect(contactFromPerson(blank, household, "ios")).toMatchObject({
      phones: [{ label: "Ruth's mobile", number: "+12175550100" }],
      addresses: [{ label: "home", street: "505 Example Drive", city: "Springfield", state: "IL", postcode: "62703" }],
      dates: [{ label: "anniversary", date: { month: 6, day: 10 } }],
    });
    expect(contactFromPerson({ ...blank, relationship: "child" }, household, "ios")).not.toHaveProperty("dates");
  });
});

describe("saveContact", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  beforeEach(() => {
    jest.clearAllMocks();
    folders.length = 0;
  });

  it("opens the phone's new-contact form with the person filled in", async () => {
    await saveContact(blank, null);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith({ givenName: "Henry", familyName: "Mockingham" });
    expect(alert).not.toHaveBeenCalled();
  });

  it("adds their photo as a file, and removes the file afterwards", async () => {
    await saveContact({ ...blank, avatar_url: "stored/u1.jpg" }, null);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith(
      expect.objectContaining({ image: "file:///cache/photo.jpg" }),
    );
    expect(folders[0].delete).toHaveBeenCalled();
  });

  it("still opens the form when the photo can't be fetched", async () => {
    jest.mocked(File.downloadFileAsync).mockRejectedValueOnce(new Error("offline"));
    await saveContact({ ...blank, avatar_url: "stored/u1.jpg" }, null);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith({ givenName: "Henry", familyName: "Mockingham" });
  });

  it("says so when the form can't be opened", async () => {
    jest.mocked(Contact.presentCreateForm).mockRejectedValueOnce(new Error("no"));
    await saveContact(blank, null);
    expect(alert).toHaveBeenCalledWith("Couldn’t open your contacts", "Try again.");
  });
});
