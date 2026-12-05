import { Stack } from "expo-router";

import { stackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  return (
    <Stack screenOptions={stackOptions}>
      <Stack.Screen
        name="filter"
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
