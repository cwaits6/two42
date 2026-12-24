// Copied from lib/events/cancelled.ts in the web app; keep the two in step.
import { formatEventTime, formatInZone } from "./zone";
import type { Event } from "@/data/types";

export const CANCELLED_LABEL = "Cancelled";
export const EVENT_CANCELLED_LINE = "This event is cancelled.";
export const DATE_CANCELLED_LINE = "This date is cancelled.";
export const REMOVE_LABEL = "Remove from my calendar";
export const REMOVED_LINE = "You removed this from your calendar.";
export const CANCELLED_EVENTS_LABEL = "Cancelled events";
export const CANCELLED_EVENTS_HELP = "Open an event to restore it. An event leaves this list when it starts.";
export const NO_CANCELLED_EVENTS = "No cancelled events.";

export const CANCELLED_ANSWER = "This event is cancelled, so it takes no answers.";
export const CANCELLED_EDIT = "This event is cancelled. Restore it before you edit it.";
export const STARTED_EDIT = "This event has started, so it can't be changed.";

/** What a cancel or a restore is of: an event with one date, one date of a repeating event, or all of it. */
export type CancelTarget = "event" | "date" | "series";

export type CancelMarks = Pick<
  Event,
  "is_cancelled" | "date_cancelled_at" | "cancel_hidden" | "event_cancelled_at" | "event_cancel_shown_until"
>;

export type DateState = "on" | "date_cancelled" | "event_cancelled" | "deleted";

/**
 * What the date starting at `start` is, by the marks on its own row or its series'. The database decides
 * the same way in event_date_state(). A date that started before its whole event was cancelled is on.
 */
export function dateState(marks: CancelMarks, start: string): DateState {
  if (marks.is_cancelled && !marks.date_cancelled_at) return "deleted";
  if (marks.event_cancelled_at && Date.parse(start) > Date.parse(marks.event_cancelled_at)) return "event_cancelled";
  return marks.date_cancelled_at ? "date_cancelled" : "on";
}

export const isCancelledDate = (state: DateState): boolean => state === "date_cancelled" || state === "event_cancelled";

/** Whether calendars, Home and subscriptions show the date: always when it is on, and only when asked for once it is cancelled. */
export function isShown(marks: CancelMarks, start: string, { cancelled = false }: { cancelled?: boolean } = {}): boolean {
  const state = dateState(marks, start);
  if (!isCancelledDate(state)) return state === "on";
  if (!cancelled || marks.cancel_hidden) return false;
  const until = state === "event_cancelled" ? marks.event_cancel_shown_until : null;
  return !until || Date.parse(start) <= Date.parse(until);
}

/** What the signed-in person took off their own calendar; with no date, the whole event. */
export interface Removal {
  event_id: string;
  occurrence_date: string | null;
}

/** `key` is the date's `replyKey()`. An event that is on is never removed, whatever is stored. */
export const isRemoved = (removals: readonly Removal[], key: { eventId: string; date: string }, state: DateState): boolean =>
  isCancelledDate(state) &&
  removals.some((r) => r.event_id === key.eventId && (r.occurrence_date === null || r.occurrence_date === key.date));

/** The line for an edit, a cancel or a restore the database refused, or null for any other failure. */
export function cancelRefusal(code: string | undefined): string | null {
  if (code === "EC001") return CANCELLED_ANSWER;
  if (code === "EC002") return CANCELLED_EDIT;
  return code === "EC003" ? STARTED_EDIT : null;
}

/** One question with its buttons, what shows while it saves, and what it says after. */
export interface CancelCopy {
  title: string;
  text: string;
  confirm: string;
  keep: string;
  saving: string;
  done: string;
  failed: string;
}

export const cancelLabel = (target: CancelTarget): string => (target === "date" ? "Cancel this date" : "Cancel event");
export const restoreLabel = (target: CancelTarget): string => (target === "date" ? "Restore this date" : "Restore event");

/** `date` is the one date that is cancelled, in words. */
export function cancelCopy(target: CancelTarget, date: string): CancelCopy {
  if (target === "date") {
    return {
      title: "Cancel this date?",
      text: `Only ${date} is cancelled. It stays on the calendar marked Cancelled and takes no answers. Nobody is told, so let people know yourself. You can restore it until it starts.`,
      confirm: "Cancel this date",
      keep: "Keep this date",
      saving: "Cancelling…",
      done: "Date cancelled.",
      failed: "Couldn't cancel the date. Try again.",
    };
  }
  const event = {
    keep: "Keep event",
    saving: "Cancelling…",
    done: "Event cancelled.",
    failed: "Couldn't cancel the event. Try again.",
  };
  return target === "series"
    ? {
        ...event,
        title: "Cancel every date?",
        text: "Every date still to come is cancelled and takes no answers. Dates in the next 4 weeks stay on the calendar marked Cancelled. Later dates come off it. Nobody is told, so let people know yourself. You can restore the event while it has a date to come, from Cancelled events on the calendar.",
        confirm: "Cancel all dates",
      }
    : {
        ...event,
        title: "Cancel this event?",
        text: "It stays on the calendar marked Cancelled and takes no answers. Nobody is told, so let people know yourself. You can restore it until it starts.",
        confirm: "Cancel event",
      };
}

export function restoreCopy(target: CancelTarget): CancelCopy {
  const isDate = target === "date";
  return {
    title: isDate ? "Restore this date?" : target === "series" ? "Restore every date?" : "Restore this event?",
    text:
      target === "series"
        ? "Dates still to come go back on the calendar with the answers they had. Nobody is told."
        : "It goes back on the calendar with the answers it had. Nobody is told.",
    confirm: restoreLabel(target),
    keep: "Not now",
    saving: "Restoring…",
    done: isDate ? "Date restored." : "Event restored.",
    failed: isDate ? "Couldn't restore the date. Try again." : "Couldn't restore the event. Try again.",
  };
}

export function removeCopy(target: CancelTarget): CancelCopy {
  return {
    title: "Remove from your calendar?",
    text: `This ${target === "date" ? "date" : "event"} comes off your calendar, your Home and your subscribed calendar. Everyone else still sees it as cancelled. If a host restores it, it comes back.`,
    confirm: "Remove",
    keep: "Not now",
    saving: "Removing…",
    done: "Removed from your calendar.",
    failed: "Couldn't remove it from your calendar. Try again.",
  };
}

/** One row of "Cancelled events", from `cancelled_events()`: what the person can still restore. */
export interface CancelledEventRow {
  /** The event's own row, never a date edited on its own. */
  event_id: string;
  /** The day it is, or was next, in the church's zone; null for an event with one date. */
  occurrence_date: string | null;
  group_id: string;
  title: string;
  starts_at: string;
  is_every_date: boolean;
}

export function cancelledEventLine(row: Pick<CancelledEventRow, "starts_at" | "is_every_date">, zone: string): string {
  const day = formatInZone(row.starts_at, zone, { weekday: "short", month: "short", day: "numeric" });
  return row.is_every_date ? `Every date · next was ${day}` : `${day} · ${formatEventTime(row.starts_at, zone)}`;
}
