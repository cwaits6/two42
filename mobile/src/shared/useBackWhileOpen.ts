import { useIsFocused, useRouter, type Href } from "expo-router";
import { useEffect, useRef } from "react";

/**
 * Goes back once a save lands, or dismisses to `to` when given, unless the screen was left or lost
 * focus while it waited: a second back would close the page beneath it, or a page in the tab the
 * member moved to. Returns whether it went back.
 */
export function useBackWhileOpen(): (to?: Href) => boolean {
  const router = useRouter();
  const focused = useIsFocused();
  const open = useRef(focused);
  useEffect(() => {
    open.current = focused;
    return () => {
      open.current = false;
    };
  }, [focused]);
  return (to) => {
    if (!open.current) return false;
    if (to) router.dismissTo(to);
    else router.back();
    return true;
  };
}
