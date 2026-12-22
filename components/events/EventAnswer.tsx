"use client";

import { useId } from "react";
import { Check } from "lucide-react";
import { ReplyButtons, RSVP_OPTIONS } from "@/components/events/ReplyButtons";
import { useRsvp } from "@/components/events/useRsvp";
import { householdOrder, householdSummary, type HeldStatuses, type HouseholdPerson } from "@/lib/events/householdReply";
import { displayName } from "@/lib/names";
import { cn } from "@/lib/utils";

interface EventAnswerProps {
  /** The series for any of its dates; see `replyKey()`. */
  eventId: string;
  occurrenceDate: string;
  userId: string;
  /** Everyone the member can answer for, themselves included. */
  people: HouseholdPerson[];
  /** Their answers to the date, by person. */
  statuses: HeldStatuses;
}

/**
 * The answer block on an event's page, on its Clay card: who the reply is for,
 * the reply, and what each person of the household has answered. With nobody
 * else to choose, it is the member's own reply.
 */
export function EventAnswer({ eventId, occurrenceDate, userId, people, statuses: initialStatuses }: EventAnswerProps) {
  const { statuses, chosenIds, shown, toggleChosen, saving, error, choose } = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses,
    householdIds: people.map((p) => p.id),
  });
  const hintId = useId();
  const nobody = chosenIds.length === 0;
  const summary = householdSummary(statuses, userId, people);

  return (
    <div>
      {people.length > 1 && (
        <fieldset className="mb-4">
          <legend className="mb-2 text-base font-semibold text-white">Who is this reply for?</legend>
          <div className="space-y-2">
            {householdOrder(people, userId).map((person) => {
              const chosen = chosenIds.includes(person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  role="checkbox"
                  aria-checked={chosen}
                  disabled={saving}
                  onClick={() => toggleChosen(person.id)}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-base text-white transition-colors hover:bg-primary-foreground/15 disabled:opacity-60",
                    chosen ? "border-white font-semibold" : "border-white/60",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-md border",
                      chosen ? "border-brand-accent bg-brand-accent text-accent-foreground" : "border-white",
                    )}
                  >
                    {chosen && <Check className="size-4" />}
                  </span>
                  <span className="min-w-0 break-words">{person.id === userId ? "You" : displayName(person)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      <ReplyButtons
        shown={shown}
        onChoose={choose}
        disabled={saving || nobody}
        error={error}
        tone="primary"
        describedBy={nobody ? hintId : undefined}
      />
      {nobody && (
        <p id={hintId} className="mt-2 text-base font-semibold text-white">
          Choose who this reply is for.
        </p>
      )}
      {/* Always present, so a change after a save is announced. */}
      <div aria-live="polite" data-testid="household-summary" className="text-base text-white">
        {summary.map(({ status, names }, i) => (
          <p key={status} className={cn("break-words", i === 0 ? "mt-3" : "mt-1")}>
            <span className="font-semibold">{RSVP_OPTIONS.find((o) => o.value === status)?.label}:</span> {names}
          </p>
        ))}
      </div>
    </div>
  );
}
