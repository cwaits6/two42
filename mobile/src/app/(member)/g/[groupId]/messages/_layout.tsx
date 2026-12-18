import { Stack } from "expo-router";

import { useStackOptions } from "@/ui/stackOptions";

export const unstable_settings = { anchor: "index" };

export default function TabStack() {
  const options = useStackOptions();
  return (
    <Stack screenOptions={options}>
      <Stack.Screen name="new" options={{ presentation: "modal" }} />
      <Stack.Screen name="[conversationId]/report" options={{ presentation: "modal" }} />
    </Stack>
  );
}
