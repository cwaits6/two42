import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isUuid } from "@/lib/groups/active";
import { readList } from "@/lib/supabase/readList";

// The same limits message_report() enforces, checked first so a bad request
// gets a 400 without a round trip.
export const REPORT_TEXT_MAX = 4000;
export const REPORT_NOTE_MAX = 1000;

// char_length() counts code points; String.length counts UTF-16 units.
const charLength = (s: string) => [...s].length;

export interface ReportRequest {
  messageId: string;
  text: string;
  note: string | null;
}

/** A report from the phone, or null when it can't be one. */
export function parseReportRequest(body: unknown): ReportRequest | null {
  if (!body || typeof body !== "object") return null;
  const { messageId, text, note } = body as Record<string, unknown>;
  if (typeof messageId !== "string" || !isUuid(messageId)) return null;
  if (typeof text !== "string") return null;
  const cleanText = text.trim();
  if (!cleanText || charLength(cleanText) > REPORT_TEXT_MAX) return null;
  if (note !== undefined && note !== null && typeof note !== "string") return null;
  const cleanNote = typeof note === "string" ? note.trim() : "";
  if (charLength(cleanNote) > REPORT_NOTE_MAX) return null;
  return { messageId, text: cleanText, note: cleanNote || null };
}

/**
 * The HTTP status for an error from a Messages function. MS001 (Messages is
 * off) and MS003 (not an approved member) are both a refusal; MS006 is used
 * for a message or report the caller can't see as well as one that doesn't
 * exist, so it stays a plain 404.
 */
export function messagesErrorStatus(code: string | undefined): number {
  switch (code) {
    case "MS001":
    case "MS003":
      return 403;
    case "MS005":
      return 400;
    case "MS006":
      return 404;
    default:
      return 500;
  }
}

const NAME_COLUMNS = "first_name, last_name, preferred_name, suffix";

export const OPEN_REPORT_SELECT =
  `id, reported_text, note, created_at, reporter:profiles!reported_messages_reporter_fkey(${NAME_COLUMNS}), sender:profiles!reported_messages_sender_fkey(${NAME_COLUMNS})` as const;

interface NameParts {
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
}

export interface OpenReport {
  id: string;
  reported_text: string;
  note: string | null;
  created_at: string;
  reporter: NameParts | null;
  sender: NameParts | null;
}

/**
 * The church's open reports, newest first, or null when they couldn't be
 * read. Only the reported copy is read: a church admin never sees the rest of
 * the conversation.
 */
export async function listOpenReports(
  supabase: SupabaseClient<Database>,
  orgId: string,
): Promise<OpenReport[] | null> {
  const read = await supabase
    .from("reported_messages")
    .select(OPEN_REPORT_SELECT)
    .eq("org_id", orgId)
    .is("resolved_at", null)
    .order("created_at", { ascending: false });
  return readList(read as { data: OpenReport[] | null; error: typeof read.error }, "open reports");
}
