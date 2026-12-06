import { useEffect, useRef } from "react";

import { createStore } from "@/shared/store";

/** What an event write on this phone did: added or saved an event, or deleted one or more of its dates. */
export type EventChange = "saved" | "deleted";

/** A new value each time an event is added, saved or deleted on this phone. */
const eventChanges = createStore<{ change: EventChange } | null>(null);

export function publishEventChange(change: EventChange): void {
  eventChanges.set({ change });
}

/** Calls `onChange` after each event write that landed while the screen is mounted. */
export function useEventChanges(onChange: (change: EventChange) => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => eventChanges.subscribe(() => latest.current(eventChanges.get()!.change)), []);
}
