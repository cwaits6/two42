import type { ReactNode } from "react";

/** The iPhone's scroll view moves its own content clear of the keyboard, so this adds nothing there. */
export function KeyboardSpace({ children }: { children: ReactNode }) {
  return children;
}
