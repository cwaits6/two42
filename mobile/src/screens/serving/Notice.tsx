import { Platform, StyleSheet, View } from "react-native";

import type { ServingWriteResult } from "@/data/servingBackend";
import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useReadOut } from "@/ui/readOut";
import { Text } from "@/ui/Text";

/** What the last request ended with, read out when it appears. */
export function Notice({ result }: { result: ServingWriteResult | null }) {
  const colors = useColors();
  const styles = useStyles();
  useReadOut(result?.message ?? null, result);
  if (!result) return null;
  return (
    <View
      accessible
      accessibilityRole="alert"
      // Left out on Android, where it could read the words a second time.
      accessibilityLiveRegion={Platform.OS === "android" ? undefined : "polite"}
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
