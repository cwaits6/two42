// Copied from lib/events/tell.ts in the web app; keep the two in step.
// The choice to tell people that an event changed, was cancelled, is back on or was deleted.

export const TELL_QUESTION = "Tell people about this change?";
export const TELL_LABEL = "Tell people who are going, maybe or on the waiting list";
export const TELL_HELP_ON = "They get a notification, or an email if we can't reach their phone.";
export const TELL_HELP_OFF = "Nobody is told.";
export const NOTE_LABEL = "Note (optional)";
export const NOTE_MAX = 500;
export const NOTE_TOO_LONG = "Keep the note to 500 characters or fewer.";
export const SAVE_CHANGES = "Save changes";
export const KEEP_EDITING = "Keep editing";
export const NOBODY_TO_TELL = "Nobody else is going, maybe or on the waiting list, so nobody is told.";
export const SAVED_NOT_ALL_TOLD = "Saved, but some people weren't told.";
export const DONE_NOT_ALL_TOLD = "Done, but some people weren't told.";

export type TellAction = "change" | "cancel" | "restore" | "delete";

/** `ask` offers the choice, `nobody` says that nobody is told, and `none` says nothing of it. */
export type TellCheck = "ask" | "nobody" | "none";

export interface TellChoice {
  isOn: boolean;
  note: string;
}

/** What the choice is each time a question opens. */
export const TELL_START: TellChoice = { isOn: true, note: "" };

/** What an action is of: the event's own row, or a date saved on its own, and the day when it is one date of the event. */
export interface TellQuestion {
  action: TellAction;
  eventId: string;
  date?: string | null;
  /** The columns a change saves. */
  change?: Record<string, unknown>;
}

/** What goes with an action that tells people. A second try sends the same `requestId`, so it tells nobody twice. */
export interface Tell {
  note: string | null;
  requestId: string;
}

/** Characters as the database counts them. */
export const noteTooLong = (choice: TellChoice): boolean => choice.isOn && [...choice.note.trim()].length > NOTE_MAX;

export const tellCheck = (value: unknown): TellCheck => (value === "nobody" || value === "none" ? value : "ask");

interface Facts {
  start_time: string;
  end_time: string | null;
  location: string | null;
}

/** Whether a save changes the start, the end or the location; people are told of nothing else. */
export function needsQuestion(before: Facts, after: Partial<Facts>): boolean {
  const next = { ...before, ...after };
  const at = (iso: string | null) => (iso ? Date.parse(iso) : null);
  const place = (value: string | null) => value?.trim() ?? "";
  return (
    at(before.start_time) !== at(next.start_time) ||
    at(before.end_time) !== at(next.end_time) ||
    place(before.location) !== place(next.location)
  );
}

/** Which of the start, the end and the location a save has sent. */
export type SentFacts = readonly (keyof Facts)[];

/** `held` and what `change` sends now. A failed save may have landed, so the next one sends these again. */
export const sentFacts = (held: SentFacts, change: object): SentFacts =>
  (["start_time", "end_time", "location"] as const).filter((key) => held.includes(key) || key in change);

/** Those as the form loaded them, for a save that no longer changes them. */
export const resentFacts = (before: Facts, sent: SentFacts): Partial<Facts> =>
  Object.fromEntries(sent.map((key) => [key, before[key]]));
