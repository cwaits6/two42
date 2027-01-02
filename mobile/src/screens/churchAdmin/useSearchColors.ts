import { Platform } from "react-native";

import { useScheme } from "@/theme/useScheme";

/** The colors of a top bar's search field on Android, in this mode as the bar itself is. The iPhone's follows the phone. */
export function useSearchColors() {
  const { values } = useScheme();
  if (Platform.OS !== "android") return {};
  return { textColor: values.espresso, hintTextColor: values.muted, headerIconColor: values.clayText };
}
