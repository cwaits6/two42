// Announcement bodies are stored as editor blocks (JSON) or, for older posts,
// as HTML. The app shows them as plain paragraphs; links and formatting stay on the web.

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

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

function fromHtml(html: string): Paragraph[] {
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n• ")
    .replace(/<\/\s*(p|div|h[1-6]|li|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name]);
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
