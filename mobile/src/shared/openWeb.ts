import * as WebBrowser from "expo-web-browser";
import { Alert, Appearance } from "react-native";

import { webUrl } from "@/config";
import { logWarn } from "@/log";
import { palette } from "@/theme/palette";

export const HELP_URL = "https://docs.two42.io";

/** Opens a page of the web app (a path) or the help site (a full URL) in the in-app browser. */
export async function openWeb(pathOrUrl: string): Promise<void> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : webUrl(pathOrUrl);
  try {
    // The in-app browser takes a plain color, read when it opens, not a dynamic one.
    const scheme = Appearance.getColorScheme() === "dark" ? "dark" : "light";
    await WebBrowser.openBrowserAsync(url, { controlsColor: palette[scheme].clayText });
  } catch (error) {
    logWarn("Web page could not be opened", error, { route: "/web" });
    Alert.alert("Couldn't open the page", "Check your connection and try again.");
  }
}
