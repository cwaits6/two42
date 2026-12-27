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
  columnPad: 6,
  phoneWidth: 88,
  birthdayWidth: 78,
  photoColumn: 74,
  fontSize: 9.5,
} as const;

/** The space above the text of a row drawn beside a person's own photo, so one line sits level with the photo. */
export const OWN_PHOTO_ROW_PAD = (LAYOUT.photoRow - LAYOUT.line) / 2 - 1;

const CONTENT_WIDTH = LAYOUT.pageWidth - 2 * LAYOUT.margin;
// Wider than the average letter in the list's font, so a counted line is never shorter than a drawn one.
const CHAR_WIDTH = LAYOUT.fontSize * 0.62;

/** A character's width in average letters; the wide ones count for more, so a name of them is not undercounted. */
function widthOf(char: string): number {
  if (char === "W" || char.codePointAt(0)! >= 0x2e80) return 1.7;
  if ("Mm@%".includes(char)) return 1.5;
  if (char === "w") return 1.3;
  return char >= "A" && char <= "Z" ? 1.2 : 1;
}

/** The lines a text takes at this width, wrapped between words as the page wraps it. */
function linesFor(text: string | null, width: number): number {
  if (!text) return 0;
  const room = width / CHAR_WIDTH;
  let lines = 1;
  let column = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const chars = [...word];
    if (column > 0) {
      if (column + 1 + chars.reduce((sum, char) => sum + widthOf(char), 0) > room) {
        lines += 1;
        column = 0;
      } else {
        column += 1;
      }
    }
    // A word wider than the line is broken wherever the line ends.
    for (const char of chars) {
      if (column > 0 && column + widthOf(char) > room) {
        lines += 1;
        column = 0;
      }
      column += widthOf(char);
    }
  }
  return lines;
}

/** The header's lines: the church, the groups, the date. */
export function headerLines(list: ContactList): string[] {
  return [list.churchName, list.groups.join(", "), `Printed ${list.printedOn}`].filter(Boolean);
}

/** The header's height with its line of column names, as contactListHtml.ts draws it. */
export function headerHeight(list: ContactList): number {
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
    const lines = Math.max(1, linesFor(person.name, LAYOUT.nameWidth - LAYOUT.columnPad), linesFor(person.email, emailWidth - LAYOUT.columnPad));
    height += ownPhotos ? Math.max(LAYOUT.photoRow, OWN_PHOTO_ROW_PAD + lines * LAYOUT.line) : lines * LAYOUT.line;
  }
  height += linesFor(entry.alsoListed.join(", "), textWidth) * LAYOUT.line;
  for (const detail of [entry.homePhone, entry.address, entry.anniversary]) {
    height += linesFor(detail && `Anniversary ${detail}`, textWidth) * LAYOUT.line;
  }
  if (shared) height = Math.max(height, LAYOUT.titleLine + LAYOUT.householdPhoto);
  return height + LAYOUT.entryGap;
}

/** The room under the header and above the footer for a page's entries. */
export function pageRoom(list: ContactList): number {
  return LAYOUT.pageHeight - 2 * LAYOUT.margin - headerHeight(list) - LAYOUT.footer;
}

/**
 * An entry too tall for one page, as parts that each fit: the title repeats on every part, the break
 * falls between people, and the household's own lines close the last part. Nothing is left off.
 */
function splitEntry(entry: ContactListEntry, room: number, withPhotos: boolean, photos: LoadedPhotos): ContactListEntry[] {
  const empty: ContactListEntry = { ...entry, people: [], alsoListed: [], homePhone: null, address: null, anniversary: null };
  const steps: ((part: ContactListEntry) => ContactListEntry)[] = [
    ...entry.people.map((person) => (part: ContactListEntry) => ({ ...part, people: [...part.people, person] })),
    ...entry.alsoListed.map((name) => (part: ContactListEntry) => ({ ...part, alsoListed: [...part.alsoListed, name] })),
    (part) => ({ ...part, homePhone: entry.homePhone, address: entry.address, anniversary: entry.anniversary }),
  ];
  const parts: ContactListEntry[] = [];
  let part = empty;
  let filled = false;
  for (const step of steps) {
    const next = step(part);
    if (filled && entryHeight(next, withPhotos, photos) > room) {
      parts.push(part);
      part = step(empty);
    } else {
      part = next;
    }
    filled = true;
  }
  parts.push(part);
  return parts;
}

/**
 * Whole entries on each page, in order, so a page break never splits a household. The one entry
 * that is split is a household taller than a page: it starts a page and carries on over the next,
 * so every person on it still prints. An empty list has no pages. `photos` are the ones that
 * loaded: a household whose photo did not is drawn, and counted, with each person's own.
 */
export function contactListPages(
  list: ContactList,
  { withPhotos, photos = {} }: { withPhotos: boolean; photos?: LoadedPhotos },
): ContactListPage[] {
  const room = pageRoom(list);
  const pages: ContactListEntry[][] = [];
  let used = 0;
  for (const entry of list.entries) {
    const whole = entryHeight(entry, withPhotos, photos) <= room;
    for (const part of whole ? [entry] : splitEntry(entry, room, withPhotos, photos)) {
      const height = entryHeight(part, withPhotos, photos);
      if (pages.length === 0 || used + height > room) {
        pages.push([]);
        used = 0;
      }
      pages[pages.length - 1].push(part);
      used += height;
    }
  }
  return pages.map((entries, i) => ({ number: i + 1, of: pages.length, entries }));
}
