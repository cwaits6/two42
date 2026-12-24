import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HostNote } from "@/lib/events/hostNotes";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { HostNotes } = await import("./HostNotes");

const note = (over: Partial<HostNote>): HostNote => ({
  id: "n1", note: "Snow.\nStay home.", told_at: "2027-01-04T15:00:00Z", first_name: "Ruth", last_name: "Bell", preferred_name: null, suffix: null, ...over,
});
const html = (notes: HostNote[] | null) => renderToStaticMarkup(createElement(HostNotes, { notes, timeZone: "UTC" }));

describe("HostNotes", () => {
  it("shows each note whole, in the order it was given, with its line breaks", () => {
    const shown = html([note({ id: "n2", note: "Back on", told_at: "2027-01-06T15:00:00Z", first_name: null, last_name: null }), note({})]);
    expect(shown.indexOf("Note from a host, January 6:")).toBeLessThan(shown.indexOf("Note from Ruth Bell, January 4:"));
    expect(shown).toContain("whitespace-pre-line");
    expect(shown).toContain("Snow.\nStay home.");
  });
  it("shows nothing without a note", () => expect(html([])).toBe(""));
  it("says when they can't be loaded", () => {
    expect(html(null).replace(/<[^>]+>/g, "")).toBe("Couldn&#x27;t load notes from hosts. Try again.");
  });
});
