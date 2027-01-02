import type { Href } from "expo-router";

import type { Backend } from "@/data/backend";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import type { Color } from "@/theme/tokens";

import { occurrenceHref, occurrenceKey } from "./occurrence";

const byStart = (a: Event, b: Event) => Date.parse(a.start_time) - Date.parse(b.start_time);

/** Every group's upcoming dates in start order; one failed read fails them all, so a group is never silently missing. */
export async function readUpcomingAcross(
  backend: Pick<Backend, "upcomingEvents">,
  viewer: Viewer,
  groups: readonly GroupMembership[],
): Promise<Event[]> {
  const reads = await Promise.all(groups.map((group) => backend.upcomingEvents(viewer, group.groupId)));
  return reads.flat().sort(byStart);
}

/** Every group's dates between `from` and `to` in start order; one failed read fails them all. */
export async function readBetweenAcross(
  backend: Pick<Backend, "eventsBetween">,
  viewer: Viewer,
  groups: readonly GroupMembership[],
  from: Date,
  to: Date,
): Promise<Event[]> {
  const reads = await Promise.all(groups.map((group) => backend.eventsBetween(viewer, group.groupId, from, to)));
  return reads.flat().sort(byStart);
}

/** The events of the groups the Showing row leaves on. */
export function visibleEvents(events: readonly Event[], visibleGroupIds: ReadonlySet<string>): Event[] {
  return events.filter((event) => visibleGroupIds.has(event.group_id));
}

/** The dot under each day that has events: its group's color when one group has events that day, else `clay`. */
export function dayMarks(
  byDay: ReadonlyMap<string, readonly Event[]>,
  groups: readonly GroupMembership[],
  clay: Color,
): Map<string, Color> {
  const colorOf = new Map(groups.map((group) => [group.groupId, group.color]));
  const marks = new Map<string, Color>();
  for (const [day, events] of byDay) {
    const groupIds = new Set(events.map((event) => event.group_id));
    const only = groupIds.size === 1 ? colorOf.get([...groupIds][0]) : undefined;
    if (events.length > 0) marks.set(day, only ?? clay);
  }
  return marks;
}

/**
 * A date's own screen. One of another group opens inside the tabs' group,
 * scoped to its own, so the tabs keep the group they show.
 */
export function eventHref(routeGroupId: string, event: Pick<Event, "id" | "group_id" | "start_time">): Href {
  if (event.group_id === routeGroupId) return occurrenceHref(routeGroupId, occurrenceKey(event));
  const occurrence = encodeURIComponent(event.start_time);
  return `/g/${routeGroupId}/calendar/in/${event.group_id}/${event.id}?occurrence=${occurrence}` as Href;
}
