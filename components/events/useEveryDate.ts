import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AnswerForm } from "@/components/events/AnswerFields";
import { RSVP_SAVE_FAILED } from "@/components/events/useRsvp";
import { useStored } from "@/components/events/useStored";
import {
  asksSomething,
  detailsErrors,
  detailsRefusal,
  draftOf,
  hasErrors,
  NO_ASKS,
  NO_DETAILS,
  othersAsked,
  type AnswerAsks,
  type DetailsDraft,
  type SavedDetails,
} from "@/lib/events/answerDetails";
import { everyDateArgs, refusedDateLine, type EveryDateStatus, type RefusedDate } from "@/lib/events/everyDate";
import { spotsRefusal } from "@/lib/events/spots";
import {
  countErrors,
  countRefusal,
  goingOnceSaved,
  NO_COUNTS,
  NO_HEAD_COUNT_SETTINGS,
  shownCounts,
  type AnswerCounts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import { shownStatus, type HeldStatuses } from "@/lib/events/householdReply";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/client";
import { formatInZone } from "@/lib/time/zone";

interface UseEveryDateArgs {
  /** The event's root row, never a date edited on its own. */
  eventId: string;
  userId: string;
  /** The household's answers for every date, as the page read them. */
  read: HeldStatuses;
  chosenIds: readonly string[];
  /** The church's zone, for the dates that keep their counts. */
  timeZone?: string;
  settings?: HeadCountSettings;
  asks?: AnswerAsks;
  /** The household's counts and the viewer's own words for every date, as the page read them. */
  savedCounts?: AnswerCounts;
  savedDetails?: SavedDetails;
  /** Their Supper club food note, for food needs never saved for every date. */
  prefill?: string | null;
  kidIds?: readonly string[];
  /** Opened from List: Going to every date is picked, and nothing is saved. */
  startPicked?: boolean;
}

const NOBODY: readonly string[] = [];

/**
 * The household's answers for every date of a repeating event. When it asks for
 * anything, Going to every date only picks it and opens the fields; anything
 * else saves at once, and the choice shown as selected clears.
 */
export function useEveryDate({
  eventId,
  userId,
  read,
  chosenIds,
  timeZone = "UTC",
  settings = NO_HEAD_COUNT_SETTINGS,
  asks = NO_ASKS,
  savedCounts = NO_COUNTS,
  savedDetails = NO_DETAILS,
  prefill = null,
  kidIds = NOBODY,
  startPicked = false,
}: UseEveryDateArgs) {
  const router = useRouter();
  const supabase = createClient();
  const [statuses, setStatuses] = useStored(read);
  const opensFields = asksSomething(settings, asks);
  const [picked, setPicked] = useState(startPicked && opensFields && read[userId] !== "yes");
  const [editedCounts, setEditedCounts] = useState<AnswerCounts | null>(null);
  const [editedDetails, setEditedDetails] = useState<DetailsDraft | null>(null);
  const [errorsShown, setErrorsShown] = useState(false);
  const [writing, setWriting] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const saving = writing || refreshing;
  const [error, setError] = useState<string | null>(null);
  const [refusedLines, setRefusedLines] = useState<readonly string[]>([]);

  const saved = shownStatus(statuses, chosenIds) as EveryDateStatus | null;
  const shown: EveryDateStatus | null = picked ? "yes" : saved;
  const stored = shownCounts(savedCounts, settings, goingOnceSaved(statuses, kidIds).kids);
  const counts = editedCounts ?? stored;
  const details = editedDetails ?? draftOf(savedDetails, userId, prefill);
  const errors = countErrors(counts, stored, settings, goingOnceSaved(statuses, kidIds, chosenIds, "yes").kids);
  const othersComing = othersAsked(settings, counts);
  const wrong = detailsErrors(details, asks.questions, chosenIds, userId, othersComing);

  const close = () => {
    setPicked(false);
    setEditedCounts(null);
    setEditedDetails(null);
    setErrorsShown(false);
    setError(null);
  };

  const write = async (status: EveryDateStatus | null, form?: ReturnType<typeof everyDateArgs>): Promise<boolean> => {
    if (saving || chosenIds.length === 0) return false;
    const before = statuses;
    setWriting(true);
    setError(null);
    setRefusedLines([]);
    setStatuses({ ...statuses, ...Object.fromEntries(chosenIds.map((id) => [id, status])) });
    try {
      const { data, error } = await supabase.rpc("rsvp_set_every_date", {
        _event_id: eventId,
        _profile_ids: [...chosenIds],
        ...(status ? { _status: status } : {}),
        ...form,
      });
      if (!error) {
        setRefusedLines(
          ((data ?? []) as RefusedDate[]).map((d) =>
            refusedDateLine(
              d.spots_left,
              formatInZone(d.starts_at, timeZone, { weekday: "short", month: "short", day: "numeric" }),
            ),
          ),
        );
        startRefresh(() => router.refresh());
        return true;
      }
      logError("Every-date reply write failed", error, { ids: { event: eventId, member: userId } });
      setStatuses(before);
      const line =
        (form && (detailsRefusal(error.code) ?? countRefusal(error.code, settings))) ||
        spotsRefusal(error.code, error.details);
      setError(line ?? RSVP_SAVE_FAILED);
      // What the event asks, or whether it is on, may have changed since the page was read.
      if (line) router.refresh();
      return false;
    } finally {
      setWriting(false);
    }
  };

  const choose = async (tapped: EveryDateStatus) => {
    if (saving || chosenIds.length === 0) return;
    setRefusedLines([]);
    if (picked) {
      close();
      // Can't go over an unsaved Going saves, unless it is what is saved.
      if (tapped === "no" && saved !== "no") await write("no");
    } else if (tapped === saved) {
      await write(null);
    } else if (tapped === "yes" && opensFields) {
      setError(null);
      setPicked(true);
    } else {
      await write(tapped);
    }
  };

  const save = async (): Promise<boolean> => {
    if (errors.others || errors.childcare) return false;
    if (hasErrors(wrong)) {
      setErrorsShown(true);
      return false;
    }
    if (!(await write("yes", everyDateArgs({ counts, details, othersComing }, settings, asks, chosenIds)))) return false;
    close();
    return true;
  };

  const form: AnswerForm = {
    settings,
    counts,
    errors,
    setCounts: (next) => {
      setError(null);
      setErrorsShown(false);
      setEditedCounts(next);
    },
    details,
    setDetails: (next) => {
      setError(null);
      setEditedDetails(next);
    },
    describing: chosenIds,
    othersComing,
    prefilled: savedDetails.foodNeeds === null && !!prefill,
    missing: errorsShown ? wrong.missing : [],
    othersErrors: errorsShown ? wrong.others : {},
  };

  return {
    statuses,
    /** The choice shown as selected, saved or only picked. */
    shown,
    picked,
    fieldsOpen: picked && chosenIds.length > 0,
    form,
    saving,
    error,
    refusedLines,
    choose,
    save,
    close,
  };
}
