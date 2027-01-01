import * as WebBrowser from "expo-web-browser";
import { Alert, Appearance, Linking } from "react-native";

import { logWarn } from "@/log";
import { palette } from "@/theme/palette";
import { alertWords } from "@/ui/alertWords";

import type { Recording } from "./lessonLibrary";

/**
 * Opens a lesson's recording. A YouTube link goes to the system, which opens
 * the YouTube app when it is installed and the browser when not; any other
 * link opens in the in-app browser.
 */
export async function watchLesson(recording: Exclude<Recording, { kind: "none" }>): Promise<void> {
  try {
    if (recording.kind === "youtube") {
      await Linking.openURL(recording.url);
      return;
    }
    // The in-app browser takes a plain color, read when it opens, not a dynamic one.
    const scheme = Appearance.getColorScheme() === "dark" ? "dark" : "light";
    await WebBrowser.openBrowserAsync(recording.url, { controlsColor: palette[scheme].clayText });
  } catch (error) {
    logWarn("Lesson recording could not be opened", error, { route: "/g/[groupId]/lessons/[id]" });
    Alert.alert(...alertWords("Couldn't open the recording", "Check your connection and try again.", "Lesson"), undefined, { cancelable: true });
  }
}
