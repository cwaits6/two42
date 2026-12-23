import { useState } from "react";
import type { useRsvp } from "@/components/events/useRsvp";
import { useStored } from "@/components/events/useStored";
import {
  asksSomething,
  detailsArgs,
  detailsErrors,
  detailsRefusal,
  draftOf,
  hasErrors,
  hasOwnWords,
  NO_ERRORS,
  othersAsked,
  savedOnce,
  savedOnceCleared,
  type AnswerAsks,
  type DetailsDraft,
  type SavedDetails,
} from "@/lib/events/answerDetails";
import {
  askedCounts,
  countArgs,
  countErrors,
  countRefusal,
  goingOnceSaved,
  NO_HEAD_COUNT_SETTINGS,
  settledCounts,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import type { HeldStatuses } from "@/lib/events/householdReply";
import { replyRules, type DateSpots } from "@/lib/events/spots";
import type { RsvpStatus } from "@/lib/types";

interface UseAnswerDraftArgs {
  rsvp: ReturnType<typeof useRsvp>;
  userId: string;
  settings: HeadCountSettings;
  asks: AnswerAsks;
  /** The household's set as the page read it. */
  savedCounts: AnswerCounts;
  /** What the viewer said, as the page read it. */
  savedDetails: SavedDetails;
  /** Their Supper club food note, for food needs never saved here. */
  prefill: string | null;
  /** Who in the household counts as a kid. */
  kidIds: readonly string[];
  /** The household's answers for every date. */
  everyDate: HeldStatuses;
  /** Opened by a quick Going: it is picked for the member alone, and nothing is asked about others. */
  goingPicked: boolean;
  /** Opened for others in the household: the block starts unfolded, and one tap still saves. */
  startUnfolded: boolean;
  spots: DateSpots;
}

/**
 * An answer picked but not saved. When the event asks for something, or the
 * card was opened again, a tap only picks and `save` stores it; tapping the
 * saved answer still clears it at once. Otherwise one tap saves.
 */
export function useAnswerDraft({
  rsvp,
  userId,
  settings,
  asks,
  savedCounts,
  savedDetails,
  prefill,
  kidIds,
  everyDate,
  goingPicked,
  startUnfolded,
  spots,
}: UseAnswerDraftArgs) {
  const { statuses, chosenIds, shown } = rsvp;
  const [quick, setQuick] = useState(goingPicked && statuses[userId] !== "yes");
  const [picked, setPicked] = useState<RsvpStatus | null>(quick ? "yes" : null);
  const [edited, setEdited] = useState<AnswerCounts | null>(null);
  const [editedDetails, setEditedDetails] = useState<DetailsDraft | null>(null);
  const [errorsShown, setErrorsShown] = useState(false);
  // Null follows what the member has saved: open until there is something.
  const [open, setOpen] = useState<boolean | null>(quick ? true : null);
  const [unfolded, setUnfolded] = useState(startUnfolded);
  const [savedHere, setStored] = useStored(savedCounts);
  // On a date with a limit someone just added may be waiting, which lowers the
  // childcare stored, so once the re-read ends it wins even when it says what it said before.
  const stored = spots.limited && !rsvp.saving ? savedCounts : savedHere;
  const [storedDetails, setStoredDetails] = useStored(savedDetails);

  const on = asksSomething(settings, asks) || open === true;
  // A quick Going leaves the counts to the event's page, so it asks for none and sends none.
  const asked = quick ? NO_HEAD_COUNT_SETTINGS : settings;

  const rules = replyRules(spots, userId, chosenIds, shown);
  // Choosing other people can turn off the answer picked for the ones before.
  const status = picked && !rules.off.includes(picked) ? picked : shown;
  /** Who an answer is stored for: past the reply-by date a host's covers only them. */
  const idsFor = (next: RsvpStatus | null) =>
    rules.hostOnly && (next === "yes" || next === "maybe") ? [userId] : chosenIds;
  const answering = idsFor(status);
  // Past the reply-by date only the saver's own food needs and choices change.
  const describing = spots.closed ? answering.filter((id) => id === userId) : answering;
  const answered = Object.values(statuses).some(Boolean);
  const ownSaved = !!statuses[userId] || hasOwnWords(storedDetails);
  // Not while a save is under way: its answer shows before it lands, and may be put back.
  const folded = answered && !rsvp.saving && !unfolded && !(open ?? !ownSaved);
  const saved = shownCounts(stored, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = edited ?? saved;
  const details = editedDetails ?? draftOf(storedDetails, userId, prefill);
  const kidsGoing = goingOnceSaved(statuses, kidIds, answering, status).kids;
  const errors = status === "yes" ? countErrors(counts, saved, asked, kidsGoing) : {};
  const othersComing = status === "yes" ? othersAsked(asked, counts) : null;
  const wrong = status === "yes" ? detailsErrors(details, asks.questions, describing, userId, othersComing) : NO_ERRORS;

  const refusal = (code: string | undefined) => detailsRefusal(code) ?? countRefusal(code, asked);

  const settle = () => {
    setUnfolded(false);
    setPicked(null);
    setEdited(null);
    setEditedDetails(null);
    setErrorsShown(false);
  };

  const clear = async () => {
    if (!(await rsvp.save(null))) return;
    settle();
    setOpen(null);
    // What the date says for them now is read again with the page.
    if (chosenIds.some((id) => everyDate[id])) return;
    const after = goingOnceSaved(statuses, kidIds, chosenIds, null);
    const anyone = Object.entries(statuses).some(([id, held]) => held && !chosenIds.includes(id));
    setStored(settledCounts(stored, after.going, after.kids));
    setStoredDetails(savedOnceCleared(storedDetails, chosenIds, userId, { anyone, going: after.going > 0 }));
  };

  /** True once a tap stored an answer, rather than picked or cleared one. */
  const choose = async (tapped: RsvpStatus): Promise<boolean> => {
    if (rsvp.saving || chosenIds.length === 0) return false;
    if (!on && tapped !== shown) {
      const saved = await rsvp.choose(tapped, idsFor(tapped));
      if (saved) {
        settle();
        // Also after an answer only for others, so the note is one tap away.
        setOpen(false);
      }
      return saved;
    }
    rsvp.clearError();
    setErrorsShown(false);
    if (tapped !== status) setPicked(tapped === shown ? null : tapped);
    else if (picked) setPicked(null);
    else await clear();
    return false;
  };

  /**
   * Saves an emailed link's answer for the member alone, whoever is chosen. Theirs
   * already, or one the date no longer takes, changes nothing: `choose` would clear it.
   */
  const answerFromLink = async (next: RsvpStatus): Promise<void> => {
    const own = statuses[userId] ?? null;
    if (own === next || replyRules(spots, userId, [userId], own).off.includes(next)) return;
    if (await rsvp.save(next, undefined, refusal, undefined, [userId])) {
      settle();
      setOpen(false);
    } else {
      // A folded block has nowhere to show the error.
      setUnfolded(true);
    }
  };

  const save = async (): Promise<boolean> => {
    if (!status || errors.others || errors.childcare) return false;
    if (hasErrors(wrong)) {
      setErrorsShown(true);
      return false;
    }
    const args = status === "yes" ? countArgs(counts, asked) : undefined;
    if (!(await rsvp.save(status, args, refusal, detailsArgs(details, asks, describing, othersComing), answering))) return false;
    const after = goingOnceSaved(statuses, kidIds, answering, status);
    setStored(settledCounts(status === "yes" ? { ...stored, ...askedCounts(counts, asked) } : stored, after.going, after.kids));
    const next = savedOnce(storedDetails, details, asks, describing, userId, othersComing);
    setStoredDetails(after.going > 0 ? next : { ...next, others: {} });
    settle();
    setQuick(false);
    setOpen(false);
    return true;
  };

  return {
    /** Whether an answer waits for `save`. */
    on,
    /** The answer shown as chosen, saved or not. */
    status,
    rules,
    /** Whose food needs and choices the fields ask for. */
    describing,
    folded,
    /** Whether the fields show: once an answer is picked, and for someone back for words they wrote without one. */
    fieldsOpen: on && !folded && chosenIds.length > 0 && (!!status || (open === true && hasOwnWords(storedDetails))),
    /** What this form asks with Going. */
    settings: asked,
    /** The saved counts, as they count now. */
    saved,
    counts,
    kidsGoing,
    errors,
    details,
    othersComing,
    /** Food needs were filled in from Supper club, not saved here before. */
    prefilled: storedDetails.foodNeeds === null && !!prefill,
    /** The required questions left empty, once Save was pressed. */
    missing: errorsShown ? wrong.missing : [],
    othersErrors: errorsShown ? wrong.others : {},
    choose,
    answerFromLink,
    setCounts: (next: AnswerCounts) => {
      rsvp.clearError();
      setErrorsShown(false);
      setEdited(next);
    },
    setDetails: (next: DetailsDraft) => {
      rsvp.clearError();
      setEditedDetails(next);
    },
    save,
    /** Drops what was picked or typed and not saved. */
    drop: () => {
      settle();
      setQuick(false);
      setOpen((was) => (was && answered ? false : null));
    },
    reopen: () => {
      // Someone with no answer of their own starts from themselves, not from who they last answered for.
      if (!statuses[userId]) rsvp.chooseOnlySelf();
      setOpen(true);
    },
  };
}
