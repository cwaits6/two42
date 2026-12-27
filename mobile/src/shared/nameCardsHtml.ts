// Copied from lib/directory/print/nameCardsHtml.ts in the web app; keep the two in step.
// The name cards' sheets as one HTML document, for the browser to print. Pure.
import { escapeHtml } from "./contactListHtml";
import { embeddedPhoto, type LoadedPhotos } from "./contactListPages";
import {
  CARDS_ACROSS,
  CARDS_DOWN,
  mirrored,
  nameCardSheets,
  type NameCard,
  type NameCardSheet,
} from "./nameCards";

export type NameCardStyle = "fold" | "both-sides";

/**
 * Sizes in points. The page can't know which paper the print dialog chose, so the columns share the
 * printable width and the rows are as tall as four can be on Letter, the shorter of the two papers.
 */
export const CARD_LAYOUT = {
  margin: 18,
  /** Room for the outer cut lines, which are drawn centred on the cards' edges. */
  sheetPad: 2,
  cardHeight: 187.2,
  /** On A4, the narrower paper. */
  cardWidth: 277,
  textPad: 9,
  photo: { fold: 126, "both-sides": 171 },
  name: { fold: 22, "both-sides": 32 },
  groups: { fold: 10, "both-sides": 12 },
} as const;

const L = CARD_LAYOUT;
const LINE_HEIGHT = 1.2;
const GROUPS_GAP = 6;
const SMALLEST = 5;

export const NAME_CARDS_CSS = `
@page { size: portrait; margin: ${L.margin}pt; }
.nc-sheet { box-sizing: border-box; padding: ${L.sheetPad}pt; background: white; color: black; font-family: -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; line-height: ${LINE_HEIGHT}; break-inside: avoid; page-break-inside: avoid; break-after: page; page-break-after: always; }
.nc-sheet:last-child { break-after: auto; page-break-after: auto; }
.nc-sheet * { box-sizing: border-box; margin: 0; font-family: inherit; }
.nc-grid { position: relative; display: grid; grid-template-columns: repeat(${CARDS_ACROSS}, ${100 / CARDS_ACROSS}%); grid-template-rows: repeat(${CARDS_DOWN}, ${L.cardHeight}pt); }
.nc-card { display: flex; min-width: 0; }
.nc-half { flex: none; width: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.nc-fold .nc-half { width: 50%; }
.nc-text { padding: ${L.textPad}pt; }
.nc-text p { max-width: 100%; overflow-wrap: anywhere; }
.nc-name { font-weight: 700; }
.nc-groups { margin-top: ${GROUPS_GAP}pt !important; }
.nc-photo { display: flex; flex: none; align-items: center; justify-content: center; border: 0.5pt solid black; border-radius: 4pt; object-fit: cover; font-weight: 700; }
.nc-fold .nc-photo { width: ${L.photo.fold}pt; height: ${L.photo.fold}pt; font-size: 44pt; }
.nc-both-sides .nc-photo { width: ${L.photo["both-sides"]}pt; height: ${L.photo["both-sides"]}pt; font-size: 60pt; }
.nc-lines { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; }
.nc-lines line { stroke: black; stroke-width: 1; }
.nc-lines .nc-cut { stroke-dasharray: 14 7; }
.nc-lines .nc-fold-line { stroke-dasharray: 3 4; }
`.trim();

/** The width of a text in ems, on the wide side, so an estimated line is never shorter than a drawn one. */
function ems(text: string): number {
  let sum = 0;
  for (const char of text) {
    if (char === "W" || char.codePointAt(0)! >= 0x2e80) sum += 1.05;
    else if ("MmQOG@%w".includes(char)) sum += 0.9;
    else sum += char >= "A" && char <= "Z" ? 0.76 : 0.62;
  }
  return sum;
}

function linesAt(text: string, size: number, width: number): number {
  const room = width / size;
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const wide = ems(word);
    if (used > 0 && used + 0.3 + wide > room) {
      lines += 1;
      used = 0;
    }
    used += (used > 0 ? 0.3 : 0) + wide;
    // A word wider than the line is broken wherever the line ends.
    while (used > room) {
      lines += 1;
      used -= room;
    }
  }
  return lines;
}

/** The largest sizes at which the whole name and every group name fit the half they are on. */
export function textSizes(card: NameCard, style: NameCardStyle): { name: number; groups: number } {
  const width = (style === "fold" ? L.cardWidth / 2 : L.cardWidth) - 2 * L.textPad;
  const height = L.cardHeight - 2 * L.textPad;
  const groupNames = card.groups.join(", ");
  const longestWord = Math.max(...card.name.split(/\s+/).map(ems));
  // Below 12pt a very long word breaks across lines instead of shrinking further.
  const widest = Math.max(12, Math.min(L.name[style], width / longestWord));
  let sizes = { name: widest, groups: L.groups[style] as number };
  for (let scale = 1; scale > 0.2; scale -= 0.05) {
    sizes = { name: Math.max(SMALLEST, widest * scale), groups: Math.max(SMALLEST, L.groups[style] * scale) };
    const nameHeight = linesAt(card.name, sizes.name, width) * sizes.name * LINE_HEIGHT;
    const groupsHeight = groupNames ? GROUPS_GAP + linesAt(groupNames, sizes.groups, width) * sizes.groups * LINE_HEIGHT : 0;
    if (nameHeight + groupsHeight <= height) break;
  }
  return { name: Math.floor(sizes.name * 10) / 10, groups: Math.floor(sizes.groups * 10) / 10 };
}

function photoHalf(card: NameCard, photos: LoadedPhotos): string {
  const photo = embeddedPhoto(photos, card.photo);
  return (
    `<div class="nc-half">` +
    (photo ? `<img class="nc-photo" alt="" src="${photo}">` : `<span class="nc-photo">${escapeHtml(card.initials)}</span>`) +
    `</div>`
  );
}

function nameHalf(card: NameCard, style: NameCardStyle): string {
  const sizes = textSizes(card, style);
  return (
    `<div class="nc-half nc-text"><p class="nc-name" style="font-size:${sizes.name}pt">${escapeHtml(card.name)}</p>` +
    (card.groups.length
      ? `<p class="nc-groups" style="font-size:${sizes.groups}pt">${escapeHtml(card.groups.join(", "))}</p>`
      : "") +
    `</div>`
  );
}

const line = (name: string, x1: number, y1: number, x2: number, y2: number) =>
  `<line class="${name}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%"/>`;

// Drawn as shapes: a browser picks a CSS border's dash length itself, and a border would take room
// from the cards at the edges of the sheet.
function lines(sheet: NameCardSheet, folds: boolean): string {
  const wide = 100 / CARDS_ACROSS;
  const tall = 100 / CARDS_DOWN;
  const down = Array.from({ length: CARDS_ACROSS + 1 }, (_, i) => line("nc-cut", i * wide, 0, i * wide, 100));
  const across = Array.from({ length: CARDS_DOWN + 1 }, (_, i) => line("nc-cut", 0, i * tall, 100, i * tall));
  const fold = sheet.map((card, slot) => {
    if (!card || !folds) return "";
    const x = ((slot % CARDS_ACROSS) + 0.5) * wide;
    const y = Math.floor(slot / CARDS_ACROSS) * tall;
    return line("nc-fold-line", x, y, x, y + tall);
  });
  return `<svg class="nc-lines" aria-hidden="true">${[...down, ...across, ...fold].join("")}</svg>`;
}

function sheetHtml(sheet: NameCardSheet, style: NameCardStyle, draw: (card: NameCard) => string, overlay: string): string {
  const cards = sheet.map((card) => `<div class="nc-card">${card ? draw(card) : ""}</div>`).join("");
  return `<section class="nc-sheet nc-${style}"><div class="nc-grid">${cards}${overlay}</div></section>`;
}

/**
 * `photos` maps a photo's link to the JPEG the device made of it, as a data URI; a link with none
 * there prints as initials. Printed on both sides, each sheet of photos is followed by its names;
 * only the photos have cut lines, as a printer never lines up two sets exactly.
 */
export function nameCardsHtml(
  cards: readonly NameCard[],
  { style, photos }: { style: NameCardStyle; photos: LoadedPhotos },
): { css: string; body: string; document: string } {
  const body = nameCardSheets(cards)
    .map((sheet) =>
      style === "fold"
        ? sheetHtml(sheet, style, (card) => photoHalf(card, photos) + nameHalf(card, style), lines(sheet, true))
        : sheetHtml(sheet, style, (card) => photoHalf(card, photos), lines(sheet, false)) +
          sheetHtml(mirrored(sheet), style, (card) => nameHalf(card, style), ""),
    )
    .join("");
  const document =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Name cards</title>` +
    `<style>html, body { margin: 0; padding: 0; } ${NAME_CARDS_CSS}</style></head><body>${body}</body></html>`;
  return { css: NAME_CARDS_CSS, body, document };
}
