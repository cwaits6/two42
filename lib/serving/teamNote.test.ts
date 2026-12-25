import { describe, expect, it } from "vitest";
import { teamNote, teamNoteHeading, type TeamNoteRow } from "./teamNote";

const row = (over: Partial<TeamNoteRow> = {}): TeamNoteRow => ({
  note: "Nursery is short this month.\nTwo rooms need help.",
  sent_at: "2026-11-02T03:30:00Z",
  sender_first_name: "Ava",
  sender_last_name: "Sampleton",
  sender_preferred_name: null,
  sender_suffix: null,
  ...over,
});

describe("teamNoteHeading", () => {
  it("names the person who sent the note", () => {
    expect(teamNoteHeading(row())).toBe("Note from Ava Sampleton");
  });

  it("uses the name the sender goes by", () => {
    expect(teamNoteHeading(row({ sender_preferred_name: "Avie" }))).toBe("Note from Avie Sampleton");
  });

  it("names nobody once the sender's account is deleted", () => {
    const gone = row({ sender_first_name: null, sender_last_name: null, sender_preferred_name: null, sender_suffix: null });
    expect(teamNoteHeading(gone)).toBe("Note to the team");
  });
});

describe("teamNote", () => {
  it("dates the note by the church's day, not the server's", () => {
    // 03:30 UTC on the 2nd is still the 1st in New York.
    expect(teamNote(row(), "America/New_York").sentOn).toBe("2026-11-01");
    expect(teamNote(row(), "UTC").sentOn).toBe("2026-11-02");
    expect(teamNote(row(), "Pacific/Auckland").sentOn).toBe("2026-11-02");
  });

  it("keeps the note as written, with its line breaks", () => {
    expect(teamNote(row(), "America/New_York")).toEqual({
      heading: "Note from Ava Sampleton",
      sentOn: "2026-11-01",
      note: "Nursery is short this month.\nTwo rooms need help.",
    });
  });
});
