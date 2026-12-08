import { DateTime } from "luxon";
import { localToUTCISO } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

type Times = { start: string; end: string };

/** A date already saved on its own: it hangs off a series but does not repeat itself. */
export function isMovedDate(event: Pick<Event, "series_id" | "recurrence_frequency">): boolean {
  return !!event.series_id && !event.recurrence_frequency;
}

/**
 * Moves a wall-clock datetime-local value by the distance from `from` to `onto`, counted in wall-clock
 * time so a daylight saving change between the two dates keeps the time the leader typed.
 */
export function rebase(local: string, from: string, onto: string): string {
  const at = (value: string) => DateTime.fromISO(value, { zone: "utc" });
  return at(onto).plus(at(local).diff(at(from))).toFormat("yyyy-MM-dd'T'HH:mm");
}

/**
 * The start and end columns an Every date save writes. A time the leader left alone keeps its stored
 * instant: read back, an autumn hour that repeats is its first occurrence. Opened for one date
 * (`seriesStart` set), a changed time is moved onto the series' own first date, so the series keeps
 * its first date and its length.
 */
export function everyDateTimeChanges(
  values: Times,
  loaded: Times,
  timeZone: string,
  seriesStart: string | null
): { start_time?: string; end_time?: string | null } {
  const stored = (local: string) =>
    localToUTCISO(seriesStart ? rebase(local, loaded.start, seriesStart) : local, timeZone);
  return {
    ...(values.start !== loaded.start ? { start_time: stored(values.start) } : {}),
    ...(values.end !== loaded.end ? { end_time: values.end ? stored(values.end) : null } : {}),
  };
}
