import type { Stack } from "expo-router";
import type { ComponentProps, ReactElement } from "react";
import { Platform } from "react-native";

import { ModePages } from "@/theme/useColors";
import { useScheme } from "@/theme/useScheme";
import { useStackOptions } from "@/ui/stackOptions";

/**
 * The Directory tab's pages that follow Light and Dark on Android, by their
 * route's name in the tab's stack. Every other page there is still light in
 * both modes, as `LIGHT_ON_ANDROID` in the member layout says. A page joins this
 * list once it, and every control on it, draws with `useColors()`.
 */
export const DIRECTORY_TAB_PAGES: ReadonlySet<string> = new Set([
  "index",
  "filter",
  "person/[personId]",
  "household/[householdId]",
  "roster/[rosterId]",
]);

type Route = { route: { name: string } };

/** The `screenLayout` of a tab's stack. `own` names its pages that follow the mode. */
export function modePageLayoutWith(own: ReadonlySet<string>) {
  return function layout({ route, children }: Route & { children: ReactElement }) {
    return own.has(route.name) ? <ModePages>{children}</ModePages> : children;
  };
}

/** `useStackOptions()` for a tab's stack: on Android the pages in `own` open on the mode's own ground. */
export function useTabStackOptions(own: ReadonlySet<string>): ComponentProps<typeof Stack>["screenOptions"] {
  const options = useStackOptions();
  const { paper } = useScheme().values;
  if (Platform.OS !== "android") return options;
  return ({ route }: Route) => (own.has(route.name) ? { ...options, contentStyle: { backgroundColor: paper } } : options);
}
