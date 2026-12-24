import { meetingEndMs } from "@/shared/meetings";
import { isCancelledOccurrence } from "@/shared/cancelledNotices";
import { expandUpcomingEvents, type ExpandOptions } from "@/shared/recurrence";
import type { Event } from "./types";

const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** The earliest start worth reading: a day back, plus the grace, so a date that ended within the grace is kept. */
export function lookbackStart(now: Date, endedGraceMs = 0): Date {
  return new Date(now.getTime() - LOOKBACK_MS - endedGraceMs);
}

/**
 * Upcoming occurrences plus those under way, so a meeting that has started can still hold Home's join card.
 * `endedGraceMs` also keeps one that ended no longer ago than that, for a group card's "Next" line.
 * Cancelled dates come only when `options` asks for them, and only until they start.
 */
export function currentAndUpcomingEvents(
  events: Event[],
  timeZone: string,
  now: Date,
  windowEnd?: Date,
  endedGraceMs = 0,
  options: ExpandOptions = {},
): Event[] {
  return expandUpcomingEvents(events, timeZone, lookbackStart(now, endedGraceMs), windowEnd, options).filter((e) =>
    isCancelledOccurrence(e)
      ? Date.parse(e.start_time) >= now.getTime()
      : meetingEndMs(e.start_time, e.end_time) + endedGraceMs > now.getTime(),
  );
}
