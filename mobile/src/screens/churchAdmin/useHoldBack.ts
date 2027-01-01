import { useEffect } from "react";
import { BackHandler } from "react-native";

/**
 * Holds Android's Back while `busy`, as `gestureEnabled: false` holds the iPhone's swipe: a page left
 * mid-save would have the save's own close take the page beneath with it. Preventing removal instead
 * would also stop that close.
 */
export function useHoldBack(busy: boolean): void {
  useEffect(() => {
    if (!busy) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, [busy]);
}
