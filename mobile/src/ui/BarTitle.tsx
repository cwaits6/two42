import { fonts } from "@/theme/tokens";

import { Text } from "./Text";

/**
 * The `headerTitle` of an Android page with a word button at the top left. The
 * router's own title there is one line that grows with the phone's text and is
 * cut off between the buttons. This one keeps the size of every other top bar
 * title, which doesn't grow, and can take a second line.
 */
export function BarTitle({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" maxFontSizeMultiplier={1} numberOfLines={2} style={{ fontFamily: fonts.semibold, fontSize: 20, lineHeight: 24 }}>
      {children}
    </Text>
  );
}
