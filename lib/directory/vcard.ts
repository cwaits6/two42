import { displayName } from "@/lib/names";
import { householdPhoneLabel, resolveAddress, showsHouseholdPhone } from "@/components/directory/utils";
import {
  appleRelationLabel,
  contactAnniversary,
  contactNote,
  type ContactSource,
  type RelatedName,
} from "@/lib/directory/contactDetails";
import type { DirectoryProfile, FamilyDirectoryFull } from "@/lib/types";

/**
 * Which date form the reader's contacts app takes for a date without a year. Apple's Contacts
 * read only their own form, a placeholder year flagged X-APPLE-OMIT-YEAR, and show `--MM-DD`
 * as no date at all; Android's vCard import stores the value as written and shows `--MM-DD`
 * as a date without a year, but would show Apple's placeholder year.
 */
export type ContactsReader = "apple" | "other";

export function contactsReader(userAgent: string | null): ContactsReader {
  // An iPhone app's own requests name only Apple's network stack (`CFNetwork/… Darwin/…`), not the device.
  return userAgent && /iPhone|iPad|iPod|Macintosh|CFNetwork|Darwin/.test(userAgent) ? "apple" : "other";
}

export interface VCardInput {
  profile: DirectoryProfile;
  household: FamilyDirectoryFull | null;
  /** Base64 JPEG bytes of the photo, embedded so the card needs no link that later expires. */
  photoJpeg: string | null;
  source: ContactSource;
  /** The other people in the household the viewer can see, labelled from this person's side. */
  relatedNames: RelatedName[];
  reader: ContactsReader;
}

/** RFC 6350 3.4: backslash, comma, semicolon and line breaks are escaped in a text value. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** RFC 6350 3.2: lines longer than 75 octets continue on the next line after a space. */
export function foldLine(line: string): string {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const width = bytes.encode(char).length;
    const limit = out.length === 0 ? 75 : 74;
    if (size + width > limit) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += width;
  }
  out.push(current);
  return out.join("\r\n ");
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** A date property's parameters and value; a missing year takes the form `reader` reads. */
function dateValue(
  date: { year: number | null; month: number; day: number },
  reader: ContactsReader,
): { params: string; value: string } {
  if (date.year) return { params: "", value: `${pad(date.year, 4)}-${pad(date.month)}-${pad(date.day)}` };
  return reader === "apple"
    ? { params: ";X-APPLE-OMIT-YEAR=1604", value: `1604-${pad(date.month)}-${pad(date.day)}` }
    : { params: "", value: `--${pad(date.month)}-${pad(date.day)}` };
}

/** The person's directory entry as a vCard 3.0 file: only what the entry shows, as the viewer sees it. */
export function buildVCard({ profile: p, household, photoJpeg, source, relatedNames, reader }: VCardInput): string {
  const lines: string[] = ["BEGIN:VCARD", "VERSION:3.0"];
  let item = 0;
  const labelled = (property: string, value: string, label: string) => {
    item += 1;
    lines.push(`item${item}.${property}:${value}`, `item${item}.X-ABLabel:${escapeText(label)}`);
  };

  lines.push(`FN:${escapeText(displayName(p))}`);
  lines.push(
    `N:${[p.last_name, p.first_name, "", "", p.suffix?.trim()].map((part) => escapeText(part ?? "")).join(";")}`,
  );
  // Both Apple's and Android's importers read these as the phonetic name.
  if (p.phonetic_first_name) lines.push(`X-PHONETIC-FIRST-NAME:${escapeText(p.phonetic_first_name)}`);
  if (p.phonetic_last_name) lines.push(`X-PHONETIC-LAST-NAME:${escapeText(p.phonetic_last_name)}`);
  const preferred = p.preferred_name?.trim();
  if (preferred && preferred !== p.first_name) lines.push(`NICKNAME:${escapeText(preferred)}`);
  if (photoJpeg) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${photoJpeg}`);

  if (p.phone_mobile) lines.push(`TEL;TYPE=CELL:${escapeText(p.phone_mobile)}`);
  if (p.phone_home) lines.push(`TEL;TYPE=HOME:${escapeText(p.phone_home)}`);
  if (household?.phone_home && showsHouseholdPhone(p, household)) {
    const label = householdPhoneLabel(household);
    if (label === "home") lines.push(`TEL;TYPE=HOME:${escapeText(household.phone_home)}`);
    else labelled("TEL;TYPE=VOICE", escapeText(household.phone_home), label);
  }
  if (p.phone_work) lines.push(`TEL;TYPE=WORK:${escapeText(p.phone_work)}`);

  if (p.email) lines.push(`EMAIL;TYPE=INTERNET:${escapeText(p.email)}`);
  if (p.work_email) lines.push(`EMAIL;TYPE=INTERNET;TYPE=WORK:${escapeText(p.work_email)}`);

  const address = resolveAddress(p, household);
  if (address) {
    const street = [address.line1, address.line2].filter(Boolean).join("\n");
    // ADR: PO box; extended; street; city; region; postal code; country.
    const parts = ["", "", street, address.city ?? "", address.state ?? "", address.postal ?? "", ""];
    lines.push(`ADR;TYPE=HOME:${parts.map(escapeText).join(";")}`);
  }

  if (p.birth_month && p.birth_day) {
    const { params, value } = dateValue({ year: p.birth_year, month: p.birth_month, day: p.birth_day }, reader);
    lines.push(`BDAY${params}:${value}`);
  }

  const anniversary = contactAnniversary(p, household);
  if (anniversary) {
    const { params, value } = dateValue(anniversary, reader);
    // Android's importer reads ANNIVERSARY as an anniversary event, so a second row of its own would
    // save it twice; Apple reads only its labelled date.
    if (reader === "apple") labelled(`X-ABDATE${params}`, value, "_$!<Anniversary>!$_");
    else lines.push(`ANNIVERSARY:${value}`);
  }

  for (const { name, label } of relatedNames) {
    // Apple writes its own relation labels in this form, and a label it has none for as written.
    const apple = appleRelationLabel(label);
    labelled("X-ABRELATEDNAMES", escapeText(name), apple ? `_$!<${apple[0].toUpperCase()}${apple.slice(1)}>!$_` : label);
    if (reader === "other") {
      // Android's importer reads a related name only as its own row; type 0 keeps the label as written.
      lines.push(`X-ANDROID-CUSTOM:vnd.android.cursor.item/relation;${escapeText(name)};0;${escapeText(label)}`);
    }
  }

  if (p.website_url?.startsWith("https://")) {
    if (p.website_kind === "business") lines.push(`URL;TYPE=WORK:${escapeText(p.website_url)}`);
    else labelled("URL", escapeText(p.website_url), "_$!<HomePage>!$_");
  }

  // The link was built on the server from the username. Apple reads its own social profile form;
  // every importer reads the URL, labelled with the service.
  for (const social of p.social_profiles ?? []) {
    const service = social.name.replace(/[^A-Za-z]/g, "");
    const user = social.username.replace(/[^A-Za-z0-9._-]/g, "");
    lines.push(`X-SOCIALPROFILE;TYPE=${service};X-USER=${user}:${escapeText(social.url)}`);
    labelled("URL", escapeText(social.url), social.name);
  }

  if (p.occupation) lines.push(`TITLE:${escapeText(p.occupation)}`);
  if (p.employer) lines.push(`ORG:${escapeText(p.employer)}`);

  lines.push(`NOTE:${escapeText(contactNote(source))}`);
  lines.push("END:VCARD");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
