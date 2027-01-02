import { useSafeAreaInsets } from "react-native-safe-area-context";

import { space } from "@/theme/tokens";

/** Android's sheet runs under the navigation bar, which would cover its last control. */
export function useSheetEnd() {
  return { paddingBottom: space.lg + useSafeAreaInsets().bottom };
}
