import { Stack } from "expo-router";

import { HOME_TAB_PAGES, modePageLayoutWith, useTabStackOptions } from "@/member/modePages";

// A cold-opened form or page gets Home beneath it, so Cancel and the close after a save have somewhere to go.
export const unstable_settings = { anchor: "index" };

const screenLayout = modePageLayoutWith(HOME_TAB_PAGES);

export default function TabStack() {
  const options = useTabStackOptions(HOME_TAB_PAGES);
  return (
    <Stack screenOptions={options} screenLayout={screenLayout}>
      {/* Presentation is read when a screen opens, so it is set here rather than from inside the page. */}
      <Stack.Screen name="announcements/new" options={{ presentation: "modal" }} />
      <Stack.Screen name="announcements/edit/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="add-event" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/lesson-form" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/series-form" options={{ presentation: "modal" }} />
    </Stack>
  );
}
