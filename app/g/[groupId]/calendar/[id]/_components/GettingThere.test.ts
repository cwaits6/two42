import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GettingThere as There } from "@/lib/events/gettingThere";
import { GettingThere } from "./GettingThere";

const ruth = { id: "u1", first_name: "Ruth", last_name: "Bell", preferred_name: null, suffix: null };
const NOTHING: There = { parking: null, entrance: null, accessibility: null, contact: null, phone: null };
const html = (there: Partial<There> | null) =>
  renderToStaticMarkup(createElement(GettingThere, { there: there && { ...NOTHING, ...there } }));
const text = (there: Partial<There>) => html(there).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("GettingThere", () => {
  it("shows nothing when no field has a value, or when it couldn't be read", () => {
    expect(html({})).toBe("");
    expect(html({ parking: "  ", entrance: "" })).toBe("");
    expect(html(null)).toBe("");
  });

  it("shows only the fields that have a value, under the heading, with their line breaks", () => {
    const shown = text({ parking: "Lot B.\nNot the street.", entrance: "Side door" });
    expect(shown).toBe("|Getting there|Parking|Lot B.\nNot the street.|Entrance|Side door|");
    expect(html({ parking: "Lot B" })).toContain("whitespace-pre-line");
  });

  it("names the contact with no number and no buttons when none was given", () => {
    const shown = html({ accessibility: "Ramp at the back", contact: ruth });
    expect(shown.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|")).toBe("|Getting there|Accessibility|Ramp at the back|Contact on the day|Ruth Bell|");
    expect(shown).not.toContain("tel:");
    expect(shown).not.toContain("sms:");
  });

  it("shows the number with Call and Text when the database gave it", () => {
    const shown = html({ contact: ruth, phone: "+15550100123" });
    expect(shown).toContain('href="tel:+15550100123"');
    expect(shown).toContain('href="sms:+15550100123"');
    expect(shown.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|")).toMatch(/^\|Getting there\|Contact on the day\|Ruth Bell\|[^|]*555[^|]*\|Call\|Text\|$/);
  });

  it("shows no number without a contact to name", () => {
    expect(html({ parking: "Lot B", phone: "+15550100123" })).not.toContain("tel:");
  });
});
