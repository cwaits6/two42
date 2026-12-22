"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { nextStatus, shownStatus, type HeldStatuses } from "@/lib/events/householdReply";
import type { RsvpStatus } from "@/lib/types";
import { logError } from "@/lib/log";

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

  const writeReply = async (next: RsvpStatus | null): Promise<boolean> => {
    // Both functions raise when they refuse a save, and a clear names only the
    // people it is for, so no error is the proof that it saved.
    const reply = {
      _event_id: eventId,
      _occurrence_date: occurrenceDate,
      ...(next === null ? {} : { _status: next }),
    };
    const { error } = forHousehold
      ? await supabase.rpc("rsvp_set_for", { ...reply, _profile_ids: chosenIds })
      : await supabase.rpc("rsvp_set", reply);
    if (error) {
      logError("RSVP write failed", error, { ids: { event: eventId, member: userId } });
      return false;
    }
    return true;
  };

  const choose = async (status: RsvpStatus) => {
    if (saving || chosenIds.length === 0) return;
    const next = nextStatus(shown, status);
    const withChosen = (statusOf: (id: string) => RsvpStatus | null) => (held: HeldStatuses) => ({
      ...held,
      ...Object.fromEntries(chosenIds.map((id) => [id, statusOf(id)])),
    });
    setSaving(true);
    setError(null);
    setStatuses(withChosen(() => next));
    try {
      if (await writeReply(next)) {
        // A save can move or clear the reply another date's control on this
        // page shows, and changes Who's coming.
        router.refresh();
      } else {
        setStatuses(withChosen((id) => statuses[id] ?? null));
        setError(RSVP_SAVE_FAILED);
      }
    } finally {
      setSaving(false);
    }
  };

  return { statuses, chosenIds, shown, toggleChosen, saving, error, choose };
}
