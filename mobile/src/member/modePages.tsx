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
  "settings/index",
  "settings/details",
  "settings/privacy",
  "settings/permissions",
  "settings/permission",
  "settings/team-permissions",
  "settings/requests",
  "settings/invites",
  "settings/invite-add",
  "settings/labels",
  "settings/label",
  "settings/teams",
  "about-edit",
  "add-member",
  "add-without-account",
  "edit-member/[personId]",
  "invite-member/[personId]",
  "link-account/[personId]",
  "label-members",
  "label-choices",
  "announcements/new",
  "announcements/edit/[id]",
  "announcements/drafts",
]);

type Route = { route: { name: string } };

/** The `screenLayout` of a tab's stack. */
export const modePageLayout = ({ route, children }: Route & { children: ReactElement }) =>
  MODE_PAGES.has(route.name) ? <ModePages>{children}</ModePages> : children;

/** `useStackOptions()` for a tab's stack: on Android the pages above open on the mode's own ground. */
export function useTabStackOptions(): ComponentProps<typeof Stack>["screenOptions"] {
  const options = useStackOptions();
  const { paper } = useScheme().values;
  if (Platform.OS !== "android") return options;
  return ({ route }: Route) => (MODE_PAGES.has(route.name) ? { ...options, contentStyle: { backgroundColor: paper } } : options);
}
