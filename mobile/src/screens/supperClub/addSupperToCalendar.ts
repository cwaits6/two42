import { getDefaultCalendarSync, requestCalendarPermissions } from "expo-calendar";
import { Alert } from "react-native";

import { logWarn } from "@/log";
import { supperEndsAt } from "@/shared/supperLabels";

import type { SupperCardView } from "./supperPage";

/** Opens the system's new-event form filled in with the supper; the member saves it there. */
export async function addSupperToCalendar(
  card: Pick<SupperCardView, "supperId" | "startsAt" | "lengthMinutes" | "address" | "calendarTitle">,
): Promise<void> {
  try {
    const { granted } = await requestCalendarPermissions(true);
    if (!granted) {
      Alert.alert("Calendar access is off", "Turn on calendar access for two42 in Settings to add events.");
      return;
    }
    await getDefaultCalendarSync().addEventWithForm({
      title: card.calendarTitle,
      startDate: new Date(card.startsAt),
      endDate: new Date(supperEndsAt(card.startsAt, card.lengthMinutes)),
      location: card.address ?? undefined,
    });
  } catch (error) {
    logWarn("Add supper to calendar failed", error, { route: "/g/[groupId]/group/supper-club", ids: { supper: card.supperId } });
    Alert.alert("Couldn’t open your calendar", "Try again.");
  }
}
