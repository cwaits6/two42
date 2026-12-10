import { useColorScheme } from "react-native";

import { palette, type ColorToken, type Scheme } from "./palette";

/**
 * The mode the app is in — the Appearance choice in Settings, or the phone's
 * Light / Dark setting when that is System — with its plain color values, for the
 * few props that cannot take a dynamic color from `colors`, such as which image
 * to show. It re-renders its caller when the mode changes.
 */
export function useScheme(): { scheme: Scheme; values: Record<ColorToken, string> } {
  const scheme: Scheme = useColorScheme() === "dark" ? "dark" : "light";
  return { scheme, values: palette[scheme] };
}
