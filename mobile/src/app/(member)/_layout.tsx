import * as Notifications from "expo-notifications";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect } from "react";

import { logWarn } from "@/log";
import { MemberProvider, useMember } from "@/member/MemberContext";
import { needsSetup } from "@/member/needsSetup";
import { registerIfAllowed, shouldExplain } from "@/push/notifications";
import { openTap } from "@/push/routing";
import { pushDevices } from "@/services";
import { useStackOptions } from "@/ui/stackOptions";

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

function useRegistration(ready: boolean) {
  const router = useRouter();
  useEffect(() => {
    // The notification introduction waits for first-time setup, whose screens it would cover.
    if (!ready) return;
    registerIfAllowed(pushDevices).catch((error: unknown) =>
      logWarn("Push registration failed", error, { route: "/" }),
    );
    if (!pushDevices) return;
    shouldExplain()
      .then((explain) => {
        if (explain) router.push("/notifications-intro");
      })
      .catch((error: unknown) => logWarn("Notification intro check failed", error, { route: "/" }));
  }, [router, ready]);
}

function MemberStack() {
  const { viewer } = useMember();
  const inSetup = needsSetup(viewer);
  const options = useStackOptions();
  usePushTaps();
  useRegistration(!inSetup);
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      {/* A member who hasn't finished setup can open nothing else, a notification's or a link's screen included. */}
      <Stack.Protected guard={inSetup}>
        <Stack.Screen name="setup" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!inSetup}>
        <Stack.Screen name="g/[groupId]" options={{ headerShown: false }} />
        <Stack.Screen name="pending" options={{ title: "Waiting for approval" }} />
        <Stack.Screen name="pending-profile" options={{ title: "My profile" }} />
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
        <Stack.Screen
          name="subscribe-calendar"
          options={{
            presentation: "formSheet",
            headerShown: false,
            sheetAllowedDetents: "fitToContents",
            sheetGrabberVisible: true,
          }}
        />
        <Stack.Screen name="profile" options={{ presentation: "modal", headerShown: false }} />
        <Stack.Screen name="find-a-group" options={{ presentation: "modal", headerShown: false }} />
        <Stack.Screen
          name="notifications-intro"
          options={{ presentation: "modal", headerShown: false, gestureEnabled: false }}
        />
      </Stack.Protected>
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
