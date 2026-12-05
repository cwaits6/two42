import type { Href } from "expo-router";

import type { Event } from "@/data/types";

/** A date of an event: an expanded repeat keeps its series id, so the start time tells dates apart. */
export const occurrenceKey = (event: Pick<Event, "id" | "start_time">) => `${event.id}|${event.start_time}`;

/** The event's own screen, opened on the date the key names. */
export function occurrenceHref(groupId: string, key: string): Href {
  const [id, start] = splitKey(key);
  return `/g/${groupId}/calendar/${id}?occurrence=${encodeURIComponent(start)}` as Href;
}

/** The event id and date a key names. */
export function splitKey(key: string): [eventId: string, occurrence: string] {
  const [id, start] = key.split("|");
  return [id, start];
}
