import { Contact } from "expo-contacts";
import { File } from "expo-file-system";
import { ImageManipulator } from "expo-image-manipulator";
import { Alert, Platform } from "react-native";

import { photoLinks } from "@/data/photoLinks";
import type { DirectoryHouseholdFull, DirectoryPerson } from "@/data/types";

import { IPHONE_CONTACT_NOTE } from "@/config";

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
  it("on iPhone, sets no note and puts where the contact came from in no other field", () => {
    const contact = contactFromPerson(blank, on("ios"));
    expect(contact).toEqual({ givenName: "Henry", familyName: "Mockingham" });
    expect("note" in contact).toBe(false);
    expect("department" in contact).toBe(false);
  });

  it("holds no Member since, whatever the entry showed", () => {
    for (const platform of ["ios", "android"] as const) {
      expect(JSON.stringify(contactFromPerson(full, on(platform)))).not.toMatch(/member since|joined two42/i);
    }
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

  const extra: DirectoryPerson = {
    ...blank,
    email: "henry@example.test",
    phonetic_first_name: "HEN-ree",
    phonetic_last_name: "MOCK-ing-um",
    work_email: "henry@work.example.test",
    website_url: "https://henry.example.test",
    website_kind: null,
    social_profiles: [
      { service: "instagram", name: "Instagram", username: "hank.m", url: "https://www.instagram.com/hank.m" },
      { service: "linkedin", name: "LinkedIn", username: "hank-m", url: "https://www.linkedin.com/in/hank-m" },
    ],
  };

  it("on iPhone, carries how to say the name, the work email, the website and each social profile", () => {
    expect(contactFromPerson(extra, on("ios"))).toEqual({
      givenName: "Henry",
      familyName: "Mockingham",
      phoneticGivenName: "HEN-ree",
      phoneticFamilyName: "MOCK-ing-um",
      emails: [
        { label: "home", address: "henry@example.test" },
        { label: "work", address: "henry@work.example.test" },
      ],
      urlAddresses: [{ label: "homepage", url: "https://henry.example.test" }],
      socialProfiles: [
        { label: "Instagram", service: "Instagram", username: "hank.m", url: "https://www.instagram.com/hank.m" },
        { label: "LinkedIn", service: "LinkedIn", username: "hank-m", url: "https://www.linkedin.com/in/hank-m" },
      ],
    });
  });

  it("on Android, gives each social profile as a website labelled with the service", () => {
    const contact = contactFromPerson({ ...extra, website_kind: "business" }, on("android"));
    expect(contact.phoneticGivenName).toBe("HEN-ree");
    expect(contact.urlAddresses).toEqual([
      { label: "work", url: "https://henry.example.test" },
      { label: "Instagram", url: "https://www.instagram.com/hank.m" },
      { label: "LinkedIn", url: "https://www.linkedin.com/in/hank-m" },
    ]);
    expect("socialProfiles" in contact).toBe(false);
  });

  it("never carries a website that isn't https", () => {
    expect("urlAddresses" in contactFromPerson({ ...blank, website_url: "javascript:alert(1)" }, on("ios"))).toBe(false);
  });

  it("saves a birthday without a year without one", () => {
    const person = { ...blank, birth_month: 3, birth_day: 9 };
    expect(contactFromPerson(person, on("ios")).birthday).toEqual({ month: 3, day: 9 });
    expect(contactFromPerson(person, on("android")).dates).toEqual([{ label: "birthday", date: { month: 3, day: 9 } }]);
  });

  it("saves February 29 without a year as that day", () => {
    const contact = contactFromPerson({ ...blank, birth_month: 2, birth_day: 29 }, on("ios"));
    expect(contact.birthday).toEqual({ month: 2, day: 29 });
    expect("year" in contact.birthday!).toBe(false);
  });

  it("saves no birthday for an entry that arrives without one, as a hidden or records-only birthday does", () => {
    const person = { ...blank, birth_year: 1980 };
    expect("birthday" in contactFromPerson(person, on("ios"))).toBe(false);
    expect("dates" in contactFromPerson(person, on("android"))).toBe(false);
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
    expect(contactFromPerson(blank, on("android", { source: { ...source, groupName: null } })).note).toBe(
      "Added from two42 on Dec 17, 2026\nGrace Fellowship",
    );
  });
  it("writes the note on iPhone only when the app has the notes entitlement", () => {
    expect(IPHONE_CONTACT_NOTE).toBe(false);
    expect(contactFromPerson(blank, on("ios", { iphoneNote: true })).note).toBe(
      "Added from two42 on Dec 17, 2026\nYoung Couples at Grace Fellowship",
    );
  });

  const family = {
    ...household,
    members: [
      { id: "u1", first_name: "Henry", last_name: "Mockingham", preferred_name: null, relationship: "primary" },
      { id: "u2", first_name: "Harriet", last_name: "Mockingham", preferred_name: "Hattie", relationship: "spouse" },
    ],
    family_members_list: [
      { id: "f1", first_name: "Jack", last_name: "Mockingham", preferred_name: null, relationship: "child", claimed_profile_id: null },
      { id: "f2", first_name: "Pat", last_name: "Mockingham", preferred_name: null, relationship: "parent", claimed_profile_id: null },
      { id: "f3", first_name: "Lodger", last_name: null, preferred_name: null, relationship: "other", claimed_profile_id: null },
    ],
  } as unknown as DirectoryHouseholdFull;
  const people = [{ id: "u2", gender: "female" as const }];

  it("on iPhone, names the household as related names with Apple's labels", () => {
    const spouse = { ...blank, id: "u2", relationship: "spouse" as const };
    const husband = [{ id: "u1", gender: "male" as const }];
    expect(contactFromPerson(spouse, on("ios", { household: family, people: husband })).relations).toEqual([
      { name: "Henry Mockingham", label: "husband" },
      { name: "Jack Mockingham", label: "child" },
      { name: "Pat Mockingham", label: "parentInLaw" },
    ]);
  });

  it("on Android, names the household with the labels as written", () => {
    expect(contactFromPerson(blank, on("android", { household: family, people })).relations).toEqual([
      { name: "Hattie Mockingham", label: "wife" },
      { name: "Jack Mockingham", label: "child" },
      { name: "Pat Mockingham", label: "parent" },
    ]);
    const child = { ...blank, id: "u9", relationship: "child" as const };
    expect(contactFromPerson(child, on("android", { household: family, people })).relations).toEqual([
      { name: "Henry Mockingham", label: "parent" },
      { name: "Hattie Mockingham", label: "mother" },
      { name: "Jack Mockingham", label: "sibling" },
      { name: "Pat Mockingham", label: "grandparent" },
    ]);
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
      expect.objectContaining({ givenName: "Henry", familyName: "Mockingham" }),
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
