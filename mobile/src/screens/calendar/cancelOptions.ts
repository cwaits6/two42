import type { CancelSubject } from "@/data/cancelledEvents";
import type { Event } from "@/data/types";
import { dateState, isCancelledDate, type CancelTarget } from "@/shared/cancelled";
import { replyKey } from "@/shared/replies";

import { isSeries } from "./eventFormRows";

/** What a host may do with the date shown, by the rules the database keeps. */
export type CancelOptions = {
  cancelled: boolean;
  /** What Restore and Remove from my calendar are of, once it is cancelled. */
  target: CancelTarget;
  restorable: boolean;
  /** What a host may still cancel, one date of a repeating event first. */
  cancels: CancelTarget[];
  editable: boolean;
};

/** `opened` is the date a repeating event was opened on, or null when it was opened as a whole. */
export function cancelOptions(event: Event, hasDateToCome: boolean, opened: string | null, now: Date): CancelOptions {
  const state = dateState(event, event.start_time);
  const cancelled = isCancelledDate(state);
  const repeats = isSeries(event) || !!event.series_id;
  const toCome = Date.parse(event.start_time) > now.getTime();
  const target: CancelTarget = state === "date_cancelled" ? "date" : repeats ? "series" : "event";
  const cancels: CancelTarget[] = [];
  if (!cancelled && !event.event_cancelled_at) {
    if (repeats) {
      if ((opened || event.series_id) && toCome) cancels.push("date");
      if (hasDateToCome) cancels.push("series");
    } else if (toCome) cancels.push("event");
  }
  return {
    cancelled,
    target,
    restorable: cancelled && (state === "event_cancelled" ? hasDateToCome : toCome),
    cancels,
    // A date that started before its event was cancelled is still on, but only a restore opens the event to edits.
    editable: !event.event_cancelled_at && state === "on",
  };
}

export function cancelSubject(event: Event, target: CancelTarget, zone: string): CancelSubject {
  const { eventId, date } = replyKey(event, zone);
  return { eventId, date, target };
}
