"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { AnswerPlace, SpotFacts } from "@/components/events/AnswerStatus";
import { AnswerCounts } from "@/components/events/AnswerCounts";
import { AnswerDetails, othersFieldId, questionFieldId } from "@/components/events/AnswerDetails";
import { ReplyButtons, RSVP_OPTIONS } from "@/components/events/ReplyButtons";
import { useAnswerDraft } from "@/components/events/useAnswerDraft";
import { useRsvp } from "@/components/events/useRsvp";
import { NO_ASKS, NO_DETAILS, type AnswerAsks, type SavedDetails } from "@/lib/events/answerDetails";
import {
  asksWithGoing,
  countsLines,
  NO_COUNTS,
  NO_HEAD_COUNT_SETTINGS,
  type AnswerCounts as Counts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import { firstName, householdOrder, householdSummary, type HeldStatuses, type HouseholdPerson } from "@/lib/events/householdReply";
import { displayName } from "@/lib/names";
import { HOST_ONLY_LINE, NO_DATE_SPOTS, placeLines, type DateSpots } from "@/lib/events/spots";
import { ANSWER_PARAM } from "@/lib/events/questions";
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
  /** The counts the event asks for with Going. */
  settings?: HeadCountSettings;
  /** Its questions, and whether it asks about food needs. */
  asks?: AnswerAsks;
  /** What the member has said for the date. */
  details?: SavedDetails;
  /** Their Supper club food note, for food needs not saved here yet. */
  prefill?: string | null;
  /** The household's counts for the date. */
  counts?: Counts;
  /** Which of `people` count as kids. */
  kidIds?: readonly string[];
  /** Opened by a quick Going: it is picked and its fields are open, and nothing is saved. */
  goingPicked?: boolean;
  spots?: DateSpots;
  /** Which of `people` have their Going on the date's waiting list. */
  waitingIds?: readonly string[];
}

const NOBODY: readonly string[] = [];

/**
 * The answer block on an event's page, on its Clay card: who the reply is for,
 * the reply, what it says to the hosts, and what each person of the household
 * has answered. With nobody else to choose, it is the member's own reply. When
 * the event asks for anything, or once the block is opened again, an answer
 * waits for Save. The block folds once the member has answered.
 */
export function EventAnswer({
  eventId,
  occurrenceDate,
  userId,
  people,
  statuses: initialStatuses,
  settings = NO_HEAD_COUNT_SETTINGS,
  asks = NO_ASKS,
  details = NO_DETAILS,
  prefill = null,
  counts = NO_COUNTS,
  kidIds = NOBODY,
  goingPicked = false,
  spots = NO_DATE_SPOTS,
  waitingIds = NOBODY,
}: EventAnswerProps) {
  const router = useRouter();
  const rsvp = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses,
    householdIds: people.map((p) => p.id),
    limited: spots.limited,
  });
  const { statuses, chosenIds, toggleChosen, saving, error } = rsvp;
  const draft = useAnswerDraft({
    rsvp,
    userId,
    settings,
    asks,
    savedCounts: counts,
    savedDetails: details,
    prefill,
    kidIds,
    goingPicked,
    spots,
  });
  const hintId = useId();
  const factsId = useId();
  const nobody = chosenIds.length === 0;
  const { rules } = draft;
  // On a date with a limit a Going just saved may have no spot, so until the re-read these stay as they were.
  const settled = spots.limited && saving ? initialStatuses : statuses;
  const summary = householdSummary(
    { ...settled, ...Object.fromEntries(waitingIds.map((id) => [id, null])) },
    userId,
    people,
  );
  const own = statuses[userId];
  const isWaiting = waitingIds.includes(userId);
  const place = placeLines(spots, { status: initialStatuses[userId], isWaiting }, userId);
  const ownLabel = place.own ?? (isWaiting ? null : RSVP_OPTIONS.find((o) => o.value === own)?.label);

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

  const answerFor = householdOrder(people, userId)
    .filter((p) => draft.describing.includes(p.id))
    .map((p) => ({ id: p.id, name: p.id === userId ? "You" : firstName(p) }));

  const save = async () => {
    moveFocus.current = true;
    if (await draft.save()) {
      // Otherwise a reload would pick Going again.
      const url = new URL(window.location.href);
      if (url.searchParams.has(ANSWER_PARAM)) {
        url.searchParams.delete(ANSWER_PARAM);
        router.replace(`${url.pathname}${url.search}`, { scroll: false });
      }
    } else {
      moveFocus.current = false;
      setSaveTries((tries) => tries + 1);
    }
  };

  // A refused Save: focus goes to the first required question left empty, else the first wrong count of others.
  const [saveTries, setSaveTries] = useState(0);
  const firstMissing = draft.missing[0];
  const firstWrongOthers = asks.questions.find((q) => draft.othersErrors[q.id])?.id;
  useEffect(() => {
    if (saveTries === 0) return;
    if (firstMissing) document.getElementById(questionFieldId(firstMissing))?.focus();
    else if (firstWrongOthers) {
      document.getElementById(othersFieldId(firstWrongOthers))?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    }
    // Only a press moves focus, never an answer cleared since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveTries]);

  return (
    <div ref={block} tabIndex={-1} className="outline-none">
      <SpotFacts id={factsId} spots={spots} tone="primary" />
      {draft.folded && own && ownLabel && (
        <p className="inline-flex min-h-12 items-center gap-1.5 rounded-lg bg-brand-accent px-4 py-2 text-base font-semibold text-accent-foreground">
          {!isWaiting && <Check className="size-5 shrink-0" aria-hidden="true" />}
          {ownLabel}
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
          onChoose={(tapped) => {
            // One tap that saves also folds the block.
            moveFocus.current = !draft.on;
            void draft.choose(tapped).then((saved) => {
              if (!saved) moveFocus.current = false;
            });
          }}
          disabled={saving || nobody}
          off={rules.off}
          error={draft.fieldsOpen ? null : error}
          tone="primary"
          describedBy={nobody ? hintId : rules.off.length > 0 ? factsId : undefined}
        />
      )}
      {!draft.folded && nobody && (
        <p id={hintId} className="mt-2 text-base font-semibold text-white">
          Choose who this reply is for.
        </p>
      )}
      {!draft.folded && rules.hostOnly && <p className="mt-2 text-base font-semibold text-white">{HOST_ONLY_LINE}</p>}
      <AnswerPlace lines={draft.folded ? { ...place, own: null } : place} tone="primary" />
      {draft.fieldsOpen && draft.status === "yes" && asksWithGoing(draft.settings) && (
        <AnswerCounts
          settings={draft.settings}
          counts={draft.counts}
          errors={draft.errors}
          onChange={draft.setCounts}
          disabled={saving}
          ceiling={rules.lowerOnly ? draft.saved : null}
        />
      )}
      {draft.fieldsOpen && (
        <AnswerDetails
          asks={asks}
          details={draft.details}
          onChange={draft.setDetails}
          people={answerFor}
          viewerId={userId}
          othersComing={draft.othersComing}
          going={draft.status === "yes"}
          prefilled={draft.prefilled}
          missing={draft.missing}
          othersErrors={draft.othersErrors}
          disabled={saving}
        />
      )}
      {draft.fieldsOpen && (
        <button
          type="button"
          disabled={saving || !draft.status}
          onClick={save}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-white px-4 text-base font-bold text-brand-clay-deep transition-opacity hover:opacity-85 disabled:opacity-60"
        >
          Save
        </button>
      )}
      {draft.fieldsOpen && error && (
        <p role="alert" className="mt-2 text-base font-semibold text-white">
          {error}
        </p>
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
