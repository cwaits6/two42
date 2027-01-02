import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { Text } from "@/ui/Text";

export type NoticeMessage = { ok: boolean; message: string };

/** What the last action ended with, read out when it appears. */
export function Notice({ notice }: { notice: NoticeMessage | null }) {
  const colors = useColors();
  const styles = useStyles();
  // A live region is read out only on Android; the wait lets a closing sheet finish first.
  useEffect(() => {
    if (!notice || Platform.OS !== "ios") return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(notice.message), 600);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.notice, notice.ok ? styles.ok : styles.failed]}
      testID="people-notice"
    >
      <Text variant="bodyStrong" color={notice.ok ? colors.success : colors.danger}>
        {notice.message}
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
