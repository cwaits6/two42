import { DynamicColorIOS, Platform, type OpaqueColorValue } from "react-native";

import { palette, type ColorToken } from "./palette";

/**
 * Brand colors, each with a light and a dark value from ./palette. On iOS each
 * is a dynamic color, so native views follow the phone's Light / Dark setting
 * by themselves, with no render. On Android each is its light value alone, so
 * a screen or control drawn there reads `useColors()` from ./useColors, which
 * gives iPhone these same colors. Clay and Marigold are fills only; text and
 * tints use the text-safe tokens.
 */
export type Color = string | OpaqueColorValue;

export const colors = Object.fromEntries(
  (Object.keys(palette.light) as ColorToken[]).map((token) => [
    token,
    Platform.OS === "ios"
      ? DynamicColorIOS({ light: palette.light[token], dark: palette.dark[token] })
      : palette.light[token],
  ]),
) as Record<ColorToken, Color>;

export const fonts = {
  display: "Fraunces_600SemiBold",
  displayItalic: "Fraunces_600SemiBold_Italic",
  body: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
  italic: "Inter_400Regular_Italic",
  semiboldItalic: "Inter_600SemiBold_Italic",
} as const;

/**
 * Sizes at the default text setting. Every Text scales with the phone's text
 * size (Dynamic Type), so layouts must wrap and scroll rather than assume these.
 */
export const type = {
  largeTitle: { fontFamily: fonts.display, fontSize: 32, lineHeight: 38 },
  title: { fontFamily: fonts.display, fontSize: 24, lineHeight: 30 },
  heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26 },
  body: { fontFamily: fonts.body, fontSize: 17, lineHeight: 24 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24 },
  callout: { fontFamily: fonts.body, fontSize: 16, lineHeight: 22 },
  label: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 20 },
  caption: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19 },
  eyebrow: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 17, letterSpacing: 0.6 },
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 12, md: 16, lg: 24, pill: 999 } as const;

/** Material's smallest touch target, larger than Apple's. */
export const ANDROID_TARGET = 48;

/** The smallest touch target on this phone. */
export const MIN_TARGET = Platform.OS === "android" ? ANDROID_TARGET : 44;

/** From this window width, lists show their detail beside them. */
export const WIDE_BREAKPOINT = 600;

/** Reading width for single-column content on a wide window. */
export const READABLE_WIDTH = 720;
