import { displayName } from "@/lib/names";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

import { householdPhoneLabel, resolveAddress, showsHouseholdPhone } from "./utils";

export type VCardPhoto = { jpeg: string } | { uri: string };

export interface VCardOptions {
  photo?: VCardPhoto | null;
  /**
   * Apple Contacts reads a date without a year only through its own
   * X-APPLE-OMIT-YEAR parameter, and an anniversary only as a labelled X-ABDATE.
   */
  apple: boolean;
}

/** vCard 3.0 text escaping (RFC 2426 section 4). */
function esc(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Folds a content line at 75 octets, as RFC 2426 requires; base64 photos run far longer. */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Never split a multi-byte character.
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
    limit = 74;
  }
  return parts.join("\r\n ");
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** Whether the household's anniversary is this person's: it shows only for a couple. */
function anniversaryOf(profile: DirectoryProfile, family: FamilyDirectoryFull | null) {
  if (!family?.anniversary_month || !family.anniversary_day) return null;
  if (profile.relationship !== "primary" && profile.relationship !== "spouse") return null;
  const hasSpouse =
    family.members.some((m) => m.relationship === "spouse") ||
    family.family_members_list.some((fm) => fm.relationship === "spouse");
  if (!hasSpouse) return null;
  return { year: family.anniversary_year, month: family.anniversary_month, day: family.anniversary_day };
}

/**
 * One person's contact card: every detail their directory entry shows, with
 * the household's phone and address where the entry shows those in place of
 * their own.
 */
export function buildVCard(
  profile: DirectoryProfile,
  family: FamilyDirectoryFull | null,
  { photo, apple }: VCardOptions,
): string {
  const lines: string[] = ["BEGIN:VCARD", "VERSION:3.0"];
  let item = 0;
  const labelled = (line: string, label: string) => {
    item += 1;
    lines.push(`item${item}.${line}`, `item${item}.X-ABLabel:${esc(label)}`);
  };

  lines.push(
    `N:${esc(profile.last_name ?? "")};${esc(profile.first_name ?? "")};;;${esc(profile.suffix?.trim() ?? "")}`,
    `FN:${esc(displayName(profile))}`,
  );
  const preferred = profile.preferred_name?.trim();
  if (preferred && preferred !== profile.first_name) lines.push(`NICKNAME:${esc(preferred)}`);
  if (profile.employer) lines.push(`ORG:${esc(profile.employer)}`);
  if (profile.occupation) lines.push(`TITLE:${esc(profile.occupation)}`);

  if (photo && "jpeg" in photo) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${photo.jpeg}`);
  else if (photo) lines.push(`PHOTO;VALUE=uri:${photo.uri}`);

  if (profile.phone_mobile) lines.push(`TEL;TYPE=CELL:${esc(profile.phone_mobile)}`);
  if (profile.phone_home) lines.push(`TEL;TYPE=HOME:${esc(profile.phone_home)}`);
  if (family?.phone_home && showsHouseholdPhone(profile, family)) {
    const label = householdPhoneLabel(family);
    if (label === "home") lines.push(`TEL;TYPE=HOME:${esc(family.phone_home)}`);
    else labelled(`TEL;TYPE=VOICE:${esc(family.phone_home)}`, label);
  }
  if (profile.phone_work) lines.push(`TEL;TYPE=WORK:${esc(profile.phone_work)}`);

  if (profile.email) lines.push(`EMAIL;TYPE=INTERNET:${esc(profile.email)}`);

  const address = resolveAddress(profile, family);
  if (address) {
    const street = [address.line1, address.line2].filter(Boolean).join("\n");
    lines.push(
      `ADR;TYPE=HOME:;;${esc(street)};${esc(address.city ?? "")};${esc(address.state ?? "")};${esc(address.postal ?? "")};`,
    );
  }

  if (profile.birth_month && profile.birth_day) {
    const monthDay = `${pad(profile.birth_month)}-${pad(profile.birth_day)}`;
    if (profile.birth_year) lines.push(`BDAY:${pad(profile.birth_year, 4)}-${monthDay}`);
    else if (apple) lines.push(`BDAY;X-APPLE-OMIT-YEAR=1604:1604-${monthDay}`);
    else lines.push(`BDAY:--${monthDay}`);
  }

  const anniversary = anniversaryOf(profile, family);
  if (anniversary) {
    const monthDay = `${pad(anniversary.month)}-${pad(anniversary.day)}`;
    if (apple) {
      labelled(
        anniversary.year
          ? `X-ABDATE:${pad(anniversary.year, 4)}-${monthDay}`
          : `X-ABDATE;X-APPLE-OMIT-YEAR=1604:1604-${monthDay}`,
        "_$!<Anniversary>!$_",
      );
    } else {
      const value = `${anniversary.year ? pad(anniversary.year, 4) : "-"}-${monthDay}`;
      // Android's importer reads a dated event only as its own custom row; type 1 is an anniversary.
      lines.push(`X-ANNIVERSARY:${value}`, `X-ANDROID-CUSTOM:vnd.android.cursor.item/contact_event;${value};1`);
    }
  }

  if (profile.bio) lines.push(`NOTE:${esc(profile.bio)}`);

  lines.push("END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Apple devices import with Apple Contacts, which needs its own date forms. */
export function isAppleClient(userAgent: string | null): boolean {
  return !!userAgent && /iPhone|iPad|iPod|Macintosh/.test(userAgent);
}
