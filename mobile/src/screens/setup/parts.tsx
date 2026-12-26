import { StyleSheet, View } from "react-native";

import { SETUP_STEPS, type SetupErrors, type SetupStep } from "@/screens/setupForm";
import type { DateParts } from "@/shared/birthday";
import { colors, space } from "@/theme/tokens";
import { Field } from "@/ui/Field";
import { Text } from "@/ui/Text";

/** Where the step sits, what it is for, and what of it reaches the directory. */
export function StepIntro({ step, intro }: { step: SetupStep; intro: string }) {
  return (
    <View style={styles.intro}>
      <Text variant="caption" color={colors.muted}>
        {`Step ${SETUP_STEPS.indexOf(step) + 1} of ${SETUP_STEPS.length}`}
      </Text>
      <Text variant="body" color={colors.subtle}>
        {intro}
      </Text>
      <Text variant="callout" color={colors.muted}>
        Everything you add here shows in the directory, except a birth year, which can only go into a phone contact
        someone saves. Gender shows there only as Son or Daughter, for someone listed as a child in a household. Leave
        out anything you don’t want shown.
      </Text>
    </View>
  );
}

/** A detail the church's records lock, shown as text: there is nothing to edit. */
export function LockedValue({ label, value }: { label: string; value: string }) {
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
  return (
    <View style={styles.row}>
      <View style={styles.cell}>
        <Field
          label="Month"
          value={value.month}
          onChangeText={(month) => onChange({ ...value, month })}
          error={errors[`${prefix}_month`]}
          keyboardType="number-pad"
          testID={`setup-${prefix}-month`}
        />
      </View>
      <View style={styles.cell}>
        <Field
          label="Day"
          value={value.day}
          onChangeText={(day) => onChange({ ...value, day })}
          error={errors[`${prefix}_day`]}
          keyboardType="number-pad"
          testID={`setup-${prefix}-day`}
        />
      </View>
      {hideYear ? null : (
        <View style={styles.cell}>
          <Field
            label="Year"
            value={value.year}
            onChangeText={(year) => onChange({ ...value, year })}
            error={errors[`${prefix}_year`]}
            keyboardType="number-pad"
          />
        </View>
      )}
    </View>
  );
}

/** A failed write's message, read out when it appears. */
export function Failure({ message }: { message: string | null }) {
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
