import { dateState, type DateState } from "@/lib/events/cancelled";
import { seriesDateOn } from "@/lib/events/seriesDate";
import { dayKey, localToUTCISO } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

/** One date of an event as its page shows it. */
export interface ShownDate {
  /** The row that holds the date's title and whether it asks for RSVPs. */
  row: Event;
  start: string;
  end: string | null;
  state: Exclude<DateState, "deleted">;
}

function shown(row: Event, start: string, end: string | null, marks: Event = row): ShownDate | null {
  const state = dateState(marks, start);
  return state === "deleted" ? null : { row, start, end, state };
}

/**
 * The date of `event` whose day in the church's zone is `date`, or null when the event has no such
 * date any more. `datedRows` are the series' dates with rows of their own, a date that is on before
 * a cancelled one and that before a deleted one. An event with one date, or a date saved on its own,
 * is itself, wherever it has moved.
 */
export function shownDate(event: Event, datedRows: readonly Event[], date: string, zone: string): ShownDate | null {
  if (event.series_id || !event.recurrence_frequency) return shown(event, event.start_time, event.end_time);

  const row = datedRows.find((r) => r.series_occurrence_date && dayKey(r.series_occurrence_date, zone) === date);
  // This row holds the date's cancel and its times; everything else is the series'.
  if (row?.cancel_placeholder) {
    return shown(event, row.start_time, row.end_time, {
      ...event,
      is_cancelled: true,
      date_cancelled_at: row.date_cancelled_at,
    });
  }
  if (row) return shown(row, row.start_time, row.end_time);

  const held = seriesDateOn(event, localToUTCISO(`${date}T12:00`, zone), zone);
  return held && shown(event, held.start_time, held.end_time);
}
