import { useRef } from "react";
import { Platform, StyleSheet, useWindowDimensions, View, type TextInputInstance } from "react-native";

import { SETUP_STEPS, type SetupErrors, type SetupStep } from "@/screens/setupForm";
import type { DateParts } from "@/shared/birthday";
import { SETUP_NOTICE } from "@/shared/familyLinks";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

/** Where the step sits, what it is for, and what of it reaches the directory. */
export function StepIntro({ step, intro }: { step: SetupStep; intro: string }) {
  const colors = useColors();
  return (
    <View style={styles.intro}>
      <Text variant="caption" color={colors.muted}>
        {`Step ${SETUP_STEPS.indexOf(step) + 1} of ${SETUP_STEPS.length}`}
      </Text>
      <Text variant="body" color={colors.subtle}>
        {intro}
      </Text>
      <Text variant="callout" color={colors.muted}>
        {step === "Household"
          ? SETUP_NOTICE
          : "Everything you add here shows in the directory, except a birth year, which can only go into a phone contact someone saves. Gender shows there only as Son or Daughter, for someone listed as a child in a household or under Family. Leave out anything you don’t want shown."}
      </Text>
    </View>
  );
}

/** A detail the church's records lock, shown as text: there is nothing to edit. */
export function LockedValue({ label, value }: { label: string; value: string }) {
  const colors = useColors();
  return (
    <View style={styles.locked}>
      <Text variant="label" color={colors.subtle}>
        {label}
      </Text>
      <Text variant="body">{value || "Not given"}</Text>
      <Text variant="caption" color={colors.muted}>
        Managed by your church
      </Text>
    </View>
  );
}

// The iPhone's number pad has no action key. Android's has one, which goes through the boxes in order.
const NEXT = { returnKeyType: "next", submitBehavior: "submit" } as const;
const LAST = { returnKeyType: "done" } as const;

/** The narrowest box that shows four digits and its own padding on Android; the boxes wrap when three no longer fit. */
const yearWidth = (fontScale: number) => Math.max(90, Math.ceil(30 + 44 * fontScale));

/**
 * Month, day and optional year as numbers, the way Edit profile asks for a
 * birthday. `prefix` is the column prefix its errors are keyed by.
 */
export function DateFields({
  prefix,
  value,
  onChange,
  errors,
  hideYear = false,
}: {
  prefix: "birth" | "anniversary";
  value: DateParts;
  onChange: (value: DateParts) => void;
  errors: SetupErrors;
  hideYear?: boolean;
}) {
  const android = Platform.OS === "android";
  const { fontScale } = useWindowDimensions();
  const cell = [styles.cell, android && { flexBasis: yearWidth(fontScale) }];
  const dayBox = useRef<TextInputInstance>(null);
  const yearBox = useRef<TextInputInstance>(null);
  return (
    <View style={styles.row}>
      <View style={cell}>
        <Field
          label="Month"
          value={value.month}
          onChangeText={(month) => onChange({ ...value, month })}
          error={errors[`${prefix}_month`]}
          keyboardType="number-pad"
          testID={`setup-${prefix}-month`}
          {...(android && { ...NEXT, onSubmitEditing: () => dayBox.current?.focus() })}
        />
      </View>
      <View style={cell}>
        <Field
          ref={dayBox}
          label="Day"
          value={value.day}
          onChangeText={(day) => onChange({ ...value, day })}
          error={errors[`${prefix}_day`]}
          keyboardType="number-pad"
          testID={`setup-${prefix}-day`}
          {...(android && (hideYear ? LAST : { ...NEXT, onSubmitEditing: () => yearBox.current?.focus() }))}
        />
      </View>
      {hideYear ? null : (
        <View style={cell}>
          <Field
            ref={yearBox}
            label="Year"
            value={value.year}
            onChangeText={(year) => onChange({ ...value, year })}
            error={errors[`${prefix}_year`]}
            keyboardType="number-pad"
            {...(android && LAST)}
          />
        </View>
      )}
    </View>
  );
}

/** A failed write's message, read out when it appears. */
export function Failure({ message }: { message: string | null }) {
  const colors = useColors();
  if (!message) return null;
  return (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite" selectable>
      {message}
    </Text>
  );
}

const styles = StyleSheet.create({
  intro: { gap: space.sm },
  locked: { gap: space.xs },
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { flexGrow: 1, flexBasis: 90 },
});
