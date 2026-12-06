import { useEffect, useRef } from "react";

import { createStore } from "@/shared/store";

/** Goes up each time a serving date is taken, changed or cancelled on this phone. */
const servingChanges = createStore(0);

export function publishServingChange(): void {
  servingChanges.set(servingChanges.get() + 1);
}

/** Calls `onChange` after each serving write answered while the screen is mounted. */
export function useServingChanges(onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => servingChanges.subscribe(() => latest.current()), []);
}
