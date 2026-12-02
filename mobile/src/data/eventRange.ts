import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/log";
import { expandUpcomingEvents } from "@/shared/recurrence";

import { ReadError } from "./backend";
import type { Event, Viewer } from "./types";

const READ_PAGE = 500;
const DAY = 24 * 60 * 60 * 1000;
const ROUTE = "/g/[groupId]/calendar";

/**
 * The dates starting at or after `from` and before `to`, sorted by start, by
 * the same rule as the upcoming list. The two reads overlap, so rows are
 * deduplicated first.
 */
export function occurrencesBetween(rows: Event[], timeZone: string, from: Date, to: Date): Event[] {
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
  return expandUpcomingEvents(unique, timeZone, from, to).filter((date) => Date.parse(date.start_time) < to.getTime());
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
