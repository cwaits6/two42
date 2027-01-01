import { Platform, StyleSheet, View } from "react-native";

import { themedStyles } from "@/theme/themedStyles";
import { radius, space } from "@/theme/tokens";
import { useReadOutOnAndroid } from "@/ui/readOut";
import { Text } from "@/ui/Text";

import type { PageNotice } from "./supperSession";

/** What a write ended with, read out when it appears. */
export function Notice({ notice }: { notice: PageNotice | null }) {
  const styles = useStyles();
  useReadOutOnAndroid(notice?.text ?? null, notice);
  if (!notice) return null;
  return (
    <View
      accessibilityRole="alert"
      // Left out on Android, where it could read the words a second time.
      accessibilityLiveRegion={Platform.OS === "android" ? undefined : "polite"}
      style={[styles.box, styles[notice.kind]]}
    >
      <Text variant="bodyStrong">{notice.text}</Text>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    box: { borderRadius: radius.sm, padding: space.md, borderWidth: 1 },
    success: { backgroundColor: colors.successTint, borderColor: colors.success },
    warning: { backgroundColor: colors.panel, borderColor: colors.marigold },
    error: { backgroundColor: colors.dangerTint, borderColor: colors.danger },
  }),
);
