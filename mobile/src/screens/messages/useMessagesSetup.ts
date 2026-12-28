import { useCallback, useEffect, useState } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { retryMessagesSetting, useMessagesReady } from "./messagesState";

export type SetupState = { status: "loading" } | { status: "ready" } | { status: "failed"; message: string };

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
  const ready = useMessagesReady(viewer, opened, key);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    backend.setUpMessages(viewer).then(
      (done) => {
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
  return { state: result?.key === key ? result.state : { status: "loading" }, retry };
}
