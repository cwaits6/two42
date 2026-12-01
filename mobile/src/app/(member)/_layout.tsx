import * as Notifications from "expo-notifications";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect } from "react";
import { useWindowDimensions } from "react-native";

import { MemberProvider } from "@/member/MemberContext";
import { registerIfAllowed, shouldExplain } from "@/push/notifications";
import { openTap } from "@/push/routing";
import { pushDevices } from "@/services";
import { stackOptions } from "@/ui/stackOptions";

function usePushTaps() {
  const router = useRouter();
  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) =>
      openTap(response, Notifications.clearLastNotificationResponse, (target) => router.push(target as Href));
    // A tap that launched the app arrives before this listener exists.
    open(Notifications.getLastNotificationResponse());
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [router]);
}

function useRegistration() {
  const router = useRouter();
  useEffect(() => {
    void registerIfAllowed(pushDevices);
    if (!pushDevices) return;
    void shouldExplain().then((explain) => {
      if (explain) router.push("/notifications-intro");
    });
  }, [router]);
}

// From this text size up, half a sheet holds about one group row.
const LARGE_TEXT_SCALE = 1.5;

function MemberStack() {
  const { fontScale } = useWindowDimensions();
  usePushTaps();
  useRegistration();
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="g/[groupId]" options={{ headerShown: false }} />
      <Stack.Screen name="pending" options={{ title: "Waiting for approval" }} />
      <Stack.Screen name="no-group" options={{ title: "Home" }} />
      <Stack.Screen
        name="switch-group"
        options={{
          presentation: "formSheet",
          title: "Switch group",
          headerLargeTitleEnabled: false,
          sheetAllowedDetents: [0.5, 1],
          sheetInitialDetentIndex: fontScale >= LARGE_TEXT_SCALE ? "last" : 0,
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen
        name="notifications-intro"
        options={{ presentation: "modal", headerShown: false, gestureEnabled: false }}
      />
    </Stack>
  );
}

export default function MemberLayout() {
  return (
    <MemberProvider>
      <MemberStack />
    </MemberProvider>
  );
}
