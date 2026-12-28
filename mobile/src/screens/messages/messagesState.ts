import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import type { ChatPerson } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { createStore, useStore } from "@/shared/store";

import { askMessages, messagesAnswer, rememberedOff, resetMessagesAnswer } from "./messagesAnswer";

/** Bumped when any conversation changed, so the list reads again. */
export const messagesChanged = createStore(0);

export function markMessagesChanged(): void {
  messagesChanged.set(messagesChanged.get() + 1);
}

function askEnabled(viewer: Viewer, again = false): void {
  askMessages(viewer, (who) => backend.messagesEnabled(who), again);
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
      askEnabled(viewer, true);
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

/** Asks for the setting, and again each time the app comes back to the front, so a church admin's change shows without a restart. */
function useAsked(viewer: Viewer | null): void {
  useEffect(() => {
    if (!viewer) return;
    askEnabled(viewer);
    return watchForeground(viewer);
  }, [viewer]);
}

const answerFor = (viewerId: string | null) => {
  const known = messagesAnswer.get();
  return known !== null && known.viewerId === viewerId ? known : null;
};

/**
 * Whether the church has Messages on, as answered since the app opened. False
 * until then, so nothing that needs Messages starts, or is offered, on a guess.
 */
export function useMessagesEnabled(viewer: Viewer | null): boolean {
  const viewerId = viewer?.userId ?? null;
  useAsked(viewer);
  return useStore({ subscribe: messagesAnswer.subscribe, get: () => answerFor(viewerId)?.on === true });
}

function useRememberedOff(viewerId: string | null): boolean {
  return useMemo(() => viewerId !== null && rememberedOff(viewerId), [viewerId]);
}

/**
 * Whether the tab bar has Messages: unless this launch's answer, or before it
 * the one the phone kept, is that the church has it off.
 */
export function useMessagesTab(viewer: Viewer | null): boolean {
  const viewerId = viewer?.userId ?? null;
  const off = useRememberedOff(viewerId);
  useAsked(viewer);
  return useStore({ subscribe: messagesAnswer.subscribe, get: () => answerFor(viewerId)?.on ?? !off });
}

/** Asks for the setting again if the last read of it failed. */
export function retryMessagesSetting(viewer: Viewer): void {
  askEnabled(viewer);
}

/**
 * Whether a Messages screen has been in front yet. Each time it comes to the front, a setting
 * that couldn't be read is asked for again: the live connection starts only from an answer.
 */
export function useMessagesOpened(viewer: Viewer): boolean {
  const [opened, setOpened] = useState(false);
  useFocusEffect(
    useCallback(() => {
      // Asked first, so a screen's work waits for this read and doesn't start on the failed one.
      retryMessagesSetting(viewer);
      setOpened(true);
    }, [viewer]),
  );
  return opened;
}

/**
 * Whether a Messages screen that is `opened` may start its work. The tab shows before the setting
 * is known, so the work waits for an "on", or for a failed read with nothing saying "off". Once
 * true it stays true for the same `key`, through the reads made as the app comes back to the front.
 */
export function useMessagesReady(viewer: Viewer, opened: boolean, key: string): boolean {
  const off = useRememberedOff(viewer.userId);
  useAsked(viewer);
  const ready = useStore({
    subscribe: messagesAnswer.subscribe,
    get: () => {
      const known = answerFor(viewer.userId);
      return known !== null && known.phase !== "reading" && (known.on ?? !off);
    },
  });
  const [started, setStarted] = useState<string | null>(null);
  if (opened && ready && started !== key) setStarted(key);
  return started === key;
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

/** For tests: forgets what was read, and leaves what the phone keeps. */
export function resetMessagesState(): void {
  messageableAsked = null;
  watching?.stop();
  watching = null;
  resetMessagesAnswer();
  messageableFor.set(null);
}
