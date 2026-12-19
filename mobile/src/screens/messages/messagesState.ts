import { useEffect } from "react";
import { AppState } from "react-native";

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
// Counts reads, so an answer overtaken by a newer read, or meant for someone signed in before, is dropped.
let enabledRead = 0;

function askEnabled(viewer: Viewer): void {
  if (enabledAsked === viewer.userId) return;
  enabledAsked = viewer.userId;
  const read = ++enabledRead;
  const current = () => read === enabledRead && enabledAsked === viewer.userId;
  void backend.messagesEnabled(viewer).then(
    (on) => {
      if (current()) enabledFor.set({ viewerId: viewer.userId, on });
    },
    () => {
      // Asked again the next time a screen mounts.
      if (current()) enabledAsked = null;
    },
  );
}

// One listener for every screen using the setting, so a return to the front reads it once.
let watching: { viewer: Viewer; users: number; stop: () => void } | null = null;

function watchForeground(viewer: Viewer): () => void {
  if (watching && watching.viewer.userId !== viewer.userId) {
    watching.stop();
    watching = null;
  }
  if (!watching) {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      // The answer shown stays until the new one arrives.
      if (enabledAsked === viewer.userId) enabledAsked = null;
      askEnabled(viewer);
    });
    watching = { viewer, users: 0, stop: () => subscription.remove() };
  }
  const mine = watching;
  mine.users += 1;
  return () => {
    mine.users -= 1;
    if (mine.users === 0 && watching === mine) {
      mine.stop();
      watching = null;
    }
  };
}

/**
 * Whether the church has Messages on. False until it is known, so a church
 * without Messages never sees the tab appear and go. Read again each time the
 * app comes back to the front, so a church admin's change shows without a restart.
 */
export function useMessagesEnabled(viewer: Viewer | null): boolean {
  const known = useStore(enabledFor);
  const viewerId = viewer?.userId ?? null;
  useEffect(() => {
    if (!viewer) return;
    askEnabled(viewer);
    return watchForeground(viewer);
  }, [viewer]);
  return known !== null && known.viewerId === viewerId && known.on;
}

const messageableFor = createStore<{ viewerId: string; ids: ReadonlySet<string> } | null>(null);
// Counts clears, so a clear that finds the list already empty still starts a new read.
const messageableCleared = createStore(0);
let messageableAsked: string | null = null;
// Counts reads, so one started before the list was cleared can't fill it.
let messageableRead = 0;

/** The ids of the people the viewer may message; empty while Messages is off or the list is unread. */
export function useMessageableIds(viewer: Viewer, enabled: boolean): ReadonlySet<string> {
  const known = useStore(messageableFor);
  const cleared = useStore(messageableCleared);
  useEffect(() => {
    if (!enabled || messageableAsked === viewer.userId) return;
    messageableAsked = viewer.userId;
    const read = ++messageableRead;
    void backend.messageablePeople(viewer).then(
      (people: ChatPerson[]) => {
        if (read === messageableRead && messageableAsked === viewer.userId) messageableFor.set({ viewerId: viewer.userId, ids: new Set(people.map((p) => p.id)) });
      },
      () => {
        if (read === messageableRead && messageableAsked === viewer.userId) messageableAsked = null;
      },
    );
    // A cleared list is read again.
  }, [viewer, enabled, known, cleared]);
  return enabled && known?.viewerId === viewer.userId ? known.ids : NONE;
}

const NONE: ReadonlySet<string> = new Set();

/** Reads who may be messaged again, as a block or unblock changes it. */
export function forgetMessageable(): void {
  messageableRead += 1;
  messageableAsked = null;
  messageableFor.set(null);
  messageableCleared.set(messageableCleared.get() + 1);
}

/** For tests: forgets what was read. */
export function resetMessagesState(): void {
  enabledAsked = null;
  messageableAsked = null;
  watching?.stop();
  watching = null;
  enabledFor.set(null);
  messageableFor.set(null);
}
