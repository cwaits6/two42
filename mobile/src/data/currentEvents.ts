import { meetingEndMs } from "@/shared/meetings";
import { expandUpcomingEvents } from "@/shared/recurrence";
import type { Event } from "./types";

const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** The earliest start worth reading: a day back, plus the grace, so a date that ended within the grace is kept. */
export function lookbackStart(now: Date, endedGraceMs = 0): Date {
  return new Date(now.getTime() - LOOKBACK_MS - endedGraceMs);
}

/**
 * Upcoming occurrences plus those under way, so a meeting that has started can still hold Home's join card.
 * `endedGraceMs` also keeps one that ended no longer ago than that, for a group card's "Next" line.
 */
export function currentAndUpcomingEvents(
  events: Event[],
  timeZone: string,
  now: Date,
  windowEnd?: Date,
  endedGraceMs = 0,
): Event[] {
  return expandUpcomingEvents(events, timeZone, lookbackStart(now, endedGraceMs), windowEnd).filter(
    (e) => meetingEndMs(e.start_time, e.end_time) + endedGraceMs > now.getTime(),
  );
}
