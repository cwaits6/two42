import { Icon } from "@/ui/Icon";
import { Pressable, StyleSheet } from "react-native";

import type { RsvpStatus } from "@/data/types";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

const CHOICES: { status: RsvpStatus; label: string }[] = [
  { status: "yes", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "no", label: "Can’t go" },
];

/** Going / Maybe / Can't go on a Home row. Quiet even when chosen: Clay is kept for the join panel. */
export function ReplyButtons({
  status,
  saving,
  off = [],
  onChoose,
  testID,
}: {
  status: RsvpStatus | null;
  saving: boolean;
  /** The answers that can't be picked now. */
  off?: readonly RsvpStatus[];
  onChoose: (status: RsvpStatus) => void;
  testID?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <AdaptiveRow style={styles.choices}>
      {CHOICES.map((choice) => {
        const chosen = status === choice.status;
        const disabled = saving || off.includes(choice.status);
        return (
          <Pressable
            key={choice.status}
            testID={testID ? `${testID}-${choice.status}` : undefined}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: chosen, disabled, busy: saving }}
            disabled={disabled}
            onPress={() => onChoose(choice.status)}
            style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || disabled) && styles.dim]}
          >
            {chosen ? <Icon name="check" size={14} tintColor={colors.clayText} /> : null}
            <Text variant="label" color={colors.clayText}>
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
    choices: { gap: space.sm, flexWrap: "wrap" },
    choice: {
      minHeight: MIN_TARGET,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.hairline,
      backgroundColor: colors.card,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: space.xs,
    },
    chosen: { backgroundColor: colors.panel, borderColor: colors.clayText },
    dim: { opacity: 0.7 },
  }),
);
