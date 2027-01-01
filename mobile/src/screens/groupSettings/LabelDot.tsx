import { StyleSheet, View } from "react-native";

import { HEX } from "@/shared/contrast";
import { useColors } from "@/theme/useColors";

/** A label's color as a dot beside its name; a label without one, or with one that isn't a color, takes the neutral tone. */
export function LabelDot({ color }: { color: string | null }) {
  const colors = useColors();
  // A label's color is a value its leader chose, so it is checked before it reaches a style.
  return <View style={[styles.dot, { backgroundColor: color && HEX.test(color) ? color : colors.muted }]} />;
}

const styles = StyleSheet.create({
  dot: { width: 14, height: 14, borderRadius: 7 },
});
