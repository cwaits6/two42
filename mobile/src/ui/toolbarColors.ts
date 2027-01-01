import { Platform } from "react-native";

import { useScheme } from "@/theme/useScheme";

/**
 * The colors of a `Stack.Toolbar` that holds a menu, for its props. Android's menu otherwise takes the
 * phone's own palette, not the app's; the background is also painted behind the button, so it is the top bar's.
 */
export function useMenuColors() {
  const { espresso, paper } = useScheme().values;
  return Platform.OS === "android" ? { tintColor: espresso, backgroundColor: paper } : null;
}
