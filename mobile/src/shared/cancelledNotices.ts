// Copied from lib/events/cancelledNotices.ts in the web app; keep the two in step.
import { CANCELLED_LABEL, dateState, isCancelledDate, isRemoved, type Removal } from "./cancelled";
import { replyKey } from "./replies";
import { expandUpcomingEvents } from "./recurrence";
import { formatEventTime, formatInZone } from "./zone";
import type { Event } from "@/data/types";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The dates calendars and lists show, cancelled ones marked by `dateState()`, without what the reader removed. */
export function withoutRemoved<E extends Event>(dates: readonly E[], removals: readonly Removal[], zone: string): E[] {
  return dates.filter((e) => !isRemoved(removals, replyKey(e, zone), dateState(e, e.start_time)));
}

export const isCancelledOccurrence = (e: Event): boolean => isCancelledDate(dateState(e, e.start_time));

/** The title as a screen without room for a label beside it writes it. */
export const markedTitle = (e: Event): string => (isCancelledOccurrence(e) ? `${CANCELLED_LABEL} ${e.title}` : e.title);

/** What Home says about a cancelled event with a date in the next 7 days. */
export interface CancelledNotice {
  key: string;
  /** When its first cancelled date starts. */
  at: number;
  title: string;
  detail: string | null;
  /** The cancelled date the notice opens. */
  occurrence: Event;
}

/**
 * One notice for each date cancelled on its own, and one for an event cancelled as a whole however many of
 * its dates are in the next 7 days. The days count to a date's own start, wherever its series had it.
 */
export function cancelledNotices(
  events: Event[],
  removals: readonly Removal[],
  { now, timeZone: zone }: { now: Date; timeZone: string },
): CancelledNotice[] {
  const weekEnd = new Date(now.getTime() + WEEK_MS);
  const cancelled = withoutRemoved(
    expandUpcomingEvents(events, zone, now, weekEnd, { cancelled: true }).filter(
      (e) => isCancelledOccurrence(e) && new Date(e.start_time) < weekEnd,
    ),
    removals,
    zone,
  );
  if (cancelled.length === 0) return [];

  const roots = new Map(events.filter((e) => !e.series_id).map((e) => [e.id, e]));
  const on = expandUpcomingEvents(events, zone, now);
  const said = new Set<string>();
  return cancelled.flatMap((e) => {
    const { eventId, date } = replyKey(e, zone);
    const root = roots.get(eventId);
    const title = root?.title ?? e.title;
    const at = new Date(e.start_time).getTime();
    if (dateState(e, e.start_time) === "event_cancelled" && (e.series_id || e.recurrence_frequency)) {
      if (said.has(eventId)) return [];
      said.add(eventId);
      return [{ key: `cancelled-${eventId}`, at, title: `${title} is cancelled`, detail: "Every date still to come is cancelled.", occurrence: e }];
    }
    const next = on.find((o) => replyKey(o, zone).eventId === eventId && new Date(o.start_time).getTime() > at);
    const day = (iso: string, options: Intl.DateTimeFormatOptions) => formatInZone(iso, zone, options);
    return [
      {
        key: `cancelled-${eventId}-${date}`,
        at,
        title: `${title} on ${day(e.start_time, { month: "short", day: "numeric" })} is cancelled`,
        detail: next
          ? `The next one is ${day(next.start_time, { weekday: "short", month: "short", day: "numeric" })} at ${formatEventTime(next.start_time, zone)}.`
          : null,
        occurrence: e,
      },
    ];
  });
}
