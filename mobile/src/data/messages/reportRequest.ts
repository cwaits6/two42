import type { ChatMessage } from "./types";

// The limits the web app's report route and message_report() enforce, from
// lib/messages/reports.ts; keep the two in step.
export const REPORT_TEXT_MAX = 4000;
export const REPORT_NOTE_MAX = 1000;
export const REPORT_EARLIER_MAX = 5;
export const REPORT_PHOTOS_MAX = 10;
/** How many earlier messages the report screen offers to choose from. */
export const REPORT_EARLIER_OFFERED = 10;

/** An earlier message of the conversation, as this phone opened it. */
export type ReportedEarlier = { messageId: string; text: string | null; hasPhoto: boolean };

/** What the web app's report route takes. */
export type MessageReport = {
  messageId: string;
  /** Null for a photo with no words. */
  text: string | null;
  note: string | null;
  earlier: ReportedEarlier[];
  photoCount: number;
};

// The server counts code points; String.length counts UTF-16 units.
function clip(text: string, max: number): string {
  const points = [...text];
  return points.length > max ? points.slice(0, max).join("").trim() : text;
}

const words = (message: ChatMessage) => clip(message.text.trim(), REPORT_TEXT_MAX);

/** Whether the server holds the message as one with something in it. */
function hasContent(message: ChatMessage): boolean {
  return !message.deleted && !message.removedByChurch && message.status === "sent" && (!!message.text.trim() || message.photos.length > 0);
}

/** Someone else's message, sent and still there: what Report message is offered on. */
export function reportable(message: ChatMessage): boolean {
  return !message.mine && hasContent(message);
}

/** The messages before the reported one that can go with it, newest last. Anyone's, the viewer's own included. */
export function earlierChoices(messages: readonly ChatMessage[], messageId: string): ChatMessage[] {
  const at = messages.findIndex((m) => m.id === messageId);
  if (at <= 0) return [];
  return messages.slice(0, at).filter(hasContent).slice(-REPORT_EARLIER_OFFERED);
}

/**
 * The route's body for a report of `message` with the earlier messages the
 * reporter chose, kept in the conversation's order and to the route's limits.
 */
export function buildReport(
  message: ChatMessage,
  chosen: readonly ChatMessage[],
  note: string,
): MessageReport {
  const earlier = chosen
    .filter((m) => m.id !== message.id && hasContent(m))
    .slice(-REPORT_EARLIER_MAX)
    .map((m) => ({ messageId: m.id, text: words(m) || null, hasPhoto: m.photos.length > 0 }));
  const cleanNote = clip(note.trim(), REPORT_NOTE_MAX);
  return {
    messageId: message.id,
    text: words(message) || null,
    note: cleanNote || null,
    earlier,
    photoCount: Math.min(message.photos.length, REPORT_PHOTOS_MAX),
  };
}
