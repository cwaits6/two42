import {
  blockText,
  isListItem,
  joinRuns,
  makeRun,
  readContent,
  storedBlocks,
  type FormattedBlock,
  type FormattedBlockType,
  type Run,
} from "@/shared/announcementFormat";

// The announcement form's content as it is edited: pure functions that take the
// blocks and where the cursor is, and answer the next blocks and cursor.

/** `key` names the block's text box for as long as it is on screen. */
export type EditorBlock = FormattedBlock & { key: string };

/** Selected text in one block, or the cursor when both ends are the same. */
export type Selection = { key: string; start: number; end: number };

export type Edit = { blocks: EditorBlock[]; selection: Selection };

export type Style = "bold" | "italic";

export type NextStyle = { [style in Style]?: boolean };

/** Styles turned on or off for the next text typed at `at`. */
export type NextTyped = { style: NextStyle; at: number };

export type BlockKind = { type: Exclude<FormattedBlockType, "heading"> } | { type: "heading"; level: 2 | 3 };

let serial = 0;
const newKey = () => `block-${++serial}`;

const paragraph = (depth = 0): EditorBlock => ({ key: newKey(), type: "paragraph", depth, runs: [] });

function withoutTrailingBlanks<T extends FormattedBlock>(blocks: readonly T[]): T[] {
  let to = blocks.length;
  while (to > 0 && !blockText(blocks[to - 1]).trim()) to--;
  return blocks.slice(0, to);
}

/** Stored content as blocks to edit: always one at least, for somewhere to type. */
export function openDocument(content: string | null | undefined): EditorBlock[] {
  const blocks = withoutTrailingBlanks(readContent(content)).map((block) => ({ ...block, key: newKey() }));
  return blocks.length > 0 ? blocks : [paragraph()];
}

/** The blocks as the website's editor stores them, with no blank lines at the end. */
export function documentContent(blocks: readonly EditorBlock[]): string {
  return JSON.stringify(storedBlocks(withoutTrailingBlanks(blocks)));
}

/** Whether two documents read the same, whatever was done between them. */
export function sameDocument(a: readonly EditorBlock[], b: readonly EditorBlock[]): boolean {
  const shown = (blocks: readonly EditorBlock[]) =>
    JSON.stringify(
      withoutTrailingBlanks(blocks).map(({ type, level, start, depth, runs }) => [
        type,
        level ?? null,
        start ?? null,
        depth,
        joinRuns(runs).map((run) => [run.text, !!run.bold, !!run.italic, run.href ?? null]),
      ]),
    );
  return shown(a) === shown(b);
}

// Runs

function sliceRuns(runs: readonly Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (text) out.push({ ...run, text });
    at += run.text.length;
  }
  return out;
}

/** The run that holds the character at `index`. */
function runAt(runs: readonly Run[], index: number): Run | undefined {
  return index < 0 ? undefined : sliceRuns(runs, index, index + 1)[0];
}

function styleRuns(runs: readonly Run[], from: number, to: number, change: (run: Run) => Run): Run[] {
  return joinRuns([...sliceRuns(runs, 0, from), ...sliceRuns(runs, from, to).map(change), ...sliceRuns(runs, to)]);
}

/** The style text typed over `from` to `to` takes: what it replaces, or else what is before it. */
function typedStyle(runs: readonly Run[], from: number, to: number, next: NextStyle | null): Omit<Run, "text"> {
  const like = to > from ? runAt(runs, from) : (runAt(runs, from - 1) ?? runAt(runs, from));
  const { bold, italic } = { bold: like?.bold ?? false, italic: like?.italic ?? false, ...(to > from ? {} : next) };
  // Text at the edge of a link is not part of it; text inside one is.
  const replaced = sliceRuns(runs, from, to);
  const before = runAt(runs, from - 1)?.href;
  const href =
    replaced.length > 0
      ? replaced.every((run) => run.href === replaced[0].href)
        ? replaced[0].href
        : undefined
      : before === runAt(runs, to)?.href
        ? before
        : undefined;
  const { text: _text, ...style } = makeRun("", { bold, italic, href });
  return style;
}

const isHighSurrogate = (text: string, at: number) => /[\ud800-\udbff]/.test(text[at] ?? "");
const isLowSurrogate = (text: string, at: number) => /[\udc00-\udfff]/.test(text[at] ?? "");

/** What changed between two versions of a block's text: `from` to `to` of the old one became `text`. */
export function textChange(before: string, after: string, selection: { start: number; end: number } | null) {
  const grown = after.length - before.length;
  const fits = (from: number, to: number) =>
    from >= 0 &&
    after.length >= from + before.length - to &&
    after.startsWith(before.slice(0, from)) &&
    after.endsWith(before.slice(to));
  const change = (from: number, to: number) => ({ from, to, text: after.slice(from, after.length - (before.length - to)) });
  if (selection && selection.end <= before.length) {
    // Text went in where the cursor was, or one or more characters before it went.
    const { start, end } = selection;
    if (fits(start, end)) return change(start, end);
    if (start === end && grown < 0 && fits(start + grown, start)) return change(start + grown, start);
  }
  // Autocorrect changes a word the cursor has left, so the two are compared from both ends.
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before[from] === after[from]) from++;
  if (from > 0 && isHighSurrogate(before, from - 1)) from--;
  let same = 0;
  while (same < shorter - from && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
  if (same > 0 && isLowSurrogate(before, before.length - same)) same--;
  return change(from, before.length - same);
}

// Blocks

const indexOfKey = (blocks: readonly EditorBlock[], key: string) => blocks.findIndex((block) => block.key === key);

function replaceAt(blocks: readonly EditorBlock[], index: number, ...by: EditorBlock[]): EditorBlock[] {
  return [...blocks.slice(0, index), ...by, ...blocks.slice(index + 1)];
}

/** One past the last block nested under the one at `index`. */
function subtreeEnd(blocks: readonly EditorBlock[], index: number): number {
  let end = index + 1;
  while (end < blocks.length && blocks[end].depth > blocks[index].depth) end++;
  return end;
}

/** Gives a list's starting number to its next item, for when the first one leaves it. */
function passStart(blocks: readonly EditorBlock[], index: number): EditorBlock[] {
  const { start, type, depth } = blocks[index];
  const end = subtreeEnd(blocks, index);
  const next = blocks[end];
  if (type !== "numberedListItem" || start === undefined || next?.type !== type || next.depth !== depth) return [...blocks];
  return replaceAt(blocks, end, { ...next, start: next.start ?? start });
}

function asKind(block: EditorBlock, kind: BlockKind): EditorBlock {
  const { level: _level, start, ...rest } = block;
  if (kind.type === "heading") return { ...rest, type: "heading", level: kind.level };
  return { ...rest, type: kind.type, ...(kind.type === "numberedListItem" && start !== undefined ? { start } : {}) };
}

/** The block after Enter in this one. A list goes on; after a heading or a quote comes a paragraph. */
const following = (block: EditorBlock, runs: Run[]): EditorBlock => ({
  key: newKey(),
  type: isListItem(block) ? block.type : "paragraph",
  depth: block.depth,
  runs,
});

/** Gives a block a new key, and with it a new text box that shows what the block holds. */
function renew({ blocks, selection }: Edit, key: string): Edit {
  const renewed = newKey();
  const named = <T extends { key: string }>(was: T): T => (was.key === key ? { ...was, key: renewed } : was);
  return { blocks: blocks.map(named), selection: named(selection) };
}

/**
 * The text box of a block now holds `text`. Each new line in what was typed or
 * pasted starts a block of its own.
 */
export function changeText(blocks: readonly EditorBlock[], key: string, text: string, selection: Selection | null, next: NextTyped | null): Edit | null {
  const index = indexOfKey(blocks, key);
  const block = blocks[index];
  if (!block) return null;
  const before = blockText(block);
  if (before === text) return null;
  const at = selection?.key === key ? selection : null;
  const change = textChange(before, text, at);
  const style = typedStyle(block.runs, change.from, change.to, next?.at === change.from ? next.style : null);
  // A text box that took a new line shows it, so its block needs a new one.
  if (/^(?:\r\n|\r|\n)$/.test(change.text)) {
    const split = splitBlock(blocks, { key, start: change.from, end: change.to });
    return split && renew(split, key);
  }
  const lines = change.text.split(/\r\n|\r|\n/);
  const head = sliceRuns(block.runs, 0, change.from);
  const tail = sliceRuns(block.runs, change.to);
  const typed = (line: string): Run => ({ text: line, ...style });
  if (lines.length === 1) {
    const caret = change.from + change.text.length;
    return {
      blocks: replaceAt(blocks, index, { ...block, runs: joinRuns([...head, typed(change.text), ...tail]) }),
      selection: { key, start: caret, end: caret },
    };
  }
  const first = { ...block, key: newKey(), runs: joinRuns([...head, typed(lines[0])]) };
  const made = [first];
  for (const line of lines.slice(1)) made.push(following(made[made.length - 1], joinRuns([typed(line)])));
  const last = made[made.length - 1];
  const caret = blockText(last).length;
  last.runs = joinRuns([...last.runs, ...tail]);
  return { blocks: replaceAt(blocks, index, ...made), selection: { key: last.key, start: caret, end: caret } };
}

/** A text box the cursor is on its way out of: the text it last showed, and the cursor in it. */
export type LeftBox = { key: string; text: string; start: number; end: number };

/**
 * A text box the cursor is on its way out of now holds `text`. What was typed in
 * it goes where the cursor went, and the block it belongs to, if it is still
 * there, gets a new text box without it.
 */
export function changeLeft(
  blocks: readonly EditorBlock[],
  left: LeftBox,
  text: string,
  selection: Selection,
  next: NextTyped | null,
): { edit: Edit; left: LeftBox } | null {
  const kept = blocks[indexOfKey(blocks, left.key)];
  const keptText = kept && blockText(kept);
  if (text === left.text || text === keptText) return null;
  let cursor: { start: number; end: number } = left;
  let change = textChange(left.text, text, cursor);
  // Something typed, with the text after the cursor still there: the box has not changed yet.
  const after = left.text.slice(left.end);
  const unchanged =
    after !== "" && text.length > left.start + after.length && text.startsWith(left.text.slice(0, left.start)) && text.endsWith(after);
  if (keptText !== undefined && !unchanged) {
    // By now it may show only what stayed in the block, which makes this the smaller change.
    const end = keptText.length;
    const shorter = textChange(keptText, text, { start: end, end });
    const size = ({ from, to, text: typed }: typeof change) => to - from + typed.length;
    if (size(shorter) < size(change)) [cursor, change] = [{ start: end, end }, shorter];
  }
  const place = (index: number) => selection.start + (index <= cursor.start ? index - cursor.start : Math.max(0, index - cursor.end));
  const from = place(change.from);
  const to = place(change.to);
  const typedTo = change.from + change.text.length;
  const answer = (edit: Edit, caret = typedTo) => ({ edit: renew(edit, left.key), left: { key: left.key, text, start: caret, end: caret } });

  if (from >= 0) {
    const was = blockText(blocks[indexOfKey(blocks, selection.key)]);
    const now = was.slice(0, from) + change.text + was.slice(to);
    return answer(changeText(blocks, selection.key, now, { key: selection.key, start: from, end: to }, next) ?? { blocks: [...blocks], selection });
  }
  // Backspace straight after the cursor moved on.
  if (!change.text && selection.start === 0) return answer(joinAbove(blocks, selection.key) ?? { blocks: [...blocks], selection });
  // Autocorrect of a word that stayed behind.
  if (keptText === undefined || change.to > keptText.length) return null;
  const corrected = changeText(blocks, left.key, keptText.slice(0, change.from) + change.text + keptText.slice(change.to), null, null);
  return corrected && answer({ blocks: corrected.blocks, selection }, cursor.start + typedTo - change.to);
}

/** Enter: splits the block at the cursor. On an empty list item it leaves the list. */
export function splitBlock(blocks: readonly EditorBlock[], { key, start, end }: Selection): Edit | null {
  const index = indexOfKey(blocks, key);
  const block = blocks[index];
  if (!block) return null;
  const length = blockText(block).length;
  if (length === 0 && isListItem(block)) return setKind(blocks, { key, start, end }, { type: "paragraph" });
  if (length === 0 && block.depth > 0) return outdent(blocks, { key, start, end });
  if (end === 0 && length > 0) {
    // At the start the whole block moves down, heading and all, under a blank one.
    const above = { ...following(block, []), ...(block.start !== undefined ? { start: block.start } : {}) };
    const { start: _start, ...moved } = block;
    return { blocks: replaceAt(blocks, index, above, moved), selection: { key, start: 0, end: 0 } };
  }
  const below = following(block, sliceRuns(block.runs, end));
  return {
    blocks: replaceAt(blocks, index, { ...block, runs: sliceRuns(block.runs, 0, start) }, below),
    selection: { key: below.key, start: 0, end: 0 },
  };
}

/** Backspace at the start of a block: a plain paragraph first, then part of the block above. */
export function joinAbove(blocks: readonly EditorBlock[], key: string): Edit | null {
  const index = indexOfKey(blocks, key);
  const block = blocks[index];
  if (!block) return null;
  if (block.type !== "paragraph") return setKind(blocks, { key, start: 0, end: 0 }, { type: "paragraph" });
  const above = blocks[index - 1];
  if (!above) return null;
  const caret = blockText(above).length;
  // What was nested under it is now under the block above, and no deeper than one step in.
  const shift = Math.max(0, block.depth - above.depth);
  const end = subtreeEnd(blocks, index);
  return {
    blocks: [
      ...blocks.slice(0, index - 1),
      { ...above, runs: joinRuns([...above.runs, ...block.runs]) },
      ...blocks.slice(index + 1, end).map((nested) => ({ ...nested, depth: nested.depth - shift })),
      ...blocks.slice(end),
    ],
    selection: { key: above.key, start: caret, end: caret },
  };
}

export function setKind(blocks: readonly EditorBlock[], selection: Selection, kind: BlockKind): Edit | null {
  const index = indexOfKey(blocks, selection.key);
  const block = blocks[index];
  if (!block) return null;
  const passed = kind.type === "numberedListItem" ? [...blocks] : passStart(blocks, index);
  return { blocks: replaceAt(passed, index, asKind(block, kind)), selection };
}

// Styles

/** Whether the selected text, or the next typed text, has the style. */
export function hasStyle(block: EditorBlock, { start, end }: Selection, style: Style, next: NextStyle | null): boolean {
  if (end > start) return sliceRuns(block.runs, start, end).every((run) => !!run[style]);
  return !!typedStyle(block.runs, start, end, next)[style];
}

/** Turns a style on or off for the selected text. */
export function toggleStyle(blocks: readonly EditorBlock[], selection: Selection, style: Style): Edit | null {
  const index = indexOfKey(blocks, selection.key);
  const block = blocks[index];
  const { start, end } = selection;
  if (!block || end <= start) return null;
  const on = !hasStyle(block, selection, style, null);
  const runs = styleRuns(block.runs, start, end, ({ text, ...was }) => makeRun(text, { ...was, [style]: on }));
  return { blocks: replaceAt(blocks, index, { ...block, runs }), selection };
}

// Links

export type Link = { href: string; start: number; end: number };

function linksIn(block: EditorBlock): Link[] {
  const out: Link[] = [];
  let at = 0;
  for (const { text, href } of block.runs) {
    const last = out[out.length - 1];
    if (href !== undefined) {
      if (last?.end === at && last.href === href) last.end += text.length;
      else out.push({ href, start: at, end: at + text.length });
    }
    at += text.length;
  }
  return out;
}

/** The link the cursor is in or beside, or that holds all of the selected text. */
export function linkAt(block: EditorBlock, { start, end }: Selection): Link | null {
  return linksIn(block).find((link) => link.start <= start && end <= link.end) ?? null;
}

/** Whether any link is at the cursor or in the selected text. */
export function touchesLink(block: EditorBlock, selection: Selection): boolean {
  return linkAt(block, selection) !== null || touched(block, selection).length > 0;
}

const touched = (block: EditorBlock, { start, end }: Selection) => linksIn(block).filter((link) => link.start < end && start < link.end);

/** Whether there is selected text to make a link of. */
export function canCreateLink(block: EditorBlock, { start, end }: Selection): boolean {
  return blockText(block).slice(start, end).trim() !== "";
}

const withHref = (href?: string) => ({ text, bold, italic }: Run) => makeRun(text, { bold, italic, href });

/** Makes the selected text a link. One it covers part of is replaced by it. */
export function createLink(blocks: readonly EditorBlock[], selection: Selection, href: string): Edit | null {
  const index = indexOfKey(blocks, selection.key);
  const block = blocks[index];
  if (!block || !canCreateLink(block, selection)) return null;
  const plain = touched(block, selection).reduce((runs, link) => styleRuns(runs, link.start, link.end, withHref()), block.runs);
  const runs = styleRuns(plain, selection.start, selection.end, withHref(href));
  return { blocks: replaceAt(blocks, index, { ...block, runs }), selection };
}

/** Gives the link at the selection another address. */
export function editLink(blocks: readonly EditorBlock[], selection: Selection, href: string): Edit | null {
  const index = indexOfKey(blocks, selection.key);
  const block = blocks[index];
  const link = block && linkAt(block, selection);
  if (!link) return null;
  const runs = styleRuns(block.runs, link.start, link.end, withHref(href));
  return { blocks: replaceAt(blocks, index, { ...block, runs }), selection };
}

/** Leaves every link at the selection as its words. */
export function removeLink(blocks: readonly EditorBlock[], selection: Selection): Edit | null {
  const index = indexOfKey(blocks, selection.key);
  const block = blocks[index];
  if (!block) return null;
  const at = linkAt(block, selection);
  const links = at ? [at] : touched(block, selection);
  if (links.length === 0) return null;
  const runs = links.reduce((was, link) => styleRuns(was, link.start, link.end, withHref()), block.runs);
  return { blocks: replaceAt(blocks, index, { ...block, runs }), selection };
}

// Nesting

/** A list item can go under the list item above it at the same depth. */
export function canIndent(blocks: readonly EditorBlock[], key: string): boolean {
  const index = indexOfKey(blocks, key);
  const block = blocks[index];
  if (!block || !isListItem(block)) return false;
  let above = index - 1;
  while (above >= 0 && blocks[above].depth > block.depth) above--;
  return above >= 0 && blocks[above].depth === block.depth && isListItem(blocks[above]);
}

export function canOutdent(blocks: readonly EditorBlock[], key: string): boolean {
  return (blocks[indexOfKey(blocks, key)]?.depth ?? 0) > 0;
}

/** Moves a block and what is nested under it one step. */
function move(blocks: readonly EditorBlock[], selection: Selection, by: 1 | -1): Edit {
  const index = indexOfKey(blocks, selection.key);
  const end = subtreeEnd(blocks, index);
  return {
    blocks: passStart(blocks, index).map((block, i) => {
      if (i < index || i >= end) return block;
      const moved = { ...block, depth: block.depth + by };
      // The list it leaves keeps its starting number.
      if (i === index) delete moved.start;
      return moved;
    }),
    selection,
  };
}

export function indent(blocks: readonly EditorBlock[], selection: Selection): Edit | null {
  return canIndent(blocks, selection.key) ? move(blocks, selection, 1) : null;
}

/** Moves a nested block out. Those after it in its old list nest under it, as on the website. */
export function outdent(blocks: readonly EditorBlock[], selection: Selection): Edit | null {
  return canOutdent(blocks, selection.key) ? move(blocks, selection, -1) : null;
}
