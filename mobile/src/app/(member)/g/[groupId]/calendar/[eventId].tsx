import { Stack, useLocalSearchParams } from "expo-router";

import { everyDateTap, goingTap, type GoingParams } from "@/screens/calendar/goingTap";
import { useEventLink, type EventLinkParams } from "@/screens/calendar/useEventLink";
import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

export default function EventScreen() {
  const { eventId, occurrence, message, reply, for: people, ...going } = useLocalSearchParams<
    { eventId: string; occurrence?: string; message?: string } & EventLinkParams & GoingParams
  >();
  const link = useEventLink({ reply, for: people });
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <EventDetail
          eventId={eventId}
          occurrence={occurrence ?? null}
          message={message}
          goingPicked={goingTap(going)}
          everyDatePicked={everyDateTap(going)}
          link={link}
          manage="header"
        />
      </Screen>
    </>
  );
}
