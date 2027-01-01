import { useNavigation } from "expo-router";
import { useEffect } from "react";

import { useHoldBack } from "./churchAdmin/useHoldBack";

/**
 * Keeps a form open while it saves. The page beneath reads its details again as soon as it shows,
 * so a form left mid-save would show the old ones, and a save that failed would tell nobody.
 */
export function useHoldForm(busy: boolean): void {
  useHoldBack(busy);
  const navigation = useNavigation();
  useEffect(() => {
    if (!busy) return;
    // The top bar's arrow doesn't go through the phone's Back.
    navigation.setOptions({ headerBackVisible: false });
    return () => navigation.setOptions({ headerBackVisible: undefined });
  }, [busy, navigation]);
}
