import { useEffect, useRef } from "react";

import type { Event } from "@/data/types";
import type { MessageResult } from "@/shared/hostMessages";
import { createStore } from "@/shared/store";

/**
 * A send that finished on this phone, for the event page the form closes back to. `rootId` is the repeating event
 * for any of its dates, so it still names a date that another host edited while the form was open.
 */
export type MessageSent = { rootId: string; date: string; result: MessageResult };

const messageSent = createStore<MessageSent | null>(null);

export function publishMessageSent(sent: MessageSent): void {
  messageSent.set({ ...sent });
}

/** The date that tells one page of an event from another; none for one that does not repeat, whose day can move. */
export const sentDate = (event: Pick<Event, "series_id" | "recurrence_frequency">, date: string) =>
  event.series_id || event.recurrence_frequency ? date : "";

/** Calls `onSent` after each send about this date that finishes while the page is mounted. */
export function useMessageSent(rootId: string, date: string, onSent: (result: MessageResult) => void): void {
  const latest = useRef(onSent);
  useEffect(() => {
    latest.current = onSent;
  });
  useEffect(
    () =>
      messageSent.subscribe(() => {
        const sent = messageSent.get();
        if (sent?.rootId === rootId && sent.date === date) latest.current(sent.result);
      }),
    [rootId, date],
  );
}
