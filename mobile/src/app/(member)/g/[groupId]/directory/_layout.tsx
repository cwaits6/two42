import { Stack } from "expo-router";

import { DIRECTORY_TAB_PAGES, modePageLayoutWith, useTabStackOptions } from "@/member/modePages";

/** Filter and Labels: sheets that size to their own content, which a native header is not part of. */
const sheet = {
  presentation: "formSheet",
  headerShown: false,
  sheetAllowedDetents: "fitToContents",
  sheetGrabberVisible: true,
} as const;

const layout = modePageLayoutWith(DIRECTORY_TAB_PAGES);

export default function TabStack() {
  const options = useTabStackOptions(DIRECTORY_TAB_PAGES);
  return (
    <Stack screenOptions={options} screenLayout={layout}>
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
