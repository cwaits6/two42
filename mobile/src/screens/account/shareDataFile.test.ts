import { Share } from "react-native";

import { logError } from "@/log";

import { DATA_FILE_NAME, shareDataFile } from "./shareDataFile";

const mockFile = {
  uri: "file:///cache/my-two42-data.json",
  exists: false,
  create: jest.fn(() => {
    mockFile.exists = true;
  }),
  write: jest.fn(async (_text: string) => undefined),
  delete: jest.fn(() => {
    mockFile.exists = false;
  }),
};
const mockFileAt = jest.fn((..._path: unknown[]) => mockFile);

jest.mock("expo-file-system", () => ({
  File: function File(...path: unknown[]) {
    return mockFileAt(...path);
  },
  Paths: { cache: "CACHE" },
}));

const share = jest.spyOn(Share, "share");

beforeEach(() => {
  jest.clearAllMocks();
  mockFile.exists = false;
});

it("writes the file under its name in the cache folder and opens the share sheet on it", async () => {
  share.mockResolvedValue({ action: "sharedAction", activityType: undefined });
  await expect(shareDataFile('{"profile":{}}')).resolves.toBe(true);
  expect(DATA_FILE_NAME).toBe("my-two42-data.json");
  expect(mockFileAt).toHaveBeenCalledWith("CACHE", "my-two42-data.json");
  expect(mockFile.write).toHaveBeenCalledWith('{"profile":{}}');
  expect(share).toHaveBeenCalledWith({ url: mockFile.uri });
});

it("removes the file only after the sheet closes", async () => {
  let close: (value: { action: string; activityType: undefined }) => void = () => {};
  share.mockReturnValue(new Promise((resolve) => (close = resolve)));
  const shared = shareDataFile("{}");
  await Promise.resolve();
  await Promise.resolve();
  expect(mockFile.delete).not.toHaveBeenCalled();
  close({ action: "sharedAction", activityType: undefined });
  await shared;
  expect(mockFile.delete).toHaveBeenCalledTimes(1);
});

it("removes the file when the sheet is cancelled", async () => {
  share.mockResolvedValue({ action: "dismissedAction", activityType: undefined });
  await expect(shareDataFile("{}")).resolves.toBe(true);
  expect(mockFile.delete).toHaveBeenCalledTimes(1);
});

it("removes the file and says so when the sheet can't open", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  await expect(shareDataFile("{}")).resolves.toBe(false);
  expect(mockFile.delete).toHaveBeenCalledTimes(1);
});

it("leaves nothing behind when the write fails, and opens no sheet", async () => {
  mockFile.write.mockRejectedValueOnce(new Error("disk full"));
  await expect(shareDataFile("{}")).resolves.toBe(false);
  expect(share).not.toHaveBeenCalled();
  expect(mockFile.delete).toHaveBeenCalledTimes(1);
});

it("never logs the file's contents or where it is", async () => {
  share.mockRejectedValue(new Error("no sheet"));
  await shareDataFile('{"profile":{"first_name":"Secretname"}}');
  const logged = JSON.stringify(jest.mocked(logError).mock.calls.map(([what, , context]) => [what, context]));
  expect(logged).not.toContain("Secretname");
  expect(logged).not.toContain("file://");
});
