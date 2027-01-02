import * as Clipboard from "expo-clipboard";
import { Alert, Platform, Share } from "react-native";

import { logWarn } from "@/log";
import type { ShowDialog } from "@/ui/dialog";

/** Where a calendar link is offered: its route, and the name its log lines use. */
export type LinkSource = { route: string; name: string };

// The link carries the member's token, and the phone's own error can repeat it, so a failure logs neither.

export async function shareCalendarLink(link: string, { route, name }: LinkSource, show: ShowDialog = Alert.alert): Promise<void> {
  try {
    // Only iOS shares `url`; elsewhere the link has to be the message.
    await Share.share(Platform.OS === "ios" ? { url: link } : { message: link });
  } catch {
    logWarn(`${name} could not be shared`, undefined, { route });
    show("Couldn’t share your calendar link", "Try again.");
  }
}

/** Copies the link; false when the phone refused. */
export async function copyCalendarLink(link: string, { route, name }: LinkSource): Promise<boolean> {
  // Sensitive keeps the link out of the preview Android shows after a copy.
  const copied = await Clipboard.setStringAsync(link, { android: { isSensitive: true } }).catch(() => false);
  if (!copied) logWarn(`${name} could not be copied`, undefined, { route });
  return copied;
}
