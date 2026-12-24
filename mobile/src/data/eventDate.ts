import { dateState, isCancelledDate } from "@/shared/cancelled";
import { expandOccurrences, shownException } from "@/shared/recurrence";
import { dayKey } from "@/shared/zone";

import { occurrenceWindow } from "./eventRange";
import type { Event } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Far enough for the next date of an event that repeats every few years, past the two years an expansion covers by default. */
export const farFrom = (now: Date) => new Date(now.getTime() + 100 * 366 * DAY_MS);

const dayOf = (row: Event, zone: string) => dayKey(row.series_occurrence_date ?? row.start_time, zone);
const isDeleted = (row: Event) => dateState(row, row.start_time) === "deleted";
const startsAfter = (row: Pick<Event, "start_time">, now: Date) => Date.parse(row.start_time) > now.getTime();

/** The series' own dates, cancelled or not and however far ahead, each with the marks of its series. */
function ownDates(series: Event, zone: string, skip: Set<string>, span: { from: Date; to?: Date }): Event[] {
  const { event_cancelled_at, event_cancel_shown_until } = series;
  const uncancelled = { ...series, event_cancelled_at: null, event_cancel_shown_until: null };
  return expandOccurrences(uncancelled, zone, skip, span.to, span.from).map((date) => ({
    ...date,
    event_cancelled_at,
    event_cancel_shown_until,
  }));
}

/**
 * The date a repeating event's page shows: the one asked for, or nothing once it is deleted, since another
 * date would take its replies; with none asked for, the next one that is on, else the next cancelled one.
 * A date the calendar no longer shows is still found, so a link to it can say that it is cancelled.
 */
export function eventDate(series: Event, edited: readonly Event[], occurrence: string | null, zone: string, now: Date): Event | null {
  const byDay = new Map(edited.map((row) => [dayOf(row, zone), row]));
  const deleted = new Set([...byDay].flatMap(([day, row]) => (isDeleted(row) ? [day] : [])));
  const dates = ownDates(series, zone, deleted, occurrenceWindow(occurrence, now));
  const showing = (date: Event) => {
    const row = byDay.get(dayKey(date.start_time, zone));
    return row ? shownException(row, series) : date;
  };
  if (occurrence) {
    const wanted = dayKey(occurrence, zone);
    // A cancelled date stays on its own day when the event has since moved to others.
    const row = byDay.get(wanted);
    if (row?.date_cancelled_at) return shownException(row, series);
    const date = dates.find((d) => dayKey(d.start_time, zone) === wanted);
    if (date) return showing(date);
    // A date saved on its own keeps its day when the event moves to others, and an older link still names it.
    return edited.find((e) => e.series_home_date === wanted && !isDeleted(e)) ?? null;
  }
  // Judged and ordered by the time it shows: a date moved into the past is over, and one moved later waits its turn.
  const stayed = edited.filter((row) => row.series_home_date && !isDeleted(row));
  const coming = [...dates.map(showing), ...stayed]
    .filter((date) => Date.parse(date.start_time) >= now.getTime())
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  return coming.find((date) => !isCancelledDate(dateState(date, date.start_time))) ?? coming[0] ?? series;
}

/** Whether a repeating event's own page, open with no date to show, stands on a first date that was deleted. */
export function isFirstDateDeleted(event: Event, edited: readonly Event[], zone: string): boolean {
  if (!event.recurrence_frequency) return false;
  const rows = edited.filter((row) => dayOf(row, zone) === dayKey(event.start_time, zone));
  return rows.length > 0 && rows.every(isDeleted);
}

/**
 * Whether the event can still be cancelled or restored as a whole: it has a date that hasn't started,
 * cancelled ones included and deleted ones not.
 */
export function hasDateToCome(event: Event, edited: readonly Event[], zone: string, now: Date): boolean {
  if (!event.recurrence_frequency) return startsAfter(event, now);
  if (edited.some((row) => !isDeleted(row) && startsAfter(row, now))) return true;
  const replaced = new Set(edited.map((row) => dayOf(row, zone)));
  return ownDates(event, zone, replaced, { from: new Date(now.getTime() - DAY_MS), to: farFrom(now) }).some((date) => startsAfter(date, now));
}
