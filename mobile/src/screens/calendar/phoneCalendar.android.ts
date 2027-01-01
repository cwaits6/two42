import { getCalendars } from "expo-calendar";
import { Alert, Linking } from "react-native";

import { logWarn } from "@/log";
import { alertWords } from "@/ui/alertWords";

import type { NewEvent } from "./phoneCalendar";

/**
 * The iPhone's openEventForm: Android has no default calendar to ask for, so the form starts on the primary
 * calendar that takes events, else the first that does. Its form has no field for a web address, so the
 * address goes after the notes.
 */
export async function openEventForm({ url, notes, ...event }: NewEvent): Promise<void> {
  const writable = (await getCalendars()).filter((calendar) => calendar.allowsModifications);
  const calendar = writable.find((each) => each.isPrimary) ?? writable[0];
  if (!calendar) throw new Error("no calendar takes events");
  await calendar.addEventWithForm({ ...event, notes: url ? (notes?.trim() ? `${notes}\n\n${url}` : url) : notes });
}

export function sayCalendarAccessOff(): void {
  Alert.alert(...alertWords("Calendar access is off", "Turn on calendar access for two42 in Settings to add events.", "Add to calendar"), [
    { text: "Cancel", style: "cancel" },
    { text: "Open Settings", onPress: () => void openSettings() },
  ]);
}

async function openSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch (error) {
    logWarn("Settings could not be opened", error, { step: "calendar-access" });
  }
}
