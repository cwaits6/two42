import { useCallback, useEffect, useState } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

import { retryMessagesSetting, useMessagesReady } from "./messagesState";

export type SetupState = { status: "loading" } | { status: "ready" } | { status: "failed"; message: string };

// Who this phone was set up for since the app started, so the list doesn't wait for it again.
let readyFor: string | null = null;
pageMemory.alsoClear(() => {
  readyFor = null;
});

const READY = { status: "ready" } as const;
const SETUP_FAILED = "Couldn’t set up Messages on this phone. Check your connection and try again.";

/**
 * Makes this phone ready for Messages once `opened` is true; the first time makes its keys.
 * The tab bar mounts every tab at sign-in, so the screen says when it is first shown: until
 * then the phone hasn't joined, and others' messages to this person wait on their phones.
 * It waits for the church's setting too, since the tab can be opened before that is known.
 */
export function useMessagesSetup(viewer: Viewer, opened: boolean): { state: SetupState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; state: SetupState } | null>(null);
  const key = `${viewer.userId}:${attempt}`;
  const [before] = useState(() => readyFor);
  const wasReady = before === viewer.userId;
  const ready = useMessagesReady(viewer, opened, key);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    backend.setUpMessages(viewer).then(
      (done) => {
        if (done.ok) readyFor = viewer.userId;
        // Set up on a failed read of the setting: the server can be reached now, so it is asked again.
        if (live && done.ok) retryMessagesSetting(viewer);
        if (live) setResult({ key, state: done.ok ? { status: "ready" } : { status: "failed", message: done.message } });
      },
      () => {
        if (live) setResult({ key, state: { status: "failed", message: SETUP_FAILED } });
      },
    );
    return () => {
      live = false;
    };
  }, [viewer, key, ready]);
  const retry = useCallback(() => {
    retryMessagesSetting(viewer);
    setAttempt((n) => n + 1);
  }, [viewer]);
  // Set up once, it stays ready: a later try that fails, with no connection say, leaves the list as it is.
  return { state: wasReady ? READY : result?.key === key ? result.state : { status: "loading" }, retry };
}
