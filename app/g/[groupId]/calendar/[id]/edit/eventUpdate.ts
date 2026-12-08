import { DateTime } from "luxon";
import { isoToLocalInput, localToUTCISO } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

type Times = { start: string; end: string };
/** The inputs as loaded, with the stored instants they show: an input in the repeated autumn hour is ambiguous. */
type LoadedTimes = Times & { startAt?: string; endAt?: string | null };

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
 * (`seriesStart` set, the stored first start), a changed start is moved onto the series' own first
 * date, and a changed start or end rewrites the end to keep the elapsed length typed on the opened date,
 * since every date's end is its start plus the series' length.
 */
export function everyDateTimeChanges(
  values: Times,
  loaded: LoadedTimes,
  timeZone: string,
  seriesStart: string | null
): { start_time?: string; end_time?: string | null } {
  const startChanged = values.start !== loaded.start;
  const endChanged = values.end !== loaded.end;
  if (!seriesStart) {
    return {
      ...(startChanged ? { start_time: localToUTCISO(values.start, timeZone) } : {}),
      ...(endChanged ? { end_time: values.end ? localToUTCISO(values.end, timeZone) : null } : {}),
    };
  }
  const startTime = startChanged
    ? localToUTCISO(rebase(values.start, loaded.start, isoToLocalInput(seriesStart, timeZone)), timeZone)
    : seriesStart;
  const instant = (typed: string, changed: boolean, stored: string | null | undefined) =>
    new Date(!changed && stored ? stored : localToUTCISO(typed, timeZone)).getTime();
  const elapsed = (end: string) => {
    const length = instant(end, endChanged, loaded.endAt) - instant(values.start, startChanged, loaded.startAt);
    // The form only takes a later end, so this is a typed end in the repeated autumn hour read as its first.
    return length > 0 ? length : length + 3_600_000;
  };
  return {
    ...(startChanged ? { start_time: startTime } : {}),
    ...(startChanged || endChanged
      ? { end_time: values.end ? new Date(new Date(startTime).getTime() + elapsed(values.end)).toISOString() : null }
      : {}),
  };
}
