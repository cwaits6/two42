import { Redirect, Stack } from "expo-router";
import type { ReactElement } from "react";

import { useMember } from "@/member/MemberContext";
import { LightPages } from "@/theme/useColors";
import { stackOptions, useStackOptions } from "@/ui/stackOptions";

/** A page opened from outside the sheet, such as Edit my details in the Directory, keeps the menu under it to go back to. */
export const unstable_settings = { anchor: "index" };

type PageRoute = { route: { name: string } };

/** Church admin's pages draw with `useColors()`; the others still draw with `colors`, which are light in both modes on Android. */
const followsMode = ({ route }: PageRoute) => route.name.startsWith("admin/");

const lightOnAndroid = ({ route, children }: PageRoute & { children: ReactElement }) =>
  followsMode({ route }) ? children : <LightPages>{children}</LightPages>;

/** The profile menu's own stack, so its pages open inside the sheet with a back button. */
export default function ProfileStack() {
  const { viewer } = useMember();
  const options = useStackOptions();
  // A link can open this route for an account with no profile; its pages all read one.
  if (!viewer) return <Redirect href="/" />;
  return (
    <Stack
      screenOptions={(page) => (followsMode(page) ? options : { ...options, contentStyle: stackOptions.contentStyle })}
      screenLayout={lightOnAndroid}
    >
      {/* Presentation is read when a screen opens; set from inside the page, it moved the open form and left its title and typing behind. */}
      <Stack.Screen name="add-group" options={{ presentation: "modal" }} />
      <Stack.Screen name="feedback" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/invite" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/form" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/person" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/groups/add" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/import" options={{ presentation: "modal" }} />
    </Stack>
  );
}
