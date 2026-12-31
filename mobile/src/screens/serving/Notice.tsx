import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";

import type { ServingWriteResult } from "@/data/servingBackend";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

/** What the last request ended with, read out when it appears. */
export function Notice({ result }: { result: ServingWriteResult | null }) {
  const colors = useColors();
  const styles = useStyles();
  // A live region is read out only on Android. The wait lets a closing sign-up sheet finish first,
  // or VoiceOver drops the announcement.
  useEffect(() => {
    if (!result || Platform.OS !== "ios") return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(result.message), 600);
    return () => clearTimeout(timer);
  }, [result]);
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

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    notice: { borderRadius: radius.md, padding: space.lg },
    ok: { backgroundColor: colors.successTint },
    failed: { backgroundColor: colors.dangerTint },
  }),
);
