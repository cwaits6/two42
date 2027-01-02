import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { isShown, type Removal } from "@/shared/cancelled";
import { withoutRemoved } from "@/shared/cancelledNotices";
import { expandUpcomingEvents, shownException } from "@/shared/recurrence";

import { ReadError } from "./backend";
import { readRemovals, withCancelledSeries } from "./cancelledEvents";
import type { Event, Viewer } from "./types";

const READ_PAGE = 500;
const DAY = 24 * 60 * 60 * 1000;
const ROUTE = "/g/[groupId]/calendar";
/**
 * The longest one date of a repeating event is taken to run. It bounds how far
 * before a range the reads and the expansion look for a date still under way
 * at its start.
 */
const SERIES_SPAN_MAX = 31 * DAY;

const span = (row: Event) => (row.end_time ? Math.max(0, Date.parse(row.end_time) - Date.parse(row.start_time)) : 0);
const repeats = (row: Event) => !row.series_id && row.recurrence_frequency !== null;

/**
 * The dates that fall between `from` and `to`, sorted by start: those starting
 * in the range, by the same rule as the upcoming list, and those begun before
 * it that end after `from`, so an event running over several days is there
 * for each of them. Cancelled dates are among them, for the calendar to mark,
 * without those the member removed. The reads overlap, so rows are deduplicated first.
 */
export function occurrencesBetween(rows: Event[], timeZone: string, from: Date, to: Date, removals: readonly Removal[] = []): Event[] {
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  const start = from.getTime();
  const seriesSpan = Math.max(0, ...unique.filter(repeats).map(span));
  // A date keeps its wall-clock end, so one that crosses a clock change runs longer than the first date did.
  const expandFrom = start - Math.min(SERIES_SPAN_MAX, seriesSpan + DAY);
  // A one-off or edited date can run longer than any repeating one, so those begun earlier still are added as they are.
  const begunEarlier = unique
    .filter((row) => !repeats(row) && isShown(row, row.start_time, { cancelled: true }) && Date.parse(row.start_time) < expandFrom)
    .map((row) => shownException(row, unique.find((series) => series.id === row.series_id)));
  const dates = [...begunEarlier, ...expandUpcomingEvents(unique, timeZone, new Date(expandFrom), to, { cancelled: true })]
    .filter((date) => {
      const begins = Date.parse(date.start_time);
      if (begins >= to.getTime()) return false;
      return begins >= start || (date.end_time !== null && Date.parse(date.end_time) > start);
    })
    .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  return withoutRemoved(dates, removals, timeZone);
}

/**
 * The span to work out a repeating event's dates over when opening one: around
 * the date asked for, so any date the calendar shows, past or years ahead, is
 * found; with no date asked for, from now over the default span.
 */
export function occurrenceWindow(occurrence: string | null, now: Date): { from: Date; to?: Date } {
  const asked = occurrence ? Date.parse(occurrence) : NaN;
  if (Number.isNaN(asked)) return { from: now };
  return { from: new Date(asked), to: new Date(asked + DAY) };
}

/**
 * Reads every row that can put a date between `from` and `to`, a page at a
 * time so no row limit can drop one: rows starting in the range, rows begun
 * earlier that end after `from`, repeating events begun earlier whose last
 * date could still reach `from`, and exception rows for a series date in the
 * range, or close enough before it to reach it, whose own start is outside it.
 */
export async function readEventsBetween(
  client: SupabaseClient,
  columns: string,
  viewer: Viewer,
  groupId: string,
  from: Date,
  to: Date,
): Promise<Event[]> {
  const start = from.toISOString();
  const end = to.toISOString();
  const reach = new Date(from.getTime() - SERIES_SPAN_MAX).toISOString();
  const base = () => client.from("events").select(columns).eq("org_id", viewer.orgId).eq("group_id", groupId);
  const read = async (filter: (query: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<Event[]> => {
    const rows: Event[] = [];
    for (let offset = 0; ; offset += READ_PAGE) {
      const { data, error } = await filter(base())
        .order("start_time")
        .order("id")
        .range(offset, offset + READ_PAGE - 1);
      if (error) throw new ReadError(logError("Events read failed", error, { route: ROUTE, step: "events" }), error);
      rows.push(...((data ?? []) as unknown as Event[]));
      if (!data || data.length < READ_PAGE) return rows;
    }
  };
  const [inRange, outside, removals] = await Promise.all([
    read((query) => query.gte("start_time", start).lt("start_time", end)),
    read((query) =>
      query.or(
        `and(start_time.lt.${start},series_id.is.null,recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${reach})),` +
          `and(start_time.lt.${start},end_time.gt.${start}),` +
          `and(series_occurrence_date.gte.${reach},series_occurrence_date.lt.${end})`,
      ),
    ),
    readRemovals(client, viewer),
  ]);
  const rows = await withCancelledSeries(client, columns, viewer, groupId, [...outside, ...inRange]);
  return occurrencesBetween(rows, viewer.timeZone, from, to, removals);
}
