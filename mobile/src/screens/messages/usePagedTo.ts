import { useEffect, useState } from "react";

import { earlierChoices, REPORT_EARLIER_OFFERED } from "@/data/messages/reportRequest";
import type { OpenConversation } from "@/data/messages/types";

/**
 * Pages older messages in until `messageId` is shown with a full set of earlier messages to offer
 * before it, or none are left, since a fresh open shows only the newest ones. True once that is
 * settled for this conversation.
 */
export function usePagedTo(conversation: OpenConversation | null, messageId: string): boolean {
  const [settled, setSettled] = useState<OpenConversation | null>(null);
  useEffect(() => {
    if (!conversation) return;
    let live = true;
    const page = async () => {
      for (;;) {
        const view = conversation.get();
        if (!view.hasOlder) return;
        if (view.messages.some((m) => m.id === messageId) && earlierChoices(view.messages, messageId).length >= REPORT_EARLIER_OFFERED) return;
        await conversation.loadOlder();
      }
    };
    void page()
      .catch(() => undefined)
      .then(() => {
        if (live) setSettled(conversation);
      });
    return () => {
      live = false;
    };
  }, [conversation, messageId]);
  return conversation !== null && settled === conversation;
}
