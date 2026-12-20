import { isUuid } from "@/lib/groups/active";
import { REPORT_KINDS, REPORT_NOTE_MAX, type ReportKind } from "@/lib/reports/copy";

/** The body of `POST /api/reports`, from the web and the phone app. */
export interface ContentReportRequest {
  kind: ReportKind;
  id: string;
  /** Null when no note was written. */
  note: string | null;
}

// char_length() counts code points; String.length counts UTF-16 units.
const charLength = (s: string) => [...s].length;

/** A report from a client, or null when it can't be one. */
export function parseContentReport(body: unknown): ContentReportRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { kind, id, note } = body as Record<string, unknown>;
  if (typeof kind !== "string" || !REPORT_KINDS.includes(kind as ReportKind)) return null;
  if (typeof id !== "string" || !isUuid(id)) return null;
  if (note !== undefined && note !== null && typeof note !== "string") return null;
  const cleanNote = typeof note === "string" ? note.trim() : "";
  if (charLength(cleanNote) > REPORT_NOTE_MAX) return null;
  return { kind: kind as ReportKind, id: id.toLowerCase(), note: cleanNote || null };
}

/**
 * The HTTP status for an error from the content report functions: CR003 is
 * not a church admin, CR004 the caller's own post or page, CR005 bad input,
 * and CR006 a row that is missing, in another church or already closed.
 */
export function contentReportErrorStatus(code: string | undefined): number {
  switch (code) {
    case "CR003":
    case "CR004":
      return 403;
    case "CR005":
      return 400;
    case "CR006":
      return 404;
    default:
      return 500;
  }
}
