import { contactRelatedNames, type ContactGender, type ContactSource } from "@/lib/directory/contactDetails";
import { displayName } from "@/lib/names";
import { buildVCard, type ContactsReader } from "@/lib/directory/vcard";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

/** What a contact card reads of a person's directory entry. */
export const CARD_PROFILE_COLUMNS =
  "id, first_name, last_name, preferred_name, suffix, avatar_url, relationship, family_id, email, phone_mobile, phone_home, phone_work, address_line1, address_line2, city, state, postal_code, birth_month, birth_day, birth_year, occupation, employer, phonetic_first_name, phonetic_last_name, work_email, website_url, website_kind, social_profiles";

/** What a contact card reads of the person's household. */
export const CARD_HOUSEHOLD_COLUMNS =
  "id, family_name, phone_home, phone_profile_id, address_line1, address_line2, city, state, postal_code, anniversary_month, anniversary_day, anniversary_year, members, family_members_list";

// The largest photo any avatar is stored at: the church-records photo copy keeps a JPEG up to this
// size (supabase/functions/_shared/rock-copy.ts). Anything larger is left out of the card.
export const MAX_PHOTO_BYTES = 512 * 1024;

/** The photo as base64, when it is a JPEG no larger than any stored avatar; otherwise none. */
export function acceptedPhoto(bytes: Uint8Array): string | null {
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isJpeg || bytes.length > MAX_PHOTO_BYTES) return null;
  return Buffer.from(bytes).toString("base64");
}

export interface PersonCardInput {
  profile: DirectoryProfile;
  household: FamilyDirectoryFull | null;
  /** Gender of the other people with an account in the household, for the related names' labels. */
  genders: ReadonlyMap<string, ContactGender>;
  photoJpeg: string | null;
  source: ContactSource;
  reader: ContactsReader;
}

/** One person's contact card. A single save and a group save both make every card here. */
export function personCard({ profile, household, genders, photoJpeg, source, reader }: PersonCardInput): string {
  return buildVCard({
    profile,
    household,
    photoJpeg,
    source,
    relatedNames: contactRelatedNames(profile, household, (memberId) => genders.get(memberId) ?? null, displayName),
    reader,
  });
}
