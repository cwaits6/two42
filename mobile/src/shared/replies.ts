// Copied from lib/events/replies.ts in the web app; keep the two in step.
import { getJoinState } from "./meetings";
import { dayKey } from "./zone";
import type { Event, Rsvp, RsvpStatus } from "@/data/types";

/** The columns of an rsvps row a reader needs to place it on a date. */
export type ReplyRow = Pick<Rsvp, "event_id" | "user_id" | "status" | "occurrence_date" | "waiting_order" | "from_series">;

/** The columns of `ReplyRow`. */
export const REPLY_COLUMNS = "event_id, user_id, status, occurrence_date, waiting_order, from_series";

/** A Going answer on the date's waiting list: it has no spot, so no count takes it in. */
export const isWaiting = (reply: { waiting_order: number | null } | null | undefined): boolean =>
  reply?.waiting_order != null;

/** What placing a row on a date reads. */
type Placed = Pick<ReplyRow, "event_id" | "user_id" | "occurrence_date">;

/**
 * Which date a reply answers, keyed like the reminder sent record: the series
 * for any of its dates, and the date's calendar day in the church's zone (the
 * day it stood on in the series, for a date edited on its own).
 */
export interface ReplyKey {
  eventId: string;
  date: string;
  /** The row of a date edited on its own; its replies are on the series under `date`. */
  editedId: string | null;
}

/** `shown.start_time` is the date shown: an expanded occurrence keeps its series' id. */
export function replyKey(
  shown: Pick<Event, "id" | "start_time" | "series_id" | "series_occurrence_date">,
  zone: string,
): ReplyKey {
  if (shown.series_id) {
    return {
      eventId: shown.series_id,
      date: dayKey(shown.series_occurrence_date ?? shown.start_time, zone),
      editedId: shown.id,
    };
  }
  return { eventId: shown.id, date: dayKey(shown.start_time, zone), editedId: null };
}

// Lower wins. The database never stores a row with no date: it is what
// everyDateRow() makes, so an answer for every date shows on a date the nightly
// fill has not reached. A row on an edited date's own id overrides the series;
// that arm can go once no deployed database predates every reply sitting on
// its series.
function rank(row: Placed, key: ReplyKey): number | null {
  if (key.editedId && row.event_id === key.editedId) return 0;
  if (row.event_id !== key.eventId) return null;
  if (row.occurrence_date === key.date) return 1;
  if (row.occurrence_date === null) return 2;
  return null;
}

/** Each person's reply to the date `key` names, one per person. */
export function repliesForDate<R extends Placed>(rows: readonly R[], key: ReplyKey): Map<string, R> {
  const best = new Map<string, { row: R; rank: number }>();
  for (const row of rows) {
    const r = rank(row, key);
    if (r === null) continue;
    const held = best.get(row.user_id);
    if (!held || r < held.rank) best.set(row.user_id, { row, rank: r });
  }
  return new Map([...best].map(([userId, { row }]) => [userId, row]));
}

export function replyFor<R extends Placed>(rows: readonly R[], key: ReplyKey, userId: string): R | null {
  return repliesForDate(rows, key).get(userId) ?? null;
}

/** Someone's answer for every date of an event, as a row that shows only where a date has none of its own. */
export const everyDateRow = (eventId: string, userId: string, status: RsvpStatus): ReplyRow => ({
  event_id: eventId,
  user_id: userId,
  status,
  occurrence_date: null,
  waiting_order: null,
  from_series: true,
});

/**
 * A PostgREST `or()` filter for every row `repliesForDate()` can pick for
 * `key`. Every value is a row id or a `dayKey()`, never request text.
 */
export function replyDateFilter(key: ReplyKey): string {
  const series = `and(event_id.eq.${key.eventId},or(occurrence_date.eq.${key.date},occurrence_date.is.null))`;
  return key.editedId ? `${series},event_id.eq.${key.editedId}` : series;
}

/** A date takes replies until it ends, the same moment the page shows it as ended. */
export function replyOpen(now: Date, startTime: string, endTime: string | null): boolean {
  return getJoinState(now, startTime, endTime, 0) !== "ended";
}
