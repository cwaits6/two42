import type { Stack } from "expo-router";
import type { ComponentProps } from "react";

import { colors, fonts } from "@/theme/tokens";

type Options = NonNullable<ComponentProps<typeof Stack>["screenOptions"]>;

/** Native headers in the brand type. No header background: the system draws the header, and content scrolls under it. */
export const stackOptions: Exclude<Options, (...args: never[]) => unknown> = {
  headerShadowVisible: false,
  headerTitleStyle: { fontFamily: fonts.semibold, color: colors.espresso },
  headerTintColor: colors.clayText,
  headerBackButtonDisplayMode: "minimal",
  contentStyle: { backgroundColor: colors.paper },
};
