import { meetingEndMs } from "@/shared/meetings";
import { expandUpcomingEvents } from "@/shared/recurrence";
import type { Event } from "./types";

const LOOKBACK_MS = 24 * 60 * 60 * 1000;

/** Upcoming occurrences plus those under way, so a meeting that has started can still hold Home's join card. */
export function currentAndUpcomingEvents(events: Event[], timeZone: string, now: Date, windowEnd?: Date): Event[] {
  return expandUpcomingEvents(events, timeZone, new Date(now.getTime() - LOOKBACK_MS), windowEnd).filter(
    (e) => meetingEndMs(e.start_time, e.end_time) > now.getTime(),
  );
}
