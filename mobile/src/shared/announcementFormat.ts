// Copied from supabase/functions/_shared/announcement-format.ts in the web app; keep the two in step.
// An announcement's stored content as one flat list of formatted blocks, for its
// email and for the phone app, which reads a copy of this file. Content is stored
// as the website editor's blocks (JSON) or, for older posts, as HTML or plain
// text. What is kept follows components/editor/normalizeBlocks.ts. Nothing here
// returns markup, and nothing throws on odd content. Free of imports, so the app's
// copy and a test can load it as it is.

/** Text in one style. `href` is the address as stored, safe or not; ask isSafeLink before opening or linking it. */
export type Run = { text: string; bold?: true; italic?: true; href?: string };

export type FormattedBlockType = "paragraph" | "heading" | "bulletListItem" | "numberedListItem" | "quote";

/** One block. Those nested under it come straight after it, one deeper. */
export type FormattedBlock = {
  /** The website editor's id for it. */
  id?: string;
  type: FormattedBlockType;
  /** On a heading only. */
  level?: 2 | 3;
  /** The number a numbered list starts at, on its first item. */
  start?: number;
  depth: number;
  runs: Run[];
};

/** The one rule for a link that may be opened: how its address starts. */
export function isSafeLink(href: string): boolean {
  return /^(?:https?:\/\/|mailto:|tel:)/i.test(href);
}

export function blockText(block: { runs: readonly Run[] }): string {
  return block.runs.map((run) => run.text).join("");
}

export function isListItem(block: { type: FormattedBlockType }): boolean {
  return block.type === "bulletListItem" || block.type === "numberedListItem";
}

export function sameStyle(a: Run, b: Run): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.href === b.href;
}

/** A run with only the keys it uses, so two that look the same are equal. */
export function makeRun(text: string, style: { bold?: boolean; italic?: boolean; href?: string }): Run {
  return {
    text,
    ...(style.bold ? { bold: true as const } : {}),
    ...(style.italic ? { italic: true as const } : {}),
    ...(style.href !== undefined ? { href: style.href } : {}),
  };
}

/** The same text and styles in the fewest runs, none of them empty. */
export function joinRuns(runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last, run)) out[out.length - 1] = { ...last, text: last.text + run.text };
    else out.push(run);
  }
  return out;
}

// Editor blocks

type Stored = Record<string, unknown>;

const isStored = (value: unknown): value is Stored => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The runs of a block's inline content. Lists still to read wait on a stack, so
 * content nested thousands deep can't overflow it.
 */
function runsOf(content: unknown): Run[] {
  const runs: Run[] = [];
  const waiting: { value: unknown; href?: string; endsCell?: true }[] = [{ value: content }];
  let cellFrom = 0;
  while (waiting.length > 0) {
    const { value, href, endsCell } = waiting.pop()!;
    if (endsCell) {
      if (runs.length > cellFrom) runs.push({ text: " " });
      cellFrom = runs.length;
    } else if (typeof value === "string") {
      runs.push(makeRun(value, { href }));
    } else if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) waiting.push({ value: value[i], href });
    } else if (isStored(value)) {
      if (Array.isArray(value.rows)) {
        // A table flattens to its cells' text, one space after each.
        const cells = value.rows.flatMap((row) => (isStored(row) && Array.isArray(row.cells) ? row.cells : []));
        for (let i = cells.length - 1; i >= 0; i--) waiting.push({ value: null, endsCell: true }, { value: cells[i] });
      } else if (typeof value.text === "string") {
        const styles = isStored(value.styles) ? value.styles : {};
        runs.push(makeRun(value.text, { bold: styles.bold === true, italic: styles.italic === true, href }));
      } else {
        waiting.push({ value: value.content, href: value.type === "link" && typeof value.href === "string" ? value.href : href });
      }
    }
  }
  return joinRuns(runs);
}

const LIST_START_MAX = 1_000_000_000;

const validStart = (start: unknown): start is number =>
  typeof start === "number" && Number.isInteger(start) && Math.abs(start) <= LIST_START_MAX;

function fromBlocks(stored: unknown[]): FormattedBlock[] {
  const out: FormattedBlock[] = [];
  const waiting: { value: unknown; depth: number }[] = [];
  const wait = (values: unknown[], depth: number) => {
    for (let i = values.length - 1; i >= 0; i--) waiting.push({ value: values[i], depth });
  };
  wait(stored, 0);
  while (waiting.length > 0) {
    const { value: block, depth } = waiting.pop()!;
    if (!isStored(block)) continue;
    const props = isStored(block.props) ? block.props : {};
    const id = typeof block.id === "string" ? { id: block.id } : {};
    const children = Array.isArray(block.children) ? block.children.filter(isStored) : [];
    let runs = runsOf(block.content);
    if (block.type === "heading") {
      const level = typeof props.level === "number" && props.level > 2 ? 3 : 2;
      out.push({ ...id, type: "heading", level, depth, runs });
    } else if (block.type === "numberedListItem") {
      // The website's editor counts from 1 for a stored 0.
      const start = validStart(props.start) && props.start !== 0 ? { start: props.start } : {};
      out.push({ ...id, type: "numberedListItem", ...start, depth, runs });
    } else if (block.type === "paragraph" || block.type === "bulletListItem" || block.type === "quote") {
      out.push({ ...id, type: block.type, depth, runs });
    } else {
      // A block the editor no longer offers keeps its text, or a picture's or file's caption or name.
      if (runs.length === 0) {
        const named = [props.caption, props.name].find((v): v is string => typeof v === "string" && v.trim() !== "");
        if (named) runs = [{ text: named }];
      }
      if (!blockText({ runs }).trim() && children.length === 0) continue;
      out.push({ ...id, type: "paragraph", depth, runs });
    }
    wait(children, depth + 1);
  }
  return out;
}

// Older posts: HTML or plain text

// The named characters from 160 to 255, in order.
const LATIN_NAMES =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";

const ENTITIES = new Map<string, string>([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"],
  ["lsquo", "\u2018"], ["rsquo", "\u2019"], ["ldquo", "\u201c"], ["rdquo", "\u201d"], ["ndash", "\u2013"],
  ["mdash", "\u2014"], ["hellip", "\u2026"], ["bull", "\u2022"], ["trade", "\u2122"], ["euro", "\u20ac"],
  ...LATIN_NAMES.split(" ").map((name, i): [string, string] => [name, String.fromCharCode(160 + i)]),
]);

/** Character references as their characters, once; an unknown name or an invalid code point stays as written. */
function decode(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (ref: string, body: string) => {
    if (body[0] !== "#") return ENTITIES.get(body) ?? ENTITIES.get(body.toLowerCase()) ?? ref;
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : ref;
  });
}

type Token =
  | { kind: "text"; text: string }
  | { kind: "open"; name: string; attributes: Map<string, string> }
  | { kind: "close"; name: string };

const SPACE = /[ \t\n\f\r]/;
const HIDDEN = new Set(["script", "style", "template", "title", "noscript", "iframe", "svg"]);

/** HTML as tags and text. A "<" that starts no tag, and a tag that never closes, stay as text. */
function tokens(html: string): Token[] {
  const out: Token[] = [];
  const lastClose = html.lastIndexOf(">");
  const neverClosed = new Set<string>();
  let noComment = false;
  // No tag closes between here and the one before it, so each is looked at once only.
  let textUntil = 0;
  let textFrom = 0;
  let at = 0;
  const text = (end: number) => {
    if (end > textFrom) out.push({ kind: "text", text: html.slice(textFrom, end) });
  };

  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0 || open > lastClose) break;
    at = open + 1;
    if (open < textUntil) continue;

    if (html.startsWith("<!--", open)) {
      const end = noComment ? -1 : html.indexOf("-->", open + 4);
      if (end < 0) noComment = true;
      else {
        text(open);
        at = textFrom = end + 3;
      }
      continue;
    }
    if (/^<[!?][a-z[]/i.test(html.slice(open, open + 3))) {
      text(open);
      at = textFrom = html.indexOf(">", open) + 1;
      continue;
    }

    const closing = html[open + 1] === "/";
    let i = open + (closing ? 2 : 1);
    const nameFrom = i;
    while (i < html.length && !SPACE.test(html[i]) && !"</>".includes(html[i])) i++;
    const name = html.slice(nameFrom, i).toLowerCase();
    if (html[i] === "<" || !/^[a-z][a-z0-9:-]*$/.test(name)) continue;

    const attributes = new Map<string, string>();
    let failedAt = -1;
    while (i < html.length && html[i] !== ">") {
      if (SPACE.test(html[i]) || html[i] === "/") {
        i++;
        continue;
      }
      const keyFrom = i++;
      while (i < html.length && !SPACE.test(html[i]) && !"/>=".includes(html[i])) i++;
      const key = html.slice(keyFrom, i).toLowerCase();
      while (i < html.length && SPACE.test(html[i])) i++;
      let value = "";
      if (html[i] === "=") {
        i++;
        while (i < html.length && SPACE.test(html[i])) i++;
        const quote = html[i];
        if (quote === '"' || quote === "'") {
          const end = html.indexOf(quote, i + 1);
          if (end < 0) {
            failedAt = i;
            break;
          }
          value = html.slice(i + 1, end);
          i = end + 1;
        } else {
          const valueFrom = i;
          while (i < html.length && !SPACE.test(html[i]) && html[i] !== ">") i++;
          value = html.slice(valueFrom, i);
        }
      }
      if (!attributes.has(key)) attributes.set(key, decode(value));
    }
    if (failedAt >= 0 || i >= html.length) {
      textUntil = failedAt >= 0 ? failedAt : html.length;
      continue;
    }

    text(open);
    at = textFrom = i + 1;
    if (closing) {
      out.push({ kind: "close", name });
      continue;
    }
    if (HIDDEN.has(name)) {
      if (html[i - 1] === "/" || neverClosed.has(name)) continue;
      // The name is one of HIDDEN's own, never the page's text.
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
      const end = new RegExp(`</${name}[^<>]*>`, "gi");
      end.lastIndex = at;
      if (end.test(html)) at = textFrom = end.lastIndex;
      else neverClosed.add(name);
      continue;
    }
    out.push({ kind: "open", name, attributes });
  }
  text(html.length);
  return out;
}

const BOUNDARIES = new Set(
  ("p div h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table thead tbody tfoot tr caption section article header footer main aside nav " +
    "address figure figcaption dl dt dd form fieldset legend details summary center hr body html head").split(" "),
);
const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const INLINE = new Set("a abbr b big cite code del em font i ins mark q s small span strike strong sub sup u".split(" "));
const REOPENED_MAX = 8;

type List = { type: "bulletListItem" | "numberedListItem"; depth: number; start?: number; started: boolean };
type Item = { list: List; started: boolean };

/** An open element, with everything its text takes from it and from those around it. */
type Element = {
  name: string;
  /** The styles it sets itself. */
  own: { bold?: boolean; italic?: boolean; href?: string };
  bold: boolean;
  italic: boolean;
  href?: string;
  level?: 2 | 3;
  quote: boolean;
  pre: boolean;
  /** Inside a table's cell, where every block runs on in the row's one paragraph. */
  cell: boolean;
  list?: List;
  item?: Item;
};

function listStart(value: string | undefined): number | undefined {
  if (value === undefined || !/^\s*[+-]?\d+\s*$/.test(value)) return undefined;
  const start = parseInt(value, 10);
  return validStart(start) ? start : undefined;
}

function styledBy(element: Element, name: string, attributes: Map<string, string>): Element {
  const own: Element["own"] = {};
  if (name === "b" || name === "strong") own.bold = true;
  if (name === "i" || name === "em") own.italic = true;
  if (name === "a" && attributes.has("href")) own.href = attributes.get("href");
  for (const declaration of (attributes.get("style") ?? "").toLowerCase().split(";")) {
    const colon = declaration.indexOf(":");
    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).replace("!important", "").trim();
    if (property === "font-weight" && /^(?:bold|bolder|normal|lighter|\d+)$/.test(value)) {
      own.bold = value === "bold" || value === "bolder" || parseInt(value, 10) >= 600;
    }
    if (property === "font-style" && /^(?:italic|oblique|normal)/.test(value)) own.italic = value !== "normal";
  }
  return { ...element, name, own, ...own };
}

function fromHtml(read: Token[]): FormattedBlock[] {
  const out: FormattedBlock[] = [];
  const open: Element[] = [{ name: "", own: {}, bold: false, italic: false, quote: false, pre: false, cell: false }];
  // How many of each name are open, so a stray closing tag costs nothing to look up.
  const openNames = new Map<string, number>();
  const top = () => open[open.length - 1];
  let current: FormattedBlock | null = null;
  // Nothing but the line breaks in it: a blank line.
  let breaks = false;

  // Items with nothing between them are one list, so a blank line goes where a second one begins.
  const partLists = (depth: number) => {
    let above = out.length - 1;
    while (above >= 0 && out[above].depth > depth) above--;
    if (out[above]?.type === "numberedListItem" && out[above].depth === depth) out.push({ type: "paragraph", depth, runs: [] });
  };
  const startItem = (item: Item): FormattedBlock => {
    const { list } = item;
    if (!list.started && list.type === "numberedListItem") partLists(list.depth);
    const start = !list.started && list.type === "numberedListItem" && list.start !== undefined ? { start: list.start } : {};
    item.started = true;
    list.started = true;
    const block: FormattedBlock = { type: list.type, ...start, depth: list.depth, runs: [] };
    out.push(block);
    return block;
  };
  const begin = (): FormattedBlock => {
    const { item, list, level, quote } = top();
    if (item && !item.started) {
      const block = startItem(item);
      // A heading or quote keeps its own block, under the item.
      if (!level && !quote) return block;
    }
    const depth = item ? item.list.depth + 1 : list ? list.depth : 0;
    const block: FormattedBlock = level
      ? { type: "heading", level, depth, runs: [] }
      : { type: quote ? "quote" : "paragraph", depth, runs: [] };
    out.push(block);
    return block;
  };
  const flush = () => {
    if (!current) return;
    const block = current;
    current = null;
    block.runs = joinRuns(block.runs);
    const last = block.runs[block.runs.length - 1];
    // The space or the one line break that ends a block is not shown.
    if (last && /[ \n]$/.test(last.text)) {
      block.runs[block.runs.length - 1] = { ...last, text: last.text.slice(0, -1) };
      block.runs = joinRuns(block.runs);
    }
    if (block.runs.length === 0 && !isListItem(block) && !breaks) out.pop();
    breaks = false;
  };
  const endsWithSpace = () => {
    const last = current?.runs[current.runs.length - 1];
    return !last || /[ \n]$/.test(last.text);
  };
  const add = (text: string, style: Element) => {
    if (!text) return;
    current ??= begin();
    current.runs.push(makeRun(text, style));
  };
  const addText = (raw: string) => {
    const element = top();
    const text = decode(raw);
    if (element.pre) return add(text.replace(/\r\n?/g, "\n"), element);
    const collapsed = text.replace(/[ \t\n\f\r]+/g, " ");
    add(collapsed[0] === " " && endsWithSpace() ? collapsed.slice(1) : collapsed, element);
  };
  const addSpace = () => {
    if (current && !endsWithSpace()) current.runs.push({ text: " " });
  };
  const push = (element: Element) => {
    open.push(element);
    openNames.set(element.name, (openNames.get(element.name) ?? 0) + 1);
  };
  const pop = () => {
    const element = open.pop()!;
    openNames.set(element.name, openNames.get(element.name)! - 1);
    if (element.name === "li" && !element.cell && element.item && !element.item.started) startItem(element.item);
    return element;
  };
  const boundary = () => {
    if (top().cell) addSpace();
    else flush();
  };
  const close = (name: string) => {
    if (BOUNDARIES.has(name)) boundary();
    if (!openNames.get(name)) return;
    const crossed: Element[] = [];
    for (;;) {
      if (BOUNDARIES.has(top().name)) boundary();
      const element = pop();
      if (element.name === name) break;
      if (INLINE.has(element.name) && crossed.length < REOPENED_MAX) crossed.push(element);
    }
    // <b>a<i>b</b>c</i>: what closed early inside another inline tag goes on after it.
    if (!INLINE.has(name)) return;
    for (const { name: inner, own } of crossed.reverse()) push({ ...top(), name: inner, own, ...own });
  };

  for (const token of read) {
    if (token.kind === "text") {
      addText(token.text);
      continue;
    }
    const { name } = token;
    if (name === "br") {
      current ??= begin();
      const last = current.runs[current.runs.length - 1];
      if (last && !top().pre) last.text = last.text.replace(/ $/, "");
      current.runs.push(makeRun("\n", top()));
      breaks = true;
      continue;
    }
    if (token.kind === "close") {
      close(name);
      continue;
    }
    // A paragraph, list item, row or cell ends the one before it, whose own closing tag may be left out.
    const ends = name === "li" ? "li" : name === "tr" ? "tr" : name === "td" || name === "th" ? "cell" : "";
    if (ends) {
      for (let i = open.length - 1; i > 0; i--) {
        const other = open[i].name;
        if ((ends === "li" && (other === "ul" || other === "ol")) || (ends !== "li" && other === "table")) break;
        if (ends === "cell" && other === "tr") break;
        if (other === ends || (ends === "cell" && (other === "td" || other === "th"))) {
          close(other);
          break;
        }
      }
    } else if (BOUNDARIES.has(name) && top().name === "p") {
      close("p");
    }
    if (name === "tr") flush();
    else if (BOUNDARIES.has(name)) boundary();
    if (name === "td" || name === "th") addSpace();
    if (VOID.has(name)) continue;

    const element = styledBy(top(), name, token.attributes);
    if (name === "pre") element.pre = true;
    if (name === "td" || name === "th" || name === "caption") element.cell = true;
    if (!element.cell) {
      if (name === "ul" || name === "ol") {
        const { item, list } = top();
        if (item && !item.started) startItem(item);
        const depth = item ? item.list.depth + 1 : list ? list.depth + (list.started ? 1 : 0) : 0;
        element.list = {
          type: name === "ol" ? "numberedListItem" : "bulletListItem",
          depth,
          start: name === "ol" ? listStart(token.attributes.get("start")) : undefined,
          started: false,
        };
        element.item = undefined;
        element.quote = false;
        element.level = undefined;
      } else if (name === "li") {
        const list: List = element.list ?? { type: "bulletListItem", depth: 0, started: false };
        if (!list.started) list.start = listStart(token.attributes.get("value")) ?? list.start;
        element.list = list;
        element.item = { list, started: false };
        element.quote = false;
        element.level = undefined;
      } else if (name === "blockquote") {
        element.quote = true;
      } else if (/^h[1-6]$/.test(name)) {
        element.level = name <= "h2" ? 2 : 3;
      }
    }
    push(element);
  }
  flush();
  while (open.length > 1) pop();
  return out;
}

/** Stored content as formatted blocks: editor blocks, or an older post's HTML or plain text. */
export function readContent(content: string | null | undefined): FormattedBlock[] {
  if (!content) return [];
  try {
    const stored: unknown = JSON.parse(content);
    if (Array.isArray(stored)) return fromBlocks(stored);
  } catch {
    // Not JSON: an older post.
  }
  const read = tokens(content);
  if (read.some((token) => token.kind !== "text")) return fromHtml(read);
  // With no tags, each line is a paragraph.
  return decode(read.map((token) => (token.kind === "text" ? token.text : "")).join(""))
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((text) => ({ type: "paragraph", depth: 0, runs: [{ text }] }));
}

/** The number each numbered item shows, by its place in `blocks`; undefined for every other block. */
export function numberOf(blocks: readonly FormattedBlock[]): (number | undefined)[] {
  // The last number given at each depth, for a list still going there.
  const going: (number | undefined)[] = [];
  return blocks.map(({ type, depth, start }) => {
    going.length = Math.min(going.length, depth + 1);
    const before = going[depth];
    const number = type !== "numberedListItem" ? undefined : before === undefined ? (start ?? 1) : before + 1;
    going[depth] = number;
    return number;
  });
}

const isBlankLine = (block: FormattedBlock) => !isListItem(block) && !blockText(block).trim();

/** The blocks to show a reader: without the blank lines at the start and the end, which the website's editor always adds. */
export function shownBlocks(blocks: readonly FormattedBlock[]): FormattedBlock[] {
  let from = 0;
  let to = blocks.length;
  while (to > 0 && isBlankLine(blocks[to - 1])) to--;
  while (from < to && isBlankLine(blocks[from]) && blocks[from + 1].depth <= blocks[from].depth) from++;
  return blocks.slice(from, to);
}

type StoredText = { type: "text"; text: string; styles: { bold?: true; italic?: true } };
type StoredInline = StoredText | { type: "link"; href: string; content: StoredText[] };

/** A block as the website's editor stores it. */
export type StoredBlock = {
  id?: string;
  type: FormattedBlockType;
  props?: { level?: 2 | 3; start?: number };
  content: StoredInline[];
  children: StoredBlock[];
};

function storedInline(runs: readonly Run[]): StoredInline[] {
  const out: StoredInline[] = [];
  for (const { text, bold, italic, href } of runs) {
    const stored: StoredText = {
      type: "text",
      text,
      styles: { ...(bold ? { bold: true as const } : {}), ...(italic ? { italic: true as const } : {}) },
    };
    const last = out[out.length - 1];
    if (href === undefined) out.push(stored);
    else if (last?.type === "link" && last.href === href) last.content.push(stored);
    else out.push({ type: "link", href, content: [stored] });
  }
  return out;
}

/** The blocks as the website's editor stores them, nested. */
export function storedBlocks(blocks: readonly FormattedBlock[]): StoredBlock[] {
  const out: StoredBlock[] = [];
  // The children list each depth is written into.
  const into: StoredBlock[][] = [out];
  for (const { id, type, level, start, depth, runs } of blocks) {
    const props = type === "heading" ? { level: level ?? 2 } : type === "numberedListItem" && start !== undefined ? { start } : undefined;
    const block: StoredBlock = {
      ...(id !== undefined ? { id } : {}),
      type,
      ...(props ? { props } : {}),
      content: storedInline(runs),
      children: [],
    };
    const at = Math.min(depth, into.length - 1);
    into[at].push(block);
    into.length = at + 1;
    into.push(block.children);
  }
  return out;
}
