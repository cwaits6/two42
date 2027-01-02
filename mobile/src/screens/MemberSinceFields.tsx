import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { MONTHS } from "@/shared/birthday";
import {
  DAY_LABEL,
  MONTH_LABEL,
  NO_DATE,
  YEAR_LABEL,
  type MemberSinceErrors,
  type MemberSinceParts,
} from "@/shared/memberSince";
import { space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText, useStacked } from "@/ui/AdaptiveRow";
import { Field } from "@/ui/Field";
import { Row, RowGroup } from "@/ui/Row";
import { Text } from "@/ui/Text";

import { ChoiceRows } from "./groupSettings/ChoiceRows";

const MONTH_CHOICES = [{ value: "", label: NO_DATE }, ...MONTHS];

/**
 * The three parts of a Member since date. The month opens a list in place; "No date" there blanks
 * the day and year with it, so a save clears the whole date. `testID` prefixes each part's id.
 */
export function MemberSinceFields({
  parts,
  errors,
  disabled,
  onChange,
  testID,
  spokenFor,
}: {
  parts: MemberSinceParts;
  errors: MemberSinceErrors;
  disabled?: boolean;
  onChange: (parts: MemberSinceParts) => void;
  testID: string;
  /** Names the date to VoiceOver on a form with other dates, such as "Member since, Group A". */
  spokenFor?: string;
}) {
  const colors = useColors();
  const spoken = (label: string) => (spokenFor ? `${label}, ${spokenFor}` : label);
  const [choosing, setChoosing] = useState(false);
  // One under the other, Android draws a box only as wide as what is typed in it.
  const part = [adaptiveText, useStacked() && Platform.OS === "android" && styles.wholeRow];
  const chosen = MONTHS.find((m) => m.value === parts.month.trim())?.label ?? NO_DATE;
  return (
    <View style={styles.stack}>
      {choosing ? (
        <ChoiceRows
          title={MONTH_LABEL}
          options={MONTH_CHOICES}
          value={parts.month.trim()}
          disabled={disabled}
          testID={`${testID}-month`}
          onChange={(month) => {
            setChoosing(false);
            onChange(month ? { ...parts, month } : { month: "", day: "", year: "" });
          }}
        />
      ) : (
        <RowGroup>
          <Row
            label={MONTH_LABEL}
            detail={chosen}
            disabled={disabled}
            onPress={() => setChoosing(true)}
            accessibilityLabel={spokenFor ? `${MONTH_LABEL}, ${chosen}, ${spokenFor}` : undefined}
            accessibilityHint="Opens the list of months"
            testID={`${testID}-month`}
          />
        </RowGroup>
      )}
      {errors.month ? (
        <Text variant="caption" color={colors.danger} accessibilityRole="alert">
          {errors.month}
        </Text>
      ) : null}
      <AdaptiveRow style={styles.parts}>
        <View style={part}>
          <Field
            label={DAY_LABEL}
            accessibilityLabel={spoken(DAY_LABEL)}
            value={parts.day}
            onChangeText={(day) => onChange({ ...parts, day })}
            keyboardType="number-pad"
            maxLength={2}
            editable={!disabled}
            error={errors.day}
            testID={`${testID}-day`}
          />
        </View>
        <View style={part}>
          <Field
            label={YEAR_LABEL}
            accessibilityLabel={spoken(YEAR_LABEL)}
            value={parts.year}
            onChangeText={(year) => onChange({ ...parts, year })}
            keyboardType="number-pad"
            maxLength={4}
            editable={!disabled}
            error={errors.year}
            testID={`${testID}-year`}
          />
        </View>
      </AdaptiveRow>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.sm },
  wholeRow: { alignSelf: "stretch" },
  parts: { gap: space.lg, alignItems: "flex-start" },
});
