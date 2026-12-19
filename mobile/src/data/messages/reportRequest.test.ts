import { buildReport, earlierChoices, REPORT_EARLIER_OFFERED, REPORT_NOTE_MAX, REPORT_TEXT_MAX, reportable } from "./reportRequest";
import type { ChatMessage } from "./types";

const message = (id: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  senderId: "ann",
  mine: false,
  text: `text ${id}`,
  mentions: [],
  at: "2026-03-05T15:00:00Z",
  edited: false,
  deleted: false,
  removedByChurch: false,
  removedBy: null,
  status: "sent",
  reactions: [],
  replyTo: null,
  photos: [],
  ...more,
});

describe("reportable", () => {
  it("is someone else's sent message with words or a photo", () => {
    expect(reportable(message("m1"))).toBe(true);
    expect(reportable(message("m1", { text: "", photos: [{ id: "p", w: 1, h: 1 }] }))).toBe(true);
    expect(reportable(message("m1", { mine: true }))).toBe(false);
    expect(reportable(message("m1", { deleted: true }))).toBe(false);
    expect(reportable(message("m1", { removedByChurch: true }))).toBe(false);
    expect(reportable(message("m1", { status: "failed" }))).toBe(false);
    expect(reportable(message("m1", { text: "  " }))).toBe(false);
  });
});

describe("earlierChoices", () => {
  it("offers the messages before the reported one, anyone's, newest last, and none that are gone or unsent", () => {
    const messages = [
      message("a", { mine: true }),
      message("b", { deleted: true }),
      message("c", { removedByChurch: true }),
      message("d"),
      message("r"),
      message("after"),
    ];
    expect(earlierChoices(messages, "r").map((m) => m.id)).toEqual(["a", "d"]);
    expect(earlierChoices(messages, "a")).toEqual([]);
    expect(earlierChoices(messages, "missing")).toEqual([]);
  });

  it("offers at most the newest ten", () => {
    const messages = [...Array.from({ length: 14 }, (_, i) => message(`e${i}`)), message("r")];
    const offered = earlierChoices(messages, "r");
    expect(offered).toHaveLength(REPORT_EARLIER_OFFERED);
    expect(offered[0].id).toBe("e4");
  });
});

describe("buildReport", () => {
  it("sends the text, the photo count, the chosen earlier messages and the note, as the route takes them", () => {
    const reported = message("r", { text: " Hello ", photos: [{ id: "p1", w: 1, h: 1 }, { id: "p2", w: 1, h: 1 }] });
    const chosen = [message("a", { mine: true }), message("b", { text: "", photos: [{ id: "p3", w: 1, h: 1 }] })];
    expect(buildReport(reported, chosen, "  Please look  ")).toEqual({
      messageId: "r",
      text: "Hello",
      note: "Please look",
      earlier: [
        { messageId: "a", text: "text a", hasPhoto: false },
        { messageId: "b", text: null, hasPhoto: true },
      ],
      photoCount: 2,
    });
  });

  it("keeps to the route's limits: five earlier messages, ten photos, and the text and note lengths", () => {
    const photos = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, w: 1, h: 1 }));
    const reported = message("r", { text: "x".repeat(REPORT_TEXT_MAX + 10), photos });
    const chosen = Array.from({ length: 7 }, (_, i) => message(`e${i}`));
    const report = buildReport(reported, chosen, "n".repeat(REPORT_NOTE_MAX + 5));
    expect(report.earlier.map((e) => e.messageId)).toEqual(["e2", "e3", "e4", "e5", "e6"]);
    expect(report.photoCount).toBe(10);
    expect(report.text).toHaveLength(REPORT_TEXT_MAX);
    expect(report.note).toHaveLength(REPORT_NOTE_MAX);
  });

  it("counts an emoji as one character, as the server does", () => {
    const report = buildReport(message("r", { text: "😀".repeat(REPORT_TEXT_MAX + 1) }), [], "");
    expect([...(report.text ?? "")]).toHaveLength(REPORT_TEXT_MAX);
    expect(report.note).toBeNull();
  });

  it("never sends the reported message as an earlier one, or one that is gone", () => {
    const reported = message("r");
    const report = buildReport(reported, [reported, message("d", { deleted: true }), message("ok")], "");
    expect(report.earlier.map((e) => e.messageId)).toEqual(["ok"]);
  });
});
