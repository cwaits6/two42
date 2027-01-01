import { Pressable, StyleSheet, View, type PressableProps, type StyleProp, type ViewProps, type ViewStyle } from "react-native";

import type { ColorToken } from "@/theme/palette";
import { themedStyles } from "@/theme/themedStyles";
import { colors, radius, space, type Color } from "@/theme/tokens";

export function Card({ style, ...props }: ViewProps) {
  const styles = useCardStyles();
  return <View style={[styles.card, style]} {...props} />;
}

/** A card that opens something: the whole card is the touch target. */
export function PressableCard({ style, selected, ...props }: Omit<PressableProps, "style"> & { style?: StyleProp<ViewStyle>; selected?: boolean }) {
  const styles = useCardStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [styles.card, selected && styles.selected, pressed && styles.pressed, style]}
      {...props}
    />
  );
}

const makeStyles = (colors: Record<ColorToken, Color>) =>
  StyleSheet.create({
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

/** The card's styles for a page that draws with `useColors()` and can't use the components. */
export const useCardStyles = themedStyles(makeStyles);

/** The same for a page that still draws with `colors`. */
export const styles = makeStyles(colors);
