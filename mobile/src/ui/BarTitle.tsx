import { fonts } from "@/theme/tokens";
import { useScheme } from "@/theme/useScheme";

import { Text } from "./Text";

/**
 * The `headerTitle` of an Android page with a word button at the top left. The
 * router's own title there is one line that grows with the phone's text and is
 * cut off between the buttons. This one keeps the size of every other top bar
 * title, which doesn't grow, and can take a second line.
 */
export function BarTitle({ children }: { children: string }) {
  // The bar follows the mode over a page that is still light, so `useColors()` could answer dark words on a dark bar.
  const { espresso } = useScheme().values;
  return (
    <Text accessibilityRole="header" color={espresso} maxFontSizeMultiplier={1} numberOfLines={2} style={{ fontFamily: fonts.semibold, fontSize: 20, lineHeight: 24 }}>
      {children}
    </Text>
  );
}
