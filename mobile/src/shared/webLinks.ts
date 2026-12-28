// Copied from lib/webLinks.ts in the web app; keep the two in step.
// Finds the web addresses in plain text, so a page can show them as links.

export interface TextPart {
  text: string;
  /** Where the part links to, always http:// or https:// in lower case, or the iPhone won't open it; null for plain text. */
  href: string | null;
}

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const CLOSES = /[.,;:!?'’”)\]}]$/;

/** The address without the punctuation that ends the sentence around it. A bracket it opened itself stays. */
function withoutClosing(address: string): string {
  let kept = address;
  while (CLOSES.test(kept)) {
    if (kept.endsWith(")") && kept.split("(").length >= kept.split(")").length) break;
    // The brackets around an IPv6 host are part of the address.
    if (kept.endsWith("]") && kept.split("[").length >= kept.split("]").length) break;
    kept = kept.slice(0, -1);
  }
  return kept;
}

export function webLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let read = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const address = withoutClosing(match[0]);
    // The scheme or "www." alone is no address.
    if (!/^(?:https?:\/\/|www\.)[^\s/?#.]/i.test(address)) continue;
    if (match.index > read) parts.push({ text: text.slice(read, match.index), href: null });
    const href = /^www\./i.test(address) ? `https://${address}` : address.replace(/^https?/i, (scheme) => scheme.toLowerCase());
    parts.push({ text: address, href });
    read = match.index + address.length;
  }
  if (read < text.length) parts.push({ text: text.slice(read), href: null });
  return parts;
}
