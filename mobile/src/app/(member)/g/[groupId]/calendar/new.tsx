import { useLocalSearchParams } from "expo-router";

import { EventFormScreen } from "@/screens/calendar/EventForm";

/** Add event; `in` names the group it goes to when the calendar shows all groups. */
export default function NewEvent() {
  const { groupId, in: target, date } = useLocalSearchParams<{ groupId: string; in?: string; date?: string }>();
  return <EventFormScreen groupId={target ?? groupId} date={date ?? null} />;
}
