import { describe, expect, it } from "vitest";
import { buildVCard, contactsReader, escapeText, foldLine, type VCardInput } from "@/lib/directory/vcard";
import { churchDay, contactAnniversary, contactNote } from "@/lib/directory/contactDetails";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

const person: DirectoryProfile = {
  id: "p1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  avatar_url: null,
  role: "member",
  relationship: "primary",
  bio: "Likes fishing.",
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
  groups: [],
  suffix: null,
  gender: null,
};

const household: FamilyDirectoryFull = {
  id: "f1",
  family_name: "Mockingham",
  photo_url: null,
  address_line1: "505 Example Drive",
  address_line2: null,
  city: "Springfield",
  state: "IL",
  postal_code: "62703",
  phone_home: "+12175550100",
  phone_profile_id: null,
  anniversary_month: 6,
  anniversary_day: 12,
  anniversary_year: 2010,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  members: [
    { id: "p1", first_name: "Henry", last_name: "Mockingham", preferred_name: null, suffix: null, avatar_url: null, relationship: "primary", is_class_member: true, phone_mobile: null, birth_month: null, birth_day: null, birth_year: null },
    { id: "p2", first_name: "Harriet", last_name: "Mockingham", preferred_name: "Hattie", suffix: null, avatar_url: null, relationship: "spouse", is_class_member: true, phone_mobile: "+12175550111", birth_month: null, birth_day: null, birth_year: null },
  ],
  family_members_list: [],
};

const source = {
  savedOn: { year: 2026, month: 12, day: 17 },
  groupName: "Young Couples",
  churchName: "Grace Fellowship",
};

const card = (overrides: Partial<VCardInput> = {}) =>
  buildVCard({ profile: person, household: null, photoJpeg: null, source, relatedNames: [], reader: "other", ...overrides });

/** The card's properties, unfolded, one per entry. */
const lines = (vcard: string) => vcard.replace(/\r\n /g, "").split("\r\n").filter(Boolean);

describe("escapeText", () => {
  it("escapes backslashes, commas, semicolons and line breaks", () => {
    expect(escapeText("a\\b, c; d\ne\r\nf")).toBe("a\\\\b\\, c\\; d\\ne\\nf");
  });
});

describe("foldLine", () => {
  it("keeps every line within 75 octets, continuing on a space", () => {
    const folded = foldLine(`NOTE:${"é".repeat(100)}`);
    for (const line of folded.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, "")).toBe(`NOTE:${"é".repeat(100)}`);
  });
});

describe("buildVCard", () => {
  it("carries a name and the notes for someone who shares nothing else", () => {
    expect(lines(card())).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "FN:Henry Mockingham",
      "N:Mockingham;Henry;;;",
      "NOTE:Added from two42 on Dec 17\\, 2026\\nYoung Couples at Grace Fellowship",
      "END:VCARD",
    ]);
  });

  it("carries every detail of the entry, occupation and employer both", () => {
    const out = lines(
      card({
        profile: {
          ...person,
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
          employer: "Springfield Library, Main Branch",
        },
        photoJpeg: "QUJD",
      }),
    );
    expect(out).toEqual(
      expect.arrayContaining([
        "FN:Hank Mockingham Jr.",
        "N:Mockingham;Henry;;;Jr.",
        "NICKNAME:Hank",
        "PHOTO;ENCODING=b;TYPE=JPEG:QUJD",
        "TEL;TYPE=CELL:+12175550142",
        "TEL;TYPE=WORK:+12175550199",
        "EMAIL;TYPE=INTERNET:henry.mockingham@example.test",
        "ADR;TYPE=HOME:;;505 Example Drive\\nApt 2;Springfield;IL;62703;",
        "BDAY:1980-04-04",
        "TITLE:Librarian",
        "ORG:Springfield Library\\, Main Branch",
      ]),
    );
    expect(out.some((l) => l.startsWith("NOTE:Likes"))).toBe(false);
    // A saved contact writes a date with a day, which most Member since dates don't have.
    expect(out.join("\n")).not.toMatch(/member since/i);
  });

  it("carries how to say the name, the work email, the website and each social profile", () => {
    const out = lines(
      card({
        reader: "apple",
        profile: {
          ...person,
          email: "henry@example.test",
          phonetic_first_name: "HEN-ree",
          phonetic_last_name: "MOCK-ing-um",
          work_email: "henry@work.example.test",
          website_url: "https://henry.example.test/about",
          website_kind: "website",
          social_profiles: [
            { service: "instagram", name: "Instagram", username: "hank.m", url: "https://www.instagram.com/hank.m" },
            { service: "x", name: "X", username: "hank_m", url: "https://x.com/hank_m" },
          ],
        },
      }),
    );
    expect(out).toEqual(
      expect.arrayContaining([
        "X-PHONETIC-FIRST-NAME:HEN-ree",
        "X-PHONETIC-LAST-NAME:MOCK-ing-um",
        "EMAIL;TYPE=INTERNET:henry@example.test",
        "EMAIL;TYPE=INTERNET;TYPE=WORK:henry@work.example.test",
        "item1.URL:https://henry.example.test/about",
        "item1.X-ABLabel:_$!<HomePage>!$_",
        "X-SOCIALPROFILE;TYPE=Instagram;X-USER=hank.m:https://www.instagram.com/hank.m",
        "item2.URL:https://www.instagram.com/hank.m",
        "item2.X-ABLabel:Instagram",
        "X-SOCIALPROFILE;TYPE=X;X-USER=hank_m:https://x.com/hank_m",
        "item3.URL:https://x.com/hank_m",
        "item3.X-ABLabel:X",
      ]),
    );
  });

  it("marks a business website as work, and leaves out each detail that isn't set", () => {
    const out = lines(
      card({ profile: { ...person, website_url: "https://shop.example.test", website_kind: "business" } }),
    );
    expect(out).toContain("URL;TYPE=WORK:https://shop.example.test");
    expect(out.some((l) => /PHONETIC|SOCIALPROFILE|TYPE=WORK:/.test(l) && !l.startsWith("URL;"))).toBe(false);
  });

  it("never writes a website that isn't https", () => {
    const out = lines(card({ profile: { ...person, website_url: "javascript:alert(1)" } }));
    expect(out.some((l) => l.includes("javascript"))).toBe(false);
  });

  it("embeds the photo in folded lines, never as a link", () => {
    const photo = "A".repeat(400);
    const out = card({ photoJpeg: photo });
    expect(out).not.toMatch(/VALUE=uri|https?:/);
    for (const line of out.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
    expect(lines(out)).toContain(`PHOTO;ENCODING=b;TYPE=JPEG:${photo}`);
  });

  it("writes a birthday without a year in the form each reader takes", () => {
    const profile = { ...person, birth_month: 3, birth_day: 9 };
    expect(lines(card({ profile }))).toContain("BDAY:--03-09");
    expect(lines(card({ profile, reader: "apple" }))).toContain("BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-09");
  });

  it("keeps the year when there is one, for every reader", () => {
    const profile = { ...person, birth_month: 3, birth_day: 9, birth_year: 1984 };
    expect(lines(card({ profile, reader: "apple" }))).toContain("BDAY:1984-03-09");
  });

  it("writes February 29 without a year as that day, for every reader", () => {
    const profile = { ...person, birth_month: 2, birth_day: 29 };
    expect(lines(card({ profile }))).toContain("BDAY:--02-29");
    expect(lines(card({ profile, reader: "apple" }))).toContain("BDAY;X-APPLE-OMIT-YEAR=1604:1604-02-29");
  });

  it("writes no birthday for an entry that arrives without one, whatever the year", () => {
    const profile = { ...person, birth_year: 1984 };
    for (const reader of ["apple", "other"] as const) {
      expect(lines(card({ profile, reader })).some((line) => line.startsWith("BDAY"))).toBe(false);
    }
  });

  it("falls back to the household's address and phone, as the entry does", () => {
    const out = lines(card({ household }));
    expect(out).toContain("TEL;TYPE=HOME:+12175550100");
    expect(out).toContain("ADR;TYPE=HOME:;;505 Example Drive;Springfield;IL;62703;");
  });

  it("keeps the person's own address over the household's", () => {
    const profile = { ...person, address_line1: "1 Other Road", city: "Shelbyville" };
    expect(lines(card({ profile, household }))).toContain("ADR;TYPE=HOME:;;1 Other Road;Shelbyville;IL;62703;");
  });

  it("labels a household phone that is a spouse's mobile with their name", () => {
    const out = lines(card({ household: { ...household, phone_profile_id: "p2" } }));
    expect(out).toContain("item1.TEL;TYPE=VOICE:+12175550100");
    expect(out).toContain("item1.X-ABLabel:Hattie's mobile");
  });

  it("leaves out a household phone the entry doesn't show", () => {
    const own = lines(card({ profile: { ...person, phone_home: "+12175550177" }, household }));
    expect(own.filter((l) => l.includes("TEL"))).toEqual(["TEL;TYPE=HOME:+12175550177"]);
    const theirs = lines(card({ household: { ...household, phone_profile_id: "p1" } }));
    expect(theirs.some((l) => l.includes("TEL"))).toBe(false);
  });

  it("adds the household anniversary for the primary and spouse", () => {
    expect(lines(card({ household }))).toContain("ANNIVERSARY:2010-06-12");
    expect(lines(card({ household })).filter((l) => l.includes("2010-06-12"))).toEqual(["ANNIVERSARY:2010-06-12"]);
    expect(lines(card({ household: { ...household, anniversary_year: null } }))).toContain("ANNIVERSARY:--06-12");
    const apple = lines(card({ household: { ...household, anniversary_year: null }, reader: "apple" }));
    expect(apple).toContain("item1.X-ABDATE;X-APPLE-OMIT-YEAR=1604:1604-06-12");
    expect(apple).toContain("item1.X-ABLabel:_$!<Anniversary>!$_");
    expect(apple.some((l) => l.startsWith("X-ANDROID-CUSTOM") || l.startsWith("ANNIVERSARY"))).toBe(false);
    const spouse = lines(card({ profile: { ...person, relationship: "spouse" }, household }));
    expect(spouse).toContain("ANNIVERSARY:2010-06-12");
  });

  it("leaves the anniversary off a child's card and a household without a spouse", () => {
    const child = lines(card({ profile: { ...person, relationship: "child" }, household }));
    expect(child.some((l) => l.includes("ANNIVERSARY"))).toBe(false);
    const single = lines(card({ household: { ...household, members: [household.members[0]] } }));
    expect(single.some((l) => l.includes("ANNIVERSARY"))).toBe(false);
  });

  it("lists related names with Apple's labels, and a label Apple lacks as written", () => {
    const relatedNames = [
      { name: "Hattie Mockingham", label: "wife" },
      { name: "Pat Mockingham", label: "mother-in-law" },
      { name: "Sam O'Neil, Jr.", label: "aunt or uncle" },
    ];
    const apple = lines(card({ relatedNames, reader: "apple" }));
    expect(apple).toEqual(
      expect.arrayContaining([
        "item1.X-ABRELATEDNAMES:Hattie Mockingham",
        "item1.X-ABLabel:_$!<Wife>!$_",
        "item2.X-ABRELATEDNAMES:Pat Mockingham",
        "item2.X-ABLabel:_$!<MotherInLaw>!$_",
        "item3.X-ABRELATEDNAMES:Sam O'Neil\\, Jr.",
        "item3.X-ABLabel:aunt or uncle",
      ]),
    );
    expect(apple.some((l) => l.startsWith("X-ANDROID-CUSTOM"))).toBe(false);
    const other = lines(card({ relatedNames, reader: "other" }));
    expect(other).toContain("item2.X-ABRELATEDNAMES:Pat Mockingham");
    expect(other).toContain("X-ANDROID-CUSTOM:vnd.android.cursor.item/relation;Pat Mockingham;0;mother-in-law");
  });

  it("keeps the bio out of the notes", () => {
    expect(card()).not.toContain("fishing");
  });

  it("escapes the names in the notes", () => {
    const out = lines(card({ source: { ...source, groupName: "Men; Tuesdays", churchName: "Grace, Inc." } }));
    expect(out).toContain("NOTE:Added from two42 on Dec 17\\, 2026\\nMen\\; Tuesdays at Grace\\, Inc.");
  });

  it("ends every line with CRLF", () => {
    expect(card()).toMatch(/^BEGIN:VCARD\r\n[\s\S]*END:VCARD\r\n$/);
    expect(card().replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });
});

describe("contactsReader", () => {
  it("takes Apple's form on an iPhone, iPad or Mac, and the standard one elsewhere", () => {
    expect(contactsReader("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("apple");
    expect(contactsReader("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("apple");
    expect(contactsReader("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("other");
    expect(contactsReader(null)).toBe("other");
  });

  it("takes Apple's form for the iPhone app's own requests", () => {
    expect(contactsReader("two42/42 CFNetwork/3826.500.131 Darwin/24.5.0")).toBe("apple");
    expect(contactsReader("okhttp/4.12.0")).toBe("other");
  });
});

describe("contact notes", () => {
  it("say when and where the contact came from", () => {
    expect(contactNote(source)).toBe("Added from two42 on Dec 17, 2026\nYoung Couples at Grace Fellowship");
  });

  it("name the church alone when the contact is saved outside a group", () => {
    const churchWide = { ...source, groupName: null };
    expect(contactNote(churchWide)).toBe("Added from two42 on Dec 17, 2026\nGrace Fellowship");
  });

  it("date the save on the church's calendar", () => {
    const lateEvening = new Date("2026-12-18T03:30:00Z");
    expect(churchDay(lateEvening, "America/Chicago")).toEqual({ year: 2026, month: 12, day: 17 });
    expect(churchDay(lateEvening, "UTC")).toEqual({ year: 2026, month: 12, day: 18 });
  });
});

describe("contactAnniversary", () => {
  it("counts a spouse listed without an account", () => {
    const listed = {
      ...household,
      members: [household.members[0]],
      family_members_list: [{ relationship: "spouse" as const }],
    };
    expect(contactAnniversary(person, listed)).toEqual({ year: 2010, month: 6, day: 12 });
  });
});

describe("contact notes without a church name", () => {
  it("keep the saved date alone rather than an empty line", () => {
    const none = { ...source, groupName: null, churchName: "" };
    expect(contactNote(none)).toBe("Added from two42 on Dec 17, 2026");
  });
});
