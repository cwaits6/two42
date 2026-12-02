// Brand values from docs/design/DESIGN.md. Text colours are the text-safe
// variants: Clay and Marigold are fills only on light grounds.
export const colors = {
  clay: "#B85C38",
  clayPressed: "#A65332",
  clayText: "#8A4227",
  clayTint: "#F3D3C2",
  clayDeep: "#5E2A16",
  marigold: "#E8A33D",
  marigoldText: "#7A5411",
  espresso: "#2A211A",
  paper: "#F4EEE2",
  card: "#FBF7F0",
  panel: "#F3E7D9",
  sunken: "#ECE3D5",
  muted: "#5C5044",
  subtle: "#4A3F35",
  hairline: "#DED3C3",
  danger: "#B42318",
  dangerTint: "#F7DEDB",
  success: "#2F6E45",
  successTint: "#DDEBDF",
  white: "#FFFFFF",
  glass: "rgba(255,255,255,0.8)",
  scrim: "rgba(42,33,26,0.25)",
} as const;

export const fonts = {
  display: "Fraunces_600SemiBold",
  body: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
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

/** Apple's minimum touch target. */
export const MIN_TARGET = 44;

/** From this window width, lists show their detail beside them. */
export const WIDE_BREAKPOINT = 600;

/** Reading width for single-column content on a wide window. */
export const READABLE_WIDTH = 720;
