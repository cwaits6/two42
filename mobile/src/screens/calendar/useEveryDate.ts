import { useState } from "react";

import type { AnswerForm } from "@/data/eventDetails";
import type { ReplySummary } from "@/data/types";
import {
  asksSomething,
  detailsArgs,
  detailsErrors,
  draftOf,
  hasErrors,
  NO_ASKS,
  NO_DETAILS,
  othersAsked,
  type DetailsDraft,
} from "@/shared/answerDetails";
import type { EveryDateStatus } from "@/shared/everyDate";
import {
  countErrors,
  goingOnceSaved,
  NO_COUNTS,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/shared/headCounts";
import { shownStatus } from "@/shared/householdReply";

import type { FieldsForm } from "./AnswerFields";
import { kidsOf } from "./householdReplies";

/** Saves an answer for every date for `ids`, and returns the lines of the dates that kept their counts; null when it wasn't saved. */
export type SaveEveryDate = (
  ids: readonly string[],
  next: EveryDateStatus | null,
  tapped: EveryDateStatus,
  form?: AnswerForm,
) => Promise<readonly string[] | null>;

/**
 * The household's answer for every date of a repeating event. When it asks for
 * anything, Going to every date only picks it and opens the fields; anything
 * else saves at once, and the choice shown as selected clears.
 */
export function useEveryDate({
  settings,
  replies,
  viewerId,
  chosenIds,
  saving,
  startPicked,
  onSave,
}: {
  settings: HeadCountSettings;
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  saving: boolean;
  /** Opened from List: Going to every date is picked, and nothing is saved. */
  startPicked: boolean;
  onSave: SaveEveryDate;
}) {
  const { asks } = replies.details ?? { asks: NO_ASKS };
  const { statuses, counts: savedCounts, details: savedDetails, prefill } = replies.everyDate ?? {
    statuses: {},
    counts: NO_COUNTS,
    details: NO_DETAILS,
    prefill: null,
  };
  const opensFields = asksSomething(settings, asks);
  const [picked, setPicked] = useState(startPicked && opensFields && statuses[viewerId] !== "yes");
  const [editedCounts, setEditedCounts] = useState<AnswerCounts | null>(null);
  const [editedDetails, setEditedDetails] = useState<DetailsDraft | null>(null);
  const [errorsShown, setErrorsShown] = useState(false);
  const [refusedLines, setRefusedLines] = useState<readonly string[]>([]);

  const kidIds = kidsOf(replies);
  const saved = shownStatus(statuses, chosenIds) as EveryDateStatus | null;
  const stored = shownCounts(savedCounts, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = editedCounts ?? stored;
  const details = editedDetails ?? draftOf(savedDetails, viewerId, prefill);
  const errors = countErrors(counts, stored, settings, goingOnceSaved(statuses, kidIds, chosenIds, "yes").kids);
  const othersComing = othersAsked(settings, counts);
  const wrong = detailsErrors(details, asks.questions, chosenIds, viewerId, othersComing);

  const close = () => {
    setPicked(false);
    setEditedCounts(null);
    setEditedDetails(null);
    setErrorsShown(false);
  };

  const write = async (next: EveryDateStatus | null, tapped: EveryDateStatus, form?: AnswerForm): Promise<boolean> => {
    setRefusedLines([]);
    const lines = await onSave(chosenIds, next, tapped, form);
    if (lines) setRefusedLines(lines);
    return !!lines;
  };

  const choose = async (tapped: EveryDateStatus) => {
    if (saving || chosenIds.length === 0) return;
    setRefusedLines([]);
    if (picked) {
      close();
      // Can't go over an unsaved Going saves, unless it is what is saved.
      if (tapped === "no" && saved !== "no") await write("no", tapped);
    } else if (tapped === saved) await write(null, tapped);
    else if (tapped === "yes" && opensFields) setPicked(true);
    else await write(tapped, tapped);
  };

  const save = async () => {
    if (saving || errors.others || errors.childcare) return;
    if (hasErrors(wrong)) return setErrorsShown(true);
    if (await write("yes", "yes", { counts, details: detailsArgs(details, asks, chosenIds, othersComing) })) close();
  };

  const form: FieldsForm = {
    asks,
    settings,
    counts,
    errors,
    setCounts: (next) => {
      setErrorsShown(false);
      setEditedCounts(next);
    },
    details,
    setDetails: setEditedDetails,
    describing: chosenIds,
    othersComing,
    prefilled: savedDetails.foodNeeds === null && !!prefill,
    missing: errorsShown ? wrong.missing : [],
    othersErrors: errorsShown ? wrong.others : {},
  };

  return {
    statuses,
    /** The choice shown as selected, saved or only picked. */
    shown: picked ? ("yes" as const) : saved,
    fieldsOpen: picked && chosenIds.length > 0,
    form,
    refusedLines,
    choose,
    save,
    close,
  };
}
