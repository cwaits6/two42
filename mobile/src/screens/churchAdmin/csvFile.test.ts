import { getDocumentAsync } from "expo-document-picker";

import { logError } from "@/log";

import { pickCsvFile } from "./csvFile";

const mockDelete = jest.fn();
const mockText = jest.fn(async () => "Email\nana@example.com");

jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  File: function File(uri: string) {
    return { uri, exists: true, text: mockText, delete: mockDelete };
  },
}));

const picker = jest.mocked(getDocumentAsync);
const asset = (name: string, mimeType = "text/csv") => ({
  canceled: false as const,
  assets: [{ name, mimeType, uri: "file:///CACHE/DocumentPicker/people.csv", lastModified: 0 }],
});

beforeEach(() => jest.clearAllMocks());

it("reads the chosen CSV, then removes the app's copy of it", async () => {
  picker.mockResolvedValue(asset("people.csv"));
  await expect(pickCsvFile()).resolves.toEqual({ kind: "picked", name: "people.csv", text: "Email\nana@example.com" });
  // The iPhone greys out everything but a CSV.
  expect(picker).toHaveBeenCalledWith({
    type: ["text/csv", "text/comma-separated-values", "public.comma-separated-values-text"],
    copyToCacheDirectory: true,
    multiple: false,
  });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it("refuses a file that isn't a CSV, and removes it unread", async () => {
  picker.mockResolvedValue(asset("people.xlsx", "application/vnd.ms-excel"));
  await expect(pickCsvFile()).resolves.toEqual({ kind: "notCsv" });
  expect(mockText).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it("does nothing when the picker is closed", async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  await expect(pickCsvFile()).resolves.toEqual({ kind: "cancelled" });
  expect(mockDelete).not.toHaveBeenCalled();
});

it("removes the copy when it can't be read, and logs neither its name nor its path", async () => {
  picker.mockResolvedValue(asset("Secret list.csv"));
  mockText.mockRejectedValueOnce(new Error("unreadable"));
  await expect(pickCsvFile()).resolves.toEqual({ kind: "failed" });
  expect(mockDelete).toHaveBeenCalledTimes(1);
  const logged = JSON.stringify(jest.mocked(logError).mock.calls.map(([what, , context]) => [what, context]));
  expect(logged).not.toContain("Secret");
  expect(logged).not.toContain("file://");
});
