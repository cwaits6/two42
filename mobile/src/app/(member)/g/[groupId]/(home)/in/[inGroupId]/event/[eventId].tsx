import { Stack, useLocalSearchParams } from "expo-router";

import { ItemGroupScope } from "@/member/ItemGroupScope";
import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

export default function EventInGroupScreen() {
  const { eventId, occurrence, message } = useLocalSearchParams<{ eventId: string; occurrence?: string; message?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <ItemGroupScope>
          <EventDetail eventId={eventId} occurrence={occurrence ?? null} message={message} />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
