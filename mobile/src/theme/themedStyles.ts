import type { ColorToken } from "./palette";
import type { Color } from "./tokens";
import { useColors } from "./useColors";

type Colors = Record<ColorToken, Color>;

/**
 * A style sheet that needs a color, as a hook: `make` runs once for each set of
 * colors, so once on iPhone and once for each mode on Android.
 */
export function themedStyles<T>(make: (colors: Colors) => T): () => T {
  const made = new Map<Colors, T>();
  return function useThemedStyles() {
    const colors = useColors();
    let styles = made.get(colors);
    if (styles === undefined) {
      styles = make(colors);
      made.set(colors, styles);
    }
    return styles;
  };
}
