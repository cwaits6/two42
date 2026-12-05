import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { logWarn } from "@/log";
import { askAndRegister, markExplained } from "@/push/notifications";
import { pushDevices } from "@/services";
import { colors, space } from "@/theme/tokens";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

/** Shown once, before the system asks, so the member knows what notifications are for. */
export default function NotificationsIntro() {
  const router = useRouter();

  // The screen can't be swiped away, so a failure here must still close it.
  async function close(step: () => Promise<unknown>) {
    try {
      await step();
    } catch (error) {
      logWarn("Notification intro step failed", error, { route: "/notifications-intro" });
    } finally {
      router.back();
    }
  }

  return (
    <SafeAreaView style={styles.page}>
      <View style={styles.content}>
        <SymbolView name="bell.badge" size={56} tintColor={colors.clay} />
        <Text variant="largeTitle" style={styles.center}>
          Stay in the loop
        </Text>
        <Text variant="body" color={colors.subtle} style={styles.center}>
          two42 can remind you before events you’re going to, and tell you when your group posts an announcement.
          Nothing else. You can change this any time: tap your photo, then Notifications.
        </Text>
      </View>
      <View style={styles.actions}>
        <Button label="Turn on notifications" onPress={() => close(() => askAndRegister(pushDevices))} />
        <Button kind="plain" label="Not now" onPress={() => close(markExplained)} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper, padding: space.xl, justifyContent: "space-between" },
  content: { flex: 1, justifyContent: "center", alignItems: "center", gap: space.lg, maxWidth: 520, alignSelf: "center" },
  center: { textAlign: "center" },
  actions: { gap: space.sm, width: "100%", maxWidth: 440, alignSelf: "center" },
});
