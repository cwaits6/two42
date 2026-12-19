import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import type { BackupPrompt } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";

/**
 * What Messages shows before the list, once this phone is set up: `checking`
 * until it is known. Read each time Messages comes into view while nothing is
 * offered, so a failed read is tried again and a reminder that came due
 * shows; a dismissed offer stays dismissed, since the phone's record decides.
 */
export function useBackupPrompt(viewer: Viewer, ready: boolean): { prompt: BackupPrompt | "checking"; done: () => void } {
  const [result, setResult] = useState<{ user: string; prompt: BackupPrompt } | null>(null);
  const shown = result?.user === viewer.userId ? result.prompt : null;
  const current = useRef(shown);
  useEffect(() => {
    current.current = shown;
  }, [shown]);
  useFocusEffect(
    useCallback(() => {
      if (!ready || (current.current !== null && current.current !== "none")) return;
      let live = true;
      backend.backupPrompt(viewer).then(
        (prompt) => live && setResult({ user: viewer.userId, prompt }),
        () => live && setResult({ user: viewer.userId, prompt: "none" }),
      );
      return () => {
        live = false;
      };
    }, [viewer, ready]),
  );
  const done = useCallback(() => setResult({ user: viewer.userId, prompt: "none" }), [viewer.userId]);
  return { prompt: shown ?? "checking", done };
}
