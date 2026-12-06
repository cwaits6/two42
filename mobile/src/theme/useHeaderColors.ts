import { useScheme } from "./useScheme";

/**
 * Plain color values for text placed in a native header through
 * `Stack.Toolbar.View`. A toolbar view is hosted by a bar button, and text
 * drawn there in a dynamic color is not redrawn when the phone changes between
 * Light and Dark while the app is open; a plain value arrives by a render.
 */
export function useHeaderColors(): { text: string; onTile: string; initials: string; initialsFill: string } {
  const { values } = useScheme();
  return { text: values.espresso, onTile: values.white, initials: values.clayDeep, initialsFill: values.clayTint };
}
