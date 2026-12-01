import { Text as RNText, type TextProps } from "react-native";

import { colors, type } from "@/theme/tokens";

export type TextVariant = keyof typeof type;

// Headings stop growing before body text does, so the largest text sizes
// still leave room for the content under them.
const HEADING_MAX_SCALE = 1.6;

export function Text({
  variant = "body",
  color = colors.espresso,
  style,
  ...props
}: TextProps & { variant?: TextVariant; color?: string }) {
  const heading = variant === "largeTitle" || variant === "title" || variant === "heading";
  return (
    <RNText
      maxFontSizeMultiplier={heading ? HEADING_MAX_SCALE : undefined}
      accessibilityRole={heading ? "header" : undefined}
      style={[type[variant], { color }, style]}
      {...props}
    />
  );
}
