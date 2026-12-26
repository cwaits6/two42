import { useEffect, useRef } from "react";

import { createStore } from "@/shared/store";

/** The date whose list a form on this phone wrote to, keyed like its answers. */
export type ItemChange = { eventId: string; date: string };

const itemChanges = createStore<ItemChange | null>(null);

/** Told after every try, a refused one too: a refusal means the list on the event's page is out of date. */
export function publishItemChange(change: ItemChange): void {
  itemChanges.set({ ...change });
}

/** Calls `onChange` after each write to this date's list that finishes while the page is mounted. */
export function useItemChanges(eventId: string, date: string, onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(
    () =>
      itemChanges.subscribe(() => {
        const change = itemChanges.get();
        if (change?.eventId === eventId && change.date === date) latest.current();
      }),
    [eventId, date],
  );
}
