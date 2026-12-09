import { detectEmailColumn, detectNameColumn, importCandidates, parseCSV, UnterminatedQuoteError } from "@/shared/inviteCsv";

export type ImportRow = { name: string; email: string; status: "new" | "existing"; selected: boolean };

/** A file's people, or the web's reason it can't be read, with its columns when it has any. */
export type ReadImport =
  | { ok: true; headers: string[]; emailColumn: string; candidates: { name: string; email: string }[] }
  | { ok: false; message: string; headers: string[] };

export const NOT_CSV = "Choose a file that ends in .csv.";

/** The web's checks, in its order and words. */
export function readImportFile(text: string): ReadImport {
  let parsed: string[][];
  try {
    parsed = parseCSV(text);
  } catch (error) {
    if (!(error instanceof UnterminatedQuoteError)) throw error;
    return { ok: false, headers: [], message: "This file has an opening quote with no closing quote. Fix it, then choose the file again." };
  }
  if (parsed.length < 2) {
    return { ok: false, headers: [], message: "This file has no rows to import. Add at least one row under the column names." };
  }
  const headers = parsed[0];
  const emailIdx = detectEmailColumn(headers);
  if (emailIdx === -1) {
    return { ok: false, headers, message: "Couldn't find an email column. Name one column Email, then choose the file again." };
  }
  const candidates = importCandidates(parsed.slice(1), detectNameColumn(headers), emailIdx);
  if (candidates.length === 0) {
    return { ok: false, headers, message: "Couldn't find any email addresses in the email column. Check the file, then choose it again." };
  }
  return { ok: true, headers, emailColumn: headers[emailIdx], candidates };
}

/** New people first and chosen, then those who have already joined, unchosen; each by address. */
export function importRows(candidates: { name: string; email: string }[], joined: Set<string>): ImportRow[] {
  return candidates
    .map((c) => ({ ...c, status: joined.has(c.email) ? ("existing" as const) : ("new" as const), selected: !joined.has(c.email) }))
    .sort((a, b) => (a.status === b.status ? a.email.localeCompare(b.email) : a.status === "new" ? -1 : 1));
}

export const invitesLabel = (count: number) => `Send ${count} ${count === 1 ? "invite" : "invites"}`;
