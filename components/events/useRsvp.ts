"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { nextStatus, shownStatus, type HeldStatuses } from "@/lib/events/householdReply";
import type { DetailsArgs } from "@/lib/events/answerDetails";
import type { countArgs } from "@/lib/events/headCounts";
import type { RsvpStatus } from "@/lib/types";
import { logError } from "@/lib/log";

/** The counts `rsvp_set_for()` stores with a Going reply; one left out keeps its value. */
export type CountArgs = ReturnType<typeof countArgs>;

/** What `rsvp_answer_set()` stores with a reply, beside the counts. */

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
}

/** The answers as text, so two reads of the same answers compare equal. */
const contentOf = (statuses: HeldStatuses) =>
  JSON.stringify(
    Object.entries(statuses)
      .filter(([, status]) => status)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * Holds the replies of the people a member can answer for to one date of an
 * event, and who the next answer is for: the member alone until they choose
 * others. Choosing the answer shown clears it. The picked reply shows at once;
 * a failed write puts every chosen person's previous reply back and sets
 * `error`. A saved write re-reads the page, and the replies follow what the
 * read returns.
 */
export function useRsvp({ eventId, occurrenceDate, userId, initialStatuses, householdIds }: UseRsvpArgs) {
  const [statuses, setStatuses] = useState<HeldStatuses>(initialStatuses);
  const readContent = contentOf(initialStatuses);
  const [heldContent, setHeldContent] = useState(readContent);
  if (heldContent !== readContent) {
    setHeldContent(readContent);
    setStatuses(initialStatuses);
  }
  const [picked, setPicked] = useState<readonly string[]>([userId]);
  const router = useRouter();
  const [saving, setSaving] = useState(false);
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
    next: RsvpStatus | null,
    counts?: CountArgs,
    details?: DetailsArgs,
  ): Promise<{ code?: string } | null> => {
    // Each function raises when it refuses a save, and a clear names only the
    // people it is for, so no error is the proof that it saved.
    const reply = {
      _event_id: eventId,
      _occurrence_date: occurrenceDate,
      ...(next === null ? {} : { _status: next }),
    };
    const { error } =
      next !== null && details
        ? await supabase.rpc("rsvp_answer_set", { ...reply, _status: next, _profile_ids: chosenIds, ...counts, ...details })
        : forHousehold || counts
        ? await supabase.rpc("rsvp_set_for", { ...reply, _profile_ids: chosenIds, ...counts })
        : await supabase.rpc("rsvp_set", reply);
    if (error) logError("RSVP write failed", error, { ids: { event: eventId, member: userId } });
    return error ? { code: error.code } : null;
  };

  /** Saves one answer for everyone chosen, with its counts and details when given; true once it is stored. */
  const save = async (
    next: RsvpStatus | null,
    counts?: CountArgs,
    refusal?: (code: string | undefined) => string | null,
    details?: DetailsArgs,
  ): Promise<boolean> => {
    if (saving || chosenIds.length === 0) return false;
    const withChosen = (statusOf: (id: string) => RsvpStatus | null) => (held: HeldStatuses) => ({
      ...held,
      ...Object.fromEntries(chosenIds.map((id) => [id, statusOf(id)])),
    });
    setSaving(true);
    setError(null);
    setStatuses(withChosen(() => next));
    try {
      const refused = await writeReply(next, counts, details);
      if (!refused) {
        // A save can move or clear the reply another date's control on this
        // page shows, and changes Who's coming.
        router.refresh();
        return true;
      }
      setStatuses(withChosen((id) => statuses[id] ?? null));
      const line = refusal?.(refused.code);
      setError(line ?? RSVP_SAVE_FAILED);
      // What the event asks may have changed since the page was read.
      if (line) router.refresh();
      return false;
    } finally {
      setSaving(false);
    }
  };

  const choose = (status: RsvpStatus): Promise<boolean> => save(nextStatus(shown, status));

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
