import { Text as RNText, type TextProps } from "react-native";

import { colors, type, type Color } from "@/theme/tokens";

export type TextVariant = keyof typeof type;

// Past about twice its size, a word no longer fits a phone's width and breaks
// mid-word. Headings stop growing sooner, so the content under them still shows.
export const TEXT_MAX_SCALE = 2;
const HEADING_MAX_SCALE = 1.6;

export function Text({
  variant = "body",
  color = colors.espresso,
  style,
  maxFontSizeMultiplier,
  ...props
}: TextProps & { variant?: TextVariant; color?: Color }) {
  const heading = variant === "largeTitle" || variant === "title" || variant === "heading";
  return (
    <RNText
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? (heading ? HEADING_MAX_SCALE : TEXT_MAX_SCALE)}
      accessibilityRole={heading ? "header" : undefined}
      style={[type[variant], { color }, style]}
      {...props}
    />
  );
}
