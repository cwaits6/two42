import { editableSummary, summaryBlocks, summaryParagraphs } from "./aboutSummary";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const paragraph = (...content: unknown[]) => ({
  id: "b1",
  type: "paragraph",
  props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
  content,
  children: [],
});
const stored = (...blocks: unknown[]) => JSON.stringify(blocks);

describe("summaryParagraphs", () => {
  it("shows stored blocks as paragraphs, headings and list items", () => {
    const body = stored(
      { type: "heading", props: { level: 2 }, content: [text("Welcome")] },
      paragraph(text("We meet "), text("weekly", { bold: true }), text(".")),
      { type: "bulletListItem", content: [text("Bring a friend")] },
    );
    expect(summaryParagraphs(body)).toEqual([
      { kind: "heading", text: "Welcome" },
      { kind: "text", text: "We meet weekly." },
      { kind: "bullet", text: "Bring a friend" },
    ]);
  });

  it.each([null, "", "<p>An older body</p>", '{"not":"blocks"}'])("shows %p as not written, as the web does", (body) => {
    expect(summaryParagraphs(body)).toEqual([]);
  });
});

describe("editableSummary", () => {
  it("starts blank when nothing is saved or the body is not blocks", () => {
    expect(editableSummary(null)).toEqual({ editable: true, text: "" });
    expect(editableSummary("<p>An older body</p>")).toEqual({ editable: true, text: "" });
    expect(editableSummary("[]")).toEqual({ editable: true, text: "" });
  });

  it("reads plain paragraphs as one line each, default styles and all", () => {
    const body = stored(paragraph(text("First "), text("line", { textColor: "default" })), paragraph(), paragraph(text("Third")));
    expect(editableSummary(body)).toEqual({ editable: true, text: "First line\n\nThird" });
  });

  it("reads a paragraph with the editor's default settings as plain text", () => {
    const props = { textAlignment: "left", textColor: "default", backgroundColor: "default" };
    expect(editableSummary(stored({ ...paragraph(text("One")), props }))).toEqual({ editable: true, text: "One" });
  });

  it.each([
    ["a heading", { type: "heading", props: { level: 2 }, content: [text("Welcome")] }],
    ["a list item", { type: "bulletListItem", content: [text("One")] }],
    ["a quote", { type: "quote", content: [text("One")] }],
    ["bold text", paragraph(text("One", { bold: true }))],
    ["colored text", paragraph(text("One", { textColor: "red" }))],
    ["a link", paragraph({ type: "link", href: "https://example.test", content: [text("One")] })],
    ["a line break inside a paragraph", paragraph(text("One\nTwo"))],
    ["a centered paragraph", { ...paragraph(text("One")), props: { textAlignment: "center" } }],
    ["a colored paragraph", { ...paragraph(text("One")), props: { textColor: "red" } }],
    ["a paragraph with a background", { ...paragraph(text("One")), props: { backgroundColor: "yellow" } }],
    ["a nested block", { ...paragraph(text("One")), children: [paragraph(text("Two"))] }],
    ["a block of another kind", { type: "image", props: { url: "https://example.test/a.png" } }],
    ["something that is not a block", "text"],
  ])("leaves a summary with %s to the web", (_what, block) => {
    expect(editableSummary(stored(paragraph(text("Plain")), block))).toEqual({ editable: false });
  });
});

describe("summaryBlocks", () => {
  it("writes a paragraph for each line, which reads back as the same text", () => {
    const written = summaryBlocks("First line\n\nThird  \n\n");
    expect(JSON.parse(written)).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "First line", styles: {} }] },
      { type: "paragraph", content: [] },
      { type: "paragraph", content: [{ type: "text", text: "Third", styles: {} }] },
    ]);
    expect(editableSummary(written)).toEqual({ editable: true, text: "First line\n\nThird" });
    expect(summaryParagraphs(written).map((p) => p.text)).toEqual(["First line", "Third"]);
  });

  it("writes no blocks for no text, so the page says the summary is not written", () => {
    expect(summaryBlocks("  \n ")).toBe("[]");
    expect(summaryParagraphs(summaryBlocks(""))).toEqual([]);
  });
});
