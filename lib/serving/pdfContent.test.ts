import { describe, expect, it } from "vitest";
import { isPdf } from "./pdfContent";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("isPdf", () => {
  it.each([
    "%PDF-1.4\n1 0 obj\nendobj\nstartxref\n9\n%%EOF",
    "%PDF-1.4\nstartxref\n9\n%%EOF\n",
    // Saved again by an editor, which adds a second end.
    "%PDF-1.7\nstartxref\n9\n%%EOF\n2 0 obj\nstartxref\n90\n%%EOF\r\n\0\0",
  ])("takes a whole PDF", (text) => {
    expect(isPdf(bytes(text))).toBe(true);
  });

  it.each([
    ["an empty file", ""],
    ["text", "Hello, this is only named .pdf"],
    ["a page that quotes a PDF", "<html>%PDF-1.4 startxref %%EOF"],
    ["a header alone", "%PDF-1.4"],
    ["one cut short", "%PDF-1.4\n1 0 obj\nendobj\nstartxref\n9\n"],
    ["one with no table", "%PDF-1.4\n%%EOF"],
    ["one whose end comes first", "%PDF-1.4\n%%EOF\nstartxref"],
  ])("refuses %s", (_name, text) => {
    expect(isPdf(bytes(text))).toBe(false);
  });
});
