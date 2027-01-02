import { Platform, Pressable, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import { Icon } from "./Icon";
import { Text } from "./Text";

/** A row of mutually exclusive choices that wraps at large text sizes instead of clipping. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {options.map((option) => {
        const chosen = option.value === value;
        const marked = chosen && Platform.OS === "android";
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: chosen, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={[styles.option, chosen && styles.chosen, marked && styles.marked]}
          >
            {marked ? <Icon name="check" size={18} tintColor={colors.onEspresso} /> : null}
            <Text variant="label" color={chosen ? colors.onEspresso : colors.subtle} style={marked ? styles.markedLabel : undefined}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
    option: {
      minHeight: MIN_TARGET,
      paddingHorizontal: space.lg,
      paddingVertical: space.sm,
      justifyContent: "center",
      // A pill on one line. Rounder corners would cut into the text of a label that wraps.
      borderRadius: MIN_TARGET / 2,
      backgroundColor: colors.sunken,
    },
    chosen: { backgroundColor: colors.espresso },
    marked: { flexDirection: "row", alignItems: "center", gap: space.sm },
    // Wraps beside the icon; a row lets a long label run past the pill.
    markedLabel: { flexShrink: 1 },
  }),
);
