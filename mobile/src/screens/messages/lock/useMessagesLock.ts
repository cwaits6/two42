import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { Viewer } from "@/data/types";
import { logWarn } from "@/log";
import { backend } from "@/services";
import { useStore } from "@/shared/store";

import { messagesLock } from "./lockState";

/** The question running for each person, so the sign-in and an open screen share one prompt. */
const asking = new Map<string, Promise<void>>();

/** Opens the person's messages if they are locked here. The phone asks once for each sign-in, and always on `tryAgain`. */
function askToUnlock(viewer: Viewer, tryAgain: boolean): Promise<void> {
  const running = tryAgain ? undefined : asking.get(viewer.userId);
  if (running) return running;
  const ask = backend
    .unlockMessages(viewer, tryAgain)
    .catch((error: unknown) => {
      logWarn("Messages lock not read", error, { route: "/g/[groupId]/messages", step: "unlock" });
      return "locked" as const;
    })
    .then((state) => {
      const known = messagesLock.get();
      if (known?.viewerId !== viewer.userId || known.state !== state) messagesLock.set({ viewerId: viewer.userId, state });
    })
    .finally(() => {
      if (asking.get(viewer.userId) === ask) asking.delete(viewer.userId);
    });
  asking.set(viewer.userId, ask);
  return ask;
}

/**
 * Asks as `useUnlockAtSignIn` does, for a page that stands in front of the member area. The answer is kept,
 * so the member area doesn't ask again. Nothing shows when nothing is locked.
 */
export async function unlockFirst(viewer: Viewer): Promise<void> {
  if (inFront()) await askToUnlock(viewer, false);
}

/** Opens the person's messages to show them their key, asking again if they are locked. False while they stay locked. */
export async function unlockForKey(viewer: Viewer): Promise<boolean> {
  await askToUnlock(viewer, true);
  const known = messagesLock.get();
  return known?.viewerId === viewer.userId && known.state === "open";
}

/** Whether a system prompt can show; the app is asked again as it comes to the front. */
const inFront = () => AppState.currentState !== "background" && AppState.currentState !== "inactive";

/**
 * Asks for Face ID, Touch ID or the passcode once after a sign-in on a phone that holds the person's
 * messages locked, wherever in the app they are. Runs again on each return, for a prompt a call interrupted
 * and for a lock that ended meanwhile.
 */
export function useUnlockAtSignIn(viewer: Viewer | null, ready: boolean): void {
  useEffect(() => {
    if (!viewer || !ready) return;
    if (inFront()) void askToUnlock(viewer, false);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void askToUnlock(viewer, false);
    });
    return () => subscription.remove();
  }, [viewer, ready]);
}

/** For a screen that shows messages: whether they are open here, and the way to try the prompt again. */
export function useMessagesLock(viewer: Viewer): { state: "checking" | "open" | "locked"; trying: boolean; tryAgain: () => void } {
  const known = useStore(messagesLock);
  const state = known !== null && known.viewerId === viewer.userId ? known.state : null;
  useEffect(() => {
    if (state === null && inFront()) void askToUnlock(viewer, false);
  }, [viewer, state]);
  const [trying, setTrying] = useState(false);
  const running = useRef(false);
  const tryAgain = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setTrying(true);
    void askToUnlock(viewer, true).finally(() => {
      running.current = false;
      setTrying(false);
    });
  }, [viewer]);
  return { state: state ?? "checking", trying, tryAgain };
}
