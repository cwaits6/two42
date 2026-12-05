import { useState } from "react";

import type { Event, GroupMembership } from "@/data/types";
import { useSelection } from "@/ui/ListDetail";

import { eventHref } from "./allGroups";
import { occurrenceKey, splitKey } from "./occurrence";

/**
 * The event open beside the list on a wide window, or pushed on a narrow one.
 * The event itself is kept, not only its key, so it stays open and keeps its
 * group once the list moves to another period or the Showing row hides it;
 * while the list still holds it, the list's copy is the one shown.
 */
export function useEventSelection(routeGroupId: string, events: readonly Event[], groups: readonly GroupMembership[]) {
  const [opened, setOpened] = useState<Event | null>(null);
  const find = (key: string) =>
    events.find((event) => occurrenceKey(event) === key) ?? (opened && occurrenceKey(opened) === key ? opened : null);
  const selection = useSelection<string>((key) => {
    const [id, start_time] = splitKey(key);
    return eventHref(routeGroupId, find(key) ?? { id, group_id: routeGroupId, start_time });
  });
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
