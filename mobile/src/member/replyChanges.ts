import { useEffect, useRef } from "react";

import type { RsvpStatus } from "@/data/types";
import { createStore } from "@/shared/store";

/**
 * A reply the member saved: the date it answers, keyed as replyKey() names it, and the answer it holds after the save.
 * `from` names the screen that saved it, for one that already shows its own save.
 */
export type ReplyChange = { eventId: string; date: string; status: RsvpStatus | null; from?: string };

/** The last reply saved on this phone, so Home's rows and an open event page show each other's. */
export const replyChanges = createStore<ReplyChange | null>(null);

export function publishReply(change: ReplyChange): void {
  // A new object each time, so saving the same answer twice still reaches the listeners.
  replyChanges.set({ ...change });
}

/** Calls `onChange` for each reply saved while the screen is mounted, its own included. */
export function useReplyChanges(onChange: (change: ReplyChange) => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(
    () =>
      replyChanges.subscribe(() => {
        const change = replyChanges.get();
        if (change) latest.current(change);
      }),
    [],
  );
}
