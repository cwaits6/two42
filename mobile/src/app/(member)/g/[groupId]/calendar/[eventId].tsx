import { Stack, useLocalSearchParams } from "expo-router";

import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

export default function EventScreen() {
  const { eventId, occurrence } = useLocalSearchParams<{ eventId: string; occurrence?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <EventDetail eventId={eventId} occurrence={occurrence ?? null} manage="header" />
      </Screen>
    </>
  );
}
