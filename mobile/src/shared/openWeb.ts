import * as WebBrowser from "expo-web-browser";
import { Alert, Appearance, Platform } from "react-native";

import { API_URL, webUrl } from "@/config";
import { logWarn } from "@/log";
import { palette } from "@/theme/palette";
import { alertWords } from "@/ui/alertWords";

import { androidClaims } from "./links";

export const HELP_URL = "https://docs.two42.io";

/** Pages anyone can read; opening them needs no sign-in. */
const PUBLIC_PATHS = new Set(["/privacy", "/terms"]);
/** How long a tap waits for a sign-in code before opening the page without one. */
export const SIGN_IN_WAIT_MS = 4000;

type WebSignIn = (path: string) => Promise<string | null>;

let webSignIn: WebSignIn | null = null;

/** Set once at start-up, so pages of the web app open signed in as the app's member. */
export function setWebSignIn(signIn: WebSignIn | null): void {
  webSignIn = signIn;
}

async function pageUrl(path: string): Promise<string> {
  const plain = webUrl(path);
  if (!webSignIn || PUBLIC_PATHS.has(path)) return plain;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SIGN_IN_WAIT_MS);
  });
  try {
    return (await Promise.race([webSignIn(path), waited])) ?? plain;
  } catch (error) {
    logWarn("Web sign-in failed", error, { route: "/web" });
    return plain;
  } finally {
    clearTimeout(timer);
  }
}

async function openInApp(url: string): Promise<void> {
  // The in-app browser takes a plain color, read when it opens, not a dynamic one.
  const scheme = Appearance.getColorScheme() === "dark" ? "dark" : "light";
  await WebBrowser.openBrowserAsync(url, { controlsColor: palette[scheme].clayText });
}

/**
 * Throws when Android would hand the page straight back to this app: the app
 * claims the link, and with no Custom Tabs browser to name, the system picks
 * what opens it. A link screen that opens its web page would loop for ever.
 */
async function assertLeavesApp(url: string): Promise<void> {
  if (Platform.OS !== "android" || !androidClaims(url, API_URL)) return;
  const { preferredBrowserPackage } = await WebBrowser.getCustomTabsSupportingBrowsersAsync();
  if (!preferredBrowserPackage) throw new Error("No browser can show a link this app opens");
}

/** Opens an address someone added, as it is, in the in-app browser, which shows PDFs too. False when it can't be. */
export async function openAddress(url: string): Promise<boolean> {
  try {
    await openInApp(url);
    return true;
  } catch (error) {
    logWarn("Address could not be opened", error, { route: "/web" });
    return false;
  }
}

/** Opens a page of the web app (a path) or the help site (a full URL) in the in-app browser. */
export async function openWeb(pathOrUrl: string): Promise<void> {
  try {
    const url = pathOrUrl.startsWith("https://") ? pathOrUrl : await pageUrl(pathOrUrl);
    await assertLeavesApp(url);
    await openInApp(url);
  } catch (error) {
    logWarn("Web page could not be opened", error, { route: "/web" });
    Alert.alert(...alertWords("Couldn't open the page", "Check your connection and try again.", "two42"), undefined, { cancelable: true });
  }
}
