import { getDocumentAsync } from "expo-document-picker";

import { pickCsvFile } from "./csvFile";

const mockDelete = jest.fn();
const mockText = jest.fn(async () => "Email\nana@example.com");

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  File: function File(uri: string) {
    return { uri, exists: true, text: mockText, delete: mockDelete };
  },
}));

const picker = jest.mocked(getDocumentAsync);
const choose = (name: string, mimeType?: string) =>
  picker.mockResolvedValue({ canceled: false, assets: [{ name, mimeType, uri: "file:///CACHE/DocumentPicker/chosen", lastModified: 0 }] });

beforeEach(() => jest.clearAllMocks());

it("lets every file be chosen, so none is greyed out for the type Android gives it", async () => {
  choose("people.csv", "text/csv");
  await pickCsvFile();
  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ type: "*/*" }));
});

it.each(["text/csv", "application/vnd.ms-excel", "text/plain", "application/octet-stream", "text/comma-separated-values", undefined])(
  "reads a .csv file Android calls %s, then removes the app's copy",
  async (type) => {
    choose("People.CSV", type);
    await expect(pickCsvFile()).resolves.toEqual({ kind: "picked", name: "People.CSV", text: "Email\nana@example.com" });
    expect(mockDelete).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["people.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["people.xls", "application/vnd.ms-excel"],
  ["people.pdf", "application/pdf"],
  ["people.csv.txt", "text/plain"],
])("refuses %s unread, and removes the app's copy", async (name, type) => {
  choose(name, type);
  await expect(pickCsvFile()).resolves.toEqual({ kind: "notCsv" });
  expect(mockText).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it("does nothing when the picker is closed", async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  await expect(pickCsvFile()).resolves.toEqual({ kind: "cancelled" });
  expect(mockDelete).not.toHaveBeenCalled();
});
