import { useNavigation } from "expo-router";
import { useEffect } from "react";
import { BackHandler } from "react-native";

import { HOLD_MS } from "./holdLimits";

/**
 * Keeps a page open while it saves. The page beneath reads its details again as soon as it shows,
 * so a form left mid-save would show the old ones, and a save that failed would tell nobody.
 *
 * Android's fetch has no deadline of its own, so after `limitMs` a request that stalls lets go of the
 * page. The request itself is left alone: it may still land, and a second try could add someone twice.
 */
export function useHoldForm(busy: boolean, limitMs = HOLD_MS): void {
  const navigation = useNavigation();
  useEffect(() => {
    if (!busy) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => true);
    // The top bar's arrow doesn't go through the phone's Back.
    navigation.setOptions({ headerBackVisible: false });
    const release = () => {
      back.remove();
      navigation.setOptions({ headerBackVisible: undefined });
    };
    const timer = setTimeout(release, limitMs);
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [busy, limitMs, navigation]);
}
