import { Stack } from "expo-router";

import { stackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  return (
    <Stack screenOptions={stackOptions}>
      {/* Presentation is read when a screen opens, so it is set here rather than from inside the page. */}
      <Stack.Screen name="new" options={{ presentation: "modal" }} />
    </Stack>
  );
}
