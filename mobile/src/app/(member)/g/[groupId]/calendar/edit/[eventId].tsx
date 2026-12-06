import { useLocalSearchParams } from "expo-router";

import { EventFormScreen } from "@/screens/calendar/EventForm";

/** Edit event; `in` names the event's group, and `occurrence` the date of a series it was opened from. */
export default function EditEvent() {
  const { groupId, eventId, in: target, occurrence } = useLocalSearchParams<{
    groupId: string;
    eventId: string;
    in?: string;
    occurrence?: string;
  }>();
  return <EventFormScreen groupId={target ?? groupId} eventId={eventId} occurrence={occurrence ?? null} />;
}
