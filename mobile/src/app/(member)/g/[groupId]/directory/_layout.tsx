import { Stack } from "expo-router";

import { modePageLayout, useTabStackOptions } from "@/member/modePages";

/** Filter and Labels: sheets that size to their own content, which a native header is not part of. */
const sheet = {
  presentation: "formSheet",
  headerShown: false,
  sheetAllowedDetents: "fitToContents",
  sheetGrabberVisible: true,
} as const;

export default function TabStack() {
  const options = useTabStackOptions();
  return (
    <Stack screenOptions={options} screenLayout={modePageLayout}>
      <Stack.Screen name="filter" options={sheet} />
      <Stack.Screen name="label-members" options={{ presentation: "modal" }} />
      <Stack.Screen name="label-choices" options={sheet} />
      <Stack.Screen name="add-member" options={{ presentation: "modal" }} />
      <Stack.Screen name="add-without-account" options={{ presentation: "modal" }} />
      <Stack.Screen name="edit-member/[personId]" options={{ presentation: "modal" }} />
      <Stack.Screen name="invite-member/[personId]" options={{ presentation: "modal" }} />
      <Stack.Screen name="link-account/[personId]" options={{ presentation: "modal" }} />
      <Stack.Screen name="print" options={{ presentation: "modal" }} />
    </Stack>
  );
}
