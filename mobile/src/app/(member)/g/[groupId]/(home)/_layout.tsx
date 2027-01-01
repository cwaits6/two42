import { Stack } from "expo-router";

import { modePageLayout, useTabStackOptions } from "@/member/modePages";

// A cold-opened form or page gets Home beneath it, so Cancel and the close after a save have somewhere to go.
export const unstable_settings = { anchor: "index" };

export default function TabStack() {
  const options = useTabStackOptions();
  return (
    <Stack screenOptions={options} screenLayout={modePageLayout}>
      {/* Presentation is read when a screen opens, so it is set here rather than from inside the page. */}
      <Stack.Screen name="announcements/new" options={{ presentation: "modal" }} />
      <Stack.Screen name="announcements/edit/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="add-event" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/lesson-form" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/series-form" options={{ presentation: "modal" }} />
    </Stack>
  );
}
