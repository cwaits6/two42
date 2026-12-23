"use client";

import { useRouter } from "next/navigation";
import { EveryDateChoice } from "@/components/events/EveryDateChoice";
import { useEveryDate } from "@/components/events/useEveryDate";
import { everyDateStatuses, type EveryDateAnswer } from "@/lib/events/everyDate";
import { NO_NAME } from "@/lib/events/spots";

interface EveryDateControlProps {
  /** The series for any of its dates. */
  eventId: string;
  userId: string;
  /** The household's answers for every date of this event. */
  answers: readonly EveryDateAnswer[];
  timeZone: string;
  /** The event's page with Going to every date picked, for an event that asks for anything. */
  formHref?: string;
}

/** One member's own answer for every date, in List. The event's page uses EventAnswer, which can answer for a household. */
export function EveryDateControl({ eventId, userId, answers, timeZone, formHref }: EveryDateControlProps) {
  const router = useRouter();
  const every = useEveryDate({
    eventId,
    userId,
    read: everyDateStatuses(answers, eventId),
    chosenIds: [userId],
    timeZone,
  });
  const people = [
    ...answers.map((a) => ({ id: a.profile_id, first_name: a.first_name?.trim() || NO_NAME })),
    // Named "You" whatever their name, once they answer here.
    ...(answers.some((a) => a.profile_id === userId) ? [] : [{ id: userId, first_name: null }]),
  ].map((p) => ({ ...p, last_name: null, preferred_name: null, suffix: null }));
  return (
    <EveryDateChoice
      shown={every.shown}
      onChoose={(tapped) => {
        if (formHref && tapped === "yes" && every.shown !== "yes") router.push(formHref);
        else void every.choose(tapped);
      }}
      disabled={every.saving}
      error={every.error}
      statuses={every.statuses}
      people={people}
      userId={userId}
      refusedLines={every.refusedLines}
      tone="default"
    />
  );
}
