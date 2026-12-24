// Copied from lib/recurrence.ts in the web app; keep the two in step.
import { DateTime } from "luxon";
import { isShown } from "./cancelled";
import { dayKey } from "./zone";
import type { Event, EventCalendar } from "@/data/types";

const MAX_OCCURRENCES = 500;

/** Which dates an expansion gives. Deleted dates never come back. */
export interface ExpandOptions {
  /** Also the cancelled dates that calendars show; a caller that asks for them must say they are cancelled. */
  cancelled?: boolean;
}

/**
 * The instant `steps` intervals after `isoString`, keeping the wall-clock
 * time in `zone`: a 7:00 PM series stays at 7:00 PM across a daylight-saving
 * change in the org's zone, whatever zone the browser or server runs in.
 */
export function addRecurrenceInterval(
  isoString: string,
  frequency: string,
  steps: number,
  zone: string
): string {
  const d = DateTime.fromISO(isoString, { zone });
  if (!d.isValid) return isoString;

  const stepped =
    frequency === "daily"
      ? d.plus({ days: steps })
      : frequency === "weekly"
        ? d.plus({ weeks: steps })
        : frequency === "monthly"
          ? d.plus({ months: steps })
          : d.plus({ years: steps });

  return stepped.toJSDate().toISOString();
}

/**
 * Build a map of { series_id → Set<calendar day in timeZone> } from exception
 * events. Pass this to expandOccurrences so it can skip days covered by
 * exceptions. A series has one occurrence per day, and the day survives what
 * the exact instant does not: rows written under the earlier stepping
 * (overflowed months) or from a browser outside the org zone.
 */
export function buildExceptionMap(
  events: (Event & { calendar?: EventCalendar | null })[],
  timeZone: string
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.series_id && e.series_occurrence_date) {
      if (!map.has(e.series_id)) map.set(e.series_id, new Set());
      map.get(e.series_id)!.add(dayKey(e.series_occurrence_date, timeZone));
    }
  }
  return map;
}

/**
 * Compute the approximate number of recurrence intervals between two dates.
 * Returns a conservative (floor - 1) estimate so callers can safely start
 * one step early and let the window/until checks trim the leading edge.
 */
function fastForwardIndex(
  startIso: string,
  freq: string,
  interval: number,
  now: Date
): number {
  const seriesStart = new Date(startIso);
  const msElapsed = now.getTime() - seriesStart.getTime();
  if (msElapsed <= 0) return 0;

  let msPerStep: number;
  if (freq === "daily") msPerStep = interval * 24 * 60 * 60 * 1000;
  else if (freq === "weekly") msPerStep = interval * 7 * 24 * 60 * 60 * 1000;
  else if (freq === "monthly") msPerStep = interval * 30.44 * 24 * 60 * 60 * 1000;
  else msPerStep = interval * 365.25 * 24 * 60 * 60 * 1000; // yearly

  return Math.max(0, Math.floor(msElapsed / msPerStep) - 1);
}

/**
 * Expand a recurring series anchor into its individual occurrences, stepping
 * in `timeZone` (the org's zone). Occurrences whose calendar day in that zone
 * appears in excludedDays are skipped — those days are covered by
 * per-occurrence exception rows. Cancelled dates are left out unless
 * `options` asks for them.
 *
 * Pass `now` to fast-forward past already-elapsed occurrences so the
 * maxCount budget applies to visible/upcoming instances, not past ones.
 *
 * The reminder job steps dates with its own copy of these rules,
 * supabase/functions/_shared/event-dates.ts; a change here needs the same
 * change there, and recurrence.test.ts fails when they disagree.
 */
export function expandOccurrences(
  event: Event & { calendar?: EventCalendar | null },
  timeZone: string,
  excludedDays?: Set<string>,
  windowEnd?: Date,
  now?: Date,
  options: ExpandOptions = {}
): (Event & { calendar?: EventCalendar | null })[] {
  const { recurrence_frequency: freq, recurrence_end_mode: endMode } = event;
  if (event.series_id || !freq) return isShown(event, event.start_time, options) ? [event] : [];

  const end = windowEnd ?? new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000);
  const interval = event.recurrence_interval ?? 1;
  const untilDate =
    endMode === "until" && event.recurrence_until
      ? new Date(event.recurrence_until)
      : null;
  const maxCount =
    endMode === "count" ? (event.recurrence_count ?? 1) : MAX_OCCURRENCES;

  // Fast-forward: skip intervals that are already in the past.
  // For count-mode, iEnd is the absolute series cap so we don't overshoot it.
  // For other modes, iEnd lets us generate maxCount upcoming occurrences.
  const iStart = now ? fastForwardIndex(event.start_time, freq, interval, now) : 0;
  const iEnd = endMode === "count" ? maxCount : iStart + maxCount;

  const results: (Event & { calendar?: EventCalendar | null })[] = [];

  for (let i = iStart; i < iEnd; i++) {
    const occStart =
      i === 0
        ? event.start_time
        : addRecurrenceInterval(event.start_time, freq, interval * i, timeZone);
    const occStartDate = new Date(occStart);

    if (occStartDate > end) break;
    if (untilDate && occStartDate > untilDate) break;
    if (excludedDays?.has(dayKey(occStart, timeZone))) continue;
    if (!isShown(event, occStart, options)) continue;

    const occEnd =
      event.end_time
        ? i === 0
          ? event.end_time
          : addRecurrenceInterval(event.end_time, freq, interval * i, timeZone)
        : null;

    // Spread keeps the original `id` — all occurrences of a series navigate
    // to the same event detail page, distinguished only by ?occurrence= param.
    results.push({ ...event, start_time: occStart, end_time: occEnd });
  }

  return results;
}

/** The end instant of the occurrence starting at `occurrenceStart`, keeping the series' duration. */
export function occurrenceEndTime(
  series: Pick<Event, "start_time" | "end_time">,
  occurrenceStart: string
): string | null {
  if (!series.end_time) return null;
  const duration = new Date(series.end_time).getTime() - new Date(series.start_time).getTime();
  return new Date(new Date(occurrenceStart).getTime() + duration).toISOString();
}

/**
 * How many dates of the series start before `instant`. Steps from the
 * estimated index, so a far-off instant costs a few steps, not one per date.
 */
function occurrencesBefore(
  series: Event,
  freq: string,
  interval: number,
  instant: Date,
  timeZone: string
): number {
  let i = fastForwardIndex(series.start_time, freq, interval, instant);
  while (new Date(addRecurrenceInterval(series.start_time, freq, interval * i, timeZone)) < instant) i++;
  return i;
}

/** How many dates the series has in all; null when it never ends. */
function seriesLength(series: Event, freq: string, interval: number, timeZone: string): number | null {
  if (series.recurrence_end_mode === "count") return series.recurrence_count ?? 1;
  if (series.recurrence_end_mode === "until" && series.recurrence_until) {
    // A date starting exactly at the until instant still belongs to the series.
    const justAfterUntil = new Date(new Date(series.recurrence_until).getTime() + 1);
    return occurrencesBefore(series, freq, interval, justAfterUntil, timeZone);
  }
  return null;
}

/**
 * How many dates of a series start at or after `now`, by the series rule
 * alone: a date already removed from the series still counts. Null when the
 * series has no end.
 */
export function countUpcomingOccurrences(
  series: Event,
  timeZone: string,
  now: Date = new Date()
): number | null {
  const freq = series.recurrence_frequency;
  if (series.series_id || !freq) return null;
  const interval = series.recurrence_interval ?? 1;
  const length = seriesLength(series, freq, interval, timeZone);
  if (length === null) return null;
  return Math.max(0, length - occurrencesBefore(series, freq, interval, now, timeZone));
}

/**
 * An exception row as calendars show it. One that is there only because its date was cancelled reads as a
 * date of its series, so links, replies and calendar entries name the same date before, during and after.
 */
export function shownException<E extends Event>(row: E, series: E | undefined): E {
  if (!row.cancel_placeholder || !series) return row;
  return {
    ...series,
    start_time: row.start_time,
    end_time: row.end_time,
    is_cancelled: row.is_cancelled,
    date_cancelled_at: row.date_cancelled_at,
    cancel_hidden: row.cancel_hidden,
  };
}

/**
 * Given a list of all events (anchor rows + exception rows), return expanded
 * upcoming occurrences suitable for a list view, sorted by start_time.
 * Cancelled dates are left out unless `options` asks for them.
 */
export function expandUpcomingEvents(
  allEvents: (Event & { calendar?: EventCalendar | null })[],
  timeZone: string,
  now: Date = new Date(),
  windowEnd?: Date,
  options: ExpandOptions = {}
): (Event & { calendar?: EventCalendar | null })[] {
  const exceptions = buildExceptionMap(allEvents, timeZone);
  const byId = options.cancelled ? new Map(allEvents.map((e) => [e.id, e])) : null;
  const results: (Event & { calendar?: EventCalendar | null })[] = [];

  for (const e of allEvents) {
    if (e.series_id) {
      // An exception row stands in for its series date; a deleted one
      // only removes it.
      if (isShown(e, e.start_time, options) && new Date(e.start_time) >= now) {
        results.push(shownException(e, byId?.get(e.series_id)));
      }
    } else if (e.recurrence_frequency) {
      // Expand series; keep only upcoming occurrences
      const occurrences = expandOccurrences(e, timeZone, exceptions.get(e.id), windowEnd, now, options);
      for (const occ of occurrences) {
        if (new Date(occ.start_time) >= now) results.push(occ);
      }
    } else {
      // Regular one-off event — include if upcoming
      if (new Date(e.start_time) >= now && isShown(e, e.start_time, options)) results.push(e);
    }
  }

  return results.sort(
    (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
  );
}
