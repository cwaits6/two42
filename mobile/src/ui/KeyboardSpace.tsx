import type { ReactNode, RefObject } from "react";
import type { ScrollViewInstance } from "react-native";

export type KeyboardSpaceProps = {
  children: ReactNode;
  /** The scroll view inside, which Android scrolls to show the field being typed in. */
  scroll?: RefObject<ScrollViewInstance | null>;
  /** Also keep clear of the status bar, on a page with no top bar. */
  top?: boolean;
};

/** The iPhone's scroll view moves its own content clear of the keyboard, so this adds nothing there. */
export function KeyboardSpace({ children }: KeyboardSpaceProps) {
  return children;
}
