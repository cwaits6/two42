// @vitest-environment jsdom
// The phone app and the announcement email read and write content with
// announcement-format.ts; these hold it to what the website's editor does.
import { describe, expect, it } from "vitest";
import { readContent, storedBlocks } from "@/supabase/functions/_shared/announcement-format";
import groupASummary from "./fixtures/group-a-summary.json";
import { normalizeBlocks } from "./normalizeBlocks";
import { renderBlocksToFullHTML } from "./renderBlocks";
import type { CuratedPartialBlock } from "./schema";

const text = (t: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: t, styles });
const look = { backgroundColor: "yellow", textColor: "red", textAlignment: "center" };

const EVERY_FORMAT = [
  { id: "a", type: "heading", props: { ...look, level: 1 }, content: [text("Big")], children: [] },
  { id: "b", type: "heading", props: { level: 2, isToggleable: false }, content: [text("Large")], children: [] },
  { id: "c", type: "heading", props: { level: 5 }, content: [text("Small")], children: [] },
  {
    id: "d",
    type: "paragraph",
    props: look,
    content: [
      text("plain "),
      text("bold", { bold: true, textColor: "red" }),
      text(" both", { bold: true, italic: true }),
      { type: "link", href: "https://example.test/", content: [text("a "), text("link", { italic: true })] },
      { type: "link", content: [text(" no address")] },
    ],
    children: [],
  },
  {
    id: "e",
    type: "bulletListItem",
    props: look,
    content: [text("one")],
    children: [
      { id: "f", type: "numberedListItem", props: { start: 4 }, content: [text("four")], children: [] },
      { id: "g", type: "numberedListItem", props: {}, content: [text("five")], children: [{ id: "h", type: "paragraph", content: [text("under")], children: [] }] },
    ],
  },
  { id: "i", type: "quote", props: look, content: [text("said")], children: [] },
  { id: "j", type: "table", content: { type: "tableContent", rows: [{ cells: [[text("Name")], [], [text("Role", { bold: true })]] }] }, children: [] },
  { id: "k", type: "image", props: { url: "https://x/a.png", caption: "Picnic" }, children: [] },
  { id: "l", type: "divider", children: [] },
  { id: "m", type: "paragraph", content: [], children: [] },
];

/** The same document with neighboring text of one style as one piece, which looks the same. */
function joined(blocks: CuratedPartialBlock[]): unknown {
  type Inline = { type: string; text?: string; styles?: unknown; content?: Inline[] };
  const join = (items: Inline[]): Inline[] =>
    items.reduce<Inline[]>((out, item) => {
      const last = out.at(-1);
      if (item.type !== "text") return [...out, { ...item, content: join(item.content ?? []) }];
      if (last?.type === "text" && JSON.stringify(last.styles) === JSON.stringify(item.styles)) {
        return [...out.slice(0, -1), { ...last, text: `${last.text}${item.text}` }];
      }
      return [...out, item];
    }, []);
  return blocks.map((block) => ({
    ...block,
    content: join(block.content as Inline[]),
    children: joined((block.children ?? []) as CuratedPartialBlock[]),
  }));
}

/** The website's page of it, without the list ids it makes up each time. */
const shown = (blocks: CuratedPartialBlock[]) => renderBlocksToFullHTML(blocks).replace(/bn-export-list-[0-9a-f-]{36}/g, "list");

describe.each([
  ["the stored Group A summary", groupASummary as unknown[]],
  ["a document with every format", EVERY_FORMAT as unknown[]],
])("announcement-format on %s", (_name, document) => {
  const written = storedBlocks(readContent(JSON.stringify(document))) as CuratedPartialBlock[];

  it("keeps and drops what the website's editor does", () => {
    expect(written).toEqual(joined(normalizeBlocks(document)));
  });

  it("writes blocks the website shows as it shows the original", () => {
    expect(shown(written)).toBe(shown(joined(normalizeBlocks(document)) as CuratedPartialBlock[]));
  });
});

describe("an older announcement the app saves", () => {
  it("shows its formatting on the website", () => {
    const written = storedBlocks(
      readContent('<h1>Big</h1><p>Be <b>on</b> <i>time</i>, <a href="https://example.test/">see</a></p><ol start="3"><li>c<ul><li>d</li></ul></li></ol><blockquote>q</blockquote>'),
    );
    const page = new DOMParser().parseFromString(renderBlocksToFullHTML(written as CuratedPartialBlock[]), "text/html");
    const words = (selector: string) => [...page.querySelectorAll(selector)].map((el) => el.textContent);
    expect(words("h2")).toEqual(["Big"]);
    expect(words("strong")).toEqual(["on"]);
    expect(words("em")).toEqual(["time"]);
    expect(page.querySelector("a")?.getAttribute("href")).toBe("https://example.test/");
    expect(page.querySelector('[data-content-type="numberedListItem"]')?.getAttribute("data-start")).toBe("3");
    expect(words('[data-content-type="numberedListItem"] ~ .bn-block-group [data-content-type="bulletListItem"]')).toEqual(["d"]);
    expect(words("blockquote")).toEqual(["q"]);
  });

  it("starts each of two adjoining numbered lists at its own number on the website", () => {
    const written = storedBlocks(readContent('<ol><li>a</li><li>b</li></ol><ol start="5"><li>c</li></ol><ol><li>d</li></ol>'));
    const page = new DOMParser().parseFromString(renderBlocksToFullHTML(written as CuratedPartialBlock[]), "text/html");
    const numbers = [...page.querySelectorAll('[data-content-type="numberedListItem"]')].map((el) => el.getAttribute("data-index"));
    expect(numbers).toEqual(["1", "2", "5", "1"]);
  });
});
