"use client";

import { useEffect, useState } from "react";
import { parseUsage, reactionRow, recordUse, serializeUsage, usageKey } from "@/lib/reactions/mostUsed";

type UsageStorage = Pick<Storage, "getItem" | "setItem">;

/** The person's row on this device; the defaults when storage is blocked or holds something else. */
export function storedRow(storage: () => UsageStorage, personId: string): string[] {
  try {
    return reactionRow(parseUsage(storage().getItem(usageKey(personId))));
  } catch {
    return reactionRow([]);
  }
}

/** Counts one more use of `emoji` for the person, on this device only. */
export function storeUse(storage: () => UsageStorage, personId: string, emoji: string, now: number): void {
  try {
    const store = storage();
    const key = usageKey(personId);
    store.setItem(key, serializeUsage(recordUse(parseUsage(store.getItem(key)), emoji, now)));
  } catch {
    // Private browsing can block storage; the row then stays on the defaults.
  }
}

// Read at call time: touching `localStorage` itself throws where storage is blocked.
const browserStorage = () => localStorage;

/**
 * The six emoji the row offers `personId`, and how to count a reaction. The six
 * are read once per mount, so a button never moves while the row is on screen.
 */
export function useReactionUsage(personId: string): { row: string[]; record: (emoji: string) => void } {
  // The defaults until the page hydrates: the server can't read this device's storage.
  const [row, setRow] = useState(() => reactionRow([]));
  useEffect(() => {
    setRow(storedRow(browserStorage, personId));
  }, [personId]);
  return { row, record: (emoji) => storeUse(browserStorage, personId, emoji, Date.now()) };
}
