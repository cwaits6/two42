import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  blockText,
  type FormattedBlock,
  isSafeLink,
  numberOf,
  readContent,
  shownBlocks,
  storedBlocks,
} from "../_shared/announcement-format.ts";
import { announcementEmail } from "../_shared/email-html.ts";

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const stored = (...blocks: unknown[]) => JSON.stringify(blocks);
/** A block in one line: its type, depth and text, with *bold*, _italic_ and [links](address). */
const line = ({ type, level, start, depth, runs }: FormattedBlock) => {
  const mark = { paragraph: "p", heading: `h${level}`, bulletListItem: "-", numberedListItem: start === undefined ? "#" : `#${start}`, quote: ">" }[type];
  const words = runs.map(({ text, bold, italic, href }) => {
    let out = text;
    if (italic) out = `_${out}_`;
    if (bold) out = `*${out}*`;
    return href === undefined ? out : `[${out}](${href})`;
  });
  return `${"  ".repeat(depth)}${mark} ${words.join("")}`;
};
const read = (content: string) => readContent(content).map(line);

Deno.test("editor blocks keep their type, level, nesting, number, styles and ids", () => {
  const content = stored(
    { id: "a", type: "heading", props: { level: 1 }, content: [t("One")] },
    { id: "b", type: "heading", props: { level: 3 }, content: [t("Three")] },
    { type: "heading", props: { level: 6 }, content: "Six" },
    { type: "paragraph", props: { textAlignment: "center", textColor: "red" }, content: [t("a", { bold: true, underline: true }), t("b", { italic: true }), t("c", { code: true })] },
    { type: "numberedListItem", props: { start: 3 }, content: [t("x")], children: [{ type: "bulletListItem", content: [t("y")], children: [{ type: "quote", content: [t("z")] }] }] },
    { type: "paragraph", content: [{ type: "link", href: "https://example.test", content: [t("l"), t("m", { bold: true })] }, { type: "link", content: [t("no address")] }] },
  );
  assertEquals(read(content), [
    "h2 One", "h3 Three", "h3 Six", "p *a*_b_c", "#3 x", "  - y", "    > z",
    "p [l](https://example.test)[*m*](https://example.test)no address",
  ]);
  assertEquals(readContent(content)[0], { id: "a", type: "heading", level: 2, depth: 0, runs: [{ text: "One" }] });
});

Deno.test("a block type the editor no longer offers becomes a paragraph, or goes when it has no text", () => {
  assertEquals(
    read(stored(
      { type: "table", content: { type: "tableContent", rows: [{ cells: [[t("Name")], { type: "tableCell", content: [t("Role", { bold: true })] }] }, { cells: [[], [t("Ann")]] }] } },
      { type: "image", props: { caption: "Our picnic", name: "a.jpg" } },
      { type: "file", props: { caption: " ", name: "b.pdf" } },
      { type: "video", props: {} },
      { type: "divider" },
      { type: "toggle", children: [{ type: "paragraph", content: "inside" }] },
      { type: "paragraph", content: ["bare ", { type: "mention", content: [t("@Ann")] }, 7, null] },
    )),
    ["p Name *Role* Ann ", "p Our picnic", "p b.pdf", "p ", "  p inside", "p bare @Ann"],
  );
});

Deno.test("HTML keeps headings, lists, quotes, links and styles", () => {
  assertEquals(read("<h1>A</h1><h2>B</h2><h3>C</h3><h6>D</h6>"), ["h2 A", "h2 B", "h3 C", "h3 D"]);
  assertEquals(
    read('<p>a <b>b</b> <strong><em>c</em></strong> <span style="font-weight: 700; font-style:italic">d</span> <b style="font-weight:normal">e</b> <span style="font-weight:inherit">f</span></p>'),
    ["p a *b* *_c_* *_d_* e f"],
  );
  assertEquals(read('<p>See <a href="https://example.test/?a=1&amp;b=2">this <b>page</b></a>, <a name="x">not this</a>.</p>'), [
    "p See [this ](https://example.test/?a=1&b=2)[*page*](https://example.test/?a=1&b=2), not this.",
  ]);
  assertEquals(read("<blockquote><p>a</p><p>b</p><ul><li>c</li></ul><h2>d</h2></blockquote><p>e</p>"), ["> a", "> b", "- c", "h2 d", "p e"]);
});

Deno.test("HTML lists nest and number however they are written", () => {
  assertEquals(read('<ol start="5"><li>a<ul><li>b</li></ul></li><li>c</li></ol><ol><li value="9">d</li><li value="3">e</li></ol>'), [
    "#5 a", "  - b", "# c", "p ", "#9 d", "# e",
  ]);
  // A list placed straight inside a list, and items whose closing tags are left out.
  assertEquals(read("<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>"), ["- a", "  - b", "- c"]);
  assertEquals(read("<ul><li>a<li>b<ol><li>c<li>d</ol><li>e</ul>"), ["- a", "- b", "  # c", "  # d", "- e"]);
  assertEquals(read("<ul><li><p>a</p><p>b</p></li><li></li><li><h3>c</h3></li><li><ul><li>d</li></ul></li></ul>"), [
    "- a", "  p b", "- ", "- ", "  h3 c", "- ", "  - d",
  ]);
  assertEquals(read("<li>a<li>b"), ["- a", "- b"]);
  for (const start of ["x", "", "1.5", "99999999999999999999"]) assertEquals(read(`<ol start="${start}"><li>a</li></ol>`), ["# a"]);
});

Deno.test("HTML spacing, line breaks and tables read as a page shows them", () => {
  assertEquals(read("<div>\n  a\n  b <br> c<br></div>\n\n<p></p><p><br></p><p>&nbsp;</p>tail"), ["p a b\nc", "p ", "p \u00a0", "p tail"]);
  assertEquals(read("<pre>\n  one\n    two\n</pre>"), ["p \n  one\n    two"]);
  assertEquals(
    read('<table><caption>Who</caption><tr><th>Name</th><td><p>Ann</p><p>Lee</p></td></tr><tr><td><b>Ben</b><td><a href="tel:1">call</a></table>after'),
    ["p Who", "p Name Ann Lee", "p *Ben* [call](tel:1)", "p after"],
  );
  assertEquals(read("<p>one<p>two</p>three</div>four"), ["p one", "p two", "p three", "p four"]);
  assertEquals(read("<p><b>a<i>b</b>c</i>d</p>"), ["p *a**_b_*_c_d"]);
});

Deno.test("text that only looks like a tag stays, and code and comments go", () => {
  assertEquals(read("<p>5 < 6 > 4, I <3 you, <ann@example.test> </p>"), ["p 5 < 6 > 4, I <3 you, <ann@example.test>"]);
  assertEquals(read('<p>a</p><b title="never closed>c'), ["p a", 'p <b title="never closed>c']);
  assertEquals(read("<p>a<!-- <b>x</b> -->b</p><script>if (a<b) x()</script><STYLE>p{}</STYLE ><title>t</title>c"), ["p ab", "p c"]);
  assertEquals(read("<!DOCTYPE html><p>a</p><!-- open"), ["p a", "p <!-- open"]);
  assertEquals(read("<p>&lt;b&gt; &amp;lt; &#8217;&#x2014;&eacute;&Eacute; &bogus; &constructor; &#0; &#xD800;</p>"), [
    "p <b> &lt; \u2019\u2014\u00e9\u00c9 &bogus; &constructor; &#0; &#xD800;",
  ]);
});

Deno.test("plain text shows each line as a paragraph", () => {
  assertEquals(read("One & two\n\n  Three &amp; four \r\nI <3 it"), ["p One & two", "p Three & four", "p I <3 it"]);
});

Deno.test("nothing stored makes the reader or the email throw, however odd or deep", () => {
  const DEEP = 20_000;
  let nested = '{"type":"bulletListItem","content":"x"}';
  nested = `{"type":"bulletListItem","content":"x","children":[`.repeat(DEEP) + nested + "]}".repeat(DEEP);
  const odd = [
    null, undefined, "", " ", "null", "7", '"text"', "{}", "[", "[]", "[null,7,[],{}]",
    stored({ type: 7, props: 3, content: { a: 1 }, children: "x" }, { type: "table", content: { rows: [null, { cells: 4 }] } }),
    stored({ type: "numberedListItem", props: { start: 1.5 }, content: [{ type: "link", href: 4, content: null }] }),
    `[${nested}]`, "<ul><li>x".repeat(DEEP), "<b><i>x".repeat(DEEP), "<div>".repeat(DEEP) + "x", "<a".repeat(DEEP), '<a x="'.repeat(DEEP) + ">",
    `<a x=">"`.repeat(DEEP), "<!--".repeat(DEEP) + ">", "<svg>".repeat(DEEP), "</p>".repeat(DEEP), "<table><tr><td>x".repeat(DEEP), "<b>".repeat(DEEP) + "<i>".repeat(DEEP) + "</b>".repeat(DEEP),
  ];
  const from = performance.now();
  for (const content of odd) {
    const blocks = shownBlocks(readContent(content));
    numberOf(blocks);
    storedBlocks(blocks);
    const { html } = announcementEmail({
      orgName: "Grace", accent: "#B85C38", name: null, groupName: null, title: "T", blocks, isSafeLink, announcementsUrl: "https://a.test", settingsUrl: "https://b.test",
    });
    assert(html.endsWith("</table>"));
  }
  assert(performance.now() - from < 10_000, "each body is read in time that grows with its length alone");
  assertEquals(readContent(`[${nested}]`).length, DEEP + 1);
});

Deno.test("numbers run on through nested blocks and start again after another kind", () => {
  const numbers = (content: string) => numberOf(readContent(content)).map((n) => n ?? "-");
  assertEquals(numbers('<ol start="4"><li>a<ol><li>b</li><li>c</li></ol></li><li>d<ol><li>e</li></ol></li></ol><p>x</p><ol><li>f</li></ol>'), [
    4, 1, 2, 5, 1, "-", 1,
  ]);
  assertEquals(numbers('<ol start="0"><li>a</li><li>b</li></ol>'), [0, 1]);
});

Deno.test("a numbered list straight after another in HTML keeps its own numbers, and still does once stored as blocks", () => {
  const cases: [string, (number | "-")[]][] = [
    ['<ol><li>a</li></ol><ol start="5"><li>b</li><li>c</li></ol>', [1, "-", 5, 6]],
    ["<ol><li>a</li><li>b</li></ol><p></p><ol><li>c</li></ol>", [1, 2, "-", 1]],
    ["<ol><li>a<ul><li>n</li></ul></li></ol>\n<ol><li>b</li></ol>", [1, "-", "-", 1]],
    ['<ul><li>x<ol><li>a</li></ol><ol start="3"><li>b</li></ol></li></ul>', ["-", 1, "-", 3]],
    ["<ol><li>a</li></ol><p><br></p><ol><li>b</li></ol>", [1, "-", 1]],
    ["<ol><li>a</li></ol><ul><li>b</li></ul><ol></ol>", [1, "-"]],
  ];
  for (const [html, expected] of cases) {
    const blocks = readContent(html);
    for (const read of [blocks, readContent(JSON.stringify(storedBlocks(blocks)))]) {
      assertEquals(numberOf(read).map((n) => n ?? "-"), expected, html);
    }
  }
  // The website's editor counts on through a number set partway, so stored blocks do too.
  const going = stored({ type: "numberedListItem", content: "a" }, { type: "numberedListItem", props: { start: 5 }, content: "b" });
  assertEquals(numberOf(readContent(going)), [1, 2]);
});

Deno.test("blank lines show between blocks and not around them", () => {
  const blank = { type: "paragraph", content: [] };
  const shown = shownBlocks(readContent(stored(blank, { type: "paragraph", content: "a" }, blank, { type: "paragraph", content: "b" }, blank, blank)));
  assertEquals(shown.map(blockText), ["a", "", "b"]);
  assertEquals(shownBlocks(readContent(stored(blank, blank))), []);
});

Deno.test("blocks written back read the same", () => {
  for (const html of ['<h2>a</h2><ol start="3"><li>b<ul><li><b>c</b></li></ul><p>d</p></li><li>e</li></ol><p>f<br>g <a href="ftp://x">h <i>i</i></a></p>', "<p><br></p>"]) {
    const blocks = readContent(html);
    assertEquals(readContent(JSON.stringify(storedBlocks(blocks))), blocks);
  }
});

Deno.test("a link is safe by how its address starts, in any case", () => {
  for (const href of ["http://a", "HTTPS://a", "https://", "mailto:", "Tel:1"]) assert(isSafeLink(href), href);
  for (const href of ["", "example.com", "ftp://a", "http:a", "https:/a", " https://a", "javascript:https://a", "\nhttps://a"]) assert(!isSafeLink(href), href);
});
