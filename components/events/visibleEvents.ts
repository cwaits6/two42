import { isShown, type Removal } from "@/lib/events/cancelled";
import { withoutRemoved } from "@/lib/events/cancelledNotices";
import { groupPath } from "@/lib/groups/active";
import { buildExceptionMap, expandOccurrences, shownException } from "@/lib/recurrence";
import type { Event } from "@/lib/types";

/**
 * The occurrences the calendar draws: the visible groups' one-off events,
 * exception rows, and expanded series. The exception map is built from every
 * event before filtering, so an exception row of a hidden group, or a
 * deleted one, still suppresses its series occurrence. Cancelled dates are
 * drawn, marked by `isCancelledOccurrence()`, unless the reader removed them.
 */
export function expandVisibleEvents(
  events: Event[],
  visibleGroupIds: ReadonlySet<string>,
  timeZone: string,
  removals: readonly Removal[]
): Event[] {
  const exceptions = buildExceptionMap(events, timeZone);
  const byId = new Map(events.map((e) => [e.id, e]));
  const cancelled = { cancelled: true };
  const expanded: Event[] = [];
  for (const e of events) {
    if (!visibleGroupIds.has(e.group_id)) continue;
    if (!e.series_id && e.recurrence_frequency) {
      expanded.push(...expandOccurrences(e, timeZone, exceptions.get(e.id), undefined, undefined, cancelled));
    } else if (isShown(e, e.start_time, cancelled)) {
      expanded.push(e.series_id ? shownException(e, byId.get(e.series_id)) : e);
    }
  }
  return withoutRemoved(expanded, removals, timeZone);
}

/** The detail page; a series occurrence carries its date so the page knows which one is meant. */
export function eventDetailHref(event: Event): string {
  const occurrence =
    event.recurrence_frequency && !event.series_id
      ? `?occurrence=${encodeURIComponent(event.start_time)}`
      : "";
  return groupPath(event.group_id, `/calendar/${event.id}${occurrence}`);
}
