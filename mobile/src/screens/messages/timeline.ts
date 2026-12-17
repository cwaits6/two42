import type { ChatMessage } from "@/data/messages/types";
import { formatInZone, zoned } from "@/shared/zone";

/** A time is shown again once this long has passed since the message before. */
export const TIME_GAP_MS = 15 * 60 * 1000;

export type TimelineItem =
  | { kind: "day"; key: string; label: string }
  | { kind: "new"; key: "new" }
  | {
      kind: "message";
      key: string;
      message: ChatMessage;
      /** The time to show above the message; null when it follows closely on the one before. */
      time: string | null;
      /** Whether the sender's name leads the message, in a chat. */
      startsRun: boolean;
    };

const dayOf = (iso: string, zone: string) => zoned(iso, zone).toFormat("yyyy-LL-dd");

/** Today, Yesterday, or the date, with the year only when it isn't this one. */
export function dayLabel(iso: string, zone: string, now: Date): string {
  const today = zoned(now.toISOString(), zone);
  const day = zoned(iso, zone);
  if (day.hasSame(today, "day")) return "Today";
  if (day.hasSame(today.minus({ days: 1 }), "day")) return "Yesterday";
  return formatInZone(iso, zone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(day.year !== today.year && { year: "numeric" }),
  });
}

export function timeLabel(iso: string, zone: string): string {
  return formatInZone(iso, zone, { hour: "numeric", minute: "2-digit" });
}

/**
 * The conversation oldest first: a divider at each new day, the New messages
 * line before the first unread message, and a time on a message that starts a
 * day or comes 15 minutes or more after the one before.
 */
export function buildTimeline(
  messages: readonly ChatMessage[],
  { zone, now, firstUnreadId }: { zone: string; now: Date; firstUnreadId: string | null },
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let previous: ChatMessage | null = null;
  for (const message of messages) {
    const newDay = !previous || dayOf(previous.at, zone) !== dayOf(message.at, zone);
    if (newDay) items.push({ kind: "day", key: `day-${dayOf(message.at, zone)}`, label: dayLabel(message.at, zone, now) });
    const unread = message.id === firstUnreadId;
    if (unread) items.push({ kind: "new", key: "new" });
    const gap = !previous || Date.parse(message.at) - Date.parse(previous.at) >= TIME_GAP_MS;
    const time = newDay || gap ? timeLabel(message.at, zone) : null;
    items.push({
      kind: "message",
      key: message.id,
      message,
      time,
      startsRun: newDay || unread || time !== null || previous?.senderId !== message.senderId,
    });
    previous = message;
  }
  return items;
}
