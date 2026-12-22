"use client";

import { useEffect, useId, useRef } from "react";
import { Check } from "lucide-react";
import { AnswerCounts } from "@/components/events/AnswerCounts";
import { ReplyButtons, RSVP_OPTIONS } from "@/components/events/ReplyButtons";
import { useAnswerDraft } from "@/components/events/useAnswerDraft";
import { useRsvp } from "@/components/events/useRsvp";
import { countsLines, NO_COUNTS, NO_HEAD_COUNT_SETTINGS, type AnswerCounts as Counts, type HeadCountSettings } from "@/lib/events/headCounts";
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
  /** What the event asks for with Going; left out, a tap saves. */
  settings?: HeadCountSettings;
  /** The household's counts for the date. */
  counts?: Counts;
  /** Which of `people` count as kids. */
  kidIds?: readonly string[];
}

const NO_KIDS: readonly string[] = [];

/**
 * The answer block on an event's page, on its Clay card: who the reply is for,
 * the reply, and what each person of the household has answered. With nobody
 * else to choose, it is the member's own reply. When the event asks for
 * anything with Going, an answer waits for Save and the block then folds.
 */
export function EventAnswer({
  eventId,
  occurrenceDate,
  userId,
  people,
  statuses: initialStatuses,
  settings = NO_HEAD_COUNT_SETTINGS,
  counts = NO_COUNTS,
  kidIds = NO_KIDS,
}: EventAnswerProps) {
  const rsvp = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses,
    householdIds: people.map((p) => p.id),
  });
  const { statuses, chosenIds, toggleChosen, saving, error } = rsvp;
  const draft = useAnswerDraft({ rsvp, userId, settings, savedCounts: counts, kidIds });
  const hintId = useId();
  const nobody = chosenIds.length === 0;
  const summary = householdSummary(statuses, userId, people);
  const own = statuses[userId];

  // Folding and unfolding each remove the button that was pressed, so focus moves to what replaced it.
  const block = useRef<HTMLDivElement>(null);
  const reopenButton = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (draft.folded) reopenButton.current?.focus();
    else block.current?.focus();
  }, [draft.folded]);

  return (
    <div ref={block} tabIndex={-1} className="outline-none">
      {draft.folded && own && (
        <p className="inline-flex min-h-12 items-center gap-1.5 rounded-lg bg-brand-accent px-4 text-base font-semibold text-accent-foreground">
          <Check className="size-5 shrink-0" aria-hidden="true" />
          {RSVP_OPTIONS.find((o) => o.value === own)?.label}
        </p>
      )}
      {!draft.folded && people.length > 1 && (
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
      {!draft.folded && (
        <ReplyButtons
          shown={draft.status}
          onChoose={draft.choose}
          disabled={saving || nobody}
          error={error}
          tone="primary"
          describedBy={nobody ? hintId : undefined}
        />
      )}
      {!draft.folded && nobody && (
        <p id={hintId} className="mt-2 text-base font-semibold text-white">
          Choose who this reply is for.
        </p>
      )}
      {draft.on && !draft.folded && !nobody && draft.status === "yes" && (
        <AnswerCounts
          settings={settings}
          counts={draft.counts}
          errors={draft.errors}
          onChange={draft.setCounts}
          disabled={saving}
        />
      )}
      {draft.on && !draft.folded && !nobody && draft.status && (
        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            moveFocus.current = true;
            if (!(await draft.save())) moveFocus.current = false;
          }}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-white px-4 text-base font-bold text-brand-clay-deep transition-opacity hover:opacity-85 disabled:opacity-60"
        >
          Save
        </button>
      )}
      {/* Always present, so a change after a save is announced. */}
      <div aria-live="polite" data-testid="household-summary" className="text-base text-white">
        {summary.map(({ status, names }, i) => (
          <p key={status} className={cn("break-words", i === 0 ? "mt-3" : "mt-1")}>
            <span className="font-semibold">{RSVP_OPTIONS.find((o) => o.value === status)?.label}:</span> {names}
          </p>
        ))}
        {draft.folded &&
          countsLines(draft.saved).map((line) => (
            <p key={line} className="mt-1 break-words">
              {line}
            </p>
          ))}
      </div>
      {draft.folded && (
        <button
          ref={reopenButton}
          type="button"
          onClick={() => {
            moveFocus.current = true;
            draft.reopen();
          }}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-white/60 px-4 text-base font-semibold text-white transition-colors hover:bg-primary-foreground/15"
        >
          Change answer
        </button>
      )}
    </div>
  );
}
