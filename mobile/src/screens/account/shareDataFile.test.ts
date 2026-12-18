import { Share } from "react-native";

import { logError } from "@/log";

import { DATA_FILE_NAME, shareDataFile } from "./shareDataFile";

type MockFolder = { name: string; exists: boolean; create: jest.Mock; delete: jest.Mock };
type MockFile = { folder: MockFolder; uri: string; create: jest.Mock; write: jest.Mock };

const folders: MockFolder[] = [];
const files: MockFile[] = [];
const mockWrite = jest.fn(async (_text: string) => undefined);

jest.mock("expo-file-system", () => ({
  Directory: function Directory(parent: string, name: string) {
    const folder: MockFolder = {
      name: `${parent}/${name}`,
      exists: false,
      create: jest.fn(() => {
        folder.exists = true;
      }),
      delete: jest.fn(() => {
        folder.exists = false;
      }),
    };
    folders.push(folder);
    return folder;
  },
  File: function File(folder: MockFolder, name: string) {
    const file: MockFile = { folder, uri: `file:///${folder.name}/${name}`, create: jest.fn(), write: mockWrite };
    files.push(file);
    return file;
  },
  Paths: { cache: "CACHE" },
}));

const share = jest.spyOn(Share, "share");

beforeEach(() => {
  jest.clearAllMocks();
  folders.length = 0;
  files.length = 0;
});

it("writes the file under its name in its own cache folder and opens the share sheet on it", async () => {
  share.mockResolvedValue({ action: "sharedAction", activityType: undefined });
  await expect(shareDataFile('{"profile":{}}')).resolves.toBe(true);
  expect(DATA_FILE_NAME).toBe("my-two42-data.json");
  expect(folders[0].name.startsWith("CACHE/")).toBe(true);
  expect(files[0].uri).toBe(`file:///${folders[0].name}/my-two42-data.json`);
  expect(mockWrite).toHaveBeenCalledWith('{"profile":{}}');
  expect(share).toHaveBeenCalledWith({ url: files[0].uri });
});

it("removes the file only after the sheet closes", async () => {
  let close: (value: { action: string; activityType: undefined }) => void = () => {};
  share.mockReturnValue(new Promise((resolve) => (close = resolve)));
  const shared = shareDataFile("{}");
  await Promise.resolve();
  await Promise.resolve();
  expect(folders[0].delete).not.toHaveBeenCalled();
  close({ action: "sharedAction", activityType: undefined });
  await shared;
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});

it("gives overlapping exports separate files, so one closing leaves the other's in place", async () => {
  let closeFirst: (value: { action: string; activityType: undefined }) => void = () => {};
  share.mockReturnValueOnce(new Promise((resolve) => (closeFirst = resolve)));
  share.mockResolvedValueOnce({ action: "sharedAction", activityType: undefined });
  const first = shareDataFile("{}");
  await expect(shareDataFile("{}")).resolves.toBe(true);
  expect(folders).toHaveLength(2);
  expect(folders[0].name).not.toBe(folders[1].name);
  expect(folders[1].delete).toHaveBeenCalledTimes(1);
  expect(folders[0].exists).toBe(true);
  closeFirst({ action: "sharedAction", activityType: undefined });
  await first;
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});

it("removes the file when the sheet is cancelled", async () => {
  share.mockResolvedValue({ action: "dismissedAction", activityType: undefined });
  await expect(shareDataFile("{}")).resolves.toBe(true);
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});

it("removes the file and says so when the sheet can't open", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  await expect(shareDataFile("{}")).resolves.toBe(false);
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});

it("leaves nothing behind when the write fails, and opens no sheet", async () => {
  mockWrite.mockRejectedValueOnce(new Error("disk full"));
  await expect(shareDataFile("{}")).resolves.toBe(false);
  expect(share).not.toHaveBeenCalled();
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});

it("never logs the file's contents or where it is", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  await shareDataFile('{"profile":{"first_name":"Secretname"}}');
  const logged = JSON.stringify(jest.mocked(logError).mock.calls.map(([what, , context]) => [what, context]));
  expect(logged).not.toContain("Secretname");
  expect(logged).not.toContain("file://");
  expect(logged).not.toContain("CACHE");
});

it("never opens the sheet when the member is no longer signed in once the file is written, and removes the file", async () => {
  let owner = true;
  mockWrite.mockImplementationOnce(async () => {
    owner = false;
  });
  await expect(shareDataFile("{}", DATA_FILE_NAME, () => owner)).resolves.toBe(true);
  expect(share).not.toHaveBeenCalled();
  expect(folders[0].delete).toHaveBeenCalledTimes(1);
});
