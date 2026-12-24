import { expandOccurrences } from "@/lib/recurrence";
import { dayKey, zoned } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

/**
 * Whether a repeating event is held on `instant`'s day in `timeZone`: its
 * schedule lands there, and the day is not in `cancelledDays`. The time of day
 * is not compared, because a link keeps the one it was made with.
 */
export function seriesHeldOn(series: Event, instant: string, timeZone: string, cancelledDays?: Set<string>): boolean {
  const day = dayKey(instant, timeZone);
  // Calendar arithmetic, because a day the clocks change is not 24 hours long.
  const nextMidnight = zoned(instant, timeZone).startOf("day").plus({ days: 1 }).toJSDate();
  return expandOccurrences(series, timeZone, cancelledDays, nextMidnight, new Date(instant)).some(
    (date) => dayKey(date.start_time, timeZone) === day,
  );
}
