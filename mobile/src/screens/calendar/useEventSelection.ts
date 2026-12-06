import { useState } from "react";

import type { Event, GroupMembership } from "@/data/types";
import { useSelection } from "@/ui/ListDetail";

import { eventHref } from "./allGroups";
import { useEventChanges, type EventChange } from "./eventChanges";
import { occurrenceKey, splitKey } from "./occurrence";

/** The date of `id` nearest `start` in `events`, or null when none is listed. */
function nearestDate(events: readonly Event[], id: string, start: string): Event | null {
  const at = new Date(start).getTime();
  const away = (event: Event) => Math.abs(new Date(event.start_time).getTime() - at);
  return events.filter((event) => event.id === id).reduce<Event | null>((best, event) => (best && away(best) <= away(event) ? best : event), null);
}

/**
 * The event open beside the list on a wide window, or pushed on a narrow one.
 * The event itself is kept, not only its key, so it stays open and keeps its
 * group once the list moves to another period or the Showing row hides it;
 * while the list still holds it, the list's copy is the one shown.
 * `loaded` is the list's read: once an event write on this phone lands in a new
 * one, an open date the list held and no longer does was deleted, and closes, or
 * was moved, and the selection follows to that event's nearest date.
 */
export function useEventSelection(routeGroupId: string, events: readonly Event[], groups: readonly GroupMembership[], loaded: unknown) {
  const [opened, setOpened] = useState<Event | null>(null);
  const [changed, setChanged] = useState<{ key: string; change: EventChange; before: unknown } | null>(null);
  const find = (key: string) =>
    events.find((event) => occurrenceKey(event) === key) ?? (opened && occurrenceKey(opened) === key ? opened : null);
  const selection = useSelection<string>((key) => {
    const [id, start_time] = splitKey(key);
    return eventHref(routeGroupId, find(key) ?? { id, group_id: routeGroupId, start_time });
  });
  const listed = (key: string) => events.some((event) => occurrenceKey(event) === key);

  useEventChanges((change) => {
    const key = selection.selected;
    // A date open from another period was never in this list, so its absence says nothing.
    setChanged(key && listed(key) ? { key, change, before: loaded } : null);
  });
  if (changed && loaded && loaded !== changed.before) {
    setChanged(null);
    if (selection.selected === changed.key && !listed(changed.key)) {
      const next = changed.change === "saved" ? nearestDate(events, ...splitKey(changed.key)) : null;
      setOpened(next);
      if (next) selection.open(occurrenceKey(next));
      else selection.clear();
    }
  }

  const shown = selection.selected ? find(selection.selected) : null;
  return {
    wide: selection.wide,
    selectedKey: selection.selected,
    /** The event beside the list and the group it belongs to, on a wide window. */
    shown,
    shownGroup: shown ? (groups.find((group) => group.groupId === shown.group_id) ?? null) : null,
    open(event: Event) {
      setOpened(event);
      selection.open(occurrenceKey(event));
    },
  };
}
