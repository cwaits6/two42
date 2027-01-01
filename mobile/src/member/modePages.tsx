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
  "about",
  "prayer/index",
  "prayer/[requestId]",
  "prayer/new",
  "serving/index",
  "serving/[teamId]",
  "serving/sign-up",
  "serving/team-settings",
  "serving/email",
  "serving/team-about",
  "serving/team-item",
  "serving/team-edit",
  "serving/team-members",
  "serving/roster-add",
  "serving/stats",
  "supper-club/index",
  "supper-club/sign-up",
  "supper-club/bring-list",
  "supper-club/move",
  "supper-club/length",
  "supper-club/date",
  "supper-club/rotation-form",
  "supper-club/add-party",
  "supper-club/hosting-details",
  "supper-club/rotation/[rotationId]/index",
  "supper-club/rotation/[rotationId]/tables",
  "lessons/index",
  "lessons/[id]",
  "lessons/lesson-form",
  "lessons/series-form",
  "lessons/series/index",
  "lessons/series/[id]",
  "give/index",
  "give/fund",
  "give/fund-person",
]);

/** The Group tab's first page, which only that tab's stack names: every tab's first page is called `index`. */
export const GROUP_TAB_PAGES: ReadonlySet<string> = new Set(["index"]);

type Route = { route: { name: string } };

/** The `screenLayout` of a tab's stack. `own` holds more names, for that stack alone. */
export function modePageLayoutWith(own?: ReadonlySet<string>) {
  return function layout({ route, children }: Route & { children: ReactElement }) {
    return MODE_PAGES.has(route.name) || own?.has(route.name) ? <ModePages>{children}</ModePages> : children;
  };
}

export const modePageLayout = modePageLayoutWith();

/** `useStackOptions()` for a tab's stack: on Android the pages above, and those in `own`, open on the mode's own ground. */
export function useTabStackOptions(own?: ReadonlySet<string>): ComponentProps<typeof Stack>["screenOptions"] {
  const options = useStackOptions();
  const { paper } = useScheme().values;
  if (Platform.OS !== "android") return options;
  return ({ route }: Route) =>
    MODE_PAGES.has(route.name) || own?.has(route.name) ? { ...options, contentStyle: { backgroundColor: paper } } : options;
}
