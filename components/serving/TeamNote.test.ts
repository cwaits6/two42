import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TEAM_NOTE_FAILED } from "@/lib/serving/teamNote";
import { TeamNote } from "./TeamNote";

const note = { heading: "Note from Ava Sampleton", sentOn: "2026-11-01", note: "Nursery is short.\nTwo rooms <need> help." };

describe("TeamNote", () => {
  it("shows who sent the note, when, and all of it under a heading", () => {
    const html = renderToStaticMarkup(createElement(TeamNote, { note, today: "2026-11-03" }));
    expect(html).toContain('<section aria-labelledby="team-note-heading"');
    expect(html).toMatch(/<h2 id="team-note-heading"[^>]*>Note from Ava Sampleton<\/h2>/);
    expect(html).toContain("Sent Sun, Nov 1");
    expect(html).toContain("Nursery is short.\nTwo rooms &lt;need&gt; help.");
    // The line breaks a person typed are kept.
    expect(html).toContain("whitespace-pre-wrap");
  });

  it("says the note couldn't be loaded rather than showing none", () => {
    const html = renderToStaticMarkup(createElement(TeamNote, { note: null, today: "2026-11-03" }));
    expect(html).toContain(TEAM_NOTE_FAILED.replaceAll("'", "&#x27;"));
    expect(html).toContain('role="status"');
    expect(html).not.toContain("<h2");
  });
});
