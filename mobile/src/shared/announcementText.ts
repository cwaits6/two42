// Announcement bodies are stored as editor blocks (JSON) or, for older posts,
// as HTML. This reads them as plain paragraphs, for previews and the About summary;
// announcementFormat.ts reads them with their formatting.

export type Paragraph = { kind: "text" | "heading" | "bullet" | "quote"; text: string };

type Block = { type?: unknown; content?: unknown; children?: unknown };

function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object") {
        const piece = part as { text?: unknown; content?: unknown };
        if (typeof piece.text === "string") return piece.text;
        return inlineText(piece.content);
      }
      return "";
    })
    .join("");
}

function fromBlocks(blocks: Block[], out: Paragraph[]) {
  for (const block of blocks) {
    const text = inlineText(block.content).trim();
    const kind: Paragraph["kind"] =
      block.type === "heading"
        ? "heading"
        : block.type === "bulletListItem" || block.type === "numberedListItem"
          ? "bullet"
          : block.type === "quote"
            ? "quote"
            : "text";
    if (text) out.push({ kind, text });
    if (Array.isArray(block.children)) fromBlocks(block.children as Block[], out);
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201c", rdquo: "\u201d", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026",
};

/** A character reference as its character; an unknown name or an invalid code point stays as written. */
function decodeEntity(ref: string, body: string): string {
  if (body[0] === "#") {
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
      ? String.fromCodePoint(code)
      : ref;
  }
  const name = body.toLowerCase();
  return Object.prototype.hasOwnProperty.call(ENTITIES, name) ? ENTITIES[name] : ref;
}

function fromHtml(html: string): Paragraph[] {
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n• ")
    .replace(/<\/\s*(p|div|h[1-6]|li|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, decodeEntity);
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.startsWith("• ") ? { kind: "bullet", text: line.slice(2) } : { kind: "text", text: line }));
}

export function announcementParagraphs(content: string | null | undefined): Paragraph[] {
  if (!content) return [];
  try {
    const parsed: unknown = JSON.parse(content);
    if (Array.isArray(parsed)) {
      const out: Paragraph[] = [];
      fromBlocks(parsed as Block[], out);
      return out;
    }
  } catch {
    // Not JSON: an older post stored as HTML or plain text.
  }
  return fromHtml(content);
}

/** The first paragraph, for a preview line. */
export function announcementPreview(content: string | null | undefined): string {
  return announcementParagraphs(content)[0]?.text ?? "";
}
