"use client";

import { useEffect, useEffectEvent, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { AnswerFields } from "@/components/events/AnswerFields";
import { AnswerPlace, SpotFacts } from "@/components/events/AnswerStatus";
import { EveryDateChoice } from "@/components/events/EveryDateChoice";
import { CHOOSE_WHO, HouseholdChooser } from "@/components/events/HouseholdChooser";
import { ReplyButtons, RSVP_OPTIONS } from "@/components/events/ReplyButtons";
import { useAnswerDraft } from "@/components/events/useAnswerDraft";
import { useEveryDate } from "@/components/events/useEveryDate";
import { useRsvp } from "@/components/events/useRsvp";
import { NO_ASKS, NO_DETAILS, type AnswerAsks, type SavedDetails } from "@/lib/events/answerDetails";
import { EVERY_DATE_HELP, SAVE_EVERY_DATE } from "@/lib/events/everyDate";
import {
  countsLines,
  NO_COUNTS,
  NO_HEAD_COUNT_SETTINGS,
  type AnswerCounts as Counts,
  type HeadCountSettings,
} from "@/lib/events/headCounts";
import { FOR_PARAM, REPLY_PARAM } from "@/lib/events/eventLink";
import { householdSummary, type HeldStatuses, type HouseholdPerson } from "@/lib/events/householdReply";
import { HOST_ONLY_LINE, NO_DATE_SPOTS, placeLines, replyRules, type DateSpots } from "@/lib/events/spots";
import { ANSWER_PARAM, goingOpensForm } from "@/lib/events/questions";
import type { RsvpStatus } from "@/lib/types";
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
  /** The answer an emailed link asks for, for the member alone. */
  linkReply?: RsvpStatus | null;
  /** Who an emailed link asks the member to answer for. */
  linkFor?: readonly string[];
  spots?: DateSpots;
  /** Which of `people` have their Going on the date's waiting list. */
  waitingIds?: readonly string[];
  /** Whose answers to the date came from their answer for every date. */
  fromSeriesIds?: readonly string[];
  /** On a repeating event, what the household has said for every date. */
  everyDate?: EveryDateProps | null;
}

export interface EveryDateProps {
  statuses: HeldStatuses;
  counts: Counts;
  /** The viewer's own. */
  details: SavedDetails;
  prefill: string | null;
  /** Opened from List: Going to every date is picked and its fields are open, and nothing is saved. */
  goingPicked: boolean;
  timeZone: string;
}

const NOBODY: readonly string[] = [];
const NO_STATUSES: HeldStatuses = {};

/**
 * The answer block on an event's page, on its Clay card: who the reply is for,
 * the reply, what it says to the hosts, and what each person of the household
 * has answered. With nobody else to choose, it is the member's own reply. When
 * the event asks for anything, or once the block is opened again, an answer
 * waits for Save. The block folds once the member has answered. A repeating
 * event adds a choice for every date under it, for the same chosen people; only
 * one of the two has its fields open.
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
  linkReply = null,
  linkFor = NOBODY,
  spots = NO_DATE_SPOTS,
  waitingIds = NOBODY,
  fromSeriesIds = NOBODY,
  everyDate = null,
}: EventAnswerProps) {
  const router = useRouter();
  const linkOpensForm =
    linkReply === "yes" &&
    goingOpensForm(asks) &&
    !replyRules(spots, userId, [userId], initialStatuses[userId] ?? null).off.includes("yes");
  const rsvp = useRsvp({
    eventId,
    occurrenceDate,
    userId,
    initialStatuses,
    householdIds: people.map((p) => p.id),
    fromSeriesIds,
    everyDate: everyDate?.statuses,
    startChosen: linkFor,
    limited: spots.limited,
  });
  const { statuses, chosenIds, toggleChosen, error } = rsvp;
  const draft = useAnswerDraft({
    rsvp,
    userId,
    settings,
    asks,
    savedCounts: counts,
    savedDetails: details,
    prefill,
    kidIds,
    everyDate: everyDate?.statuses ?? NO_STATUSES,
    goingPicked: goingPicked || linkOpensForm,
    startUnfolded: linkFor.some((id) => people.some((p) => p.id === id)),
    spots,
  });
  const every = useEveryDate({
    eventId,
    userId,
    read: everyDate?.statuses ?? NO_STATUSES,
    chosenIds,
    timeZone: everyDate?.timeZone,
    settings,
    asks,
    savedCounts: everyDate?.counts,
    savedDetails: everyDate?.details,
    prefill: everyDate?.prefill,
    kidIds,
    startPicked: everyDate?.goingPicked,
  });
  // The two write the same dates.
  const saving = rsvp.saving || every.saving;
  const fieldsOpen = draft.fieldsOpen && !every.fieldsOpen;
  const hintId = useId();
  const factsId = useId();
  const nobody = chosenIds.length === 0;
  const { rules } = draft;
  // On a date with a limit a Going just saved may have no spot, so until the re-read these stay as they were.
  const settled = spots.limited && rsvp.saving ? initialStatuses : statuses;
  const summary = householdSummary(
    { ...settled, ...Object.fromEntries(waitingIds.map((id) => [id, null])) },
    userId,
    people,
  );
  const own = statuses[userId];
  const isWaiting = waitingIds.includes(userId);
  const fromSeries = fromSeriesIds.includes(userId);
  const place = placeLines(spots, { status: initialStatuses[userId], isWaiting, fromSeries }, userId);
  const ownLabel = (fromSeries && !isWaiting ? null : place.own) ?? (isWaiting ? null : RSVP_OPTIONS.find((o) => o.value === own)?.label);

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

  const answerFromLink = useEffectEvent((next: RsvpStatus) => {
    // The address decides, not the prop: Back can show the page as it was first read.
    const url = new URL(window.location.href);
    if (!url.searchParams.has(REPLY_PARAM)) return;
    // Gone before the save, so no reload can repeat it.
    url.searchParams.delete(REPLY_PARAM);
    const address = `${url.pathname}${url.search}`;
    window.history.replaceState(null, "", address);
    // The router is not yet watching the address on a first load, and would put the answer back.
    router.replace(address, { scroll: false });
    if (!linkOpensForm) void draft.answerFromLink(next);
  });
  useEffect(() => {
    if (linkReply) answerFromLink(linkReply);
  }, [linkReply]);

  // Otherwise a reload would pick the answer, or the people, again.
  const forgetPick = () => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(ANSWER_PARAM) && !url.searchParams.has(FOR_PARAM)) return;
    url.searchParams.delete(ANSWER_PARAM);
    url.searchParams.delete(FOR_PARAM);
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  };

  const save = async (): Promise<boolean> => {
    moveFocus.current = true;
    const saved = await draft.save();
    if (saved) forgetPick();
    else moveFocus.current = false;
    return saved;
  };

  // Its fields go once it saves, with the Save that was pressed.
  const everyBlock = useRef<HTMLDivElement>(null);
  const saveEvery = async (): Promise<boolean> => {
    const saved = await every.save();
    if (saved) {
      forgetPick();
      everyBlock.current?.focus();
    }
    return saved;
  };

  const chooser = people.length > 1 && (
    <HouseholdChooser people={people} userId={userId} chosenIds={chosenIds} onToggle={toggleChosen} disabled={saving} />
  );

  return (
    <div ref={block} tabIndex={-1} className="outline-none">
      <SpotFacts id={factsId} spots={spots} tone="primary" />
      {draft.folded && own && ownLabel && (
        <p className="inline-flex min-h-12 items-center gap-1.5 rounded-lg bg-brand-accent px-4 py-2 text-base font-semibold text-accent-foreground">
          {!isWaiting && <Check className="size-5 shrink-0" aria-hidden="true" />}
          {ownLabel}
        </p>
      )}
      {!draft.folded && chooser}
      {!draft.folded && (
        <ReplyButtons
          shown={draft.status}
          onChoose={(tapped) => {
            every.close();
            // One tap that saves also folds the block.
            moveFocus.current = !draft.on;
            void draft.choose(tapped).then((saved) => {
              if (saved) forgetPick();
              else moveFocus.current = false;
            });
          }}
          disabled={saving || nobody}
          off={rules.off}
          error={fieldsOpen ? null : error}
          tone="primary"
          describedBy={nobody ? hintId : rules.off.length > 0 ? factsId : undefined}
        />
      )}
      {!draft.folded && nobody && (
        <p id={hintId} className="mt-2 text-base font-semibold text-white">
          {CHOOSE_WHO}
        </p>
      )}
      {!draft.folded && rules.hostOnly && <p className="mt-2 text-base font-semibold text-white">{HOST_ONLY_LINE}</p>}
      <AnswerPlace lines={draft.folded && ownLabel === place.own ? { ...place, own: null } : place} tone="primary" />
      {fieldsOpen && (
        <AnswerFields
          form={draft}
          asks={asks}
          people={people}
          userId={userId}
          going={draft.status === "yes"}
          ceiling={rules.lowerOnly ? draft.saved : null}
          disabled={saving}
          saveLabel="Save"
          canSave={!!draft.status}
          onSave={save}
          error={error}
        />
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
          disabled={saving}
          onClick={() => {
            moveFocus.current = true;
            every.close();
            draft.reopen();
          }}
          className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-white/60 px-4 text-base font-semibold text-white transition-colors hover:bg-primary-foreground/15 disabled:opacity-60"
        >
          Change answer
        </button>
      )}
      {everyDate && (
        <div ref={everyBlock} tabIndex={-1} className="mt-6 border-t border-white/40 pt-5 outline-none">
          {draft.folded && chooser}
          <EveryDateChoice
            shown={every.shown}
            onChoose={(tapped) => {
              draft.drop();
              rsvp.clearError();
              void every.choose(tapped);
            }}
            disabled={saving}
            nobody={nobody}
            error={every.fieldsOpen ? null : every.error}
            statuses={every.statuses}
            people={people}
            userId={userId}
            refusedLines={every.refusedLines}
            tone="primary"
          >
            {every.fieldsOpen && (
              <AnswerFields
                form={every.form}
                asks={asks}
                people={people}
                userId={userId}
                going
                disabled={saving}
                saveLabel={SAVE_EVERY_DATE}
                canSave
                onSave={saveEvery}
                help={EVERY_DATE_HELP}
                error={every.error}
              />
            )}
          </EveryDateChoice>
        </div>
      )}
    </div>
  );
}
