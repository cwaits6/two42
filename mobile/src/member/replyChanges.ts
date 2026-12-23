import { useEffect, useRef } from "react";

import type { RsvpStatus } from "@/data/types";
import { createStore } from "@/shared/store";

/**
 * A reply the member saved: the date it answers, keyed as replyKey() names it, and the member's own answer after
 * the save, left out when the save was only for others in their household. `date` is null when any date of the
 * event may have changed, which only a new read tells: an answer for every date, or a cleared one that goes back to it.
 * `from` names the screen that saved it, for one that already shows its own save.
 */
export type ReplyChange = { eventId: string; date: string | null; status?: RsvpStatus | null; from?: string };

/** The last reply saved on this phone, so Home's rows and an open event page show each other's. */
export const replyChanges = createStore<ReplyChange | null>(null);

export function publishReply(change: ReplyChange): void {
  // A new object each time, so saving the same answer twice still reaches the listeners.
  replyChanges.set({ ...change });
}

const saving = new Map<string, Promise<unknown>>();

/**
 * Runs `save` once every earlier save to the same event on this phone has settled. Nothing orders two requests
 * in flight, so without this the one sent first could land last and leave both screens showing the answer
 * the database no longer holds. By event and not by date, as an answer for every date writes them all.
 */
export function queueReplySave<T>({ eventId: id }: Pick<ReplyChange, "eventId">, save: () => Promise<T>): Promise<T> {
  const run = (saving.get(id) ?? Promise.resolve()).then(save);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  saving.set(id, settled);
  void settled.then(() => {
    if (saving.get(id) === settled) saving.delete(id);
  });
  return run;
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
