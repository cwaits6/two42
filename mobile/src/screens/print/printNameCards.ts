import { LAYOUT } from "@/shared/contactListPages";
import { nameCardPhotos } from "@/shared/nameCardPhotos";
import { CARDS_ACROSS, CARDS_DOWN, type NameCard } from "@/shared/nameCards";
import { CARD_LAYOUT, nameCardsHtml, type NameCardStyle } from "@/shared/nameCardsHtml";

import { sharePdf, withPrintPhotos, type Printed } from "./printPdf";

export const NAME_CARDS_FILE = "Name cards.pdf";
const PRINTED: Printed = { file: NAME_CARDS_FILE, folder: "name-cards", step: "name_cards", what: "Name cards" };
// About 200 dots per inch at the size each style prints them.
const PHOTO_WIDTH: Record<NameCardStyle, number> = { fold: 360, "both-sides": 480 };

// A point short of the page, so a sheet never spills onto a blank one.
const SHEET_HEIGHT = LAYOUT.pageHeight - 1;
const SIDE = (LAYOUT.pageWidth - CARDS_ACROSS * CARD_LAYOUT.cardWidth) / 2;
const TOP = Math.floor((SHEET_HEIGHT - CARDS_DOWN * CARD_LAYOUT.cardHeight) / 2);

// The phone's PDF maker shrinks a page to its content's width, so the sheet's width is fixed. The
// cards keep their A4 width, centred, so one PDF fits both papers; equal sides also put each name
// behind its face when the paper is flipped on its long edge.
const PAGE_CSS = `
@page { size: letter; margin: 0; }
html, body { margin: 0; padding: 0; }
.nc-sheet { width: ${LAYOUT.pageWidth}pt; height: ${SHEET_HEIGHT}pt; padding: ${TOP}pt ${SIDE}pt 0; overflow: hidden; }
`.trim();

/** The cards as one HTML document, with each photo that loaded embedded and initials for the rest. */
export async function nameCardsDocument(cards: readonly NameCard[], style: NameCardStyle): Promise<string> {
  const photos = await withPrintPhotos(PRINTED, PHOTO_WIDTH[style], (shrink) => nameCardPhotos(cards, shrink));
  const { css, body } = nameCardsHtml(cards, { style, photos });
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Name cards</title>` +
    `<style>${css}\n${PAGE_CSS}</style></head><body>${body}</body></html>`
  );
}

/** Makes the cards a PDF named "Name cards.pdf" and shares it, as sharePdf() does. */
export function printNameCards(cards: readonly NameCard[], style: NameCardStyle, onMade?: () => void): Promise<boolean> {
  return sharePdf(PRINTED, () => nameCardsDocument(cards, style), onMade);
}
