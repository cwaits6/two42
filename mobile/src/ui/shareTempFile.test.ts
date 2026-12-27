import { Share } from "react-native";

import { logError } from "@/log";

import { shareTempFile } from "./shareTempFile";

/** The files and folders on the phone, by path. */
const mockDisk = new Set<string>();
const mockMoves: [string, string][] = [];
const mockMove = { fails: false };

jest.mock("expo-file-system", () => ({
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
  File: function File(first: string | { path: string }, name?: string) {
    const file = {
      uri: typeof first === "string" ? first : `${first.path}/${name}`,
      get exists() {
        return mockDisk.has(file.uri);
      },
      create: () => void mockDisk.add(file.uri),
      write: async () => undefined,
      delete: () => void mockDisk.delete(file.uri),
      move: async (to: { uri: string }) => {
        if (mockMove.fails) throw new Error("no room at /private/secret/path");
        mockMoves.push([file.uri, to.uri]);
        mockDisk.delete(file.uri);
        mockDisk.add(to.uri);
        file.uri = to.uri;
      },
    };
    return file;
  },
  Paths: { cache: "CACHE" },
}));

const share = jest.spyOn(Share, "share");
const WHERE = { route: "/g/[groupId]/directory/print", step: "contact_list", what: "Contact list" };
const PDF = "PRINT/made.pdf";
const pdf = { folder: "contact-list", name: "Contact list.pdf", from: PDF };

beforeEach(() => {
  jest.clearAllMocks();
  mockDisk.clear();
  mockDisk.add(PDF);
  mockMoves.length = 0;
  mockMove.fails = false;
});

it("shares a file that already exists under the given name, from a folder of its own", async () => {
  let offered = "";
  share.mockImplementation(async (content) => {
    offered = (content as { url: string }).url;
    expect(mockDisk.has(offered)).toBe(true);
    return { action: Share.sharedAction, activityType: undefined };
  });
  expect(await shareTempFile(pdf, WHERE)).toBe(true);
  expect(offered).toMatch(/^CACHE\/contact-list-\d+-\d+\/Contact list\.pdf$/);
  expect(mockMoves).toEqual([[PDF, offered]]);
  expect(share).toHaveBeenCalledTimes(1);
});

it.each([
  ["shared", async () => ({ action: Share.sharedAction, activityType: undefined })],
  ["cancelled", async () => ({ action: Share.dismissedAction, activityType: undefined })],
  [
    "never opened",
    async () => {
      throw new Error("no sheet");
    },
  ],
])("leaves nothing on the phone once the sheet is %s", async (_how, sheet) => {
  share.mockImplementation(sheet as typeof Share.share);
  await shareTempFile(pdf, WHERE);
  expect([...mockDisk]).toEqual([]);
});

it("removes the original when it couldn't be moved, opens no sheet, and logs no path", async () => {
  mockMove.fails = true;
  expect(await shareTempFile(pdf, WHERE)).toBe(false);
  expect(share).not.toHaveBeenCalled();
  expect([...mockDisk]).toEqual([]);
  const [message, , context] = jest.mocked(logError).mock.calls[0];
  expect(message).toBe("Contact list could not be shared");
  expect(context).toEqual({ route: WHERE.route, step: WHERE.step });
  expect(JSON.stringify([message, context])).not.toContain("PRINT");
});

it("still writes text to a file of its own and removes it after a cancelled sheet", async () => {
  share.mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
  expect(await shareTempFile({ folder: "group-contacts", name: "a.vcf", contents: "BEGIN:VCARD" }, WHERE)).toBe(true);
  expect((share.mock.calls[0][0] as { url: string }).url).toMatch(/^CACHE\/group-contacts-\d+-\d+\/a\.vcf$/);
  expect([...mockDisk]).toEqual([PDF]);
});
