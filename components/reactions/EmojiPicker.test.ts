import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import EmojiPicker from "./EmojiPicker";

describe("EmojiPicker", () => {
  const html = renderToStaticMarkup(createElement(EmojiPicker, { onSelect: () => {} }));

  it("offers a labelled search field", () => {
    expect(html).toMatch(/<input[^>]*type="search"/);
    expect(html).toContain('aria-label="Search emoji"');
    expect(html).toContain('placeholder="Search emoji"');
  });

  it("says it is loading until the emoji list arrives", () => {
    expect(html).toContain("Loading…");
    expect(html).not.toContain("No emoji found.");
  });
});
