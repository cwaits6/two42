import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { logWarn } from "@/log";

import type { PushDevices } from "./devices";

const TOKEN_KEY = "two42.pushToken";
const EXPLAINED_KEY = "two42.pushExplained";
const ROUTE = "/settings/notifications";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export type Permission = "granted" | "denied" | "undetermined";

export async function permission(): Promise<Permission> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "granted" : status === "denied" ? "denied" : "undetermined";
}

/** True until the member has seen the explainer, while the system has not asked yet. */
export async function shouldExplain(): Promise<boolean> {
  if (!Device.isDevice) return false;
  if ((await SecureStore.getItemAsync(EXPLAINED_KEY)) === "1") return false;
  return (await permission()) === "undetermined";
}

export async function markExplained(): Promise<void> {
  await SecureStore.setItemAsync(EXPLAINED_KEY, "1");
}

/** The Expo push token, or null on a simulator or a build with no EAS project yet. */
async function expoToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  const projectId = (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId;
  if (!projectId) {
    logWarn("Push token skipped: the build has no EAS project id", undefined, { route: ROUTE });
    return null;
  }
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (error) {
    logWarn("Push token unavailable", error, { route: ROUTE });
    return null;
  }
}

/** Registers this phone when the member has allowed notifications. Safe to call on every launch. */
export async function registerIfAllowed(push: PushDevices | null): Promise<void> {
  if (!push || (await permission()) !== "granted") return;
  const token = await expoToken();
  if (!token) return;
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  await push.register(token, Platform.OS === "android" ? "android" : "ios");
}

/** Shows the system prompt, then registers when allowed. */
export async function askAndRegister(push: PushDevices | null): Promise<Permission> {
  await markExplained();
  const { status } = await Notifications.requestPermissionsAsync();
  if (status === "granted") await registerIfAllowed(push);
  return status === "granted" ? "granted" : "denied";
}

export async function registeredToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

/** Stops pushes to this phone for the member signing out. */
export async function unregisterThisDevice(push: PushDevices | null): Promise<void> {
  const token = await registeredToken();
  if (!push || !token) return;
  await push.unregister(token);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}
