import * as Notifications from "expo-notifications";
import { Stack, useRouter, type Href } from "expo-router";
import { useEffect } from "react";

import { MemberProvider } from "@/member/MemberContext";
import { registerIfAllowed, shouldExplain } from "@/push/notifications";
import { pushTarget } from "@/push/routing";
import { pushDevices } from "@/services";
import { stackOptions } from "@/ui/stackOptions";

function usePushTaps() {
  const router = useRouter();
  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      // Cleared once handled, or the next mount (another member's, after a sign-in) would open it again.
      Notifications.clearLastNotificationResponse();
      const target = pushTarget(response.notification.request.content.data);
      if (target) router.push(target as Href);
    };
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
          title: "Switch group",
          headerLargeTitleEnabled: false,
          sheetAllowedDetents: [0.5, 1],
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
