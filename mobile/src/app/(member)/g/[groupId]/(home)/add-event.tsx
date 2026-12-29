import { useLocalSearchParams } from "expo-router";

import { EventFormScreen } from "@/screens/calendar/EventForm";

/** Add event from Home, in Home's own stack, so Cancel and a save return to Home. */
export default function AddEvent() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  return <EventFormScreen groupId={groupId} date={null} />;
}
