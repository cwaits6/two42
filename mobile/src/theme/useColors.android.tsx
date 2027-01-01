import { createContext, useContext, type ReactNode } from "react";

import { palette, type ColorToken } from "./palette";
import type { Color } from "./tokens";
import { useScheme } from "./useScheme";

const Light = createContext(false);

/** This mode's plain values, or the light ones inside `LightPages`. */
export function useColors(): Record<ColorToken, Color> {
  const { values } = useScheme();
  return useContext(Light) ? palette.light : values;
}

/**
 * Keeps the shared controls light on a page whose own colors are still `colors`
 * from ./tokens, light in both modes here: dark controls on it could not be
 * read. A page comes out of this once it draws with `useColors()`.
 */
export function LightPages({ children }: { children: ReactNode }) {
  return <Light.Provider value={true}>{children}</Light.Provider>;
}

/** Takes a page out of the `LightPages` around it, once it and the shared controls on it draw with `useColors()`. */
export function ModePages({ children }: { children: ReactNode }) {
  return <Light.Provider value={false}>{children}</Light.Provider>;
}
