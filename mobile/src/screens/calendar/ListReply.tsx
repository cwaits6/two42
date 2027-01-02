import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet } from "react-native";

import type { RsvpStatus } from "@/data/types";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, useStacked } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "yes", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "no", label: "Can’t go" },
];

/** A List row's reply: the chosen answer carries a check mark, never color alone. */
export function ListReply({
  status,
  busy,
  off,
  onChoose,
}: {
  status: RsvpStatus | null;
  busy: boolean;
  /** The answers that can't be picked now. */
  off: readonly RsvpStatus[];
  onChoose: (status: RsvpStatus) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const stacked = useStacked();
  return (
    <AdaptiveRow style={[styles.row, stacked && styles.stacked]}>
      {CHOICES.map((choice) => {
        const chosen = status === choice.status;
        const disabled = busy || off.includes(choice.status);
        return (
          <Pressable
            key={choice.status}
            testID={`list-reply-${choice.status}`}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: chosen, disabled, busy }}
            disabled={disabled}
            onPress={() => onChoose(choice.status)}
            style={({ pressed }) => [
              styles.choice,
              !stacked && styles.shared,
              chosen && styles.chosen,
              (pressed || disabled) && { opacity: 0.7 },
            ]}
          >
            {chosen ? <Icon name="check" size={14} tintColor={colors.white} /> : null}
            <Text variant="label" color={chosen ? colors.white : colors.clayText} style={styles.label}>
              {choice.label}
            </Text>
          </Pressable>
        );
      })}
    </AdaptiveRow>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.sm },
    stacked: { alignItems: "stretch" },
    choice: {
      minHeight: MIN_TARGET,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
      paddingHorizontal: space.sm,
      paddingVertical: space.sm,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.field,
    },
    // Side by side the three share the row's width evenly, whatever their words.
    shared: { flex: 1 },
    chosen: { backgroundColor: colors.clay, borderColor: colors.clay },
    label: { textAlign: "center", flexShrink: 1 },
  }),
);
