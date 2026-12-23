import { Stack, useLocalSearchParams } from "expo-router";

import { EventDetail } from "@/screens/EventDetail";
import { ANSWER_PARAM } from "@/shared/questions";
import { Screen } from "@/ui/Screen";

export default function EventScreen() {
  const { eventId, occurrence, [ANSWER_PARAM]: answer } = useLocalSearchParams<{ eventId: string; occurrence?: string; [ANSWER_PARAM]?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: "Event" }} />
      <Screen>
        <EventDetail eventId={eventId} occurrence={occurrence ?? null} goingPicked={answer === "yes"} manage="header" />
      </Screen>
    </>
  );
}
