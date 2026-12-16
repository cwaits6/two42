import { useCallback, useEffect, useState } from "react";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

export type SetupState = { status: "loading" } | { status: "ready" } | { status: "failed"; message: string };

const SETUP_FAILED = "Couldn’t set up Messages on this phone. Check your connection and try again.";

/** Makes this phone ready for Messages each time the tab opens; the first time makes its keys. */
export function useMessagesSetup(viewer: Viewer): { state: SetupState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; state: SetupState } | null>(null);
  const key = `${viewer.userId}:${attempt}`;
  useEffect(() => {
    let live = true;
    backend.setUpMessages(viewer).then(
      (done) => {
        if (live) setResult({ key, state: done.ok ? { status: "ready" } : { status: "failed", message: done.message } });
      },
      () => {
        if (live) setResult({ key, state: { status: "failed", message: SETUP_FAILED } });
      },
    );
    return () => {
      live = false;
    };
  }, [viewer, key]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state: result?.key === key ? result.state : { status: "loading" }, retry };
}
