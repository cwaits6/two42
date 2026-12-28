// Copied from lib/serving/pdfContent.ts in the web app; keep the two in step.
// Whether a file is a PDF, from its content. Its name and the type it was sent
// with are the sender's word.

const bytesOf = (text: string) => Array.from(text, (character) => character.charCodeAt(0));

const HEADER = bytesOf("%PDF-");
const XREF = bytesOf("startxref");
const END = bytesOf("%%EOF");

function holdsAt(bytes: Uint8Array, mark: number[], at: number): boolean {
  return mark.every((byte, i) => bytes[at + i] === byte);
}

/** Where the mark last starts before `before`, or -1. */
function lastIndexOf(bytes: Uint8Array, mark: number[], before: number): number {
  for (let at = before - mark.length; at >= 0; at--) if (holdsAt(bytes, mark, at)) return at;
  return -1;
}

/** True for a file that opens as a PDF does and holds the table and the end mark every whole PDF has. */
export function isPdf(bytes: Uint8Array): boolean {
  if (!holdsAt(bytes, HEADER, 0)) return false;
  const end = lastIndexOf(bytes, END, bytes.length);
  return end > 0 && lastIndexOf(bytes, XREF, end) > 0;
}
