import { useEffect, useRef } from "react";

import type { MessageResult } from "@/shared/hostMessages";
import { createStore } from "@/shared/store";

/** A send that finished on this phone, for the event page the form closes back to. */
export type MessageSent = { eventId: string; date: string; result: MessageResult };

const messageSent = createStore<MessageSent | null>(null);

export function publishMessageSent(sent: MessageSent): void {
  messageSent.set({ ...sent });
}

/** Calls `onSent` after each send about this date that finishes while the page is mounted. */
export function useMessageSent(eventId: string, date: string, onSent: (result: MessageResult) => void): void {
  const latest = useRef(onSent);
  useEffect(() => {
    latest.current = onSent;
  });
  useEffect(
    () =>
      messageSent.subscribe(() => {
        const sent = messageSent.get();
        if (sent?.eventId === eventId && sent.date === date) latest.current(sent.result);
      }),
    [eventId, date],
  );
}
