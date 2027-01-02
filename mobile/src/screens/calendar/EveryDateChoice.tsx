import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import {
  EVERY_DATE_LABEL,
  EVERY_DATE_LABELS,
  EVERY_DATE_SELECTED,
  everyDateSummary,
  type EveryDateStatus,
} from "@/shared/everyDate";
import type { HeldStatuses, HouseholdPerson } from "@/shared/householdReply";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Icon } from "@/ui/Icon";
import { Text } from "@/ui/Text";

import { curly } from "./curly";
import { CHOOSE_WHO } from "./HouseholdChooser";

const STATUSES: readonly EveryDateStatus[] = ["yes", "no"];

/** Going, or Can't go, to every date of a repeating event, and who in the household has said so. */
export function EveryDateChoice({
  shown,
  busy,
  disabled = false,
  nobody = false,
  onChoose,
  statuses,
  people,
  viewerId,
  refusedLines = [],
  children,
}: {
  shown: EveryDateStatus | null;
  /** The answer being saved, or none. */
  busy: EveryDateStatus | null;
  disabled?: boolean;
  /** Nobody is chosen in the household chooser. */
  nobody?: boolean;
  onChoose: (status: EveryDateStatus) => void;
  /** The household's answers for every date, for the summary. */
  statuses: HeldStatuses;
  people: readonly HouseholdPerson[];
  viewerId: string;
  /** The dates of the last save that kept the household's earlier others coming. */
  refusedLines?: readonly string[];
  /** The fields that open under Going to every date. */
  children?: ReactNode;
}) {
  const colors = useColors();
  const styles = useStyles();
  const off = disabled || !!busy || nobody;
  const lines = [...refusedLines, ...everyDateSummary(statuses, viewerId, people)];
  return (
    <View style={styles.stack} testID="every-date">
      <Text variant="bodyStrong">{EVERY_DATE_LABEL}</Text>
      <View style={styles.choices}>
        {STATUSES.map((status) => {
          const chosen = shown === status;
          const label = curly(EVERY_DATE_LABELS[status]);
          return (
            <Pressable
              key={status}
              testID={`every-date-${status}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={nobody ? CHOOSE_WHO : chosen ? EVERY_DATE_SELECTED : undefined}
              accessibilityState={{ selected: chosen, disabled: off, busy: busy === status }}
              disabled={off}
              onPress={() => onChoose(status)}
              style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || off) && styles.dim]}
            >
              {chosen ? <Icon name="check" size={16} tintColor={colors.white} /> : null}
              <Text variant="bodyStrong" color={chosen ? colors.white : colors.clayText} style={styles.label}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {nobody ? <Text variant="callout">{CHOOSE_WHO}</Text> : null}
      {children}
      {lines.length > 0 ? (
        <View style={styles.lines} testID="every-date-summary" accessibilityLiveRegion="polite">
          {lines.map((line) => (
            <Text key={line} variant="callout">
              {curly(line)}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    stack: { gap: space.md },
    choices: { gap: space.sm },
    choice: {
      minHeight: 48,
      flexDirection: "row",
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
    // Wraps inside the button, so large text grows it instead of leaving it.
    label: { flexShrink: 1, textAlign: "center" },
    lines: { gap: space.xs },
  }),
);
