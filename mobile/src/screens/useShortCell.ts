import { Platform, useWindowDimensions, type ViewStyle } from "react-native";

/**
 * On Android, the narrowest a short box beside others, such as Month, Day and Year, may be to show
 * four digits and its own padding at the phone's text size; the boxes wrap when they no longer fit.
 */
export function useShortCell(): ViewStyle | false {
  const { fontScale } = useWindowDimensions();
  return Platform.OS === "android" && { flexBasis: Math.max(90, Math.ceil(30 + 44 * fontScale)) };
}
