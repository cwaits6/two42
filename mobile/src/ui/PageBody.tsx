import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

export type PageBodyProps = { style: StyleProp<ViewStyle>; children: ReactNode };

/** The body of a page with no top bar and little on it, such as a message centered on the screen. */
export function PageBody({ style, children }: PageBodyProps) {
  return <View style={style}>{children}</View>;
}
