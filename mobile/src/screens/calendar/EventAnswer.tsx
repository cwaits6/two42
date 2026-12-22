import { Pressable, StyleSheet, View } from "react-native";

import type { ReplySummary, RsvpStatus } from "@/data/types";
import { countsLines, type HeadCountSettings } from "@/shared/headCounts";
import { householdOrder, householdSummary } from "@/shared/householdReply";
import { displayName } from "@/shared/names";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { AnswerCounts } from "./AnswerCounts";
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
 * for anything with Going, an answer waits for Save and the block then folds.
 */
export function EventAnswer({
  replies,
  viewerId,
  chosenIds,
  saving,
  settings,
  onToggle,
  onSave,
}: {
  replies: ReplySummary;
  viewerId: string;
  chosenIds: string[];
  /** The answer being saved, or none. */
  saving: RsvpStatus | null;
  settings: HeadCountSettings;
  onToggle: (id: string) => void;
  onSave: SaveAnswer;
}) {
  const statuses = heldStatuses(replies, viewerId);
  const draft = useAnswerDraft({ settings, replies, viewerId, chosenIds, saving: !!saving, onSave });
  const shown = draft.status;
  const nobody = chosenIds.length === 0;
  const off = !!saving || nobody;
  const summary = householdSummary(statuses, viewerId, replies.household);
  const label = (status: RsvpStatus) => CHOICES.find((c) => c.status === status)!.label;
  if (draft.folded) {
    return (
      <View style={styles.stack} testID="answer-folded">
        {replies.mine ? (
          <View style={styles.foldedAnswer}>
            <Icon name="check" size={18} tintColor={colors.clayText} />
            <Text variant="bodyStrong">{label(replies.mine)}</Text>
          </View>
        ) : null}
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
          return (
            <Pressable
              key={choice.status}
              testID={`event-reply-${choice.status}`}
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              accessibilityHint={nobody ? "Choose who this reply is for." : undefined}
              accessibilityState={{ selected: chosen, disabled: off, busy: saving === choice.status }}
              disabled={off}
              onPress={() => draft.choose(choice.status)}
              style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || off) && styles.dim]}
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
      {draft.on && !nobody && shown === "yes" ? (
        <AnswerCounts settings={settings} counts={draft.counts} errors={draft.errors} onChange={draft.setCounts} disabled={!!saving} />
      ) : null}
      {draft.on && !nobody && shown ? (
        <Button label="Save" busy={!!saving} onPress={draft.save} testID="event-save-answer" />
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
