import { Image } from "expo-image";
import { useState } from "react";
import { Linking, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { logWarn } from "@/log";
import { READABLE_WIDTH, space } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useScheme } from "@/theme/useScheme";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

const ANDROID_PACKAGE = "app.two42.mobile";
const APP_STORE = "https://apps.apple.com/app/id6841795810";
const PLAY_STORE_APP = `market://details?id=${ANDROID_PACKAGE}`;
const PLAY_STORE_WEB = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

async function openStore(android: boolean): Promise<boolean> {
  // A phone without the Play Store app still has a browser.
  for (const url of android ? [PLAY_STORE_APP, PLAY_STORE_WEB] : [APP_STORE]) {
    try {
      await Linking.openURL(url);
      return true;
    } catch (error) {
      logWarn("Store page could not be opened", error, { route: "/update", step: "open_store" });
    }
  }
  return false;
}

/**
 * The whole app for a version the server no longer supports: it replaces the
 * navigator, so it draws its own safe area and has no way back.
 */
export function UpdateScreen() {
  const colors = useColors();
  const { scheme } = useScheme();
  const [failed, setFailed] = useState(false);
  const android = Platform.OS === "android";
  const store = android ? "Google Play" : "the App Store";

  async function update() {
    setFailed(!(await openStore(android)));
  }

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.paper }]} testID="update-screen">
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.inner}>
          <Image
            source={scheme === "dark" ? require("../../assets/wordmark-dark.svg") : require("../../assets/wordmark.svg")}
            style={styles.wordmark}
            contentFit="contain"
            accessibilityLabel="two42"
          />
          <Text variant="title">To keep using two42, update to the latest version</Text>
          <Button label={`Update in ${store}`} onPress={() => void update()} testID="update-open-store" />
          {failed ? (
            <Text color={colors.danger} accessibilityLiveRegion="polite">
              {`Couldn't open ${store}. Open it yourself and search for two42.`}
            </Text>
          ) : null}
          <Text color={colors.muted}>
            Turn on automatic updates in your phone&apos;s settings to always have the latest version.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: space.lg },
  inner: { gap: space.lg, width: "100%", maxWidth: READABLE_WIDTH, alignSelf: "center" },
  wordmark: { width: 132, height: 44 },
});
