import { Stack } from "expo-router";

import { useStackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  const options = useStackOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="new" options={{ presentation: "modal" }} />
      <Stack.Screen name="edit/[eventId]" options={{ presentation: "modal" }} />
    </Stack>
  );
}
