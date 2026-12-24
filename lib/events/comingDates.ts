import { expandUpcomingEvents } from "@/lib/recurrence";
import type { Event } from "@/lib/types";

// Past the default two years, so an event that repeats every few years still has its next date.
const FAR_MS = 100 * 366 * 24 * 60 * 60 * 1000;

/**
 * The first date of an event that starts after `after`, given its own row and its exception rows. A cancelled
 * date counts, even beyond the four weeks calendars show; a deleted one does not.
 */
export function nextComingDate(rows: readonly Event[], timeZone: string, after: Date = new Date()): Event | null {
  const unmarked = rows.map((e) => ({ ...e, event_cancelled_at: null, event_cancel_shown_until: null }));
  const far = new Date(after.getTime() + FAR_MS);
  return (
    expandUpcomingEvents(unmarked, timeZone, after, far, { cancelled: true }).find((e) => Date.parse(e.start_time) > after.getTime()) ??
    null
  );
}
