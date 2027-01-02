import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { OpenConversation } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { useLoad, type Loaded } from "@/shared/useLoad";

import { conversationKey, keptConversations } from "./keptConversations";
import { retryMessagesSetting } from "./messagesState";

/**
 * Opens a conversation for as long as the screen shows it, and closes it after. One opened before
 * shows in the first frame, with everything this phone has caught up on since. `fresh` opens it anew
 * instead, for a page that sends something about it.
 */
export function useConversation(
  viewer: Viewer,
  conversationId: string,
  route: string,
  { fresh = false }: { fresh?: boolean } = {},
): { state: Loaded<OpenConversation>; reload: () => void } {
  const key = conversationKey(viewer.userId, conversationId);
  const wake = () => ({ key, conversation: fresh ? null : keptConversations.wake(key) });
  const [woken, setWoken] = useState(wake);
  if (woken.key !== key) setWoken(wake());
  // Each open counts one up, and leaving the screen does too: an open that lands after either is never shown.
  const latest = useRef(0);
  const { state: opened, reload } = useLoad(
    async () => {
      if (woken.conversation) return null;
      const mine = ++latest.current;
      const next = await backend.openConversation(viewer, conversationId);
      if (mine !== latest.current) next.close();
      return next;
    },
    [viewer.userId, conversationId, woken.conversation !== null],
    route,
  );
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const conversation = woken.conversation ?? (opened.status === "ready" ? opened.data : null);
  // Asked for anew, which says why it can't be opened, if it can't.
  const gone = useEffectEvent(() => {
    if (woken.conversation) setWoken({ key, conversation: null });
    else reload();
  });
  const shown = conversation !== null;
  // A notification can open this without the list, so a setting that couldn't be read is asked for again here too.
  useEffect(() => retryMessagesSetting(viewer), [viewer, shown]);
  useEffect(() => {
    if (!conversation) return;
    if (fresh) return () => conversation.close();
    return keptConversations.show(key, conversation, () => gone());
  }, [conversation, key, fresh]);
  const state: Loaded<OpenConversation> = conversation
    ? { status: "ready", data: conversation }
    : opened.status === "failed"
      ? opened
      : { status: "loading" };
  return { state, reload };
}
