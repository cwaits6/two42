import * as Notifications from "expo-notifications";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect } from "react";

import { logWarn } from "@/log";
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
    registerIfAllowed(pushDevices).catch((error: unknown) =>
      logWarn("Push registration failed", error, { route: "/" }),
    );
    if (!pushDevices) return;
    shouldExplain()
      .then((explain) => {
        if (explain) router.push("/notifications-intro");
      })
      .catch((error: unknown) => logWarn("Notification intro check failed", error, { route: "/" }));
  }, [router]);
}

function MemberStack() {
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
          // The sheet sizes to its own content, which a native header is not part of.
          headerShown: false,
          sheetAllowedDetents: "fitToContents",
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen name="profile" options={{ presentation: "modal", headerShown: false }} />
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
