import { Pressable, StyleSheet, View } from "react-native";

import type { ReplySummary, RsvpStatus } from "@/data/types";
import { ANSWER_REQUIRED } from "@/shared/answerDetails";
import { asksWithGoing, countsLines, type HeadCountSettings } from "@/shared/headCounts";
import { firstName, householdOrder, householdSummary } from "@/shared/householdReply";
import { displayName } from "@/shared/names";
import { HOST_ONLY_LINE, placeLines, type DateSpots } from "@/shared/spots";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { AnswerCounts } from "./AnswerCounts";
import { AnswerDetails } from "./AnswerDetails";
import { AnswerPlace, SpotFacts } from "./AnswerStatus";
import { curly } from "./curly";
import { heldStatuses } from "./householdReplies";
import { useAnswerDraft, type SaveAnswer } from "./useAnswerDraft";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "yes", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "no", label: "Can’t go" },
];

/**
 * The answer on an event's page: who the reply is for, when there is anyone
 * else to choose, the reply itself, and what the household has answered. The
 * chosen answer carries a check mark, never color alone. When the event asks
 * for anything, or once the block is opened again, an answer waits for Save.
 * The block folds once the member has answered.
 */
export function EventAnswer({
  replies,
  viewerId,
  chosenIds,
  saving,
  settings,
  spots,
  goingPicked = false,
  onToggle,
  onChooseOnlySelf,
  onSave,
}: {
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  /** The answer being saved, or none. */
  saving: RsvpStatus | null;
  settings: HeadCountSettings;
  spots: DateSpots;
  /** Opened by a quick Going: it is picked and its fields are open, and nothing is saved. */
  goingPicked?: boolean;
  onToggle: (id: string) => void;
  onChooseOnlySelf: () => void;
  onSave: SaveAnswer;
}) {
  const statuses = heldStatuses(replies, viewerId);
  const draft = useAnswerDraft({ settings, replies, viewerId, chosenIds, saving: !!saving, goingPicked, spots, onSave, onChooseOnlySelf });
  const { rules } = draft;
  const shown = draft.status;
  const nobody = chosenIds.length === 0;
  const off = !!saving || nobody;
  const waitingIds = replies.waitingIds ?? [];
  const isWaiting = waitingIds.includes(viewerId);
  const summary = householdSummary(
    { ...statuses, ...Object.fromEntries(waitingIds.map((id) => [id, null])) },
    viewerId,
    replies.household,
  );
  const place = placeLines(spots, { status: replies.mine, isWaiting }, viewerId);
  const label = (status: RsvpStatus) => CHOICES.find((c) => c.status === status)!.label;
  const answerFor = householdOrder(replies.household, viewerId)
    .filter((person) => draft.describing.includes(person.id))
    .map((person) => ({ id: person.id, name: person.id === viewerId ? "You" : firstName(person) }));
  const foldedLabel = place.own ? curly(place.own) : replies.mine && !isWaiting ? label(replies.mine) : null;
  if (draft.folded) {
    return (
      <View style={styles.stack} testID="answer-folded">
        <SpotFacts spots={spots} />
        {foldedLabel ? (
          <View style={styles.foldedAnswer} testID="folded-answer">
            {isWaiting ? null : <Icon name="check" size={18} tintColor={colors.clayText} />}
            <Text variant="bodyStrong" style={styles.name}>
              {foldedLabel}
            </Text>
          </View>
        ) : null}
        <AnswerPlace lines={{ ...place, own: null }} />
        <View style={styles.summary} testID="household-summary" accessibilityLiveRegion="polite">
          {summary.map(({ status, names }) => (
            <Text key={status} variant="callout">
              {`${label(status)}: ${names}`}
            </Text>
          ))}
          {countsLines(draft.saved).map((line) => (
            <Text key={line} variant="callout">
              {line}
            </Text>
          ))}
        </View>
        <Button kind="secondary" label="Change answer" onPress={draft.reopen} testID="event-change-answer" />
      </View>
    );
  }
  return (
    <View style={styles.stack}>
      <SpotFacts spots={spots} />
      {replies.household.length > 1 ? (
        <View style={styles.people} testID="reply-for">
          <Text variant="bodyStrong">Who is this reply for?</Text>
          {householdOrder(replies.household, viewerId).map((person) => {
            const chosen = chosenIds.includes(person.id);
            const name = person.id === viewerId ? "You" : displayName(person);
            return (
              <Pressable
                key={person.id}
                testID={person.id === viewerId ? "reply-for-you" : "reply-for-other"}
                accessibilityRole="checkbox"
                accessibilityLabel={name}
                accessibilityState={{ checked: chosen, disabled: !!saving }}
                disabled={!!saving}
                onPress={() => onToggle(person.id)}
                style={({ pressed }) => [styles.person, chosen && styles.personChosen, (pressed || !!saving) && styles.dim]}
              >
                <Icon
                  name={chosen ? "checkboxChecked" : "checkbox"}
                  size={24}
                  tintColor={chosen ? colors.clayText : colors.muted}
                />
                <Text variant="body" style={styles.name}>
                  {name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.choices}>
        {CHOICES.map((choice) => {
          const chosen = shown === choice.status;
          const disabled = off || rules.off.includes(choice.status);
          return (
            <Pressable
              key={choice.status}
              testID={`event-reply-${choice.status}`}
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              accessibilityHint={nobody ? "Choose who this reply is for." : undefined}
              accessibilityState={{ selected: chosen, disabled, busy: saving === choice.status }}
              disabled={disabled}
              onPress={() => draft.choose(choice.status)}
              style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || disabled) && styles.dim]}
            >
              {chosen ? <Icon name="check" size={16} tintColor={colors.white} /> : null}
              <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText}>
                {choice.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {nobody ? <Text variant="callout">Choose who this reply is for.</Text> : null}
      {rules.hostOnly ? <Text variant="callout">{HOST_ONLY_LINE}</Text> : null}
      <AnswerPlace lines={place} />
      {draft.fieldsOpen && shown === "yes" && asksWithGoing(draft.settings) ? (
        <AnswerCounts
          settings={draft.settings}
          counts={draft.counts}
          errors={draft.errors}
          onChange={draft.setCounts}
          disabled={!!saving}
          ceiling={rules.lowerOnly ? draft.saved : null}
        />
      ) : null}
      {draft.fieldsOpen ? (
        <AnswerDetails
          asks={draft.asks}
          details={draft.details}
          onChange={draft.setDetails}
          people={answerFor}
          viewerId={viewerId}
          othersComing={draft.othersComing}
          going={shown === "yes"}
          prefilled={draft.prefilled}
          missing={draft.missing}
          othersErrors={draft.othersErrors}
          disabled={!!saving}
        />
      ) : null}
      {/* The question itself may be scrolled away, so what stops Save is said beside it too. */}
      {draft.missing.length > 0 ? (
        <Text variant="callout" color={colors.danger}>
          {ANSWER_REQUIRED}
        </Text>
      ) : null}
      {draft.fieldsOpen ? (
        <Button label="Save" busy={!!saving} disabled={!shown} onPress={draft.save} testID="event-save-answer" />
      ) : null}
      {summary.length > 0 ? (
        <View style={styles.summary} testID="household-summary" accessibilityLiveRegion="polite">
          {summary.map(({ status, names }) => (
            <Text key={status} variant="callout">
              {`${label(status)}: ${names}`}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  people: { gap: space.sm },
  person: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.field,
  },
  personChosen: { borderColor: colors.clayText },
  // Wraps inside the row, so a long name grows the row instead of leaving it.
  name: { flexShrink: 1 },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: {
    minHeight: 48,
    flexDirection: "row",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.field,
    justifyContent: "center",
    flexGrow: 1,
    alignItems: "center",
    gap: space.xs,
  },
  chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
  dim: { opacity: 0.7 },
  summary: { gap: space.xs },
  foldedAnswer: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
