import { getDocumentAsync } from "expo-document-picker";

import { logError } from "@/log";
import { PDF_MAX_BYTES } from "@/shared/teamPage";

import { pickPdf } from "./pickPdf";

const PDF = "%PDF-1.4\nstartxref\n9\n%%EOF";
const mockDelete = jest.fn();
const mockRead = jest.fn();
let mockSize = PDF.length;

jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-file-system", () => ({
  File: function File(uri: string) {
    return { uri, exists: true, size: mockSize, arrayBuffer: mockRead, delete: mockDelete };
  },
}));

const picker = jest.mocked(getDocumentAsync);
const buffer = (text: string) => new TextEncoder().encode(text).buffer;

beforeEach(() => {
  jest.clearAllMocks();
  mockSize = PDF.length;
  mockRead.mockResolvedValue(buffer(PDF));
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ name: "Secret plan.pdf", mimeType: "application/pdf", uri: "file:///CACHE/plan.pdf", lastModified: 0 }],
  });
});

it("reads the chosen PDF, then removes the app's copy of it", async () => {
  const picked = await pickPdf();
  expect(picked).toMatchObject({ kind: "picked", name: "Secret plan.pdf" });
  expect(picker).toHaveBeenCalledWith({ type: "application/pdf", copyToCacheDirectory: true, multiple: false });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it("refuses a file that is only named .pdf, and removes it", async () => {
  mockRead.mockResolvedValue(buffer("Only text."));
  expect(await pickPdf()).toEqual({ kind: "notPdf" });
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

it("takes a PDF of 10 MB, and refuses one byte more without reading it", async () => {
  mockSize = PDF_MAX_BYTES;
  expect(await pickPdf()).toMatchObject({ kind: "picked" });
  mockRead.mockClear();
  mockSize = PDF_MAX_BYTES + 1;
  expect(await pickPdf()).toEqual({ kind: "tooLarge" });
  expect(mockRead).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(2);
});

it("does nothing when the picker is closed", async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  expect(await pickPdf()).toEqual({ kind: "cancelled" });
  expect(mockDelete).not.toHaveBeenCalled();
});

it("removes the copy when it can't be read, and logs neither its name nor its path", async () => {
  mockRead.mockRejectedValue(new Error("unreadable"));
  expect(await pickPdf()).toEqual({ kind: "failed" });
  expect(mockDelete).toHaveBeenCalledTimes(1);
  const logged = JSON.stringify(jest.mocked(logError).mock.calls.map(([what, , context]) => [what, context]));
  expect(logged).not.toContain("Secret");
  expect(logged).not.toContain("file://");
});
