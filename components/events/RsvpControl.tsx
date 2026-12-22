"use client";

import { ReplyButtons, type ReplyTone } from "@/components/events/ReplyButtons";
import { useRsvp } from "@/components/events/useRsvp";
import type { RsvpStatus } from "@/lib/types";

interface RsvpControlProps {
  /** The series for any of its dates; see `replyKey()`. */
  eventId: string;
  occurrenceDate: string;
  userId: string;
  currentStatus: RsvpStatus | null;
  tone?: ReplyTone;
}

/** One member's own reply to a date of an event. The event's page uses EventAnswer, which can answer for a household. */
export function RsvpControl({ eventId, occurrenceDate, userId, currentStatus, tone = "default" }: RsvpControlProps) {
  const { shown, saving, error, choose } = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses: { [userId]: currentStatus },
  });
  return <ReplyButtons shown={shown} onChoose={choose} disabled={saving} error={error} tone={tone} />;
}
