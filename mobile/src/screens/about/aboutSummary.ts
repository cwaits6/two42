import { announcementParagraphs, type Paragraph } from "@/shared/announcementText";

// The About summary is stored as the web editor's blocks. The app shows them as plain paragraphs and
// edits them as plain text, so it only edits a summary that plain text can hold in full.

export const SUMMARY_FORMATTED = "This summary has formatting. Edit it on the web.";

type Stored = Record<string, unknown>;

const isRecord = (value: unknown): value is Stored => typeof value === "object" && value !== null && !Array.isArray(value);

function storedBlocks(body: string | null | undefined): unknown[] | null {
  if (!body) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The summary as paragraphs. A body that is not editor blocks shows as unwritten, as it does on the web. */
export function summaryParagraphs(body: string | null | undefined): Paragraph[] {
  return storedBlocks(body) ? announcementParagraphs(body) : [];
}

/** A style the editor's default leaves unset: `true` for bold and the like, or a named color. */
const styled = (value: unknown) => value === true || (typeof value === "string" && value !== "default");

/** One run of text with nothing plain text would lose, or null. */
function plainRun(item: unknown): string | null {
  if (typeof item === "string") return item;
  if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") return null;
  if (isRecord(item.styles) && Object.values(item.styles).some(styled)) return null;
  return item.text;
}

/** The editor's paragraph defaults; a paragraph set otherwise would lose that setting when written back. */
const PARAGRAPH_DEFAULTS: Record<string, unknown> = { textAlignment: "left", textColor: "default", backgroundColor: "default" };

const defaultProps = (props: unknown) =>
  props === undefined ||
  (isRecord(props) && Object.entries(props).every(([key, value]) => value === undefined || value === (PARAGRAPH_DEFAULTS[key] ?? "default")));

/** A paragraph's text when it is only unstyled text on one line, with nothing nested under it. */
function plainParagraph(block: unknown): string | null {
  if (!isRecord(block) || block.type !== "paragraph" || !defaultProps(block.props)) return null;
  if (Array.isArray(block.children) && block.children.length > 0) return null;
  const content = block.content ?? [];
  const runs = (typeof content === "string" ? [content] : Array.isArray(content) ? content : [null]).map(plainRun);
  if (runs.some((run) => run === null)) return null;
  const text = runs.join("");
  return text.includes("\n") ? null : text;
}

export type EditableSummary = { editable: true; text: string } | { editable: false };

/**
 * The stored summary as text a leader can edit here, one paragraph to a line. Not editable when it
 * holds anything that text would lose: a heading, a list, a quote, a link, bold or italic, or a
 * paragraph's alignment or color.
 */
export function editableSummary(body: string | null | undefined): EditableSummary {
  const blocks = storedBlocks(body);
  // Nothing saved, or an older body the web editor also opens blank.
  if (!blocks) return { editable: true, text: "" };
  const lines = blocks.map(plainParagraph);
  if (lines.some((line) => line === null)) return { editable: false };
  return { editable: true, text: lines.join("\n").trimEnd() };
}

/** Edited text as the blocks the web editor reads: a paragraph for each line, and none for no text. */
export function summaryBlocks(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed.trim()) return "[]";
  return JSON.stringify(
    trimmed.split("\n").map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line, styles: {} }] : [],
    })),
  );
}
