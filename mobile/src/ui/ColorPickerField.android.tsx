import { Pressable, StyleSheet, View } from "react-native";

import { COLOR_CHOICES } from "@/screens/groupSettings/labelColor";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import type { ColorPickerFieldProps } from "./ColorPickerField";

const SWATCH = 28;

export function ColorPickerField({ selection, onSelectionChange, disabled, style }: ColorPickerFieldProps) {
  const colors = useColors();
  const chosen = selection.toLowerCase();
  return (
    <View style={[styles.row, style]} accessibilityRole="radiogroup" accessibilityLabel="Color">
      {COLOR_CHOICES.map(({ name, value }) => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityLabel={name}
          accessibilityState={{ selected: value === chosen, disabled: !!disabled }}
          disabled={disabled}
          onPress={() => onSelectionChange(value)}
          style={styles.target}
        >
          <View style={[styles.swatch, { backgroundColor: value }, value === chosen && [styles.chosen, { borderColor: colors.espresso }]]} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
  target: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2 },
  chosen: { borderWidth: 3 },
});
