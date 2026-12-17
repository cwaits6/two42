import type { ConversationRow } from "@/data/messages/types";
import { formatInZone, zoned } from "@/shared/zone";

/** What a conversation shows until the other person's phone has let this one in. */
export function notJoinedLine(firstName: string): string {
  return `Messages will appear when ${firstName} is next in the app`;
}

/** The line under a conversation's title; null when there is nothing to say yet. */
export function rowSubtitle(row: Pick<ConversationRow, "notJoinedFor" | "preview">): string | null {
  if (row.notJoinedFor) return notJoinedLine(row.notJoinedFor);
  return row.preview;
}

/** The time today, Yesterday, the weekday within the last week, else the date. */
export function rowTime(iso: string, zone: string, now: Date): string {
  const today = zoned(now.toISOString(), zone);
  const at = zoned(iso, zone);
  if (at.hasSame(today, "day")) return formatInZone(iso, zone, { hour: "numeric", minute: "2-digit" });
  if (at.hasSame(today.minus({ days: 1 }), "day")) return "Yesterday";
  if (at > today.minus({ days: 7 }) && at < today) return formatInZone(iso, zone, { weekday: "long" });
  return formatInZone(iso, zone, { month: "short", day: "numeric", ...(at.year !== today.year && { year: "numeric" }) });
}

/** The badge's text; nothing at zero. */
export function unreadBadge(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 99 ? "99+" : String(unread);
}

export function unreadLabel(unread: number): string | null {
  if (unread <= 0) return null;
  return unread === 1 ? "1 unread message" : `${unread} unread messages`;
}

/** What VoiceOver reads for a row. */
export function rowLabel(row: ConversationRow, zone: string, now: Date): string {
  return [row.title, rowSubtitle(row), rowTime(row.at, zone, now), unreadLabel(row.unread)].filter(Boolean).join(", ");
}
