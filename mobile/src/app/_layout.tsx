import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, useFonts } from "@expo-google-fonts/inter";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";

import { session } from "@/services";
import { useStore } from "@/shared/store";
import { stackOptions } from "@/ui/stackOptions";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Fraunces_600SemiBold, Inter_400Regular, Inter_500Medium, Inter_600SemiBold });
  const state = useStore(session);

  useEffect(() => {
    let stop: (() => void) | undefined;
    void session.start().then((unsubscribe) => {
      stop = unsubscribe;
    });
    return () => stop?.();
  }, []);

  const ready = fontsLoaded && state.status !== "loading";
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);
  if (!ready) return null;

  const signedIn = state.status === "signedIn";
  const recovering = signedIn && state.recovering;

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={stackOptions}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          <Stack.Screen name="forgot-password" options={{ title: "Reset your password", headerLargeTitleEnabled: false }} />
        </Stack.Protected>
        <Stack.Protected guard={recovering}>
          <Stack.Screen name="update-password" options={{ title: "Choose a new password", headerBackVisible: false }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn && !recovering}>
          <Stack.Screen name="(member)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}
