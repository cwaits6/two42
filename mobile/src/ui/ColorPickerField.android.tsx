import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { COLOR_CHOICES, pickedColor } from "@/screens/groupSettings/labelColor";
import { groupTextColor } from "@/shared/groupSettings";
import { MIN_TARGET, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";

import type { ColorPickerFieldProps } from "./ColorPickerField";
import { Icon } from "./Icon";

const SWATCH = 32;
const RING = 42;
const PER_ROW = 4;

/** The app's eight colors, and the saved one when it is not among them. A ring and a check mark the chosen one. */
export function ColorPickerField({ selection, onSelectionChange, disabled, style, saved, unset }: ColorPickerFieldProps) {
  const { espresso } = useColors();
  const [openedWith] = useState(selection);
  const chosen = unset ? null : pickedColor(selection);
  const kept = pickedColor((saved === undefined ? openedWith : saved) ?? "");
  const choices: { name: string; value: string }[] = [...COLOR_CHOICES];
  // A color chosen on the web has no name, so it takes the iPhone color well's label and its own value.
  if (kept && !choices.some(({ value }) => value === kept)) choices.push({ name: `Color, ${kept}`, value: kept });
  return (
    <View style={style}>
      <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel="Color">
        {choices.map(({ name, value }) => {
          const selected = value === chosen;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ selected, disabled: !!disabled }}
              disabled={disabled}
              onPress={() => onSelectionChange(value)}
              style={[styles.target, disabled && styles.disabled]}
            >
              <View style={[styles.ring, selected && { borderColor: espresso }]}>
                <View style={[styles.swatch, { backgroundColor: value }]}>
                  {selected ? <Icon name="check" size={20} tintColor={groupTextColor(value)} /> : null}
                </View>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  choices: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, width: PER_ROW * MIN_TARGET + (PER_ROW - 1) * space.xs },
  target: { width: MIN_TARGET, height: MIN_TARGET, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.5 },
  ring: { width: RING, height: RING, borderRadius: RING / 2, borderWidth: 2, borderColor: "transparent", alignItems: "center", justifyContent: "center" },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2, alignItems: "center", justifyContent: "center" },
});
