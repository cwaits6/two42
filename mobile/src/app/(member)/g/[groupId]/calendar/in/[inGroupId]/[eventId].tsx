import { Stack, useLocalSearchParams } from "expo-router";

import { ItemGroupScope } from "@/member/ItemGroupScope";
import { EventDetail } from "@/screens/EventDetail";
import { ANSWER_PARAM } from "@/shared/questions";
import { Screen } from "@/ui/Screen";

/** An event of another of the member's groups, opened from the calendar for all groups. */
export default function EventInGroupScreen() {
  const { eventId, occurrence, [ANSWER_PARAM]: answer } = useLocalSearchParams<{ eventId: string; occurrence?: string; [ANSWER_PARAM]?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <ItemGroupScope>
          <EventDetail eventId={eventId} occurrence={occurrence ?? null} goingPicked={answer === "yes"} manage="header" />
        </ItemGroupScope>
      </Screen>
    </>
  );
}
