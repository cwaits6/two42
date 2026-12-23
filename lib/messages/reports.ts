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

export const REPORT_EARLIER_MAX = 5;
export const REPORT_PHOTOS_MAX = 10;

/** An earlier message of the same conversation, as the reporter's phone opened it. */
export interface EarlierMessage {
  messageId: string;
  text: string | null;
  hasPhoto: boolean;
}

export interface ReportRequest {
  messageId: string;
  /** Null for a photo with no words. */
  text: string | null;
  note: string | null;
  earlier: EarlierMessage[];
  photoCount: number;
}

function parseEarlier(value: unknown, reportedId: string): EarlierMessage[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > REPORT_EARLIER_MAX) return null;
  const seen = new Set([reportedId.toLowerCase()]);
  const earlier: EarlierMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { messageId, text, hasPhoto } = item as Record<string, unknown>;
    if (typeof messageId !== "string" || !isUuid(messageId) || seen.has(messageId.toLowerCase())) return null;
    if (text !== undefined && text !== null && typeof text !== "string") return null;
    if (hasPhoto !== undefined && typeof hasPhoto !== "boolean") return null;
    const cleanText = typeof text === "string" ? text.trim() : "";
    if (charLength(cleanText) > REPORT_TEXT_MAX) return null;
    if (!cleanText && hasPhoto !== true) return null;
    seen.add(messageId.toLowerCase());
    earlier.push({ messageId, text: cleanText || null, hasPhoto: hasPhoto === true });
  }
  return earlier;
}

/** A report from the phone, or null when it can't be one. */
export function parseReportRequest(body: unknown): ReportRequest | null {
  if (!body || typeof body !== "object") return null;
  const { messageId, text, note, earlier, photoCount } = body as Record<string, unknown>;
  if (typeof messageId !== "string" || !isUuid(messageId)) return null;
  if (photoCount !== undefined && (!Number.isInteger(photoCount) || (photoCount as number) < 0 || (photoCount as number) > REPORT_PHOTOS_MAX)) {
    return null;
  }
  const photos = (photoCount as number | undefined) ?? 0;
  if (text !== undefined && text !== null && typeof text !== "string") return null;
  const cleanText = typeof text === "string" ? text.trim() : "";
  // A photo can be sent with no words, so text is required only without one.
  if ((!cleanText && photos === 0) || charLength(cleanText) > REPORT_TEXT_MAX) return null;
  if (note !== undefined && note !== null && typeof note !== "string") return null;
  const cleanNote = typeof note === "string" ? note.trim() : "";
  if (charLength(cleanNote) > REPORT_NOTE_MAX) return null;
  const cleanEarlier = parseEarlier(earlier, messageId);
  if (!cleanEarlier) return null;
  return { messageId, text: cleanText || null, note: cleanNote || null, earlier: cleanEarlier, photoCount: photos };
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

const EARLIER_SELECT =
  `earlier:reported_message_context(position, body, has_photo, sender:profiles!reported_message_context_sender_fkey(${NAME_COLUMNS}))` as const;

export const OPEN_REPORT_SELECT =
  `id, reported_text, photo_count, note, created_at, message_deleted, reporter:profiles!reported_messages_reporter_fkey(${NAME_COLUMNS}), sender:profiles!reported_messages_sender_fkey(${NAME_COLUMNS}), ${EARLIER_SELECT}` as const;

export const REMOVED_REPORT_SELECT =
  `id, message_id, reported_text, photo_count, resolved_at, sender:profiles!reported_messages_sender_fkey(${NAME_COLUMNS}), resolver:profiles!reported_messages_resolved_by_fkey(${NAME_COLUMNS})` as const;

interface NameParts {
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
}

/** An earlier message sent with a report: the reporter's copy of it. */
export interface ReportedEarlierMessage {
  position: number;
  body: string | null;
  /** The message had a photo. No copy of it is stored. */
  has_photo: boolean;
  sender: NameParts | null;
}

export interface OpenReport {
  id: string;
  /** Null for a photo with no words. */
  reported_text: string | null;
  photo_count: number;
  note: string | null;
  created_at: string;
  /** The message went with its event or its group, so there is nothing left to delete. */
  message_deleted: boolean | null;
  reporter: NameParts | null;
  sender: NameParts | null;
  /** Oldest first. */
  earlier: ReportedEarlierMessage[];
}

export interface RemovedReport {
  id: string;
  reported_text: string | null;
  photo_count: number;
  resolved_at: string;
  sender: NameParts | null;
  /** The church admin who removed the message, or null once their account is deleted. */
  resolver: NameParts | null;
}

/**
 * The church's open reports, newest first, or null when they couldn't be
 * read. Only what the reporter sent is read: the reported message and the
 * earlier messages they chose. A church admin never sees the rest of the
 * conversation.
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
  const reports = readList(read as { data: OpenReport[] | null; error: typeof read.error }, "open reports");
  return reports?.map((report) => ({
    ...report,
    earlier: [...(report.earlier ?? [])].sort((a, b) => a.position - b.position),
  })) ?? null;
}

/** How long a removed message stays listed on the Reports page. */
export const REMOVED_REPORT_DAYS = 30;
const REMOVED_REPORT_LIMIT = 200;
const REMOVED_REPORT_PAGES = 5;

/**
 * The messages a church admin removed in the last 30 days, newest first, or
 * null when they couldn't be read. Every report on a removed message closes
 * as removed, so each message is listed once.
 */
export async function listRemovedReports(
  supabase: SupabaseClient<Database>,
  orgId: string,
  now: Date = new Date(),
): Promise<RemovedReport[] | null> {
  const since = new Date(now.getTime() - REMOVED_REPORT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  type Row = RemovedReport & { message_id: string };
  const seen = new Set<string>();
  const removed: RemovedReport[] = [];
  // Many people can report one message, so a page of reports may hold few
  // messages; the limit is on messages, and the page count bounds the reads.
  for (let page = 0; page < REMOVED_REPORT_PAGES; page += 1) {
    const from = page * REMOVED_REPORT_LIMIT;
    const read = await supabase
      .from("reported_messages")
      .select(REMOVED_REPORT_SELECT)
      .eq("org_id", orgId)
      .eq("resolution", "removed")
      .gte("resolved_at", since)
      .order("resolved_at", { ascending: false })
      .order("id")
      .range(from, from + REMOVED_REPORT_LIMIT - 1);
    const rows = readList(read as { data: Row[] | null; error: typeof read.error }, "removed reports");
    if (!rows) return null;
    for (const { message_id, ...report } of rows) {
      if (seen.has(message_id)) continue;
      seen.add(message_id);
      removed.push(report);
      if (removed.length === REMOVED_REPORT_LIMIT) return removed;
    }
    if (rows.length < REMOVED_REPORT_LIMIT) break;
  }
  return removed;
}
