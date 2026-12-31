import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

import { logWarn } from "@/log";

import type { PushDevices, PushOutcome } from "./devices";

const TOKEN_KEY = "two42.pushToken";
const EXPLAINED_KEY = "two42.pushExplained";
const ROUTE = "/settings/notifications";
// The system can wait forever for an APNs token, and sign-out waits on any registration in flight.
const TOKEN_WAIT_MS = 15_000;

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TOKEN_WAIT_MS);
  });
  try {
    const token = await Promise.race([
      Notifications.getExpoPushTokenAsync({ projectId }).then(({ data }) => data),
      timedOut,
    ]);
    if (!token) logWarn("Push token skipped: the system did not answer in time", undefined, { route: ROUTE });
    return token;
  } catch (error) {
    logWarn("Push token unavailable", error, { route: ROUTE });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** off: notifications aren't allowed, this phone has no push token to register, or the member is signing out. */
export type Registration = PushOutcome | "off";

// From sign-out's start until the member is signed out, no registration may begin;
// those already running finish before the device is unregistered, so the server sees them first.
let stopping = false;
const running = new Set<Promise<Registration>>();
// The part of each registration that writes the token on this phone, which forgetting it waits for.
const saving = new Set<Promise<string | null>>();

function track<T>(set: Set<Promise<T>>, promise: Promise<T>): void {
  set.add(promise);
  const done = () => set.delete(promise);
  promise.then(done, done);
}

async function saveToken(push: PushDevices | null): Promise<string | null> {
  if (stopping || !push || (await permission()) !== "granted") return null;
  const token = await expoToken();
  if (!token || stopping) return null;
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  return token;
}

/** Registers this phone when the member has allowed notifications. Safe to call on every launch. */
export function registerIfAllowed(push: PushDevices | null): Promise<Registration> {
  const saved = saveToken(push);
  track(saving, saved);
  const registration = saved.then((token): Promise<Registration> | Registration =>
    token && push ? push.register(token, Platform.OS === "android" ? "android" : "ios") : "off",
  );
  track(running, registration);
  return registration;
}

/**
 * Tells the server whether this phone can get a push: registers it while notifications are allowed,
 * and pauses it once they are off, so what would have come here can go by email. For each launch and return.
 */
export async function syncRegistration(push: PushDevices | null): Promise<Registration> {
  if (!push) return "off";
  if ((await permission()) === "granted") return registerIfAllowed(push);
  const token = await registeredToken();
  if (!token || stopping) return "off";
  // Notifications may have been allowed while the pause was on its way, and it can land after that registration.
  const pausing = push.pause(token).then(async (): Promise<Registration> =>
    (await permission()) === "granted" ? registerIfAllowed(push) : "off",
  );
  track(running, pausing);
  return pausing;
}

/**
 * Forgets this phone's saved registration without telling the server, whose copy went with the deleted account.
 * It waits only for token writes on this phone, never for the server, so a stalled request can't hold up sign-out.
 */
export async function forgetThisDevice(): Promise<void> {
  stopping = true;
  await Promise.allSettled([...saving]);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** Lets registrations start again once the member is signed out. */
export function resumeRegistration(): void {
  stopping = false;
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

/** Stops pushes to this phone for the member signing out. False when the server refused or couldn't be reached. */
export async function unregisterThisDevice(push: PushDevices | null): Promise<boolean> {
  stopping = true;
  await Promise.allSettled([...running]);
  // The demo build has nothing to stop, and its unsigned simulator build can't read the token.
  if (!push) return true;
  const token = await registeredToken();
  if (!token) return true;
  if ((await push.unregister(token)) === "failed") return false;
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  return true;
}
