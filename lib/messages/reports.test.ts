import { describe, expect, it } from "vitest";
import { messagesErrorStatus, parseReportRequest, REPORT_NOTE_MAX, REPORT_TEXT_MAX } from "@/lib/messages/reports";

const MESSAGE = "8c0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";

describe("parseReportRequest", () => {
  it("trims the text and note, and drops an empty note", () => {
    expect(parseReportRequest({ messageId: MESSAGE, text: "  hi  ", note: "  " })).toEqual({
      messageId: MESSAGE,
      text: "hi",
      note: null,
    });
    expect(parseReportRequest({ messageId: MESSAGE, text: "hi", note: " rude " })?.note).toBe("rude");
  });

  it("refuses a missing or malformed message id", () => {
    expect(parseReportRequest({ text: "hi" })).toBeNull();
    expect(parseReportRequest({ messageId: "nope", text: "hi" })).toBeNull();
    expect(parseReportRequest(null)).toBeNull();
  });

  it("refuses blank or over-long text and an over-long note", () => {
    expect(parseReportRequest({ messageId: MESSAGE, text: "   " })).toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "x".repeat(REPORT_TEXT_MAX + 1) })).toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "x".repeat(REPORT_TEXT_MAX) })).not.toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "hi", note: "x".repeat(REPORT_NOTE_MAX + 1) })).toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "hi", note: 5 })).toBeNull();
  });

  it("counts characters the way the database does, not UTF-16 units", () => {
    expect(parseReportRequest({ messageId: MESSAGE, text: "😀".repeat(REPORT_TEXT_MAX) })).not.toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "hi", note: "😀".repeat(REPORT_NOTE_MAX) })).not.toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, text: "😀".repeat(REPORT_TEXT_MAX + 1) })).toBeNull();
  });
});

describe("messagesErrorStatus", () => {
  it("maps each Messages error to its status", () => {
    expect(messagesErrorStatus("MS001")).toBe(403);
    expect(messagesErrorStatus("MS003")).toBe(403);
    expect(messagesErrorStatus("MS005")).toBe(400);
    expect(messagesErrorStatus("MS006")).toBe(404);
    expect(messagesErrorStatus("XX000")).toBe(500);
    expect(messagesErrorStatus(undefined)).toBe(500);
  });
});
