import type { Stack } from "expo-router";
import type { ComponentProps, ReactElement } from "react";
import { Platform } from "react-native";

import { ModePages } from "@/theme/useColors";
import { useScheme } from "@/theme/useScheme";
import { useStackOptions } from "@/ui/stackOptions";

/**
 * The pages of a group's tabs that follow Light and Dark on Android, by their
 * route's name in the tab's stack. Every other page there is still light in
 * both modes, as `LIGHT_ON_ANDROID` in the member layout says. A page joins this
 * list once it, and every control on it, draws with `useColors()`.
 */
export const MODE_PAGES: ReadonlySet<string> = new Set([
  "add-event",
  "announcements/index",
  "announcements/[id]",
  "in/[inGroupId]/announcement/[id]",
  "in/[inGroupId]/event/[eventId]",
]);

/** Home's first page, which only that tab's stack names: every tab's first page is called `index`. */
export const HOME_TAB_PAGES: ReadonlySet<string> = new Set(["index"]);

/** Every page of the Calendar tab, whose names are too plain to be that tab's alone. */
export const CALENDAR_TAB_PAGES: ReadonlySet<string> = new Set([
  "index",
  "new",
  "cancelled",
  "[eventId]",
  "edit/[eventId]",
  "in/[inGroupId]/[eventId]",
]);

type Route = { route: { name: string } };

/** The `screenLayout` of a tab's stack. `own` holds more names, for that stack alone. */
export function modePageLayoutWith(own?: ReadonlySet<string>) {
  return function layout({ route, children }: Route & { children: ReactElement }) {
    return MODE_PAGES.has(route.name) || own?.has(route.name) ? <ModePages>{children}</ModePages> : children;
  };
}

/** `useStackOptions()` for a tab's stack: on Android the pages above, and those in `own`, open on the mode's own ground. */
export function useTabStackOptions(own?: ReadonlySet<string>): ComponentProps<typeof Stack>["screenOptions"] {
  const options = useStackOptions();
  const { paper } = useScheme().values;
  if (Platform.OS !== "android") return options;
  return ({ route }: Route) =>
    MODE_PAGES.has(route.name) || own?.has(route.name) ? { ...options, contentStyle: { backgroundColor: paper } } : options;
}
