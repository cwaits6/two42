// Copied from lib/events/hostMessages.ts in the web app; keep the two in step.
import { joinNames } from "./householdReply";
import { displayName, hasName, type NameParts } from "./names";
import { formatInZone } from "./zone";

export const SEND_MESSAGE = "Send a message";
export const WHO_GETS_IT = "Who gets it?";
export const WAITING_LIST_HELP = "Includes the waiting list.";
export const COUNT_FAILED = "Couldn't count who gets this. Try again.";
export const MESSAGE_LABEL = "Message";
export const MESSAGE_HELP =
  "They get a notification, or an email if we can't reach their phone. The whole message is on the event page.";
export const NO_ADDRESS = "You need an email address on your account to send a message.";
export const CLOSE_TITLE = "Leave without sending?";
export const CLOSE_BODY = "Your message will be lost.";
export const CLOSE_KEEP = "Keep editing";
export const CLOSE_LEAVE = "Leave without sending";
export const SENDING = "Sending…";
export const SEND_FAILED = "Couldn't send the message. Try again.";
export const SENT_HEADING = "Sent messages";
export const SENT_FAILED = "Couldn't load sent messages. Try again.";
export const RECEIVED_HEADING = "Messages from hosts";
export const RECEIVED_FAILED = "Couldn't load messages from hosts. Try again.";

/** The most characters a message has; the database refuses more. */
export const MESSAGE_MAX = 1000;

/** The query parameter that carries a message's id in a link to its event. */
export const MESSAGE_PARAM = "message";

export type MessageChoice = "everyone" | "going" | "maybe" | "no" | "no_reply";

export const MESSAGE_CHOICES: { value: MessageChoice; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "going", label: "Going" },
  { value: "maybe", label: "Maybe" },
  { value: "no", label: "Can't go" },
  { value: "no_reply", label: "No reply yet" },
];

export const isMessageChoice = (value: unknown): value is MessageChoice =>
  MESSAGE_CHOICES.some((choice) => choice.value === value);

/** How many people a choice reaches, and how many in it nothing reaches. */
export interface MessageCount {
  people: number;
  unreachable: number;
}

/** What became of a send. `waiting` are among the `sent`. */
export interface MessageResult {
  sent: number;
  waiting: number;
  missed: number;
}

/** One row of "Sent messages", which only hosts read. */
export interface SentMessage {
  id: string;
  body: string;
  choice: string;
  people: number;
  sent_at: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  suffix: string | null;
}

/** One row of "Messages from hosts", which only the people it was sent to read. */
export interface ReceivedMessage extends Omit<SentMessage, "choice" | "people"> {
  is_own: boolean;
  /** Who it is about in the reader's household; null for someone with no name saved. */
  about_names: (string | null)[];
}

const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);

export const formTitle = (event: string) => `Send a message about ${event}`;

/** "Sunday, January 11", under the form's title and in the email. */
export const messageDate = (startTime: string, zone: string) =>
  formatInZone(startTime, zone, { weekday: "long", month: "long", day: "numeric" });

export const replyLine = (email: string) =>
  `Replies to the email go to ${email}. Everyone who gets the email can see that address.`;

/** What the form says under a choice once it is counted. */
export function countLines({ people: reached, unreachable }: MessageCount): string[] {
  if (reached === 0) {
    return [unreachable > 0 ? "No one here can be reached by email or phone." : "No one is in this list."];
  }
  return [
    `${people(reached)} will get this.`,
    ...(unreachable > 0 ? [`${unreachable} more can't be reached by email or phone.`] : []),
  ];
}

export const sendLabel = (count: MessageCount | null) => (count && count.people > 0 ? `Send to ${people(count.people)}` : "Send");

/** The message as it is sent and stored: one kind of line break, no space around it. */
export const cleanMessage = (text: string) => text.replace(/\r\n?/g, "\n").trim();

export function resultLines({ sent, waiting, missed }: MessageResult): string[] {
  return [
    ...(sent > 0 ? [`Sent to ${people(sent)}.`] : []),
    ...(waiting > 0
      ? [`${people(waiting)} ${waiting === 1 ? "gets" : "get"} it by email when the daily email limit resets.`]
      : []),
    ...(missed > 0 ? [`${people(missed)} didn't get it.`] : []),
  ];
}

/** The sender's name, or null when none is saved or their account is gone. */
export const senderName = (row: NameParts): string | null => (hasName(row) ? displayName(row) : null);

/** "Jan 11, 3:05 PM", with the year when it is not this one. */
function sentAt(iso: string, zone: string, now: Date): string {
  const year = (at: string) => formatInZone(at, zone, { year: "numeric" });
  return formatInZone(iso, zone, {
    month: "short",
    day: "numeric",
    ...(year(iso) === year(now.toISOString()) ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

export function sentLine(row: SentMessage, zone: string, now: Date): string {
  const choice = MESSAGE_CHOICES.find(({ value }) => value === row.choice)?.label ?? "Everyone";
  return [`To ${choice}`, people(row.people), senderName(row), sentAt(row.sent_at, zone, now)].filter(Boolean).join(" · ");
}

export const receivedLine = (row: ReceivedMessage, zone: string, now: Date): string =>
  [senderName(row), sentAt(row.sent_at, zone, now)].filter(Boolean).join(" · ");

/** Who a message is for when it is about someone without an account; null when it is not. */
function forWhom(isOwn: boolean, names: readonly (string | null)[]): string | null {
  if (names.length === 0) return null;
  const known = names.filter((name): name is string => !!name?.trim());
  const about = known.length === names.length ? known : ["someone in your household"];
  return joinNames([...(isOwn ? ["you"] : []), ...about]);
}

/** "This is for you and Sam."; null when the message is about no one but the reader. */
export function forLine(isOwn: boolean, names: readonly (string | null)[]): string | null {
  const whom = forWhom(isOwn, names);
  return whom && `This is for ${whom}.`;
}

/** Enough to fill a notification, and far below the push service's size limit. */
const PUSH_START = 240;

/** The start of the message on one line, cut at a word. */
function startOf(message: string): string {
  const line = message.replace(/\s+/g, " ").trim();
  const letters = Array.from(line);
  if (letters.length <= PUSH_START) return line;
  const cut = letters.slice(0, PUSH_START).join("");
  const word = cut.lastIndexOf(" ");
  return `${(word > PUSH_START / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

export function pushBody(host: string | null, isOwn: boolean, names: readonly (string | null)[], message: string): string {
  const whom = forWhom(isOwn, names);
  return `${host ?? "A host"}${whom ? `, for ${whom}` : ""}: ${startOf(message)}`;
}
