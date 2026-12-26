import { describe, expect, it } from "vitest";
import { buildContactList } from "./contactList";
import { LAYOUT, contactListPages, entryHeight } from "./contactListPages";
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

describe("contactListPages", () => {
  it("has no pages for an empty list", () => {
    expect(contactListPages(bigList(0), { withPhotos: true })).toEqual([]);
  });

  it.each([true, false])("puts every entry of a 500-person list whole on exactly one page (with photos: %s)", (withPhotos) => {
    const list = bigList(500);
    const pages = contactListPages(list, { withPhotos });
    expect(pages.flatMap((p) => p.entries.map((e) => e.id))).toEqual(list.entries.map((e) => e.id));
    const room = LAYOUT.pageHeight - 2 * LAYOUT.margin - LAYOUT.footer;
    for (const page of pages) {
      expect(page.entries.reduce((sum, e) => sum + entryHeight(e, withPhotos), 0)).toBeLessThan(room);
    }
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

  it("gives an entry taller than a page a page of its own", () => {
    const household = listedHousehold("f1", "Mockingham", { members: [] });
    const many = Array.from({ length: 80 }, (_, i) => listedPerson(`p${i}`, "Henry", "Mockingham", { family_id: "f1" }));
    const list = buildContactList({
      people: [listedPerson("a", "Ada", "Abbott"), ...many, listedPerson("z", "Zed", "Zimmer")],
      households: [household],
      counts: new Map(),
      groups: ["Group A"],
      churchName: "Grace Fellowship",
      printedOn: "December 26, 2026",
    });
    expect(contactListPages(list, { withPhotos: false }).map((p) => p.entries.map((e) => e.title))).toEqual([
      ["Ada Abbott"],
      ["Mockingham"],
      ["Zed Zimmer"],
    ]);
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
  });
});
