import { describe, expect, it } from "vitest";
import type { NameCard } from "./nameCards";
import { CARD_LAYOUT, nameCardsHtml, textSizes } from "./nameCardsHtml";

const JPEG = "data:image/jpeg;base64,/9j/4AAQ";
const card = (name: string, extra: Partial<NameCard> = {}): NameCard => ({ name, initials: "AB", photo: null, groups: [], ...extra });
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(`Person ${i + 1}`));
const count = (html: string, part: string) => html.split(part).length - 1;
const sheets = (body: string) => body.split("<section").slice(1);
/** Each line of a kind as [x1, y1, x2, y2], in percent of the grid. */
const linesOf = (sheet: string, name: string) =>
  [...sheet.matchAll(/<line class="([^"]*)" x1="([\d.]+)%" y1="([\d.]+)%" x2="([\d.]+)%" y2="([\d.]+)%"\/>/g)]
    .filter((match) => match[1] === name)
    .map((match) => match.slice(2).map(Number));

describe("nameCardsHtml", () => {
  it("folds eight cards to a sheet, with cut lines between and around them and a fold line on each", () => {
    const [sheet, ...rest] = sheets(nameCardsHtml(cards(8), { style: "fold", photos: {} }).body);
    expect(rest).toEqual([]);
    expect(count(sheet, 'class="nc-card"')).toBe(8);
    expect(count(sheet, 'class="nc-cut"')).toBe(3 + 5);
    expect(count(sheet, 'class="nc-fold-line"')).toBe(8);
  });

  it("runs the cut lines along the cards' edges, the full length of the sheet", () => {
    const [folded] = sheets(nameCardsHtml(cards(8), { style: "fold", photos: {} }).body);
    const [front] = sheets(nameCardsHtml(cards(8), { style: "both-sides", photos: {} }).body);
    for (const sheet of [folded, front]) {
      expect(linesOf(sheet, "nc-cut")).toEqual([
        ...[0, 50, 100].map((x) => [x, 0, x, 100]),
        ...[0, 25, 50, 75, 100].map((y) => [0, y, 100, y]),
      ]);
    }
  });

  it("runs each fold line down the middle of its own card", () => {
    const [full, last] = sheets(nameCardsHtml(cards(10), { style: "fold", photos: {} }).body);
    const row = (top: number) => [25, 75].map((x) => [x, top, x, top + 25]);
    expect(linesOf(full, "nc-fold-line")).toEqual([0, 25, 50, 75].flatMap(row));
    expect(linesOf(last, "nc-fold-line")).toEqual(row(0));
  });

  it("draws the fold line in shorter dashes than the cut lines", () => {
    const { css } = nameCardsHtml(cards(1), { style: "fold", photos: {} });
    const fold = Number(/\.nc-fold-line \{ stroke-dasharray: (\d+)/.exec(css)?.[1]);
    const cut = Number(/\.nc-cut \{ stroke-dasharray: (\d+)/.exec(css)?.[1]);
    expect(fold).toBeLessThan(cut / 2);
  });

  it("keeps every slot of a last sheet that is not full, with no fold line on an empty one", () => {
    const [, last] = sheets(nameCardsHtml(cards(9), { style: "fold", photos: {} }).body);
    expect(count(last, 'class="nc-card"')).toBe(8);
    expect(count(last, 'class="nc-cut"')).toBe(8);
    expect(count(last, 'class="nc-fold-line"')).toBe(1);
  });

  it("prints a sheet of photos, then its names with the columns swapped, for both sides", () => {
    const all = sheets(nameCardsHtml(cards(9), { style: "both-sides", photos: {} }).body);
    expect(all).toHaveLength(4);
    const [front, back, , lastBack] = all;
    expect(count(front, "nc-photo")).toBe(8);
    expect(front).not.toContain("Person");
    expect(count(front, 'class="nc-cut"')).toBe(8);
    expect(front + back).not.toContain("nc-fold-line");
    expect(count(back, "nc-photo")).toBe(0);
    expect(back.match(/Person \d/g)?.slice(0, 4)).toEqual(["Person 2", "Person 1", "Person 4", "Person 3"]);
    // The ninth is first on its front, so second on its back.
    expect(lastBack).toMatch(/<div class="nc-card"><\/div><div class="nc-card">.*Person 9/);
  });

  it("shows the photo made on this device, and initials for none or for one that did not load", () => {
    const people = [card("Ada", { photo: "a" }), card("Ben", { photo: "b", initials: "BC" }), card("Cy", { initials: "CD" })];
    const { body } = nameCardsHtml(people, { style: "fold", photos: { a: JPEG, c: "https://elsewhere.example/x" } });
    expect(body.match(/<img[^>]*>/g)).toEqual([`<img class="nc-photo" alt="" src="${JPEG}">`]);
    expect(body).toContain('<span class="nc-photo">BC</span>');
    expect(body).toContain('<span class="nc-photo">CD</span>');
  });

  it("escapes everything a person entered", () => {
    const { body } = nameCardsHtml([card("<b>Ada</b>", { initials: "<&", groups: ['"A" & <i>B</i>'] })], { style: "fold", photos: {} });
    expect(body).not.toMatch(/<b>|<i>/);
    expect(body).toContain("&lt;b&gt;Ada&lt;/b&gt;");
    expect(body).toContain("&quot;A&quot; &amp; &lt;i&gt;B&lt;/i&gt;");
  });

  it("sizes the grid, the halves and each style's photo, and draws the lines in black", () => {
    const { css } = nameCardsHtml(cards(1), { style: "fold", photos: {} });
    const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";
    const { photo, cardHeight } = CARD_LAYOUT;
    expect(rule(".nc-grid")).toContain(" display: grid; grid-template-columns: repeat(2, 50%);");
    expect(rule(".nc-grid")).toContain(` grid-template-rows: repeat(4, ${cardHeight}pt);`);
    expect(rule(".nc-card")).toContain(" display: flex;");
    expect(rule(".nc-half")).toContain(" width: 100%;");
    expect(rule(".nc-fold .nc-half")).toContain(" width: 50%;");
    expect(rule(".nc-fold .nc-photo")).toContain(` width: ${photo.fold}pt; height: ${photo.fold}pt;`);
    expect(rule(".nc-both-sides .nc-photo")).toContain(` width: ${photo["both-sides"]}pt; height: ${photo["both-sides"]}pt;`);
    expect(rule(".nc-lines")).toContain(" width: 100%; height: 100%;");
    expect(rule(".nc-lines line")).toContain(" stroke: black; stroke-width: 1;");
  });

  it("lays the lines over the cards, and starts each sheet on its own page with no blank one after the last", () => {
    const { css } = nameCardsHtml(cards(1), { style: "fold", photos: {} });
    const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";
    expect(rule(".nc-grid")).toContain(" position: relative;");
    expect(rule(".nc-lines")).toContain(" position: absolute; left: 0; top: 0;");
    // The row heights leave room for this margin and no wider one.
    expect(rule("@page")).toContain(` margin: ${CARD_LAYOUT.margin}pt;`);
    expect(rule(".nc-sheet")).toContain(` padding: ${CARD_LAYOUT.sheetPad}pt;`);
    expect(rule(".nc-sheet")).toContain(" break-after: page;");
    expect(rule(".nc-sheet:last-child")).toContain(" break-after: auto;");
  });

  it("prints upright, on whichever paper the print dialog has", () => {
    for (const style of ["fold", "both-sides"] as const) {
      const { css } = nameCardsHtml(cards(1), { style, photos: {} });
      expect(css.match(/@page[^}]*}/g)).toEqual([`@page { size: portrait; margin: ${CARD_LAYOUT.margin}pt; }`]);
    }
  });

  it("puts each sheet in its style, which its sizes hang on", () => {
    const styles = (style: "fold" | "both-sides") =>
      sheets(nameCardsHtml(cards(1), { style, photos: {} }).body).map((s) => /class="([^"]*)"/.exec(s)?.[1]);
    expect(styles("fold")).toEqual(["nc-sheet nc-fold"]);
    expect(styles("both-sides")).toEqual(["nc-sheet nc-both-sides", "nc-sheet nc-both-sides"]);
  });

  it("fits the photos in their halves and four rows on Letter", () => {
    const { photo, cardHeight, cardWidth, margin, sheetPad } = CARD_LAYOUT;
    expect(photo.fold).toBe(1.75 * 72);
    expect(photo["both-sides"]).toBe(2.375 * 72);
    expect(photo.fold).toBeLessThan(cardWidth / 2);
    expect(photo["both-sides"]).toBeLessThan(cardHeight);
    expect(4 * cardHeight + 2 * sheetPad + 2 * margin).toBeLessThan(11 * 72);
    // A4 is the narrower paper.
    expect(2 * cardWidth + 2 * sheetPad + 2 * margin).toBeLessThan(8.27 * 72);
  });
});

describe("textSizes", () => {
  it("prints a long name and many groups smaller, and leaves short ones alone", () => {
    const groups = Array.from({ length: 12 }, (_, i) => `Wednesday Evening Group ${i}`);
    expect(textSizes(card("Ada Barnes"), "fold").name).toBe(CARD_LAYOUT.name.fold);
    expect(textSizes(card("Bartholomew Featherstonehaugh"), "fold").name).toBeLessThan(CARD_LAYOUT.name.fold);
    expect(textSizes(card("Ada Barnes", { groups }), "fold").groups).toBeLessThan(CARD_LAYOUT.groups.fold);
  });
});
