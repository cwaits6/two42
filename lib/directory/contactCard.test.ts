import { describe, expect, it } from "vitest";
import { acceptedPhoto, MAX_PHOTO_BYTES, personCard } from "@/lib/directory/contactCard";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

const jpeg = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
};

describe("acceptedPhoto", () => {
  it("keeps a JPEG up to the stored size and drops anything else", () => {
    expect(acceptedPhoto(jpeg(6))).toBe(Buffer.from(jpeg(6)).toString("base64"));
    expect(acceptedPhoto(jpeg(MAX_PHOTO_BYTES))).not.toBeNull();
    expect(acceptedPhoto(jpeg(MAX_PHOTO_BYTES + 1))).toBeNull();
    expect(acceptedPhoto(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe("personCard", () => {
  const member = (id: string, first_name: string, relationship: string) => ({
    id,
    first_name,
    last_name: "Mockingham",
    preferred_name: null,
    suffix: null,
    relationship,
  });
  const profile = {
    id: "p1",
    first_name: "Henry",
    last_name: "Mockingham",
    relationship: "primary",
    family_id: "f1",
  } as unknown as DirectoryProfile;
  const household = {
    id: "f1",
    members: [member("p1", "Henry", "primary"), member("p2", "Harriet", "spouse")],
    family_members_list: [{ ...member("fm1", "Jack", "child"), claimed_profile_id: null }],
  } as unknown as FamilyDirectoryFull;

  it("labels the household by gender and names the source in the notes", () => {
    const card = personCard({
      profile,
      household,
      genders: new Map([["p2", "female"]]),
      photoJpeg: null,
      source: { savedOn: { year: 2026, month: 12, day: 17 }, groupName: "Young Couples", churchName: "Grace Fellowship" },
      reader: "apple",
    }).replace(/\r\n /g, "");
    expect(card).toContain("item1.X-ABRELATEDNAMES:Harriet Mockingham\r\nitem1.X-ABLabel:_$!<Wife>!$_");
    expect(card).toContain("X-ABRELATEDNAMES:Jack Mockingham");
    expect(card).toContain("NOTE:Added from two42 on Dec 17\\, 2026\\nYoung Couples at Grace Fellowship");
    expect(card).not.toMatch(/member since/i);
  });
});
