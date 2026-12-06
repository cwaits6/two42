import { useEffect, useRef } from "react";

import { createStore } from "@/shared/store";

/** Goes up each time an event is added, saved or deleted on this phone. */
const eventChanges = createStore(0);

export function publishEventChange(): void {
  eventChanges.set(eventChanges.get() + 1);
}

/** Calls `onChange` after each event write that landed while the screen is mounted. */
export function useEventChanges(onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => eventChanges.subscribe(() => latest.current()), []);
}
