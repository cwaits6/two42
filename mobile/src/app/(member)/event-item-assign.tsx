import { useLocalSearchParams } from "expo-router";

import { AssignSomeone } from "@/screens/calendar/AssignSomeone";

/** A host puts a member on an item of an event's list, above every tab as Send a message is. */
export default function EventItemAssignScreen() {
  const { eventId, date, itemId } = useLocalSearchParams<{ eventId: string; date: string; itemId: string }>();
  return <AssignSomeone eventId={eventId} date={date} itemId={itemId} />;
}
