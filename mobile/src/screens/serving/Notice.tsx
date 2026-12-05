import { StyleSheet, View } from "react-native";

import type { ServingWriteResult } from "@/data/servingBackend";
import { colors, radius, space } from "@/theme/tokens";
import { Text } from "@/ui/Text";

/** What the last request ended with, read out when it appears. */
export function Notice({ result }: { result: ServingWriteResult | null }) {
  if (!result) return null;
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.notice, result.ok ? styles.ok : styles.failed]}
      testID="serving-notice"
    >
      <Text variant="bodyStrong" color={result.ok ? colors.success : colors.danger}>
        {result.message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: radius.md, padding: space.lg },
  ok: { backgroundColor: colors.successTint },
  failed: { backgroundColor: colors.dangerTint },
});
