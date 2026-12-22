import { useState } from "react";
import type { useRsvp } from "@/components/events/useRsvp";
import {
  askedCounts,
  asksWithGoing,
  countArgs,
  countErrors,
  countRefusal,
  goingOnceSaved,
  settledCounts,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import type { RsvpStatus } from "@/lib/types";

interface UseAnswerDraftArgs {
  rsvp: ReturnType<typeof useRsvp>;
  userId: string;
  settings: HeadCountSettings;
  /** The household's set as the page read it. */
  savedCounts: AnswerCounts;
  /** Who in the household counts as a kid. */
  kidIds: readonly string[];
}

/**
 * An answer picked but not saved, for an event that asks for something with
 * Going: a tap opens the fields and only `save` stores it. Tapping the saved
 * answer still clears it at once. Off, taps go straight to `rsvp.choose`.
 */
export function useAnswerDraft({ rsvp, userId, settings, savedCounts, kidIds }: UseAnswerDraftArgs) {
  const on = asksWithGoing(settings);
  const [picked, setPicked] = useState<RsvpStatus | null>(null);
  const [edited, setEdited] = useState<AnswerCounts | null>(null);
  // Null follows the member's own answer: open until they have one.
  const [open, setOpen] = useState<boolean | null>(null);

  const readContent = JSON.stringify(savedCounts);
  const [heldContent, setHeldContent] = useState(readContent);
  const [stored, setStored] = useState(savedCounts);
  if (heldContent !== readContent) {
    setHeldContent(readContent);
    setStored(savedCounts);
  }

  const { statuses, chosenIds, shown } = rsvp;
  const status = picked ?? shown;
  const answered = Object.values(statuses).some(Boolean);
  // Not while a save is under way: its answer shows before it lands, and may be put back.
  const folded = on && answered && !rsvp.saving && !(open ?? !statuses[userId]);
  const saved = shownCounts(stored, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = edited ?? saved;
  const kidsGoing = goingOnceSaved(statuses, kidIds, chosenIds, status).kids;
  const errors = status === "yes" ? countErrors(counts, saved, settings, kidsGoing) : {};

  const store = async (next: RsvpStatus | null) => {
    const args = next === "yes" ? countArgs(counts, settings) : undefined;
    if (!(await rsvp.save(next, args, (code) => countRefusal(code, settings)))) return false;
    const after = goingOnceSaved(statuses, kidIds, chosenIds, next);
    setStored(settledCounts(next === "yes" ? { ...stored, ...askedCounts(counts, settings) } : stored, after.going, after.kids));
    setPicked(null);
    setEdited(null);
    return true;
  };

  const choose = async (tapped: RsvpStatus) => {
    if (!on) return rsvp.choose(tapped);
    if (rsvp.saving || chosenIds.length === 0) return;
    rsvp.clearError();
    if (tapped !== status) setPicked(tapped === shown ? null : tapped);
    else if (picked) setPicked(null);
    else if (await store(null)) setOpen(null);
  };

  const save = async (): Promise<boolean> => {
    if (!status || errors.others || errors.childcare) return false;
    const done = await store(status);
    if (done) setOpen(false);
    return done;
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
    kidsGoing,
    errors,
    choose,
    setCounts: (next: AnswerCounts) => {
      rsvp.clearError();
      setEdited(next);
    },
    save,
    reopen: () => setOpen(true),
  };
}
