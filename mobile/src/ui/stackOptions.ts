import type { Stack } from "expo-router";
import type { ComponentProps } from "react";

import { colors, fonts } from "@/theme/tokens";

type Options = NonNullable<ComponentProps<typeof Stack>["screenOptions"]>;

/** Native headers in the brand type: large titles that collapse on scroll, on Warm Paper. */
export const stackOptions: Exclude<Options, (...args: never[]) => unknown> = {
  headerLargeTitleEnabled: true,
  headerShadowVisible: false,
  headerLargeTitleShadowVisible: false,
  headerStyle: { backgroundColor: colors.paper },
  headerLargeStyle: { backgroundColor: colors.paper },
  headerTitleStyle: { fontFamily: fonts.semibold, color: colors.espresso },
  headerLargeTitleStyle: { fontFamily: fonts.display, color: colors.espresso },
  headerTintColor: colors.clayText,
  headerBackButtonDisplayMode: "minimal",
  contentStyle: { backgroundColor: colors.paper },
};
