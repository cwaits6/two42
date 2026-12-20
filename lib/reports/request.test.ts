import { describe, expect, it } from "vitest";
import { contentReportErrorStatus, parseContentReport } from "./request";

const ID = "aaaaaaaa-1111-4111-8111-111111111111";

describe("parseContentReport", () => {
  it("takes each kind, trims the note, and drops an empty one", () => {
    expect(parseContentReport({ kind: "prayer_comment", id: ID.toUpperCase(), note: "  why  " })).toEqual({
      kind: "prayer_comment",
      id: ID,
      note: "why",
    });
    expect(parseContentReport({ kind: "profile", id: ID, note: "   " })?.note).toBeNull();
    expect(parseContentReport({ kind: "profile", id: ID })?.note).toBeNull();
  });

  it("counts the note's length in characters, as the database does", () => {
    expect(parseContentReport({ kind: "profile", id: ID, note: "😀".repeat(1000) })).not.toBeNull();
    expect(parseContentReport({ kind: "profile", id: ID, note: "😀".repeat(1001) })).toBeNull();
  });

  it.each([null, [], {}, { kind: "message", id: ID }, { kind: "profile", id: "x" }, { kind: "profile", id: ID, note: 1 }])(
    "refuses %j",
    (body) => expect(parseContentReport(body)).toBeNull(),
  );
});

describe("contentReportErrorStatus", () => {
  it.each([
    ["CR003", 403],
    ["CR004", 403],
    ["CR005", 400],
    ["CR006", 404],
    [undefined, 500],
  ])("%s is %i", (code, status) => expect(contentReportErrorStatus(code)).toBe(status));
});
