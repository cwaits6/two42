import { useEffect } from "react";

import type { OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { useLoad, type Loaded } from "@/shared/useLoad";

/** Opens a conversation for as long as the screen shows it, and closes it after. */
export function useConversation(
  viewer: Viewer,
  conversationId: string,
  route: string,
): { state: Loaded<OpenConversation>; reload: () => void } {
  const { state, reload } = useLoad(() => backend.openConversation(viewer, conversationId), [viewer.userId, conversationId], route);
  const conversation = state.status === "ready" ? state.data : null;
  useEffect(() => {
    if (!conversation) return;
    return () => conversation.close();
  }, [conversation]);
  return { state, reload };
}
