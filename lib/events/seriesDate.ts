import { expandOccurrences } from "@/lib/recurrence";
import { dayKey } from "@/lib/time/zone";
import type { Event } from "@/lib/types";

const DAY_MS = 86_400_000;

/**
 * Whether a repeating event is held on `instant`'s day in `timeZone`: its
 * schedule lands there, and the day is not in `cancelledDays`. The time of day
 * is not compared, because a link keeps the one it was made with.
 */
export function seriesHeldOn(series: Event, instant: string, timeZone: string, cancelledDays?: Set<string>): boolean {
  const day = dayKey(instant, timeZone);
  const asked = new Date(instant);
  return expandOccurrences(series, timeZone, cancelledDays, new Date(asked.getTime() + DAY_MS), asked).some(
    (date) => dayKey(date.start_time, timeZone) === day,
  );
}
