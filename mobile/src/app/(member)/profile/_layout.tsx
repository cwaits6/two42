import { Redirect, Stack } from "expo-router";
import type { ReactElement } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useMember } from "@/member/MemberContext";
import { colors } from "@/theme/tokens";
import { LightPages } from "@/theme/useColors";
import { useStackOptions } from "@/ui/stackOptions";

/** A page opened from outside the sheet, such as Edit my details in the Directory, keeps the menu under it to go back to. */
export const unstable_settings = { anchor: "index" };

/**
 * The pages that still draw with `colors` from the theme's tokens, which are
 * light in both modes on Android. Each gets a light ground over the stack's own.
 * A page leaves this list once it, and every control on it, draws with `useColors()`.
 */
const LIGHT_ON_ANDROID = new Set(["messages-backup", "export-messages", "add-group", "find-a-group"]);

type PageRoute = { route: { name: string } };

const lightOnAndroid = ({ route, children }: PageRoute & { children: ReactElement }) =>
  Platform.OS === "android" && (LIGHT_ON_ANDROID.has(route.name) || route.name.startsWith("admin/")) ? (
    <LightPages>
      <View style={styles.light}>{children}</View>
    </LightPages>
  ) : (
    children
  );

const styles = StyleSheet.create({ light: { flex: 1, backgroundColor: colors.paper } });

/** The profile menu's own stack, so its pages open inside the sheet with a back button. */
export default function ProfileStack() {
  const { viewer } = useMember();
  const options = useStackOptions();
  // A link can open this route for an account with no profile; its pages all read one.
  if (!viewer) return <Redirect href="/" />;
  return (
    <Stack screenOptions={options} screenLayout={lightOnAndroid}>
      {/* Presentation is read when a screen opens; set from inside the page, it moved the open form and left its title and typing behind. */}
      <Stack.Screen name="add-group" options={{ presentation: "modal" }} />
      <Stack.Screen name="feedback" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/invite" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/members/invite/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/members/link/[id]" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/form" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/households/person" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/groups/add" options={{ presentation: "modal" }} />
      <Stack.Screen name="admin/import" options={{ presentation: "modal" }} />
    </Stack>
  );
}
