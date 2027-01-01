import { Stack } from "expo-router";

import { modePageLayout, useTabStackOptions } from "@/member/modePages";

// A page opened from another tab still has the Group tab's list under it.
export const unstable_settings = { anchor: "index" };

export default function TabStack() {
  const options = useTabStackOptions();
  return (
    <Stack screenOptions={options} screenLayout={modePageLayout}>
      {/* Edit About is a form with pages of its own, so it opens as a modal holding its own stack. */}
      <Stack.Screen name="about-edit" options={{ presentation: "modal", headerShown: false }} />
      <Stack.Screen
        name="serving/sign-up"
        options={{
          presentation: "formSheet",
          // The sheet sizes to its own content, which a native header is not part of.
          headerShown: false,
          sheetAllowedDetents: "fitToContents",
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen name="serving/team-settings" options={{ presentation: "modal" }} />
      <Stack.Screen name="serving/email" options={{ presentation: "modal" }} />
      <Stack.Screen name="serving/assign" options={{ presentation: "modal" }} />
      <Stack.Screen name="serving/team-about" options={{ presentation: "modal" }} />
      <Stack.Screen name="serving/team-item" options={{ presentation: "modal" }} />
      <Stack.Screen name="serving/team-edit" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/sign-up" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/bring-list" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/move" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/length" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/date" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/rotation-form" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/add-party" options={{ presentation: "modal" }} />
      <Stack.Screen name="supper-club/hosting-details" options={{ presentation: "modal" }} />
      <Stack.Screen name="settings/invite-add" options={{ presentation: "modal" }} />
      <Stack.Screen name="settings/label" options={{ presentation: "modal" }} />
      <Stack.Screen name="prayer/new" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/lesson-form" options={{ presentation: "modal" }} />
      <Stack.Screen name="lessons/series-form" options={{ presentation: "modal" }} />
      <Stack.Screen name="give/fund" options={{ presentation: "modal" }} />
      <Stack.Screen name="give/fund-person" options={{ presentation: "modal" }} />
    </Stack>
  );
}
