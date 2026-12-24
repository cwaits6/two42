import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert } from "react-native";

import type { CancelAction, CancelSubject } from "@/data/cancelledEvents";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { cancelCopy, removeCopy, restoreCopy, type CancelCopy } from "@/shared/cancelled";
import { DONE_NOT_ALL_TOLD, type Tell } from "@/shared/tell";

import { curly } from "./curly";
import { publishEventChange } from "./eventChanges";
import { useTellSheet } from "./TellSheet";

export type CancelAsk = (action: CancelAction, subject: CancelSubject, day: string) => void;

function copyFor(action: CancelAction, { target }: CancelSubject, day: string): CancelCopy {
  if (action === "cancel") return cancelCopy(target, day);
  return action === "restore" ? restoreCopy(target) : removeCopy(target);
}

const tellQuestion = (action: "cancel" | "restore", { eventId, date, target }: CancelSubject) => ({
  action,
  eventId,
  date: target === "date" ? date : null,
});

/** Asks for a cancel, a restore or a removal, runs it, and says how it ended once `reread` shows the page as it is now. */
export function useCancelAction(viewer: Viewer, reread: () => Promise<void>) {
  const [running, setRunning] = useState<{ action: CancelAction; line: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const tellSheet = useTellSheet(viewer);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Null once it is done, or why it wasn't. */
  async function run(action: CancelAction, subject: CancelSubject, copy: CancelCopy, tell: Tell | null): Promise<string | null> {
    setDone(null);
    setRunning({ action, line: copy.saving });
    const question = action === "remove" ? null : tellQuestion(action, subject);
    const result = tell && question ? await backend.actAndTell(viewer, question, tell, copy.failed) : await backend.changeCancelled(viewer, action, subject);
    // A refusal means the page is out of date, so it is read again after either ending.
    await reread();
    publishEventChange("marked");
    if (!mounted.current) return null;
    setRunning(null);
    if (!result.ok) return result.message;
    const line = "missed" in result && result.missed ? curly(DONE_NOT_ALL_TOLD) : copy.done;
    setDone(line);
    AccessibilityInfo.announceForAccessibility(line);
    return null;
  }

  const ask: CancelAsk = (action, subject, day) => {
    const copy = copyFor(action, subject, day);
    if (action !== "remove") {
      tellSheet.ask({
        title: copy.title,
        text: copy.text,
        question: tellQuestion(action, subject),
        confirm: copy.confirm,
        running: copy.saving,
        destructive: action === "cancel",
        keep: copy.keep,
        async run(tell) {
          const failure = await run(action, subject, copy, tell);
          return failure ? { failure } : { after: () => {} };
        },
      });
      return;
    }
    const remove = async () => {
      const failure = await run(action, subject, copy, null);
      if (failure) Alert.alert(copy.failed.split(". ")[0], failure === copy.failed ? "Try again." : failure);
    };
    Alert.alert(copy.title, copy.text, [
      { text: copy.keep, style: "cancel" },
      { text: copy.confirm, style: "destructive", onPress: () => void remove() },
    ]);
  };

  return { ask, running, done, sheet: tellSheet.sheet };
}
