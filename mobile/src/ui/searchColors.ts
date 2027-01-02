import { Platform } from "react-native";

import { useScheme } from "@/theme/useScheme";

/** The colors of a top bar's search field on Android, whose own are dark in either mode. The iPhone draws its own. */
export function useSearchColors() {
  const { espresso, muted, clayText } = useScheme().values;
  return Platform.OS === "android" ? { textColor: espresso, hintTextColor: muted, headerIconColor: clayText } : null;
}
