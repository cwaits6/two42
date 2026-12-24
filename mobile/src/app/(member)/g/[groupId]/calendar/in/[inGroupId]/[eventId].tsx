import { Stack, useLocalSearchParams } from "expo-router";

import { ItemGroupScope } from "@/member/ItemGroupScope";
import { everyDateTap, goingTap, type GoingParams } from "@/screens/calendar/goingTap";
import { EventDetail } from "@/screens/EventDetail";
import { Screen } from "@/ui/Screen";

/** An event of another of the member's groups, opened from the calendar for all groups. */
export default function EventInGroupScreen() {
  const { eventId, occurrence, message, ...going } = useLocalSearchParams<{ eventId: string; occurrence?: string; message?: string } & GoingParams>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <ItemGroupScope>
          <EventDetail
            eventId={eventId}
            occurrence={occurrence ?? null}
            message={message}
            goingPicked={goingTap(going)}
            everyDatePicked={everyDateTap(going)}
            manage="header"
          />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
