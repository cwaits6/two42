import { Stack, useLocalSearchParams } from "expo-router";

import { ItemGroupScope } from "@/member/ItemGroupScope";
import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

/** An event of another of the member's groups, opened from the calendar for all groups. */
export default function EventInGroupScreen() {
  const { eventId, occurrence } = useLocalSearchParams<{ eventId: string; occurrence?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <ItemGroupScope>
          <EventDetail eventId={eventId} occurrence={occurrence ?? null} manage="header" />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
