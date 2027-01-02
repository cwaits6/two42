import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import {
  ANSWER_REQUIRED,
  FOOD_LABEL,
  FOOD_MAX,
  FOOD_PREFILLED,
  KEEPS_SAVED,
  NO_PERSON_DETAILS,
  NOTE_HELP,
  NOTE_LABEL,
  NOTE_MAX,
  OTHERS_COMING,
  OTHERS_TOO_MANY,
  othersChosen,
  SHORT_ANSWER_MAX,
  type AnswerAsks,
  type DetailsDraft,
  type PersonDetails,
} from "@/shared/answerDetails";
import { REQUIRED_LABEL, type EventQuestion } from "@/shared/questions";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { besideReadOut } from "@/ui/liveRegion";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Stepper } from "@/ui/Stepper";
import { Text } from "@/ui/Text";

/** Why the answer can't be saved as it is, read out when it appears unless the page reads it for several lines at once. */
export function ErrorLine({ text, isReadByPage = false }: { text: string; isReadByPage?: boolean }) {
  const colors = useColors();
  useReadOutOnAndroid(isReadByPage ? null : text);
  return (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion={besideReadOut()}>
      {text}
    </Text>
  );
}

/** What an answer says to the hosts: food needs, the hosts' questions and a note. */
export function AnswerDetails({
  asks,
  details,
  onChange,
  people,
  viewerId,
  othersComing,
  going,
  prefilled,
  missing,
  othersErrors,
  disabled,
}: {
  asks: AnswerAsks;
  details: DetailsDraft;
  onChange: (details: DetailsDraft) => void;
  /** The people the answer names, the member first; `name` is "You" for them. */
  people: { id: string; name: string }[];
  viewerId: string;
  /** How many others come with it; null when this form doesn't ask. */
  othersComing: number | null;
  /** A required question holds up this answer, so it is marked. */
  going: boolean;
  /** The member's own food needs came from Supper club. */
  prefilled: boolean;
  /** Required questions left empty, once Save was pressed. */
  missing: readonly string[];
  othersErrors: Readonly<Record<string, string>>;
  disabled: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  // One person answering for themselves needs no name on their fields.
  const named = people.length > 1 || people.some((p) => p.id !== viewerId);
  const setPerson = (personId: string, next: Partial<PersonDetails>) =>
    onChange({
      ...details,
      people: { ...details.people, [personId]: { ...(details.people[personId] ?? NO_PERSON_DETAILS), ...next } },
    });
  // Once, however many questions are empty.
  useReadOutOnAndroid(missing.length > 0 ? ANSWER_REQUIRED : null);
  const who = (personId: string) => (personId === viewerId ? "you" : "other");

  return (
    <View style={styles.stack} testID="answer-details">
      {asks.foodNeeds ? (
        <View style={styles.group}>
          {people.map((person) => (
            <Field
              key={person.id}
              label={named ? `${FOOD_LABEL}: ${person.name}` : FOOD_LABEL}
              value={details.people[person.id]?.foodNeeds ?? ""}
              onChangeText={(foodNeeds) => setPerson(person.id, { foodNeeds })}
              hint={person.id !== viewerId ? KEEPS_SAVED : prefilled ? FOOD_PREFILLED : undefined}
              maxLength={FOOD_MAX}
              multiline
              style={styles.shortField}
              editable={!disabled}
              testID={`answer-food-${who(person.id)}`}
            />
          ))}
        </View>
      ) : null}
      {asks.questions.map((question, index) => {
        const required = going && question.is_required;
        const prompt = required ? `${question.prompt} · ${REQUIRED_LABEL}` : question.prompt;
        const error = missing.includes(question.id) ? ANSWER_REQUIRED : null;
        const name = `answer-question-${index + 1}`;
        if (question.kind === "short_answer") {
          return (
            <View key={question.id} style={styles.group}>
              <Field
                label={prompt}
                value={details.shortAnswers[question.id] ?? ""}
                onChangeText={(answer) =>
                  onChange({ ...details, shortAnswers: { ...details.shortAnswers, [question.id]: answer } })
                }
                maxLength={SHORT_ANSWER_MAX}
                error={error}
                editable={!disabled}
                testID={name}
              />
            </View>
          );
        }
        return (
          <View key={question.id} style={styles.group} testID={name}>
            <Text variant="bodyStrong">{prompt}</Text>
            {people.map((person) => {
              const picked = details.people[person.id]?.choices[question.id];
              return (
                <View key={person.id} style={styles.person}>
                  {named ? <Text variant="body">{person.name}</Text> : null}
                  <View style={styles.choices}>
                    {question.choices.map((choice, i) => {
                      const chosen = picked === choice.id;
                      return (
                        <Pressable
                          key={choice.id}
                          testID={`${name}-${who(person.id)}-${i + 1}`}
                          accessibilityRole="button"
                          accessibilityLabel={named ? `${choice.label}, ${person.name}` : choice.label}
                          accessibilityHint={question.prompt}
                          accessibilityState={{ selected: chosen, disabled }}
                          disabled={disabled}
                          onPress={() => {
                            const choices = { ...(details.people[person.id]?.choices ?? {}) };
                            // Tapping the picked one again clears it.
                            if (chosen) delete choices[question.id];
                            else choices[question.id] = choice.id;
                            setPerson(person.id, { choices });
                          }}
                          style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || disabled) && styles.dim]}
                        >
                          {chosen ? <Icon name="check" size={16} tintColor={colors.white} /> : null}
                          <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText} style={styles.choiceLabel}>
                            {choice.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {person.id === viewerId ? (
                    error ? <ErrorLine text={error} isReadByPage /> : null
                  ) : (
                    <Text variant="caption" color={colors.muted}>
                      {KEEPS_SAVED}
                    </Text>
                  )}
                </View>
              );
            })}
            {othersComing ? (
              <OthersChoices
                name={name}
                question={question}
                others={details.others}
                coming={othersComing}
                error={othersErrors[question.id]}
                disabled={disabled}
                onChange={(others) => onChange({ ...details, others })}
              />
            ) : null}
          </View>
        );
      })}
      <View style={styles.group}>
        <Field
          label={NOTE_LABEL}
          value={details.note}
          onChangeText={(note) => onChange({ ...details, note })}
          hint={NOTE_HELP}
          maxLength={NOTE_MAX}
          multiline
          style={styles.noteField}
          editable={!disabled}
          testID="answer-note"
        />
      </View>
    </View>
  );
}

/** How many of the others coming have each choice. */
function OthersChoices({
  name,
  question,
  others,
  coming,
  error,
  disabled,
  onChange,
}: {
  name: string;
  question: EventQuestion;
  others: Readonly<Record<string, number>>;
  coming: number;
  error: string | undefined;
  disabled: boolean;
  onChange: (others: Record<string, number>) => void;
}) {
  const styles = useStyles();
  const [limitPressed, setLimitPressed] = useState(false);
  const left = coming - othersChosen(question, others);
  const shown = error ?? (limitPressed && left <= 0 ? OTHERS_TOO_MANY : null);
  return (
    <View style={styles.person}>
      <Text variant="body">{OTHERS_COMING}</Text>
      {question.choices.map((choice, i) => {
        const people = others[choice.id] ?? 0;
        return (
          <Stepper
            key={choice.id}
            label={choice.label}
            value={people}
            onChange={(next) => {
              setLimitPressed(false);
              onChange({ ...others, [choice.id]: next });
            }}
            max={Math.max(people + left, 0)}
            onLimit={() => setLimitPressed(true)}
            disabled={disabled}
            testID={`${name}-others-${i + 1}`}
          />
        );
      })}
      {shown ? <ErrorLine text={shown} /> : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: { gap: space.lg },
    group: {
      gap: space.md,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    person: { gap: space.sm },
    shortField: { minHeight: 52 },
    noteField: { minHeight: 96 },
    choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    choice: {
      minHeight: 48,
      maxWidth: "100%",
      flexDirection: "row",
      flexGrow: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
    },
    choiceLabel: { flexShrink: 1 },
    chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
    dim: { opacity: 0.7 },
  }),
);
