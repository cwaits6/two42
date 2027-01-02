import { getDefaultCalendarSync } from "expo-calendar";
import { Alert } from "react-native";

import type { ShowDialog } from "@/ui/dialog";

export type NewEvent = { title: string; startDate: Date; endDate: Date; location?: string; notes?: string; url?: string };

/** Opens the system's new-event form, filled in; the member saves it there. Rejects when the form can't open. */
export async function openEventForm(event: NewEvent): Promise<void> {
  await getDefaultCalendarSync().addEventWithForm(event);
}

export function sayCalendarAccessOff(show: ShowDialog = Alert.alert): void {
  show("Calendar access is off", "Turn on calendar access for two42 in Settings to add events.");
}
