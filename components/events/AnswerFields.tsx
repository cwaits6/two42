import { useEffect, useRef, useState } from "react";
import { AnswerCounts } from "@/components/events/AnswerCounts";
import { AnswerDetails, othersFieldId, questionFieldId } from "@/components/events/AnswerDetails";
import type { AnswerAsks, DetailsDraft } from "@/lib/events/answerDetails";
import { asksWithGoing, type AnswerCounts as Counts, type HeadCountSettings } from "@/lib/events/headCounts";
import { firstName, householdOrder, type HouseholdPerson } from "@/lib/events/householdReply";

/** An answer's fields as a hook holds them: useAnswerDraft for one date, useEveryDate for all of them. */
export interface AnswerForm {
  settings: HeadCountSettings;
  counts: Counts;
  errors: { others?: string; childcare?: string };
  setCounts: (counts: Counts) => void;
  details: DetailsDraft;
  setDetails: (details: DetailsDraft) => void;
  /** Whose food needs and choices the fields ask for. */
  describing: readonly string[];
  othersComing: number | null;
  prefilled: boolean;
  missing: readonly string[];
  othersErrors: Readonly<Record<string, string>>;
}

interface AnswerFieldsProps {
  form: AnswerForm;
  asks: AnswerAsks;
  people: readonly HouseholdPerson[];
  userId: string;
  going: boolean;
  /** Set once replies have closed: no count goes above its own here. */
  ceiling?: Counts | null;
  disabled: boolean;
  saveLabel: string;
  canSave: boolean;
  /** True once it is stored. */
  onSave: () => Promise<boolean>;
  help?: string;
  error: string | null;
}

/** What a reply says beside its answer, and its Save. */
export function AnswerFields({
  form,
  asks,
  people,
  userId,
  going,
  ceiling = null,
  disabled,
  saveLabel,
  canSave,
  onSave,
  help,
  error,
}: AnswerFieldsProps) {
  // A refused Save: focus goes to the first wrong count, else the first required question left empty, else the first wrong count of others.
  const countsRef = useRef<HTMLDivElement>(null);
  const [saveTries, setSaveTries] = useState(0);
  const firstMissing = form.missing[0];
  const firstWrongOthers = asks.questions.find((q) => form.othersErrors[q.id])?.id;
  useEffect(() => {
    if (saveTries === 0) return;
    const wrongCount = countsRef.current?.querySelector<HTMLElement>("[data-wrong] button:not(:disabled)");
    if (wrongCount) wrongCount.focus();
    else if (firstMissing) document.getElementById(questionFieldId(firstMissing))?.focus();
    else if (firstWrongOthers) {
      document.getElementById(othersFieldId(firstWrongOthers))?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    }
    // Only a press moves focus, never an answer cleared since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveTries]);

  return (
    <>
      {going && asksWithGoing(form.settings) && (
        <div ref={countsRef}>
          <AnswerCounts
            settings={form.settings}
            counts={form.counts}
            errors={form.errors}
            onChange={form.setCounts}
            disabled={disabled}
            ceiling={ceiling}
          />
        </div>
      )}
      <AnswerDetails
        asks={asks}
        details={form.details}
        onChange={form.setDetails}
        people={householdOrder(people, userId)
          .filter((p) => form.describing.includes(p.id))
          .map((p) => ({ id: p.id, name: p.id === userId ? "You" : firstName(p) }))}
        viewerId={userId}
        othersComing={form.othersComing}
        going={going}
        prefilled={form.prefilled}
        missing={form.missing}
        othersErrors={form.othersErrors}
        disabled={disabled}
      />
      {help && <p className="mt-4 text-base text-white">{help}</p>}
      <button
        type="button"
        disabled={disabled || !canSave}
        onClick={async () => {
          if (!(await onSave())) setSaveTries((tries) => tries + 1);
        }}
        className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-white px-4 text-base font-bold text-brand-clay-deep transition-opacity hover:opacity-85 disabled:opacity-60"
      >
        {saveLabel}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-base font-semibold text-white">
          {error}
        </p>
      )}
    </>
  );
}
