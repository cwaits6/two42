import type { ReactNode } from "react";
import { Platform, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";

/** From this text size on, a row of text beside text or an avatar no longer fits a phone's width. */
export const STACK_FONT_SCALE = 1.35;

export function stacksAt(fontScale: number): boolean {
  return fontScale >= STACK_FONT_SCALE;
}

export function useStacked(): boolean {
  return stacksAt(useWindowDimensions().fontScale);
}

/**
 * Lays its children out side by side, or one under the other at large text sizes. With `wrap`, Android
 * also puts a control under the words beside it where a narrow phone has no room for both, just below those sizes.
 */
export function AdaptiveRow({ style, wrap, children }: { style?: StyleProp<ViewStyle>; wrap?: boolean; children: ReactNode }) {
  const stacked = useStacked();
  const wraps = wrap && !stacked && Platform.OS === "android";
  return <View style={[style, stacked ? styles.stacked : styles.row, wraps && styles.wrap]}>{children}</View>;
}

/** The same rule as AdaptiveRow, for a component that owns its own container, such as a pressable card. */
export function adaptiveRowStyle(stacked: boolean): ViewStyle {
  return stacked ? styles.stacked : styles.row;
}

/** A text column inside an adaptive row: takes the row's free width side by side, its own height stacked. */
export const adaptiveText: ViewStyle = { flexGrow: 1, flexShrink: 1 };

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  wrap: { flexWrap: "wrap" },
  stacked: { flexDirection: "column", alignItems: "flex-start" },
});
