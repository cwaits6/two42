// Plain values with no React Native import, so app.config.ts and tests can read them.
// Light is the web's palette from docs/design/DESIGN.md; dark is the app's own, in
// docs/design/IPHONE-APP.md. Screens read `colors` from ./tokens, never this file.
const light = {
  clay: "#B85C38",
  clayPressed: "#A65332",
  clayText: "#8A4227",
  clayTint: "#F3D3C2",
  clayDeep: "#5E2A16",
  marigold: "#E8A33D",
  marigoldText: "#7A5411",
  espresso: "#2A211A",
  onEspresso: "#FFFFFF",
  paper: "#F4EEE2",
  card: "#FBF7F0",
  panel: "#F3E7D9",
  sunken: "#ECE3D5",
  field: "#FFFFFF",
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

export type ColorToken = keyof typeof light;
export type Scheme = "light" | "dark";

const dark: Record<ColorToken, string> = {
  // Clay and Marigold stay the same fills; text and tints have their own values.
  clay: "#B85C38",
  clayPressed: "#A65332",
  clayText: "#F0A586",
  clayTint: "#3A231A",
  clayDeep: "#F6D9C9",
  marigold: "#E8A33D",
  marigoldText: "#F0B95E",
  espresso: "#F2F2F3",
  onEspresso: "#0A0A0B",
  paper: "#0A0A0B",
  card: "#1C1C1E",
  panel: "#262628",
  sunken: "#000000",
  field: "#141415",
  muted: "#A7A7AD",
  subtle: "#D1D1D6",
  hairline: "#75757B",
  danger: "#FF8F85",
  dangerTint: "#3D1C1A",
  success: "#86D6A0",
  successTint: "#17301F",
  white: "#FFFFFF",
  glass: "rgba(28,28,30,0.82)",
  scrim: "rgba(0,0,0,0.5)",
};

export const palette: Record<Scheme, Record<ColorToken, string>> = { light, dark };

export const GROUNDS = ["paper", "card", "panel", "sunken", "field"] as const satisfies readonly ColorToken[];

/** WCAG floors: body text, and icons or dividers. */
export const TEXT_FLOOR = 4.5;
export const GRAPHIC_FLOOR = 3;

export type ContrastPair = { fore: ColorToken; ground: ColorToken; floor: number };

const onEveryGround = (fore: ColorToken, floor: number): ContrastPair[] =>
  GROUNDS.map((ground) => ({ fore, ground, floor }));

/**
 * Every pair the app draws. A new color token, or a new pairing of two, gets a
 * row here; the test beside this file measures each one in dark.
 */
export const contrastPairs: ContrastPair[] = [
  ...onEveryGround("espresso", TEXT_FLOOR),
  ...onEveryGround("subtle", TEXT_FLOOR),
  ...onEveryGround("muted", TEXT_FLOOR),
  ...onEveryGround("clayText", TEXT_FLOOR),
  ...onEveryGround("marigoldText", TEXT_FLOOR),
  ...onEveryGround("danger", TEXT_FLOOR),
  ...onEveryGround("success", TEXT_FLOOR),
  ...onEveryGround("clay", GRAPHIC_FLOOR),
  ...onEveryGround("marigold", GRAPHIC_FLOOR),
  ...onEveryGround("hairline", GRAPHIC_FLOOR),
  { fore: "white", ground: "clay", floor: TEXT_FLOOR },
  { fore: "white", ground: "clayPressed", floor: TEXT_FLOOR },
  { fore: "onEspresso", ground: "espresso", floor: TEXT_FLOOR },
  { fore: "onEspresso", ground: "clayText", floor: TEXT_FLOOR },
  { fore: "onEspresso", ground: "danger", floor: TEXT_FLOOR },
  { fore: "clayDeep", ground: "clayTint", floor: TEXT_FLOOR },
  { fore: "clayText", ground: "clayTint", floor: TEXT_FLOOR },
  { fore: "espresso", ground: "clayTint", floor: TEXT_FLOOR },
  { fore: "subtle", ground: "clayTint", floor: TEXT_FLOOR },
  { fore: "muted", ground: "clayTint", floor: TEXT_FLOOR },
  { fore: "danger", ground: "dangerTint", floor: TEXT_FLOOR },
  { fore: "espresso", ground: "dangerTint", floor: TEXT_FLOOR },
  { fore: "success", ground: "successTint", floor: TEXT_FLOOR },
  { fore: "espresso", ground: "successTint", floor: TEXT_FLOOR },
];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two `#RRGGBB` colors. */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}
