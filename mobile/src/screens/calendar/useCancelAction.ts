import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert } from "react-native";

import type { CancelAction, CancelSubject } from "@/data/cancelledEvents";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { cancelCopy, removeCopy, restoreCopy, type CancelCopy } from "@/shared/cancelled";

import { publishEventChange } from "./eventChanges";

export type CancelAsk = (action: CancelAction, subject: CancelSubject, day: string) => void;

function copyFor(action: CancelAction, { target }: CancelSubject, day: string): CancelCopy {
  if (action === "cancel") return cancelCopy(target, day);
  return action === "restore" ? restoreCopy(target) : removeCopy(target);
}

/** Asks for a cancel, a restore or a removal, runs it, and says how it ended once `reread` shows the page as it is now. */
export function useCancelAction(viewer: Viewer, reread: () => Promise<void>) {
  const [running, setRunning] = useState<{ action: CancelAction; line: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function run(action: CancelAction, subject: CancelSubject, copy: CancelCopy) {
    setDone(null);
    setRunning({ action, line: copy.saving });
    const result = await backend.changeCancelled(viewer, action, subject);
    // A refusal means the page is out of date, so it is read again after either ending.
    await reread();
    publishEventChange("marked");
    if (!mounted.current) return;
    setRunning(null);
    if (!result.ok) {
      Alert.alert(copy.failed.split(". ")[0], result.message === copy.failed ? "Try again." : result.message);
      return;
    }
    setDone(copy.done);
    AccessibilityInfo.announceForAccessibility(copy.done);
  }

  const ask: CancelAsk = (action, subject, day) => {
    const copy = copyFor(action, subject, day);
    Alert.alert(copy.title, copy.text, [
      { text: copy.keep, style: "cancel" },
      { text: copy.confirm, style: action === "restore" ? "default" : "destructive", onPress: () => void run(action, subject, copy) },
    ]);
  };

  return { ask, running, done };
}
