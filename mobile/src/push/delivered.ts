import * as Notifications from "expo-notifications";

import { logWarn } from "@/log";

/**
 * Takes every notification this phone already shows off it. All of them, since iOS keeps what the
 * notification extension wrote, and they were sent to the person who is leaving.
 */
export async function dismissDelivered(): Promise<void> {
  try {
    await Notifications.dismissAllNotificationsAsync();
  } catch (error) {
    logWarn("Shown notifications not cleared", error, { route: "/messages", step: "dismiss" });
  }
}
