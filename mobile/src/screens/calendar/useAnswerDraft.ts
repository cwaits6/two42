import { useState } from "react";

import type { AnswerForm } from "@/data/eventDetails";
import type { ReplySummary, RsvpStatus } from "@/data/types";
import {
  asksSomething,
  detailsArgs,
  detailsErrors,
  draftOf,
  hasErrors,
  hasOwnWords,
  NO_ASKS,
  NO_DETAILS,
  NO_ERRORS,
  othersAsked,
  savedOnce,
  type DetailsDraft,
  type SavedDetails,
} from "@/shared/answerDetails";
import {
  countErrors,
  goingOnceSaved,
  NO_COUNTS,
  NO_HEAD_COUNT_SETTINGS,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/shared/headCounts";
import { nextStatus, shownStatus } from "@/shared/householdReply";

import { replyRules, type DateSpots } from "@/shared/spots";

import { heldStatuses, kidsOf } from "./householdReplies";

/** An answer's form as it is saved, and what the member has saved once it is. */
export type SavedForm = AnswerForm & { own: SavedDetails };

/** Saves an answer for `ids`, the people chosen or the ones it may still be for, and says whether it was saved. */
export type SaveAnswer = (ids: readonly string[], next: RsvpStatus | null, tapped: RsvpStatus, form?: SavedForm) => Promise<boolean>;

/**
 * An answer picked but not saved. When the event asks for something, or the
 * card was opened again, a tap only picks and `save` stores it; tapping the
 * saved answer still clears it at once. Otherwise every tap saves.
 */
export function useAnswerDraft({
  settings,
  replies,
  viewerId,
  chosenIds,
  saving,
  goingPicked,
  startUnfolded,
  spots,
  onSave,
  onChooseOnlySelf,
}: {
  settings: HeadCountSettings;
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  saving: boolean;
  /** Opened by a quick Going: it is picked for the member alone, and nothing is asked about others. */
  goingPicked: boolean;
  /** Opened for others in the household: the block starts unfolded, and one tap still saves. */
  startUnfolded: boolean;
  spots: DateSpots;
  onSave: SaveAnswer;
  onChooseOnlySelf: () => void;
}) {
  const { asks, own, prefill } = replies.details ?? { asks: NO_ASKS, own: NO_DETAILS, prefill: null };
  const [quick, setQuick] = useState(goingPicked && replies.mine !== "yes");
  const [picked, setPicked] = useState<RsvpStatus | null>(quick ? "yes" : null);
  const [edited, setEdited] = useState<AnswerCounts | null>(null);
  const [editedDetails, setEditedDetails] = useState<DetailsDraft | null>(null);
  const [errorsShown, setErrorsShown] = useState(false);
  // Null follows what the member has saved: open until there is something.
  const [open, setOpen] = useState<boolean | null>(quick ? true : null);
  const [unfolded, setUnfolded] = useState(startUnfolded);

  const on = asksSomething(settings, asks) || open === true;
  // A quick Going leaves the counts to the event's own form, so it asks for none and sends none.
  const asked = quick ? NO_HEAD_COUNT_SETTINGS : settings;

  const statuses = heldStatuses(replies, viewerId);
  const kidIds = kidsOf(replies);
  const shown = shownStatus(statuses, chosenIds);
  const rules = replyRules(spots, viewerId, chosenIds, shown);
  // Choosing other people can turn off the answer picked for the ones before.
  const status = picked && !rules.off.includes(picked) ? picked : shown;
  /** Who an answer is stored for: past the reply-by date a host's covers only them. */
  const idsFor = (next: RsvpStatus | null) => (rules.hostOnly && (next === "yes" || next === "maybe") ? [viewerId] : chosenIds);
  const answering = idsFor(status);
  // Past the reply-by date only the saver's own food needs and choices change.
  const describing = spots.closed ? answering.filter((id) => id === viewerId) : answering;
  const answered = Object.values(statuses).some(Boolean);
  const ownSaved = !!replies.mine || hasOwnWords(own);
  // Not while a save is under way: it may be refused, and the fields hold what was typed.
  const folded = answered && !saving && !unfolded && !(open ?? !ownSaved);
  const saved = shownCounts(replies.headCounts?.own ?? NO_COUNTS, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = edited ?? saved;
  const details = editedDetails ?? draftOf(own, viewerId, prefill);
  const errors =
    status === "yes" ? countErrors(counts, saved, asked, goingOnceSaved(statuses, kidIds, answering, status).kids) : {};
  const othersComing = status === "yes" ? othersAsked(asked, counts) : null;
  const wrong = status === "yes" ? detailsErrors(details, asks.questions, describing, viewerId, othersComing) : NO_ERRORS;

  const settle = () => {
    setUnfolded(false);
    setPicked(null);
    setEdited(null);
    setEditedDetails(null);
    setErrorsShown(false);
  };

  const choose = async (tapped: RsvpStatus) => {
    if (saving || chosenIds.length === 0) return;
    if (!on && tapped !== shown) {
      const next = nextStatus(shown, tapped);
      if (!(await onSave(idsFor(next), next, tapped))) return;
      settle();
      // Also after an answer only for others, so the note is one tap away.
      setOpen(false);
      return;
    }
    setErrorsShown(false);
    if (tapped !== status) setPicked(tapped === shown ? null : tapped);
    else if (picked) setPicked(null);
    else if (await onSave(chosenIds, null, tapped)) {
      settle();
      setOpen(null);
    }
  };

  /**
   * Saves an emailed link's answer for the member alone, whoever is chosen. Theirs
   * already, or one the date no longer takes, changes nothing: `choose` would clear it.
   * `overSave` saves it even when it looks like theirs, since a save ahead of it may change that.
   */
  const answerFromLink = async (next: RsvpStatus, overSave: boolean) => {
    const mine = statuses[viewerId] ?? null;
    if ((mine === next && !overSave) || replyRules(spots, viewerId, [viewerId], mine).off.includes(next)) return;
    if (!(await onSave([viewerId], next, next))) return;
    settle();
    setOpen(false);
  };

  const save = async () => {
    if (saving || !status || errors.others || errors.childcare) return;
    if (hasErrors(wrong)) return setErrorsShown(true);
    const form: SavedForm = {
      ...(status === "yes" && !quick ? { counts } : {}),
      details: detailsArgs(details, asks, describing, othersComing),
      own: savedOnce(own, details, asks, describing, viewerId, othersComing),
    };
    if (!(await onSave(answering, status, status, form))) return;
    settle();
    setQuick(false);
    setOpen(false);
  };

  return {
    /** The answer shown as chosen, saved or not. */
    status,
    rules,
    /** Whose food needs and choices the fields ask for. */
    describing,
    folded,
    /**
     * Whether the fields show: once an answer is picked, and for someone back for words they wrote without
     * one. A pick keeps them when a new read asks for nothing any more, since only their Save stores it.
     */
    fieldsOpen: (on || picked !== null) && !folded && chosenIds.length > 0 && (!!status || (open === true && hasOwnWords(own))),
    asks,
    /** What this form asks with Going. */
    settings: asked,
    /** The saved counts, as they count now. */
    saved,
    counts,
    errors,
    details,
    othersComing,
    /** Food needs were filled in from Supper club, not saved here before. */
    prefilled: own.foodNeeds === null && !!prefill,
    /** The required questions left empty, once Save was pressed. */
    missing: errorsShown ? wrong.missing : [],
    othersErrors: errorsShown ? wrong.others : {},
    choose,
    answerFromLink,
    setCounts: (next: AnswerCounts) => {
      setErrorsShown(false);
      setEdited(next);
    },
    setDetails: setEditedDetails,
    save,
    /** Drops what was picked or typed and not saved. */
    drop: () => {
      settle();
      setQuick(false);
      setOpen((was) => (was && answered ? false : null));
    },
    reopen: () => {
      // Someone with no answer of their own starts from themselves, not from who they last answered for.
      if (!replies.mine) onChooseOnlySelf();
      setOpen(true);
    },
  };
}
