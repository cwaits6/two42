import { Contact } from "expo-contacts";
import { File } from "expo-file-system";
import { ImageManipulator } from "expo-image-manipulator";
import { Alert, Platform } from "react-native";

import { photoLinks } from "@/data/photoLinks";
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";

import { contactFromPerson, type ContactExtras } from "./contactFromPerson";
import { saveContact } from "./saveContact";

jest.mock("expo-contacts", () => ({
  Contact: { presentCreateForm: jest.fn(async () => true) },
}));
const mockRemoved: string[] = [];
jest.mock("expo-file-system", () => {
  class Directory {
    uri: string;
    exists = false;
    constructor(_parent: unknown, name: string) {
      this.uri = "file:///cache/" + name;
    }
    create() {
      this.exists = true;
    }
    delete() {
      mockRemoved.push(this.uri);
    }
  }
  class File {
    exists = true;
    uri: string;
    constructor(path: string) {
      this.uri = path;
    }
    delete() {
      mockRemoved.push(this.uri);
    }
    static downloadFileAsync = jest.fn(async (url: string, folder: { uri: string }) => ({ uri: `${folder.uri}/download.jpg` }));
  }
  return { Directory, File, Paths: { cache: "cache" } };
});
const mockResize = jest.fn();
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      resize: mockResize,
      renderAsync: async () => ({ saveAsync: async () => ({ uri: "file:///manipulator/small.jpg" }) }),
    })),
  },
}));
jest.mock("@/data/photoLinks", () => ({ photoLinks: { request: jest.fn(async () => "https://storage.example/signed.jpg") } }));
jest.mock("@/log", () => ({ logWarn: jest.fn() }));

const blank = {
  id: "u1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  relationship: "primary",
  family_id: "f1",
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
  groups: [{ id: "g1", name: "Young Couples", color: null, icon: null }],
  avatar_url: null,
  bio: "Likes fishing.",
  gender: null,
} as DirectoryPerson;

const household = {
  id: "f1",
  family_name: "Mockingham",
  phone_home: "+12175550100",
  phone_profile_id: null,
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  photo_url: null,
  people: [],
  anniversary_month: 6,
  anniversary_day: 12,
  anniversary_year: null,
  members: [
    { id: "u1", first_name: "Henry", preferred_name: null, relationship: "primary" },
    { id: "u2", first_name: "Harriet", preferred_name: "Hattie", relationship: "spouse" },
  ],
  family_members_list: [],
} as unknown as DirectoryHouseholdFull;

const source = { savedOn: { year: 2026, month: 12, day: 17 }, groupName: "Young Couples", churchName: "Grace Fellowship" };

const on = (platform: "ios" | "android", extras: Partial<ContactExtras> = {}) => ({
  household: null,
  source,
  image: null,
  platform,
  ...extras,
});

const full: DirectoryPerson = {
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
  birth_year: 1980,
  occupation: "Librarian",
  employer: "Springfield Library",
};

describe("contactFromPerson", () => {
  it("on iPhone, puts where the contact came from in the department and never sets a note", () => {
    const contact = contactFromPerson(blank, on("ios"));
    expect(contact).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      department: "two42 · Young Couples at Grace Fellowship · Dec 2026",
    });
    expect("note" in contact).toBe(false);
  });

  it("on Android, puts the two lines in the note", () => {
    expect(contactFromPerson(blank, on("android"))).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      note: "Added from two42 on Dec 17, 2026\nYoung Couples at Grace Fellowship",
    });
  });

  it("on iPhone, carries every detail of the entry, the photo included", () => {
    expect(contactFromPerson(full, on("ios", { image: "file:///cache/small.jpg" }))).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      suffix: "Jr.",
      nickname: "Hank",
      image: "file:///cache/small.jpg",
      company: "Springfield Library",
      jobTitle: "Librarian",
      department: "two42 · Young Couples at Grace Fellowship · Dec 2026",
      phones: [
        { label: "mobile", number: "+12175550142" },
        { label: "work", number: "+12175550199" },
      ],
      emails: [{ label: "home", address: "henry.mockingham@example.test" }],
      addresses: [{ label: "home", street: "505 Example Drive\nApt 2", city: "Springfield", state: "IL", postcode: "62703" }],
      birthday: { year: 1980, month: 4, day: 4 },
    });
  });

  it("on Android, gives the nickname as an extra name and the birthday as a date", () => {
    const contact = contactFromPerson(full, on("android"));
    expect(contact.extraNames).toEqual([{ label: "default", name: "Hank" }]);
    expect(contact.dates).toEqual([{ label: "birthday", date: { year: 1980, month: 4, day: 4 } }]);
    expect("nickname" in contact).toBe(false);
    expect("birthday" in contact).toBe(false);
  });

  it("saves a birthday without a year without one", () => {
    const person = { ...blank, birth_month: 3, birth_day: 9 };
    expect(contactFromPerson(person, on("ios")).birthday).toEqual({ month: 3, day: 9 });
    expect(contactFromPerson(person, on("android")).dates).toEqual([{ label: "birthday", date: { month: 3, day: 9 } }]);
  });

  it("carries the household's phone, address and anniversary, as the entry shows them", () => {
    const contact = contactFromPerson(blank, on("ios", { household }));
    expect(contact.phones).toEqual([{ label: "home", number: "+12175550100" }]);
    expect(contact.addresses).toEqual([{ label: "home", street: "505 Example Drive", city: "Springfield", state: "IL", postcode: "62703" }]);
    expect(contact.dates).toEqual([{ label: "anniversary", date: { month: 6, day: 12 } }]);
  });

  it("labels a household phone that is a spouse's mobile with their name", () => {
    const contact = contactFromPerson(blank, on("android", { household: { ...household, phone_profile_id: "u2" } }));
    expect(contact.phones).toEqual([{ label: "Hattie's mobile", number: "+12175550100" }]);
  });

  it("leaves off the household phone and anniversary where the entry doesn't show them", () => {
    const child = contactFromPerson(
      { ...blank, relationship: "child", phone_home: "+12175550177" },
      on("android", { household }),
    );
    expect(child.phones).toEqual([{ label: "home", number: "+12175550177" }]);
    expect(child.dates).toBeUndefined();
  });

  it("names the church alone when saved outside a group", () => {
    expect(contactFromPerson(blank, on("ios", { source: { ...source, groupName: null } })).department).toBe(
      "two42 · Grace Fellowship · Dec 2026",
    );
  });
});

describe("saveContact", () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const context = { household: null, groupName: "Young Couples", churchName: "Grace Fellowship", timeZone: "America/Chicago" };
  beforeEach(() => {
    jest.clearAllMocks();
    mockRemoved.length = 0;
    Platform.OS = "ios";
  });

  it("opens the phone's new-contact form with the person filled in", async () => {
    await saveContact(blank, context);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith(
      expect.objectContaining({ givenName: "Henry", familyName: "Mockingham", department: expect.stringMatching(/^two42 · Young Couples at Grace Fellowship · /) }),
    );
    expect(photoLinks.request).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("adds the photo as a small local file, and removes the files once the form has it", async () => {
    await saveContact({ ...blank, avatar_url: "stored-avatar" }, context);
    expect(File.downloadFileAsync).toHaveBeenCalledWith("https://storage.example/signed.jpg", expect.anything());
    expect(ImageManipulator.manipulate).toHaveBeenCalledWith(expect.stringMatching(/download\.jpg$/));
    expect(mockResize).toHaveBeenCalledWith({ width: 256 });
    expect(Contact.presentCreateForm).toHaveBeenCalledWith(expect.objectContaining({ image: "file:///manipulator/small.jpg" }));
    expect(mockRemoved).toEqual([expect.stringMatching(/^file:\/\/\/cache\/contact-/), "file:///manipulator/small.jpg"]);
  });

  it("still opens the form when the photo can't be read", async () => {
    jest.mocked(photoLinks.request).mockResolvedValueOnce(null);
    await saveContact({ ...blank, avatar_url: "stored-avatar" }, context);
    expect(Contact.presentCreateForm).toHaveBeenCalledWith(expect.not.objectContaining({ image: expect.anything() }));
  });

  it("says so when the form can't be opened", async () => {
    jest.mocked(Contact.presentCreateForm).mockRejectedValueOnce(new Error("no"));
    await saveContact(blank, context);
    expect(alert).toHaveBeenCalledWith("Couldn’t open your contacts", "Try again.");
  });
});
