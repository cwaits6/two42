import { useCallback, useEffect, useState } from "react";

import type { BackupPrompt } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";

/**
 * What Messages shows before the list, once this phone is set up: `checking`
 * until it is known. A failed read shows the list; the next open asks again.
 */
export function useBackupPrompt(viewer: Viewer, ready: boolean): { prompt: BackupPrompt | "checking"; done: () => void } {
  const [result, setResult] = useState<{ user: string; prompt: BackupPrompt } | null>(null);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    backend.backupPrompt(viewer).then(
      (prompt) => live && setResult({ user: viewer.userId, prompt }),
      () => live && setResult({ user: viewer.userId, prompt: "none" }),
    );
    return () => {
      live = false;
    };
  }, [viewer, ready]);
  const done = useCallback(() => setResult({ user: viewer.userId, prompt: "none" }), [viewer.userId]);
  return { prompt: result?.user === viewer.userId ? result.prompt : "checking", done };
}
