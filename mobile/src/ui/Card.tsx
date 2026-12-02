import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewProps, type ViewStyle } from "react-native";

import { colors, radius, space } from "@/theme/tokens";

export function Card({ style, ...props }: ViewProps) {
  return <View style={[styles.card, style]} {...props} />;
}

/** A card that opens something: the whole card is the touch target. */
export function PressableCard({ style, selected, ...props }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle>; selected?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [styles.card, selected && styles.selected, pressed && styles.pressed, style]}
      {...props}
    />
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
    padding: space.lg,
    gap: space.sm,
  },
  selected: { borderColor: colors.clay, borderWidth: 2 },
  pressed: { backgroundColor: colors.panel },
});
