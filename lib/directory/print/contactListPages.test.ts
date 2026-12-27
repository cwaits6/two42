import { describe, expect, it } from "vitest";
import { buildContactList } from "./contactList";
import { LAYOUT, OWN_PHOTO_ROW_PAD, contactListPages, entryHeight, headerHeight, type ContactListPage } from "./contactListPages";
import type { ContactList } from "./contactList";
import { listedHousehold, listedPerson, unclaimed } from "./fixtures";

/** Households of four with two children listed, so every entry is several lines. */
function bigList(people: number) {
  const households = Array.from({ length: people / 2 }, (_, i) =>
    listedHousehold(`f${i}`, `Family${String(i).padStart(3, "0")}`, {
      address_line1: `${i} Elm Street`,
      city: "Springfield",
      members: [
        { id: `a${i}`, relationship: "primary" },
        { id: `b${i}`, relationship: "spouse" },
      ],
      family_members_list: [unclaimed(`c${i}`, "Jack", "Child"), unclaimed(`d${i}`, "Jill", "Child")],
    }),
  );
  const listed = households.flatMap((h, i) => [
    listedPerson(`a${i}`, "Henry", h.family_name, { family_id: h.id, relationship: "primary", email: `henry${i}@example.com` }),
    listedPerson(`b${i}`, "Harriet", h.family_name, { family_id: h.id, relationship: "spouse", phone_mobile: "+12175550142" }),
  ]);
  return buildContactList({ people: listed, households, counts: new Map(), groups: ["Group A", "Group B"], churchName: "Grace Fellowship", printedOn: "December 26, 2026" });
}

/** People with no household beside households of four, so entries differ in height and pages fill unevenly. */
function mixedList(groups: string[]) {
  const singles = Array.from({ length: 150 }, (_, i) => listedPerson(`s${i}`, "Ada", `Barnes${String(i).padStart(3, "0")}`));
  return { ...bigList(60), groups, entries: [...bigList(60).entries, ...buildContactList({ people: singles, households: [], counts: new Map(), groups, churchName: "", printedOn: "" }).entries] };
}

/** Header, entries and footer together stay inside the page's margins, so the fixed-height page clips nothing. */
function expectEveryPageFits(list: ContactList, pages: ContactListPage[], withPhotos: boolean) {
  for (const page of pages) {
    const entries = page.entries.reduce((sum, e) => sum + entryHeight(e, withPhotos), 0);
    expect(headerHeight(list) + entries + LAYOUT.footer).toBeLessThanOrEqual(LAYOUT.pageHeight - 2 * LAYOUT.margin);
  }
}

describe("contactListPages", () => {
  it("has no pages for an empty list", () => {
    expect(contactListPages(bigList(0), { withPhotos: true })).toEqual([]);
  });

  it.each([true, false])("puts every entry of a 500-person list whole on exactly one page (with photos: %s)", (withPhotos) => {
    const list = bigList(500);
    const pages = contactListPages(list, { withPhotos });
    expect(pages.flatMap((p) => p.entries.map((e) => e.id))).toEqual(list.entries.map((e) => e.id));
    expectEveryPageFits(list, pages, withPhotos);
  });

  it.each([true, false])("keeps a page's entries between its header and its footer (with photos: %s)", (withPhotos) => {
    const list = mixedList(["Group A"]);
    const pages = contactListPages(list, { withPhotos });
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.flatMap((p) => p.entries.map((e) => e.id))).toEqual(list.entries.map((e) => e.id));
    expectEveryPageFits(list, pages, withPhotos);
  });

  it.each([true, false])("leaves room for a header that wraps to more lines (with photos: %s)", (withPhotos) => {
    const short = mixedList(["Group A"]);
    const long = mixedList(Array.from({ length: 30 }, (_, i) => `Wednesday Evening Connection Group ${i}`));
    expect(headerHeight(long)).toBeGreaterThanOrEqual(headerHeight(short) + 3 * LAYOUT.headerLine);
    const pages = contactListPages(long, { withPhotos });
    expectEveryPageFits(long, pages, withPhotos);
    expect(pages.length).toBeGreaterThan(contactListPages(short, { withPhotos }).length);
  });

  it("numbers the pages", () => {
    const pages = contactListPages(bigList(500), { withPhotos: true });
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.map((p) => p.number)).toEqual(pages.map((_, i) => i + 1));
    expect(new Set(pages.map((p) => p.of))).toEqual(new Set([pages.length]));
  });

  it("fits more on a page without photos", () => {
    const list = bigList(500);
    expect(contactListPages(list, { withPhotos: false }).length).toBeLessThan(contactListPages(list, { withPhotos: true }).length);
  });

  it.each([true, false])("carries a household taller than a page over to the next, with no one left off (with photos: %s)", (withPhotos) => {
    const household = listedHousehold("f1", "Mockingham", {
      address_line1: "12 Elm Street",
      city: "Springfield",
      members: [],
      family_members_list: Array.from({ length: 380 }, (_, i) => unclaimed(`c${i}`, `Child${i}`, "Mockingham")),
    });
    const many = Array.from({ length: 80 }, (_, i) => listedPerson(`p${i}`, `Henry${i}`, "Mockingham", { family_id: "f1" }));
    const list = buildContactList({
      people: [listedPerson("a", "Ada", "Abbott"), ...many, listedPerson("z", "Zed", "Zimmer")],
      households: [household],
      counts: new Map(),
      groups: ["Group A"],
      churchName: "Grace Fellowship",
      printedOn: "December 26, 2026",
    });
    const whole = list.entries[1];
    const pages = contactListPages(list, { withPhotos });
    expectEveryPageFits(list, pages, withPhotos);

    const titles = pages.map((p) => p.entries.map((e) => e.title));
    expect(titles[0]).toEqual(["Ada Abbott"]);
    expect(titles.length).toBeGreaterThan(3);
    expect(titles.slice(1, -1).every((page) => page.length === 1 && page[0] === "Mockingham")).toBe(true);
    expect(titles.at(-1)).toEqual(["Mockingham", "Zed Zimmer"]);

    const parts = pages.flatMap((p) => p.entries).filter((e) => e.id === whole.id);
    expect(parts.flatMap((e) => e.people)).toEqual(whole.people);
    expect(parts.flatMap((e) => e.alsoListed)).toEqual(whole.alsoListed);
    expect(parts.map((e) => e.address).filter(Boolean)).toEqual([whole.address]);
    expect(parts.at(-1)!.address).toBe("12 Elm Street, Springfield");
  });

  it("counts a household whose photo loaded shorter than one drawn with each person's own", () => {
    const household = listedHousehold("f1", "Mockingham", { photo_url: "house" });
    const people = Array.from({ length: 4 }, (_, i) => listedPerson(`p${i}`, "Henry", "Mockingham", { family_id: "f1" }));
    const [entry] = buildContactList({ people, households: [household], counts: new Map([["f1", 4]]), groups: [], churchName: "", printedOn: "" }).entries;
    expect(entry.householdPhoto).toBe("house");
    const loaded = entryHeight(entry, true, { house: "data:image/jpeg;base64,/9j/4AAQ" });
    expect(loaded).toBeLessThan(entryHeight(entry, true));
    expect(entryHeight(entry, true, { house: "https://example.com/a.jpg" })).toBe(entryHeight(entry, true));
    expect(loaded).toBeGreaterThan(entryHeight(entry, false));
  });

  it("counts a long name or email as more than one line", () => {
    const short = buildContactList({ people: [listedPerson("a", "Ada", "Abbott")], households: [], counts: new Map(), groups: [], churchName: "", printedOn: "" });
    const long = buildContactList({
      people: [listedPerson("a", "Ada", "Abbott", { email: `${"a".repeat(90)}@example.com` })],
      households: [],
      counts: new Map(),
      groups: [],
      churchName: "",
      printedOn: "",
    });
    expect(entryHeight(long.entries[0], false)).toBeGreaterThan(entryHeight(short.entries[0], false));
    // Beside a photo the email column is narrower, four lines here, under the space that levels one line with the photo.
    expect(entryHeight(long.entries[0], true) - entryHeight(short.entries[0], true)).toBe(OWN_PHOTO_ROW_PAD + 4 * LAYOUT.line - LAYOUT.photoRow);
  });

  it("counts a name of wide capitals as the lines it is drawn on", () => {
    const list = buildContactList({ people: [listedPerson("a", "W".repeat(50), "W".repeat(50))], households: [], counts: new Map(), groups: [], churchName: "", printedOn: "" });
    // A W is about 9pt at this size, so 14 fit the 129pt name column and each 50-letter word takes 4 lines.
    expect(entryHeight(list.entries[0], false)).toBeGreaterThanOrEqual(LAYOUT.titleLine + 8 * LAYOUT.line + LAYOUT.entryGap);
  });

  it("counts a line that breaks between words, not one filled to its last letter", () => {
    const names = (count: number) => Array.from({ length: count }, (_, i) => unclaimed(`c${i}`, "Bartholomew", "Featherstonehaugh"));
    const height = (count: number) => {
      const household = listedHousehold("f1", "Vale", { members: [{ id: "a", relationship: "primary" }], family_members_list: names(count) });
      const list = buildContactList({ people: [listedPerson("a", "Ada", "Vale", { family_id: "f1" })], households: [household], counts: new Map(), groups: [], churchName: "", printedOn: "" });
      return entryHeight(list.entries[0], false);
    };
    // 930 characters fill 11 lines of 91 to the last letter; broken between words they take 12.
    expect((height(30) - height(0)) / LAYOUT.line).toBe(12);
  });
});
