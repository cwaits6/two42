import * as WebBrowser from "expo-web-browser";
import { Alert } from "react-native";

import { webUrl } from "@/config";
import { logWarn } from "@/log";

export const HELP_URL = "https://docs.two42.io";

/** Opens a page of the web app (a path) or the help site (a full URL) in the in-app browser. */
export async function openWeb(pathOrUrl: string): Promise<void> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : webUrl(pathOrUrl);
  try {
    await WebBrowser.openBrowserAsync(url, { controlsColor: "#8A4227" });
  } catch (error) {
    logWarn("Web page could not be opened", error, { route: "/more" });
    Alert.alert("Couldn't open the page", "Check your connection and try again.");
  }
}
