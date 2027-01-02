import { randomUUID } from "expo-crypto";
import { Pressable, StyleSheet, View } from "react-native";

import {
  ADD_CHOICE,
  ADD_QUESTION,
  ANSWERED_HELP,
  ASK_FOOD_NEEDS_LABEL,
  CHOICE_LIMIT,
  CHOICE_MAX,
  choiceLabel,
  DELETE_ANSWERED_TITLE,
  DELETE_QUESTION,
  deleteChoiceLabel,
  KIND_LABELS,
  newQuestion,
  PROMPT_MAX,
  QUESTION_LABEL,
  QUESTION_LIMIT,
  QUESTIONS_HELP,
  QUESTIONS_TITLE,
  REQUIRED_LABEL,
  withKind,
  type EventQuestion,
  type QuestionKind,
} from "@/shared/questions";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { showDialog } from "@/ui/dialog";
import { Field } from "@/ui/Field";
import { Icon } from "@/ui/Icon";
import { Segmented } from "@/ui/Segmented";
import { SwitchRow } from "@/ui/SwitchRow";
import { Text } from "@/ui/Text";

const KINDS = (Object.keys(KIND_LABELS) as QuestionKind[]).map((value) => ({ value, label: KIND_LABELS[value] }));

/** What hosts ask with an answer. Shown while Ask for RSVPs is on, for every date of an event. */
export function QuestionsSection({
  questions,
  onChange,
  foodNeeds,
  onFoodNeedsChange,
  errors,
  stored = [],
  answeredIds = [],
  onDeleteAnswered,
  disabled,
}: {
  questions: readonly EventQuestion[];
  onChange: (questions: EventQuestion[]) => void;
  foodNeeds: boolean;
  onFoodNeedsChange: (on: boolean) => void;
  /** By the id of the question or choice each belongs to. */
  errors: Readonly<Record<string, string>>;
  /** The questions as last read; none for an event being added. */
  stored?: readonly EventQuestion[];
  /** The stored questions someone has answered. */
  answeredIds?: readonly string[];
  /** Deletes an answered question and its answers at once, once confirmed. */
  onDeleteAnswered?: (id: string) => void;
  disabled: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const replace = (next: EventQuestion) => onChange(questions.map((q) => (q.id === next.id ? next : q)));
  const drop = (id: string) => onChange(questions.filter((q) => q.id !== id));
  const confirmDelete = (id: string) =>
    showDialog(DELETE_ANSWERED_TITLE, undefined, [
      { text: "Cancel", style: "cancel" },
      { text: DELETE_QUESTION, style: "destructive", onPress: () => onDeleteAnswered?.(id) },
    ]);

  return (
    <Card testID="event-questions">
      <Text variant="heading">{QUESTIONS_TITLE}</Text>
      <Text variant="callout" color={colors.muted}>
        {QUESTIONS_HELP}
      </Text>
      {questions.map((question, index) => {
        const saved = stored.find((q) => q.id === question.id);
        const answered = !!saved && answeredIds.includes(question.id);
        const name = `question-${index + 1}`;
        const requiredOff = disabled || (answered && !saved.is_required);
        return (
          <View key={question.id} style={styles.question} testID={name}>
            {answered ? (
              <Text variant="callout" color={colors.muted}>
                {ANSWERED_HELP}
              </Text>
            ) : null}
            <Field
              label={QUESTION_LABEL}
              value={question.prompt}
              onChangeText={(prompt) => replace({ ...question, prompt })}
              maxLength={PROMPT_MAX}
              error={errors[question.id]}
              editable={!disabled}
              testID={`${name}-prompt`}
            />
            {answered ? (
              <Text variant="bodyStrong">{KIND_LABELS[question.kind]}</Text>
            ) : (
              <Segmented
                options={KINDS}
                value={question.kind}
                onChange={(kind) => replace(withKind(question, kind, randomUUID))}
                disabled={disabled}
              />
            )}
            {question.kind === "choice"
              ? question.choices.map((choice, i) => {
                  const canDelete = question.choices.length > 1 && !(answered && saved.choices.some((c) => c.id === choice.id));
                  return (
                    <View key={choice.id} style={styles.choice}>
                      <View style={styles.choiceField}>
                        <Field
                          label={choiceLabel(i)}
                          value={choice.label}
                          onChangeText={(label) =>
                            replace({ ...question, choices: question.choices.map((c) => (c.id === choice.id ? { ...c, label } : c)) })
                          }
                          maxLength={CHOICE_MAX}
                          error={errors[choice.id]}
                          editable={!disabled}
                          testID={`${name}-choice-${i + 1}`}
                        />
                      </View>
                      {canDelete ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={deleteChoiceLabel(i)}
                          accessibilityState={{ disabled }}
                          disabled={disabled}
                          onPress={() => replace({ ...question, choices: question.choices.filter((c) => c.id !== choice.id) })}
                          style={({ pressed }) => [styles.deleteChoice, (pressed || disabled) && styles.dim]}
                        >
                          <Icon name="close" size={20} tintColor={colors.muted} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })
              : null}
            {question.kind === "choice" && question.choices.length < CHOICE_LIMIT ? (
              <Button
                kind="secondary"
                label={ADD_CHOICE}
                disabled={disabled}
                onPress={() => replace({ ...question, choices: [...question.choices, { id: randomUUID(), label: "" }] })}
                testID={`${name}-add-choice`}
              />
            ) : null}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={REQUIRED_LABEL}
              accessibilityState={{ checked: question.is_required, disabled: requiredOff }}
              disabled={requiredOff}
              onPress={() => replace({ ...question, is_required: !question.is_required })}
              style={({ pressed }) => [styles.required, (pressed || requiredOff) && styles.dim]}
              testID={`${name}-required`}
            >
              <Icon
                name={question.is_required ? "checkboxChecked" : "checkbox"}
                size={24}
                tintColor={question.is_required ? colors.clayText : colors.muted}
              />
              <Text variant="body">{REQUIRED_LABEL}</Text>
            </Pressable>
            <Button
              kind="secondary"
              label={DELETE_QUESTION}
              disabled={disabled}
              onPress={() => (answered ? confirmDelete(question.id) : drop(question.id))}
              testID={`${name}-delete`}
            />
          </View>
        );
      })}
      {questions.length < QUESTION_LIMIT ? (
        <Button
          kind="secondary"
          label={ADD_QUESTION}
          disabled={disabled}
          onPress={() => onChange([...questions, newQuestion(randomUUID())])}
          testID="event-add-question"
        />
      ) : null}
      <SwitchRow
        label={ASK_FOOD_NEEDS_LABEL}
        value={foodNeeds}
        onChange={onFoodNeedsChange}
        disabled={disabled}
        testID="event-ask-food-needs"
      />
    </Card>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    question: {
      gap: space.md,
      padding: space.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.hairline,
    },
    choice: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
    choiceField: { flex: 1 },
    deleteChoice: { width: 48, height: 52, alignItems: "center", justifyContent: "center" },
    required: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.md },
    dim: { opacity: 0.6 },
  }),
);
