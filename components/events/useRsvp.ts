"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { nextStatus, shownStatus, type HeldStatuses } from "@/lib/events/householdReply";
import { spotsRefusal } from "@/lib/events/spots";
import type { DetailsArgs } from "@/lib/events/answerDetails";
import type { countArgs } from "@/lib/events/headCounts";
import type { RsvpStatus } from "@/lib/types";
import { logError } from "@/lib/log";

/** The counts `rsvp_set_for()` stores with a Going reply; one left out keeps its value. */
export type CountArgs = ReturnType<typeof countArgs>;

export const RSVP_SAVE_FAILED = "Couldn't save your reply. Try again.";

interface UseRsvpArgs {
  /** The series for any of its dates. */
  eventId: string;
  /** The date's calendar day in the church's zone, from `replyKey()`. */
  occurrenceDate: string;
  userId: string;
  /** The answers the page read, by person. */
  initialStatuses: HeldStatuses;
  /** Everyone the member can answer for, themselves included; left out where a reply is only their own. */
  householdIds?: readonly string[];
  /** Whose answers here came from their answer for every date. */
  fromSeriesIds?: readonly string[];
  /** The household's answers for every date: what clearing an answer here goes back to. */
  everyDate?: HeldStatuses;
  /** Who the first answer is for; the member alone when none is given or none is in the household. */
  startChosen?: readonly string[];
  /** The date has a spot limit: only the re-read after a save tells a spot from the waiting list. */
  limited?: boolean;
}

/** The answers as text, so two reads of the same answers compare equal. */
const contentOf = (statuses: HeldStatuses, fromSeriesIds: readonly string[]) =>
  JSON.stringify([
    Object.entries(statuses)
      .filter(([, status]) => status)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
    [...fromSeriesIds].sort(),
  ]);

const NOBODY: readonly string[] = [];
const NO_STATUSES: HeldStatuses = {};

/**
 * Holds the replies of the people a member can answer for to one date of an
 * event, and who the next answer is for: the member alone, or `startChosen`,
 * until they choose others. Choosing the answer shown clears it, back to the person's answer for
 * every date when they have one; on a date filled from that it does nothing. The
 * picked reply shows at once;
 * a failed write puts every chosen person's previous reply back and sets
 * `error`. A saved write re-reads the page, and the replies follow what the
 * read returns. `saving` lasts through that read on a date with a limit.
 */
export function useRsvp({
  eventId,
  occurrenceDate,
  userId,
  initialStatuses,
  householdIds,
  fromSeriesIds = NOBODY,
  everyDate = NO_STATUSES,
  startChosen = NOBODY,
  limited = false,
}: UseRsvpArgs) {
  const [statuses, setStatuses] = useState<HeldStatuses>(initialStatuses);
  const [filledIds, setFilledIds] = useState(fromSeriesIds);
  const readContent = contentOf(initialStatuses, fromSeriesIds);
  const [heldContent, setHeldContent] = useState(readContent);
  if (heldContent !== readContent) {
    setHeldContent(readContent);
    setStatuses(initialStatuses);
    setFilledIds(fromSeriesIds);
  }
  const [picked, setPicked] = useState<readonly string[]>(() => {
    const known = startChosen.filter((id) => householdIds?.includes(id));
    return known.length > 0 ? known : [userId];
  });
  const router = useRouter();
  const [writing, setWriting] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const saving = writing || (limited && refreshing);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

  const forHousehold = !!householdIds && householdIds.length > 1;
  // A re-read can drop someone who left the group while they were chosen.
  const chosenIds = forHousehold ? picked.filter((id) => householdIds.includes(id)) : [userId];
  const shown = shownStatus(statuses, chosenIds);

  const toggleChosen = (id: string) => {
    if (saving) return;
    setError(null);
    setPicked((held) => (held.includes(id) ? held.filter((other) => other !== id) : [...held, id]));
  };

  /** The error's code when the write was refused, null when it saved. */
  const writeReply = async (
    ids: readonly string[],
    next: RsvpStatus | null,
    counts?: CountArgs,
    details?: DetailsArgs,
  ): Promise<{ code?: string; details?: string } | null> => {
    // Each function raises when it refuses a save, and a clear names only the
    // people it is for, so no error is the proof that it saved.
    const reply = {
      _event_id: eventId,
      _occurrence_date: occurrenceDate,
      ...(next === null ? {} : { _status: next }),
    };
    const { error } =
      next !== null && details
        ? await supabase.rpc("rsvp_answer_set", { ...reply, _status: next, _profile_ids: [...ids], ...counts, ...details })
        : forHousehold || counts
        ? await supabase.rpc("rsvp_set_for", { ...reply, _profile_ids: [...ids], ...counts })
        : await supabase.rpc("rsvp_set", reply);
    if (error) logError("RSVP write failed", error, { ids: { event: eventId, member: userId } });
    return error ? { code: error.code, details: error.details } : null;
  };

  /** Saves one answer for everyone chosen, or for `ids`, with its counts and details when given; true once it is stored. */
  const save = async (
    next: RsvpStatus | null,
    counts?: CountArgs,
    refusal?: (code: string | undefined) => string | null,
    details?: DetailsArgs,
    ids: readonly string[] = chosenIds,
  ): Promise<boolean> => {
    if (saving || ids.length === 0) return false;
    if (next === null && ids.every((id) => !statuses[id] || filledIds.includes(id))) return false;
    const withChosen = (statusOf: (id: string) => RsvpStatus | null) => (held: HeldStatuses) => ({
      ...held,
      ...Object.fromEntries(ids.map((id) => [id, statusOf(id)])),
    });
    setWriting(true);
    setError(null);
    setStatuses(withChosen((id) => next ?? everyDate[id] ?? null));
    setFilledIds([
      ...filledIds.filter((id) => !ids.includes(id)),
      ...(next === null ? ids.filter((id) => everyDate[id]) : []),
    ]);
    try {
      const refused = await writeReply(ids, next, counts, details);
      if (!refused) {
        // A save can move or clear the reply another date's control on this
        // page shows, and changes Who's coming.
        startRefresh(() => router.refresh());
        return true;
      }
      setStatuses(withChosen((id) => statuses[id] ?? null));
      setFilledIds(filledIds);
      const line = refusal?.(refused.code) ?? spotsRefusal(refused.code, refused.details);
      setError(line ?? RSVP_SAVE_FAILED);
      // What the event asks, its spots or its replies closing may have changed since the page was read.
      if (line) router.refresh();
      return false;
    } finally {
      setWriting(false);
    }
  };

  const choose = (status: RsvpStatus, ids?: readonly string[]): Promise<boolean> =>
    save(nextStatus(shown, status), undefined, undefined, undefined, ids);

  return {
    statuses,
    chosenIds,
    shown,
    toggleChosen,
    /** Back to the member alone, as the page opens. */
    chooseOnlySelf: () => setPicked([userId]),
    saving,
    error,
    choose,
    save,
    clearError: () => setError(null),
  };
}
