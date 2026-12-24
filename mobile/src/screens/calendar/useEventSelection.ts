import type { Href } from "expo-router";
import { useRef, useState } from "react";

import type { Event, GroupMembership } from "@/data/types";
import { withEveryDatePicked, withGoingPicked } from "@/shared/questions";
import { useSelection } from "@/ui/ListDetail";

import { eventHref } from "./allGroups";
import { useEventChanges, type EventChange } from "./eventChanges";
import { occurrenceKey, splitKey } from "./occurrence";

/** What List picked for the event it opens: Going to its date, or to every date. */
type PickedAnswer = "yes" | "every";

/** The date of `id` nearest `start` in `events`, or null when none is listed. */
function nearestDate(events: readonly Event[], id: string, start: string): Event | null {
  const at = new Date(start).getTime();
  const away = (event: Event) => Math.abs(new Date(event.start_time).getTime() - at);
  return events.filter((event) => event.id === id).reduce<Event | null>((best, event) => (best && away(best) <= away(event) ? best : event), null);
}

/** The row that replaced the series date `start` of `id` when that date was saved on its own. */
function savedDate(events: readonly Event[], id: string, start: string): Event | null {
  const at = Date.parse(start);
  return events.find((event) => event.series_id === id && !!event.series_occurrence_date && Date.parse(event.series_occurrence_date) === at) ?? null;
}

/**
 * The event open beside the list on a wide window, or pushed on a narrow one.
 * The event itself is kept, not only its key, so it stays open and keeps its
 * group once the list moves to another period or the Showing row hides it;
 * while the list still holds it, the list's copy is the one shown.
 * `loaded` is the list's read: once an event write on this phone lands in a new
 * one, an open date the list held and no longer does was deleted, and closes, or
 * was moved, and the selection follows to the date saved on its own in its place,
 * or else to that event's nearest date.
 */
export function useEventSelection(routeGroupId: string, events: readonly Event[], groups: readonly GroupMembership[], loaded: unknown) {
  const [opened, setOpened] = useState<Event | null>(null);
  const [changed, setChanged] = useState<{ key: string; change: EventChange; before: unknown } | null>(null);
  const find = (key: string) =>
    events.find((event) => occurrenceKey(event) === key) ?? (opened && occurrenceKey(opened) === key ? opened : null);
  // Each quick Going counts up, so another one opens the event's form afresh.
  const [going, setGoing] = useState<{ key: string; count: number; answer: PickedAnswer }>({ key: "", count: 0, answer: "yes" });
  // Read by the push itself, which runs before the state above lands.
  const pushed = useRef<{ key: string; answer: PickedAnswer } | null>(null);
  const selection = useSelection<string>((key) => {
    const [id, start_time] = splitKey(key);
    const href = eventHref(routeGroupId, find(key) ?? { id, group_id: routeGroupId, start_time });
    if (pushed.current?.key !== key) return href;
    return (pushed.current.answer === "every" ? withEveryDatePicked(href as string) : withGoingPicked(href as string)) as Href;
  });
  const listed = (key: string) => events.some((event) => occurrenceKey(event) === key);

  useEventChanges((change) => {
    const key = selection.selected;
    // A date whose marks changed stays open, to say that it is cancelled, though the list may drop it.
    if (change === "marked") return setChanged(null);
    // A date open from another period was never in this list, so its absence says nothing.
    setChanged(key && listed(key) ? { key, change, before: loaded } : null);
  });
  if (changed && loaded && loaded !== changed.before) {
    setChanged(null);
    if (selection.selected === changed.key && !listed(changed.key)) {
      const [id, start] = splitKey(changed.key);
      const next = changed.change === "saved" ? (savedDate(events, id, start) ?? nearestDate(events, id, start)) : null;
      setOpened(next);
      if (next) selection.open(occurrenceKey(next));
      else selection.clear();
    }
  }

  const shown = selection.selected ? find(selection.selected) : null;
  const pickedAs = (answer: PickedAnswer) =>
    selection.selected && selection.selected === going.key && going.answer === answer ? going.count : 0;
  return {
    wide: selection.wide,
    selectedKey: selection.selected,
    /** The event beside the list and the group it belongs to, on a wide window. */
    shown,
    shownGroup: shown ? (groups.find((group) => group.groupId === shown.group_id) ?? null) : null,
    /** Counts the quick Goings that opened the event shown; 0 when it was opened to be read. */
    goingPicked: pickedAs("yes"),
    /** The same for Going to every date. */
    everyDatePicked: pickedAs("every"),
    /** Opens the event; `answer` with Going, or Going to every date, picked and its form open, and nothing saved. */
    open(event: Event, { answer }: { answer?: PickedAnswer } = {}) {
      const key = occurrenceKey(event);
      setOpened(event);
      pushed.current = answer ? { key, answer } : null;
      setGoing((held) => (answer ? { key, count: held.count + 1, answer } : { ...held, key: "" }));
      selection.open(key);
    },
  };
}
