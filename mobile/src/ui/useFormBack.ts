import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { BackHandler, Platform } from "react-native";

/** Keeps the page as it is, for `useFormBack` while a write runs. */
export const stay = () => {};

/**
 * What Android's own Back does on a form while it is the page in front; null
 * leaves Back to the navigator. A form's options don't reach that Back, and
 * preventing removal would also stop the form from closing itself.
 */
export function useFormBack(onBack: (() => void) | null) {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  const held = Platform.OS === "android" && onBack !== null;
  useFocusEffect(
    useCallback(() => {
      if (!held) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current?.();
        return true;
      });
      return () => subscription.remove();
    }, [held]),
  );
}
