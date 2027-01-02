import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import {
  asksAboutChildcare,
  asksForOthers,
  othersLimitLine,
  type AnswerCounts as Counts,
  type HeadCountSettings,
} from "@/shared/headCounts";
import { LOWER_ONLY_HELP } from "@/shared/spots";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Icon } from "@/ui/Icon";
import { Stepper } from "@/ui/Stepper";
import { Text } from "@/ui/Text";

/** What a Going answer is asked for: others coming, and how many kids need childcare. */
export function AnswerCounts({
  settings,
  counts,
  errors,
  onChange,
  disabled,
  ceiling = null,
}: {
  settings: HeadCountSettings;
  counts: Counts;
  errors: { others?: string; childcare?: string };
  onChange: (counts: Counts) => void;
  disabled: boolean;
  /** Set once replies have closed: no number goes above its own here. */
  ceiling?: Counts | null;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [limitPressed, setLimitPressed] = useState(false);
  const change = (next: Partial<Counts>) => {
    setLimitPressed(false);
    onChange({ ...counts, ...next });
  };
  const othersError = errors.others ?? (limitPressed ? othersLimitLine(settings.others_limit) : undefined);
  // At a closed date's number the line below already says why it stays.
  const othersMax = (key: "others_adults" | "others_kids", other: number) => {
    const most = settings.others_limit - other;
    const isCapped = !!ceiling && ceiling[key] <= most;
    return { max: isCapped ? ceiling[key] : most, onLimit: isCapped ? undefined : () => setLimitPressed(true) };
  };
  const needsChildcare = counts.childcare_kids > 0;
  const error = (text: string) => (
    <Text variant="callout" color={colors.danger} accessibilityRole="alert" accessibilityLiveRegion="polite">
      {text}
    </Text>
  );

  return (
    <View style={styles.stack} testID="answer-counts">
      {asksForOthers(settings) ? (
        <View style={styles.group}>
          <Text variant="bodyStrong" accessibilityRole="header">
            Others coming
          </Text>
          <Stepper
            label="Adults"
            value={counts.others_adults}
            onChange={(others_adults) => change({ others_adults })}
            {...othersMax("others_adults", counts.others_kids)}
            disabled={disabled}
            testID="others-adults"
          />
          <Stepper
            label="Kids"
            value={counts.others_kids}
            onChange={(others_kids) => change({ others_kids })}
            {...othersMax("others_kids", counts.others_adults)}
            disabled={disabled}
            testID="others-kids"
          />
          {othersError ? error(othersError) : null}
        </View>
      ) : null}
      {asksAboutChildcare(settings) ? (
        <View style={styles.group}>
          <Text variant="bodyStrong" accessibilityRole="header">
            Need childcare?
          </Text>
          <View style={styles.choices}>
            {[true, false].map((need) => {
              const chosen = need === needsChildcare;
              const off = disabled || (need && ceiling?.childcare_kids === 0);
              return (
                <Pressable
                  key={String(need)}
                  testID={need ? "childcare-yes" : "childcare-no"}
                  accessibilityRole="button"
                  accessibilityLabel={need ? "Yes" : "No"}
                  accessibilityHint="Need childcare?"
                  accessibilityState={{ selected: chosen, disabled: off }}
                  disabled={off}
                  onPress={() => {
                    if (!chosen) change({ childcare_kids: need ? 1 : 0 });
                  }}
                  style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || off) && styles.dim]}
                >
                  {chosen ? <Icon name="check" size={16} tintColor={colors.white} /> : null}
                  <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText}>
                    {need ? "Yes" : "No"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {needsChildcare ? (
            <Stepper
              label="How many kids?"
              value={counts.childcare_kids}
              onChange={(childcare_kids) => change({ childcare_kids })}
              min={1}
              max={ceiling?.childcare_kids}
              disabled={disabled}
              testID="childcare-kids"
            />
          ) : null}
          {errors.childcare ? error(errors.childcare) : null}
        </View>
      ) : null}
      {ceiling ? (
        <Text variant="callout" color={colors.muted}>
          {LOWER_ONLY_HELP}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: { gap: space.lg },
    group: {
      gap: space.sm,
      paddingTop: space.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    choices: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    choice: {
      minHeight: 48,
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
    chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
    dim: { opacity: 0.7 },
  }),
);
