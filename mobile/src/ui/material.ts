import type { ColorToken } from "@/theme/palette";

/** Material's smallest touch target, larger than the iPhone's. */
export const ANDROID_TARGET = 48;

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
