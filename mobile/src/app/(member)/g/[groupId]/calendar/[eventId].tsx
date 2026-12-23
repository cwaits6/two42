import { Stack, useLocalSearchParams } from "expo-router";

import { everyDateTap, goingTap, type GoingParams } from "@/screens/calendar/goingTap";
import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

export default function EventScreen() {
  const { eventId, occurrence, ...going } = useLocalSearchParams<{ eventId: string; occurrence?: string } & GoingParams>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <EventDetail
          eventId={eventId}
          occurrence={occurrence ?? null}
          goingPicked={goingTap(going)}
          everyDatePicked={everyDateTap(going)}
          manage="header"
        />
      </Screen>
    </>
  );
}
