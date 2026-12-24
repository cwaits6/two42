import { useLocalSearchParams } from "expo-router";

import { SendMessageForm } from "@/screens/calendar/SendMessageForm";

/** Send a message, above every tab: an event opens in Home and in Calendar, and the form closes back to either. */
export default function EventMessageScreen() {
  const { groupId, eventId, occurrence } = useLocalSearchParams<{ groupId: string; eventId: string; occurrence?: string }>();
  return <SendMessageForm groupId={groupId} eventId={eventId} occurrence={occurrence ?? null} />;
}
