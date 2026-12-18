import type { ConversationKind } from "./types";

/** One message as the export reads it, with people still as ids. */
export type ExportMessage = {
  sender: string;
  text: string;
  mentions: string[];
  at: string;
  edited: boolean;
  deleted: boolean;
  /** False for one written on this phone that never reached the server. */
  sent: boolean;
  reactions: { emoji: string; by: string[] }[];
};

/** One conversation as this phone holds it. */
export type ExportSource = {
  kind: ConversationKind;
  title: string;
  /** Everyone in it but the viewer, as ids. */
  people: string[];
  messages: ExportMessage[];
  /** Messages were sent before this phone could open the conversation. */
  joinedLate: boolean;
  /** Messages that would not open on this phone. */
  unopened: number;
};

export const MESSAGES_EXPORT_FILE = "my-two42-messages.json";

export const MESSAGES_EXPORT_NOTE =
  "Made on this phone from the conversations it holds, opened here. It was not sent to two42. " +
  "It holds only what this phone could open, leaves out deleted messages, and doesn't include photos.";

function missing(source: ExportSource): string | null {
  const parts: string[] = [];
  if (source.joinedLate) parts.push("Messages sent before this phone joined the conversation can't be opened here.");
  if (source.unopened > 0) {
    parts.push(source.unopened === 1 ? "1 message couldn't be opened on this phone." : `${source.unopened} messages couldn't be opened on this phone.`);
  }
  return parts.length > 0 ? `${parts.join(" ")} They aren't in this file.` : null;
}

/** The person's conversations as a JSON file. `nameOf` gives "You", a name, or "Deleted member". */
export function messagesExport(sources: ExportSource[], nameOf: (id: string) => string, exportedAt: string): string {
  const conversations = sources.map((source) => ({
    kind: source.kind,
    title: source.title,
    people: source.people.map(nameOf),
    missing: missing(source),
    messages: source.messages
      .filter((m) => !m.deleted)
      .map((m) => ({
        from: nameOf(m.sender),
        sent_at: m.at,
        text: m.text,
        edited: m.edited,
        ...(m.sent ? {} : { not_sent: true }),
        mentions: m.mentions.map(nameOf),
        reactions: m.reactions.filter((r) => r.by.length > 0).map((r) => ({ emoji: r.emoji, by: r.by.map(nameOf) })),
      })),
  }));
  return JSON.stringify({ note: MESSAGES_EXPORT_NOTE, exported_at: exportedAt, conversations }, null, 2);
}
