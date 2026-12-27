import { Share } from "react-native";
import * as Print from "expo-print";

import { logError } from "@/log";
import type { ContactList, ContactListEntry } from "@/shared/contactList";

import { contactListDocument, printContactList } from "./printContactList";

const mockDisk = new Set<string>();
const mockPhotos = { failing: new Set<string>(), base64: "/9j/4AAQ", shrunk: 0 };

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
    mockDisk.add(to.uri);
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
    manipulate: () => ({
      resize: jest.fn(),
      renderAsync: async () => ({
        saveAsync: async () => {
          mockPhotos.shrunk += 1;
          const uri = `CACHE/ImageManipulator/${mockPhotos.shrunk}.jpg`;
          mockDisk.add(uri);
          return { uri, width: 160, height: 160, base64: mockPhotos.base64 };
        },
      }),
    }),
  },
}));
jest.mock("expo-print", () => ({ printToFileAsync: jest.fn() }));

const printToFile = jest.mocked(Print.printToFileAsync);
const share = jest.spyOn(Share, "share");

const person = (id: string, name: string, photo: string | null) => ({ id, name, initials: "SP", photo, phone: null, email: null, birthday: null });
const entry = (id: string, title: string, people: ReturnType<typeof person>[], householdPhoto: string | null = null): ContactListEntry => ({
  id,
  title,
  householdPhoto,
  people,
  alsoListed: [],
  homePhone: null,
  address: null,
  anniversary: null,
});
const listOf = (entries: ContactListEntry[]): ContactList => ({ groups: ["Group A"], churchName: "Grace Fellowship", printedOn: "December 26, 2026", entries });
const LIST = listOf([entry("p1", "Secret Person", [person("p1", "Secret Person", "https://photos.example/p1.jpg")])]);

beforeEach(() => {
  jest.clearAllMocks();
  mockDisk.clear();
  mockPhotos.failing.clear();
  mockPhotos.base64 = "/9j/4AAQ";
  mockPhotos.shrunk = 0;
  printToFile.mockImplementation(async () => {
    mockDisk.add("PRINT/made.pdf");
    return { uri: "PRINT/made.pdf", numberOfPages: 1 };
  });
  share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
});

it("makes a letter-size PDF of the list and opens the share sheet once, with the file named Contact list.pdf", async () => {
  const made = jest.fn();
  expect(await printContactList(LIST, true, made)).toBe(true);
  expect(printToFile).toHaveBeenCalledTimes(1);
  const options = printToFile.mock.calls[0][0]!;
  expect(options).toMatchObject({ width: 612, height: 792, margins: { top: 0, right: 0, bottom: 0, left: 0 } });
  expect(options.html).toContain("Secret Person");
  expect(options.html).toContain('<img class="cl-avatar" alt="" src="data:image/jpeg;base64,/9j/4AAQ">');
  expect(share).toHaveBeenCalledTimes(1);
  expect((share.mock.calls[0][0] as { url: string }).url).toMatch(/\/Contact list\.pdf$/);
  expect(made).toHaveBeenCalledTimes(1);
});

it.each([
  ["shared", Share.sharedAction],
  ["cancelled", Share.dismissedAction],
])("removes the PDF and the photos it loaded once the sheet is %s", async (_how, action) => {
  share.mockResolvedValue({ action, activityType: undefined });
  expect(await printContactList(LIST, true)).toBe(true);
  expect([...mockDisk]).toEqual([]);
});

it("opens no share sheet when the PDF can't be built, and logs nothing of the list", async () => {
  printToFile.mockRejectedValue(new Error("no PDF at /private/secret/path"));
  const made = jest.fn();
  expect(await printContactList(LIST, true, made)).toBe(false);
  expect(share).not.toHaveBeenCalled();
  expect(made).not.toHaveBeenCalled();
  expect([...mockDisk]).toEqual([]);
  const logged = jest.mocked(logError).mock.calls.map(([message, , context]) => [message, context]);
  expect(logged).toEqual([["Contact list could not be made", { route: "/g/[groupId]/directory/print", step: "pdf" }]]);
});

it("is false when the share sheet can't be offered, and still removes the PDF", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  expect(await printContactList(LIST, true)).toBe(false);
  expect([...mockDisk]).toEqual([]);
});

it("prints initials for a photo that does not load, and still prints", async () => {
  mockPhotos.failing.add("https://photos.example/p1.jpg");
  expect(await printContactList(LIST, true)).toBe(true);
  const { html } = printToFile.mock.calls[0][0]!;
  expect(html).not.toContain("<img");
  expect(html).toContain('<span class="cl-avatar">SP</span>');
  expect(share).toHaveBeenCalledTimes(1);
});

it("falls back to each person's own photo when the household photo does not load", async () => {
  mockPhotos.failing.add("https://photos.example/house.jpg");
  const household = entry("f1", "Mockingham", [person("p1", "Henry Mockingham", "https://photos.example/p1.jpg")], "https://photos.example/house.jpg");
  const html = await contactListDocument(listOf([household]), true);
  expect(html).not.toContain('class="cl-household"');
  expect(html).toContain('<img class="cl-avatar"');
});

it("loads no photo without photos", async () => {
  const html = await contactListDocument(LIST, false);
  expect(mockPhotos.shrunk).toBe(0);
  expect(html).not.toContain('class="cl-avatar"');
});

it("keeps a 500-person list with photos to a document under 8 MB, with no one left off", async () => {
  // About 5 KB a photo, as a 160-point JPEG is.
  mockPhotos.base64 = "A".repeat(6800);
  const entries = Array.from({ length: 125 }, (_, i) =>
    entry(
      `f${i}`,
      `Family ${i}`,
      Array.from({ length: 4 }, (_, j) => person(`p${i}-${j}`, `Person ${j} Family${i}`, `https://photos.example/${i}-${j}.jpg`)),
    ),
  );
  const html = await contactListDocument(listOf(entries), true);
  expect(html.match(/class="cl-person"/g)).toHaveLength(500);
  expect(html.match(/<img class="cl-avatar"/g)).toHaveLength(500);
  expect(html.length).toBeLessThan(8 * 1024 * 1024);
  expect([...mockDisk]).toEqual([]);
});
