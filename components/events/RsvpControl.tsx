"use client";

import { useId } from "react";
import { AnswerPlace, SpotFacts } from "@/components/events/AnswerStatus";
import { ReplyButtons, type ReplyTone } from "@/components/events/ReplyButtons";
import { useRouter } from "next/navigation";
import { useRsvp } from "@/components/events/useRsvp";
import { NO_DATE_SPOTS, placeLines, replyRules, type DateSpots } from "@/lib/events/spots";
import type { RsvpStatus } from "@/lib/types";

interface RsvpControlProps {
  /** The series for any of its dates; see `replyKey()`. */
  eventId: string;
  occurrenceDate: string;
  userId: string;
  currentStatus: RsvpStatus | null;
  /** Their Going is on the date's waiting list. */
  isWaiting?: boolean;
  /** Their reply came from their answer for every date. */
  fromSeries?: boolean;
  /** Their answer for every date of the event. */
  everyDateStatus?: RsvpStatus | null;
  spots?: DateSpots;
  tone?: ReplyTone;
  /** The event's page with Going picked, for an event whose Going needs more than a tap. */
  formHref?: string;
}

/** One member's own reply to a date of an event. The event's page uses EventAnswer, which can answer for a household. */
export function RsvpControl({
  eventId,
  occurrenceDate,
  userId,
  currentStatus,
  isWaiting = false,
  fromSeries = false,
  everyDateStatus = null,
  spots = NO_DATE_SPOTS,
  tone = "default",
  formHref,
}: RsvpControlProps) {
  const router = useRouter();
  const { shown, saving, error, choose } = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses: { [userId]: currentStatus },
    fromSeriesIds: fromSeries ? [userId] : [],
    everyDate: { [userId]: everyDateStatus },
    limited: spots.limited,
  });
  const factsId = useId();
  const { off } = replyRules(spots, userId, [userId], shown);
  const onChoose = (status: RsvpStatus) => {
    // Going again clears it, which needs no form.
    if (formHref && status === "yes" && shown !== "yes") router.push(formHref);
    else void choose(status);
  };
  return (
    <div>
      <SpotFacts id={factsId} spots={spots} tone={tone} />
      <ReplyButtons
        shown={shown}
        onChoose={onChoose}
        disabled={saving}
        off={off}
        error={error}
        tone={tone}
        describedBy={off.length > 0 ? factsId : undefined}
      />
      <AnswerPlace lines={placeLines(spots, { status: currentStatus, isWaiting, fromSeries }, userId)} tone={tone} />
    </div>
  );
}
