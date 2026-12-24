import { expandOccurrences } from "@/lib/recurrence";
import { dayKey, zoned } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

/**
 * The date a repeating event's schedule has on `instant`'s day in `timeZone`, or null,
 * also while the whole event is cancelled. Dates deleted, cancelled or edited
 * on their own have rows of their own, which the caller looks at first. The
 * time of day is not compared, because a link keeps the one it was made with.
 */
export function seriesDateOn(series: Event, instant: string, timeZone: string): Event | null {
  const day = dayKey(instant, timeZone);
  // Calendar arithmetic, because a day the clocks change is not 24 hours long.
  const nextMidnight = zoned(instant, timeZone).startOf("day").plus({ days: 1 }).toJSDate();
  const schedule = { ...series, event_cancelled_at: null };
  return (
    expandOccurrences(schedule, timeZone, undefined, nextMidnight, new Date(instant)).find(
      (date) => dayKey(date.start_time, timeZone) === day,
    ) ?? null
  );
}

/** Whether `seriesDateOn()` finds one. */
export const seriesHeldOn = (series: Event, instant: string, timeZone: string): boolean =>
  seriesDateOn(series, instant, timeZone) !== null;
