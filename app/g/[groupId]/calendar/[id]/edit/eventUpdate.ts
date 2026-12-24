import { DateTime } from "luxon";
import { occurrenceEndTime } from "@/lib/recurrence";
import { isoToLocalInput, localToUTCISO, localToUTCISOAfter } from "@/lib/time/zone";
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
    const from = instant(values.start, startChanged, loaded.startAt);
    const to = instant(end, endChanged, loaded.endAt);
    // The form only takes a later end, so an earlier instant is a typed end in an autumn repeat read as its first.
    return (to > from ? to : Date.parse(localToUTCISOAfter(end, timeZone, from))) - from;
  };
  return {
    ...(startChanged ? { start_time: startTime } : {}),
    ...(startChanged || endChanged
      ? { end_time: values.end ? new Date(new Date(startTime).getTime() + elapsed(values.end)).toISOString() : null }
      : {}),
  };
}

/**
 * The start and end a This date only save stores, neither when both stay: the date may have been
 * changed since. A time the leader left alone keeps the date's own instant. `shownEnd` is the end the form opened with: a suggested hour when the date has no later end
 * of its own, which counts as typed only once the start changes with it.
 */
export function oneDateTimes(
  values: Times,
  loaded: LoadedTimes,
  shownEnd: string,
  timeZone: string,
  series: Pick<Event, "start_time" | "end_time">,
  occurrenceISO: string
): { start_time?: string; end_time?: string | null } {
  const shown = { ...loaded, end: shownEnd, endAt: shownEnd === loaded.end ? loaded.endAt : undefined };
  const changes = everyDateTimeChanges(values, shown, timeZone, occurrenceISO);
  if (Object.keys(changes).length === 0) return {};
  return {
    start_time: new Date(occurrenceISO).toISOString(),
    end_time: occurrenceEndTime(series, occurrenceISO),
    ...changes,
  };
}
