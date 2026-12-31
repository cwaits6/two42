import { Pressable, StyleSheet } from "react-native";

import type { FamilySide } from "@/shared/familyLinks";
import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { AdaptiveRow, adaptiveText } from "@/ui/AdaptiveRow";
import { Text } from "@/ui/Text";

/** Parent or child, side by side, with the chosen one filled and neither chosen at first. */
export function SideChoice({
  options,
  value,
  onPress,
  person,
  disabled = false,
  testID,
}: {
  options: readonly { value: FamilySide; label: string }[];
  value: FamilySide | null;
  onPress: (side: FamilySide) => void;
  /** Whose choice it is, read out with each option where several people have one. */
  person?: string;
  disabled?: boolean;
  testID: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <AdaptiveRow style={styles.row}>
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={person ? `${person}, ${option.label}` : option.label}
            accessibilityState={{ selected: chosen, disabled }}
            disabled={disabled}
            onPress={() => onPress(option.value)}
            style={[styles.option, chosen && styles.chosen]}
            testID={`${testID}-${option.value}`}
          >
            <Text variant="bodyStrong" color={chosen ? colors.white : colors.subtle} style={styles.label}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </AdaptiveRow>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { gap: space.sm, alignItems: "stretch" },
    option: {
      ...adaptiveText,
      minHeight: MIN_TARGET + 8,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radius.sm,
      backgroundColor: colors.sunken,
    },
    chosen: { backgroundColor: colors.clay },
    label: { textAlign: "center" },
  }),
);
