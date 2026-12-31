import * as Notifications from "expo-notifications";
import { Stack, usePathname, useRouter, type Href } from "expo-router";
import { useEffect, useRef, type ReactElement } from "react";
import { AppState } from "react-native";

import { logWarn } from "@/log";
import { MemberProvider, useMember } from "@/member/MemberContext";
import { needsSetup } from "@/member/needsSetup";
import { PasskeyOffer } from "@/screens/passkeys/PasskeyOffer";
import { shouldExplain, syncRegistration } from "@/push/notifications";
import { openTap } from "@/push/routing";
import { useUnlockAtSignIn } from "@/screens/messages/lock/useMessagesLock";
import { activeGroup, backend, pushDevices, signInId } from "@/services";
import { pendingLinks } from "@/shared/pendingLinks";
import { useStore } from "@/shared/store";
import { LightPages } from "@/theme/useColors";
import { stackOptions, useStackOptions } from "@/ui/stackOptions";

function usePushTaps() {
  const router = useRouter();
  const { groups } = useMember();
  const groupIds = groups.map((g) => g.groupId).join(",");
  useEffect(() => {
    let live = true;
    // A tap the listener handles while the saved group is still being read is newer than the launch tap.
    let launchPending = true;
    const ids = groupIds ? groupIds.split(",") : [];
    const open = (response: Notifications.NotificationResponse | null, groupId: string | null) =>
      openTap(response, Notifications.clearLastNotificationResponse, (target) => router.push(target as Href), groupId);
    // A tap that launched the app arrives before this listener exists, and before the saved group is read.
    const launched = Notifications.getLastNotificationResponse();
    if (launched) {
      const current = activeGroup.get();
      (current ? Promise.resolve(current) : activeGroup.resolve(ids))
        .catch(() => null)
        .then((groupId) => {
          if (live && launchPending) open(launched, groupId ?? ids[0] ?? null);
        });
    }
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      launchPending = false;
      open(response, activeGroup.get() ?? ids[0] ?? null);
    });
    return () => {
      live = false;
      subscription.remove();
    };
  }, [router, groupIds]);
}

function useRegistration(ready: boolean) {
  const router = useRouter();
  const signIn = useStore(signInId);
  useEffect(() => {
    // The notification introduction waits for first-time setup, whose screens it would cover.
    if (!ready) return;
    const sync = () =>
      void syncRegistration(pushDevices).catch((error: unknown) => logWarn("Push registration failed", error, { route: "/" }));
    sync();
    // The phone's Settings app is where notifications are turned off and on again.
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") sync();
    });
    return () => subscription.remove();
  }, [ready, signIn]);
  useEffect(() => {
    if (!ready || !pushDevices) return;
    shouldExplain()
      .then((explain) => {
        if (explain) router.push("/notifications-intro");
      })
      .catch((error: unknown) => logWarn("Notification intro check failed", error, { route: "/" }));
  }, [router, ready]);
}

/** Opens a member screen's link that arrived before sign-in, once first-time setup is out of the way. */
function usePendingLink(ready: boolean) {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    pendingLinks.setMemberReady(ready);
    return () => pendingLinks.setMemberReady(false);
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    const target = pendingLinks.takeMember();
    // A link that launched the app signed in has already opened its screen.
    if (target && target.split("?")[0] !== pathname) router.push(target as Href);
    // Only the first ready render takes the link; later navigation must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, router]);
}

/**
 * The screens that still draw with `colors` from the theme's tokens, which are
 * light in both modes on Android. A screen leaves this list once it, and all it
 * opens, draws with `useColors()`. A group's tabs take single pages out of it
 * themselves, by name, in `modePages.tsx`.
 */
const LIGHT_ON_ANDROID = new Set([
  "g/[groupId]",
  "switch-group",
  "subscribe-calendar",
  "profile",
  "find-a-group",
  "report",
  "event-message",
  "event-item",
  "event-item-assign",
]);
// Named on each of those screens: the stack's own ground follows the mode. The iPhone's already does.
const { contentStyle } = stackOptions;

const lightOnAndroid = ({ route, children }: { route: { name: string }; children: ReactElement }) =>
  LIGHT_ON_ANDROID.has(route.name) ? <LightPages>{children}</LightPages> : children;

/** Signing in with a passkey may have brought what opens the person's Messages backup; it is tried here, once. */
function useRestoreAfterSignIn() {
  const { viewer } = useMember();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (viewer) void backend.restoreAfterSignIn(viewer);
    else backend.passkeys.forgetSignIn();
  }, [viewer]);
}

/** Nothing of the member area opens until the offer of a passkey is answered. */
function Offered() {
  const { viewer } = useMember();
  useRestoreAfterSignIn();
  return (
    <PasskeyOffer viewer={viewer}>
      <MemberStack />
    </PasskeyOffer>
  );
}

function MemberStack() {
  const { viewer } = useMember();
  const inSetup = needsSetup(viewer);
  const options = useStackOptions();
  usePushTaps();
  useRegistration(!inSetup);
  // Someone waiting for approval is asked once approved.
  useUnlockAtSignIn(viewer, !inSetup && viewer?.role !== "pending");
  usePendingLink(!inSetup);
  return (
    <Stack screenOptions={options} screenLayout={lightOnAndroid}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      {/* A member who hasn't finished setup can open nothing else, a notification's or a link's screen included. */}
      <Stack.Protected guard={inSetup}>
        <Stack.Screen name="setup" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!inSetup}>
        <Stack.Screen name="g/[groupId]" options={{ headerShown: false, contentStyle }} />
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
            contentStyle,
          }}
        />
        <Stack.Screen
          name="subscribe-calendar"
          options={{
            presentation: "formSheet",
            headerShown: false,
            sheetAllowedDetents: "fitToContents",
            sheetGrabberVisible: true,
            contentStyle,
          }}
        />
        <Stack.Screen name="profile" options={{ presentation: "modal", headerShown: false, contentStyle }} />
        <Stack.Screen name="find-a-group" options={{ presentation: "modal", headerShown: false, contentStyle }} />
        <Stack.Screen name="report" options={{ presentation: "modal", contentStyle }} />
        <Stack.Screen name="event-message" options={{ presentation: "modal", contentStyle }} />
        <Stack.Screen name="event-item" options={{ presentation: "modal", contentStyle }} />
        <Stack.Screen name="event-item-assign" options={{ presentation: "modal", contentStyle }} />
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
      <Offered />
    </MemberProvider>
  );
}
