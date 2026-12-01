import { StyleSheet, View } from "react-native";

import { colors } from "@/theme/tokens";

import { Text } from "./Text";

/** Initials in a circle; the app does not load photos. */
export function Avatar({ initials, size = 44, color = colors.clayTint }: { initials: string; size?: number; color?: string }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}
    >
      <Text variant="label" color={colors.clayDeep} maxFontSizeMultiplier={1.2}>
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: "center", justifyContent: "center" },
});
