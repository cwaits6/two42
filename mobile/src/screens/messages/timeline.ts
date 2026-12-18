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
      /**
       * What the message answers. `joined`: it comes right after the original or another reply to it,
       * so the line joins them; otherwise a faint copy of the original sits above it.
       * `original` is null when that message isn't loaded on this phone.
       */
      reply: { to: string; joined: boolean; original: ChatMessage | null } | null;
      /** The connecting line runs up into the message before, and down into the one after. */
      lineAbove: boolean;
      lineBelow: boolean;
      /** On a message others answered: how many replies, and who wrote them, first replier first. */
      replies: { count: number; senderIds: string[] } | null;
    };

type MessageItem = Extract<TimelineItem, { kind: "message" }>;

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

/** The replies to each message, in order. A reply to a reply belongs to the same original. */
function threads(messages: readonly ChatMessage[]): { rootOf: Map<string, string>; replies: Map<string, ChatMessage[]> } {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const rootOf = new Map<string, string>();
  const replies = new Map<string, ChatMessage[]>();
  for (const message of messages) {
    if (!message.replyTo || message.replyTo === message.id) continue;
    let root = message.replyTo;
    // Up to the original, however deep; a loop of replies stops where it comes back round.
    const passed = new Set([message.id, root]);
    for (let up = byId.get(root)?.replyTo; up && !passed.has(up); up = byId.get(root)?.replyTo) {
      passed.add(up);
      root = up;
    }
    rootOf.set(message.id, root);
    if (!message.deleted && !message.removedByChurch) replies.set(root, [...(replies.get(root) ?? []), message]);
  }
  return { rootOf, replies };
}

/** The original and its replies, oldest first, for the focused view. */
export function threadOf(messages: readonly ChatMessage[], rootId: string): ChatMessage[] {
  const { rootOf } = threads(messages);
  return messages.filter((m) => m.id === rootId || rootOf.get(m.id) === rootId);
}

/** The message a thread starts from: the original a reply answers, or the message itself. */
export function rootOf(messages: readonly ChatMessage[], messageId: string): string {
  return threads(messages).rootOf.get(messageId) ?? messageId;
}

/** "1 reply", "3 replies". */
export function repliesLabel(count: number): string {
  return count === 1 ? "1 reply" : `${count} replies`;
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
  const byId = new Map(messages.map((m) => [m.id, m]));
  const { rootOf: roots, replies } = threads(messages);
  let previous: ChatMessage | null = null;
  let previousItem: MessageItem | null = null;
  for (const message of messages) {
    const newDay = !previous || dayOf(previous.at, zone) !== dayOf(message.at, zone);
    if (newDay) items.push({ kind: "day", key: `day-${dayOf(message.at, zone)}`, label: dayLabel(message.at, zone, now) });
    const unread = message.id === firstUnreadId;
    if (unread) items.push({ kind: "new", key: "new" });
    const gap = !previous || Date.parse(message.at) - Date.parse(previous.at) >= TIME_GAP_MS;
    const time = newDay || gap ? timeLabel(message.at, zone) : null;
    const root = roots.get(message.id);
    const previousRoot = previous ? (roots.get(previous.id) ?? previous.id) : null;
    const joined = !!root && previousRoot === root;
    const answered = replies.get(message.id);
    const item: MessageItem = {
      kind: "message",
      key: message.id,
      message,
      time,
      startsRun: newDay || unread || time !== null || previous?.senderId !== message.senderId,
      reply: message.replyTo ? { to: message.replyTo, joined, original: byId.get(message.replyTo) ?? null } : null,
      lineAbove: joined,
      lineBelow: false,
      replies: answered ? { count: answered.length, senderIds: [...new Set(answered.map((m) => m.senderId))] } : null,
    };
    if (joined && previousItem) previousItem.lineBelow = true;
    items.push(item);
    previous = message;
    previousItem = item;
  }
  return items;
}
