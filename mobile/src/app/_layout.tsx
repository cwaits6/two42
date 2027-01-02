import { Fraunces_600SemiBold, Fraunces_600SemiBold_Italic } from "@expo-google-fonts/fraunces";
import {
  Inter_400Regular,
  Inter_400Regular_Italic,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_600SemiBold_Italic,
  useFonts,
} from "@expo-google-fonts/inter";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { session } from "@/services";
import { openWeb } from "@/shared/openWeb";
import { pendingLinks } from "@/shared/pendingLinks";
import { useStore } from "@/shared/store";
import { appearance } from "@/theme/appearanceChoice";
import { ActionSheetHost } from "@/ui/ActionSheetHost";
import { useToolbarIconsLoaded } from "@/ui/Icon";
import { forgetSharedFiles } from "@/ui/sharedFiles";
import { useStackOptions } from "@/ui/stackOptions";
import { UpdateGate } from "@/update/UpdateGate";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Fraunces_600SemiBold,
    Fraunces_600SemiBold_Italic,
    Inter_400Regular,
    Inter_400Regular_Italic,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_600SemiBold_Italic,
  });
  const state = useStore(session);
  const options = useStackOptions();
  const [appearanceRead, setAppearanceRead] = useState(false);
  const toolbarIconsLoaded = useToolbarIconsLoaded();

  useEffect(() => forgetSharedFiles(), []);

  // The splash stays up until the saved choice is applied, so the app never opens in the other mode.
  useEffect(() => {
    void appearance.start().then(() => setAppearanceRead(true));
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    void session.start().then((unsubscribe) => {
      stop = unsubscribe;
    });
    return () => stop?.();
  }, []);

  // Text falls back to the system font when a bundled font fails to load.
  const ready = (fontsLoaded || fontError !== null) && state.status !== "loading" && appearanceRead && toolbarIconsLoaded;
  useEffect(() => {
    if (!ready) return;
    void SplashScreen.hideAsync();
    const web = pendingLinks.takeWeb();
    if (web) void openWeb(web);
  }, [ready]);
  if (!ready) return null;

  const signedIn = state.status === "signedIn";
  const recovering = signedIn && state.recovering;

  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar style="auto" />
      <UpdateGate>
        <Stack screenOptions={options}>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" options={{ headerShown: false }} />
            <Stack.Screen name="forgot-password" options={{ title: "Reset your password" }} />
          </Stack.Protected>
          <Stack.Protected guard={recovering}>
            <Stack.Screen name="update-password" options={{ title: "Choose a new password", headerBackVisible: false }} />
          </Stack.Protected>
          <Stack.Protected guard={signedIn && !recovering}>
            <Stack.Screen name="(member)" options={{ headerShown: false }} />
          </Stack.Protected>
          <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
          {/* Links from emails and shared invites open for anyone, signed in or not. */}
          <Stack.Screen name="setup-account" options={{ title: "Set up your account" }} />
          <Stack.Screen name="join/[token]" options={{ title: "Group invite" }} />
          <Stack.Screen name="join/family/[token]" options={{ title: "Household invite" }} />
          <Stack.Screen name="serving-link" options={{ title: "Serving" }} />
          <Stack.Screen name="sign-out" options={{ title: "Sign out" }} />
        </Stack>
      </UpdateGate>
      <ActionSheetHost />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
