import { describe, expect, it, vi } from "vitest";
import {
  listOpenReports,
  listRemovedReports,
  messagesErrorStatus,
  parseReportRequest,
  REPORT_EARLIER_MAX,
  REPORT_NOTE_MAX,
  REPORT_PHOTOS_MAX,
  REPORT_TEXT_MAX,
} from "@/lib/messages/reports";

const MESSAGE = "8c0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";

describe("parseReportRequest", () => {
  it("trims the text and note, and drops an empty note", () => {
    expect(parseReportRequest({ messageId: MESSAGE, text: "  hi  ", note: "  " })).toEqual({
      messageId: MESSAGE,
      text: "hi",
      note: null,
      earlier: [],
      photoCount: 0,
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

describe("parseReportRequest with earlier messages and photos", () => {
  const A = "1a0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";
  const B = "2b0f5b3e-6f0a-4a5e-9d7b-2f1c3a4b5c6d";

  it("takes a photo with no words, and still needs one or the other", () => {
    expect(parseReportRequest({ messageId: MESSAGE, photoCount: 1 })).toMatchObject({ text: null, photoCount: 1 });
    expect(parseReportRequest({ messageId: MESSAGE, text: " ", photoCount: 1 })?.text).toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE })).toBeNull();
    expect(parseReportRequest({ messageId: MESSAGE, photoCount: 0 })).toBeNull();
  });

  it("refuses a photo count that isn't a whole number from 0 to the most a report carries", () => {
    for (const photoCount of [-1, 1.5, REPORT_PHOTOS_MAX + 1, "2", null]) {
      expect(parseReportRequest({ messageId: MESSAGE, text: "hi", photoCount })).toBeNull();
    }
    expect(parseReportRequest({ messageId: MESSAGE, text: "hi", photoCount: REPORT_PHOTOS_MAX })).not.toBeNull();
  });

  it("trims each earlier message and keeps whether it had a photo", () => {
    expect(
      parseReportRequest({
        messageId: MESSAGE,
        text: "hi",
        earlier: [{ messageId: A, text: " before " }, { messageId: B, hasPhoto: true }, { messageId: MESSAGE.replace("8", "9"), text: "x", hasPhoto: true }],
      })?.earlier,
    ).toEqual([
      { messageId: A, text: "before", hasPhoto: false },
      { messageId: B, text: null, hasPhoto: true },
      { messageId: MESSAGE.replace("8", "9"), text: "x", hasPhoto: true },
    ]);
  });

  it("refuses earlier messages that can't be stored", () => {
    const withEarlier = (earlier: unknown) => parseReportRequest({ messageId: MESSAGE, text: "hi", earlier });
    expect(withEarlier("nope")).toBeNull();
    expect(withEarlier([null])).toBeNull();
    expect(withEarlier([{ messageId: "nope", text: "x" }])).toBeNull();
    expect(withEarlier([{ messageId: A }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: "  " }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: "  ", hasPhoto: false }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: 5 }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: "x", hasPhoto: "yes" }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: "x".repeat(REPORT_TEXT_MAX + 1) }])).toBeNull();
    expect(withEarlier([{ messageId: A, text: "x" }, { messageId: A.toUpperCase(), text: "y" }])).toBeNull();
    expect(withEarlier([{ messageId: MESSAGE, text: "the reported message itself" }])).toBeNull();
    const many = Array.from({ length: REPORT_EARLIER_MAX + 1 }, (_, n) => ({ messageId: `${n}${A.slice(1)}`, text: "x" }));
    expect(withEarlier(many)).toBeNull();
    expect(withEarlier(many.slice(0, REPORT_EARLIER_MAX))?.earlier).toHaveLength(REPORT_EARLIER_MAX);
  });
});

function reportsClient(rows: unknown[] | null, error: { message: string } | null = null) {
  const calls: unknown[][] = [];
  let range: [number, number] | null = null;
  const chain: Record<string, unknown> = {
    then: (resolve: (value: unknown) => void) => {
      const data = rows && range ? rows.slice(range[0], range[1] + 1) : rows;
      range = null;
      resolve({ data, error });
    },
  };
  for (const method of ["select", "eq", "is", "gte", "order", "range"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      if (method === "range") range = args as [number, number];
      return chain;
    };
  }
  return { client: { from: (table: string) => (calls.push(["from", table]), chain) } as never, calls };
}

describe("listOpenReports", () => {
  it("reads the church's open reports and puts each one's earlier messages oldest first", async () => {
    const earlier = (position: number) => ({ position, body: `m${position}`, has_photo: false, sender: null });
    const { client, calls } = reportsClient([{ id: "r1", earlier: [earlier(3), earlier(1), earlier(2)] }, { id: "r2", earlier: [] }]);
    const reports = await listOpenReports(client, "org-1");
    expect(reports?.[0].earlier.map((message) => message.body)).toEqual(["m1", "m2", "m3"]);
    expect(reports?.[1].earlier).toEqual([]);
    expect(calls).toContainEqual(["eq", "org_id", "org-1"]);
    expect(calls).toContainEqual(["is", "resolved_at", null]);
    expect(calls).toContainEqual(["select", expect.stringContaining("message_deleted")]);
  });

  it("is null when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await listOpenReports(reportsClient(null, { message: "boom" }).client, "org-1")).toBeNull();
  });
});

describe("listRemovedReports", () => {
  it("reads the church's reports closed as removed in the last 30 days, one per message", async () => {
    const { client, calls } = reportsClient([
      { id: "r1", message_id: "m1", reported_text: "a" },
      { id: "r2", message_id: "m1", reported_text: "a again" },
      { id: "r3", message_id: "m2", reported_text: "b" },
    ]);
    const removed = await listRemovedReports(client, "org-1", new Date("2026-12-31T00:00:00Z"));
    expect(removed).toEqual([{ id: "r1", reported_text: "a" }, { id: "r3", reported_text: "b" }]);
    expect(calls).toContainEqual(["eq", "org_id", "org-1"]);
    expect(calls).toContainEqual(["eq", "resolution", "removed"]);
    expect(calls).toContainEqual(["gte", "resolved_at", "2026-12-01T00:00:00.000Z"]);
  });

  it("reads on past a page of reports on one message to the messages after it", async () => {
    const { client, calls } = reportsClient([
      ...Array.from({ length: 200 }, (_, n) => ({ id: `r${n}`, message_id: "m1", reported_text: "a" })),
      { id: "last", message_id: "m2", reported_text: "b" },
    ]);
    const removed = await listRemovedReports(client, "org-1");
    expect(removed).toEqual([{ id: "r0", reported_text: "a" }, { id: "last", reported_text: "b" }]);
    expect(calls.filter(([method]) => method === "range")).toEqual([["range", 0, 199], ["range", 200, 399]]);
  });

  it("is null when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await listRemovedReports(reportsClient(null, { message: "boom" }).client, "org-1")).toBeNull();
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
