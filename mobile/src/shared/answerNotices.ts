// Copied from lib/events/answerNotices.ts in the web app; keep the two in step.
import { DEFAULT_EVENT_DURATION_MS } from "./meetings";
import { expandOccurrences } from "./recurrence";
import { replyOpen } from "./replies";
import { dayKey } from "./zone";
import type { Event } from "@/data/types";

export const ANSWER_NOTICES_HEADING = "Tell me about answers";
export const ANSWER_NOTICES_HELP = "Only for you. Other hosts choose their own.";
export const ANSWER_NOTICES_EVERY_DATE = "For every date of this event.";
export const ANSWER_NOTICES_FAILED = "Couldn't save your choice. Try again.";

/** When a host is told about answers to one event. */
export type AnswerChoice = "each" | "daily" | "off";

/** What someone who never chose is on; the database reads no row the same way. */
export const DEFAULT_ANSWER_CHOICE: AnswerChoice = "daily";

export const ANSWER_CHOICES: { value: AnswerChoice; label: string }[] = [
  { value: "each", label: "Each answer" },
  { value: "daily", label: "Once a day" },
  { value: "off", label: "Off" },
];

/** The host's own choice for one event, and their switches for "Answers to events you host". */
export interface AnswerNoticesState {
  choice: AnswerChoice;
  push: boolean;
  email: boolean;
  repeats: boolean;
}

/** The word in a reach line that links to the switches. */
export const SETTINGS_LINK = "Settings";

/** How a notice reaches the host, in up to two parts around the Settings link; one part has no link. */
export function reachLine({ push, email }: Pick<AnswerNoticesState, "push" | "email">): [string] | [string, string] {
  if (push && email) return ["You get a notification, or an email if we can't reach your phone."];
  if (push) {
    return [
      "You get a notification in the two42 iPhone app. To get an email when we can't reach your phone, turn on Email in ",
      ".",
    ];
  }
  if (email) return ["You get an email. Push is off in your ", "."];
  return ["You get nothing, because Push and Email are off in your ", "."];
}

type DateRow = Pick<Event, "start_time" | "end_time" | "series_occurrence_date" | "is_cancelled" | "is_rsvp_enabled">;

/** Far enough for any event with an end; one without an end always has a date to come. */
const LAST_DATE_YEARS = 100;

/**
 * Whether the event asks for RSVPs on a date that has not ended. `event` is the
 * series for any of its dates, and `edited` its dates with a row of their own,
 * cancelled ones included; each of those asks, or not, for itself.
 */
export function takesAnswers(event: Event, edited: readonly DateRow[], timeZone: string, now: Date): boolean {
  const open = (date: Pick<DateRow, "start_time" | "end_time">) => replyOpen(now, date.start_time, date.end_time);
  if (event.is_cancelled) return false;
  if (!event.recurrence_frequency) return event.is_rsvp_enabled && open(event);
  if (edited.some((e) => e.is_rsvp_enabled && !e.is_cancelled && open(e))) return true;
  if (!event.is_rsvp_enabled) return false;
  if (event.recurrence_end_mode !== "count" && event.recurrence_end_mode !== "until") return true;
  const days = new Set(edited.flatMap((e) => (e.series_occurrence_date ? [dayKey(e.series_occurrence_date, timeZone)] : [])));
  const last = new Date(now);
  last.setFullYear(last.getFullYear() + LAST_DATE_YEARS);
  // Expanding skips dates that started before its "now", so ask from one date's length ago.
  const span = event.end_time ? Date.parse(event.end_time) - Date.parse(event.start_time) : DEFAULT_EVENT_DURATION_MS;
  return expandOccurrences(event, timeZone, days, last, new Date(now.getTime() - span)).some(open);
}
