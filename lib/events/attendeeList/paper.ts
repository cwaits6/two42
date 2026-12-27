import { escapeHtml } from "@/lib/directory/print/contactListHtml";
import { ATTENDEE_LISTS } from "@/lib/events/attendees";
import { CANCELLED_LABEL } from "@/lib/events/cancelled";
import { countsLines } from "@/lib/events/headCounts";
import { waitingHeading } from "@/lib/events/spots";
import { displayName } from "@/lib/names";
import { formatEventDate, formatEventRange } from "@/lib/time/zone";
import type { HostRead, Listing } from "./list";

// The attendee list on paper. The server sends only what prints, because the paper lies at the
// door; the browser lays it out in fixed Letter pages, so a phone's browser prints the same ones.

export interface PaperEntry {
  /** On the waiting list only: the answer's number. */
  number: number | null;
  household: string | null;
  people: string[];
  /** The others coming and childcare. */
  lines: string[];
}

export interface PaperSection {
  heading: string;
  entries: PaperEntry[];
}

export interface PaperList {
  title: string;
  isCancelled: boolean;
  date: string;
  time: string;
  group: string;
  printed: string;
  lists: PaperSection[];
}

/** `printedOn` is today's date in the church's zone, in words. */
export function paperList(
  read: HostRead,
  listing: Listing,
  labels: ReadonlyMap<string, string>,
  printedOn: string,
): PaperList {
  const entriesOf = (list: Listing["entries"][number]["list"]): PaperEntry[] =>
    listing.entries
      .filter((entry) => entry.list === list)
      .map(({ number, familyId, people, counts }) => ({
        number,
        household: (familyId && labels.get(familyId)) || null,
        people: people.map(displayName),
        lines: counts ? countsLines(counts) : [],
      }));
  return {
    title: read.title,
    isCancelled: read.isCancelled,
    date: formatEventDate(read.start, read.timeZone),
    time: formatEventRange(read.start, read.end, read.timeZone),
    group: read.groupName,
    printed: `Printed ${printedOn}`,
    lists: [
      ...ATTENDEE_LISTS.filter(({ key }) => read.lists[key].count > 0).map(({ key, heading }) => ({
        heading: `${heading} · ${read.lists[key].count}`,
        entries: entriesOf(key),
      })),
      ...(read.waiting.size > 0 ? [{ heading: waitingHeading(read.waiting.size), entries: entriesOf("waiting") }] : []),
    ],
  };
}

/** Sizes in points; the CSS below draws with the same numbers. */
const L = {
  pageWidth: 612,
  pageHeight: 792,
  margin: 40,
  title: 18,
  titleLine: 23,
  printedWidth: 150,
  text: 12,
  line: 17,
  headerGap: 14,
  heading: 14,
  headingLine: 20,
  headingGap: 14,
  entryPad: 5,
  personLine: 19,
  box: 11,
  boxColumn: 22,
  numberColumn: 34,
} as const;

const CONTENT_WIDTH = L.pageWidth - 2 * L.margin;
const CONTENT_HEIGHT = L.pageHeight - 2 * L.margin;

/** A letter's width in ems: at least that of the bold letter in Helvetica, Arial and Roboto. */
function widthOf(char: string): number {
  const code = char.codePointAt(0)!;
  if (code >= 0x1f000) return 1.4;
  if (code >= 0xa0 || char === "W" || char === "@") return 1.05;
  if ("Mm%w".includes(char)) return 0.92;
  return (char >= "A" && char <= "Z") || char === "&" ? 0.82 : 0.63;
}

/** The lines a text takes, wrapped between words and inside a word too long for one line; never fewer than are drawn. */
function linesFor(text: string, width: number, fontSize: number): number {
  const room = width / fontSize;
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const widths = [...word].map(widthOf);
    const whole = widths.reduce((sum, w) => sum + w, 0);
    if (used > 0) {
      if (used + 0.3 + whole > room) {
        lines += 1;
        used = 0;
      } else used += 0.3;
    }
    for (const w of widths) {
      if (used > 0 && used + w > room) {
        lines += 1;
        used = 0;
      }
      used += w;
    }
  }
  return lines;
}

const titleText = (list: PaperList) => (list.isCancelled ? `${list.title} ${CANCELLED_LABEL}` : list.title);
const when = (list: PaperList) => `${list.date}, ${list.time}`;

function headerHeight(list: PaperList): number {
  const width = CONTENT_WIDTH - L.printedWidth;
  return (
    linesFor(titleText(list), width, L.title) * L.titleLine +
    (linesFor(when(list), width, L.text) + linesFor(list.group, width, L.text)) * L.line +
    L.headerGap
  );
}

const headingHeight = L.headingGap + L.headingLine;

function entryHeight(entry: PaperEntry): number {
  const width = CONTENT_WIDTH - (entry.number === null ? 0 : L.numberColumn);
  const text = [...(entry.household ? [entry.household] : []), ...entry.lines];
  return (
    2 * L.entryPad +
    text.reduce((sum, line) => sum + linesFor(line, width, L.text) * L.line, 0) +
    entry.people.reduce((sum, name) => {
      const lines = linesFor(name, width - L.boxColumn, L.text);
      return sum + L.personLine + (lines - 1) * L.line;
    }, 0)
  );
}

/** A household too tall for `first` points, then `rest`, as parts that fit: its name repeats, and its counts close the last one. */
function split(entry: PaperEntry, first: number, rest: number): PaperEntry[] {
  const parts: PaperEntry[] = [];
  let part: PaperEntry = { ...entry, people: [], lines: [] };
  const room = () => (parts.length === 0 ? first : rest);
  for (const person of entry.people) {
    const next = { ...part, people: [...part.people, person] };
    if (part.people.length > 0 && entryHeight(next) > room()) {
      parts.push(part);
      part = { ...part, people: [person] };
    } else part = next;
  }
  const last = { ...part, lines: entry.lines };
  if (part.people.length > 1 && entryHeight(last) > room()) {
    parts.push({ ...part, people: part.people.slice(0, -1) });
    return [...parts, { ...last, people: part.people.slice(-1) }];
  }
  return [...parts, last];
}

export interface PaperBlock {
  /** Above the first entry of a list only. */
  heading: string | null;
  entry: PaperEntry | null;
}

/**
 * The list packed into Letter pages. One list follows another on the same page. A person, a
 * household, and a heading with the first entry under it are never split, except a household too
 * tall for any page, which carries on over the next under its name.
 */
export function paperPages(list: PaperList): PaperBlock[][] {
  const pages: PaperBlock[][] = [[]];
  let left = CONTENT_HEIGHT - headerHeight(list);
  const place = (block: PaperBlock) => {
    const height = (block.heading === null ? 0 : headingHeight) + (block.entry ? entryHeight(block.entry) : 0);
    if (height > left) {
      pages.push([]);
      left = CONTENT_HEIGHT;
    }
    pages[pages.length - 1].push(block);
    left -= height;
  };
  for (const { heading, entries } of list.lists) {
    if (entries.length === 0) place({ heading, entry: null });
    entries.forEach((entry, i) => {
      const first = CONTENT_HEIGHT - (i === 0 ? headingHeight : 0);
      const parts = entryHeight(entry) > first ? split(entry, first, CONTENT_HEIGHT) : [entry];
      parts.forEach((part, n) => place({ heading: i === 0 && n === 0 ? heading : null, entry: part }));
    });
  }
  return pages;
}

// The page is a point short of the paper, so no browser adds an empty one after it.
const CSS = `
.al-page { box-sizing: border-box; width: ${L.pageWidth}pt; height: ${L.pageHeight - 1}pt; padding: ${L.margin}pt ${L.margin}pt ${L.margin - 1}pt; overflow: hidden; background: #fff; color: #000; font: ${L.text}pt/${L.line}pt "Helvetica Neue", Helvetica, Arial, sans-serif; letter-spacing: normal; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; break-after: page; page-break-after: always; }
.al-page:last-child { break-after: auto; page-break-after: auto; }
.al-page * { box-sizing: border-box; margin: 0; padding: 0; color: inherit; font-family: inherit; letter-spacing: inherit; overflow-wrap: anywhere; }
.al-header { display: flex; justify-content: space-between; padding-bottom: ${L.headerGap}pt; }
.al-event { flex: none; width: ${CONTENT_WIDTH - L.printedWidth}pt; }
.al-title { font-size: ${L.title}pt; line-height: ${L.titleLine}pt; font-weight: 700; }
.al-cancelled { padding: 1pt 4pt; border: 1pt solid #000; font-size: ${L.text}pt; font-weight: 400; white-space: nowrap; vertical-align: 2pt; line-height: 1; }
.al-printed { flex: none; width: ${L.printedWidth}pt; text-align: right; font-size: 10pt; line-height: ${L.titleLine}pt; }
.al-heading { height: ${headingHeight}pt; padding-top: ${L.headingGap}pt; font-size: ${L.heading}pt; line-height: ${L.headingLine}pt; font-weight: 700; }
.al-entry { position: relative; padding: ${L.entryPad - 0.5}pt 0 ${L.entryPad}pt; border-top: 0.5pt solid #777; break-inside: avoid; page-break-inside: avoid; }
.al-numbered { padding-left: ${L.numberColumn}pt; }
.al-number { position: absolute; left: 0; font-weight: 700; }
.al-household { font-weight: 700; }
.al-person { position: relative; padding: 1pt 0 1pt ${L.boxColumn}pt; }
.al-box { position: absolute; left: 0; top: ${(L.personLine - L.box) / 2}pt; width: ${L.box}pt; height: ${L.box}pt; border: 1pt solid #000; }
`.trim();

const paragraph = (className: string, text: string) => `<p class="${className}">${escapeHtml(text)}</p>`;

function headerHtml(list: PaperList): string {
  const cancelled = list.isCancelled ? ` <span class="al-cancelled">${CANCELLED_LABEL}</span>` : "";
  return (
    `<header class="al-header"><div class="al-event">` +
    `<h1 class="al-title">${escapeHtml(list.title)}${cancelled}</h1>` +
    paragraph("al-when", when(list)) +
    paragraph("al-group", list.group) +
    `</div>${paragraph("al-printed", list.printed)}</header>`
  );
}

function entryHtml({ number, household, people, lines }: PaperEntry): string {
  return (
    `<section class="al-entry${number === null ? "" : " al-numbered"}">` +
    (number === null ? "" : `<span class="al-number">${number}.</span>`) +
    (household ? paragraph("al-household", household) : "") +
    people.map((name) => `<p class="al-person"><span class="al-box"></span>${escapeHtml(name)}</p>`).join("") +
    lines.map((line) => paragraph("al-line", line)).join("") +
    `</section>`
  );
}

/** The pages as markup; every value a person typed is escaped. */
export function paperHtml(list: PaperList): { css: string; body: string } {
  const body = paperPages(list)
    .map(
      (blocks, i) =>
        `<div class="al-page">${i === 0 ? headerHtml(list) : ""}` +
        blocks
          .map(
            ({ heading, entry }) =>
              (heading === null ? "" : `<h2 class="al-heading">${escapeHtml(heading)}</h2>`) + (entry ? entryHtml(entry) : ""),
          )
          .join("") +
        `</div>`,
    )
    .join("");
  return { css: CSS, body };
}
