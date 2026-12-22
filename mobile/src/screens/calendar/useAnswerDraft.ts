import { useState } from "react";

import type { ReplySummary, RsvpStatus } from "@/data/types";
import {
  asksWithGoing,
  countErrors,
  goingOnceSaved,
  NO_COUNTS,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/shared/headCounts";
import { nextStatus, shownStatus } from "@/shared/householdReply";

import { heldStatuses, kidsOf } from "./householdReplies";

/** Saves an answer for the people chosen, and says whether it was saved. */
export type SaveAnswer = (next: RsvpStatus | null, tapped: RsvpStatus, counts?: AnswerCounts) => Promise<boolean>;

/**
 * An answer picked but not saved, for an event that asks for something with
 * Going: a tap opens the fields and only `save` stores it. Tapping the saved
 * answer still clears it at once. Off, every tap saves.
 */
export function useAnswerDraft({
  settings,
  replies,
  viewerId,
  chosenIds,
  saving,
  onSave,
}: {
  settings: HeadCountSettings;
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  saving: boolean;
  onSave: SaveAnswer;
}) {
  const on = asksWithGoing(settings);
  const [picked, setPicked] = useState<RsvpStatus | null>(null);
  const [edited, setEdited] = useState<AnswerCounts | null>(null);
  // Null follows the member's own answer: open until they have one.
  const [open, setOpen] = useState<boolean | null>(null);

  const statuses = heldStatuses(replies, viewerId);
  const kidIds = kidsOf(replies);
  const shown = shownStatus(statuses, chosenIds);
  const status = picked ?? shown;
  const answered = Object.values(statuses).some(Boolean);
  // Not while a save is under way: it may be refused, and the fields hold what was typed.
  const folded = on && answered && !saving && !(open ?? !replies.mine);
  const saved = shownCounts(replies.headCounts?.own ?? NO_COUNTS, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = edited ?? saved;
  const errors =
    status === "yes" ? countErrors(counts, saved, settings, goingOnceSaved(statuses, kidIds, chosenIds, status).kids) : {};

  const store = async (next: RsvpStatus | null, tapped: RsvpStatus) => {
    if (!(await onSave(next, tapped, on && next === "yes" ? counts : undefined))) return false;
    setPicked(null);
    setEdited(null);
    return true;
  };

  const choose = async (tapped: RsvpStatus) => {
    if (saving || chosenIds.length === 0) return;
    if (!on) await onSave(nextStatus(shown, tapped), tapped);
    else if (tapped !== status) setPicked(tapped === shown ? null : tapped);
    else if (picked) setPicked(null);
    else if (await store(null, tapped)) setOpen(null);
  };

  const save = async () => {
    if (saving || !status || errors.others || errors.childcare) return;
    if (await store(status, status)) setOpen(false);
  };

  return {
    /** Whether the event asks for anything, so an answer waits for `save`. */
    on,
    /** The answer shown as chosen, saved or not. */
    status,
    folded,
    /** The saved counts, as they count now. */
    saved,
    counts,
    errors,
    choose,
    setCounts: setEdited,
    save,
    reopen: () => setOpen(true),
  };
}
