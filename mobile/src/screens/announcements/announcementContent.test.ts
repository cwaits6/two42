import { announcementParagraphs } from "@/shared/announcementText";
import { publishFields } from "@/shared/announcements";

import { contentBlocks, editableContent, listedDate, successMessage, zoneName } from "./announcementContent";
import { managesAnnouncements } from "./managesAnnouncements";

const text = (value: string, styles: object = {}) => ({ type: "text", text: value, styles });
const paragraph = (...content: object[]) => ({ type: "paragraph", content });

describe("editableContent", () => {
  it("opens a new announcement and one with no content blank", () => {
    expect(editableContent(undefined)).toEqual({ editable: true, text: "" });
    expect(editableContent("[]")).toEqual({ editable: true, text: "" });
  });

  it("edits content that is only plain paragraphs, one to a line", () => {
    const stored = JSON.stringify([paragraph(text("First")), paragraph(), paragraph(text("Third"))]);
    expect(editableContent(stored)).toEqual({ editable: true, text: "First\n\nThird" });
  });

  it.each([
    ["a heading", { type: "heading", props: { level: 2 }, content: [text("Books")] }],
    ["a list", { type: "bulletListItem", content: [text("One")] }],
    ["a quote", { type: "quote", content: [text("Said")] }],
    ["bold text", paragraph(text("Loud", { bold: true }))],
    ["a link", paragraph({ type: "link", href: "https://example.test", content: [text("here")] })],
    ["a nested block", { ...paragraph(text("Parent")), children: [paragraph(text("Child"))] }],
  ])("leaves content with %s to the web", (_name, block) => {
    expect(editableContent(JSON.stringify([paragraph(text("Plain")), block]))).toEqual({ editable: false });
  });

  it("leaves an older HTML body to the web, which keeps it as stored", () => {
    expect(editableContent("<p>An older <b>post</b></p>")).toEqual({ editable: false });
  });
});

describe("contentBlocks", () => {
  it("writes a paragraph for each line, which the app and the web read back the same", () => {
    const stored = contentBlocks("Bring a dessert.\n\nDoors open at six.");
    expect(JSON.parse(stored)).toEqual([
      paragraph(text("Bring a dessert.")),
      { type: "paragraph", content: [] },
      paragraph(text("Doors open at six.")),
    ]);
    expect(editableContent(stored)).toEqual({ editable: true, text: "Bring a dessert.\n\nDoors open at six." });
    expect(announcementParagraphs(stored).map((p) => p.text)).toEqual(["Bring a dessert.", "Doors open at six."]);
  });

  it("stores no text as an empty list, as the web form does", () => {
    expect(contentBlocks("  \n ")).toBe("[]");
  });
});

describe("publishFields as the form uses it", () => {
  const zone = "America/New_York";
  const now = new Date("2026-12-06T17:00:00.000Z");

  it("stores a draft unpublished with no date, and a schedule at the church's wall-clock time", () => {
    expect(publishFields("draft", "", zone, now)).toEqual({ ok: true, is_published: false, published_at: null });
    expect(publishFields("schedule", "2026-12-07T09:00", zone, now)).toEqual({
      ok: true,
      is_published: true,
      published_at: "2026-12-07T14:00:00.000Z",
    });
  });

  it("refuses a time that has passed, in the web's words", () => {
    expect(publishFields("schedule", "2026-12-06T08:00", zone, now)).toEqual({
      ok: false,
      error: "Enter a time that hasn't passed yet.",
    });
  });

  it("keeps the first publish date when a published announcement is saved again", () => {
    const previous = { is_published: true, published_at: "2026-12-01T12:00:00.000Z" };
    expect(publishFields("now", "", zone, now, previous)).toEqual({
      ok: true,
      is_published: true,
      published_at: "2026-12-01T12:00:00.000Z",
    });
  });
});

describe("successMessage", () => {
  it("uses the web form's words for each choice", () => {
    expect(successMessage("draft", null, "America/New_York")).toBe("Draft saved.");
    expect(successMessage("now", "2026-12-06T17:00:00.000Z", "America/New_York")).toBe("Announcement published.");
    expect(successMessage("schedule", "2026-12-07T14:00:00.000Z", "America/New_York")).toMatch(
      /^Announcement scheduled for Monday, December 7(,| at) 9:00\sAM, .+\.$/,
    );
  });
});

describe("zoneName", () => {
  it("falls back to the zone's id for a zone the phone has no name for", () => {
    expect(zoneName("Not/A_Zone")).toBe("Not/A Zone");
  });
});

describe("listedDate", () => {
  it("dates a draft by when it was made and a scheduled one by when it goes out", () => {
    const created = "2026-12-01T17:00:00.000Z";
    const later = "2027-01-04T17:00:00.000Z";
    expect(listedDate({ is_published: false, published_at: null, created_at: created }, "America/New_York")).toBe(
      "Dec 1, 2026",
    );
    expect(listedDate({ is_published: true, published_at: later, created_at: created }, "America/New_York")).toBe(
      "Jan 4, 2027",
    );
  });
});

describe("managesAnnouncements", () => {
  it("is a leader or whoever holds Manage announcements, and nobody else", () => {
    expect(managesAnnouncements({ isLeader: true, permissions: [] })).toBe(true);
    expect(managesAnnouncements({ isLeader: false, permissions: ["announcements"] })).toBe(true);
    expect(managesAnnouncements({ isLeader: false, permissions: ["calendar"] })).toBe(false);
  });
});
