import { useEffect } from "react";

import type { ChatPerson } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { createStore, useStore } from "@/shared/store";

/** Bumped when any conversation changed, so the list reads again. */
export const messagesChanged = createStore(0);

export function markMessagesChanged(): void {
  messagesChanged.set(messagesChanged.get() + 1);
}

const enabledFor = createStore<{ viewerId: string; on: boolean } | null>(null);
let enabledAsked: string | null = null;

/**
 * Whether the church has Messages on. False until it is known, so a church
 * without Messages never sees the tab appear and go.
 */
export function useMessagesEnabled(viewer: Viewer | null): boolean {
  const known = useStore(enabledFor);
  const viewerId = viewer?.userId ?? null;
  useEffect(() => {
    if (!viewer || enabledAsked === viewer.userId) return;
    enabledAsked = viewer.userId;
    void backend.messagesEnabled(viewer).then(
      (on) => {
        // A read for someone signed in before is no longer anyone's answer.
        if (enabledAsked === viewer.userId) enabledFor.set({ viewerId: viewer.userId, on });
      },
      () => {
        // Asked again the next time a screen mounts.
        if (enabledAsked === viewer.userId) enabledAsked = null;
      },
    );
  }, [viewer]);
  return known !== null && known.viewerId === viewerId && known.on;
}

const messageableFor = createStore<{ viewerId: string; ids: ReadonlySet<string> } | null>(null);
let messageableAsked: string | null = null;

/** The ids of the people the viewer may message; empty while Messages is off or the list is unread. */
export function useMessageableIds(viewer: Viewer, enabled: boolean): ReadonlySet<string> {
  const known = useStore(messageableFor);
  useEffect(() => {
    if (!enabled || messageableAsked === viewer.userId) return;
    messageableAsked = viewer.userId;
    void backend.messageablePeople(viewer).then(
      (people: ChatPerson[]) => {
        if (messageableAsked === viewer.userId) messageableFor.set({ viewerId: viewer.userId, ids: new Set(people.map((p) => p.id)) });
      },
      () => {
        if (messageableAsked === viewer.userId) messageableAsked = null;
      },
    );
  }, [viewer, enabled]);
  return enabled && known?.viewerId === viewer.userId ? known.ids : NONE;
}

const NONE: ReadonlySet<string> = new Set();

/** For tests: forgets what was read. */
export function resetMessagesState(): void {
  enabledAsked = null;
  messageableAsked = null;
  enabledFor.set(null);
  messageableFor.set(null);
}
