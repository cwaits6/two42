import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet } from "react-native";

import type { RsvpStatus } from "@/data/types";
import { colors, MIN_TARGET, radius, space } from "@/theme/tokens";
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
  onChoose,
  testID,
}: {
  status: RsvpStatus | null;
  saving: boolean;
  onChoose: (status: RsvpStatus) => void;
  testID?: string;
}) {
  return (
    <AdaptiveRow style={styles.choices}>
      {CHOICES.map((choice) => {
        const chosen = status === choice.status;
        return (
          <Pressable
            key={choice.status}
            testID={testID ? `${testID}-${choice.status}` : undefined}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: chosen, disabled: saving, busy: saving }}
            disabled={saving}
            onPress={() => onChoose(choice.status)}
            style={({ pressed }) => [styles.choice, chosen && styles.chosen, (pressed || saving) && styles.dim]}
          >
            {chosen ? <SymbolView name="checkmark" size={14} tintColor={colors.clayText} /> : null}
            <Text variant="label" color={colors.clayText}>
              {choice.label}
            </Text>
          </Pressable>
        );
      })}
    </AdaptiveRow>
  );
}

const styles = StyleSheet.create({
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
});
