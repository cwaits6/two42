"use client";

import { ReplyButtons, type ReplyTone } from "@/components/events/ReplyButtons";
import { useRouter } from "next/navigation";
import { useRsvp } from "@/components/events/useRsvp";
import type { RsvpStatus } from "@/lib/types";

interface RsvpControlProps {
  /** The series for any of its dates; see `replyKey()`. */
  eventId: string;
  occurrenceDate: string;
  userId: string;
  currentStatus: RsvpStatus | null;
  tone?: ReplyTone;
  /** The event's page with Going picked, for an event whose Going needs more than a tap. */
  formHref?: string;
}

/** One member's own reply to a date of an event. The event's page uses EventAnswer, which can answer for a household. */
export function RsvpControl({ eventId, occurrenceDate, userId, currentStatus, tone = "default", formHref }: RsvpControlProps) {
  const router = useRouter();
  const { shown, saving, error, choose } = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses: { [userId]: currentStatus },
  });
  const onChoose = (status: RsvpStatus) => {
    // Going again clears it, which needs no form.
    if (formHref && status === "yes" && shown !== "yes") router.push(formHref);
    else void choose(status);
  };
  return <ReplyButtons shown={shown} onChoose={onChoose} disabled={saving} error={error} tone={tone} />;
}
