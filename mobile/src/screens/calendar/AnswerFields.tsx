import type { ReplySummary } from "@/data/types";
import { ANSWER_REQUIRED, type AnswerAsks, type DetailsDraft } from "@/shared/answerDetails";
import { asksWithGoing, type AnswerCounts as Counts, type HeadCountSettings } from "@/shared/headCounts";
import { firstName, householdOrder } from "@/shared/householdReply";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { AnswerCounts } from "./AnswerCounts";
import { AnswerDetails } from "./AnswerDetails";

/** An answer's fields as a hook holds them: useAnswerDraft for one date, useEveryDate for all of them. */
export type FieldsForm = {
  asks: AnswerAsks;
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
};

/** What a reply says beside its answer, and its Save. */
export function AnswerFields({
  form,
  people,
  viewerId,
  going,
  ceiling = null,
  saving,
  canSave,
  saveLabel,
  help,
  onSave,
  testID,
}: {
  form: FieldsForm;
  people: ReplySummary["household"];
  viewerId: string;
  going: boolean;
  /** Set once replies have closed: no count goes above its own here. */
  ceiling?: Counts | null;
  saving: boolean;
  canSave: boolean;
  saveLabel: string;
  help?: string;
  onSave: () => void;
  testID: string;
}) {
  const colors = useColors();
  return (
    <>
      {going && asksWithGoing(form.settings) ? (
        <AnswerCounts
          settings={form.settings}
          counts={form.counts}
          errors={form.errors}
          onChange={form.setCounts}
          disabled={saving}
          ceiling={ceiling}
        />
      ) : null}
      <AnswerDetails
        asks={form.asks}
        details={form.details}
        onChange={form.setDetails}
        people={householdOrder(people, viewerId)
          .filter((person) => form.describing.includes(person.id))
          .map((person) => ({ id: person.id, name: person.id === viewerId ? "You" : firstName(person) }))}
        viewerId={viewerId}
        othersComing={form.othersComing}
        going={going}
        prefilled={form.prefilled}
        missing={form.missing}
        othersErrors={form.othersErrors}
        disabled={saving}
      />
      {/* The question itself may be scrolled away, so what stops Save is said beside it too. */}
      {form.missing.length > 0 ? (
        <Text variant="callout" color={colors.danger}>
          {ANSWER_REQUIRED}
        </Text>
      ) : null}
      {help ? <Text variant="callout">{help}</Text> : null}
      <Button label={saveLabel} busy={saving} disabled={!canSave} onPress={onSave} testID={testID} />
    </>
  );
}
