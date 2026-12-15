import { describe, expect, it } from "vitest";

import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

import { buildVCard, isAppleClient } from "./vcard";

const blank = {
  id: "p1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  relationship: "primary",
  bio: null,
  family_id: null,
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
  groups: [],
} as unknown as DirectoryProfile;

const household = {
  id: "f1",
  family_name: "Mockingham",
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  phone_home: "+12175550100",
  phone_profile_id: null,
  anniversary_month: 6,
  anniversary_day: 10,
  anniversary_year: 2005,
  members: [
    { id: "p1", first_name: "Henry", preferred_name: null, relationship: "primary" },
    { id: "p2", first_name: "Ruth", preferred_name: null, relationship: "spouse" },
  ],
  family_members_list: [],
} as unknown as FamilyDirectoryFull;

const lines = (card: string) => card.replace(/\r\n /g, "").split("\r\n");

describe("buildVCard", () => {
  it("carries every detail the entry shows", () => {
    const card = lines(
      buildVCard(
        {
          ...blank,
          preferred_name: "Hank",
          suffix: " Jr. ",
          email: "henry@example.test",
          phone_mobile: "+12175550142",
          phone_home: "+12175550143",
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
          employer: "Springfield Library, Main Branch",
          bio: "Likes fishing; and boats.",
        },
        null,
        { apple: true, photo: { jpeg: "AAAA" } },
      ),
    );
    expect(card).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Mockingham;Henry;;;Jr.",
      "FN:Hank Mockingham Jr.",
      "NICKNAME:Hank",
      "ORG:Springfield Library\\, Main Branch",
      "TITLE:Librarian",
      "PHOTO;ENCODING=b;TYPE=JPEG:AAAA",
      "TEL;TYPE=CELL:+12175550142",
      "TEL;TYPE=HOME:+12175550143",
      "TEL;TYPE=WORK:+12175550199",
      "EMAIL;TYPE=INTERNET:henry@example.test",
      "ADR;TYPE=HOME:;;12 Elm St\\nApt 2;Springfield;IL;62704;",
      "BDAY:1980-04-04",
      "NOTE:Likes fishing\\; and boats.",
      "END:VCARD",
      "",
    ]);
  });

  it("leaves the year off a birthday that has none", () => {
    const partial = { ...blank, birth_month: 12, birth_day: 3 };
    expect(lines(buildVCard(partial, null, { apple: true }))).toContain("BDAY;X-APPLE-OMIT-YEAR=1604:1604-12-03");
    expect(lines(buildVCard(partial, null, { apple: false }))).toContain("BDAY:--12-03");
  });

  it("uses the household's phone, address and anniversary where the entry does", () => {
    const apple = lines(buildVCard(blank, household, { apple: true }));
    expect(apple).toContain("TEL;TYPE=HOME:+12175550100");
    expect(apple).toContain("ADR;TYPE=HOME:;;505 Example Drive;Springfield;IL;62703;");
    expect(apple).toContain("item1.X-ABDATE:2005-06-10");
    expect(apple).toContain("item1.X-ABLabel:_$!<Anniversary>!$_");
    const other = lines(buildVCard(blank, household, { apple: false }));
    expect(other).toContain("X-ANNIVERSARY:2005-06-10");
    expect(other).toContain("X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;2005-06-10;1");
  });

  it("labels a household phone that is a spouse's mobile", () => {
    const card = lines(buildVCard(blank, { ...household, phone_profile_id: "p2" }, { apple: true }));
    expect(card).toContain("item1.TEL;TYPE=VOICE:+12175550100");
    expect(card).toContain("item1.X-ABLabel:Ruth's mobile");
  });

  it("gives a child no anniversary", () => {
    const card = buildVCard({ ...blank, relationship: "child" }, household, { apple: true });
    expect(card).not.toContain("X-ABDATE");
  });

  it("falls back to a photo link, and folds long lines", () => {
    expect(lines(buildVCard(blank, null, { apple: true, photo: { uri: "https://x.test/a.jpg" } }))).toContain(
      "PHOTO;VALUE=uri:https://x.test/a.jpg",
    );
    const raw = buildVCard(blank, null, { apple: true, photo: { jpeg: "A".repeat(500) } });
    for (const line of raw.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
});

describe("isAppleClient", () => {
  it("knows an iPhone and a Mac from an Android phone", () => {
    expect(isAppleClient("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(true);
    expect(isAppleClient("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe(true);
    expect(isAppleClient("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe(false);
    expect(isAppleClient(null)).toBe(false);
  });
});
