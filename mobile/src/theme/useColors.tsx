import type { ReactNode } from "react";

import type { ColorToken } from "./palette";
import { colors, type Color } from "./tokens";

/**
 * The colors a page or a shared control draws with. On iPhone they are the
 * dynamic tokens, which follow Light and Dark by themselves; on Android this
 * hook answers the mode's plain values and re-renders its caller on a change.
 */
export function useColors(): Record<ColorToken, Color> {
  return colors;
}

/** Android's pages that still draw light in both modes; on iPhone every page follows the mode. */
export function LightPages({ children }: { children: ReactNode }) {
  return children;
}

/** A page inside `LightPages` that follows the mode; on iPhone it already does. */
export function ModePages({ children }: { children: ReactNode }) {
  return children;
}
