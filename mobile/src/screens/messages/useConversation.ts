import { useEffect, useRef } from "react";

import type { OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { useLoad, type Loaded } from "@/shared/useLoad";

import { retryMessagesSetting } from "./messagesState";

/** Opens a conversation for as long as the screen shows it, and closes it after. */
export function useConversation(
  viewer: Viewer,
  conversationId: string,
  route: string,
): { state: Loaded<OpenConversation>; reload: () => void } {
  // Each open counts one up, and leaving the screen does too: an open that lands after either is never shown.
  const latest = useRef(0);
  const { state, reload } = useLoad(
    async () => {
      const mine = ++latest.current;
      const opened = await backend.openConversation(viewer, conversationId);
      if (mine !== latest.current) opened.close();
      return opened;
    },
    [viewer.userId, conversationId],
    route,
  );
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const conversation = state.status === "ready" ? state.data : null;
  const shown = conversation !== null;
  // A notification can open this without the list, so a setting that couldn't be read is asked for again here too.
  useEffect(() => retryMessagesSetting(viewer), [viewer, shown]);
  useEffect(() => {
    if (!conversation) return;
    return () => conversation.close();
  }, [conversation]);
  return { state, reload };
}
