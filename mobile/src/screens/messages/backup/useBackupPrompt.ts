import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";

import type { BackupPrompt } from "@/data/messages/types";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";

// Who had nothing to be offered at the last look since the app started, so the list doesn't wait to know again.
let nothingFor: string | null = null;
pageMemory.alsoClear(() => {
  nothingFor = null;
});

type Shown = Exclude<BackupPrompt, "unknown">;

/**
 * What Messages shows before the list, once this phone is set up: `checking`
 * until it is known. Read each time Messages comes into view, since Settings
 * may have turned backup on or restored it meanwhile: a page already showing
 * stays when the read fails, and while the person is in the middle of it
 * (`hold`). A dismissed offer stays dismissed, since the phone's record decides.
 */
export function useBackupPrompt(
  viewer: Viewer,
  ready: boolean,
): { prompt: Shown | "checking"; done: () => void; hold: (held: boolean) => void } {
  const [result, setResult] = useState<{ user: string; prompt: Shown } | null>(() =>
    nothingFor === null ? null : { user: nothingFor, prompt: "none" },
  );
  const shown = result?.user === viewer.userId ? result.prompt : null;
  const held = useRef(false);
  // Counts what the person did, so a read that began before it can't undo it.
  const acted = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (!ready || held.current) return;
      let live = true;
      const before = acted.current;
      const show = (prompt: BackupPrompt) => {
        if (!live || acted.current !== before) return;
        if (prompt !== "unknown") nothingFor = prompt === "none" ? viewer.userId : null;
        setResult((last) => {
          if (prompt !== "unknown") return { user: viewer.userId, prompt };
          return last?.user === viewer.userId ? last : { user: viewer.userId, prompt: "none" };
        });
      };
      backend.backupPrompt(viewer).then(show, () => show("unknown"));
      return () => {
        live = false;
      };
    }, [viewer, ready]),
  );
  const hold = useCallback((now: boolean) => {
    if (now) acted.current += 1;
    held.current = now;
  }, []);
  const done = useCallback(() => {
    acted.current += 1;
    setResult({ user: viewer.userId, prompt: "none" });
  }, [viewer.userId]);
  return { prompt: shown ?? "checking", done, hold };
}
