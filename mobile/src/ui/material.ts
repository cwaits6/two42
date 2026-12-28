import type { MaterialColors } from "@expo/ui/jetpack-compose";

import type { ColorToken } from "@/theme/palette";

export { ANDROID_TARGET } from "@/theme/tokens";

/** The height of a navigation drawer item and of a floating action button. */
export const MATERIAL_ITEM = 56;

/**
 * The brand palette in Material 3's color roles, for the parts of the Android
 * frame the app draws itself: the bottom bar, the drawer, the top bar's
 * buttons and the floating Add button. Takes one mode's plain values, so each
 * caller follows Light and Dark by a render.
 */
export function materialRoles(values: Record<ColorToken, string>) {
  return {
    /** The bottom bar and the drawer sheet. */
    surfaceContainer: values.card,
    /** The pill behind the selected tab or drawer item. */
    secondaryContainer: values.clayTint,
    onSecondaryContainer: values.clayDeep,
    onSurface: values.espresso,
    onSurfaceVariant: values.muted,
    /** The floating Add button: Clay with white, a pair measured in both modes. */
    primaryContainer: values.clay,
    onPrimaryContainer: values.white,
    outlineVariant: values.hairline,
    scrim: values.scrim,
  };
}

/**
 * The same palette as the color roles Compose draws with, for the sheets and
 * pickers. A role left out of Compose's scheme takes its color from the
 * phone's wallpaper, so this names every role they read.
 */
export function composeColors(values: Record<ColorToken, string>): Partial<MaterialColors> {
  const roles = {
    primary: values.clayText,
    onPrimary: values.onEspresso,
    primaryContainer: values.clayTint,
    onPrimaryContainer: values.clayDeep,
    secondaryContainer: values.clayTint,
    onSecondaryContainer: values.clayDeep,
    tertiaryContainer: values.clayTint,
    onTertiaryContainer: values.clayDeep,
    background: values.paper,
    onBackground: values.espresso,
    surface: values.card,
    onSurface: values.espresso,
    surfaceVariant: values.panel,
    onSurfaceVariant: values.muted,
    surfaceContainerLow: values.card,
    surfaceContainer: values.card,
    surfaceContainerHigh: values.card,
    surfaceContainerHighest: values.panel,
    outline: values.hairline,
    outlineVariant: values.hairline,
    error: values.danger,
    onError: values.onEspresso,
  };
  return roles as Partial<MaterialColors>;
}
