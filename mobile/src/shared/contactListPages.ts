// Copied from lib/directory/print/contactListPages.ts in the web app; keep the two in step.
// Packs the contact list into letter pages. Neither the phone's PDF maker nor every browser can
// number pages or repeat a header, so the pages are laid out here and each is printed whole.
// Pure, and copied to mobile/src/shared/contactListPages.ts.
import type { ContactList, ContactListEntry } from "./contactList";

export interface ContactListPage {
  number: number;
  of: number;
  entries: ContactListEntry[];
}

/** Sizes in points; contactListHtml.ts draws with the same numbers. */
export const LAYOUT = {
  pageWidth: 612,
  pageHeight: 792,
  margin: 36,
  headerLine: 14,
  headerGap: 12,
  footer: 22,
  titleLine: 18,
  line: 13,
  photoRow: 34,
  householdPhoto: 64,
  entryGap: 13,
  nameWidth: 135,
  phoneWidth: 88,
  birthdayWidth: 78,
  photoColumn: 74,
  fontSize: 9.5,
} as const;

const CONTENT_WIDTH = LAYOUT.pageWidth - 2 * LAYOUT.margin;
// Wider than the average letter in the list's font, so a counted line is never shorter than a drawn one.
const CHAR_WIDTH = LAYOUT.fontSize * 0.62;

const linesFor = (text: string | null, width: number) =>
  text ? Math.max(1, Math.ceil(text.length / Math.floor(width / CHAR_WIDTH))) : 0;

/** The header's lines: the church, the groups, the date. */
export function headerLines(list: ContactList): string[] {
  return [list.churchName, list.groups.join(", "), `Printed ${list.printedOn}`].filter(Boolean);
}

function headerHeight(list: ContactList): number {
  const lines = headerLines(list).reduce((sum, line) => sum + linesFor(line, CONTENT_WIDTH), 0);
  // The column names sit on one more line under the header.
  return lines * LAYOUT.headerLine + LAYOUT.headerGap + LAYOUT.line;
}

const EMBEDDED_JPEG = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

export type LoadedPhotos = Readonly<Record<string, string>>;

/** The photo made for this list, or none: only a JPEG the device embedded itself is ever a source. */
export function embeddedPhoto(photos: LoadedPhotos, link: string | null): string | null {
  const data = link ? photos[link] : undefined;
  return data && EMBEDDED_JPEG.test(data) ? data : null;
}

/** An entry's height, never less than it is drawn at. */
export function entryHeight(entry: ContactListEntry, withPhotos: boolean, photos: LoadedPhotos = {}): number {
  const shared = withPhotos && embeddedPhoto(photos, entry.householdPhoto) !== null;
  const ownPhotos = withPhotos && !shared;
  const textWidth = CONTENT_WIDTH - (withPhotos ? LAYOUT.photoColumn : 0);
  const emailWidth = textWidth - LAYOUT.nameWidth - LAYOUT.phoneWidth - LAYOUT.birthdayWidth;
  let height: number = LAYOUT.titleLine;
  for (const person of entry.people) {
    const lines = Math.max(1, linesFor(person.name, LAYOUT.nameWidth), linesFor(person.email, emailWidth));
    height += Math.max(lines * LAYOUT.line, ownPhotos ? LAYOUT.photoRow : 0);
  }
  height += linesFor(entry.alsoListed.join(", "), textWidth) * LAYOUT.line;
  for (const detail of [entry.homePhone, entry.address, entry.anniversary]) {
    height += linesFor(detail && `Anniversary ${detail}`, textWidth) * LAYOUT.line;
  }
  if (shared) height = Math.max(height, LAYOUT.titleLine + LAYOUT.householdPhoto);
  return height + LAYOUT.entryGap;
}

/**
 * Whole entries on each page, in order, so a page break never splits a household. An entry taller
 * than a page gets a page of its own. An empty list has no pages. `photos` are the ones that loaded: a
 * household whose photo did not is drawn, and counted, with each person's own.
 */
export function contactListPages(
  list: ContactList,
  { withPhotos, photos = {} }: { withPhotos: boolean; photos?: LoadedPhotos },
): ContactListPage[] {
  const room = LAYOUT.pageHeight - 2 * LAYOUT.margin - headerHeight(list) - LAYOUT.footer;
  const pages: ContactListEntry[][] = [];
  let used = 0;
  for (const entry of list.entries) {
    const height = entryHeight(entry, withPhotos, photos);
    if (pages.length === 0 || used + height > room) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(entry);
    used += height;
  }
  return pages.map((entries, i) => ({ number: i + 1, of: pages.length, entries }));
}
