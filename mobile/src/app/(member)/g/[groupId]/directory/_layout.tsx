import { Stack } from "expo-router";

import { useStackOptions } from "@/ui/stackOptions";

export default function TabStack() {
  const options = useStackOptions();
  return (
    <Stack screenOptions={options}>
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
      <Stack.Screen name="add-member" options={{ presentation: "modal" }} />
      <Stack.Screen name="add-without-account" options={{ presentation: "modal" }} />
      <Stack.Screen name="edit-member/[personId]" options={{ presentation: "modal" }} />
      <Stack.Screen name="print" options={{ presentation: "modal" }} />
    </Stack>
  );
}
