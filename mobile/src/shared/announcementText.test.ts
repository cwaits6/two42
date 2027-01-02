import { announcementParagraphs, announcementPreview } from "./announcementText";

describe("announcementParagraphs", () => {
  it("reads editor blocks, nested list items included", () => {
    const blocks = JSON.stringify([
      { type: "heading", content: [{ type: "text", text: "Potluck" }] },
      { type: "paragraph", content: [{ type: "text", text: "Bring a " }, { type: "text", text: "dish", styles: { bold: true } }] },
      { type: "bulletListItem", content: "Mains", children: [{ type: "bulletListItem", content: [{ text: "Sides" }] }] },
      { type: "paragraph", content: [] },
    ]);
    expect(announcementParagraphs(blocks)).toEqual([
      { kind: "heading", text: "Potluck" },
      { kind: "text", text: "Bring a dish" },
      { kind: "bullet", text: "Mains" },
      { kind: "bullet", text: "Sides" },
    ]);
  });

  it("reads older HTML posts as plain text, tags and entities gone", () => {
    expect(announcementParagraphs("<p>Tea &amp; coffee</p><ul><li>One</li></ul><script>x</script>")).toEqual([
      { kind: "text", text: "Tea & coffee" },
      { kind: "bullet", text: "One" },
    ]);
  });

  it("decodes numeric character references once", () => {
    expect(announcementParagraphs("<p>We&#8217;re here &#x2014; &AMP; &amp;#39;</p>")).toEqual([
      { kind: "text", text: "We\u2019re here \u2014 & &#39;" },
    ]);
  });

  it("previews every format as plain text, with no marks", () => {
    const link = { type: "link", href: "https://example.test", content: [{ type: "text", text: "the map", styles: { bold: true } }] };
    for (const type of ["paragraph", "heading", "bulletListItem", "numberedListItem", "quote"]) {
      const block = { type, props: { level: 2, start: 4 }, content: [{ type: "text", text: "See ", styles: { bold: true, italic: true } }, link] };
      expect(announcementPreview(JSON.stringify([block]))).toBe("See the map");
    }
    for (const tag of ["p", "h2", "h3", "li", "blockquote"]) {
      expect(announcementPreview(`<${tag}><b><i>See</i></b> <a href="https://example.test">the map</a></${tag}>`)).toBe("See the map");
    }
  });

  it("reads plain text, which is what the seed stores", () => {
    expect(announcementPreview("RSVP on the calendar.")).toBe("RSVP on the calendar.");
    expect(announcementParagraphs(null)).toEqual([]);
  });
});
