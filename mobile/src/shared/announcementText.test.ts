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

  it("reads plain text, which is what the seed stores", () => {
    expect(announcementPreview("RSVP on the calendar.")).toBe("RSVP on the calendar.");
    expect(announcementParagraphs(null)).toEqual([]);
  });
});
