import { useWindowDimensions } from "react-native";

import { fonts } from "@/theme/tokens";

import { useStacked } from "./AdaptiveRow";
import { Text } from "./Text";

function BarTitleText({ children }: { children: string }) {
  const { width } = useWindowDimensions();
  const small = useStacked() && width < 400;
  return (
    // Not `maxFontSizeMultiplier`: on Android the line height still grows with it, and two lines spread apart.
    <Text accessibilityRole="header" allowFontScaling={false} numberOfLines={2} style={{ fontFamily: fonts.semibold, fontSize: small ? 16 : 20, lineHeight: small ? 20 : 24 }}>
      {children}
    </Text>
  );
}

/**
 * The `headerTitle` of an Android page with a word button at the top left. The
 * router's own title there is one line that grows with the phone's text and is
 * cut off between the buttons. This one keeps the size of every other top bar
 * title, which doesn't grow, and can take a second line. On a narrow phone at a
 * large text size it is smaller: the buttons grow until a 20-point "member" no
 * longer fits between Cancel and Send invite. The router calls this as a plain
 * function inside its own render, so a hook here crashes the page: hooks go in
 * `BarTitleText`.
 */
export function BarTitle({ children }: { children: string }) {
  return <BarTitleText>{children}</BarTitleText>;
}
