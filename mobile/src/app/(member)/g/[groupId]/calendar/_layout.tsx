import { Stack } from "expo-router";

import { CALENDAR_TAB_PAGES, modePageLayoutWith, useTabStackOptions } from "@/member/modePages";

const screenLayout = modePageLayoutWith(CALENDAR_TAB_PAGES);

export default function TabStack() {
  const options = useTabStackOptions(CALENDAR_TAB_PAGES);
  return (
    <Stack screenOptions={options} screenLayout={screenLayout}>
      <Stack.Screen name="new" options={{ presentation: "modal" }} />
      <Stack.Screen name="edit/[eventId]" options={{ presentation: "modal" }} />
      <Stack.Screen
        name="cancelled"
        options={{
          presentation: "formSheet",
          // The sheet sizes to its own content, which a native header is not part of.
          headerShown: false,
          sheetAllowedDetents: "fitToContents",
          sheetGrabberVisible: true,
        }}
      />
    </Stack>
  );
}
