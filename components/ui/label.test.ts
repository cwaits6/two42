import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Label, RequiredLegend } from "./label";

function label(props: { required?: boolean }) {
  return renderToStaticMarkup(createElement(Label, { htmlFor: "name", ...props }, "Name"));
}

describe("Label", () => {
  it("marks a required field with an asterisk hidden from assistive tech", () => {
    expect(label({ required: true })).toContain(
      '<span data-slot="required-mark" aria-hidden="true" class="text-destructive">*</span>',
    );
  });

  it("keeps the mark in one inline run with the text, so a wrapped label keeps it beside the last word", () => {
    expect(label({ required: true })).toMatch(/<span>Name\u00a0<span data-slot="required-mark"/);
  });

  it("shows no marker on a field that is not required", () => {
    expect(label({})).not.toContain("*");
    expect(label({ required: false })).not.toContain("*");
  });

  it("does not pass the required flag through to the label element", () => {
    expect(label({ required: true })).not.toMatch(/<label[^>]*\srequired/);
  });
});

describe("RequiredLegend", () => {
  it("reads as plain text, with only its asterisk hidden", () => {
    const html = renderToStaticMarkup(createElement(RequiredLegend));
    expect(html).toMatch(/^<p[^>]*>/);
    expect(html).not.toMatch(/^<p[^>]*aria-hidden/);
    const readable = html.replace(/<span[^>]*aria-hidden="true"[^>]*>[^<]*<\/span>/g, "").replace(/<[^>]+>/g, "");
    expect(readable.trim()).toBe("Required");
  });
});
