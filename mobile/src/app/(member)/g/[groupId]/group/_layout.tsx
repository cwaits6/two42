import { Stack } from "expo-router";

import { stackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  return (
    <Stack screenOptions={stackOptions}>
      {/* Edit About is a form with pages of its own, so it opens as a modal holding its own stack. */}
      <Stack.Screen name="about-edit" options={{ presentation: "modal", headerShown: false }} />
    </Stack>
  );
}
