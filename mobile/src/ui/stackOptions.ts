import type { Stack } from "expo-router";
import type { ComponentProps } from "react";
import { Platform } from "react-native";

import { colors, fonts } from "@/theme/tokens";
import { useColors } from "@/theme/useColors";
import { useScheme } from "@/theme/useScheme";

type Options = NonNullable<ComponentProps<typeof Stack>["screenOptions"]>;
type StaticOptions = Exclude<Options, (...args: never[]) => unknown>;

/** Native headers in the brand type. No header background: the system draws the header, and content scrolls under it. */
export const stackOptions: StaticOptions = {
  headerShadowVisible: false,
  headerTitleStyle: { fontFamily: fonts.semibold, color: colors.espresso },
  headerTintColor: colors.clayText,
  headerBackButtonDisplayMode: "minimal",
  contentStyle: { backgroundColor: colors.paper },
};

/**
 * The options every stack passes. Without a header style the navigator pins
 * its bar to Light, and everything in the bar then resolves light colors on a
 * dark phone, so the bar is given the phone's own setting. The status bar is
 * named too: left to itself it follows the phone's setting, not the mode
 * chosen in Settings, and its clock would be dark on a dark page.
 */
export function useStackOptions(): StaticOptions {
  const { scheme, values } = useScheme();
  const { paper } = useColors();
  const options: StaticOptions = { ...stackOptions, headerUserInterfaceStyle: scheme, statusBarStyle: scheme === "dark" ? "light" : "dark" };
  if (Platform.OS !== "android") return options;
  // Android's `colors` hold only their light values, and its header is white in either mode
  // unless told otherwise, so the top bar takes this mode's plain values.
  return {
    ...options,
    headerStyle: { backgroundColor: values.paper },
    headerTitleStyle: { fontFamily: fonts.semibold, color: values.espresso },
    headerTintColor: values.clayText,
    // The page's own ground, so none of the other mode shows while a page opens.
    contentStyle: { backgroundColor: paper },
    // An iPhone setting that usePreventRemove also turns off and on. On Android the change updates the
    // native header, which crashes the app when it lands as the screen closes, so it never changes here.
    headerBackButtonMenuEnabled: false,
  };
}
