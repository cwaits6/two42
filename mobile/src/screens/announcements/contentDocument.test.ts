import { blockText, type Run } from "@/shared/announcementFormat";

import {
  canCreateLink,
  canIndent,
  canOutdent,
  changeLeft,
  changeText,
  createLink,
  documentContent,
  editLink,
  hasStyle,
  indent,
  joinAbove,
  linkAt,
  openDocument,
  outdent,
  removeLink,
  sameDocument,
  setKind,
  splitBlock,
  textChange,
  toggleStyle,
  touchesLink,
  type BlockKind,
  type Edit,
  type EditorBlock,
} from "./contentDocument";

/** A document in short: "# one", "  - two", "3. three", "> said", with *bold*, _italic_ and [links](address). */
const shown = (blocks: readonly EditorBlock[]) =>
  blocks.map((block) => {
    const mark = { paragraph: "", heading: block.level === 3 ? "### " : "## ", bulletListItem: "- ", numberedListItem: `${block.start ?? ""}. `, quote: "> " }[block.type];
    return "  ".repeat(block.depth) + mark + block.runs.map(({ text, bold, italic, href }: Run) => {
      const words = `${bold ? "*" : ""}${italic ? "_" : ""}${text}${italic ? "_" : ""}${bold ? "*" : ""}`;
      return href === undefined ? words : `[${words}](${href})`;
    }).join("");
  });
const at = (blocks: readonly EditorBlock[], index: number, start: number, end = start) => ({ key: blocks[index].key, start, end });
/** Where an edit left the cursor: the block's place and the ends of the selection. */
const cursor = ({ blocks, selection }: Edit) => [blocks.findIndex((block) => block.key === selection.key), selection.start, selection.end];

const EVERY = openDocument(
  '<h2>Big</h2><h3>Small</h3><p>a <b>bold</b> <i>it</i> <a href="https://x.test">link</a></p><ul><li>one<ol start="4"><li>four</li><li>five</li></ol></li><li>two</li></ul><blockquote>said</blockquote>',
);
const EVERY_SHOWN = ["## Big", "### Small", "a *bold* _it_ [link](https://x.test)", "- one", "  4. four", "  . five", "- two", "> said"];

describe("openDocument and documentContent", () => {
  it("opens new and empty content with one place to type, and stores no text as an empty list", () => {
    for (const content of [undefined, null, "", "[]", '[{"type":"paragraph","content":[]}]']) {
      const blocks = openDocument(content);
      expect(shown(blocks)).toEqual([""]);
      expect(documentContent(blocks)).toBe("[]");
    }
  });

  it("drops only the blank lines at the end", () => {
    const blocks = openDocument("<p>a</p><p><br></p><p>b</p><p><br></p><p><br></p>");
    expect(shown(blocks)).toEqual(["a", "", "b"]);
    expect(JSON.parse(documentContent([...blocks, ...openDocument(null)]))).toHaveLength(3);
  });

  it("writes every format so that it reads back the same", () => {
    expect(shown(EVERY)).toEqual(EVERY_SHOWN);
    expect(shown(openDocument(documentContent(EVERY)))).toEqual(EVERY_SHOWN);
  });

  it("keeps the website's ids and drops the settings the form does not offer once it is written", () => {
    const stored = [{ id: "a1", type: "paragraph", props: { textAlignment: "center" }, content: [{ type: "text", text: "Hi", styles: { textColor: "red" } }], children: [] }];
    expect(JSON.parse(documentContent(openDocument(JSON.stringify(stored))))).toEqual([
      { id: "a1", type: "paragraph", content: [{ type: "text", text: "Hi", styles: {} }], children: [] },
    ]);
  });
});

describe("sameDocument", () => {
  it("is the same after a change and its opposite, and different after a change to anything shown", () => {
    const first = at(EVERY, 2, 0, 1);
    const bold = toggleStyle(EVERY, first, "bold")!;
    expect(sameDocument(EVERY, bold.blocks)).toBe(false);
    expect(sameDocument(EVERY, toggleStyle(bold.blocks, first, "bold")!.blocks)).toBe(true);
    const typed = changeText(EVERY, EVERY[0].key, "Bigs", null, null)!;
    expect(sameDocument(EVERY, typed.blocks)).toBe(false);
    expect(sameDocument(EVERY, changeText(typed.blocks, EVERY[0].key, "Big", null, null)!.blocks)).toBe(true);
    expect(sameDocument(EVERY, setKind(EVERY, at(EVERY, 0, 0), { type: "heading", level: 3 })!.blocks)).toBe(false);
    expect(sameDocument(EVERY, outdent(EVERY, at(EVERY, 4, 0))!.blocks)).toBe(false);
    const startsAt = (start: number) => openDocument(`<ol start="${start}"><li>a</li></ol>`);
    expect(sameDocument(startsAt(2), startsAt(3))).toBe(false);
    expect(sameDocument(EVERY, editLink(EVERY, at(EVERY, 2, 11), "https://y.test")!.blocks)).toBe(false);
    expect(sameDocument(EVERY, [...EVERY, ...openDocument(null)])).toBe(true);
  });
});

describe("textChange", () => {
  it.each([
    ["typing where the cursor was, in repeated letters", "aab", "aaab", { start: 1, end: 1 }, { from: 1, to: 1, text: "a" }],
    ["deleting before the cursor, in repeated letters", "aaab", "aab", { start: 2, end: 2 }, { from: 1, to: 2, text: "" }],
    ["replacing a selection with the same letter", "aaa", "a", { start: 0, end: 3 }, { from: 0, to: 3, text: "a" }],
    ["autocorrect behind the cursor", "teh cat", "the cat", { start: 7, end: 7 }, { from: 1, to: 3, text: "he" }],
    ["no known cursor", "ab", "axb", null, { from: 1, to: 1, text: "x" }],
  ])("finds %s", (_name, before, after, selection, change) => {
    expect(textChange(before, after, selection)).toEqual(change);
  });

  it("never splits an emoji", () => {
    expect(textChange("a😀b", "a😁b", null)).toEqual({ from: 1, to: 3, text: "😁" });
  });
});

describe("changeText", () => {
  const type = (html: string, text: string, caret: number, next: Parameters<typeof changeText>[4] = null) => {
    const blocks = openDocument(html);
    return changeText(blocks, blocks[0].key, text, at(blocks, 0, caret), next)!;
  };

  it("takes the style of the text before it, or of what it replaces", () => {
    expect(shown(type("<p>a<b>bc</b>d</p>", "abcxd", 3).blocks)).toEqual(["a*bcx*d"]);
    expect(shown(type("<p>a<b>bc</b>d</p>", "axbcd", 1).blocks)).toEqual(["ax*bc*d"]);
    expect(shown(type("<p><b>bc</b>d</p>", "xbcd", 0).blocks)).toEqual(["*xbc*d"]);
    expect(shown(type("<p>see <i>teh</i> cat</p>", "see the cat", 11).blocks)).toEqual(["see _the_ cat"]);
  });

  it("takes a style turned on or off for it, only where it was turned on", () => {
    expect(shown(type("<p>ab</p>", "abc", 2, { style: { bold: true }, at: 2 }).blocks)).toEqual(["ab*c*"]);
    expect(shown(type("<p><b>ab</b></p>", "abc", 2, { style: { bold: false, italic: true }, at: 2 }).blocks)).toEqual(["*ab*_c_"]);
    expect(shown(type("<p>ab</p>", "cab", 0, { style: { bold: true }, at: 2 }).blocks)).toEqual(["cab"]);
  });

  it("extends a link only from inside it", () => {
    const link = '<p>a <a href="https://x.test">bc</a> d</p>';
    expect(shown(type(link, "a bxc d", 3).blocks)).toEqual(["a [bxc](https://x.test) d"]);
    expect(shown(type(link, "a bcx d", 4).blocks)).toEqual(["a [bc](https://x.test)x d"]);
    expect(shown(type(link, "a xbc d", 2).blocks)).toEqual(["a x[bc](https://x.test) d"]);
  });

  it("leaves a typed or pasted address as plain text", () => {
    expect(shown(type("<p>a </p>", "ahttps://x.test", 1).blocks)).toEqual(["ahttps://x.test"]);
  });

  it("makes a block of each pasted line, with a new text box for the first", () => {
    const edit = type("<ul><li>a<b>b</b>z</li></ul>", "abone\ntwo\r\nthreez", 2);
    expect(shown(edit.blocks)).toEqual(["- a*bone*", "- *two*", "- *three*z"]);
    expect(cursor(edit)).toEqual([2, 5, 5]);
    expect(shown(type("<h2>a</h2>", "ab\nc", 1).blocks)).toEqual(["## ab", "c"]);
  });

  it("treats a lone new line as Enter, with a new text box for the block that took it", () => {
    const blocks = openDocument("<ul><li></li></ul><p>x</p>");
    const edit = changeText(blocks, blocks[0].key, "\n", at(blocks, 0, 0), null)!;
    expect(shown(edit.blocks)).toEqual(["", "x"]);
    expect(edit.blocks[0].key).not.toBe(blocks[0].key);
    expect(cursor(edit)).toEqual([0, 0, 0]);
  });

  it("keeps line breaks already in a paragraph", () => {
    expect(type("<p>a<br>b</p>", "a\nbc", 3).blocks).toHaveLength(1);
  });

  it("answers nothing when nothing changed or the block is gone", () => {
    expect(changeText(EVERY, EVERY[0].key, "Big", null, null)).toBeNull();
    expect(changeText(EVERY, "gone", "x", null, null)).toBeNull();
  });
});

describe("splitBlock", () => {
  const split = (html: string, index: number, start: number, end = start) => {
    const blocks = openDocument(html);
    return splitBlock(blocks, at(blocks, index, start, end))!;
  };

  it("goes on with the list, and gives a paragraph after a heading or a quote", () => {
    expect(shown(split("<ul><li>a<b>bc</b></li></ul>", 0, 2).blocks)).toEqual(["- a*b*", "- *c*"]);
    expect(shown(split('<ol start="3"><li>a</li></ol>', 0, 1).blocks)).toEqual(["3. a", ". "]);
    expect(shown(split("<h2>ab</h2>", 0, 2).blocks)).toEqual(["## ab", ""]);
    expect(shown(split("<blockquote>ab</blockquote>", 0, 2).blocks)).toEqual(["> ab", ""]);
    expect(cursor(split("<p>ab</p>", 0, 1))).toEqual([1, 0, 0]);
    expect(shown(split("<p>abc</p>", 0, 1, 2).blocks)).toEqual(["a", "c"]);
  });

  it("at the start puts a blank block above, and the list's number on it", () => {
    expect(shown(split("<h2>ab</h2>", 0, 0).blocks)).toEqual(["", "## ab"]);
    const list = split('<ol start="3"><li>a</li></ol>', 0, 0);
    expect(shown(list.blocks)).toEqual(["3. ", ". a"]);
    expect(cursor(list)).toEqual([1, 0, 0]);
  });

  it("leaves the list from an empty item, then the nesting", () => {
    const first = split("<ul><li>a<ul><li></li></ul></li></ul><p>z</p>", 1, 0);
    expect(shown(first.blocks)).toEqual(["- a", "  ", "z"]);
    expect(shown(splitBlock(first.blocks, first.selection)!.blocks)).toEqual(["- a", "", "z"]);
  });
});

describe("changeLeft", () => {
  /** Enter at `start` to `end` of the first block, then each text its box reports before the next one has focus. */
  const typedAfterEnter = (html: string, start: number, end: number, ...texts: string[]) => {
    const blocks = openDocument(html);
    let edit = splitBlock(blocks, at(blocks, 0, start, end))!;
    let left = { key: blocks[0].key, text: blockText(blocks[0]), start, end };
    for (const text of texts) ({ edit, left } = changeLeft(edit.blocks, left, text, edit.selection, null)!);
    expect(edit.blocks.some(({ key }) => key === blocks[0].key)).toBe(false);
    return edit;
  };

  it.each<[string, string, number, number, string[], string[], number[]]>([
    ["in the middle, before the box changes", "<p>Hello world</p>", 5, 5, ["Hellox world"], ["Hello", "x world"], [1, 1, 1]],
    ["in the middle, once the box has changed", "<p>Hello world</p>", 5, 5, ["Hellox"], ["Hello", "x world"], [1, 1, 1]],
    ["two letters in turn", "<p>Hello world</p>", 5, 5, ["Hellox world", "Helloxy world"], ["Hello", "xy world"], [1, 2, 2]],
    ["at the end", "<ul><li>Hello</li></ul>", 5, 5, ["Hellox"], ["- Hello", "- x"], [1, 1, 1]],
    ["over what was selected", "<p>abc</p>", 1, 2, ["axc"], ["a", "xc"], [1, 1, 1]],
    ["over a long selection, before the box changes", "<p>abcdef</p>", 1, 5, ["axf"], ["a", "xf"], [1, 1, 1]],
    ["the letter that follows a long selection, once the box has changed", "<p>abcdef</p>", 1, 5, ["af"], ["a", "ff"], [1, 1, 1]],
    ["a letter and its Backspace", "<p>Hello world</p>", 5, 5, ["Hellox world", "Hello world"], ["Hello", " world"], [1, 0, 0]],
    ["Backspace alone, which undoes the Enter", "<p>Hello world</p>", 5, 5, ["Hell world"], ["Hello world"], [0, 5, 5]],
    ["autocorrect of the word before Enter", "<p>teh</p>", 3, 3, ["the"], ["the", ""], [1, 0, 0]],
  ])("puts what was typed straight after Enter in the new block: %s", (_name, html, start, end, texts, looks, caret) => {
    const edit = typedAfterEnter(html, start, end, ...texts);
    expect(shown(edit.blocks)).toEqual(looks);
    expect(cursor(edit)).toEqual(caret);
  });

  it("puts what was typed straight after a join in the block above", () => {
    const blocks = openDocument("<p>ab</p><p>cd</p>");
    const joined = joinAbove(blocks, blocks[1].key)!;
    const { edit } = changeLeft(joined.blocks, { key: blocks[1].key, text: "cd", start: 0, end: 0 }, "xcd", joined.selection, null)!;
    expect(shown(edit.blocks)).toEqual(["abxcd"]);
    expect(cursor(edit)).toEqual([0, 3, 3]);
  });

  it("answers nothing for the text the box already showed, or is to show", () => {
    const blocks = openDocument("<p>abc</p>");
    const split = splitBlock(blocks, at(blocks, 0, 1, 2))!;
    const left = { key: blocks[0].key, text: "abc", start: 1, end: 2 };
    for (const text of ["abc", "a"]) expect(changeLeft(split.blocks, left, text, split.selection, null)).toBeNull();
  });
});

describe("joinAbove", () => {
  it("makes a list item, heading or quote a paragraph, then joins it to the block above", () => {
    for (const html of ["<ul><li>b</li></ul>", "<h3>b</h3>", "<blockquote>b</blockquote>"]) {
      const blocks = openDocument(`<h2>a</h2>${html}`);
      const once = joinAbove(blocks, blocks[1].key)!;
      expect(shown(once.blocks)).toEqual(["## a", "b"]);
      const twice = joinAbove(once.blocks, blocks[1].key)!;
      expect(shown(twice.blocks)).toEqual(["## ab"]);
      expect(cursor(twice)).toEqual([0, 1, 1]);
      expect(joinAbove(twice.blocks, twice.blocks[0].key)).toEqual(expect.objectContaining({ blocks: [expect.objectContaining({ type: "paragraph" })] }));
    }
    const only = openDocument("<p>a</p>");
    expect(joinAbove(only, only[0].key)).toBeNull();
  });

  it("gives the list's number to the next item when the first one leaves", () => {
    const blocks = openDocument('<p>x</p><ol start="5"><li>a<ul><li>n</li></ul></li><li>b</li></ol>');
    expect(shown(joinAbove(blocks, blocks[1].key)!.blocks)).toEqual(["x", "a", "  - n", "5. b"]);
  });

  it("keeps what was nested no deeper than one step under the block it joins", () => {
    const blocks = openDocument("<ul><li>a<p>b</p></li></ul>");
    const nested = [...blocks, { ...blocks[1], key: "deep", depth: 2 }];
    expect(shown(joinAbove(nested, blocks[1].key)!.blocks)).toEqual(["- ab", "  b"]);
  });
});

describe("each format", () => {
  const KINDS: [string, BlockKind, string][] = [
    ["Heading 2", { type: "heading", level: 2 }, "## ab"],
    ["Heading 3", { type: "heading", level: 3 }, "### ab"],
    ["Bullet List", { type: "bulletListItem" }, "- ab"],
    ["Numbered List", { type: "numberedListItem" }, ". ab"],
    ["Quote", { type: "quote" }, "> ab"],
  ];

  it.each(KINDS)("adds, changes and removes %s", (_name, kind, looks) => {
    const plain = openDocument("<p>ab</p>");
    const here = at(plain, 0, 1);
    const added = setKind(plain, here, kind)!.blocks;
    expect(shown(added)).toEqual([looks]);
    expect(sameDocument(added, plain)).toBe(false);
    for (const [, other, otherLooks] of KINDS) {
      const changed = setKind(added, here, other)!.blocks;
      expect(shown(changed)).toEqual([otherLooks]);
      expect(sameDocument(changed, added)).toBe(other === kind);
    }
    expect(sameDocument(setKind(added, here, { type: "paragraph" })!.blocks, plain)).toBe(true);
  });

  it.each([["bold", "a*bc*d"], ["italic", "a_bc_d"]] as const)("adds and removes %s on the selected text", (style, looks) => {
    const plain = openDocument("<p>abcd</p>");
    const here = at(plain, 0, 1, 3);
    const added = toggleStyle(plain, here, style)!;
    expect(shown(added.blocks)).toEqual([looks]);
    expect(sameDocument(added.blocks, plain)).toBe(false);
    expect(added.selection).toEqual(here);
    expect(hasStyle(added.blocks[0], here, style, null)).toBe(true);
    // A selection that has it in part gets all of it.
    expect(hasStyle(added.blocks[0], at(plain, 0, 0, 3), style, null)).toBe(false);
    expect(hasStyle(toggleStyle(added.blocks, at(plain, 0, 0, 3), style)!.blocks[0], at(plain, 0, 0, 3), style, null)).toBe(true);
    expect(sameDocument(toggleStyle(added.blocks, here, style)!.blocks, plain)).toBe(true);
  });

  it("adds, changes and removes a link, its words keeping their style", () => {
    const plain = openDocument("<p>a <b>b</b>c d</p>");
    const here = at(plain, 0, 2, 4);
    const added = createLink(plain, here, "https://x.test")!.blocks;
    expect(shown(added)).toEqual(["a [*b*](https://x.test)[c](https://x.test) d"]);
    expect(sameDocument(added, plain)).toBe(false);
    const inside = at(plain, 0, 3);
    expect(linkAt(added[0], inside)).toEqual({ href: "https://x.test", start: 2, end: 4 });
    expect(shown(editLink(added, inside, "tel:1")!.blocks)).toEqual(["a [*b*](tel:1)[c](tel:1) d"]);
    expect(sameDocument(removeLink(added, inside)!.blocks, plain)).toBe(true);
  });

  it("makes a link only of selected text, and replaces one the selection covers part of", () => {
    const [block] = openDocument("<pre>a  b</pre>");
    expect(canCreateLink(block, { key: block.key, start: 1, end: 1 })).toBe(false);
    expect(canCreateLink(block, { key: block.key, start: 1, end: 3 })).toBe(false);
    expect(canCreateLink(block, { key: block.key, start: 0, end: 2 })).toBe(true);
    const linked = openDocument('<p>ab<a href="ftp://old">cd</a>e</p>');
    expect(linkAt(linked[0], at(linked, 0, 1, 3))).toBeNull();
    expect(touchesLink(linked[0], at(linked, 0, 1, 3))).toBe(true);
    expect(touchesLink(linked[0], at(linked, 0, 0, 2))).toBe(false);
    expect(shown(createLink(linked, at(linked, 0, 1, 3), "https://new")!.blocks)).toEqual(["a[bc](https://new)de"]);
    expect(shown(removeLink(linked, at(linked, 0, 1, 3))!.blocks)).toEqual(["abcde"]);
  });

  it("nests a list item under the one above it and moves it back out", () => {
    const blocks = openDocument("<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul><p>e</p>");
    expect(blocks.map(({ key }) => canIndent(blocks, key))).toEqual([false, true, false, true, false]);
    expect(blocks.map(({ key }) => canOutdent(blocks, key))).toEqual([false, false, true, false, false]);
    const under = indent(blocks, at(blocks, 1, 0))!.blocks;
    expect(shown(under)).toEqual(["- a", "  - b", "    - c", "- d", "e"]);
    expect(sameDocument(outdent(under, at(blocks, 1, 0))!.blocks, blocks)).toBe(true);
    expect(indent(blocks, at(blocks, 0, 0))).toBeNull();
    expect(outdent(blocks, at(blocks, 0, 0))).toBeNull();
  });

  it("nests the items after an outdented one under it, and leaves the list's number behind", () => {
    const blocks = openDocument('<ul><li>a<ol start="4"><li>b</li><li>c</li></ol></li></ul>');
    expect(shown(outdent(blocks, at(blocks, 1, 0))!.blocks)).toEqual(["- a", ". b", "  4. c"]);
  });
});

it("never changes the blocks it is given", () => {
  const before = JSON.stringify(EVERY);
  const here = at(EVERY, 2, 2, 6);
  changeText(EVERY, EVERY[2].key, "x\ny", here, null);
  splitBlock(EVERY, here);
  joinAbove(EVERY, EVERY[4].key);
  toggleStyle(EVERY, here, "italic");
  createLink(EVERY, here, "tel:1");
  outdent(EVERY, at(EVERY, 4, 0));
  expect(JSON.stringify(EVERY)).toBe(before);
  expect(EVERY.map(blockText)[2]).toBe("a bold it link");
});
