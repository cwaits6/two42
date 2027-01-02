import { publishFields } from "@/shared/announcements";

import { listedDate, successMessage, zoneName } from "./announcementContent";
import { managesAnnouncements } from "./managesAnnouncements";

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
