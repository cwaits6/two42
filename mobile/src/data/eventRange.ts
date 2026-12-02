import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { buildExceptionMap, expandOccurrences } from "@/shared/recurrence";

import { ReadError } from "./backend";
import type { Event, Viewer } from "./types";

const READ_PAGE = 500;
const ROUTE = "/g/[groupId]/calendar";

/**
 * The dates starting at or after `from` and before `to`, sorted by start:
 * one-off events, dates edited on their own, and the dates of repeating
 * events. Every exception row, cancelled ones included, removes its series
 * date before cancelled rows are dropped, so a cancelled date never shows.
 */
export function occurrencesBetween(rows: Event[], timeZone: string, from: Date, to: Date): Event[] {
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  const exceptions = buildExceptionMap(unique, timeZone);
  const dates: Event[] = [];
  for (const row of unique) {
    if (row.is_cancelled) continue;
    const expanded =
      !row.series_id && row.recurrence_frequency
        ? expandOccurrences(row, timeZone, exceptions.get(row.id), to, from)
        : [row];
    for (const date of expanded) {
      const start = Date.parse(date.start_time);
      if (start >= from.getTime() && start < to.getTime()) dates.push(date);
    }
  }
  return dates.sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time) || a.id.localeCompare(b.id));
}

/**
 * Where to start working out a repeating event's dates when opening one: the
 * date asked for, so a past date the calendar shows is still found, else now.
 */
export function expandFrom(occurrence: string | null, now: Date): Date {
  const asked = occurrence ? Date.parse(occurrence) : NaN;
  return Number.isNaN(asked) ? now : new Date(Math.min(asked, now.getTime()));
}

/**
 * Reads every row that can put a date between `from` and `to`, a page at a
 * time so no row limit can drop one: rows starting in the range, repeating
 * events begun earlier that have not ended by `from`, and exception rows for a
 * date in the range whose own start moved outside it.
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
  const base = () => client.from("events").select(columns).eq("org_id", viewer.orgId).eq("group_id", groupId);
  const read = async (filter: (query: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<Event[]> => {
    const rows: Event[] = [];
    for (let offset = 0; ; offset += READ_PAGE) {
      const { data, error } = await filter(base())
        .order("start_time")
        .order("id")
        .range(offset, offset + READ_PAGE - 1);
      if (error) throw new ReadError(logError("Events read failed", error, { route: ROUTE, step: "events" }));
      rows.push(...((data ?? []) as unknown as Event[]));
      if (!data || data.length < READ_PAGE) return rows;
    }
  };
  const [inRange, outside] = await Promise.all([
    read((query) => query.gte("start_time", start).lt("start_time", end)),
    read((query) =>
      query.or(
        `and(start_time.lt.${start},series_id.is.null,recurrence_frequency.not.is.null,or(recurrence_until.is.null,recurrence_until.gte.${start})),` +
          `and(series_occurrence_date.gte.${start},series_occurrence_date.lt.${end})`,
      ),
    ),
  ]);
  return occurrencesBetween([...outside, ...inRange], viewer.timeZone, from, to);
}
