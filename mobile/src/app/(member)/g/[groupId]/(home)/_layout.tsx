import { Stack } from "expo-router";

import { useStackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  const options = useStackOptions();
  return (
    <Stack screenOptions={options}>
      {/* Presentation is read when a screen opens, so it is set here rather than from inside the page. */}
      <Stack.Screen name="announcements/new" options={{ presentation: "modal" }} />
      <Stack.Screen name="announcements/edit/[id]" options={{ presentation: "modal" }} />
    </Stack>
  );
}
