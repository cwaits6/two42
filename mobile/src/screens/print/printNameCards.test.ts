import { Share } from "react-native";
import * as Print from "expo-print";

import { logError } from "@/log";
import type { NameCard } from "@/shared/nameCards";

import { nameCardsDocument, printNameCards } from "./printNameCards";

const mockDisk = new Set<string>();
const mockPhotos = { failing: new Set<string>(), widths: [] as number[], shrunk: 0, linkOf: new Map<string, string>() };

jest.mock("expo-file-system", () => {
  function File(first: string | { path: string }, name?: string) {
    const file = {
      uri: typeof first === "string" ? first : `${first.path}/${name}`,
      get exists() {
        return mockDisk.has(file.uri);
      },
      create: () => void mockDisk.add(file.uri),
      write: async () => undefined,
      delete: () => void mockDisk.delete(file.uri),
      move: async (to: { uri: string }) => {
        mockDisk.delete(file.uri);
        mockDisk.add(to.uri);
        file.uri = to.uri;
      },
    };
    return file;
  }
  File.downloadFileAsync = async (url: string, to: { uri: string }) => {
    if (mockPhotos.failing.has(url)) throw new Error(`no photo at ${url}`);
    // The real downloader refuses to write over a file.
    if (mockDisk.has(to.uri)) throw new Error("Destination already exists");
    mockDisk.add(to.uri);
    mockPhotos.linkOf.set(to.uri, url);
    return to;
  };
  return {
    File,
    Directory: function Directory(parent: string, name: string) {
      const path = `${parent}/${name}`;
      return {
        path,
        get exists() {
          return mockDisk.has(path);
        },
        create: () => void mockDisk.add(path),
        delete: () => {
          for (const held of [...mockDisk]) if (held === path || held.startsWith(`${path}/`)) mockDisk.delete(held);
        },
      };
    },
    Paths: { cache: "CACHE" },
  };
});
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: (source: string) => ({
      resize: ({ width }: { width: number }) => void mockPhotos.widths.push(width),
      renderAsync: async () => {
        const link = mockPhotos.linkOf.get(source);
        if (!link || !mockDisk.has(source)) throw new Error("No image there");
        return {
          saveAsync: async () => {
            mockPhotos.shrunk += 1;
            const uri = `CACHE/ImageManipulator/${mockPhotos.shrunk}.jpg`;
            mockDisk.add(uri);
            return { uri, base64: btoa(link) };
          },
        };
      },
    }),
  },
}));
jest.mock("expo-print", () => ({ printToFileAsync: jest.fn() }));

const printToFile = jest.mocked(Print.printToFileAsync);
const share = jest.spyOn(Share, "share");

const card = (n: number, over: Partial<NameCard> = {}): NameCard => ({
  name: `Person ${n}`,
  initials: `P${n}`,
  photo: `https://photos.example/${n}.jpg`,
  groups: [],
  ...over,
});
const cards = (count: number) => Array.from({ length: count }, (_, i) => card(i + 1));

/** Each sheet's HTML, in the order printed. */
const sheets = (html: string) => html.split('<section class="nc-sheet').slice(1);
/** The name in each slot of a sheet, or null for an empty one. */
const slots = (sheet: string) =>
  sheet
    .split('<div class="nc-card">')
    .slice(1)
    .map((slot) => /class="nc-name"[^>]*>([^<]*)</.exec(slot)?.[1] ?? null);

beforeEach(() => {
  jest.clearAllMocks();
  mockDisk.clear();
  mockPhotos.failing.clear();
  mockPhotos.widths = [];
  mockPhotos.shrunk = 0;
  mockPhotos.linkOf.clear();
  printToFile.mockImplementation(async () => {
    mockDisk.add("PRINT/made.pdf");
    return { uri: "PRINT/made.pdf", numberOfPages: 1 };
  });
  share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
});

it("makes a letter-size PDF and opens the share sheet once, with the file named Name cards.pdf", async () => {
  const made = jest.fn();
  expect(await printNameCards(cards(2), "fold", made)).toBe(true);
  expect(printToFile).toHaveBeenCalledTimes(1);
  expect(printToFile.mock.calls[0][0]).toMatchObject({ width: 612, height: 792, margins: { top: 0, right: 0, bottom: 0, left: 0 } });
  expect(share).toHaveBeenCalledTimes(1);
  expect((share.mock.calls[0][0] as { url: string }).url).toMatch(/\/Name cards\.pdf$/);
  expect(made).toHaveBeenCalledTimes(1);
});

it.each([
  ["shared", Share.sharedAction],
  ["cancelled", Share.dismissedAction],
])("removes the PDF and the photos it loaded once the sheet is %s", async (_how, action) => {
  share.mockResolvedValue({ action, activityType: undefined });
  expect(await printNameCards(cards(2), "fold")).toBe(true);
  expect([...mockDisk]).toEqual([]);
});

it("opens no share sheet when the PDF can't be built, and logs nothing of the cards", async () => {
  printToFile.mockRejectedValue(new Error("no PDF"));
  const made = jest.fn();
  expect(await printNameCards(cards(2), "fold", made)).toBe(false);
  expect(share).not.toHaveBeenCalled();
  expect(made).not.toHaveBeenCalled();
  expect([...mockDisk]).toEqual([]);
  const logged = jest.mocked(logError).mock.calls.map(([message, , context]) => [message, context]);
  expect(logged).toEqual([["Name cards could not be made", { route: "/g/[groupId]/directory/print", step: "pdf" }]]);
});

it("prints the cards in the order given, eight to a folded sheet, with a photo, a name and a fold line each", async () => {
  const html = await nameCardsDocument(cards(9), "fold");
  expect(sheets(html).map(slots)).toEqual([
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Person ${n}`),
    ["Person 9", null, null, null, null, null, null, null],
  ]);
  expect(html.match(/<img class="nc-photo"/g)).toHaveLength(9);
  expect(html.match(/<line class="nc-fold-line"/g)).toHaveLength(9);
});

it("puts each person's own photo on their card, when every link ends in the same file name", async () => {
  const link = (n: number) => `https://photos.example/${n}/photo.jpg`;
  const people = Array.from({ length: 9 }, (_, i) => card(i + 1, { photo: link(i + 1) }));
  const printed = (await nameCardsDocument(people, "fold")).split('<div class="nc-card">').slice(1, 10);
  expect(
    printed.map((html) => [
      /class="nc-name"[^>]*>([^<]*)</.exec(html)?.[1],
      atob(/<img class="nc-photo"[^>]* src="data:image\/jpeg;base64,([^"]*)"/.exec(html)?.[1] ?? ""),
    ]),
  ).toEqual(people.map((person) => [person.name, person.photo]));
});

it("prints on both sides as a sheet of photos, then the names in swapped columns, on a part-filled sheet too", async () => {
  const printed = sheets(await nameCardsDocument(cards(9), "both-sides"));
  expect(printed).toHaveLength(4);
  expect(printed.map((s) => (s.match(/<img class="nc-photo"/g) ?? []).length)).toEqual([8, 0, 1, 0]);
  expect(slots(printed[1])).toEqual([2, 1, 4, 3, 6, 5, 8, 7].map((n) => `Person ${n}`));
  expect(slots(printed[3])).toEqual([null, "Person 9", null, null, null, null, null, null]);
  expect(printed.join("")).not.toContain('class="nc-fold-line"');
});

it("prints initials for a missing photo and for one that does not load, and still shares", async () => {
  mockPhotos.failing.add("https://photos.example/1.jpg");
  expect(await printNameCards([card(1), card(2, { photo: null }), card(3)], "fold")).toBe(true);
  const { html } = printToFile.mock.calls[0][0]!;
  expect(html).toContain('<span class="nc-photo">P1</span>');
  expect(html).toContain('<span class="nc-photo">P2</span>');
  expect(html!.match(/<img /g)).toHaveLength(1);
  expect(html).not.toContain("https://");
  expect(share).toHaveBeenCalledTimes(1);
});

it.each([
  ["fold", 360],
  ["both-sides", 480],
] as const)("shrinks each photo to what %s needs", async (style, width) => {
  await nameCardsDocument(cards(2), style);
  expect(mockPhotos.widths).toEqual([width, width]);
});

it("prints the group names a card has", async () => {
  const html = await nameCardsDocument([card(1, { groups: ["Group A", "Group B"] }), card(2)], "fold");
  expect(html.match(/class="nc-groups"/g)).toHaveLength(1);
  expect(html).toContain(">Group A, Group B<");
});

it("lays each sheet on one Letter page, with equal sides and every cut line inside A4 too", async () => {
  const html = await nameCardsDocument(cards(1), "both-sides");
  // The last rule for a sheet wins over the shared one.
  const rule = [...html.matchAll(/\.nc-sheet \{ ([^}]*)\}/g)].at(-1)![1];
  const [, width, height] = /width: ([\d.]+)pt; height: ([\d.]+)pt/.exec(rule)!.map(Number);
  const [, top, side] = /padding: ([\d.]+)pt ([\d.]+)pt 0;/.exec(rule)!.map(Number);
  const [, rows, tall] = /grid-template-rows: repeat\((\d+), ([\d.]+)pt\)/.exec(html)!.map(Number);
  expect(width).toBe(612);
  expect(height).toBeLessThan(792);
  const across = width - 2 * side;
  expect(across / 2).toBe(277);
  // An A4 page is 595 by 842 points: a quarter inch or more is left at each edge of either paper.
  expect((595 - across) / 2).toBeGreaterThanOrEqual(18);
  expect(top).toBeGreaterThanOrEqual(18);
  expect(792 - top - rows * tall).toBeGreaterThanOrEqual(18);
});

it("leaves no page or body margin to move the sheets", async () => {
  const html = await nameCardsDocument(cards(1), "fold");
  // The last page rule wins over the shared one.
  expect([...html.matchAll(/@page \{ ([^}]*)\}/g)].at(-1)![1]).toMatch(/(^|; )margin: 0;/);
  const body = /html, body \{ ([^}]*)\}/.exec(html)?.[1];
  expect(body).toMatch(/(^|; )margin: 0;/);
  expect(body).toMatch(/(^|; )padding: 0;/);
});
