import { getDefaultCalendarSync, requestCalendarPermissions } from "expo-calendar";
import { Alert } from "react-native";

import type { Event } from "@/data/types";
import { logWarn } from "@/log";
import { meetingEndMs } from "@/shared/meetings";

/** Opens the system's new-event form filled in with the event; the member saves it there. */
export async function addToCalendar(event: Event): Promise<void> {
  try {
    const { granted } = await requestCalendarPermissions(true);
    if (!granted) {
      Alert.alert("Calendar access is off", "Turn on calendar access for two42 in Settings to add events.");
      return;
    }
    await getDefaultCalendarSync().addEventWithForm({
      title: event.title,
      startDate: new Date(event.start_time),
      endDate: new Date(meetingEndMs(event.start_time, event.end_time)),
      location: event.location ?? undefined,
      notes: event.description ?? undefined,
      url: event.meeting_url ?? undefined,
    });
  } catch (error) {
    logWarn("Add to calendar failed", error, { route: "/g/[groupId]/calendar/[id]", ids: { event: event.id } });
    Alert.alert("Couldn’t open your calendar", "Try again.");
  }
}
