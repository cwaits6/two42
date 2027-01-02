import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

import type { CancelAction, CancelSubject } from "@/data/cancelledEvents";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import { cancelCopy, removeCopy, restoreCopy, type CancelCopy } from "@/shared/cancelled";
import { DONE_NOT_ALL_TOLD, type Tell } from "@/shared/tell";
import { showDialog } from "@/ui/dialog";
import { readOut } from "@/ui/readOut";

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

  /** Why it wasn't done, or once it is, whether some people weren't told. */
  async function run(action: CancelAction, subject: CancelSubject, copy: CancelCopy, tell: Tell | null): Promise<{ failure: string } | { missed: boolean }> {
    setDone(null);
    setRunning({ action, line: copy.saving });
    const question = action === "remove" ? null : tellQuestion(action, subject);
    const result = tell && question ? await backend.actAndTell(viewer, question, tell, copy.failed) : await backend.changeCancelled(viewer, action, subject);
    // A refusal means the page is out of date, so it is read again after either ending.
    await reread();
    publishEventChange("marked");
    if (!result.ok) {
      if (mounted.current) setRunning(null);
      return { failure: result.message };
    }
    const missed = "missed" in result && result.missed === true;
    if (mounted.current) {
      setRunning(null);
      setDone(copy.done);
      if (missed) return { missed };
      // TalkBack drops words said while the sheet or the dialog that asked is still closing.
      if (Platform.OS === "android") readOut(copy.done);
      else AccessibilityInfo.announceForAccessibility(copy.done);
    }
    return { missed };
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
          const end = await run(action, subject, copy, tell);
          if ("failure" in end) return end;
          return { after: () => (end.missed ? showDialog(curly(DONE_NOT_ALL_TOLD)) : undefined) };
        },
      });
      return;
    }
    const remove = async () => {
      const end = await run(action, subject, copy, null);
      if (mounted.current && "failure" in end) showDialog(copy.failed.split(". ")[0], end.failure === copy.failed ? "Try again." : end.failure);
    };
    showDialog(copy.title, copy.text, [
      { text: copy.keep, style: "cancel" },
      { text: copy.confirm, style: "destructive", onPress: () => void remove() },
    ]);
  };

  return { ask, running, done, sheet: tellSheet.sheet };
}
